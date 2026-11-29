// Checks the package the way OpenChamber will read it: the SDK's own manifest
// parser, the built files, and that nothing still imports TypeScript or the SDK.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseManifestJson } from '@openchamber/sdk/schemas';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

const parsed = parseManifestJson(readFileSync(join(root, 'package.json'), 'utf8'));
if (!parsed.ok) problems.push(`manifest: ${JSON.stringify(parsed.error ?? parsed, null, 0).slice(0, 2000)}`);

for (const file of ['icon.svg', 'panel/index.html', 'panel/main.js', 'status/index.html', 'status/main.js', 'service/main.js', 'plugin/index.js', 'plugin/package.json']) {
  if (!existsSync(join(root, file))) problems.push(`${file} is missing; run npm run build`);
}
const service = existsSync(join(root, 'service/main.js')) ? readFileSync(join(root, 'service/main.js'), 'utf8') : '';
if (/from\s+["']@openchamber\/sdk/.test(service)) problems.push('service/main.js still imports @openchamber/sdk');
if (!service.includes('OPENCHAMBER_SERVICE_PORT')) problems.push('service/main.js never reads OPENCHAMBER_SERVICE_PORT');
const panel = existsSync(join(root, 'panel/main.js')) ? readFileSync(join(root, 'panel/main.js'), 'utf8') : '';
if (/^\s*(import|export)\s/m.test(panel)) problems.push('panel/main.js is not an IIFE');
const status = existsSync(join(root, 'status/main.js')) ? readFileSync(join(root, 'status/main.js'), 'utf8') : '';
if (/^\s*(import|export)\s/m.test(status)) problems.push('status/main.js is not an IIFE');
if (parsed.ok && parsed.manifest.contributes.statusSection?.entry !== 'status/index.html') problems.push('statusSection entry was not loaded from the manifest');

if (problems.length) {
  console.error(problems.map((p) => `✖ ${p}`).join('\n'));
  process.exit(1);
}
console.log('✔ manifest parses with @openchamber/sdk', JSON.stringify(parsed.ok ? Object.keys(parsed.value ?? parsed.manifest ?? {}) : []));
