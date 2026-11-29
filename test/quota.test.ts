import assert from 'node:assert/strict';
import { test } from 'node:test';

import { quotaProviderSchemasV1 } from '@openchamber/sdk/schemas';

import { normalizePolicy } from '../src/core/policy.ts';
import { quotaUsage } from '../src/core/quota.ts';
import { snapshot } from '../src/core/snapshot.ts';
import { createStore } from '../src/core/store.ts';
import { acct, tempDir } from './helpers.ts';

const NOW = Date.parse('2026-11-21T19:45:00Z');
const H = 3600_000;

const setup = () => {
  const store = createStore(tempDir());
  store.writePolicy(normalizePolicy({ auto: true, accounts: { 4: { reserve5h: 20, reserve7d: 20 }, 5: { priority: 10 } } }));
  store.writeState({
    ...store.readState(),
    activeNumber: 4,
    accounts: [
      acct(4, 69, 26, { active: true, fiveHour: { pct: 69, resetsAt: NOW + 2 * H }, sevenDay: { pct: 26, resetsAt: NOW + 70 * H } }),
      acct(5, 100, 95, { fiveHour: { pct: 100, resetsAt: NOW + 0.5 * H }, sevenDay: { pct: 95, resetsAt: NOW + 75 * H } }),
    ],
  });
  return snapshot(store, '/bin/cswap', NOW);
};

test('every account gets a named 5h row and a named week row, active first', () => {
  const data = quotaUsage(setup());
  assert.deepEqual(Object.keys(data.usage!.windows), [
    '#4 acc4 ● · 5h (switches at 80%)',
    '#4 acc4 ● · week (switches at 80%)',
    '#5 acc5 · 5h',
    '#5 acc5 · week',
  ]);
  assert.equal(data.usage!.windows['#5 acc5 · week']!.usedPercent, 95);
  assert.equal(data.usage!.windows['#5 acc5 · week']!.resetAt, NOW + 75 * H);
  assert.equal(data.planLabel, 'Active: #4 acc4 · automatic switching on');
  assert.equal(data.usage!.models, undefined, 'model rows would show only one window');
});

test('passes OpenChamber\'s schema, and with no reading', () => {
  for (const data of [quotaUsage(setup())]) {
    assert.equal(quotaProviderSchemasV1.usage.safeParse(data).success, true);
    assert.equal(quotaProviderSchemasV1.envelope.safeParse({ ok: true, data }).success, true);
  }
  const empty = createStore(tempDir());
  const none = quotaUsage(snapshot(empty, null, NOW));
  assert.equal(quotaProviderSchemasV1.usage.safeParse(none).success, true);
  assert.equal(none.ok, false);
});
