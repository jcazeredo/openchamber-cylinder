// Drives the preview panel in headless Chrome over the DevTools protocol:
//   node scripts/preview/run.mjs --port 4790 &   then   node scripts/preview/ui-smoke.mjs
// Edits a reserve, saves, turns automatic switching on and uses "Use",
// checking the service's state after each step.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4790/';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9333 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ocsmoke-'))}`, '--window-size=760,1400', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch { /* starting */ }
  await sleep(200);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const state = async () => (await fetch(new URL('/svc/state', URL_))).json();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`); };

// Helpers that run in the page.
const helpers = `
  window.__btn = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
  window.__cardOf = (title) => [...document.querySelectorAll('.rule')].find((c) => c.querySelector('.fields') && c.querySelector('.title')?.textContent.startsWith(title));
  window.__type = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
`;

try {
  await send('Page.enable');
  await send('Page.navigate', { url: URL_ });
  await sleep(2500);
  await evaluate(helpers);

  const quickRows = `[...document.querySelectorAll('.quick')]`;
  check('quick control: one row per enabled cswap entry', (await evaluate(`${quickRows}.length`)) === 3);
  check('entry disabled in cswap (#8) is not listed', await evaluate(`!document.body.textContent.includes('#8 ')`));
  check('rotation summary is shown', await evaluate(`document.body.textContent.includes('In automatic switching:')`));
  check('preview says what would happen', await evaluate(`document.querySelector('.preview')?.textContent.length > 0`), await evaluate(`document.querySelector('.preview')?.textContent`));

  check('priority order is spelled out', await evaluate(`document.body.textContent.includes('Order now: #5 (10) → #4 = #7 (0).')`));

  // 1) Weekly reserve of #5: 0 → 20 in "Rules per account", then save.
  await evaluate(`__type(__cardOf('#5').querySelectorAll('input')[2], '20')`);
  await sleep(200);
  await evaluate(`__btn('Save').click()`);
  await sleep(1500);
  let s = await state();
  check('#5 keeps 20% of its week', s.policy.accounts['5']?.reserve7d === 20);

  // 2) "Auto" switch on a row takes it out of rotation at once (no Save).
  const toggleAuto = (text) => evaluate(`(() => { const row = ${quickRows}.find((r) => r.textContent.includes('${text}')); const sw = [...row.querySelectorAll('label, button, [role=switch], input')].find((n) => n.textContent.trim() === 'Auto' || n.getAttribute?.('aria-label') === 'Auto'); (sw ?? row.querySelector('input[type=checkbox]'))?.click(); })()`);
  await toggleAuto('#7 ');
  await sleep(1500);
  s = await state();
  check('#7 out of rotation, saved immediately', s.policy.accounts['7']?.enabled === false);
  check('summary lists #7 as out', await evaluate(`document.body.textContent.includes('Left out: #7')`));
  await evaluate(helpers);
  await toggleAuto('#7 ');
  await sleep(1500);
  s = await state();
  check('#7 back in rotation', s.policy.accounts['7']?.enabled === true);

  // 3) Turn automatic switching on: #5 is past its reserve (84% of the week), so it moves.
  await evaluate(`[...document.querySelectorAll('label, [role=switch], button')].find((n) => n.textContent.trim() === 'Automatic switching')?.click()`);
  await sleep(2500);
  s = await state();
  check('auto on → leaves #5', s.policy.auto === true && [4, 7].includes(s.state.activeNumber), `active #${s.state.activeNumber}`);

  // 4) "Use" on #5: held, auto does not undo it even past the reserve.
  await evaluate(helpers);
  await evaluate(`${quickRows}.find((r) => r.textContent.includes('#5 ')).querySelector('button').click()`);
  await sleep(2000);
  await fetch(new URL('/svc/tick', URL_), { method: 'POST' });
  s = await state();
  check('"Use" #5 holds it through a tick', s.state.activeNumber === 5 && s.state.hold?.account === 5, `active #${s.state.activeNumber} hold ${JSON.stringify(s.state.hold)}`);
  await sleep(500);
  await send('Page.reload');
  await sleep(2500);
  await evaluate(helpers);
  check('panel shows "held manually"', await evaluate(`document.body.textContent.includes('held manually')`));

  // 5) "Release": automatic switching moves off #5 again.
  await evaluate(`__btn('Release').click()`);
  await sleep(2500);
  s = await state();
  check('"Release" → off #5', s.state.activeNumber !== 5 && s.state.hold === null, `active #${s.state.activeNumber}`);

  // Status entry: one account block with two windows, including their resets,
  // at both the desktop panel width and phone width.
  await send('Page.navigate', { url: new URL('/status/index.html', URL_).href });
  await sleep(1000);
  check('status: one block per enabled account', await evaluate(`document.querySelectorAll('.account').length === 3`));
  check('status: no stop or override line while sessions run', await evaluate(`document.querySelector('.alert') === null`));
  check('status: resets read like the panel ("resets in 1h 48m")', await evaluate(`[...document.querySelectorAll('.reset')].some((e) => /^resets in \\d+h \\d\\dm$/.test(e.textContent))`));
  check('status: name appears once, both windows are visible', await evaluate(`(() => {
    const card = [...document.querySelectorAll('.account')].find((c) => c.textContent.includes('#4 '));
    return card?.querySelectorAll('.name').length === 1
      && [...card.querySelectorAll('.period')].map((e) => e.textContent).join(',') === '5h,week'
      && [...card.querySelectorAll('.reset')].every((e) => e.textContent.length > 0);
  })()`));
  const before = (await state()).state.lastTickAt;
  await sleep(1100);
  await evaluate(`[...document.querySelectorAll('.refresh button')].find((b) => b.textContent === 'Refresh now')?.click()`);
  await sleep(1500);
  const after = (await state()).state.lastTickAt;
  check('status: "Refresh now" reads usage at once', after > before, `lastTickAt +${Math.round((after - before) / 1000)}s`);
  check('status: button is ready again after the refresh', await evaluate(`document.querySelector('.refresh button')?.disabled === false`));
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 700, deviceScaleFactor: 1, mobile: true });
  await sleep(250);
  check('status: phone has no horizontal overflow', await evaluate(`document.documentElement.scrollWidth <= innerWidth`));
  check('status: frame requests measured height', await evaluate(`Number(document.documentElement.dataset.requestedHeight) >= 100 && Number(document.documentElement.dataset.requestedHeight) <= 480`));
  mkdirSync('/tmp/cylinder-shots', { recursive: true });
  const phoneShot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/tmp/cylinder-shots/status-phone.png', Buffer.from(phoneShot.result.data, 'base64'));
  await send('Emulation.setDeviceMetricsOverride', { width: 590, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  check('status: desktop has no horizontal overflow', await evaluate(`document.documentElement.scrollWidth <= innerWidth`));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/tmp/cylinder-shots/after-smoke.png', Buffer.from(shot.result.data, 'base64'));
} finally {
  ws.close();
  chrome.kill('SIGTERM');
}
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
