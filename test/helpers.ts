import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { normalizePolicy } from '../src/core/policy.ts';
import type { Account, Policy } from '../src/core/types.ts';
import type { CswapRunner } from '../src/core/cswap.ts';

export const acct = (number: number, p5: number | null, p7: number | null, extra: Partial<Account> = {}): Account => ({
  number,
  label: `acc${number}`,
  email: `acc${number}@example.com`,
  plan: 'Pro',
  active: false,
  usageStatus: 'ok',
  fiveHour: { pct: p5, resetsAt: null },
  sevenDay: { pct: p7, resetsAt: null },
  usageAgeSeconds: 1,
  ...extra,
});

export const policy = (overrides: Record<string, unknown> = {}): Policy =>
  normalizePolicy({ auto: true, cooldownSeconds: 300, hysteresisPct: 5, defaults: { reserve5h: 10, reserve7d: 20 }, ...overrides });

export const tempDir = () => mkdtempSync(join(tmpdir(), 'cylinder-test-'));

/** An in-memory cswap: `list --json` and `switch <n>`. */
type FakeAccount = { number: number; p5: number | null; p7: number | null; status?: string; r5?: string | null; r7?: string | null; disabled?: boolean };

export const fakeCswap = (accounts: FakeAccount[], activeNumber: number) => {
  const world = { active: activeNumber, accounts, calls: [] as string[][], cwds: [] as (string | undefined)[], failSwitch: false, failRun: false };
  const run: CswapRunner = async (args, _timeout, options) => {
    world.calls.push(args);
    world.cwds.push(options?.cwd);
    if (args[0] === 'run') {
      if (world.failRun) return { code: 1, stdout: '', stderr: 'not logged in' };
      // A warmup opens the 5h window of that account; the active login does not change.
      const a = world.accounts.find((x) => x.number === Number(args[1]));
      if (a) { a.p5 = 1; a.r5 = '2030-01-01T05:00:00Z'; }
      return { code: 0, stdout: 'ok', stderr: '' };
    }
    if (args[0] === 'list') {
      return {
        code: 0,
        stderr: '',
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: world.active,
          accounts: world.accounts.map((a) => ({
            number: a.number,
            email: `acc${a.number}@example.com`,
            alias: `acc${a.number}`,
            active: a.number === world.active,
            usageStatus: a.status ?? 'ok',
            usage: {
              fiveHour: a.p5 === null ? undefined : { pct: a.p5, ...(a.r5 === null ? {} : { resetsAt: a.r5 ?? '2030-01-01T00:00:00Z' }) },
              sevenDay: a.p7 === null ? undefined : { pct: a.p7, ...(a.r7 === null ? {} : { resetsAt: a.r7 ?? `2030-01-07T${String(a.number % 24).padStart(2, '0')}:00:00Z` }) },
            },
            plan: { label: 'Pro' },
            usageAgeSeconds: 2,
            ...(a.disabled ? { disabled: true } : {}),
          })),
        }),
      };
    }
    if (args[0] === 'switch') {
      if (world.failSwitch) return { code: 1, stdout: '', stderr: 'boom' };
      world.active = Number(args[1]);
      return { code: 0, stdout: `Switched to ${args[1]}`, stderr: '' };
    }
    return { code: 2, stdout: '', stderr: 'unknown command' };
  };
  return { world, run };
};
