// Builds the parts OpenChamber loads. The outputs are committed, because
// OpenChamber never compiles an extension.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = (p) => join(root, p);
for (const d of ['panel', 'status', 'service', 'plugin']) mkdirSync(out(d), { recursive: true });

const nodeBanner = { js: "import { createRequire as __ocCreateRequire } from 'node:module'; const require = __ocCreateRequire(import.meta.url);" };

const define = { __OC_VERSION__: JSON.stringify(JSON.parse(readFileSync(out('package.json'), 'utf8')).version) };

await Promise.all([
  build({
    entryPoints: [out('src/panel/main.ts')],
    outfile: out('panel/main.js'),
    define,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    legalComments: 'none',
    logLevel: 'warning',
  }),
  build({
    entryPoints: [out('src/status/main.ts')],
    outfile: out('status/main.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    legalComments: 'none',
    logLevel: 'warning',
  }),
  build({
    entryPoints: [out('src/service/main.ts')],
    outfile: out('service/main.js'),
    define,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node20'],
    banner: nodeBanner,
    legalComments: 'none',
    logLevel: 'warning',
  }),
  build({
    entryPoints: [out('src/plugin/index.ts')],
    outfile: out('plugin/index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node20'],
    banner: nodeBanner,
    legalComments: 'none',
    logLevel: 'warning',
  }),
]);

// Sandboxed guest frames can fetch their HTML through Cloudflare Access but
// subresource requests from the opaque origin may lose the Access cookie.
// Ship each UI as one document so it needs no second authenticated request.
for (const surface of ['panel', 'status']) {
  const html = readFileSync(out(`src/${surface}/index.html`), 'utf8');
  const script = readFileSync(out(`${surface}/main.js`), 'utf8');
  if (!html.includes('<!-- SCRIPT_BUNDLE -->') || /<\/script/i.test(script)) {
    throw new Error(`Cannot inline ${surface} script safely`);
  }
  writeFileSync(out(`${surface}/index.html`), html.replace('<!-- SCRIPT_BUNDLE -->', `<script>\n${script}\n</script>`));
}
const version = JSON.parse(readFileSync(out('package.json'), 'utf8')).version;
writeFileSync(out('plugin/package.json'), `${JSON.stringify({ name: 'cylinder-plugin', version, private: true, type: 'module' }, null, 2)}\n`);
console.log('built panel/, status/, service/, plugin/');
