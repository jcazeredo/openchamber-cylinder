// Regenerates docs/screenshots/*.png from the preview (fake cswap, fake data).
//   node scripts/preview/screenshots.mjs
// Needs Chrome/Chromium: set CHROME, or it looks at the usual macOS/Linux paths and Playwright's cache.
// Run it whenever the panel or Work Status looks different, and commit the PNGs with the change.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'docs', 'screenshots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const findChrome = () => {
  if (process.env.CHROME) return process.env.CHROME;
  const fixed = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const pw = join(homedir(), '.cache', 'ms-playwright');
  const cached = existsSync(pw) ? readdirSync(pw).filter((d) => d.startsWith('chromium-')).map((d) => join(pw, d, 'chrome-linux', 'chrome')) : [];
  const found = [...fixed, ...cached].find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome found. Set CHROME=/path/to/chrome');
  return found;
};

// One shot: which scenario, which page, width, what to do in the page, and the element(s) whose box is the picture.
const SHOTS = [
  { file: 'panel.png', scenario: 'normal', path: '/', width: 760, clip: `[...document.querySelectorAll('#root > .card')].slice(0, 2)` },
  { file: 'rules.png', scenario: 'normal', path: '/', width: 760, prep: `document.querySelector('#root details.card').open = true`, clip: `[document.querySelector('#root details.card')]` },
  { file: 'stop.png', scenario: 'stop', path: '/', width: 760, clip: `[...document.querySelectorAll('#root > *')].slice(0, 4)` },
  { file: 'work-status.png', scenario: 'normal', path: '/status/index.html', width: 360, clip: `[document.body]` },
];

const startPreview = async (scenario, port) => {
  const p = spawn('node', [join(root, 'scripts/preview/run.mjs'), '--port', String(port), '--scenario', scenario], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/`); return p; } catch { await sleep(200); } }
  p.kill();
  throw new Error(`preview (${scenario}) did not start`);
};

const CHROME = findChrome();
const dbg = 9333 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${dbg}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cylinder-shots-'))}`, 'about:blank'], { stdio: 'ignore' });
const previews = [];
try {
  let targets;
  for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); if (targets.length) break; } catch { /* starting */ } await sleep(200); }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
  };
  await send('Page.enable');

  let port = 4800;
  const byScenario = new Map();
  for (const shot of SHOTS) {
    if (!byScenario.has(shot.scenario)) { const pt = port++; previews.push(await startPreview(shot.scenario, pt)); byScenario.set(shot.scenario, pt); }
    const base = `http://127.0.0.1:${byScenario.get(shot.scenario)}`;
    await send('Emulation.setDeviceMetricsOverride', { width: shot.width, height: 900, deviceScaleFactor: 2, mobile: false });
    await send('Page.navigate', { url: base + shot.path });
    await sleep(3500); // the scenario sets itself up through the real service
    if (shot.prep) await evaluate(shot.prep);
    await sleep(300);
    const box = await evaluate(`(() => { const els = ${shot.clip}; const rs = els.map((e) => e.getBoundingClientRect());
      const top = Math.max(0, Math.min(...rs.map((r) => r.top)) - 12), bottom = Math.max(...rs.map((r) => r.bottom)) + 12;
      return { x: 0, y: top, width: innerWidth, height: bottom - top }; })()`);
    const img = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } });
    writeFileSync(join(outDir, shot.file), Buffer.from(img.result.data, 'base64'));
    console.log(`${shot.file}  ${Math.round(box.width)}x${Math.round(box.height)} (@2x)`);
  }
  ws.close();
} finally {
  chrome.kill('SIGTERM');
  for (const p of previews) p.kill('SIGTERM');
}
