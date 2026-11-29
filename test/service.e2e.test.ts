// Starts the built service/main.js the way OpenChamber does (port + bearer in
// the env) against a fake cswap executable, and drives it over HTTP.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { tempDir } from './helpers.ts';

const root = join(import.meta.dirname, '..');
const entry = join(root, 'service', 'main.js');
const TOKEN = 'test-token';

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); });
});

let port = 0;
let child: ReturnType<typeof spawn> | null = null;
let worldFile = '';
const dir = tempDir();

const world = () => JSON.parse(readFileSync(worldFile, 'utf8')) as { active: number; accounts: { n: number; p5: number; p7: number }[]; runs?: string[][] };

const req = async (method: string, path: string, body?: unknown, token = TOKEN) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() as Record<string, any> };
};

before(async () => {
  assert.ok(existsSync(entry), 'run npm run build first');
  worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ active: 5, accounts: [{ n: 4, p5: 0, p7: 3 }, { n: 5, p5: 49, p7: 84 }, { n: 7, p5: 0, p7: 3 }] }));
  const bin = join(dir, 'cswap');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'); const f = ${JSON.stringify(worldFile)};
const w = JSON.parse(fs.readFileSync(f, 'utf8')); const [cmd, arg] = process.argv.slice(2);
if (cmd === 'list') process.stdout.write(JSON.stringify({ schemaVersion: 1, activeAccountNumber: w.active, accounts: w.accounts.map((a) => ({ number: a.n, email: 'person' + a.n + '@example.com', alias: a.n === 5 ? 'main' : undefined, active: a.n === w.active, usageStatus: 'ok', usage: { fiveHour: a.p5 === 0 ? { pct: 0 } : { pct: a.p5, resetsAt: '2030-01-01T00:00:00Z' }, sevenDay: { pct: a.p7, resetsAt: '2030-01-05T0' + a.n + ':00:00Z' } } })) }));
else if (cmd === 'switch') { w.active = Number(arg); fs.writeFileSync(f, JSON.stringify(w)); }
else if (cmd === 'run') { w.runs = (w.runs || []).concat([process.argv.slice(3)]); const a = w.accounts.find((x) => x.n === Number(arg)); if (a) a.p5 = 1; fs.writeFileSync(f, JSON.stringify(w)); process.stdout.write('ok'); }
else process.exit(2);
`);
  chmodSync(bin, 0o755);
  port = await freePort();
  child = spawn(process.execPath, [entry], {
    env: { PATH: process.env.PATH, HOME: dir, OPENCHAMBER_SERVICE_PORT: String(port), OPENCHAMBER_SERVICE_TOKEN: TOKEN, CYLINDER_DIR: join(dir, 'state'), CYLINDER_CSWAP: bin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Bearer ${TOKEN}` } })).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('service did not start');
});

after(() => { child?.kill('SIGTERM'); });

test('refuses requests without the bearer', async () => {
  const r = await req('GET', '/state', undefined, 'wrong');
  assert.equal(r.status, 401);
});

test('reads cswap and never exposes emails', async () => {
  const r = await req('GET', '/state?refresh=1');
  assert.equal(r.status, 200);
  assert.equal(r.json.accounts.length, 3);
  assert.equal(r.json.state.activeNumber, 5);
  assert.equal(r.json.policy.auto, false, 'automatic switching starts off');
  const text = JSON.stringify(r.json);
  assert.ok(!text.includes('person4@example.com'), 'no full email in the snapshot');
  assert.ok(text.includes('pe…@example.com'));
  assert.equal(world().active, 5, 'auto off: nothing switched');
});

test('answers the Usage card', async () => {
  const r = await req('POST', '/quota', { v: 1, requestId: 'r1', method: 'usage.read', provider: 'ext-cylinder', input: { credentials: {} } });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.match(r.json.data.planLabel, /^Active: #5/);
  assert.equal(r.json.data.usage.windows['#5 main ● · week'].usedPercent, 84);
  assert.equal(Object.keys(r.json.data.usage.windows).length, 6);
});

test('turning auto on with a 20% weekly reserve moves off the 84% account', async () => {
  const state = await req('GET', '/state');
  const policy = { ...state.json.policy, auto: true, accounts: { 5: { reserve7d: 20 }, 4: { reserve5h: 10, reserve7d: 20, priority: 0, enabled: true }, 7: { reserve5h: 10, reserve7d: 20, priority: 5, enabled: true } } };
  const r = await req('PUT', '/policy', { policy });
  assert.equal(r.status, 200);
  assert.equal(world().active, 7, 'priority 5 wins');
  assert.equal(r.json.state.activeNumber, 7);
  assert.match(r.json.state.events.at(-1).message, /#5 → #7/);
});

test('a manual account switches cswap at once', async () => {
  const r = await req('POST', '/use-account', { number: 4 });
  assert.equal(r.status, 200);
  assert.equal(world().active, 4);
  assert.equal(r.json.state.hold?.account, 4);
});

test('"Start now" starts idle windows through cswap run without switching', async () => {
  const before = world().active;
  const r = await req('POST', '/warmup');
  assert.equal(r.status, 200);
  const w = world();
  assert.equal(w.active, before);
  assert.ok((w.runs ?? []).length >= 1, 'cswap run was called');
  assert.ok((w.runs ?? []).every((args) => args.includes('--no-session-persistence')));
  assert.ok(r.json.state.events.some((e: { kind: string }) => e.kind === 'warmup'));
});

test('Work Status section: only GET shows the read-only quota summary', async () => {
  let r = await req('GET', '/status');
  assert.equal(r.status, 200);
  assert.equal(r.json.rows[0].id, 'acc-4-5h');
  assert.equal(r.json.rows[0].label, '#4 pe…@example.com');
  assert.match(r.json.rows[0].value, /^5h 0% \(idle\)$/);
  assert.equal(r.json.rows[1].label, 'week');
  assert.match(r.json.rows[1].value, /^3% \(resets in /);
  assert.ok(r.json.rows.every((row: { actions?: unknown }) => !row.actions));
  r = await req('POST', '/status', { id: 'auto', value: 'off' });
  assert.equal(r.status, 404);
  assert.equal((await req('GET', '/state')).json.policy.auto, true);
});

test('Continue anyway and Resume answer with a snapshot', async () => {
  for (const path of ['/continue', '/resume']) {
    const r = await req('POST', path, {});
    assert.equal(r.status, 200, path);
    assert.equal(r.json.state.stop, null, path);
  }
});
