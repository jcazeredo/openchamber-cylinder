import { describe } from './describe.ts';
import { decide, viewAccount } from './engine.ts';
import type { Store } from './store.ts';
import type { AccountView, PluginReport, Policy, State } from './types.ts';

export type PublicAccount = Omit<AccountView, 'email'>;

export type Snapshot = {
  state: Omit<State, 'accounts'>;
  policy: Policy;
  /** One entry per enabled cswap account, active first, then by priority. */
  accounts: PublicAccount[];
  plugin: (PluginReport & { stale: boolean }) | null;
  /** What automatic switching does (or would do, when off) right now. */
  preview: { text: string; switchTo: number | null; reason: string };
  cswap: string | null;
  dir: string;
  now: number;
};

export const orderAccounts = <T extends Pick<PublicAccount, 'active' | 'number' | 'policy'>>(list: T[]): T[] =>
  [...list].sort((a, b) => Number(b.active) - Number(a.active) || b.policy.priority - a.policy.priority || a.number - b.number);

/** What the panel sees. Emails stay out: the label is the cswap alias or a masked email. */
export const snapshot = (store: Store, cswap: string | null, now = Date.now()): Snapshot => {
  const state = store.readState();
  const policy = store.readPolicy();
  const report = store.readPluginReport();
  const { accounts, ...rest } = state;
  const views = orderAccounts(accounts.map((a) => {
    const { email: _email, ...view } = viewAccount(a, policy, now);
    return view;
  }));
  const d = decide({ accounts, policy: { ...policy, auto: true }, state, now });
  const verb = policy.auto ? 'Switching' : 'If turned on, it would switch';
  const stay = policy.auto ? 'Staying' : 'If turned on, it would stay';
  const text = accounts.length === 0
    ? 'No cswap reading yet.'
    : d.switchTo !== null
      ? `${verb} to #${d.switchTo}: ${describe(d.reason)}.`
      : `${stay} as is: ${describe(d.reason)}.`;
  return {
    state: rest,
    policy,
    accounts: views,
    plugin: report ? { ...report, stale: now - report.at > 5 * 60_000 } : null,
    preview: { text, switchTo: d.switchTo, reason: d.reason },
    cswap,
    dir: store.dir,
    now,
  };
};
