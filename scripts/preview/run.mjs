// Local preview of the panel, with no OpenChamber involved:
//   node scripts/preview/run.mjs [--port 4790] [--scenario <name>]
// Scenarios (fake data only): normal, stop, manual-resume, override, at-reserve, left-out,
// no-cswap, plugin-stale, plugin-missing, usage-unknown, empty, save-error.
// Builds the panel and status entry against a mock host, starts the real built service with a
// fake cswap (three accounts, no real tokens), and serves both on 127.0.0.1.

import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const argPort = process.argv.indexOf('--port');
const PORT = argPort > 0 ? Number(process.argv[argPort + 1]) : 4790;
const argScenario = process.argv.indexOf('--scenario');
const SCENARIO = argScenario > 0 ? process.argv[argScenario + 1] : 'normal';
const SCENARIOS = ['normal', 'stop', 'manual-resume', 'override', 'at-reserve', 'left-out', 'no-cswap', 'plugin-stale', 'plugin-missing', 'usage-unknown', 'empty', 'save-error'];
if (!SCENARIOS.includes(SCENARIO)) throw new Error(`Unknown scenario "${SCENARIO}". One of: ${SCENARIOS.join(', ')}`);
const stopping = ['stop', 'manual-resume', 'override'].includes(SCENARIO);

const work = mkdtempSync(join(tmpdir(), 'cylinder-preview-'));
const out = join(work, 'www');
mkdirSync(out, { recursive: true });

await build({
  entryPoints: { main: join(root, 'src/panel/main.ts'), 'status/main': join(root, 'src/status/main.ts') },
  outdir: out,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  logLevel: 'warning',
  plugins: [{
    name: 'mock-host',
    setup(b) {
      b.onResolve({ filter: /^@openchamber\/sdk$/ }, () => ({ path: join(here, 'mock-host.ts') }));
    },
  }],
});
const inlinePreview = (template, bundle) => {
  const script = readFileSync(join(out, bundle), 'utf8');
  if (/<\/script/i.test(script)) throw new Error(`Cannot inline ${bundle}`);
  return readFileSync(join(root, template), 'utf8').replace('<!-- SCRIPT_BUNDLE -->', `<script>\n${script}\n</script>`);
};
writeFileSync(join(out, 'index.html'), inlinePreview('src/panel/index.html', 'main.js'));
mkdirSync(join(out, 'status'), { recursive: true });
writeFileSync(join(out, 'status/index.html'), inlinePreview('src/status/index.html', 'status/main.js'));

