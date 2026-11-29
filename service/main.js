import { createRequire as __ocCreateRequire } from 'node:module'; const require = __ocCreateRequire(import.meta.url);

// src/service/main.ts
import http from "node:http";

// node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = /* @__PURE__ */ new WeakMap();
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== void 0)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1e3));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

// node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);

// node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 6e4;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);

// node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 3e4;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
var MENTIONS_IDLE_MS = 10 * 6e4;
var ServiceHostError = class extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
};
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token2 = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token2)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token2}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== void 0)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === void 0 ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark })
  };
};

// node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);

// node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 6e4;
var TRACKER_PROVIDER_IDLE_MS = 10 * 6e4;
var QUOTA_PROVIDER_PATH = "/quota";
var QUOTA_PROVIDER_WIRE_VERSION = 1;
var QUOTA_PROVIDER_METHODS = ["usage.read"];
var QUOTA_PROVIDER_IDLE_MS = 10 * 6e4;
var isQuotaProviderMethod = (value) => QUOTA_PROVIDER_METHODS.some((method) => method === value);
var readQuotaProviderRequest = (body) => {
  let wire;
  try {
    const parsed = JSON.parse(body);
    if (Object(parsed) !== parsed || parsed === null)
      return null;
    wire = parsed;
  } catch {
    return null;
  }
  const { v, requestId, method, provider, input } = wire;
  if (v !== QUOTA_PROVIDER_WIRE_VERSION)
    return null;
  if (String(requestId) !== requestId || requestId.length === 0)
    return null;
  if (String(provider) !== provider || provider.length === 0)
    return null;
  if (String(method) !== method || !isQuotaProviderMethod(method))
    return null;
  if (Object(input) !== input || input === null || input === void 0 || Array.isArray(input))
    return null;
  const { credentials } = input;
  if (Object(credentials) !== credentials || credentials === null || Array.isArray(credentials))
    return null;
  if (Object.values(Object(credentials)).some((credential) => Object(credential) !== credential || credential === null || Array.isArray(credential)))
    return null;
  return { v: QUOTA_PROVIDER_WIRE_VERSION, requestId, method, provider, input: { credentials } };
};

// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

// src/core/cswap.ts
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
var resolveCswap = (env = process.env) => {
  const explicit = env.CYLINDER_CSWAP;
  if (explicit && existsSync(explicit)) return explicit;
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "cswap");
    if (existsSync(candidate)) return candidate;
  }
  const home = env.HOME || homedir();
  for (const candidate of [join(home, ".local", "bin", "cswap"), "/opt/homebrew/bin/cswap", "/usr/local/bin/cswap"]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
};
var makeRunner = (bin, env = process.env) => (args, timeoutMs, options = {}) => new Promise((resolve) => {
  const child = execFile(
    bin,
    args,
    { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...env, NO_COLOR: "1", TERM: "dumb" }, ...options.cwd ? { cwd: options.cwd } : {} },
    (error, stdout, stderr) => {
      const code = error ? typeof error.code === "number" ? error.code : 1 : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    }
  );
  child.stdin?.end();
});
var toEpoch = (value) => {
  if (typeof value !== "string") return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};
