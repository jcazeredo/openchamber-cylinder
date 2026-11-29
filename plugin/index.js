import { createRequire as __ocCreateRequire } from 'node:module'; const require = __ocCreateRequire(import.meta.url);

// src/plugin/index.ts
import { platform } from "node:os";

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
var listAccounts = async (run) => {
  const result = await run(["list", "--json"], 9e4);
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
var warmupAccount = async (run, accountNumber, model, cwd) => {
  const result = await run(warmupArgs(accountNumber, model), 12e4, { cwd });
  if (result.code !== 0) throw new CswapError(`starting the window of account #${accountNumber} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  return result.stdout.trim().slice(0, 200);
};
var switchAccount = async (run, accountNumber) => {
  if (!Number.isInteger(accountNumber) || accountNumber <= 0) throw new CswapError("invalid account number");
  const result = await run(["switch", String(accountNumber)], 9e4);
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
var minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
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
var createController = ({ store, run, now = () => Date.now(), local = localTime }) => {
  const push = (state, kind, message) => {
    state.events = [...state.events, { at: now(), kind, message }].slice(-80);
  };
  const refresh = async (state, _policy) => {
    const { active, accounts } = await listAccounts(run);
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
        await warmupAccount(run, n, policy.warmup.model, store.scratchDir());
        done.push(n);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (done.length || failures.length) {
      await store.withLock(async () => {
        const state = store.readState();
        if (done.length) push(state, "warmup", `5h session started (${why}): ${done.map((n) => `#${n}`).join(", ")}`);
        for (const f of failures) push(state, "error", f);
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
    tick: async ({ limitedAccount, warmup = true } = {}) => {
      let toWarm = [];
      let warmReason = "";
      const result = await store.withLock(async () => {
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
        const activeHardLimited = limitedAccount !== void 0 && (limitedAccount === null || limitedAccount === state.activeNumber);
        const decision = decide({ accounts: state.accounts, policy, state, now: now(), activeHardLimited });
        let switched = null;
        if (decision.switchTo !== null && decision.switchTo !== state.activeNumber) {
          const from = state.activeNumber;
          try {
            await switchAccount(run, decision.switchTo);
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
            store.writeState(state);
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
        if (!plan.numbers.length) push(state, "info", "Start idle sessions now: no account has an idle 5h session");
        store.writeState(state);
        return plan.numbers;
      });
      await runWarmups(numbers, store.readPolicy(), "manual");
      return store.readState();
    },
    /** "Use this account": a manual switch, held for manualHoldMinutes. */
    useAccount: (accountNumber) => store.withLock(async () => {
      const state = store.readState();
      const policy = store.readPolicy();
      if (!state.accounts.some((a) => a.number === accountNumber) && state.accounts.length > 0) {
        throw new Error(`account #${accountNumber} is not an enabled cswap account`);
      }
      const from = state.activeNumber;
      if (from !== accountNumber) {
        await switchAccount(run, accountNumber);
        state.lastSwitchAt = now();
        push(state, "switch", `Account #${from ?? "?"} \u2192 #${accountNumber}: manual switch`);
      }
      state.hold = policy.manualHoldMinutes > 0 ? { account: accountNumber, until: now() + policy.manualHoldMinutes * 6e4 } : null;
      await refresh(state, policy).catch((error) => {
        state.lastError = String(error?.message ?? error);
      });
      store.writeState(state);
      return state;
    }),
    /** End a manual hold: automatic switching may act again right away. */
    releaseHold: () => store.withLock(async () => {
      const state = store.readState();
      if (state.hold) push(state, "info", `Account #${state.hold.account} released to automatic switching`);
      state.hold = null;
      state.lastSwitchAt = null;
      store.writeState(state);
      return state;
    }),
    /** "Continue anyway": Claude sessions run until the next reset, even past the reserves. */
    continueAnyway: () => store.withLock(async () => {
      const state = store.readState();
      const policy = store.readPolicy();
      await refresh(state, policy).catch(() => {
      });
      const until = nextReset(state, policy);
      state.override = { until };
      state.stop = null;
      push(state, "info", "Continue anyway: Claude sessions run past the reserves until the next reset");
      store.writeState(state);
      return state;
    }),
    /** "Stop again": end "Continue anyway" now; stopped until an account has room again. */
    stopAgain: () => store.withLock(async () => {
      const state = store.readState();
      state.override = null;
      state.stop = { since: now(), reason: "you chose Stop again", untilRoom: true };
      push(state, "error", "Stop again: Claude sessions stopped until an account has room");
      store.writeState(state);
      return state;
    }),
    /** "Resume": end a stop (it comes back on the next tick if every account is still at its reserve). */
    resume: () => store.withLock(async () => {
      const state = store.readState();
      if (state.stop) push(state, "info", "Claude sessions resumed manually");
      state.stop = null;
      store.writeState(state);
      return state;
    }),
    record: (kind, message) => store.withLock(async () => {
      const state = store.readState();
      push(state, kind, message);
      store.writeState(state);
    })
  };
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

