import type { QuotaProviderUsageData, QuotaProviderWindow } from '@openchamber/sdk';

import type { Snapshot } from './snapshot.ts';

const FIVE_HOURS = 5 * 3600;
const ONE_WEEK = 7 * 24 * 3600;

const win = (pct: number | null, resetsAt: number | null, seconds: number): QuotaProviderWindow => ({
  usedPercent: pct,
  windowSeconds: seconds,
  resetAt: resetsAt,
});

/**
 * The Usage card (header popover, Work Status, tray). OpenChamber shows every
 * top-level window as one row, with its key as the label, the reset time and
 * the percentage; "model" rows would show only their first window. So every
 * account gets two named windows: "#5 work ● · 5h" and "#5 work ● · week".
 */
export const quotaUsage = (s: Snapshot): QuotaProviderUsageData => {
  if (s.accounts.length === 0) {
    return { ok: false, configured: true, error: s.state.lastError ?? 'No accounts read yet. Open Cylinder and tap Refresh.', usage: null };
  }
  const windows: Record<string, QuotaProviderWindow> = {};
  for (const a of s.accounts.slice(0, 15)) {
    const name = `#${a.number} ${a.label}${a.active ? ' ●' : ''}`;
    const line5 = a.policy.reserve5h > 0 ? ` (switches at ${a.limit5h}%)` : '';
    const line7 = a.policy.reserve7d > 0 ? ` (switches at ${a.limit7d}%)` : '';
    windows[`${name} · 5h${line5}`.slice(0, 120)] = win(a.idle5h ? 0 : a.fiveHour.pct, a.idle5h ? null : a.fiveHour.resetsAt, FIVE_HOURS);
    windows[`${name} · week${line7}`.slice(0, 120)] = win(a.sevenDay.pct, a.sevenDay.resetsAt, ONE_WEEK);
  }
  const active = s.accounts.find((a) => a.active) ?? null;
  const planLabel = s.state.stop ? 'Claude sessions stopped: every account at its reserve' : active ? `Active: #${active.number} ${active.label} · automatic switching ${s.policy.auto ? 'on' : 'off'}` : 'No active account';
  return {
    ok: true,
    configured: true,
    planLabel: planLabel.slice(0, 120),
    ...(s.state.lastError ? { error: s.state.lastError.slice(0, 1900) } : {}),
    usage: { windows },
  };
};
