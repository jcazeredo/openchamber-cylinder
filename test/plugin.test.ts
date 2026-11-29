import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { normalizePolicy } from '../src/core/policy.ts';
import { createStore } from '../src/core/store.ts';
import plugin, { createPlugin, isClaudeLimit, STOP_MESSAGE, type PluginContext, type RetryEvent } from '../src/plugin/index.ts';
import { tempDir } from './helpers.ts';

const ctx: PluginContext = { session: { hook: async () => undefined } };

/** A fake cswap executable, so the plugin's real runner and parser are exercised. */
const fakeCswapBin = (dir: string, active: number, accounts: { n: number; p5: number; p7: number }[]) => {
  const world = join(dir, 'world.json');
  writeFileSync(world, JSON.stringify({ active, accounts }));
  const bin = join(dir, 'cswap');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
const w = JSON.parse(fs.readFileSync(${JSON.stringify(world)}, 'utf8'));
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'list') {
  process.stdout.write(JSON.stringify({ schemaVersion: 1, activeAccountNumber: w.active, accounts: w.accounts.map((a) => ({ number: a.n, email: 'a' + a.n + '@x.com', active: a.n === w.active, usageStatus: 'ok', usage: { fiveHour: { pct: a.p5 }, sevenDay: { pct: a.p7 } } })) }));
} else if (cmd === 'switch') {
  w.active = Number(arg); fs.writeFileSync(${JSON.stringify(world)}, JSON.stringify(w)); process.stdout.write('ok');
} else { process.exit(2); }
`);
  chmodSync(bin, 0o755);
  return { bin, read: () => JSON.parse(readFileSync(world, 'utf8')) as { active: number } };
};

test('isClaudeLimit matches the Claude Agent limit error only', () => {
  const ev = (providerID: string, message: string): RetryEvent => ({ sessionID: 's', model: { providerID, id: 'opus' }, error: { type: 'provider.unknown', message } });
  assert.equal(isClaudeLimit(ev('claude-agent', 'Claude Code subscription limit reached (seven day). Resets at 2026-11-24T20:59:59.000Z.')), true);
  assert.equal(isClaudeLimit(ev('claude-agent', 'Anthropic is overloaded (529).')), false);
  assert.equal(isClaudeLimit(ev('openai', 'rate limit')), false);
});

test('a limit hit switches the cswap account and retries the step', async () => {
  const dir = tempDir();
  const cs = fakeCswapBin(dir, 5, [{ n: 4, p5: 0, p7: 3 }, { n: 5, p5: 40, p7: 70 }]);
  const store = createStore(join(dir, 'state'));
  store.writePolicy(normalizePolicy({ auto: true }));
  store.writeState({ ...store.readState(), activeNumber: 5 });
  const plugin = createPlugin(ctx, { CYLINDER_DIR: join(dir, 'state'), CYLINDER_CSWAP: cs.bin, PATH: process.env.PATH, HOME: dir });

  const event: RetryEvent = { sessionID: 's1', model: { providerID: 'claude-agent', id: 'opus' }, error: { message: 'Claude Code subscription limit reached (five hour).' }, decision: { retry: false } };
  await plugin.onRetry(event);
  assert.equal(cs.read().active, 4);
  assert.equal(event.decision?.retry, true);
});

test('rescues stop after three tries per session', async () => {
  const dir = tempDir();
  const cs = fakeCswapBin(dir, 5, [{ n: 5, p5: 99, p7: 70 }]);
  const store = createStore(join(dir, 'state'));
  store.writePolicy(normalizePolicy({ auto: true }));
  const plugin = createPlugin(ctx, { CYLINDER_DIR: join(dir, 'state'), CYLINDER_CSWAP: cs.bin, PATH: process.env.PATH, HOME: dir });
  const ev = () => ({ sessionID: 's', model: { providerID: 'claude-agent', id: 'opus' }, error: { message: 'subscription limit reached' } });
  for (let i = 0; i < 5; i++) await plugin.onRetry(ev());
  assert.equal(store.readState().events.filter((e) => e.kind === 'switch').length, 0);
  assert.equal(cs.read().active, 5);
});

test('report writes a heartbeat for the panel', async () => {
  const dir = tempDir();
  const plugin = createPlugin(ctx, { CYLINDER_DIR: dir, PATH: '', HOME: dir });
  await plugin.report();
  const r = createStore(dir).readPluginReport();
  assert.equal(r?.pid, process.pid);
  assert.equal(r?.lastError, null);
});

test('during a stop every Claude request fails and the session is interrupted', async () => {
  const dir = tempDir();
  const interrupted: string[] = [];
  const c: PluginContext = { session: { hook: async () => undefined, interrupt: async ({ sessionID }) => { interrupted.push(sessionID); } } };
  const p = createPlugin(c, { CYLINDER_DIR: dir, PATH: '', HOME: dir });
  p.onModelRequest({ sessionID: 's1' });
  assert.deepEqual(interrupted, []);
  const store = createStore(dir);
  store.writeState({ ...store.readState(), stop: { since: 1, reason: 'every account in rotation reached its reserve' } });
  assert.throws(() => p.onModelRequest({ sessionID: 's1' }), { message: STOP_MESSAGE });
  assert.deepEqual(interrupted, ['s1']);
  const event: RetryEvent = { sessionID: 's1', model: { providerID: 'claude-agent', id: 'opus' }, error: { message: 'overloaded' }, decision: { retry: true } };
  await p.onRetry(event);
  assert.equal(event.decision?.retry, false);
});

test('a limit hit with nowhere to go stops instead of retrying', async () => {
  const dir = tempDir();
  const cs = fakeCswapBin(dir, 5, [{ n: 5, p5: 99, p7: 70 }]);
  const store = createStore(join(dir, 'state'));
  store.writePolicy(normalizePolicy({ auto: true, defaults: { reserve5h: 10 } }));
  const p = createPlugin(ctx, { CYLINDER_DIR: join(dir, 'state'), CYLINDER_CSWAP: cs.bin, PATH: process.env.PATH, HOME: dir });
  const event: RetryEvent = { sessionID: 's', model: { providerID: 'claude-agent', id: 'opus' }, error: { message: 'subscription limit reached' }, decision: { retry: true } };
  await p.onRetry(event);
  assert.ok(store.readState().stop);
  assert.equal(event.decision?.retry, false);
});

test('setup hooks model.request for Claude only', async () => {
  const dir = tempDir();
  const hooks: { name: string; filter?: { providerID?: string } }[] = [];
  const c: PluginContext = { session: { hook: async (name, _h, filter) => { hooks.push({ name, filter }); } } };
  const prev = process.env.CYLINDER_DIR;
  process.env.CYLINDER_DIR = dir;
  try {
    const dispose = await plugin.setup(c);
    dispose();
  } finally {
    if (prev === undefined) delete process.env.CYLINDER_DIR; else process.env.CYLINDER_DIR = prev;
  }
  assert.deepEqual(hooks.map((h) => h.name), ['retry', 'model.request']);
  assert.equal(hooks[1]!.filter?.providerID, 'claude-agent');
});
