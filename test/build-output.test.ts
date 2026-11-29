import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

for (const surface of ['panel', 'status']) {
  test(`${surface} runs without a separate Access-protected script request`, () => {
    const html = readFileSync(join(import.meta.dirname, '..', surface, 'index.html'), 'utf8');
    const script = readFileSync(join(import.meta.dirname, '..', surface, 'main.js'), 'utf8');
    assert.ok(html.includes(`<script>\n${script}\n</script>`));
    assert.doesNotMatch(html, /<script[^>]+\bsrc=/i);
  });
}
