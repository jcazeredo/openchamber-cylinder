import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide, insideHours, planWarmup, rankCandidates, viewAccount } from '../src/core/engine.ts';
import { normalizePolicy } from '../src/core/policy.ts';
import type { Account } from '../src/core/types.ts';
import { acct, policy } from './helpers.ts';

const NOW = Date.parse('2026-11-21T12:00:00Z');
const H = 3600_000;

const st = (over: Record<string, unknown> = {}) => ({ lastSwitchAt: null, ...over });
const win = (pct: number | null, resetsAt: number | null) => ({ pct, resetsAt });
/** An account with explicit reset times. */
const ac = (number: number, p5: number, p7: number, r5: number | null, r7: number | null, extra: Partial<Account> = {}): Account =>
  acct(number, p5, p7, { fiveHour: win(p5, r5), sevenDay: win(p7, r7), ...extra });

// ---- basics --------------------------------------------------------------------

test('stays on the active account under both lines', () => {
  const d = decide({ accounts: [acct(1, 50, 50, { active: true }), acct(2, 0, 0)], policy: policy(), state: st(), now: NOW });
  assert.deepEqual(d, { switchTo: null, reason: 'ok' });
});

test('switches when the 7-day window reaches 100 - reserve (79 ok, 80 over)', () => {
  const base = [acct(2, 10, 3), acct(3, 10, 3)];
  assert.equal(decide({ accounts: [acct(1, 10, 79, { active: true }), ...base], policy: policy(), state: st(), now: NOW }).switchTo, null);
  const d = decide({ accounts: [acct(1, 10, 80, { active: true }), ...base], policy: policy(), state: st(), now: NOW });
  assert.deepEqual([d.switchTo, d.reason], [2, 'over-line']);
});

test('switches when the 5-hour window reaches its reserve', () => {
  assert.equal(decide({ accounts: [acct(1, 90, 10, { active: true }), acct(2, 0, 0)], policy: policy(), state: st(), now: NOW }).switchTo, 2);
});

test('a candidate needs the hysteresis margin before every reserve', () => {
  const d = decide({ accounts: [acct(1, 95, 10, { active: true }), acct(2, 0, 76)], policy: policy(), state: st(), now: NOW });
  assert.deepEqual([d.switchTo, d.reason], [null, 'all-over']);
});

test('out-of-rotation and unknown accounts are never picked', () => {
  const p = policy({ accounts: { 2: { enabled: false } } });
  assert.equal(decide({ accounts: [acct(1, 95, 10, { active: true }), acct(2, 0, 0)], policy: p, state: st(), now: NOW }).switchTo, null);
  assert.equal(decide({ accounts: [acct(1, 95, 10, { active: true }), acct(2, null, null, { usageStatus: 'error' })], policy: policy(), state: st(), now: NOW }).switchTo, null);
});

test('an active account taken out of rotation is left', () => {
  const p = policy({ accounts: { 1: { enabled: false } } });
  const d = decide({ accounts: [acct(1, 10, 10, { active: true }), acct(2, 0, 0)], policy: p, state: st(), now: NOW });
  assert.deepEqual([d.switchTo, d.reason], [2, 'active-disabled']);
});

test('cooldown holds a proactive switch but not an urgent one', () => {
  const accounts = [acct(1, 91, 10, { active: true }), acct(2, 0, 0)];
  const recent = st({ lastSwitchAt: NOW - 60_000 });
  assert.equal(decide({ accounts, policy: policy(), state: recent, now: NOW }).reason, 'cooldown');
  assert.equal(decide({ accounts: [acct(1, 100, 10, { active: true }), acct(2, 0, 0)], policy: policy(), state: recent, now: NOW }).switchTo, 2);
  assert.equal(decide({ accounts, policy: policy(), state: recent, now: NOW, activeHardLimited: true }).switchTo, 2);
});

test('auto off never acts', () => {
  const accounts = [acct(1, 99, 99, { active: true }), acct(2, 0, 0)];
  assert.deepEqual(decide({ accounts, policy: policy({ auto: false }), state: st(), now: NOW, activeHardLimited: true }), { switchTo: null, reason: 'auto-off' });
});

