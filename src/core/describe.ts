/** Short English text for a decision reason (history, panel preview). */
export const describe = (reason: string): string => ({
  'limit-hit': 'Claude refused with a usage limit',
  exhausted: 'the active account reached 100%',
  'over-line': 'the active account reached its reserve',
  'active-disabled': 'the active account is out of automatic switching',
  'prefer-priority': 'a higher-priority account has room again',
  'no-active-account': 'no active account',
  'all-over': 'every account in automatic switching reached its reserve',
  'manual-hold': 'you picked this account manually',
  cooldown: 'waiting out the pause between switches',
  'usage-unknown': 'the active account’s usage is unknown',
  'no-accounts': 'cswap lists no accounts',
  'auto-off': 'automatic switching is off',
  ok: 'the active account is below its reserve',
}[reason] ?? reason);
