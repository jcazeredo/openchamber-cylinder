import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseList } from '../src/core/cswap.ts';
import { displayUsage, lastReadingText, rememberUsage } from '../src/core/display-usage.ts';
import { known, viewAccount } from '../src/core/engine.ts';
import { DEFAULT_POLICY } from '../src/core/policy.ts';
import { acct } from './helpers.ts';

const NOW = Date.parse('2026-11-23T00:30:00Z');

test('cswap lastGoodUsage is parsed with its original timestamp, not as live usage', () => {
  const raw = JSON.stringify({
    schemaVersion: 1, activeAccountNumber: 2,
    accounts: [{
      number: 2, email: 'mine@example.com', alias: 'mine', active: true,
      usageStatus: 'unavailable', usage: null,
      lastGoodFetchedAt: '2026-11-22T23:00:00Z',
      lastGoodUsage: {
        fiveHour: { pct: 27, resetsAt: '2026-11-23T02:30:00Z' },
        sevenDay: { pct: 100, resetsAt: '2026-11-24T21:00:00Z' },
        rejected: { retryAfterS: 1000 },
      },
    }],
  });
  const [account] = parseList(raw).accounts;
  assert.deepEqual(account?.lastGoodUsage, {
    fiveHour: { pct: 27, resetsAt: Date.parse('2026-11-23T02:30:00Z') },
    sevenDay: { pct: 100, resetsAt: Date.parse('2026-11-24T21:00:00Z') },
    at: Date.parse('2026-11-22T23:00:00Z'),
  });
  assert.equal(account?.fiveHour.pct, null);
  assert.equal(account?.sevenDay.pct, null);
  assert.equal(known(account!), false);
  assert.equal(viewAccount(account!, DEFAULT_POLICY, NOW).room, null);
});

test('keeps a previous live reading through unavailable polls, but not after replacing the login', () => {
  const live = acct(2, 27, 100, { email: 'mine@example.com', usageAgeSeconds: 60 });
  const remembered = rememberUsage(live, undefined, NOW);
  const missing = acct(2, 0, 0, {
    email: 'mine@example.com', usageStatus: 'unavailable',
    fiveHour: { pct: null, resetsAt: null }, sevenDay: { pct: null, resetsAt: null },
  });
  const fallback = rememberUsage(missing, remembered, NOW + 600_000);
  assert.equal(displayUsage(fallback).fiveHour.pct, 27);
  assert.equal(displayUsage(fallback).sevenDay.pct, 100);
  assert.equal(displayUsage(fallback).lastReadAt, NOW - 60_000);
  assert.equal(known(fallback), false, 'rotation must never act on a saved reading');
  assert.equal(viewAccount(fallback, DEFAULT_POLICY, NOW + 600_000).room, null);
  assert.equal(rememberUsage({ ...missing, email: 'other@example.com' }, remembered, NOW).lastGoodUsage, null);
  assert.equal(lastReadingText(NOW - 60_000, NOW + 600_000), 'Last reading 11 min ago · current usage unavailable');
});
