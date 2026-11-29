// The extension's local service. OpenChamber starts it (keepRunning) and
// proxies the panel's requests to it on 127.0.0.1 with a bearer token.

import http from 'node:http';

import { createServiceHost, QUOTA_PROVIDER_PATH, readQuotaProviderRequest, type QuotaProviderResult } from '@openchamber/sdk';

import { createController } from '../core/controller.ts';
import { makeRunner, resolveCswap } from '../core/cswap.ts';
import { normalizePolicy } from '../core/policy.ts';
import { quotaUsage } from '../core/quota.ts';
import { snapshot } from '../core/snapshot.ts';
import { statusView } from '../core/status-view.ts';
import { createStore, stateDir } from '../core/store.ts';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
if (!port || !token) {
  console.error('OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required');
  process.exit(1);
}

const store = createStore(stateDir());
const cswapBin = resolveCswap();
const run = cswapBin
  ? makeRunner(cswapBin)
  : async () => ({ code: 127, stdout: '', stderr: 'cswap not found (PATH, ~/.local/bin, /opt/homebrew/bin). Set CYLINDER_CSWAP.' });
const controller = createController({ store, run });

let host: ReturnType<typeof createServiceHost> | null = null;
try { host = createServiceHost({ env: process.env }); } catch { host = null; }
const publish = () => {
  if (!host) return;
  host.emit('state', JSON.parse(JSON.stringify(snapshot(store, cswapBin)))).catch(() => undefined);
};

// ---- loop -------------------------------------------------------------------

let timer: NodeJS.Timeout | null = null;
let ticking: Promise<unknown> | null = null;
const tickNow = () => {
  if (!ticking) {
    ticking = controller.tick().catch((error) => controller.record('error', String(error?.message ?? error))).finally(() => {
      ticking = null;
      publish();
    });
  }
  return ticking;
};
const schedule = () => {
  if (timer) clearTimeout(timer);
  const policy = store.readPolicy();
  // With automatic switching and warmups off the loop only keeps the numbers fresh, so it reads less often.
  const seconds = policy.auto || policy.warmup.enabled ? policy.intervalSeconds : Math.max(policy.intervalSeconds, 300);
  timer = setTimeout(() => { void tickNow().finally(schedule); }, seconds * 1000);
};

// ---- http -------------------------------------------------------------------

type Json = Record<string, unknown>;
const send = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const readBody = (req: http.IncomingMessage) => new Promise<string>((resolve, reject) => {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 256_000) { reject(new Error('body too large')); req.destroy(); }
  });
  req.on('end', () => resolve(body));
  req.on('error', reject);
});
const parse = (body: string): Json => {
  try { const v = JSON.parse(body || '{}'); return typeof v === 'object' && v !== null ? v : {}; } catch { return {}; }
};

const server = http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'unauthorized' });
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  try {
    if (url.pathname === '/health') return send(res, 200, { ok: true });

    if (url.pathname === QUOTA_PROVIDER_PATH && req.method === 'POST') {
      const request = readQuotaProviderRequest(await readBody(req));
      if (!request) return send(res, 400, { ok: false, error: { message: 'not a quota call' } });
      const result: QuotaProviderResult = { ok: true, data: quotaUsage(snapshot(store, cswapBin)) };
      return send(res, 200, result);
    }

    // Work Status is read-only; switching and settings live in the full panel.
    if (url.pathname === '/status' && req.method === 'GET') return send(res, 200, statusView(snapshot(store, cswapBin)));

    if (url.pathname === '/state' && req.method === 'GET') {
      if (url.searchParams.get('refresh') === '1') await tickNow();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/policy' && req.method === 'PUT') {
      const body = parse(await readBody(req));
      const policy = normalizePolicy(body.policy);
      store.writePolicy(policy);
      await controller.record('info', policy.auto ? 'Rules saved (automatic on)' : 'Rules saved (automatic off)');
      schedule();
      if (policy.auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    // "Refresh": read cswap right now (same as a scheduled check).
    if (url.pathname === '/refresh' && req.method === 'POST') {
      await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/tick' && req.method === 'POST') {
      await tickNow();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/use-account' && req.method === 'POST') {
      const body = parse(await readBody(req));
      const number = Number(body.number);
      await controller.useAccount(number);
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/warmup' && req.method === 'POST') {
      await controller.warmupNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/continue' && req.method === 'POST') {
      await controller.continueAnyway();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/stop-again' && req.method === 'POST') {
      await controller.stopAgain();
      // A tick clears it at once if an account has room already.
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/resume' && req.method === 'POST') {
      await controller.resume();
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    if (url.pathname === '/release-hold' && req.method === 'POST') {
      await controller.releaseHold();
      if (store.readPolicy().auto) await tickNow();
      publish();
      return send(res, 200, snapshot(store, cswapBin));
    }

    return send(res, 404, { error: 'not-found' });
  } catch (error) {
    return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(port, '127.0.0.1', () => {
  void tickNow().finally(schedule);
});

const stop = () => { if (timer) clearTimeout(timer); server.close(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
