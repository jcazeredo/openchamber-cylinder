// Files shared by the service and the OpenCode plugin. Both run as the same
// user and both know HOME, so the folder is fixed: $CYLINDER_DIR, else
// $XDG_STATE_HOME/cylinder, else ~/.local/state/cylinder.

import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { normalizePolicy, normalizeState } from './policy.ts';
import type { PluginReport, Policy, State } from './types.ts';

export const stateDir = (env: Record<string, string | undefined> = process.env): string => {
  if (env.CYLINDER_DIR) return env.CYLINDER_DIR;
  const base = env.XDG_STATE_HOME || join(env.HOME || homedir(), '.local', 'state');
  return join(base, 'cylinder');
};

export type Store = ReturnType<typeof createStore>;

export const createStore = (dir: string) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* not ours to fix */ }
  const file = (name: string) => join(dir, name);

  const readJson = (name: string): unknown => {
    try { return JSON.parse(readFileSync(file(name), 'utf8')); } catch { return undefined; }
  };
  const writeJson = (name: string, value: unknown) => {
    const tmp = `${file(name)}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file(name));
  };

  return {
    dir,
    readPolicy: (): Policy => normalizePolicy(readJson('policy.json')),
    writePolicy: (policy: Policy) => writeJson('policy.json', normalizePolicy(policy)),
    readState: (): State => normalizeState(readJson('state.json')),
    writeState: (state: State) => writeJson('state.json', { ...state, events: state.events.slice(-50) }),
    readPluginReport: (): PluginReport | null => {
      const v = readJson('plugin.json') as PluginReport | undefined;
      return v && v.version === 1 ? v : null;
    },
    writePluginReport: (report: PluginReport) => writeJson('plugin.json', report),
    /** An empty folder for warmup runs, so Claude Code loads no project files. */
    scratchDir: () => {
      const d = join(dir, 'scratch');
      mkdirSync(d, { recursive: true, mode: 0o700 });
      return d;
    },

    /**
     * Runs `fn` while holding an exclusive lock (a directory, which mkdir creates
     * atomically). A lock older than `staleMs` is taken over: its holder died.
     */
    withLock: async <T>(fn: () => Promise<T>, { waitMs = 120_000, staleMs = 180_000 } = {}): Promise<T> => {
      const lock = file('lock');
      const started = Date.now();
      for (;;) {
        try {
          mkdirSync(lock);
          break;
        } catch {
          try {
            if (Date.now() - statSync(lock).mtimeMs > staleMs) { rmSync(lock, { recursive: true, force: true }); continue; }
          } catch { continue; }
          if (Date.now() - started > waitMs) throw new Error('cylinder: timed out waiting for the lock');
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      try { return await fn(); } finally { rmSync(lock, { recursive: true, force: true }); }
    },
  };
};
