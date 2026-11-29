import type { Account } from './types.ts';

/** Keep the last complete live reading across cswap polls; never fill live fields. */
export const rememberUsage = (account: Account, previous: Account | undefined, now: number): Account => {
  const observed = account.usageStatus === 'ok' && account.fiveHour.pct !== null && account.sevenDay.pct !== null
    ? {
        fiveHour: account.fiveHour,
        sevenDay: account.sevenDay,
        at: now - Math.max(0, account.usageAgeSeconds ?? 0) * 1000,
      }
    : null;
  const saved = previous?.email === account.email ? previous?.lastGoodUsage : null;
  const candidates = [observed, account.lastGoodUsage, saved].filter((v): v is NonNullable<Account['lastGoodUsage']> => !!v);
  return { ...account, lastGoodUsage: candidates.sort((a, b) => b.at - a.at)[0] ?? null };
};

/** Historical cswap readings are presentation-only. Engine decisions use the live fields. */
export const displayUsage = (account: Pick<Account, 'usageStatus' | 'fiveHour' | 'sevenDay' | 'lastGoodUsage'>) => {
  const previous = account.usageStatus !== 'ok' ? account.lastGoodUsage : null;
  return {
    fiveHour: previous?.fiveHour ?? account.fiveHour,
    sevenDay: previous?.sevenDay ?? account.sevenDay,
    lastReadAt: previous?.at ?? null,
  };
};

export const lastReadingText = (at: number, now: number): string => {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  const age = min < 60 ? `${min} min` : min < 24 * 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${Math.floor(min / 1440)}d ${Math.floor(min / 60) % 24}h`;
  return `Last reading ${age} ago · current usage unavailable`;
};
