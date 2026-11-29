import { connectHost, type HostReadyContext } from '@openchamber/sdk';
import {
  applyHostReady,
  mountBadge,
  mountBanner,
  mountButton,
  mountCheckbox,
  mountSelect,
  mountSwitch,
  mountTextField,
  type SelectOption,
} from '@openchamber/sdk/ui';

import { normalizePolicy, normalizeTime } from '../core/policy.ts';
import { displayUsage, lastReadingText } from '../core/display-usage.ts';
import type { PublicAccount, Snapshot } from '../core/snapshot.ts';
import type { AccountPolicy, Policy, StopResume, TieBreak } from '../core/types.ts';
import { accountMarker } from '../core/status-view.ts';
import { VERSION } from '../core/version.ts';
import { ago, clock, headline, nextWarmup, parseTimes, pct, problems, resetText, resetWhen, tone } from './view.ts';

const host = connectHost();
const root = document.querySelector('#root') as HTMLElement;

let snap: Snapshot | null = null;
let draft: Policy | null = null;
let dirty = false;
let busy = false;
let note: { tone: 'success' | 'error' | 'info'; text: string } | null = null;

const css = `
  :root { color-scheme: light dark; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; font-family: var(--oc-font, system-ui); line-height: 1.4; color: var(--oc-fg); background: var(--oc-bg); }
  ::selection { background: var(--oc-selection); color: var(--oc-selection-fg); }
  #root { padding: 12px; display: flex; flex-direction: column; gap: 12px; max-width: 760px; margin: 0 auto; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; min-width: 0; }
  .muted { color: var(--oc-muted); font-size: 0.85em; }
  .num { font-variant-numeric: tabular-nums; }
  .title { font-weight: 600; font-size: 1.05em; overflow-wrap: anywhere; }
  .card { border: 1px solid var(--oc-border); border-radius: var(--oc-radius, 8px); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; background: var(--oc-elevated, transparent); min-width: 0; }
  .card > * { min-width: 0; }
  .head .status { margin: 2px 0 0; }
  .preview { font-size: .85em; padding: 8px 10px; border-radius: 6px; background: color-mix(in srgb, var(--oc-fg) 6%, transparent); }
  .readat { display: flex; align-items: center; gap: 10px; margin-left: auto; }
  .card.stop { border-color: var(--oc-error); background: color-mix(in srgb, var(--oc-error) 10%, var(--oc-elevated, transparent)); }
  .card.stop .title { color: var(--oc-error-text, var(--oc-error)); }
  .card.stop .body { font-size: .9em; }
  .card.stop .muted { color: color-mix(in srgb, var(--oc-fg) 70%, var(--oc-error)); }

  /* account list */
  .quick { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 12px; padding: 10px 0; border-bottom: 1px solid var(--oc-border); }
  .quick:first-child { padding-top: 0; }
  .qtitle { font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .qtitle .name { overflow-wrap: anywhere; }
  .qactions { display: flex; align-items: center; gap: 12px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--oc-muted); flex: none; }
  .dot.on { background: var(--oc-success); border-color: var(--oc-success); }
  .meters { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 4px; font-size: .85em; color: var(--oc-muted); font-variant-numeric: tabular-nums; }
  .meter { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .meter > .label { min-width: 2.7em; }
  .meter b { color: var(--oc-fg); font-weight: 600; min-width: 4ch; text-align: right; }
  .mini { position: relative; width: 40px; height: 4px; border-radius: 2px; background: var(--oc-muted-surface, rgba(127,127,127,.2)); overflow: hidden; }
  .mini > .fill { position: absolute; inset: 0 auto 0 0; border-radius: 2px; }
  .resets { margin-top: 4px; font-size: .85em; color: var(--oc-muted); font-variant-numeric: tabular-nums; line-height: 1.5; }
  .resets > div { overflow-wrap: anywhere; }
  .about { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; color: var(--oc-muted); font-size: .8em; padding: 4px 2px; }
  .footnote { color: var(--oc-muted); font-size: .8em; }

  /* usage bars */
  .win { display: flex; flex-direction: column; gap: 6px; font-size: .9em; }
  .win .head { display: flex; justify-content: space-between; align-items: baseline; gap: 4px 8px; flex-wrap: wrap; }
  .win b { font-weight: 600; font-variant-numeric: tabular-nums; }
  .bar { position: relative; height: 8px; border-radius: 4px; background: var(--oc-muted-surface, rgba(127,127,127,.2)); }
  .bar > .fill { position: absolute; inset: 0 auto 0 0; border-radius: 4px; }
  .bar > .reserve { position: absolute; inset: 0 0 0 auto; border-radius: 0 4px 4px 0; background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--oc-fg) 22%, transparent) 0 2px, transparent 2px 5px); }
  .bar > .line { position: absolute; top: -3px; bottom: -3px; width: 2px; border-radius: 1px; background: var(--oc-fg); opacity: .6; }
  .fill.success { background: var(--oc-success); } .fill.warning { background: var(--oc-warning); }
  .fill.error { background: var(--oc-error); } .fill.neutral { background: var(--oc-muted); }

  /* sections */
  details > summary { list-style: none; cursor: pointer; font-weight: 600; display: flex; align-items: center; gap: 10px; border-radius: 4px; margin: -2px; padding: 2px; }
  details > summary::-webkit-details-marker { display: none; }
  details > summary::before { content: ''; flex: none; width: 6px; height: 6px; margin: 0 2px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); opacity: .7; transition: transform .15s ease-out; }
  details[open] > summary::before { transform: rotate(45deg); }
  details > summary .hint { margin-left: auto; font-weight: 400; font-size: .85em; color: var(--oc-muted); white-space: nowrap; }
  .sbody { display: flex; flex-direction: column; gap: 12px; padding-top: 6px; }
  .sbody > * { min-width: 0; }
  summary:focus-visible { outline: 2px solid var(--oc-focus, var(--oc-primary)); outline-offset: 2px; }
  .intro { color: var(--oc-muted); font-size: .85em; margin: 0; max-width: 68ch; }
  .legend { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0; font-size: .85em; }
  .legend dt { font-weight: 600; }
  .legend dd { margin: 0; color: var(--oc-muted); }
  .order { font-size: .85em; padding: 8px 10px; border-radius: 6px; background: color-mix(in srgb, var(--oc-fg) 6%, transparent); font-variant-numeric: tabular-nums; }
  .rule { display: flex; flex-direction: column; gap: 10px; padding-top: 14px; border-top: 1px solid var(--oc-border); }
  .rule > * { min-width: 0; }
  .rule .top { display: flex; align-items: flex-start; gap: 8px; }
  .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px 12px; align-items: start; }
  .fields > * { min-width: 0; }
  .fields input { width: 100%; min-width: 0; }
  .checks { display: flex; flex-direction: column; gap: 6px; }
  .group { display: flex; flex-direction: column; gap: 10px; padding-top: 12px; border-top: 1px solid var(--oc-border); }
  .row.sep { padding-top: 12px; border-top: 1px solid var(--oc-border); }

  /* history and save bar */
  h2 { margin: 0; font-size: 1em; font-weight: 600; }
  .log { list-style: none; margin: 0; padding: 0; font-size: .85em; display: flex; flex-direction: column; gap: 6px; }
  .log li { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 10px; }
  .log .at { color: var(--oc-muted); font-variant-numeric: tabular-nums; }
  .savebar { position: sticky; bottom: 0; margin: 0 -12px -12px; padding: 10px 12px; background: var(--oc-bg); }
  .savebar:empty { display: none; }
  .savebar .failed { color: var(--oc-error-text, var(--oc-error)); }
  .savebar .row { border: 1px solid var(--oc-primary); border-radius: var(--oc-radius, 8px); padding: 8px 10px 8px 14px; background: var(--oc-elevated, var(--oc-bg)); }

  @media (max-width: 420px) {
    #root { padding: 10px; gap: 10px; }
    .card { padding: 12px; }
    .savebar { margin: 0 -10px -10px; padding: 10px; }
  }
  @media (prefers-reduced-motion: reduce) { details > summary::before { transition: none; } }
`;
const style = document.createElement('style');
style.textContent = css;
document.head.append(style);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const box = (parent: Element) => { const d = el('div'); parent.append(d); return d; };