// A fake cswap: accounts 4, 5 (active, 84% weekly), 7, and 8 disabled in cswap (never listed).
const world = join(work, 'world.json');
const hour = 3_600_000;
const fakeAccounts = [
  { n: 4, alias: 'work-email', plan: 'Pro', p5: 61, p7: 16, r5: Date.now() + 1.8 * hour, r7: Date.now() + 76 * hour },
  { n: 5, alias: 'personal-email', plan: 'Team', p5: 0, p7: 84, r5: null, r7: Date.now() + 81 * hour },
  { n: 7, alias: 'spare-oauth', plan: null, p5: 12, p7: 40, r5: Date.now() + 3 * hour, r7: Date.now() + 120 * hour },
  { n: 8, alias: 'old-login', plan: 'Pro', p5: 0, p7: 0, r5: null, r7: null, disabled: true },
];
const fake = (n) => fakeAccounts.find((a) => a.n === n);
// Every account past its reserve (see the policy below): the first tick stops Claude sessions.
if (stopping) { fake(4).p5 = 86; fake(5).p7 = 93; fake(7).p5 = 94; }
if (SCENARIO === 'at-reserve') fake(4).p5 = 85;
writeFileSync(world, JSON.stringify({ active: 5, accounts: SCENARIO === 'empty' ? [] : fakeAccounts }));
const bin = join(work, 'cswap');
writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'); const f = ${JSON.stringify(world)};
const w = JSON.parse(fs.readFileSync(f, 'utf8')); const [cmd, arg] = process.argv.slice(2);
const iso = (t) => t ? new Date(t).toISOString() : undefined;
if (cmd === 'list') process.stdout.write(JSON.stringify({ schemaVersion: 1, activeAccountNumber: w.active, accounts: w.accounts.map((a) => ({ number: a.n, email: a.alias + '@example.com', alias: a.alias, active: a.n === w.active, usageStatus: a.status ?? 'ok', usage: a.status ? undefined : { fiveHour: { pct: a.p5, resetsAt: iso(a.r5) }, sevenDay: { pct: a.p7, resetsAt: iso(a.r7) } }, plan: a.plan ? { label: a.plan } : undefined, usageAgeSeconds: 3, ...(a.disabled ? { disabled: true } : {}) })) }));
else if (cmd === 'switch') { w.active = Number(arg); fs.writeFileSync(f, JSON.stringify(w)); }
else if (cmd === 'run') { const a = w.accounts.find((x) => x.n === Number(arg)); if (a) { a.p5 = 1; a.r5 = Date.now() + 5 * 3600000; } fs.writeFileSync(f, JSON.stringify(w)); process.stdout.write('ok'); }
else process.exit(2);
`);
chmodSync(bin, 0o755);

const stateDir = join(work, 'state');
mkdirSync(stateDir, { recursive: true });
// Per-account reserves and priorities, as a real setup might have them.
writeFileSync(join(stateDir, 'policy.json'), JSON.stringify({
  version: 2,
  ...(stopping ? { auto: true, stop: { enabled: true, resume: SCENARIO === 'manual-resume' ? 'manual' : 'auto' } } : {}),
  accounts: {
    4: { reserve5h: 20, reserve7d: 20 },
    5: { priority: 10, ...(stopping ? { reserve7d: 10 } : {}) },
    ...(stopping ? { 7: { reserve5h: 10 } } : {}),
    ...(SCENARIO === 'left-out' ? { 7: { enabled: false } } : {}),
  },
  warmup: { enabled: true, times: ['06:00'] },
}));
// What the plugin would publish once it runs inside OpenCode.
if (SCENARIO !== 'plugin-missing') {
  const at = SCENARIO === 'plugin-stale' ? Date.now() - 12 * 60_000 : Date.now() + 3_600_000;
  writeFileSync(join(stateDir, 'plugin.json'), JSON.stringify({ version: 1, at, pid: 1, lastError: null }));
}

const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const svcPort = await freePort();
const TOKEN = 'preview';
const svc = spawn(process.execPath, [join(root, 'service/main.js')], {
  env: { PATH: process.env.PATH, HOME: work, OPENCHAMBER_SERVICE_PORT: String(svcPort), OPENCHAMBER_SERVICE_TOKEN: TOKEN, CYLINDER_DIR: stateDir, CYLINDER_CSWAP: bin },
  stdio: 'inherit',
});

const svcCall = (method, path) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: svcPort, method, path, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  r.on('error', reject);
  r.end();
});
// Brings the fake world into the scenario through the real service (ticks, Continue anyway…).
const setUp = async () => {
  for (let i = 0; i < 50; i++) { try { if (await svcCall('GET', '/health') === 200) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  if (stopping) await svcCall('POST', '/tick');
  if (SCENARIO === 'override') await svcCall('POST', '/continue');
  if (SCENARIO === 'usage-unknown') {
    await svcCall('POST', '/refresh');
    const w = JSON.parse(readFileSync(world, 'utf8'));
    w.accounts.find((a) => a.n === 5).status = 'unavailable';
    writeFileSync(world, JSON.stringify(w));
    await svcCall('POST', '/refresh');
  }
  // The service can no longer write its files: the next Save fails.
  if (SCENARIO === 'save-error') { await svcCall('POST', '/refresh'); chmodSync(stateDir, 0o555); }
};
const patched = (path, body) => {
  // "no-cswap" is simulated here: started without its fake cswap, the service would look for a real one on PATH.
  if (SCENARIO !== 'no-cswap' || !/^\/svc\/(state|refresh|policy)/.test(path)) return body;
  try { const s = JSON.parse(body); if (s && 'cswap' in s) { s.cswap = null; s.accounts = []; s.preview = { text: 'No cswap reading yet.', switchTo: null, reason: 'no-accounts' }; } return JSON.stringify(s); } catch { return body; }
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/svc/')) {
    const upstream = http.request({ host: '127.0.0.1', port: svcPort, method: req.method, path: url.pathname.slice(4) + url.search, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } }, (r) => {
      if (SCENARIO !== 'no-cswap') { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => { const body = patched(url.pathname, Buffer.concat(chunks).toString()); res.writeHead(r.statusCode, { 'content-type': 'application/json' }); res.end(body); });
    });
    upstream.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
    req.pipe(upstream);
    return;
  }
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  try {
    const body = readFileSync(join(out, file));
    res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(PORT, '127.0.0.1', () => { console.log(`preview: http://127.0.0.1:${PORT}/  scenario ${SCENARIO}  (fake data in ${work})`); void setUp().catch((e) => console.error('scenario setup failed:', e)); });

const stop = () => { svc.kill('SIGTERM'); if (SCENARIO === 'save-error') chmodSync(stateDir, 0o755); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
