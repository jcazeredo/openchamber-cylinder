import { connectHost, type HostReadyContext } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';

import type { Snapshot } from '../core/snapshot.ts';
import { statusAlert, statusCards } from '../core/status-view.ts';

const host = connectHost();
const root = document.querySelector('#root') as HTMLElement;

const style = document.createElement('style');
style.textContent = `
  :root { color-scheme: light dark; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; background: var(--oc-bg); color: var(--oc-fg); font: .95rem/1.35 var(--oc-font, system-ui); }
  ::selection { background: var(--oc-selection); color: var(--oc-selection-fg); }
  #root { padding: 4px 6px 2px; }
  .alert { margin: 2px 0 4px; padding: 6px 8px; border-radius: 6px; font-size: .9em; }
  .alert.error { background: color-mix(in srgb, var(--oc-error) 14%, transparent); }
  .alert.warning { background: color-mix(in srgb, var(--oc-warning) 14%, transparent); }
  .alert .title { display: block; font-weight: 600; overflow-wrap: anywhere; }
  .alert.error .title { color: var(--oc-error-text, var(--oc-error)); }
  .alert.warning .title { color: var(--oc-warning-text, var(--oc-warning)); }
  .alert .hint { display: block; color: var(--oc-muted); font-size: .92em; }
  .account { padding: 6px 4px 7px; border-bottom: 1px solid var(--oc-border); }
  .account:last-of-type { border-bottom: 0; }
  .account.out .name, .account.out .windows { opacity: .7; }
  .heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; min-width: 0; margin-bottom: 3px; }
  .name { min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
  .tag { flex: none; font-size: .8em; color: var(--oc-muted); }
  .tag.active { color: var(--oc-success-text, var(--oc-success)); }
  .tag.reserve { color: var(--oc-warning-text, var(--oc-warning)); }
  .windows { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 12px; }
  .window { min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 6px; font-variant-numeric: tabular-nums; }
  .metric { display: flex; align-items: baseline; gap: 5px; }
  .period { color: var(--oc-muted); }
  .percent { font-weight: 600; }
  .reset { color: var(--oc-muted); font-size: .88em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .message { margin: 0; padding: 7px 4px; color: var(--oc-muted); }
  .error { color: var(--oc-error-text, var(--oc-error)); }
  .refresh { display: flex; justify-content: flex-end; padding: 0 4px 2px; }
  .refresh button { font: inherit; font-size: .85em; color: var(--oc-muted); background: none; border: 0; padding: 2px 4px; cursor: pointer; border-radius: 4px; }
  .refresh button:hover:not(:disabled) { color: var(--oc-fg); }
  .refresh button:focus-visible { outline: 2px solid var(--oc-focus, var(--oc-primary)); outline-offset: 1px; }
  .refresh button:disabled { cursor: default; opacity: .6; }
  @media (max-width: 270px) { .windows { grid-template-columns: minmax(0, 1fr); } }
`;
document.head.append(style);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string) => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};

let latest: Snapshot | null = null;
let started = false;
let loading = false;
let lastHeight = 0;
let refreshing = false;
let headerButton = false;

const size = () => {
  const height = Math.max(24, Math.min(480, Math.ceil(root.getBoundingClientRect().height)));
  if (height !== lastHeight) {
    lastHeight = height;
    void host.setHeight(height);
  }
};
new ResizeObserver(size).observe(root);

const render = (message?: string) => {
  const scroll = window.scrollY;
  root.replaceChildren();
  if (!latest) {
    root.append(el('p', `message${message ? ' error' : ''}`, message ?? 'Reading accounts…'));
    size();
    return;
  }
  const alert = statusAlert(latest, Date.now());
  if (alert) {
    const box = el('div', `alert ${alert.tone}`, '');
    box.setAttribute('role', 'status');
    box.append(el('span', 'title', alert.title), el('span', 'hint', alert.hint));
    root.append(box);
  }
  const cards = statusCards(latest);
  if (!latest.accounts.length) root.append(el('p', 'message', 'No accounts read yet. Open Cylinder and tap Refresh.'));
  for (const card of cards) {
    const section = el('section', `account${card.marker === 'left out' ? ' out' : ''}`, '');
    section.setAttribute('aria-label', card.name);
    const heading = el('div', 'heading', '');
    heading.append(el('span', 'name', card.name));
    if (card.active) heading.append(el('span', 'tag active', 'Active'));
    if (card.marker === 'at reserve') heading.append(el('span', 'tag reserve', 'At reserve'));
    if (card.marker === 'left out') heading.append(el('span', 'tag', 'Left out'));
    section.append(heading);
    const windows = el('div', 'windows', '');
    for (const window of card.windows) {
      const item = el('div', 'window', '');
      const metric = el('div', 'metric', '');
      metric.append(el('span', 'period', window.label), el('span', 'percent', window.percent));
      const reset = el('span', 'reset', window.reset);
      if (window.exactReset) reset.title = `Resets at ${window.exactReset}`;
      item.append(metric, reset);
      windows.append(item);
    }
    if (card.status) section.append(el('div', 'reset', card.status));
    if (card.windows.length) section.append(windows);
    else if (!card.status) section.append(el('div', 'reset', 'Usage unavailable'));
    root.append(section);
  }
  if (message) root.append(el('p', 'message error', message));
  if (!headerButton) {
    const bar = el('div', 'refresh', '');
    const button = el('button', '', refreshing ? 'Refreshing…' : 'Refresh now');
    button.disabled = refreshing;
    button.addEventListener('click', () => { void refresh(); });
    bar.append(button);
    root.append(bar);
  }
  size();
  window.scrollTo(0, scroll);
};

const load = async () => {
  if (loading || document.visibilityState === 'hidden') return;
  loading = true;
  try {
    const response = await host.serviceRequest({ method: 'GET', path: '/state' });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    latest = JSON.parse(response.body) as Snapshot;
    render();
  } catch {
    render('Can’t reach the Cylinder service. Showing the last reading.');
  } finally {
    loading = false;
  }
};

const showControls = () => {
  if (headerButton) void host.setStatusControls([{ kind: 'button', id: 'refresh', label: refreshing ? 'Refreshing…' : 'Refresh', disabled: refreshing }]);
};

/** Reads cswap right now instead of waiting for the next scheduled check. */
const refresh = async () => {
  if (refreshing) return;
  refreshing = true;
  showControls();
  render();
  let failed = false;
  try {
    const response = await host.serviceRequest({ method: 'POST', path: '/refresh' });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    latest = JSON.parse(response.body) as Snapshot;
  } catch {
    failed = true;
  } finally {
    refreshing = false;
    showControls();
    render(failed ? 'Couldn’t refresh. Showing the last reading.' : undefined);
  }
};

host.onReady((context: HostReadyContext) => {
  applyHostReady(context, document.documentElement);
  if (started) return;
  started = true;
  headerButton = context.features?.statusControls === true;
  if (headerButton) {
    host.onStatusControl((event) => { if (event.id === 'refresh') void refresh(); });
    showControls();
  }
  render();
  host.onServiceEvent((event) => {
    if (event.topic !== 'state') return;
    latest = event.data as unknown as Snapshot;
    render();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void load(); });
  void load();
  setInterval(() => { void load(); }, 5_000);
});
