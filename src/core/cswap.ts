// Talks to the cswap CLI. cswap owns every Claude token; this module only
// reads `cswap list --json` and runs `cswap switch <n>`.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

import type { Account, UsageWindow } from './types.ts';

export type CswapRunner = (args: string[], timeoutMs: number, options?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;

export const resolveCswap = (env: Record<string, string | undefined> = process.env): string | null => {
  const explicit = env.CYLINDER_CSWAP;
  if (explicit && existsSync(explicit)) return explicit;
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, 'cswap');
    if (existsSync(candidate)) return candidate;
  }
  const home = env.HOME || homedir();
  for (const candidate of [join(home, '.local', 'bin', 'cswap'), '/opt/homebrew/bin/cswap', '/usr/local/bin/cswap']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
};

export const makeRunner = (bin: string, env: Record<string, string | undefined> = process.env): CswapRunner =>
  (args, timeoutMs, options = {}) =>
    new Promise((resolve) => {
      const child = execFile(
        bin,
        args,
        { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...env, NO_COLOR: '1', TERM: 'dumb' }, ...(options.cwd ? { cwd: options.cwd } : {}) },
        (error, stdout, stderr) => {
          const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
          resolve({ code, stdout: String(stdout), stderr: String(stderr) });
        },
      );
      child.stdin?.end();
    });

const toEpoch = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};

const toWindow = (value: unknown): UsageWindow => {
  if (typeof value !== 'object' || value === null) return { pct: null, resetsAt: null };
  const w = value as Record<string, unknown>;
  return {
    pct: typeof w.pct === 'number' && Number.isFinite(w.pct) ? w.pct : null,
    resetsAt: toEpoch(w.resetsAt),
  };
};

export const maskEmail = (email: string): string => {
  const at = email.indexOf('@');
  if (at <= 0) return email ? `${email.slice(0, 2)}…` : '';
  return `${email.slice(0, Math.min(2, at))}…@${email.slice(at + 1)}`;
};

/** Parses `cswap list --json` (schemaVersion 1). Throws on anything else. */
export const parseList = (stdout: string): { active: number | null; accounts: Account[] } => {
  const data = JSON.parse(stdout) as Record<string, unknown>;
  if (data.schemaVersion !== 1 || !Array.isArray(data.accounts)) throw new Error('cswap list --json: unexpected format');
  const accounts: Account[] = [];
  for (const raw of data.accounts as Record<string, unknown>[]) {
    if (typeof raw?.number !== 'number') continue;
    const email = typeof raw.email === 'string' ? raw.email : '';
    const alias = typeof raw.alias === 'string' && raw.alias.trim() ? raw.alias.trim() : null;
    const usage = (typeof raw.usage === 'object' && raw.usage !== null ? raw.usage : {}) as Record<string, unknown>;
    const previous = (typeof raw.lastGoodUsage === 'object' && raw.lastGoodUsage !== null ? raw.lastGoodUsage : {}) as Record<string, unknown>;
    const previousAt = toEpoch(raw.lastGoodFetchedAt);
    const lastGoodUsage = previousAt !== null && (toWindow(previous.fiveHour).pct !== null || toWindow(previous.sevenDay).pct !== null)
      ? { fiveHour: toWindow(previous.fiveHour), sevenDay: toWindow(previous.sevenDay), at: previousAt }
      : null;
    const plan = typeof raw.plan === 'object' && raw.plan !== null ? (raw.plan as Record<string, unknown>).label : null;
    accounts.push({
      number: raw.number,
      label: alias ?? maskEmail(email),
      email,
      plan: typeof plan === 'string' ? plan : null,
      active: raw.active === true,
      usageStatus: typeof raw.usageStatus === 'string' ? raw.usageStatus : 'unknown',
      fiveHour: toWindow(usage.fiveHour),
      sevenDay: toWindow(usage.sevenDay),
      usageAgeSeconds: typeof raw.usageAgeSeconds === 'number' ? raw.usageAgeSeconds : null,
      lastGoodUsage,
    });
  }
  const active = typeof data.activeAccountNumber === 'number' ? data.activeAccountNumber : (accounts.find((a) => a.active)?.number ?? null);
  // `cswap disable N` takes an entry out of use: it is not listed here, unless it is the active login.
  const disabled = new Set((data.accounts as Record<string, unknown>[])
    .filter((raw) => typeof raw?.number === 'number' && raw.disabled === true)
    .map((raw) => raw.number as number));
  return { active, accounts: accounts.filter((a) => !disabled.has(a.number) || a.active || a.number === active) };
};

export class CswapError extends Error {}

export const listAccounts = async (run: CswapRunner) => {
  const result = await run(['list', '--json'], 90_000);
  if (result.code !== 0) throw new CswapError(`cswap list failed (exit ${result.code}): ${result.stderr.trim().slice(0, 300)}`);
  return parseList(result.stdout);
};

/**
 * Starts an account's 5-hour window: one tiny Claude Code request through
 * `cswap run N`, which launches Claude as that account in this process only
 * (the active login is untouched). Runs in an empty folder, with no tools,
 * no MCP servers and no saved session.
 */
export const warmupArgs = (accountNumber: number, model: string): string[] => {
  if (!Number.isInteger(accountNumber) || accountNumber <= 0) throw new CswapError('invalid account number');
  if (!/^[a-z0-9.\-[\]]{1,40}$/i.test(model)) throw new CswapError('invalid model');
  return [
    'run', String(accountNumber), '--no-share-history', '--',
    '-p', 'Reply with the single word: ok',
    '--model', model,
    '--max-turns', '1',
    '--no-session-persistence',
    '--tools', '',
    '--strict-mcp-config',
  ];
};

export const warmupAccount = async (run: CswapRunner, accountNumber: number, model: string, cwd: string) => {
  const result = await run(warmupArgs(accountNumber, model), 120_000, { cwd });
  if (result.code !== 0) throw new CswapError(`starting the window of account #${accountNumber} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  return result.stdout.trim().slice(0, 200);
};

export const switchAccount = async (run: CswapRunner, accountNumber: number) => {
  if (!Number.isInteger(accountNumber) || accountNumber <= 0) throw new CswapError('invalid account number');
  const result = await run(['switch', String(accountNumber)], 90_000);
  if (result.code !== 0) throw new CswapError(`cswap switch ${accountNumber} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
};
