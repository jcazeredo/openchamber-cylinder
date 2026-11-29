import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createController } from '../src/core/controller.ts';
import { parseList } from '../src/core/cswap.ts';
import { normalizePolicy } from '../src/core/policy.ts';
import { createStore } from '../src/core/store.ts';
import { fakeCswap, tempDir } from './helpers.ts';

const setup = (accounts: Parameters<typeof fakeCswap>[0], active: number, policy: Record<string, unknown> = { auto: true }, minutes = 12 * 60) => {
  const store = createStore(tempDir());
  store.writePolicy(normalizePolicy(policy));
  const cs = fakeCswap(accounts, active);
  let clock = Date.parse('2029-12-31T12:00:00Z');
  let localMinutes = minutes;
  const controller = createController({ store, run: cs.run, now: () => clock, local: () => ({ day: '2029-12-31', minutes: localMinutes }) });
  return { store, cs, controller, advance: (ms: number) => { clock += ms; localMinutes += Math.round(ms / 60_000); } };
};
const switches = (calls: string[][]) => calls.filter((c) => c[0] === 'switch');

test('tick switches through cswap and records it', async () => {
  const { cs, controller, store } = setup([{ number: 4, p5: 0, p7: 3 }, { number: 5, p5: 49, p7: 84 }, { number: 7, p5: 0, p7: 13 }], 5, { auto: true, defaults: { reserve7d: 20 } });
  const r = await controller.tick();
  assert.equal(r.switched, 4);
  assert.deepEqual(switches(cs.world.calls), [['switch', '4']]);
  const state = store.readState();
  assert.equal(state.activeNumber, 4);
  assert.match(state.events.at(-1)!.message, /#5 → #4/);
});

test('tick with auto off only reads', async () => {
  const { cs, controller } = setup([{ number: 4, p5: 0, p7: 3 }, { number: 5, p5: 49, p7: 84 }], 5, { auto: false, defaults: { reserve7d: 20 } });
  const r = await controller.tick();
  assert.equal(r.switched, null);
  assert.deepEqual(cs.world.calls, [['list', '--json']]);
});

test('all over with the stop off: nowhere to go is reported once', async () => {
  const { cs, controller, store } = setup([{ number: 1, p5: 95, p7: 10 }, { number: 2, p5: 99, p7: 10 }], 1, { auto: true, defaults: { reserve5h: 10 }, stop: { enabled: false } });
  await controller.tick();
  await controller.tick();
  assert.deepEqual(switches(cs.world.calls), []);
  assert.equal(store.readState().events.filter((e) => /Nowhere to go/.test(e.message)).length, 1);
});

test('a failed switch is reported and changes nothing', async () => {
  const { cs, controller, store } = setup([{ number: 1, p5: 95, p7: 10 }, { number: 2, p5: 0, p7: 0 }], 1, { auto: true, defaults: { reserve5h: 10 } });
  cs.world.failSwitch = true;
  const r = await controller.tick();
  assert.equal(r.switched, null);
  assert.equal(cs.world.active, 1);
  assert.match(store.readState().lastError ?? '', /switch 2 failed/);
});

test('manual switch to an account; disabled entries cannot be picked', async () => {
  const { cs, controller } = setup([{ number: 1, p5: 10, p7: 10 }, { number: 2, p5: 0, p7: 0 }, { number: 3, p5: 0, p7: 0, disabled: true }], 1);
  await controller.tick();
  await controller.useAccount(2);
  assert.equal(cs.world.active, 2);
  await assert.rejects(controller.useAccount(3), /not an enabled cswap account/);
});

test('disabled cswap entries are left out, except the active one', async () => {
  const { controller, store } = setup([{ number: 1, p5: 10, p7: 10, disabled: true }, { number: 2, p5: 0, p7: 0 }, { number: 3, p5: 0, p7: 0, disabled: true }], 1, { auto: false });
  await controller.tick();
  assert.deepEqual(store.readState().accounts.map((a) => a.number), [1, 2]);
});

test('a cswap failure leaves the last state and an error', async () => {
  const { controller, store } = setup([{ number: 1, p5: 10, p7: 10 }], 1);
  await controller.tick();
  const bad = createController({ store, run: async () => ({ code: 3, stdout: '', stderr: 'no keychain' }) });
  await bad.tick();
  assert.equal(store.readState().accounts.length, 1);
  assert.match(store.readState().lastError ?? '', /no keychain/);
});

test('parseList reads the real cswap shape', () => {
  const sample = JSON.stringify({
    schemaVersion: 1,
    activeAccountNumber: 5,
    accounts: [
      { number: 4, email: 'work@example.com', alias: 'work-email', active: false, usageStatus: 'ok', usage: { fiveHour: { pct: 0.0 }, sevenDay: { pct: 3.0, resetsAt: '2026-11-24T16:00:00.438981+00:00' } }, plan: { label: 'Pro' }, usageAgeSeconds: 200.7 },
      { number: 7, email: 'x@example.com', active: false, usageStatus: 'ok', usage: { fiveHour: { pct: 0.0, resetsAt: '2026-11-21T06:30:00+00:00' }, sevenDay: { pct: 3.0 }, source: 'headers' } },
    ],
  });
  const { active, accounts } = parseList(sample);
  assert.equal(active, 5);
  assert.equal(accounts[0]!.label, 'work-email');
  assert.equal(accounts[0]!.fiveHour.resetsAt, null);
  assert.equal(accounts[1]!.label, 'x…@example.com');
});

test('the lock serialises concurrent ticks', async () => {
  const { controller, cs } = setup([{ number: 1, p5: 95, p7: 10 }, { number: 2, p5: 0, p7: 0 }, { number: 3, p5: 0, p7: 5 }], 1);
  await Promise.all([controller.tick({ limitedAccount: 1 }), controller.tick({ limitedAccount: 1 })]);
  assert.equal(switches(cs.world.calls).length, 1);
});

// ---- warmup -----------------------------------------------------------------

test('scheduled warmup starts idle windows with cswap run and keeps the active login', async () => {
  const { cs, controller, store } = setup([
    { number: 4, p5: 0, p7: 16, r5: null },
    { number: 5, p5: 0, p7: 50, r5: null },
  ], 5, { auto: false, warmup: { enabled: true, times: ['06:00'] } }, 6 * 60 + 1);
  const r = await controller.tick();
  assert.deepEqual(r.warmed, [4, 5]);
  const runs = cs.world.calls.filter((c) => c[0] === 'run');
  assert.deepEqual(runs.map((c) => c.slice(0, 4)), [['run', '4', '--no-share-history', '--'], ['run', '5', '--no-share-history', '--']]);
  assert.ok(runs.every((c) => c.includes('--no-session-persistence') && c[c.indexOf('--model') + 1] === 'haiku'));
  assert.ok(cs.world.cwds.filter((_, i) => cs.world.calls[i]![0] === 'run').every((cwd) => cwd?.endsWith('scratch')));
  assert.equal(cs.world.active, 5, 'the active login did not move');
  assert.deepEqual(switches(cs.world.calls), []);
  const state = store.readState();
  assert.ok(state.events.some((e) => e.kind === 'warmup' && /#4, #5/.test(e.message)));
  // The same schedule does not fire twice.
  cs.world.accounts.forEach((a) => { a.p5 = 0; a.r5 = null; });
  const again = await controller.tick();
  assert.deepEqual(again.warmed, []);
});

test('manual warmup reports failures in the history', async () => {
  const { cs, controller, store } = setup([{ number: 4, p5: 0, p7: 16, r5: null }], 4, { auto: false });
  cs.world.failRun = true;
  await controller.warmupNow();
  assert.ok(store.readState().events.some((e) => e.kind === 'error' && /starting the window of account #4 failed/.test(e.message)));
});

// ---- manual hold --------------------------------------------------------------

test('"Use" holds the account; "Release" lets automatic switching act again', async () => {
  const { cs, controller, store } = setup([
    { number: 4, p5: 85, p7: 30 },
    { number: 5, p5: 0, p7: 50 },
  ], 5, { auto: true, manualHoldMinutes: 60, accounts: { 4: { reserve5h: 20 }, 5: { priority: 10 } } });
  await controller.useAccount(4);
  assert.equal(store.readState().hold?.account, 4);
  await controller.tick();
  assert.equal(cs.world.active, 4, 'held: no switch back to the priority account');
  await controller.releaseHold();
  await controller.tick();
  assert.equal(cs.world.active, 5, 'released: back to the priority account');
  assert.equal(store.readState().hold, null);
});

test('manualHoldMinutes 0 means no hold', async () => {
  const { controller, store } = setup([{ number: 4, p5: 10, p7: 10 }, { number: 5, p5: 0, p7: 50 }], 5, { auto: true, manualHoldMinutes: 0 });
  await controller.useAccount(4);
  assert.equal(store.readState().hold, null);
});

test('emergency stop: every account at its reserve stops sessions; room again resumes them', async () => {
  const { cs, controller, store } = setup([{ number: 1, p5: 85, p7: 10 }, { number: 2, p5: 90, p7: 10 }], 1, { auto: true, defaults: { reserve5h: 20 } });
  await controller.tick();
  const stopped = store.readState();
  assert.ok(stopped.stop);
  assert.match(stopped.events.at(-1)!.message, /Claude sessions stopped/);
  await controller.tick();
  assert.equal(store.readState().events.filter((e) => /sessions stopped/.test(e.message)).length, 1);
  assert.equal(store.readState().events.some((e) => /Nowhere to go/.test(e.message)), false);
  cs.world.accounts[1]!.p5 = 0;
  await controller.tick();
  const after = store.readState();
  assert.equal(after.stop, null);
  assert.equal(after.activeNumber, 2);
});

test('emergency stop with manual resume waits for Resume', async () => {
  const { cs, controller, store } = setup([{ number: 1, p5: 85, p7: 10 }], 1, { auto: true, defaults: { reserve5h: 20 }, stop: { resume: 'manual' } });
  await controller.tick();
  assert.ok(store.readState().stop);
  cs.world.accounts[0]!.p5 = 0;
  await controller.tick();
  assert.ok(store.readState().stop, 'still stopped until Resume');
  await controller.resume();
  await controller.tick();
  assert.equal(store.readState().stop, null);
});

test('Continue anyway lifts the stop until the next reset', async () => {
  const resetsAt = Date.parse('2029-12-31T14:00:00Z');
  const { cs, controller, store, advance } = setup([{ number: 1, p5: 85, p7: 10, r5: '2029-12-31T14:00:00Z', r7: '2030-01-05T00:00:00Z' }], 1, { auto: true, defaults: { reserve5h: 20 } });
  await controller.tick();
  assert.ok(store.readState().stop);
  await controller.continueAnyway();
  const s = store.readState();
  assert.equal(s.stop, null);
  assert.equal(s.override?.until, resetsAt);
  await controller.tick();
  assert.equal(store.readState().stop, null);
  // The 5h window reset and filled up again: the stop works again.
  advance(3 * 60 * 60_000);
  cs.world.accounts[0]!.r5 = '2029-12-31T19:00:00Z';
  await controller.tick();
  assert.ok(store.readState().stop, 'the stop works again after the override');
});

test('Stop again ends Continue anyway and lasts until an account has room, even with manual resume', async () => {
  const { cs, controller, store } = setup([{ number: 1, p5: 85, p7: 10, r5: '2029-12-31T14:00:00Z', r7: '2030-01-05T00:00:00Z' }], 1, { auto: true, defaults: { reserve5h: 20 }, stop: { enabled: true, resume: 'manual' } });
  await controller.tick();
  await controller.continueAnyway();
  assert.equal(store.readState().stop, null);
  await controller.stopAgain();
  let s = store.readState();
  assert.equal(s.override, null);
  assert.ok(s.stop?.untilRoom);
  await controller.tick();
  assert.ok(store.readState().stop, 'still at the reserve: stays stopped');
  cs.world.accounts[0]!.p5 = 10;
  await controller.tick();
  s = store.readState();
  assert.equal(s.stop, null, 'room again: runs again without Resume');
});

test('no stop with automatic switching off or the stop off', async () => {
  for (const policy of [{ auto: false }, { auto: true, stop: { enabled: false } }]) {
    const { controller, store } = setup([{ number: 1, p5: 99, p7: 99 }], 1, { ...policy, defaults: { reserve5h: 20 } });
    await controller.tick();
    assert.equal(store.readState().stop, null);
  }
});