var toWindow = (value) => {
  if (typeof value !== "object" || value === null) return { pct: null, resetsAt: null };
  const w = value;
  return {
    pct: typeof w.pct === "number" && Number.isFinite(w.pct) ? w.pct : null,
    resetsAt: toEpoch(w.resetsAt)
  };
};
var maskEmail = (email) => {
  const at = email.indexOf("@");
  if (at <= 0) return email ? `${email.slice(0, 2)}\u2026` : "";
  return `${email.slice(0, Math.min(2, at))}\u2026@${email.slice(at + 1)}`;
};
var parseList = (stdout) => {
  const data = JSON.parse(stdout);
  if (data.schemaVersion !== 1 || !Array.isArray(data.accounts)) throw new Error("cswap list --json: unexpected format");
  const accounts = [];
  for (const raw of data.accounts) {
    if (typeof raw?.number !== "number") continue;
    const email = typeof raw.email === "string" ? raw.email : "";
    const alias = typeof raw.alias === "string" && raw.alias.trim() ? raw.alias.trim() : null;
    const usage = typeof raw.usage === "object" && raw.usage !== null ? raw.usage : {};
    const previous = typeof raw.lastGoodUsage === "object" && raw.lastGoodUsage !== null ? raw.lastGoodUsage : {};
    const previousAt = toEpoch(raw.lastGoodFetchedAt);
    const lastGoodUsage = previousAt !== null && (toWindow(previous.fiveHour).pct !== null || toWindow(previous.sevenDay).pct !== null) ? { fiveHour: toWindow(previous.fiveHour), sevenDay: toWindow(previous.sevenDay), at: previousAt } : null;
    const plan = typeof raw.plan === "object" && raw.plan !== null ? raw.plan.label : null;
    accounts.push({
      number: raw.number,
      label: alias ?? maskEmail(email),
      email,
      plan: typeof plan === "string" ? plan : null,
      active: raw.active === true,
      usageStatus: typeof raw.usageStatus === "string" ? raw.usageStatus : "unknown",
      fiveHour: toWindow(usage.fiveHour),
      sevenDay: toWindow(usage.sevenDay),
      usageAgeSeconds: typeof raw.usageAgeSeconds === "number" ? raw.usageAgeSeconds : null,
      lastGoodUsage
    });
  }
  const active = typeof data.activeAccountNumber === "number" ? data.activeAccountNumber : accounts.find((a) => a.active)?.number ?? null;
  const disabled = new Set(data.accounts.filter((raw) => typeof raw?.number === "number" && raw.disabled === true).map((raw) => raw.number));
  return { active, accounts: accounts.filter((a) => !disabled.has(a.number) || a.active || a.number === active) };
};
var CswapError = class extends Error {
};
var listAccounts = async (run2) => {
  const result = await run2(["list", "--json"], 9e4);
  if (result.code !== 0) throw new CswapError(`cswap list failed (exit ${result.code}): ${result.stderr.trim().slice(0, 300)}`);
  return parseList(result.stdout);
};
var warmupArgs = (accountNumber, model) => {
  if (!Number.isInteger(accountNumber) || accountNumber <= 0) throw new CswapError("invalid account number");
  if (!/^[a-z0-9.\-[\]]{1,40}$/i.test(model)) throw new CswapError("invalid model");
  return [
    "run",
    String(accountNumber),
    "--no-share-history",
    "--",
    "-p",
    "Reply with the single word: ok",
    "--model",
    model,
    "--max-turns",
    "1",
    "--no-session-persistence",
    "--tools",
    "",
    "--strict-mcp-config"
  ];
};
var warmupAccount = async (run2, accountNumber, model, cwd) => {
  const result = await run2(warmupArgs(accountNumber, model), 12e4, { cwd });
  if (result.code !== 0) throw new CswapError(`starting the window of account #${accountNumber} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  return result.stdout.trim().slice(0, 200);
};
var switchAccount = async (run2, accountNumber) => {
  if (!Number.isInteger(accountNumber) || accountNumber <= 0) throw new CswapError("invalid account number");
  const result = await run2(["switch", String(accountNumber)], 9e4);
  if (result.code !== 0) throw new CswapError(`cswap switch ${accountNumber} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
};

// src/core/describe.ts
var describe = (reason) => ({
  "limit-hit": "Claude refused with a usage limit",
  exhausted: "the active account reached 100%",
  "over-line": "the active account reached its reserve",
  "active-disabled": "the active account is out of automatic switching",
  "prefer-priority": "a higher-priority account has room again",
  "no-active-account": "no active account",
  "all-over": "every account in automatic switching reached its reserve",
  "manual-hold": "you picked this account manually",
  cooldown: "waiting out the pause between switches",
  "usage-unknown": "the active account\u2019s usage is unknown",
  "no-accounts": "cswap lists no accounts",
  "auto-off": "automatic switching is off",
  ok: "the active account is below its reserve"
})[reason] ?? reason;

// src/core/display-usage.ts
var rememberUsage = (account, previous, now) => {
  const observed = account.usageStatus === "ok" && account.fiveHour.pct !== null && account.sevenDay.pct !== null ? {
    fiveHour: account.fiveHour,
    sevenDay: account.sevenDay,
    at: now - Math.max(0, account.usageAgeSeconds ?? 0) * 1e3
  } : null;
  const saved = previous?.email === account.email ? previous?.lastGoodUsage : null;
  const candidates = [observed, account.lastGoodUsage, saved].filter((v) => !!v);
  return { ...account, lastGoodUsage: candidates.sort((a, b) => b.at - a.at)[0] ?? null };
};

// src/core/policy.ts
var DEFAULT_ACCOUNT = { reserve5h: 0, reserve7d: 0, priority: 0, enabled: true, warmup: true };
var DEFAULT_POLICY = {
  version: 1,
  auto: false,
  intervalSeconds: 60,
  cooldownSeconds: 300,
  manualHoldMinutes: 60,
  hysteresisPct: 5,
  strategy: { tieBreak: "reset7d", returnToPriority: true },
  defaults: { ...DEFAULT_ACCOUNT },
  accounts: {},
  stop: { enabled: true, resume: "auto" },
  warmup: { enabled: false, times: ["06:00"], keepAlive: false, activeFrom: "07:00", activeTo: "23:00", model: "haiku" }
};
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var num = (value, fallback, min, max) => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};
var bool = (value, fallback) => typeof value === "boolean" ? value : fallback;
var normalizeTime = (value) => {
  if (typeof value !== "string") return null;
  const m = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
};
var reserve = (v, key, fallback) => num(v[key], fallback, 0, 99);
var normalizeAccountPolicy = (value, fallback = DEFAULT_ACCOUNT) => {
  const v = isObject(value) ? value : {};
  return {
    reserve5h: reserve(v, "reserve5h", fallback.reserve5h),
    reserve7d: reserve(v, "reserve7d", fallback.reserve7d),
    priority: Math.round(num(v.priority, fallback.priority, -100, 100)),
    enabled: bool(v.enabled, fallback.enabled),
    warmup: bool(v.warmup, fallback.warmup)
  };
};
var TIE_BREAKS = ["reset7d", "reset5h", "room"];
var RESUMES = ["auto", "manual"];
var normalizePolicy = (value) => {
  const v = isObject(value) ? value : {};
  const D = DEFAULT_POLICY;
  const defaults = normalizeAccountPolicy(v.defaults, D.defaults);
  const accounts = {};
  if (isObject(v.accounts)) {
    for (const [key, entry] of Object.entries(v.accounts)) {
      if (!/^\d+$/.test(key)) continue;
      accounts[key] = normalizeAccountPolicy(entry, defaults);
    }
  }
  const s = isObject(v.strategy) ? v.strategy : {};
  const w = isObject(v.warmup) ? v.warmup : {};
  const st = isObject(v.stop) ? v.stop : {};
  const times = Array.isArray(w.times) ? [...new Set(w.times.map(normalizeTime).filter((t) => t !== null))].sort().slice(0, 12) : [...D.warmup.times];
  const model = typeof w.model === "string" && /^[a-z0-9.\-[\]]{1,40}$/i.test(w.model.trim()) ? w.model.trim() : D.warmup.model;
  return {
    version: 1,
    auto: bool(v.auto, D.auto),
    intervalSeconds: Math.round(num(v.intervalSeconds, D.intervalSeconds, 15, 3600)),
    cooldownSeconds: Math.round(num(v.cooldownSeconds, D.cooldownSeconds, 0, 86400)),
    manualHoldMinutes: Math.round(num(v.manualHoldMinutes, D.manualHoldMinutes, 0, 24 * 60)),
    hysteresisPct: num(v.hysteresisPct, D.hysteresisPct, 0, 50),
    strategy: {
      tieBreak: TIE_BREAKS.includes(s.tieBreak) ? s.tieBreak : D.strategy.tieBreak,
      returnToPriority: bool(s.returnToPriority, D.strategy.returnToPriority)
    },
    defaults,
    accounts,
    stop: {
      enabled: bool(st.enabled, D.stop.enabled),
      resume: RESUMES.includes(st.resume) ? st.resume : D.stop.resume
    },
    warmup: {
      enabled: bool(w.enabled, D.warmup.enabled),
      times,
      keepAlive: bool(w.keepAlive, D.warmup.keepAlive),
      activeFrom: normalizeTime(w.activeFrom) ?? D.warmup.activeFrom,
      activeTo: normalizeTime(w.activeTo) ?? D.warmup.activeTo,
      model
    }
  };
};
var policyFor = (policy, account) => policy.accounts[String(account)] ?? policy.defaults;
var record = (value, check) => {
  if (!isObject(value)) return {};
  const out = {};
  for (const [k, x] of Object.entries(value)) if (check(x)) out[k] = x;
  return out;
};
var isNum = (x) => typeof x === "number" && Number.isFinite(x);
var normalizeState = (value) => {
  const v = isObject(value) ? value : {};
  const n = (x) => isNum(x) ? x : null;
  const kinds = /* @__PURE__ */ new Set(["switch", "warmup", "info", "error"]);
  return {
    version: 1,
    lastSwitchAt: n(v.lastSwitchAt),
    lastTickAt: n(v.lastTickAt),
    lastError: typeof v.lastError === "string" ? v.lastError : null,
    activeNumber: n(v.activeNumber),
    accounts: Array.isArray(v.accounts) ? v.accounts : [],
    events: Array.isArray(v.events) ? v.events.filter((e) => isObject(e) && kinds.has(e.kind)).slice(-80) : [],
    warmedAt: record(v.warmedAt, isNum),
    warmupFired: Array.isArray(v.warmupFired) ? v.warmupFired.filter((x) => typeof x === "string").slice(-40) : [],
    hold: isObject(v.hold) && isNum(v.hold.account) && isNum(v.hold.until) ? { account: v.hold.account, until: v.hold.until } : null,
    stop: isObject(v.stop) && isNum(v.stop.since) ? { since: v.stop.since, reason: typeof v.stop.reason === "string" ? v.stop.reason : "", ...v.stop.untilRoom === true ? { untilRoom: true } : {} } : null,
    override: isObject(v.override) && isNum(v.override.until) ? { until: v.override.until } : null
  };
};