const call = async (method: string, path: string, body?: unknown): Promise<Snapshot> => {
  const result = await host.serviceRequest({ method, path, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as never);
  let data: unknown;
  try { data = JSON.parse(result.body); } catch { data = null; }
  if (result.status >= 400) throw new Error((data as { error?: string } | null)?.error ?? `HTTP ${result.status}`);
  return data as Snapshot;
};

const accept = (next: Snapshot, force = false) => {
  snap = next;
  if (!dirty || force) {
    draft = structuredClone(next.policy);
    dirty = false;
  }
  void host.setBadge(next.accounts.some((a) => a.active && a.over) ? 1 : null);
};

const act = async (label: string, fn: () => Promise<Snapshot>, done?: string) => {
  if (busy) return;
  busy = true;
  note = { tone: 'info', text: `${label}…` };
  render();
  try {
    accept(await fn(), true);
    note = done ? { tone: 'success', text: done } : null;
    if (note) {
      const shown = note;
      setTimeout(() => { if (note === shown) { note = null; if (!dirty) render(); } }, 6000);
    }
  } catch (error) {
    note = { tone: 'error', text: `${label} failed: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    busy = false;
    render();
  }
};

/** Saves one change right away (switches that should not wait for "Save"). */
const saveNow = (label: string, change: (p: Policy) => void, done: string) => {
  const next = structuredClone(snap!.policy);
  change(next);
  if (draft) change(draft);
  void act(label, () => call('PUT', '/policy', { policy: normalizePolicy(next) }), done);
};

let saveBar: HTMLElement | null = null;
const markDirty = () => { dirty = true; renderSaveBar(); };
const renderSaveBar = () => {
  if (!saveBar) return;
  saveBar.replaceChildren();
  if (!dirty) return;
  const row = el('div', 'row');
  row.setAttribute('role', 'status');
  const failed = note?.tone === 'error' && note.text.startsWith('Saving failed');
  row.append(el('span', `grow${failed ? ' failed' : ''}`, failed ? 'Not saved. Your changes are still here; try again.' : 'You have unsaved changes.'));
  saveBar.append(row);
  mountButton(row, { label: 'Discard', variant: 'ghost', size: 'sm', onClick: () => { dirty = false; draft = structuredClone(snap!.policy); render(); } });
  mountButton(row, { label: 'Save', size: 'sm', onClick: () => { void act('Saving', () => call('PUT', '/policy', { policy: normalizePolicy(draft) }), 'Saved'); } });
};

const numberField = (parent: Element, label: string, value: number, onValue: (v: number) => void, helper?: string) => {
  const holder = box(parent);
  mountTextField(holder, {
    label,
    value: String(Math.round(value * 10) / 10),
    helper,
    onChange: (text) => {
      const v = Number(text.replace(',', '.'));
      if (text.trim() !== '' && Number.isFinite(v)) { onValue(v); markDirty(); }
    },
  });
  holder.querySelector('input')?.setAttribute('inputmode', 'decimal');
};
const textField = (parent: Element, label: string, value: string, onValue: (v: string) => void, placeholder?: string, helper?: string) => {
  mountTextField(box(parent), { label, value, placeholder, helper, onChange: (v) => { onValue(v); markDirty(); } });
};
const checkbox = (parent: Element, label: string, checked: boolean, onValue: (v: boolean) => void, description?: string) => {
  mountCheckbox(box(parent), { label, checked, description, onChange: (v) => { onValue(v); markDirty(); } });
};
const select = <T extends string>(parent: Element, label: string, value: T, options: { id: T; label: string; hint?: string }[], onValue: (v: T) => void) => {
  const handle = mountSelect(box(parent), {
    label,
    value,
    options: options as SelectOption[],
    onChange: (id) => { onValue(id as T); handle.update({ value: id }); markDirty(); },
  });
};

const WINDOW_NAME = { '5h': '5h session', week: 'Week' } as const;

/** Usage bar: fill up to the current usage, hatched reserve after the switch line. */
const bar = (parent: Element, name: keyof typeof WINDOW_NAME, value: number | null, limit: number, resetsAt: number | null, now: number, idleText: string, stale = false) => {
  const row = el('div', 'win');
  const head = el('div', 'head');
  const left = el('span');
  left.append(el('span', 'muted', `${WINDOW_NAME[name]} `), el('b', '', pct(value)));
  if (limit < 100) left.append(el('span', 'muted', ` · switches at ${limit}%`));
  const reset = stale ? resetsAt && resetsAt > now ? resetText(resetsAt, now) : resetsAt ? 'already reset' : 'reset time unknown' : resetText(resetsAt, now, idleText);
  head.append(left, el('span', 'muted num', reset));
  row.append(head);
  const b = el('div', 'bar');
  b.setAttribute('role', 'img');
  b.setAttribute('aria-label', `${WINDOW_NAME[name]}: ${value === null ? 'usage unknown' : `${Math.round(value)}% used`}${limit < 100 ? `, switches at ${limit}%` : ', no reserve'}`);
  const fill = el('div', `fill ${tone(value, limit)}`);
  fill.style.width = `${Math.min(100, Math.max(0, value ?? 0))}%`;
  b.append(fill);
  if (limit < 100) {
    const reserve = el('div', 'reserve');
    reserve.style.width = `${100 - Math.max(0, limit)}%`;
    const line = el('div', 'line');
    line.style.left = `calc(${Math.max(0, limit)}% - 1px)`;
    b.append(reserve, line);
  }
  row.append(b);
  parent.append(row);
};

/** Compact meter for the account list: "5h ▬ 61%". */
const meter = (parent: Element, name: string, value: number | null, limit: number, extra = '') => {
  const m = el('span', 'meter');
  const mini = el('span', 'mini');
  mini.setAttribute('aria-hidden', 'true');
  const fill = el('span', `fill ${tone(value, limit)}`);
  fill.style.width = `${Math.min(100, Math.max(0, value ?? 0))}%`;
  mini.append(fill);
  m.append(el('span', 'label', name), mini, el('b', '', pct(value)));
  if (extra) m.append(el('span', '', extra));
  parent.append(m);
};

/** Collapsible sections keep their open/closed state across re-renders. */
const openSections = new Set<string>();
const section = (title: string, key: string, hint?: string) => {
  const d = el('details', 'card');
  d.open = openSections.has(key);
  d.addEventListener('toggle', () => { if (d.open) openSections.add(key); else openSections.delete(key); });
  const sum = el('summary');
  sum.append(el('span', '', title));
  if (hint) sum.append(el('span', 'hint', hint));
  const content = el('div', 'sbody');
  d.append(sum, content);
  root.append(d);
  return content;
};

/** Saves one account's rule right away (no "Save"). */
const saveAccountNow = (n: number, patch: Partial<AccountPolicy>, label: string, done: string) =>
  saveNow(label, (p) => { p.accounts[String(n)] = { ...(p.accounts[String(n)] ?? { ...p.defaults }), ...patch }; }, done);

const renderQuick = (s: Snapshot, now: number) => {
  const card = el('div', 'card');
  const list = el('div');
  card.append(list);
  for (const a of s.accounts) {
    const usage = displayUsage(a);
    const row = el('div', 'quick');
    const left = el('div');
    const title = el('div', 'qtitle');
    const dot = el('span', a.active ? 'dot on' : 'dot');
    dot.setAttribute('aria-hidden', 'true');
    title.append(dot, el('span', 'name', `#${a.number} ${a.label}`));
    if (a.active) mountBadge(title, { label: 'Active', tone: 'primary' });
    const marker = accountMarker(a);
    if (marker === 'at reserve') mountBadge(title, { label: 'At reserve', tone: 'warning' });
    if (marker === 'left out') mountBadge(title, { label: 'Left out', tone: 'neutral' });
    left.append(title);
    const meters = el('div', 'meters');
    meter(meters, '5h', usage.fiveHour.pct, a.limit5h, usage.lastReadAt === null && a.idle5h ? 'idle' : '');
    meter(meters, 'week', usage.sevenDay.pct, a.limit7d);
    meters.append(el('span', 'meter', `priority ${a.policy.priority}`));
    left.append(meters);
    const stale = usage.lastReadAt !== null;
    const resets = el('div', 'resets');
    resets.append(
      el('div', '', `5h ${resetWhen(usage.fiveHour.resetsAt, now, a.idle5h ? 'idle, not running' : 'no reset time', stale)}`),
      el('div', '', `week ${resetWhen(usage.sevenDay.resetsAt, now, 'no reset time', stale)}`),
    );
    left.append(resets);
    if (usage.lastReadAt !== null) left.append(el('div', 'muted', lastReadingText(usage.lastReadAt, now)));
    row.append(left);
    const actions = el('div', 'qactions');
    row.append(actions);
    if (!a.active) mountButton(actions, { label: 'Use', size: 'xs', variant: 'secondary', disabled: busy, onClick: () => { void act(`Switching to #${a.number}`, () => call('POST', '/use-account', { number: a.number }), `Now on #${a.number}.${s.policy.auto && s.policy.manualHoldMinutes > 0 ? ` Automatic switching won’t move it for ${s.policy.manualHoldMinutes} min.` : ''}`); } });
    mountSwitch(box(actions), {
      label: 'Auto',
      checked: a.policy.enabled,
      disabled: busy,
      onChange: (v) => saveAccountNow(a.number, { enabled: v }, v ? 'Adding' : 'Removing', v ? `#${a.number} is in automatic switching` : `#${a.number} is out of automatic switching`),
    });
    list.append(row);
  }
  const inRot = s.accounts.filter((a) => a.policy.enabled).map((a) => `#${a.number}`);
  const outRot = s.accounts.filter((a) => !a.policy.enabled).map((a) => `#${a.number}`);
  card.append(el('div', 'footnote', `Auto = included in automatic switching. In automatic switching: ${inRot.join(', ') || 'none'}. Left out: ${outRot.join(', ') || 'none'}. Accounts disabled in cswap aren’t listed.`));
  return card;
};

/** "Order: #5 (10) → #4 = #7 (0)", from the rules as edited (before Save). */
const priorityOrder = (accounts: PublicAccount[]): string => {
  const groups = new Map<number, string[]>();
  for (const a of accounts) {
    const p = accountPolicy(a.number);
    if (!p.enabled) continue;
    groups.set(p.priority, [...(groups.get(p.priority) ?? []), `#${a.number}`]);
  }
  const chain = [...groups.entries()].sort((x, y) => y[0] - x[0]).map(([prio, list]) => `${list.join(' = ')} (${prio})`);
  const out = accounts.filter((a) => !accountPolicy(a.number).enabled).map((a) => `#${a.number}`);
  const tie = [...groups.values()].some((l) => l.length > 1) ? ' “=” means same priority; the tie-break decides.' : '';
  return `Order now: ${chain.join(' → ') || 'none'}.${out.length ? ` Left out: ${out.join(', ')}.` : ''}${tie}`;
};

const accountPolicy = (n: number): AccountPolicy => draft!.accounts[String(n)] ?? { ...draft!.defaults };
let orderLine: { el: HTMLElement; accounts: PublicAccount[] } | null = null;
const editAccount = (n: number, patch: Partial<AccountPolicy>) => {
  draft!.accounts[String(n)] = { ...accountPolicy(n), ...patch };
  if (orderLine) orderLine.el.textContent = priorityOrder(orderLine.accounts);
  markDirty();
};

const renderAccount = (a: PublicAccount, now: number) => {
  const p = accountPolicy(a.number);
  const usage = displayUsage(a);
  const block = el('div', 'rule');
  const top = el('div', 'top');
  const name = el('div', 'grow');
  name.append(el('div', 'title', `#${a.number} ${a.label}`));
  const sub = [a.plan, a.usageStatus === 'ok' ? null : `usage ${a.usageStatus}`].filter(Boolean).join(' · ');
  if (sub) name.append(el('div', 'muted', sub));
  top.append(name);
  block.append(top);
  if (usage.lastReadAt !== null) block.append(el('div', 'muted', lastReadingText(usage.lastReadAt, now)));
  if (a.active) mountBadge(top, { label: 'Active', tone: 'primary' });
  else if (!p.enabled) mountBadge(top, { label: 'Left out', tone: 'neutral' });
  else if (a.over) mountBadge(top, { label: 'At reserve', tone: 'warning' });
  bar(block, '5h', usage.fiveHour.pct, 100 - p.reserve5h, usage.fiveHour.resetsAt, now, a.idle5h ? 'idle' : '', usage.lastReadAt !== null);
  bar(block, 'week', usage.sevenDay.pct, 100 - p.reserve7d, usage.sevenDay.resetsAt, now, '', usage.lastReadAt !== null);

  const f = el('div', 'fields');
  block.append(f);
  numberField(f, 'Priority', p.priority, (v) => editAccount(a.number, { priority: Math.round(v) }), 'Higher goes first (−100 to 100)');
  numberField(f, '5h reserve (%)', p.reserve5h, (v) => editAccount(a.number, { reserve5h: v }), p.reserve5h > 0 ? `Switches at ${100 - p.reserve5h}%` : 'No reserve: uses it all');
  numberField(f, 'Weekly reserve (%)', p.reserve7d, (v) => editAccount(a.number, { reserve7d: v }), p.reserve7d > 0 ? `Switches at ${100 - p.reserve7d}%` : 'No reserve: uses it all');
  const checks = el('div', 'checks');
  block.append(checks);
  checkbox(checks, 'Include in automatic switching', p.enabled, (v) => editAccount(a.number, { enabled: v }));
  checkbox(checks, 'Start its 5h session automatically', p.warmup, (v) => editAccount(a.number, { warmup: v }));
  return block;
};

const headBadge = (s: Snapshot): { label: string; tone: 'error' | 'warning' } | null => {
  const active = s.accounts.find((a) => a.active);
  if (s.state.stop) return { label: 'Stopped', tone: 'error' };
  if (!s.cswap || s.accounts.length === 0) return null;
  if (!active) return { label: 'No account', tone: 'error' };
  if (active.usageStatus !== 'ok' || active.fiveHour.pct === null || active.sevenDay.pct === null) return { label: 'Usage unknown', tone: 'warning' };
  if (active.over) return { label: 'At reserve', tone: 'warning' };
  return null;
};

/** Footer: the version that is running. */
const renderAbout = () => {
  const about = el('div', 'about');
  about.append(el('span', 'num', `Cylinder v${VERSION}`));
  return about;
};

const render = () => {
  root.replaceChildren();
  if (!snap || !draft) {
    if (note?.tone === 'error') mountBanner(box(root), { tone: 'error', title: note.text, body: 'The panel retries every 30 seconds.' });
    else root.append(el('div', 'muted', 'Loading accounts…'));
    return;
  }
  const s = snap;
  const d = draft;
  const now = Date.now();

  // ---- header: the active account and the global switch
  const h = headline(s);
  const head = el('div', 'card head');
  const top = el('div', 'row');
  const titles = el('div', 'grow');
  titles.append(el('div', 'title', h.title), el('div', 'muted status', h.detail));
  top.append(titles);
  head.append(top);
  const badge = headBadge(s);
  if (badge) mountBadge(top, badge);
  const controls = el('div', 'row');
  head.append(controls);
  mountSwitch(box(controls), {
    label: 'Automatic switching',
    checked: s.policy.auto,
    disabled: busy,
    onChange: (checked) => saveNow(checked ? 'Turning on' : 'Turning off', (p) => { p.auto = checked; }, checked ? 'Automatic switching is on' : 'Automatic switching is off'),
  });
  const readAt = el('div', 'readat');
  readAt.append(el('span', 'muted num', s.state.lastTickAt ? `Read ${ago(s.state.lastTickAt, now)}` : 'Not read yet'));
  controls.append(readAt);
  mountButton(readAt, { label: 'Refresh', variant: 'outline', size: 'sm', loading: busy, onClick: () => { void act('Refreshing', () => call('POST', '/refresh')); } });
  if (!s.state.stop && s.accounts.length > 0) head.append(el('div', 'preview', s.preview.text));
  if (s.state.hold && s.state.hold.until > now) {
    const hr = el('div', 'row');
    hr.append(el('span', 'grow muted', `#${s.state.hold.account} is held manually until ${clock(s.state.hold.until)}. Automatic switching moves it only if its limit runs out.`));
    head.append(hr);
    mountButton(hr, { label: 'Release', size: 'xs', variant: 'ghost', disabled: busy, onClick: () => { void act('Releasing', () => call('POST', '/release-hold'), 'Released. Automatic switching is in charge again.'); } });
  }
  root.append(head);

  // ---- emergency stop
  if (s.state.stop) {
    const manual = s.policy.stop.resume === 'manual' && !s.state.stop.untilRoom;
    const card = el('div', 'card stop');
    card.setAttribute('role', 'alert');
    card.append(
      el('div', 'title', 'Claude sessions are stopped'),
      el('div', 'body', `Since ${clock(s.state.stop.since)}: ${s.state.stop.reason}. Every Claude request fails until ${manual ? 'you tap Resume' : 'an account has room again'}.`),
    );
    const sr = el('div', 'row');
    card.append(sr);
    mountButton(sr, { label: 'Continue anyway', size: 'sm', variant: 'destructive', disabled: busy, onClick: () => { void act('Continuing', () => call('POST', '/continue'), 'Claude sessions run until the next reset'); } });
    if (manual) mountButton(sr, { label: 'Resume', size: 'sm', variant: 'outline', disabled: busy, onClick: () => { void act('Resuming', () => call('POST', '/resume'), 'Claude sessions resumed'); } });
    card.append(el('div', 'muted', 'Continue anyway uses the reserves until the next reset of any account in automatic switching.'));
    root.append(card);
  } else if (s.state.override && s.state.override.until > now) {
    mountBanner(box(root), {
      tone: 'warning',
      title: `Using the reserves until ${clock(s.state.override.until)}`,
      body: 'You chose Continue anyway; the emergency stop comes back after that. Stop again stops Claude sessions now, until an account has room.',
      action: { label: 'Stop again', onClick: () => { void act('Stopping', () => call('POST', '/stop-again'), 'Stopped until an account has room'); } },
    });
  }

  if (note) mountBanner(box(root), { tone: note.tone, title: note.text });
  for (const p of problems(s)) mountBanner(box(root), { tone: p.tone, title: p.title, body: p.body });

  // ---- account list
  if (s.accounts.length > 0) root.append(renderQuick(s, now));

  // ---- per-account rules
  const rules = section('Account rules', 'rules', 'Priority and reserve');
  const legend = el('dl', 'legend');
  for (const [term, text] of [
    ['Priority', 'Higher numbers are used first. 0 is the default; negative numbers go last.'],
    ['Reserve', 'How much of the 5h session and the week to leave unused. At 100% minus the reserve, automatic switching moves to the next account.'],
  ]) legend.append(el('dt', '', term), el('dd', '', text));
  rules.append(legend);
  const order = el('div', 'order', priorityOrder(s.accounts));
  order.setAttribute('aria-live', 'polite');
  orderLine = { el: order, accounts: s.accounts };
  rules.append(order);
  for (const a of s.accounts) rules.append(renderAccount(a, now));

  // ---- strategy
  const tieLabel = { reset7d: 'Weekly reset first', reset5h: '5h reset first', room: 'Most room' } as const;
  const strat = section('Switching order', 'strategy', tieLabel[d.strategy.tieBreak] ?? '');
  checkbox(strat, 'Go back to a higher-priority account once it has room', d.strategy.returnToPriority, (v) => { d.strategy.returnToPriority = v; }, 'For example, when its 5h session resets while you’re on another account.');
  const sf = el('div', 'fields');
  strat.append(sf);
  select<TieBreak>(sf, 'Tie-break for equal priority', d.strategy.tieBreak, [
    { id: 'reset7d', label: 'Week resets first', hint: 'Spends what resets soonest' },
    { id: 'reset5h', label: '5h session resets first' },
    { id: 'room', label: 'Most room left' },
  ], (v) => { d.strategy.tieBreak = v; });
  numberField(sf, 'Keep a manual pick for (min)', d.manualHoldMinutes, (v) => { d.manualHoldMinutes = Math.round(v); }, '0 lets automatic switching undo it right away');

  // ---- warmup
  const warm = section('Start 5h sessions automatically', 'warmup', d.warmup.enabled ? 'On' : 'Off');
  warm.append(el('p', 'intro', 'A 5h session only starts counting at its first message. A tiny message at set times starts it early, so it also resets early: started at 06:00, it resets at 11:00. It runs in an empty folder and doesn’t change the active account.'));
  mountSwitch(box(warm), { label: 'Send at set times', checked: d.warmup.enabled, onChange: (v) => { d.warmup.enabled = v; markDirty(); } });
  const wf = el('div', 'fields');
  warm.append(wf);
  textField(wf, 'Times (HH:MM, comma-separated)', d.warmup.times.join(', '), (v) => {
    d.warmup.times = parseTimes(v).map(normalizeTime).filter((t): t is string => t !== null);
  }, '06:00, 13:00');
  textField(wf, 'Model', d.warmup.model, (v) => { d.warmup.model = v.trim() || 'haiku'; }, 'haiku', 'A small model is enough');
  const ka = el('div', 'group');
  warm.append(ka);
  checkbox(ka, 'Start a new session right after each reset', d.warmup.keepAlive, (v) => { d.warmup.keepAlive = v; }, 'Only between the hours below.');
  const wa = el('div', 'fields');
  ka.append(wa);
  textField(wa, 'From (HH:MM)', d.warmup.activeFrom, (v) => { const t = normalizeTime(v); if (t) d.warmup.activeFrom = t; }, '07:00');
  textField(wa, 'Until (HH:MM)', d.warmup.activeTo, (v) => { const t = normalizeTime(v); if (t) d.warmup.activeTo = t; }, '23:00');
  const wr = el('div', 'row sep');
  warm.append(wr);
  wr.append(el('span', 'grow muted', nextWarmup(s) ?? 'Off. When on, only accounts with “Start its 5h session automatically” take part.'));
  mountButton(wr, { label: 'Start idle sessions now', size: 'sm', variant: 'outline', disabled: busy, onClick: () => { void act('Starting idle sessions', () => call('POST', '/warmup'), 'Started. Details in History.'); } });

  // ---- emergency stop settings
  const stopSec = section('Emergency stop', 'stop', d.stop.enabled ? 'On' : 'Off');
  stopSec.append(el('p', 'intro', 'When every account in automatic switching reaches its reserve, stop Claude sessions instead of using up the reserves. Useful when a task runs while you’re away. Needs automatic switching on.'));
  checkbox(stopSec, 'Stop Claude sessions when every account reaches its reserve', d.stop.enabled, (v) => { d.stop.enabled = v; });
  const stf = el('div', 'fields');
  stopSec.append(stf);
  select<StopResume>(stf, 'Resume', d.stop.resume, [
    { id: 'auto', label: 'When an account has room', hint: 'For example, after a 5h reset' },
    { id: 'manual', label: 'Only when I tap Resume' },
  ], (v) => { d.stop.resume = v; });

  // ---- engine
  const adv = section('Advanced', 'advanced');
  const af = el('div', 'fields');
  adv.append(af);
  numberField(af, 'Check usage every (s)', d.intervalSeconds, (v) => { d.intervalSeconds = v; });
  numberField(af, 'Wait between switches (s)', d.cooldownSeconds, (v) => { d.cooldownSeconds = v; }, 'Skipped when an account reaches 100%');
  numberField(af, 'Switch margin (%)', d.hysteresisPct, (v) => { d.hysteresisPct = v; }, 'Only switch to an account this far below its switch line. Reserve 20% and margin 5: it must be under 75%.');

  // ---- history
  if (s.state.events.length > 0) {
    const hist = el('div', 'card');
    hist.append(el('h2', '', 'History'));
    const log = el('ol', 'log');
    for (const e of [...s.state.events].reverse().slice(0, 15)) {
      const line = el('li');
      const t = new Date(e.at);
      line.append(el('span', 'at', `${t.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' })} ${clock(e.at)}`), el('span', '', e.message));
      log.append(line);
    }
    hist.append(log);
    root.append(hist);
  }

  root.append(renderAbout());

  saveBar = el('div', 'savebar');
  root.append(saveBar);
  renderSaveBar();
};

let started = false;
host.onReady((context: HostReadyContext) => {
  applyHostReady(context, document.documentElement);
  if (started) return;
  started = true;
  render();
  const load = (refresh = false) => call('GET', refresh ? '/state?refresh=1' : '/state').then((next) => { accept(next); if (note?.tone === 'error' && note.text.startsWith('Can’t reach')) note = null; if (!dirty && !busy) render(); }).catch((error) => {
    note = { tone: 'error', text: `Can’t reach the Cylinder service: ${error instanceof Error ? error.message : String(error)}` };
    render();
  });
  host.onServiceEvent((event) => {
    if (event.topic !== 'state') return;
    accept(event.data as unknown as Snapshot);
    if (!dirty && !busy) render();
  });
  void load();
  setInterval(() => { if (!dirty && !busy && document.visibilityState === 'visible') void load(); }, 30_000);
});
