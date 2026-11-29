import assert from 'node:assert/strict';
import { test } from 'node:test';

import { switchAccount, type CswapRunner } from '../src/core/cswap.ts';

// `cswap switch` with no number (or with a flag such as --help) ROTATES to the
// next account. The extension must never send that.
test('switchAccount only ever sends `switch <positive integer>`', async () => {
  const calls: string[][] = [];
  const run: CswapRunner = async (args) => { calls.push(args); return { code: 0, stdout: '', stderr: '' }; };
  for (const bad of [Number.NaN, 0, -1, 1.5, Number('--help')]) {
    await assert.rejects(switchAccount(run, bad));
  }
  assert.deepEqual(calls, []);
  await switchAccount(run, 7);
  assert.deepEqual(calls, [['switch', '7']]);
});
