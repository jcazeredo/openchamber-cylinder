// The switching rules. Pure: no I/O, no clock reads; times come in as arguments.

import { policyFor } from './policy.ts';
import type { Account, AccountView, Decision, Policy, State } from './types.ts';

const FIVE_HOURS = 5 * 3600_000;
const ONE_WEEK = 7 * 24 * 3600_000;

export const known = (account: Account): boolean =>
  account.usageStatus === 'ok' && account.fiveHour.pct !== null && account.sevenDay.pct !== null;

// ---- views --------------------------------------------------------------------

export const viewAccount = (account: Account, policy: Policy, now: number): AccountView => {
  const p = policyFor(policy, account.number);
  const limit5h = 100 - p.reserve5h;
  const limit7d = 100 - p.reserve7d;
  const r5 = account.fiveHour.resetsAt;
  const idle5h = r5 === null || r5 <= now;
  const base = { ...account, policy: p, limit5h, limit7d, idle5h };
  if (!known(account)) return { ...base, over: false, exhausted: false, room: null };
  // A window whose reset time already passed is fresh again even if cswap still shows the old number.
  const p5 = idle5h && r5 !== null ? 0 : (account.fiveHour.pct ?? 0);
  const r7 = account.sevenDay.resetsAt;
  const p7 = r7 !== null && r7 <= now ? 0 : (account.sevenDay.pct ?? 0);
  return {
    ...base,
    over: p5 >= limit5h || p7 >= limit7d,
    exhausted: p5 >= 100 || p7 >= 100,
    room: Math.min(limit5h - p5, limit7d - p7),
  };
};

const resetKey = (v: AccountView, tieBreak: Policy['strategy']['tieBreak'], now: number): number => {
  if (tieBreak === 'reset7d') return v.sevenDay.resetsAt ?? now + ONE_WEEK;
  if (tieBreak === 'reset5h') return v.idle5h ? now + FIVE_HOURS : (v.fiveHour.resetsAt ?? now + FIVE_HOURS);
  return -(v.room ?? 0);
};

export const available = (v: AccountView, policy: Policy): boolean =>
  v.policy.enabled && v.room !== null && v.room >= policy.hysteresisPct;

/** Accounts that could take over, best first: priority, then the chosen tie-break. */
export const rankCandidates = (views: AccountView[], policy: Policy, now: number, exclude: number | null = null): AccountView[] =>
  views
    .filter((v) => v.number !== exclude && available(v, policy))
    .sort((a, b) =>
      b.policy.priority - a.policy.priority
      || resetKey(a, policy.strategy.tieBreak, now) - resetKey(b, policy.strategy.tieBreak, now)
      || a.number - b.number);

// ---- decision -----------------------------------------------------------------

export type DecideInput = {
  accounts: Account[];
  policy: Policy;
  state: Pick<State, 'lastSwitchAt'> & { hold?: State['hold'] };
  now: number;
  /** Claude refused a request for a usage limit on the active account just now. */
  activeHardLimited?: boolean;
};

const keep = (reason: string): Decision => ({ switchTo: null, reason });

export const decide = ({ accounts, policy, state, now, activeHardLimited = false }: DecideInput): Decision => {
  if (!policy.auto) return keep('auto-off');

  const views = accounts.map((a) => viewAccount(a, policy, now));
  const active = views.find((v) => v.active) ?? null;
  const cooledDown = state.lastSwitchAt === null || now - state.lastSwitchAt >= policy.cooldownSeconds * 1000;

  if (active === null) {
    const best = rankCandidates(views, policy, now)[0];
    if (best) return { switchTo: best.number, reason: 'no-active-account' };
    return keep(views.length > 0 ? 'all-over' : 'no-accounts');
  }

  // A manual choice holds until it expires, the account runs out, or Claude refuses it.
  const held = state.hold && state.hold.until > now && state.hold.account === active.number;
  if (held && !activeHardLimited && !active.exhausted) return keep('manual-hold');

  const activeBad = activeHardLimited || active.over || active.exhausted || !active.policy.enabled;
  if (activeBad) {
    const best = rankCandidates(views, policy, now, active.number)[0];
    const urgent = activeHardLimited || active.exhausted;
    if (best && (urgent || cooledDown)) {
      return { switchTo: best.number, reason: activeHardLimited ? 'limit-hit' : active.exhausted ? 'exhausted' : !active.policy.enabled ? 'active-disabled' : 'over-line' };
    }
    return keep(best ? 'cooldown' : 'all-over');
  }

  if (!known(active)) return keep('usage-unknown');

  // A higher-priority account has room again (after its reset, for example).
  if (policy.strategy.returnToPriority) {
    const best = rankCandidates(views, policy, now, active.number)[0];
    if (best && best.policy.priority > active.policy.priority && cooledDown) {
      return { switchTo: best.number, reason: 'prefer-priority' };
    }
  }
  return keep('ok');
};

// ---- warmup -------------------------------------------------------------------

export const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export const insideHours = (localMinutes: number, from: string, to: string): boolean => {
  const a = minutesOf(from);
  const b = minutesOf(to);
  if (a === b) return true;
  return a < b ? localMinutes >= a && localMinutes < b : localMinutes >= a || localMinutes < b;
};

export type LocalTime = { day: string; minutes: number };

export type WarmupPlan = { numbers: number[]; fired: string[]; reason: 'scheduled' | 'keep-alive' | 'manual' | null };

/** How long a scheduled time stays due (the service may be busy or the computer asleep). */
const SCHEDULE_GRACE_MIN = 90;
const REWARM_AFTER_MS = 20 * 60_000;

/**
 * Which idle accounts get their 5-hour window started now. An account qualifies
 * when its window is not running, it is under its 7-day line, warmup is on for
 * it, and nobody started it in the last 20 minutes.
 */
export const planWarmup = ({ accounts, policy, state, now, local, manual = false }: {
  accounts: Account[];
  policy: Policy;
  state: Pick<State, 'warmedAt' | 'warmupFired'>;
  now: number;
  local: LocalTime;
  manual?: boolean;
}): WarmupPlan => {
  const none: WarmupPlan = { numbers: [], fired: [], reason: null };
  if (!manual && !policy.warmup.enabled) return none;

  const due = manual
    ? []
    : policy.warmup.times.filter((t) => {
      const delta = local.minutes - minutesOf(t);
      return delta >= 0 && delta < SCHEDULE_GRACE_MIN && !state.warmupFired.includes(`${local.day} ${t}`);
    });
  const keepAlive = !manual && policy.warmup.keepAlive && insideHours(local.minutes, policy.warmup.activeFrom, policy.warmup.activeTo);
  if (!manual && due.length === 0 && !keepAlive) return none;

  const numbers = accounts.map((a) => viewAccount(a, policy, now))
    .filter((v) => known(v) && v.idle5h && v.policy.enabled && v.policy.warmup)
    .filter((v) => (v.sevenDay.pct ?? 0) < v.limit7d && !v.exhausted)
    .filter((v) => now - (state.warmedAt[String(v.number)] ?? 0) > REWARM_AFTER_MS)
    .map((v) => v.number)
    .sort((a, b) => a - b);
  return {
    numbers,
    fired: due.map((t) => `${local.day} ${t}`),
    reason: manual ? 'manual' : due.length > 0 ? 'scheduled' : numbers.length > 0 ? 'keep-alive' : null,
  };
};
