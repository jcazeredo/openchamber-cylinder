import type { AccountPolicy, Policy, State, StopResume, TieBreak } from './types.ts';

export const DEFAULT_ACCOUNT: AccountPolicy = { reserve5h: 0, reserve7d: 0, priority: 0, enabled: true, warmup: true };

export const DEFAULT_POLICY: Policy = {
  version: 1,
  auto: false,
  intervalSeconds: 60,
  cooldownSeconds: 300,
  manualHoldMinutes: 60,
  hysteresisPct: 5,
  strategy: { tieBreak: 'reset7d', returnToPriority: true },
  defaults: { ...DEFAULT_ACCOUNT },
  accounts: {},
  stop: { enabled: true, resume: 'auto' },
  warmup: { enabled: false, times: ['06:00'], keepAlive: false, activeFrom: '07:00', activeTo: '23:00', model: 'haiku' },
};

export const DEFAULT_STATE: State = {
  version: 1,
  lastSwitchAt: null,
  lastTickAt: null,
  lastError: null,
  activeNumber: null,
  accounts: [],
  events: [],
  warmedAt: {},
  warmupFired: [],
  hold: null,
  stop: null,
  override: null,
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/** "6:5" → "06:05"; anything else → null. */
export const normalizeTime = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const m = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};

const reserve = (v: Record<string, unknown>, key: 'reserve5h' | 'reserve7d', fallback: number) => num(v[key], fallback, 0, 99);

export const normalizeAccountPolicy = (value: unknown, fallback: AccountPolicy = DEFAULT_ACCOUNT): AccountPolicy => {
  const v = isObject(value) ? value : {};
  return {
    reserve5h: reserve(v, 'reserve5h', fallback.reserve5h),
    reserve7d: reserve(v, 'reserve7d', fallback.reserve7d),
    priority: Math.round(num(v.priority, fallback.priority, -100, 100)),
    enabled: bool(v.enabled, fallback.enabled),
    warmup: bool(v.warmup, fallback.warmup),
  };
};

const TIE_BREAKS: TieBreak[] = ['reset7d', 'reset5h', 'room'];
const RESUMES: StopResume[] = ['auto', 'manual'];

export const normalizePolicy = (value: unknown): Policy => {
  const v = isObject(value) ? value : {};
  const D = DEFAULT_POLICY;
  const defaults = normalizeAccountPolicy(v.defaults, D.defaults);
  const accounts: Record<string, AccountPolicy> = {};
  if (isObject(v.accounts)) {
    for (const [key, entry] of Object.entries(v.accounts)) {
      if (!/^\d+$/.test(key)) continue;
      accounts[key] = normalizeAccountPolicy(entry, defaults);
    }
  }
  const s = isObject(v.strategy) ? v.strategy : {};
  const w = isObject(v.warmup) ? v.warmup : {};
  const st = isObject(v.stop) ? v.stop : {};
  const times = Array.isArray(w.times)
    ? [...new Set(w.times.map(normalizeTime).filter((t): t is string => t !== null))].sort().slice(0, 12)
    : [...D.warmup.times];
  const model = typeof w.model === 'string' && /^[a-z0-9.\-[\]]{1,40}$/i.test(w.model.trim()) ? w.model.trim() : D.warmup.model;
  return {
    version: 1,
    auto: bool(v.auto, D.auto),
    intervalSeconds: Math.round(num(v.intervalSeconds, D.intervalSeconds, 15, 3600)),
    cooldownSeconds: Math.round(num(v.cooldownSeconds, D.cooldownSeconds, 0, 86_400)),
    manualHoldMinutes: Math.round(num(v.manualHoldMinutes, D.manualHoldMinutes, 0, 24 * 60)),
    hysteresisPct: num(v.hysteresisPct, D.hysteresisPct, 0, 50),
    strategy: {
      tieBreak: TIE_BREAKS.includes(s.tieBreak as TieBreak) ? (s.tieBreak as TieBreak) : D.strategy.tieBreak,
      returnToPriority: bool(s.returnToPriority, D.strategy.returnToPriority),
    },
    defaults,
    accounts,
    stop: {
      enabled: bool(st.enabled, D.stop.enabled),
      resume: RESUMES.includes(st.resume as StopResume) ? (st.resume as StopResume) : D.stop.resume,
    },
    warmup: {
      enabled: bool(w.enabled, D.warmup.enabled),
      times,
      keepAlive: bool(w.keepAlive, D.warmup.keepAlive),
      activeFrom: normalizeTime(w.activeFrom) ?? D.warmup.activeFrom,
      activeTo: normalizeTime(w.activeTo) ?? D.warmup.activeTo,
      model,
    },
  };
};

export const policyFor = (policy: Policy, account: number): AccountPolicy =>
  policy.accounts[String(account)] ?? policy.defaults;

const record = <T>(value: unknown, check: (x: unknown) => x is T): Record<string, T> => {
  if (!isObject(value)) return {};
  const out: Record<string, T> = {};
  for (const [k, x] of Object.entries(value)) if (check(x)) out[k] = x;
  return out;
};
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export const normalizeState = (value: unknown): State => {
  const v = isObject(value) ? value : {};
  const n = (x: unknown) => (isNum(x) ? x : null);
  const kinds = new Set(['switch', 'warmup', 'info', 'error']);
  return {
    version: 1,
    lastSwitchAt: n(v.lastSwitchAt),
    lastTickAt: n(v.lastTickAt),
    lastError: typeof v.lastError === 'string' ? v.lastError : null,
    activeNumber: n(v.activeNumber),
    accounts: Array.isArray(v.accounts) ? (v.accounts as State['accounts']) : [],
    events: Array.isArray(v.events)
      ? (v.events as State['events']).filter((e) => isObject(e) && kinds.has(e.kind)).slice(-80)
      : [],
    warmedAt: record(v.warmedAt, isNum),
    warmupFired: Array.isArray(v.warmupFired) ? (v.warmupFired as unknown[]).filter((x): x is string => typeof x === 'string').slice(-40) : [],
    hold: isObject(v.hold) && isNum(v.hold.account) && isNum(v.hold.until) ? { account: v.hold.account, until: v.hold.until } : null,
    stop: isObject(v.stop) && isNum(v.stop.since)
      ? { since: v.stop.since, reason: typeof v.stop.reason === 'string' ? v.stop.reason : '', ...(v.stop.untilRoom === true ? { untilRoom: true } : {}) }
      : null,
    override: isObject(v.override) && isNum(v.override.until) ? { until: v.override.until } : null,
  };
};
