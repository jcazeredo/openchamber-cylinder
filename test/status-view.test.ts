import assert from 'node:assert/strict';
import { test } from 'node:test';

import { guestStatusViewSchema } from '@openchamber/sdk/schemas';

import { normalizePolicy } from '../src/core/policy.ts';
import { snapshot } from '../src/core/snapshot.ts';
import { statusAlert, statusCards, statusView, untilText } from '../src/core/status-view.ts';
import { createStore } from '../src/core/store.ts';
import { acct, tempDir } from './helpers.ts';

const NOW = Date.parse('2026-11-21T14:00:00Z');
const H = 3600_000;

const real = () => {
  const store = createStore(tempDir());
  store.writePolicy(normalizePolicy({
    auto: true,
    accounts: { 4: { reserve5h: 20 }, 5: { priority: 10 } },
  }));
  const work = { fiveHour: { pct: 100, resetsAt: NOW + 2 * H }, sevenDay: { pct: 20, resetsAt: NOW + 74 * H } };
  store.writeState({
    ...store.readState(),
    activeNumber: 5,
    accounts: [
      acct(4, 100, 20, { ...work, label: 'work-email' }),
      acct(5, 0, 84, { active: true, label: 'personal-email', plan: 'Team', fiveHour: { pct: 0, resetsAt: null }, sevenDay: { pct: 84, resetsAt: NOW + 79 * H } }),
    ],
    hold: { account: 5, until: NOW + 40 * 60_000 },
  });
  return store;
};

test('the Work Status view passes OpenChamber\'s schema', () => {
  const view = statusView(snapshot(real(), '/bin/cswap', NOW), NOW);
  const parsed = guestStatusViewSchema.safeParse(view);
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues?.slice(0, 3)));
  assert.ok(view.rows.length <= 16);
});

test('status entry groups both visible windows under one account heading', () => {
  const store = real();
  const cards = statusCards(snapshot(store, '/bin/cswap', NOW), NOW);
  assert.deepEqual(cards.map((c) => c.name), ['#5 personal-email', '#4 work-email']);
  assert.equal(cards[0]?.active, true);
  assert.deepEqual(cards[0]?.windows.map(({ label, percent, reset }) => [label, percent, reset]), [
    ['5h', '0%', 'idle'],
    ['week', '84%', 'resets in 3d 7h'],
  ]);
  assert.deepEqual(cards[1]?.windows.map(({ label, percent, reset }) => [label, percent, reset]), [
    ['5h', '100%', 'resets in 2h 00m'],
    ['week', '20%', 'resets in 3d 2h'],
  ]);
  assert.match(cards[1]?.windows[0]?.exactReset ?? '', /^\d\d\/\d\d,? \d\d:\d\d$/);
});

test('Work Status shows the last reading with a visible stale warning, not as a live quota', () => {
  const store = real();
  const state = store.readState();
  const previous = { fiveHour: { pct: 27, resetsAt: NOW - H }, sevenDay: { pct: 100, resetsAt: NOW + 20 * H }, at: NOW - 90 * 60_000 };
  store.writeState({
    ...state,
    accounts: state.accounts.map((a) => a.number !== 5 ? a : {
      ...a, usageStatus: 'unavailable',
      fiveHour: { pct: null, resetsAt: null }, sevenDay: { pct: null, resetsAt: null },
      lastGoodUsage: previous,
    }),
  });
  const snap = snapshot(store, '/bin/cswap', NOW);
  const card = statusCards(snap, NOW)[0]!;
  assert.equal(card.status, 'Last reading 1h 30m ago · current usage unavailable');
  assert.deepEqual(card.windows.map(({ percent, reset }) => [percent, reset]), [
    ['27%', 'already reset'],
    ['100%', 'resets in 20h 00m'],
  ]);
  assert.equal(snap.accounts.find((q) => q.number === 5)?.room, null);
  assert.equal(card.windows[0]?.exactReset, null);
});

test('shows only 5h/7d usage and reset for each Claude account', () => {
  const view = statusView(snapshot(real(), '/bin/cswap', NOW), NOW);
  const ids = view.rows.map((r) => r.id);
  assert.deepEqual(ids, ['acc-5-5h', 'acc-5-7d', 'acc-4-5h', 'acc-4-7d']);
  const row = (id: string) => view.rows.find((r) => r.id === id) as Extract<typeof view.rows[number], { kind: 'line' }>;
  assert.equal(row('acc-5-5h').label, '#5 personal-email');
  assert.equal(row('acc-5-5h').dot, 'success');
  assert.equal(row('acc-5-5h').value, '5h 0% (idle)');
  assert.equal(row('acc-5-7d').label, 'week');
  assert.equal(row('acc-5-7d').value, '84% (resets in 3d 7h)');
  assert.equal(row('acc-4-5h').label, '#4 work-email');
  assert.equal(row('acc-4-5h').value, '5h 100% (resets in 2h 00m)');
  assert.equal(row('acc-4-7d').label, 'week');
  assert.equal(row('acc-4-7d').value, '20% (resets in 3d 2h)');
  assert.match(row('acc-4-7d').tooltip ?? '', /resets at \d\d\/\d\d/);
  assert.equal(view.rows.filter((r) => r.kind === 'line' && r.label.includes('work-email')).length, 1);
  assert.ok(view.rows.every((r) => r.kind === 'line' && !r.actions && !r.content && !r.badge));
});