// src/plugin/index.ts
var CLAUDE_PROVIDER = "claude-agent";
var REPORT_MS = 6e4;
var MAX_RESCUES_PER_SESSION = 3;
var RESCUE_WINDOW_MS = 10 * 6e4;
var STOP_MESSAGE = "cylinder: every Claude account reached its reserve, so Claude sessions are stopped. Open Cylinder to continue anyway or change the reserves.";
var LIMIT_TYPES = /* @__PURE__ */ new Set(["provider.quota", "provider.rate-limit", "provider.budget-limit"]);
var LIMIT_TEXT = /subscription limit reached|usage limit|rate[ _-]?limit|limit reached|\b429\b|resets at/i;
var isClaudeLimit = (event) => {
  if (event.model?.providerID !== CLAUDE_PROVIDER) return false;
  if (event.error?.type && LIMIT_TYPES.has(event.error.type)) return true;
  return LIMIT_TEXT.test(`${event.error?.message ?? ""} ${event.error?.response?.body ?? ""}`);
};
var createPlugin = (ctx, env = process.env) => {
  const store = createStore(stateDir(env));
  const bin = resolveCswap(env);
  const run = bin ? makeRunner(bin, env) : async () => ({ code: 127, stdout: "", stderr: "cswap not found" });
  const controller = createController({ store, run });
  const rescues = /* @__PURE__ */ new Map();
  let lastError = null;
  const report = async () => {
    store.writePluginReport({ version: 1, at: Date.now(), pid: process.pid, lastError });
  };
  const allowRescue = (sessionID) => {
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
  const onModelRequest = (event) => {
    if (!stopped()) return;
    if (event.sessionID && ctx.session.interrupt) void ctx.session.interrupt({ sessionID: event.sessionID }).catch(() => {
    });
    throw new Error(STOP_MESSAGE);
  };
  const onRetry = async (event) => {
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
        event.decision = { retry: true, delay: platform() === "darwin" ? 35e3 : 3e3 };
      }
      lastError = null;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  };
  return { report, onRetry, onModelRequest, store, controller };
};
var index_default = {
  id: "cylinder",
  setup: async (ctx) => {
    const plugin = createPlugin(ctx);
    await ctx.session.hook("retry", (event) => plugin.onRetry(event));
    await ctx.session.hook("model.request", (event) => plugin.onModelRequest(event), { providerID: CLAUDE_PROVIDER });
    const reportTimer = setInterval(() => {
      void plugin.report();
    }, REPORT_MS);
    reportTimer.unref?.();
    void plugin.report();
    return () => {
      clearInterval(reportTimer);
    };
  }
};
export {
  CLAUDE_PROVIDER,
  STOP_MESSAGE,
  createPlugin,
  index_default as default,
  isClaudeLimit
};