test('a window whose reset time passed counts as empty', () => {
  const v = viewAccount(ac(1, 95, 50, NOW - 60_000, NOW + 50 * H), policy(), NOW);
  assert.equal(v.idle5h, true);
  assert.equal(v.over, false);
});

// ---- reserve and priority ------------------------------------------------------

test('a per-account reserve: 20% of 5h and week stay free', () => {
  const p = policy({ accounts: { 4: { reserve5h: 20, reserve7d: 20 }, 5: { reserve5h: 0, reserve7d: 0 } } });
  const other = ac(5, 0, 100, null, NOW + 70 * H);
  assert.equal(decide({ accounts: [ac(4, 79, 40, NOW + H, NOW + 50 * H, { active: true }), other], policy: p, state: st(), now: NOW }).reason, 'ok');
  const d = decide({ accounts: [ac(4, 80, 40, NOW + H, NOW + 50 * H, { active: true }), other], policy: p, state: st(), now: NOW });
  assert.deepEqual([d.switchTo, d.reason], [null, 'all-over']);
  assert.equal(viewAccount(ac(4, 80, 40, NOW + H, NOW + 50 * H), p, NOW).limit5h, 80);
});

test('higher priority first whenever it has room', () => {
  const p = policy({ accounts: { 5: { priority: 10 } } });
  const accounts = [ac(4, 0, 10, null, NOW + 20 * H), ac(5, 60, 60, NOW + H, NOW + 90 * H)];
  assert.equal(rankCandidates(accounts.map((a) => viewAccount(a, p, NOW)), p, NOW)[0]!.number, 5);
});

test('goes back to a higher-priority account as soon as it has room again', () => {
  const p = policy({ accounts: { 5: { priority: 10 } } });
  const accounts = [ac(4, 30, 30, NOW + H, NOW + 20 * H, { active: true }), ac(5, 0, 50, null, NOW + 70 * H)];
  const d = decide({ accounts, policy: p, state: st(), now: NOW });
  assert.deepEqual([d.switchTo, d.reason], [5, 'prefer-priority']);
  const off = policy({ accounts: { 5: { priority: 10 } }, strategy: { returnToPriority: false } });
  assert.equal(decide({ accounts, policy: off, state: st(), now: NOW }).switchTo, null);
});

test('tie-break: weekly reset, 5-hour reset or most room', () => {
  const accounts = [ac(1, 50, 20, NOW + 4 * H, NOW + 10 * H), ac(2, 10, 60, NOW + 1 * H, NOW + 100 * H), ac(3, 5, 5, null, NOW + 150 * H)];
  const pick = (tieBreak: string) => {
    const p = policy({ strategy: { tieBreak } });
    return rankCandidates(accounts.map((a) => viewAccount(a, p, NOW)), p, NOW).map((v) => v.number);
  };
  assert.deepEqual(pick('reset7d'), [1, 2, 3]);
  assert.deepEqual(pick('reset5h'), [2, 1, 3]);
  assert.deepEqual(pick('room'), [3, 1, 2]);
});

// ---- warmup -------------------------------------------------------------------

const morning = { day: '2026-11-21', minutes: 6 * 60 + 2 };
const noFire = { warmedAt: {}, warmupFired: [] as string[] };

test('warmup at a scheduled time starts each idle window once', () => {
  const p = policy({ warmup: { enabled: true, times: ['06:00'] } });
  const accounts = [ac(4, 0, 16, null, NOW + 70 * H), ac(7, 0, 16, null, NOW + 70 * H, { active: true }), ac(5, 0, 50, null, NOW + 80 * H)];
  const plan = planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: morning });
  assert.deepEqual(plan.numbers, [4, 5, 7]);
  assert.deepEqual(plan.fired, ['2026-11-21 06:00']);
  assert.deepEqual(planWarmup({ accounts, policy: p, state: { ...noFire, warmupFired: plan.fired }, now: NOW, local: morning }).numbers, []);
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: morning.day, minutes: 5 * 60 + 59 } }).numbers, [], 'not yet');
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: morning.day, minutes: 8 * 60 } }).numbers, [], 'too late');
});

