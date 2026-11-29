// One place that reads usage, decides, acts and records. Used by the service
// loop, the panel's buttons (through the service) and the OpenCode plugin.

import { listAccounts, switchAccount, warmupAccount, type CswapRunner } from './cswap.ts';
import { describe } from './describe.ts';
import { rememberUsage } from './display-usage.ts';
import { decide, planWarmup, viewAccount, type LocalTime } from './engine.ts';
import type { Store } from './store.ts';
import type { Decision, EngineEvent, Policy, State } from './types.ts';

export type Controller = ReturnType<typeof createController>;

export type TickResult = { state: State; decision: Decision | null; switched: number | null; warmed: number[] };

export const localTime = (at: number): LocalTime => {
  const d = new Date(at);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { day, minutes: d.getHours() * 60 + d.getMinutes() };
};

export const createController = ({ store, run, now = () => Date.now(), local = localTime }: {
  store: Store;
  run: CswapRunner;
  now?: () => number;
  local?: (at: number) => LocalTime;
}) => {
  const push = (state: State, kind: EngineEvent['kind'], message: string) => {
    state.events = [...state.events, { at: now(), kind, message }].slice(-80);
  };

  /** Reads cswap (disabled entries are already left out). */
  const refresh = async (state: State, _policy: Policy) => {
    const { active, accounts } = await listAccounts(run);
    const previous = new Map(state.accounts.map((a) => [a.number, a]));
    state.accounts = accounts.map((a) => rememberUsage(a, previous.get(a.number), now()));
    state.activeNumber = active;
    state.lastTickAt = now();
    state.lastError = null;
  };

  /**
   * The emergency stop. Stops when automatic switching found nowhere to go
   * and the active account itself is at its reserve (or Claude refused it).
   * Returns true when sessions are stopped after this tick.
   */
  const updateStop = (state: State, policy: Policy, decision: Decision, activeHardLimited: boolean): boolean => {
    const t = now();
    if (state.override && state.override.until <= t) state.override = null;
    const active = state.accounts.find((a) => a.active);
    const activeView = active ? viewAccount(active, policy, t) : null;
    const atReserve = decision.reason === 'all-over' && (activeHardLimited || !activeView || activeView.over || activeView.exhausted);
    if (!policy.auto || !policy.stop.enabled) {
      if (state.stop) push(state, 'info', policy.auto ? 'Emergency stop turned off: Claude sessions run again' : 'Automatic switching is off: Claude sessions run again');
      state.stop = null;
      return false;
    }
    if (!atReserve) {
      // A fresh "Continue anyway" is only needed for the next time.
      state.override = null;
      if (state.stop && (policy.stop.resume === 'auto' || state.stop.untilRoom)) {
        push(state, 'info', `Claude sessions run again: ${describe(decision.reason)}`);
        state.stop = null;
      }
      return state.stop !== null;
    }
    if (state.override || state.stop) return state.stop !== null;
    state.stop = { since: t, reason: describe(decision.reason) };
    push(state, 'error', `Claude sessions stopped: ${describe(decision.reason)}`);
    return true;
  };

  /** The next reset of an account in rotation: how long "Continue anyway" lasts. */
  const nextReset = (state: State, policy: Policy): number => {
    const t = now();
    const resets = state.accounts
      .map((a) => viewAccount(a, policy, t))
      .filter((v) => v.policy.enabled || v.active)
      .flatMap((v) => [v.fiveHour.resetsAt, v.sevenDay.resetsAt])
      .filter((r): r is number => r !== null && r > t);
    return resets.length ? Math.min(...resets) : t + 60 * 60_000;
  };

  /** Warmups run outside the lock: a Claude Code request takes seconds. */
  const runWarmups = async (numbers: number[], policy: Policy, why: string): Promise<number[]> => {
    const done: number[] = [];
    const failures: string[] = [];
    for (const n of numbers) {
      try {
        await warmupAccount(run, n, policy.warmup.model, store.scratchDir());
        done.push(n);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (done.length || failures.length) {
      await store.withLock(async () => {
        const state = store.readState();
        if (done.length) push(state, 'warmup', `5h session started (${why}): ${done.map((n) => `#${n}`).join(', ')}`);
        for (const f of failures) push(state, 'error', f);
        store.writeState(state);
      });
    }
    return done;
  };

  return {
    /**
     * Reads usage and, when automatic switching is on, acts on it.
     * `limitedAccount`: the account that was active when Claude refused a
     * request for a usage limit (the plugin reads it before calling). The hint
     * only counts while that account is still the active one, so two sessions
     * hitting the same limit cause one switch, not two.
     */
    tick: async ({ limitedAccount, warmup = true }: { limitedAccount?: number | null; warmup?: boolean } = {}): Promise<TickResult> => {
      let toWarm: number[] = [];
      let warmReason = '';
      const result = await store.withLock(async (): Promise<TickResult> => {
        const state = store.readState();
        const policy = store.readPolicy();
        try {
          await refresh(state, policy);
        } catch (error) {
          state.lastError = error instanceof Error ? error.message : String(error);
          state.lastTickAt = now();
          store.writeState(state);
          return { state, decision: null, switched: null, warmed: [] };
        }

        const activeHardLimited = limitedAccount !== undefined && (limitedAccount === null || limitedAccount === state.activeNumber);
        const decision = decide({ accounts: state.accounts, policy, state, now: now(), activeHardLimited });
        let switched: number | null = null;
        if (decision.switchTo !== null && decision.switchTo !== state.activeNumber) {
          const from = state.activeNumber;
          try {
            await switchAccount(run, decision.switchTo);
            switched = decision.switchTo;
            state.lastSwitchAt = now();
            push(state, 'switch', `Account #${from ?? '?'} → #${decision.switchTo}: ${describe(decision.reason)}`);
            await refresh(state, policy).catch(() => {
              state.activeNumber = decision.switchTo;
              state.accounts = state.accounts.map((a) => ({ ...a, active: a.number === decision.switchTo }));
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            state.lastError = message;
            push(state, 'error', message);
            store.writeState(state);
            return { state, decision, switched: null, warmed: [] };
          }
        }
        if (state.hold && (state.hold.until <= now() || switched !== null || state.hold.account !== state.activeNumber)) {
          if (switched !== null && state.hold.until > now()) push(state, 'info', `Manual hold on #${state.hold.account} ended: ${describe(decision.reason)}`);
          state.hold = null;
        }
        const stopped = updateStop(state, policy, decision, activeHardLimited);
        if (!stopped && policy.auto && decision.reason === 'all-over' && (activeHardLimited || state.accounts.find((a) => a.active))
          && !state.events.slice(-5).some((e) => e.message.startsWith('Nowhere to go'))) {
          push(state, 'error', `Nowhere to go: ${describe(decision.reason)}`);
        }

        if (warmup) {
          const plan = planWarmup({ accounts: state.accounts, policy, state, now: now(), local: local(now()) });
          state.warmupFired = [...state.warmupFired, ...plan.fired].slice(-40);
          if (plan.numbers.length) {
            for (const n of plan.numbers) state.warmedAt[String(n)] = now();
            toWarm = plan.numbers;
            warmReason = plan.reason === 'scheduled' ? 'scheduled time' : 'keep windows running';
          }
        }
        store.writeState(state);
        return { state, decision, switched, warmed: [] };
      });
      if (toWarm.length) {
        result.warmed = await runWarmups(toWarm, store.readPolicy(), warmReason);
        result.state = store.readState();
      }
      return result;
    },

    /** "Start idle sessions now": start the 5h session of every idle account, whatever the schedule says. */
    warmupNow: async () => {
      const numbers = await store.withLock(async () => {
        const state = store.readState();
        const policy = store.readPolicy();
        await refresh(state, policy);
        const plan = planWarmup({ accounts: state.accounts, policy, state, now: now(), local: local(now()), manual: true });
        for (const n of plan.numbers) state.warmedAt[String(n)] = now();
        if (!plan.numbers.length) push(state, 'info', 'Start idle sessions now: no account has an idle 5h session');
        store.writeState(state);
        return plan.numbers;
      });
      await runWarmups(numbers, store.readPolicy(), 'manual');
      return store.readState();
    },

    /** "Use this account": a manual switch, held for manualHoldMinutes. */
    useAccount: (accountNumber: number) =>
      store.withLock(async () => {
        const state = store.readState();
        const policy = store.readPolicy();
        if (!state.accounts.some((a) => a.number === accountNumber) && state.accounts.length > 0) {
          throw new Error(`account #${accountNumber} is not an enabled cswap account`);
        }
        const from = state.activeNumber;
        if (from !== accountNumber) {
          await switchAccount(run, accountNumber);
          state.lastSwitchAt = now();
          push(state, 'switch', `Account #${from ?? '?'} → #${accountNumber}: manual switch`);
        }
        state.hold = policy.manualHoldMinutes > 0 ? { account: accountNumber, until: now() + policy.manualHoldMinutes * 60_000 } : null;
        await refresh(state, policy).catch((error) => { state.lastError = String(error?.message ?? error); });
        store.writeState(state);
        return state;
      }),

    /** End a manual hold: automatic switching may act again right away. */
    releaseHold: () =>
      store.withLock(async () => {
        const state = store.readState();
        if (state.hold) push(state, 'info', `Account #${state.hold.account} released to automatic switching`);
        state.hold = null;
        // An explicit request: the cooldown of the manual switch must not delay it.
        state.lastSwitchAt = null;
        store.writeState(state);
        return state;
      }),

    /** "Continue anyway": Claude sessions run until the next reset, even past the reserves. */
    continueAnyway: () =>
      store.withLock(async () => {
        const state = store.readState();
        const policy = store.readPolicy();
        await refresh(state, policy).catch(() => {});
        const until = nextReset(state, policy);
        state.override = { until };
        state.stop = null;
        push(state, 'info', 'Continue anyway: Claude sessions run past the reserves until the next reset');
        store.writeState(state);
        return state;
      }),

    /** "Stop again": end "Continue anyway" now; stopped until an account has room again. */
    stopAgain: () =>
      store.withLock(async () => {
        const state = store.readState();
        state.override = null;
        state.stop = { since: now(), reason: 'you chose Stop again', untilRoom: true };
        push(state, 'error', 'Stop again: Claude sessions stopped until an account has room');
        store.writeState(state);
        return state;
      }),

    /** "Resume": end a stop (it comes back on the next tick if every account is still at its reserve). */
    resume: () =>
      store.withLock(async () => {
        const state = store.readState();
        if (state.stop) push(state, 'info', 'Claude sessions resumed manually');
        state.stop = null;
        store.writeState(state);
        return state;
      }),

    record: (kind: EngineEvent['kind'], message: string) =>
      store.withLock(async () => {
        const state = store.readState();
        push(state, kind, message);
        store.writeState(state);
      }),
  };
};
