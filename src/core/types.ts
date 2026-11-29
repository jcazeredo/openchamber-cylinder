// Shared shapes for the service, the OpenCode plugin and the panel.

/** Rules for one cswap account. */
export type AccountPolicy = {
  /** Percent of the 5-hour window kept unused: automatic switching moves on at 100 - reserve. */
  reserve5h: number;
  /** Percent of the 7-day window kept unused. */
  reserve7d: number;
  /** Higher is used first. */
  priority: number;
  /** false keeps the account out of automatic rotation (manual "Use" still works). */
  enabled: boolean;
  /** Start its 5-hour window with a tiny request when it sits idle (see Policy.warmup). */
  warmup: boolean;
};

export type TieBreak = 'reset7d' | 'reset5h' | 'room';
export type StopResume = 'auto' | 'manual';

export type Policy = {
  version: 1;
  /** Automatic switching on/off. Manual buttons always work. */
  auto: boolean;
  intervalSeconds: number;
  /** Minimum seconds between two proactive switches (ignored when the active account is exhausted). */
  cooldownSeconds: number;
  /** After "Use", automatic switching leaves that account alone this long (0 = not at all). */
  manualHoldMinutes: number;
  /** A candidate must have at least this many points of room before its reserve. */
  hysteresisPct: number;
  strategy: {
    /** Among accounts with the same priority. */
    tieBreak: TieBreak;
    /** Go back to a higher-priority account as soon as it has room again. */
    returnToPriority: boolean;
  };
  /** Rules for accounts that have no entry yet. */
  defaults: AccountPolicy;
  /** Keyed by the cswap account number. */
  accounts: Record<string, AccountPolicy>;
  /** Emergency stop: when every account in rotation reached its reserve, Claude sessions stop. */
  stop: {
    enabled: boolean;
    /** 'auto': sessions run again as soon as an account has room; 'manual': only after "Resume". */
    resume: StopResume;
  };
  warmup: {
    enabled: boolean;
    /** Local times (HH:MM) at which every idle account with warmup on gets its window started. */
    times: string[];
    /** Restart an account's window as soon as it ends, inside activeFrom..activeTo. */
    keepAlive: boolean;
    activeFrom: string;
    activeTo: string;
    /** Claude Code model for the ping. */
    model: string;
  };
};

export type UsageWindow = { pct: number | null; resetsAt: number | null };

export type Account = {
  number: number;
  /** cswap alias, or a masked email when there is none. */
  label: string;
  email: string;
  plan: string | null;
  active: boolean;
  /** "ok" when cswap read the usage; anything else means the numbers are unknown. */
  usageStatus: string;
  fiveHour: UsageWindow;
  sevenDay: UsageWindow;
  usageAgeSeconds: number | null;
  /** cswap's previous reading, for display only; never used to decide a switch. */
  lastGoodUsage?: { fiveHour: UsageWindow; sevenDay: UsageWindow; at: number } | null;
};

export type EngineEvent = {
  at: number;
  kind: 'switch' | 'warmup' | 'info' | 'error';
  message: string;
};

export type State = {
  version: 1;
  lastSwitchAt: number | null;
  lastTickAt: number | null;
  lastError: string | null;
  activeNumber: number | null;
  /** cswap accounts that are not disabled (`cswap disable`); the active one is always kept. */
  accounts: Account[];
  events: EngineEvent[];
  /** account → last time its window was started by us. */
  warmedAt: Record<string, number>;
  /** "YYYY-MM-DD HH:MM" of scheduled warmups already done. */
  warmupFired: string[];
  /** Manual choice: automatic switching keeps this account until `until` (unless it runs out). */
  hold: { account: number; until: number } | null;
  /** Set while Claude sessions are stopped: the plugin refuses every Claude request. */
  stop: { since: number; reason: string; untilRoom?: boolean } | null;
  /** "Continue anyway": no stop until `until` (the next reset of an account in rotation). */
  override: { until: number } | null;
};

export type Decision = {
  switchTo: number | null;
  reason: string;
};

export type AccountView = Account & {
  policy: AccountPolicy;
  /** Usage where automatic switching moves on (100 - reserve). */
  limit5h: number;
  limit7d: number;
  over: boolean;
  exhausted: boolean;
  room: number | null;
  /** The 5-hour window is not running (no reset time, or it already passed). */
  idle5h: boolean;
};

/** What the OpenCode plugin publishes for the panel. */
export type PluginReport = {
  version: 1;
  at: number;
  pid: number;
  lastError: string | null;
};
