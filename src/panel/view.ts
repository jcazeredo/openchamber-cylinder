// Pure helpers for the panel, kept apart so they can be tested without a DOM.

import type { Snapshot } from '../core/snapshot.ts';
import { untilText } from '../core/status-view.ts';

export const pct = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${Math.round(value)}%`);

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Same format as the Work Status: "resets in 48 min", "1h 07m", "3d 8h". */
export const resetText = (at: number | null | undefined, now: number, idleText = ''): string => {
  if (!at || at <= now) return idleText;
  return `resets in ${untilText(at, now)}`;
};

/** One reset for the account list: "resets in 3h20 (14:30)"; past a day away it adds the weekday. */
export const resetWhen = (at: number | null | undefined, now: number, idleText: string, stale = false): string => {
  if (!at) return stale ? 'reset time unknown' : idleText;
  if (at <= now) return stale ? 'already reset' : idleText;
  const day = at - now >= 24 * 3600_000 ? `${new Date(at).toLocaleDateString(undefined, { weekday: 'short' })} ` : '';
  return `resets in ${untilText(at, now)} (${day}${clock(at)})`;
};

export const ago = (at: number | null | undefined, now: number): string => {
  if (!at) return 'never';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)}h ago`;
};

export const tone = (value: number | null, limit: number): 'success' | 'warning' | 'error' | 'neutral' => {
  if (value === null) return 'neutral';
  if (value >= limit) return 'error';
  if (value >= limit - 10) return 'warning';
  return 'success';
};

export type Headline = { title: string; detail: string; tone: 'success' | 'warning' | 'error' | 'info' };

export const headline = (s: Snapshot): Headline => {
  const active = s.accounts.find((a) => a.active);
  if (!s.cswap) return { title: 'cswap not found', detail: 'Accounts can’t be read or switched until cswap is installed.', tone: 'error' };
  if (s.accounts.length === 0) return { title: 'No accounts', detail: 'cswap lists no enabled accounts. Add one with cswap, then tap Refresh.', tone: 'error' };
  if (!active) return { title: 'No active account', detail: 'cswap has no account marked as active.', tone: 'error' };
  const title = `#${active.number} ${active.label}`;
  if (s.state.stop) return { title, detail: 'Emergency stop is on: Claude sessions are stopped.', tone: 'error' };
  if (active.usageStatus !== 'ok' || active.fiveHour.pct === null || active.sevenDay.pct === null) {
    return { title, detail: 'Current usage is unavailable. The last reading below is for reference only; automatic switching never acts on it.', tone: 'warning' };
  }
  const over: string[] = [];
  if (active.fiveHour.pct >= active.limit5h) over.push(`5h ${Math.round(active.fiveHour.pct)}% ≥ ${active.limit5h}%`);
  if (active.sevenDay.pct >= active.limit7d) over.push(`week ${Math.round(active.sevenDay.pct)}% ≥ ${active.limit7d}%`);
  const base = s.policy.auto ? 'Automatic switching is on.' : 'Automatic switching is off. Only the Use buttons switch accounts.';
  const next = s.preview.switchTo !== null
    ? `Switches to #${s.preview.switchTo} at the next check.`
    : s.state.override ? 'No account has room; Continue anyway keeps sessions running.' : 'No other account has room.';
  const detail = over.length ? `At its reserve (${over.join(', ')}). ${s.policy.auto ? next : base}` : base;
  return { title, detail, tone: active.over ? 'warning' : 'success' };
};

export type Problem = { tone: 'warning' | 'error' | 'info'; title: string; body: string };

export const problems = (s: Snapshot): Problem[] => {
  const out: Problem[] = [];
  if (!s.cswap) out.push({ tone: 'error', title: 'cswap not found', body: 'Install claude-swap (uv tool install claude-swap) or set CYLINDER_CSWAP to its path.' });
  if (s.state.lastError) out.push({ tone: 'error', title: 'Last error', body: s.state.lastError });
  if (!s.plugin) {
    out.push({ tone: 'warning', title: 'The OpenCode plugin hasn’t run yet', body: 'Without it, a limit hit in the middle of a task waits for the next check instead of switching right away. Restart OpenCode after approving the extension.' });
  } else if (s.plugin.stale) {
    out.push({ tone: 'warning', title: 'The OpenCode plugin stopped responding', body: `Last seen ${ago(s.plugin.at, s.now)}. Restart OpenCode if this persists.` });
  } else if (s.plugin.lastError) {
    out.push({ tone: 'warning', title: 'Plugin error', body: s.plugin.lastError });
  }
  return out;
};

/** "06:00, 13:30" ⇄ ["06:00", "13:30"] */
export const parseTimes = (text: string): string[] =>
  text.split(/[,;\s]+/).map((t) => t.trim()).filter(Boolean);

export const nextWarmup = (s: Snapshot): string | null => {
  const w = s.policy.warmup;
  if (!w.enabled) return null;
  const parts: string[] = [];
  if (w.times.length) parts.push(`at ${w.times.join(', ')}`);
  if (w.keepAlive) parts.push(`${parts.length ? 'and ' : ''}right after each reset, between ${w.activeFrom} and ${w.activeTo}`);
  return parts.length ? `Idle 5h sessions start ${parts.join(' ')}.` : 'On, but with no times and “Start a new session right after each reset” off, nothing starts by itself.';
};