test('many accounts still fit in 16 rows', () => {
  const store = real();
  const many = Array.from({ length: 8 }, (_, i) => acct(i + 10, 10, 10, { sevenDay: { pct: 10, resetsAt: NOW + (i + 1) * 10 * H } }));
  store.writeState({ ...store.readState(), accounts: [...store.readState().accounts, ...many] });
  const view = statusView(snapshot(store, '/bin/cswap', NOW), NOW);
  assert.equal(view.rows.length, 15);
  assert.equal(view.rows[0]!.id, 'acc-5-5h');
  assert.equal(view.rows.at(-1)?.id, 'more');
  assert.equal((view.rows.at(-1) as Extract<typeof view.rows[number], { kind: 'note' }>).text, '3 more accounts in the Cylinder panel.');
  assert.equal(guestStatusViewSchema.safeParse(view).success, true);
});

test('no accounts and unknown usage remain understandable', () => {
  const store = real();
  store.writeState({ ...store.readState(), accounts: [] });
  assert.deepEqual(statusView(snapshot(store, '/bin/cswap', NOW), NOW).rows, [
    { kind: 'note', id: 'empty', text: 'No accounts read yet. Open Cylinder and tap Refresh.', tone: 'muted' },
  ]);
  store.writeState({ ...store.readState(), accounts: [acct(1, 0, 0, { fiveHour: { pct: null, resetsAt: null }, sevenDay: { pct: 0, resetsAt: null } })] });
  const rows = statusView(snapshot(store, '/bin/cswap', NOW), NOW).rows;
  assert.equal((rows[0] as Extract<typeof rows[number], { kind: 'line' }>).value, '5h no reading');
  assert.equal((rows[1] as Extract<typeof rows[number], { kind: 'line' }>).value, '0% (reset time unknown)');
  const [card] = statusCards(snapshot(store, '/bin/cswap', NOW), NOW);
  assert.deepEqual(card?.windows.map(({ percent, reset }) => [percent, reset]), [
    ['—', 'no reading'],
    ['0%', 'reset time unknown'],
  ]);
});

test('more than a day is shown in days, never as 31h', () => {
  assert.equal(untilText(NOW + (31 * 60 + 22) * 60_000, NOW), '1d 7h');
  assert.equal(untilText(NOW + (23 * 60 + 59) * 60_000, NOW), '23h 59m');
});

test('Work Status puts the emergency stop and Continue anyway first, and marks each account', () => {
  const store = real();
  assert.equal(statusAlert(snapshot(store, '/bin/cswap', NOW), NOW), null);
  const cards = statusCards(snapshot(store, '/bin/cswap', NOW), NOW);
  assert.deepEqual(cards.map((c) => c.marker), [null, 'at reserve']);

  store.writeState({ ...store.readState(), stop: { since: NOW - 60_000, reason: 'every account in automatic switching reached its reserve' } });
  let snap = snapshot(store, '/bin/cswap', NOW);
  assert.equal(statusAlert(snap, NOW)?.tone, 'error');
  assert.equal(statusAlert(snap, NOW)!.title, 'Claude sessions stopped');
  assert.equal(statusAlert(snap, NOW)!.hint, 'Every account is at its reserve · open Cylinder to continue.');
  assert.equal(statusView(snap, NOW).rows[0]?.id, 'stopped');

  store.writeState({ ...store.readState(), stop: null, override: { until: NOW + 3 * H } });
  snap = snapshot(store, '/bin/cswap', NOW);
  assert.equal(statusAlert(snap, NOW)?.tone, 'warning');
  assert.match(statusAlert(snap, NOW)!.title, /^Using the reserves until /);
  assert.equal(statusView(snap, NOW).rows[0]?.id, 'override');
  assert.equal(statusAlert(snap, NOW + 4 * H), null, 'an expired override is not shown');

  store.writePolicy(normalizePolicy({ ...store.readPolicy(), accounts: { ...store.readPolicy().accounts, 5: { priority: 10, enabled: false } } }));
  assert.equal(statusCards(snapshot(store, '/bin/cswap', NOW), NOW)[0]?.marker, 'left out');
});