// src/core/engine.ts
var FIVE_HOURS = 5 * 36e5;
var ONE_WEEK = 7 * 24 * 36e5;
var known = (account) => account.usageStatus === "ok" && account.fiveHour.pct !== null && account.sevenDay.pct !== null;
var viewAccount = (account, policy, now) => {
  const p = policyFor(policy, account.number);
  const limit5h = 100 - p.reserve5h;
  const limit7d = 100 - p.reserve7d;
  const r5 = account.fiveHour.resetsAt;
  const idle5h = r5 === null || r5 <= now;
  const base = { ...account, policy: p, limit5h, limit7d, idle5h };
  if (!known(account)) return { ...base, over: false, exhausted: false, room: null };
  const p5 = idle5h && r5 !== null ? 0 : account.fiveHour.pct ?? 0;
  const r7 = account.sevenDay.resetsAt;
  const p7 = r7 !== null && r7 <= now ? 0 : account.sevenDay.pct ?? 0;
  return {
    ...base,
    over: p5 >= limit5h || p7 >= limit7d,
    exhausted: p5 >= 100 || p7 >= 100,
    room: Math.min(limit5h - p5, limit7d - p7)
  };
};
var resetKey = (v, tieBreak, now) => {
  if (tieBreak === "reset7d") return v.sevenDay.resetsAt ?? now + ONE_WEEK;
  if (tieBreak === "reset5h") return v.idle5h ? now + FIVE_HOURS : v.fiveHour.resetsAt ?? now + FIVE_HOURS;
  return -(v.room ?? 0);
};
var available = (v, policy) => v.policy.enabled && v.room !== null && v.room >= policy.hysteresisPct;
var rankCandidates = (views, policy, now, exclude = null) => views.filter((v) => v.number !== exclude && available(v, policy)).sort((a, b) => b.policy.priority - a.policy.priority || resetKey(a, policy.strategy.tieBreak, now) - resetKey(b, policy.strategy.tieBreak, now) || a.number - b.number);
var keep = (reason) => ({ switchTo: null, reason });
var decide = ({ accounts, policy, state, now, activeHardLimited = false }) => {
  if (!policy.auto) return keep("auto-off");
  const views = accounts.map((a) => viewAccount(a, policy, now));
  const active = views.find((v) => v.active) ?? null;
  const cooledDown = state.lastSwitchAt === null || now - state.lastSwitchAt >= policy.cooldownSeconds * 1e3;
  if (active === null) {
    const best = rankCandidates(views, policy, now)[0];
    if (best) return { switchTo: best.number, reason: "no-active-account" };
    return keep(views.length > 0 ? "all-over" : "no-accounts");
  }
  const held = state.hold && state.hold.until > now && state.hold.account === active.number;
  if (held && !activeHardLimited && !active.exhausted) return keep("manual-hold");
  const activeBad = activeHardLimited || active.over || active.exhausted || !active.policy.enabled;
  if (activeBad) {
    const best = rankCandidates(views, policy, now, active.number)[0];
    const urgent = activeHardLimited || active.exhausted;
    if (best && (urgent || cooledDown)) {
      return { switchTo: best.number, reason: activeHardLimited ? "limit-hit" : active.exhausted ? "exhausted" : !active.policy.enabled ? "active-disabled" : "over-line" };
    }
    return keep(best ? "cooldown" : "all-over");
  }
  if (!known(active)) return keep("usage-unknown");
  if (policy.strategy.returnToPriority) {
    const best = rankCandidates(views, policy, now, active.number)[0];
    if (best && best.policy.priority > active.policy.priority && cooledDown) {
      return { switchTo: best.number, reason: "prefer-priority" };
    }
  }
  return keep("ok");
};
var minutesOf = (hhmm2) => {
  const [h, m] = hhmm2.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
var insideHours = (localMinutes, from, to) => {
  const a = minutesOf(from);
  const b = minutesOf(to);
  if (a === b) return true;
  return a < b ? localMinutes >= a && localMinutes < b : localMinutes >= a || localMinutes < b;
};
var SCHEDULE_GRACE_MIN = 90;
var REWARM_AFTER_MS = 20 * 6e4;
var planWarmup = ({ accounts, policy, state, now, local, manual = false }) => {
  const none = { numbers: [], fired: [], reason: null };
  if (!manual && !policy.warmup.enabled) return none;
  const due = manual ? [] : policy.warmup.times.filter((t) => {
    const delta = local.minutes - minutesOf(t);
    return delta >= 0 && delta < SCHEDULE_GRACE_MIN && !state.warmupFired.includes(`${local.day} ${t}`);
  });
  const keepAlive = !manual && policy.warmup.keepAlive && insideHours(local.minutes, policy.warmup.activeFrom, policy.warmup.activeTo);
  if (!manual && due.length === 0 && !keepAlive) return none;
  const numbers = accounts.map((a) => viewAccount(a, policy, now)).filter((v) => known(v) && v.idle5h && v.policy.enabled && v.policy.warmup).filter((v) => (v.sevenDay.pct ?? 0) < v.limit7d && !v.exhausted).filter((v) => now - (state.warmedAt[String(v.number)] ?? 0) > REWARM_AFTER_MS).map((v) => v.number).sort((a, b) => a - b);
  return {
    numbers,
    fired: due.map((t) => `${local.day} ${t}`),
    reason: manual ? "manual" : due.length > 0 ? "scheduled" : numbers.length > 0 ? "keep-alive" : null
  };
};

// src/core/controller.ts
var localTime = (at) => {
  const d = new Date(at);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { day, minutes: d.getHours() * 60 + d.getMinutes() };
};
var createController = ({ store: store2, run: run2, now = () => Date.now(), local = localTime }) => {
  const push = (state, kind, message) => {
    state.events = [...state.events, { at: now(), kind, message }].slice(-80);
  };
  const refresh = async (state, _policy) => {
    const { active, accounts } = await listAccounts(run2);
    const previous = new Map(state.accounts.map((a) => [a.number, a]));
    state.accounts = accounts.map((a) => rememberUsage(a, previous.get(a.number), now()));
    state.activeNumber = active;
    state.lastTickAt = now();
    state.lastError = null;
  };
  const updateStop = (state, policy, decision, activeHardLimited) => {
    const t = now();
    if (state.override && state.override.until <= t) state.override = null;
    const active = state.accounts.find((a) => a.active);
    const activeView = active ? viewAccount(active, policy, t) : null;
    const atReserve = decision.reason === "all-over" && (activeHardLimited || !activeView || activeView.over || activeView.exhausted);
    if (!policy.auto || !policy.stop.enabled) {
      if (state.stop) push(state, "info", policy.auto ? "Emergency stop turned off: Claude sessions run again" : "Automatic switching is off: Claude sessions run again");
      state.stop = null;
      return false;
    }
    if (!atReserve) {
      state.override = null;
      if (state.stop && (policy.stop.resume === "auto" || state.stop.untilRoom)) {
        push(state, "info", `Claude sessions run again: ${describe(decision.reason)}`);
        state.stop = null;
      }
      return state.stop !== null;
    }
    if (state.override || state.stop) return state.stop !== null;
    state.stop = { since: t, reason: describe(decision.reason) };
    push(state, "error", `Claude sessions stopped: ${describe(decision.reason)}`);
    return true;
  };
  const nextReset = (state, policy) => {
    const t = now();
    const resets = state.accounts.map((a) => viewAccount(a, policy, t)).filter((v) => v.policy.enabled || v.active).flatMap((v) => [v.fiveHour.resetsAt, v.sevenDay.resetsAt]).filter((r) => r !== null && r > t);
    return resets.length ? Math.min(...resets) : t + 60 * 6e4;
  };
  const runWarmups = async (numbers, policy, why) => {
    const done = [];
    const failures = [];
    for (const n of numbers) {
      try {
        await warmupAccount(run2, n, policy.warmup.model, store2.scratchDir());
        done.push(n);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (done.length || failures.length) {
      await store2.withLock(async () => {
        const state = store2.readState();
        if (done.length) push(state, "warmup", `5h session started (${why}): ${done.map((n) => `#${n}`).join(", ")}`);
        for (const f of failures) push(state, "error", f);
        store2.writeState(state);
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
    tick: async ({ limitedAccount, warmup = true } = {}) => {
      let toWarm = [];
      let warmReason = "";
      const result = await store2.withLock(async () => {
        const state = store2.readState();
        const policy = store2.readPolicy();
        try {
          await refresh(state, policy);
        } catch (error) {
          state.lastError = error instanceof Error ? error.message : String(error);
          state.lastTickAt = now();
          store2.writeState(state);
          return { state, decision: null, switched: null, warmed: [] };
        }
        const activeHardLimited = limitedAccount !== void 0 && (limitedAccount === null || limitedAccount === state.activeNumber);
        const decision = decide({ accounts: state.accounts, policy, state, now: now(), activeHardLimited });
        let switched = null;
        if (decision.switchTo !== null && decision.switchTo !== state.activeNumber) {
          const from = state.activeNumber;
          try {
            await switchAccount(run2, decision.switchTo);
            switched = decision.switchTo;
            state.lastSwitchAt = now();
            push(state, "switch", `Account #${from ?? "?"} \u2192 #${decision.switchTo}: ${describe(decision.reason)}`);
            await refresh(state, policy).catch(() => {
              state.activeNumber = decision.switchTo;
              state.accounts = state.accounts.map((a) => ({ ...a, active: a.number === decision.switchTo }));
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            state.lastError = message;
            push(state, "error", message);
            store2.writeState(state);
            return { state, decision, switched: null, warmed: [] };
          }
        }
        if (state.hold && (state.hold.until <= now() || switched !== null || state.hold.account !== state.activeNumber)) {
          if (switched !== null && state.hold.until > now()) push(state, "info", `Manual hold on #${state.hold.account} ended: ${describe(decision.reason)}`);
          state.hold = null;
        }
        const stopped = updateStop(state, policy, decision, activeHardLimited);
        if (!stopped && policy.auto && decision.reason === "all-over" && (activeHardLimited || state.accounts.find((a) => a.active)) && !state.events.slice(-5).some((e) => e.message.startsWith("Nowhere to go"))) {
          push(state, "error", `Nowhere to go: ${describe(decision.reason)}`);
        }
        if (warmup) {
          const plan = planWarmup({ accounts: state.accounts, policy, state, now: now(), local: local(now()) });
          state.warmupFired = [...state.warmupFired, ...plan.fired].slice(-40);
          if (plan.numbers.length) {
            for (const n of plan.numbers) state.warmedAt[String(n)] = now();
            toWarm = plan.numbers;
            warmReason = plan.reason === "scheduled" ? "scheduled time" : "keep windows running";
          }
        }
        store2.writeState(state);
        return { state, decision, switched, warmed: [] };
      });
      if (toWarm.length) {
        result.warmed = await runWarmups(toWarm, store2.readPolicy(), warmReason);
        result.state = store2.readState();
      }
      return result;
    },
    /** "Start idle sessions now": start the 5h session of every idle account, whatever the schedule says. */
    warmupNow: async () => {
      const numbers = await store2.withLock(async () => {
        const state = store2.readState();
        const policy = store2.readPolicy();
        await refresh(state, policy);
        const plan = planWarmup({ accounts: state.accounts, policy, state, now: now(), local: local(now()), manual: true });
        for (const n of plan.numbers) state.warmedAt[String(n)] = now();
        if (!plan.numbers.length) push(state, "info", "Start idle sessions now: no account has an idle 5h session");
        store2.writeState(state);
        return plan.numbers;
      });
      await runWarmups(numbers, store2.readPolicy(), "manual");
      return store2.readState();
    },
    /** "Use this account": a manual switch, held for manualHoldMinutes. */
    useAccount: (accountNumber) => store2.withLock(async () => {
      const state = store2.readState();
      const policy = store2.readPolicy();
      if (!state.accounts.some((a) => a.number === accountNumber) && state.accounts.length > 0) {
        throw new Error(`account #${accountNumber} is not an enabled cswap account`);
      }
      const from = state.activeNumber;
      if (from !== accountNumber) {
        await switchAccount(run2, accountNumber);
        state.lastSwitchAt = now();
        push(state, "switch", `Account #${from ?? "?"} \u2192 #${accountNumber}: manual switch`);
      }
      state.hold = policy.manualHoldMinutes > 0 ? { account: accountNumber, until: now() + policy.manualHoldMinutes * 6e4 } : null;
      await refresh(state, policy).catch((error) => {
        state.lastError = String(error?.message ?? error);
      });
      store2.writeState(state);
      return state;
    }),
    /** End a manual hold: automatic switching may act again right away. */
    releaseHold: () => store2.withLock(async () => {
      const state = store2.readState();
      if (state.hold) push(state, "info", `Account #${state.hold.account} released to automatic switching`);
      state.hold = null;
      state.lastSwitchAt = null;
      store2.writeState(state);
      return state;
    }),
    /** "Continue anyway": Claude sessions run until the next reset, even past the reserves. */
    continueAnyway: () => store2.withLock(async () => {
      const state = store2.readState();
      const policy = store2.readPolicy();
      await refresh(state, policy).catch(() => {
      });
      const until = nextReset(state, policy);
      state.override = { until };
      state.stop = null;
      push(state, "info", "Continue anyway: Claude sessions run past the reserves until the next reset");
      store2.writeState(state);
      return state;
    }),
    /** "Stop again": end "Continue anyway" now; stopped until an account has room again. */
    stopAgain: () => store2.withLock(async () => {
      const state = store2.readState();
      state.override = null;
      state.stop = { since: now(), reason: "you chose Stop again", untilRoom: true };
      push(state, "error", "Stop again: Claude sessions stopped until an account has room");
      store2.writeState(state);
      return state;
    }),
    /** "Resume": end a stop (it comes back on the next tick if every account is still at its reserve). */
    resume: () => store2.withLock(async () => {
      const state = store2.readState();
      if (state.stop) push(state, "info", "Claude sessions resumed manually");
      state.stop = null;
      store2.writeState(state);
      return state;
    }),
    record: (kind, message) => store2.withLock(async () => {
      const state = store2.readState();
      push(state, kind, message);
      store2.writeState(state);
    })
  };
};

// src/core/quota.ts
var FIVE_HOURS2 = 5 * 3600;
var ONE_WEEK2 = 7 * 24 * 3600;
var win = (pct2, resetsAt, seconds) => ({
  usedPercent: pct2,
  windowSeconds: seconds,
  resetAt: resetsAt
});
var quotaUsage = (s) => {
  if (s.accounts.length === 0) {
    return { ok: false, configured: true, error: s.state.lastError ?? "No accounts read yet. Open Cylinder and tap Refresh.", usage: null };
  }
  const windows = {};
  for (const a of s.accounts.slice(0, 15)) {
    const name = `#${a.number} ${a.label}${a.active ? " \u25CF" : ""}`;
    const line5 = a.policy.reserve5h > 0 ? ` (switches at ${a.limit5h}%)` : "";
    const line7 = a.policy.reserve7d > 0 ? ` (switches at ${a.limit7d}%)` : "";
    windows[`${name} \xB7 5h${line5}`.slice(0, 120)] = win(a.idle5h ? 0 : a.fiveHour.pct, a.idle5h ? null : a.fiveHour.resetsAt, FIVE_HOURS2);
    windows[`${name} \xB7 week${line7}`.slice(0, 120)] = win(a.sevenDay.pct, a.sevenDay.resetsAt, ONE_WEEK2);
  }
  const active = s.accounts.find((a) => a.active) ?? null;
  const planLabel = s.state.stop ? "Claude sessions stopped: every account at its reserve" : active ? `Active: #${active.number} ${active.label} \xB7 automatic switching ${s.policy.auto ? "on" : "off"}` : "No active account";
  return {
    ok: true,
    configured: true,
    planLabel: planLabel.slice(0, 120),
    ...s.state.lastError ? { error: s.state.lastError.slice(0, 1900) } : {},
    usage: { windows }
  };
};

// src/core/snapshot.ts
var orderAccounts = (list) => [...list].sort((a, b) => Number(b.active) - Number(a.active) || b.policy.priority - a.policy.priority || a.number - b.number);
var snapshot = (store2, cswap, now = Date.now()) => {
  const state = store2.readState();
  const policy = store2.readPolicy();
  const report = store2.readPluginReport();
  const { accounts, ...rest } = state;
  const views = orderAccounts(accounts.map((a) => {
    const { email: _email, ...view } = viewAccount(a, policy, now);
    return view;
  }));
  const d = decide({ accounts, policy: { ...policy, auto: true }, state, now });
  const verb = policy.auto ? "Switching" : "If turned on, it would switch";
  const stay = policy.auto ? "Staying" : "If turned on, it would stay";
  const text = accounts.length === 0 ? "No cswap reading yet." : d.switchTo !== null ? `${verb} to #${d.switchTo}: ${describe(d.reason)}.` : `${stay} as is: ${describe(d.reason)}.`;
  return {
    state: rest,
    policy,
    accounts: views,
    plugin: report ? { ...report, stale: now - report.at > 5 * 6e4 } : null,
    preview: { text, switchTo: d.switchTo, reason: d.reason },
    cswap,
    dir: store2.dir,
    now
  };
};

// src/core/status-view.ts
var ROWS_MAX = 16;
var cut = (s, n = 60) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
var pct = (v) => v === null ? "\u2014" : `${Math.round(v)}%`;
var untilText = (at, now) => {
  if (!at || at <= now) return "";
  const min = Math.round((at - now) / 6e4);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${String(min % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
};
var clock = (at) => {
  try {
    return new Date(at).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return new Date(at).toISOString().slice(0, 16);
  }
};
var hhmm = (at) => new Date(at).toLocaleTimeString(void 0, { hour: "2-digit", minute: "2-digit" });
var accountTitle = (a) => `#${a.number} ${a.label}`;
var statusAlert = (s, now = s.now) => {
  if (s.state.stop) {
    const reason = s.state.stop.reason === describe("all-over") ? "every account is at its reserve" : s.state.stop.reason;
    return { tone: "error", title: "Claude sessions stopped", hint: `${reason.charAt(0).toUpperCase()}${reason.slice(1)} \xB7 open Cylinder to continue.` };
  }
  if (s.state.override && s.state.override.until > now) return { tone: "warning", title: `Using the reserves until ${hhmm(s.state.override.until)}`, hint: "Continue anyway is on \xB7 open Cylinder to stop again." };
  return null;
};
var windowRow = (q, window2, now) => {
  const usage = window2 === "5h" ? q.fiveHour : q.sevenDay;
  const idle = window2 === "5h" && q.idle5h;
  const remaining = untilText(usage.resetsAt, now);
  const reset = usage.pct === null ? "no reading" : idle ? "idle" : remaining ? `resets in ${remaining}` : "reset time unknown";
  return {
    kind: "line",
    id: `acc-${q.number}-${window2}`,
    label: window2 === "5h" ? cut(accountTitle(q)) : "week",
    ...q.active && window2 === "5h" ? { dot: "success" } : {},
    value: usage.pct === null ? `${window2 === "5h" ? "5h" : "week"} no reading` : `${window2 === "5h" ? "5h " : ""}${pct(usage.pct)} (${reset})`,
    tooltip: `${accountTitle(q)} \xB7 ${window2 === "5h" ? "5h session" : "week"}: ${pct(usage.pct)} used${usage.resetsAt && usage.resetsAt > now && !idle ? `; resets at ${clock(usage.resetsAt)}` : `; ${reset}`}.`
  };
};
var statusView = (s, now = s.now) => {
  const rows = [];
  const alert = statusAlert(s, now);
  if (alert) rows.push({ kind: "note", id: alert.tone === "error" ? "stopped" : "override", text: `${alert.title}. ${alert.hint}`, tone: alert.tone });
  const ordered = s.accounts;
  const room = ROWS_MAX - rows.length;
  const visible = ordered.slice(0, Math.floor((ordered.length * 2 > room ? room - 1 : room) / 2));
  for (const q of visible) rows.push(windowRow(q, "5h", now), windowRow(q, "7d", now));
  if (ordered.length > visible.length) rows.push({ kind: "note", id: "more", text: `${ordered.length - visible.length} more accounts in the Cylinder panel.`, tone: "muted" });
  if (rows.length === 0) rows.push({ kind: "note", id: "empty", text: "No accounts read yet. Open Cylinder and tap Refresh.", tone: "muted" });
  return { rows };
};

// src/core/store.ts
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
var stateDir = (env = process.env) => {
  if (env.CYLINDER_DIR) return env.CYLINDER_DIR;
  const base = env.XDG_STATE_HOME || join2(env.HOME || homedir2(), ".local", "state");
  return join2(base, "cylinder");
};
var createStore = (dir) => {
  mkdirSync(dir, { recursive: true, mode: 448 });
  try {
    chmodSync(dir, 448);
  } catch {
  }
  const file = (name) => join2(dir, name);
  const readJson = (name) => {
    try {
      return JSON.parse(readFileSync(file(name), "utf8"));
    } catch {
      return void 0;
    }
  };
  const writeJson = (name, value) => {
    const tmp = `${file(name)}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}
`, { mode: 384 });
    renameSync(tmp, file(name));
  };
  return {
    dir,
    readPolicy: () => normalizePolicy(readJson("policy.json")),
    writePolicy: (policy) => writeJson("policy.json", normalizePolicy(policy)),
    readState: () => normalizeState(readJson("state.json")),
    writeState: (state) => writeJson("state.json", { ...state, events: state.events.slice(-50) }),
    readPluginReport: () => {
      const v = readJson("plugin.json");
      return v && v.version === 1 ? v : null;
    },
    writePluginReport: (report) => writeJson("plugin.json", report),
    /** An empty folder for warmup runs, so Claude Code loads no project files. */
    scratchDir: () => {
      const d = join2(dir, "scratch");
      mkdirSync(d, { recursive: true, mode: 448 });
      return d;
    },
    /**
     * Runs `fn` while holding an exclusive lock (a directory, which mkdir creates
     * atomically). A lock older than `staleMs` is taken over: its holder died.
     */
    withLock: async (fn, { waitMs = 12e4, staleMs = 18e4 } = {}) => {
      const lock = file("lock");
      const started = Date.now();
      for (; ; ) {
        try {
          mkdirSync(lock);
          break;
        } catch {
          try {
            if (Date.now() - statSync(lock).mtimeMs > staleMs) {
              rmSync(lock, { recursive: true, force: true });
              continue;
            }
          } catch {
            continue;
          }
          if (Date.now() - started > waitMs) throw new Error("cylinder: timed out waiting for the lock");
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      try {
        return await fn();
      } finally {
        rmSync(lock, { recursive: true, force: true });
      }
    }
  };
};

// src/service/main.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
if (!port || !token) {
  console.error("OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required");
  process.exit(1);
}
var store = createStore(stateDir());
var cswapBin = resolveCswap();
var run = cswapBin ? makeRunner(cswapBin) : async () => ({ code: 127, stdout: "", stderr: "cswap not found (PATH, ~/.local/bin, /opt/homebrew/bin). Set CYLINDER_CSWAP." });
var controller = createController({ store, run });
var host = null;
try {
  host = createServiceHost({ env: process.env });
} catch {
  host = null;
}
var publish = () => {
  if (!host) return;
  host.emit("state", JSON.parse(JSON.stringify(snapshot(store, cswapBin)))).catch(() => void 0);
};
var timer = null;
var ticking = null;
var tickNow = () => {
  if (!ticking) {
    ticking = controller.tick().catch((error) => controller.record("error", String(error?.message ?? error))).finally(() => {
      ticking = null;
      publish();
    });
  }
  return ticking;
};
var schedule = () => {
  if (timer) clearTimeout(timer);
  const policy = store.readPolicy();
  const seconds = policy.auto || policy.warmup.enabled ? policy.intervalSeconds : Math.max(policy.intervalSeconds, 300);
  timer = setTimeout(() => {
    void tickNow().finally(schedule);
  }, seconds * 1e3);
};
var send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
var readBody = (req) => new Promise((resolve, reject) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 256e3) {
      reject(new Error("body too large"));
      req.destroy();
    }
  });
  req.on("end", () => resolve(body));
  req.on("error", reject);
});
var parse = (body) => {
  try {
    const v = JSON.parse(body || "{}");
    return typeof v === "object" && v !== null ? v : {};
  } catch {
    return {};
  }
};
var server = http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: "unauthorized" });
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  try {
    if (url.pathname === "/health") return send(res, 200, { ok: true });
    if (url.pathname === QUOTA_PROVIDER_PATH && req.method === "POST") {
      const request = readQuotaProviderRequest(await readBody(req));
      if (!request) return send(res, 400, { ok: false, error: { message: "not a quota call" } });
      const result = { ok: true, data: quotaUsage(snapshot(store, cswapBin)) };
      return send(res, 200, result);
    }
    if (url.pathname === "/status" && req.method === "GET") return send(res, 200, statusView(snapshot(store, cswapBin)));
    if (url.pathname === "/state" && req.method === "GET") {
      if (url.searchParams.get("refresh") === "1") await tickNow();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/policy" && req.method === "PUT") {
      const body = parse(await readBody(req));
      const policy = normalizePolicy(body.policy);
      store.writePolicy(policy);
      await controller.record("info", policy.auto ? "Rules saved (automatic on)" : "Rules saved (automatic off)");
      schedule();
      if (policy.auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/refresh" && req.method === "POST") {
      await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/tick" && req.method === "POST") {
      await tickNow();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/use-account" && req.method === "POST") {
      const body = parse(await readBody(req));
      const number = Number(body.number);
      await controller.useAccount(number);
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/warmup" && req.method === "POST") {
      await controller.warmupNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/continue" && req.method === "POST") {
      await controller.continueAnyway();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/stop-again" && req.method === "POST") {
      await controller.stopAgain();
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/resume" && req.method === "POST") {
      await controller.resume();
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    if (url.pathname === "/release-hold" && req.method === "POST") {
      await controller.releaseHold();
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }
    return send(res, 404, { error: "not-found" });
  } catch (error) {
    return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});
server.listen(port, "127.0.0.1", () => {
  void tickNow().finally(schedule);
});
var stop = () => {
  if (timer) clearTimeout(timer);
  server.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
