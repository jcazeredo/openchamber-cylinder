// The Work Status section ("Cylinder"): a read-only glance at each account's
// 5h and weekly usage. Controls remain in the full panel.

import type { GuestStatusRow, GuestStatusView } from '@openchamber/sdk';

import { describe } from './describe.ts';
import { displayUsage, lastReadingText } from './display-usage.ts';
import type { PublicAccount, Snapshot } from './snapshot.ts';

const ROWS_MAX = 16;
const cut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

export const untilText = (at: number | null, now: number): string => {
  if (!at || at <= now) return '';
  const min = Math.round((at - now) / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${String(min % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
};

const clock = (at: number) => {
  try {
    return new Date(at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(at).toISOString().slice(0, 16);
  }
};

/** Local HH:MM, for "until 19:00". */
const hhmm = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const accountTitle = (a: Pick<PublicAccount, 'number' | 'label'>) => `#${a.number} ${a.label}`;

type WindowCard = { label: '5h' | 'week'; percent: string; reset: string; exactReset: string | null };
/** "at reserve": automatic switching moves off it; "left out": not in automatic switching. */
export type AccountMarker = 'at reserve' | 'left out' | null;
type AccountCard = { id: number; name: string; active: boolean; marker: AccountMarker; windows: WindowCard[]; status?: string };
export type StatusAlert = { tone: 'error' | 'warning'; title: string; hint: string };

export const accountMarker = (a: Pick<PublicAccount, 'policy' | 'over'>): AccountMarker =>
  !a.policy.enabled ? 'left out' : a.over ? 'at reserve' : null;

/** The emergency stop or "Continue anyway", the first thing the Work Status shows. */
export const statusAlert = (s: Snapshot, now = s.now): StatusAlert | null => {
  if (s.state.stop) {
    const reason = s.state.stop.reason === describe('all-over') ? 'every account is at its reserve' : s.state.stop.reason;
    return { tone: 'error', title: 'Claude sessions stopped', hint: `${reason.charAt(0).toUpperCase()}${reason.slice(1)} · open Cylinder to continue.` };
  }
  if (s.state.override && s.state.override.until > now) return { tone: 'warning', title: `Using the reserves until ${hhmm(s.state.override.until)}`, hint: 'Continue anyway is on · open Cylinder to stop again.' };
  return null;
};

const windowCards = (fiveHour: PublicAccount['fiveHour'], sevenDay: PublicAccount['sevenDay'], idle5h: boolean, now: number, stale = false): WindowCard[] =>
  ([
    ['5h', fiveHour, idle5h],
    ['week', sevenDay, false],
  ] as const).map(([label, usage, idle]) => {
    const remaining = untilText(usage.resetsAt, now);
    return {
      label,
      percent: usage.pct === null ? '—' : pct(usage.pct),
      reset: usage.pct === null ? 'no reading' : remaining ? `resets in ${remaining}` : stale && usage.resetsAt ? 'already reset' : idle ? 'idle' : 'reset time unknown',
      exactReset: !stale && usage.resetsAt && usage.resetsAt > now && !idle ? clock(usage.resetsAt) : null,
    };
  });

/** The iframe's compact, account-first presentation; no values depend on hover. */
export const statusCards = (s: Snapshot, now = s.now): AccountCard[] =>
  s.accounts.map((a) => {
    const usage = displayUsage(a);
    return {
      id: a.number,
      name: accountTitle(a),
      active: a.active,
      marker: accountMarker(a),
      windows: windowCards(usage.fiveHour, usage.sevenDay, a.idle5h, now, usage.lastReadAt !== null),
      ...(usage.lastReadAt !== null ? { status: lastReadingText(usage.lastReadAt, now) } : {}),
    };
  });

const windowRow = (q: PublicAccount, window: '5h' | '7d', now: number): GuestStatusRow => {
  const usage = window === '5h' ? q.fiveHour : q.sevenDay;
  const idle = window === '5h' && q.idle5h;
  const remaining = untilText(usage.resetsAt, now);
  const reset = usage.pct === null ? 'no reading' : idle ? 'idle' : remaining ? `resets in ${remaining}` : 'reset time unknown';
  return {
    kind: 'line',
    id: `acc-${q.number}-${window}`,
    label: window === '5h' ? cut(accountTitle(q)) : 'week',
    ...(q.active && window === '5h' ? { dot: 'success' as const } : {}),
    value: usage.pct === null ? `${window === '5h' ? '5h' : 'week'} no reading` : `${window === '5h' ? '5h ' : ''}${pct(usage.pct)} (${reset})`,
    tooltip: `${accountTitle(q)} · ${window === '5h' ? '5h session' : 'week'}: ${pct(usage.pct)} used${usage.resetsAt && usage.resetsAt > now && !idle ? `; resets at ${clock(usage.resetsAt)}` : `; ${reset}`}.`,
  };
};

export const statusView = (s: Snapshot, now = s.now): GuestStatusView => {
  const rows: GuestStatusRow[] = [];
  const alert = statusAlert(s, now);
  if (alert) rows.push({ kind: 'note', id: alert.tone === 'error' ? 'stopped' : 'override', text: `${alert.title}. ${alert.hint}`, tone: alert.tone });
  const ordered = s.accounts;
  const room = ROWS_MAX - rows.length;
  const visible = ordered.slice(0, Math.floor((ordered.length * 2 > room ? room - 1 : room) / 2));
  for (const q of visible) rows.push(windowRow(q, '5h', now), windowRow(q, '7d', now));
  if (ordered.length > visible.length) rows.push({ kind: 'note', id: 'more', text: `${ordered.length - visible.length} more accounts in the Cylinder panel.`, tone: 'muted' });
  if (rows.length === 0) rows.push({ kind: 'note', id: 'empty', text: 'No accounts read yet. Open Cylinder and tap Refresh.', tone: 'muted' });
  return { rows };
};
