import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { parseManifestJson } from '@openchamber/sdk/schemas';

const root = join(import.meta.dirname, '..');

test('Work Status loads its own frame instead of rigid host rows', () => {
  const manifest = parseManifestJson(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.ok, true);
  if (!manifest.ok) return;
  assert.deepEqual(manifest.manifest.contributes.statusSection, {
    entry: 'status/index.html',
    title: 'Cylinder',
    height: 160,
    defaultExpanded: true,
  });
  const html = readFileSync(join(root, 'status/index.html'), 'utf8');
  const js = readFileSync(join(root, 'status/main.js'), 'utf8');
  assert.ok(html.includes(`<script>\n${js}\n</script>`));
  assert.match(js, /At reserve/);
  assert.match(js, /setHeight/);
});
