// The OpenCode plugin shipped inside the extension (contributes.opencodePlugin).
// When Claude refuses a request for a usage limit, it asks the shared
// controller to switch accounts right away and retries the same step.
// During an emergency stop (every account at its reserve) it refuses every
// Claude request and interrupts the session, so nothing eats the reserves.

import { platform } from 'node:os';

import { createController } from '../core/controller.ts';
import { makeRunner, resolveCswap } from '../core/cswap.ts';
import { createStore, stateDir } from '../core/store.ts';

export const CLAUDE_PROVIDER = 'claude-agent';
const REPORT_MS = 60_000;
const MAX_RESCUES_PER_SESSION = 3;
const RESCUE_WINDOW_MS = 10 * 60_000;

export type PluginContext = {
  session: {
    hook: (name: string, handler: (event: any) => unknown, filter?: { providerID?: string }) => Promise<unknown>;
    interrupt?: (input: { sessionID: string }) => Promise<unknown>;
  };
};

/** session hook 'model.request': runs before every model call. */
export type ModelRequestEvent = { sessionID: string; kind?: string };

export const STOP_MESSAGE = 'cylinder: every Claude account reached its reserve, so Claude sessions are stopped. Open Cylinder to continue anyway or change the reserves.';

export type RetryEvent = {
  sessionID: string;
  model: { providerID: string; id: string };
  error?: { type?: string; message?: string; response?: { body?: string } };
  decision?: { retry: boolean; delay?: number };
};

const LIMIT_TYPES = new Set(['provider.quota', 'provider.rate-limit', 'provider.budget-limit']);
const LIMIT_TEXT = /subscription limit reached|usage limit|rate[ _-]?limit|limit reached|\b429\b|resets at/i;

export const isClaudeLimit = (event: RetryEvent): boolean => {
  if (event.model?.providerID !== CLAUDE_PROVIDER) return false;
  if (event.error?.type && LIMIT_TYPES.has(event.error.type)) return true;
  return LIMIT_TEXT.test(`${event.error?.message ?? ''} ${event.error?.response?.body ?? ''}`);
};

export const createPlugin = (ctx: PluginContext, env: Record<string, string | undefined> = process.env) => {
  const store = createStore(stateDir(env));
  const bin = resolveCswap(env);
  const run = bin ? makeRunner(bin, env) : async () => ({ code: 127, stdout: '', stderr: 'cswap not found' });
  const controller = createController({ store, run });
  const rescues = new Map<string, number[]>();
  let lastError: string | null = null;

  const report = async () => {
    store.writePluginReport({ version: 1, at: Date.now(), pid: process.pid, lastError });
  };

  const allowRescue = (sessionID: string) => {
    const now = Date.now();
    const recent = (rescues.get(sessionID) ?? []).filter((t) => now - t < RESCUE_WINDOW_MS);
    if (recent.length >= MAX_RESCUES_PER_SESSION) return false;
    rescues.set(sessionID, [...recent, now]);
    return true;
  };

  const stopped = () => {
    try {
      return store.readState().stop !== null;
    } catch {
      return false;
    }
  };

  /** model.request hook (Claude only): refuse the call while sessions are stopped. */
  const onModelRequest = (event: ModelRequestEvent) => {
    if (!stopped()) return;
    if (event.sessionID && ctx.session.interrupt) void ctx.session.interrupt({ sessionID: event.sessionID }).catch(() => {});
    throw new Error(STOP_MESSAGE);
  };

  /** retry hook: Claude refused for a limit in the middle of a turn. */
  const onRetry = async (event: RetryEvent) => {
    if (event.model?.providerID === CLAUDE_PROVIDER && stopped()) {
      event.decision = { retry: false };
      return;
    }
    if (!isClaudeLimit(event) || !allowRescue(event.sessionID)) return;
    try {
      const before = store.readState().activeNumber;
      const { state } = await controller.tick({ limitedAccount: before });
      if (state.stop) {
        event.decision = { retry: false };
      } else if (state.activeNumber !== null && state.activeNumber !== before) {
        // Claude Code reads the new login on its next request; the macOS Keychain cache can take ~30 s.
        event.decision = { retry: true, delay: platform() === 'darwin' ? 35_000 : 3_000 };
      }
      lastError = null;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  };

  return { report, onRetry, onModelRequest, store, controller };
};

export default {
  id: 'cylinder',
  setup: async (ctx: PluginContext) => {
    const plugin = createPlugin(ctx);
    await ctx.session.hook('retry', (event: RetryEvent) => plugin.onRetry(event));
    await ctx.session.hook('model.request', (event: ModelRequestEvent) => plugin.onModelRequest(event), { providerID: CLAUDE_PROVIDER });
    const reportTimer = setInterval(() => { void plugin.report(); }, REPORT_MS);
    reportTimer.unref?.();
    void plugin.report();
    return () => { clearInterval(reportTimer); };
  },
};