test('warmup skips running windows, accounts at their weekly reserve, opted-out accounts and recent warmups', () => {
  const p = policy({ warmup: { enabled: true, times: ['06:00'] }, accounts: { 4: { warmup: false }, 10: { enabled: false } } });
  const accounts = [
    ac(4, 0, 10, null, NOW + 70 * H), // warmup off
    ac(5, 0, 50, null, NOW + 80 * H),
    ac(6, 20, 10, NOW + 2 * H, NOW + 80 * H), // running
    ac(8, 0, 99, null, NOW + 80 * H), // at its weekly reserve (defaults: 80%)
    ac(9, 0, 10, null, NOW + 80 * H), // warmed 5 min ago
    ac(10, 0, 10, null, NOW + 80 * H), // out of rotation
  ];
  const plan = planWarmup({ accounts, policy: p, state: { ...noFire, warmedAt: { 9: NOW - 5 * 60_000 } }, now: NOW, local: morning });
  assert.deepEqual(plan.numbers, [5]);
});

test('keep-alive restarts idle windows only inside active hours', () => {
  const p = policy({ warmup: { enabled: true, times: [], keepAlive: true, activeFrom: '07:00', activeTo: '23:00' } });
  const accounts = [ac(1, 0, 10, null, NOW + 70 * H)];
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: 'd', minutes: 10 * 60 } }).numbers, [1]);
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: 'd', minutes: 3 * 60 } }).numbers, []);
  assert.equal(insideHours(23 * 60 + 30, '22:00', '02:00'), true);
  assert.equal(insideHours(12 * 60, '22:00', '02:00'), false);
});

test('manual warmup ignores the schedule but keeps the safety checks', () => {
  const p = policy({ warmup: { enabled: false } });
  const accounts = [ac(1, 0, 10, null, NOW + 70 * H), ac(2, 30, 10, NOW + H, NOW + 70 * H)];
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: 'd', minutes: 3 * 60 }, manual: true }).numbers, [1]);
  assert.deepEqual(planWarmup({ accounts, policy: p, state: noFire, now: NOW, local: { day: 'd', minutes: 3 * 60 } }).numbers, []);
});

// ---- manual hold ----------------------------------------------------------------

test('a manual choice holds against priority and reserve, until it expires', () => {
  const p = policy({ accounts: { 4: { reserve5h: 20 }, 5: { priority: 10 } } });
  const accounts = [ac(4, 85, 30, NOW + H, NOW + 20 * H, { active: true }), ac(5, 0, 50, null, NOW + 70 * H)];
  const hold = { account: 4, until: NOW + 30 * 60_000 };
  assert.deepEqual(decide({ accounts, policy: p, state: st({ hold }), now: NOW }), { switchTo: null, reason: 'manual-hold' });
  assert.equal(decide({ accounts, policy: p, state: st({ hold: { account: 4, until: NOW - 1 } }), now: NOW }).switchTo, 5, 'expired');
  assert.equal(decide({ accounts, policy: p, state: st({ hold: { account: 7, until: NOW + H } }), now: NOW }).switchTo, 5, 'another account');
});

test('a manual hold gives way when the account runs out or Claude refuses it', () => {
  const p = policy();
  const hold = { account: 4, until: NOW + H };
  const out = [ac(4, 100, 30, NOW + H, NOW + 20 * H, { active: true }), ac(5, 0, 50, null, NOW + 70 * H)];
  assert.equal(decide({ accounts: out, policy: p, state: st({ hold }), now: NOW }).switchTo, 5);
  const fine = [ac(4, 40, 30, NOW + H, NOW + 20 * H, { active: true }), ac(5, 0, 50, null, NOW + 70 * H)];
  assert.equal(decide({ accounts: fine, policy: p, state: st({ hold }), now: NOW, activeHardLimited: true }).switchTo, 5);
});
