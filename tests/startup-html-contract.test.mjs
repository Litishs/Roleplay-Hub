import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Phase 4.3 startup performance: the main page must not pay for the UMD Vue
// runtime (the Vite bundle ships its own esm-bundler Vue). Since arch slimming
// D1 (2026-12-20) marked, DOMPurify and Sortable are module imports too, so
// the main page loads no vendor script at all; the UMD copies stay in
// assets/vendor for the standalone pages. The workshop page
// (character/index.html) is not Vite-built and still needs UMD Vue.

test('main index.html does not load the UMD Vue global', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!/<script[^>]+vue\.global\.prod\.js/.test(html), 'main index.html must not load assets/vendor/vue.global.prod.js');
});

test('main index.html loads no vendor script: marked, DOMPurify and Sortable are module imports', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const file of ['marked.umd.js', 'purify.min.js', 'Sortable.min.js']) {
    assert.ok(!html.includes(file), `index.html must not load ${file}: the bundle imports it from the package`);
  }
  assert.ok(!/<script[^>]+assets\/vendor\//.test(html), 'a library the main page needs is imported by the bundle, not loaded from assets/vendor');
});

test('main index.html still boots the Vite app module', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('<script type="module" src="/src/main.js">') >= 0, 'index.html must keep the /src/main.js module script');
});

test('character workshop page keeps loading UMD Vue (not Vite-built)', async () => {
  const html = await readFile(new URL('../character/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('assets/vendor/vue.global.prod.js'), 'character/index.html must keep loading UMD Vue');
  assert.ok(html.includes('assets/vendor/marked.umd.js'), 'the workshop thinking panel needs the vendored markdown renderer');
  assert.ok(html.includes('assets/vendor/purify.min.js'), 'the workshop thinking panel needs the vendored sanitizer');
});
