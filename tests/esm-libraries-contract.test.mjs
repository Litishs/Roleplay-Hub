// Arch slimming D1 (2026-12-20): marked, DOMPurify and Sortable are module
// imports, not page globals.
//
// Before D1, index.html loaded three UMD files with <script defer> and the
// source read them as globals, each use guarded by `typeof X === 'undefined'`.
// That made the script order part of the contract, needed hand-written
// declarations for the type checker and the linter, and broke every fresh
// worktree until prepare:vendor had run. These tests keep the libraries as
// imports. The standalone pages (character/, novel/) are not Vite-built and
// still read the UMD copies, so those stay in assets/vendor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

// A read of one of the three as a page global. Mentions in comments and local
// variables that happen to share a name (useMessageSender has a
// `const marked = …`) do not match.
const GLOBAL_READ = /\btypeof\s+(?:marked|DOMPurify|Sortable)\b|\b(?:window|globalThis)\.(?:marked|DOMPurify|Sortable)\b/;

const collectSourceFiles = async () => {
    const root = fileURLToPath(new URL('../src', import.meta.url));
    const entries = await readdir(root, { recursive: true });
    return entries
        .filter((entry) => /\.(?:mjs|js|vue|ts)$/.test(entry))
        .map((entry) => path.join(root, entry));
};

test('the three libraries are imported where they are used', async () => {
    const app = await read('../src/modules/app.mjs');
    // (arch slimming C1: app.mjs only configures marked; its DOMPurify use
    // moved to useAppUpdate with renderReleaseNotesHtml)
    assert.ok(app.includes("import { marked } from 'marked';"), 'app.mjs must keep: marked');
    const appUpdate = await read('../src/composables/useAppUpdate.mjs');
    assert.match(appUpdate, /^import \{ marked \} from 'marked';$/m);
    assert.match(appUpdate, /^import DOMPurify from 'dompurify';$/m);
    const renderer = await read('../src/composables/useTemplateRenderer.mjs');
    assert.match(renderer, /^import \{ marked \} from 'marked';$/m);
    assert.match(renderer, /^import DOMPurify from 'dompurify';$/m);
    // Sortable is gone since 2027-01-01: the last consumer
    // (flat-list-sortable.mjs) was replaced by the pointer engine when the
    // regex list joined the entry-list sort mode. No source file may import
    // sortablejs again; the pointer engine has no third-party dependency.
    const pointer = await read('../src/modules/pointer-list-sortable.mjs');
    assert.doesNotMatch(pointer, /from ['"]sortablejs['"]/, 'pointer engine stays dependency-free');
    const panel = await read('../src/components/views/PresetsPanel.vue');
    assert.doesNotMatch(panel, /^import Sortable from /m, 'PresetsPanel no longer imports Sortable directly');
});

test('no source file reads them as a page global', async () => {
    // The pattern is part of the contract, so it is checked against the exact
    // lines D1 removed before it is trusted on the tree.
    assert.match("if (typeof Sortable === 'undefined') return;", GLOBAL_READ);
    assert.match("const parsed = (typeof marked !== 'undefined' && marked.parse)", GLOBAL_READ);
    assert.match('return window.DOMPurify.sanitize(parsed);', GLOBAL_READ);
    assert.doesNotMatch('// Sortable has moved DOM; re-render from state', GLOBAL_READ);
    assert.doesNotMatch('const marked = chatGuard.markMeaningful(content, reasoning);', GLOBAL_READ);

    const files = await collectSourceFiles();
    assert.ok(files.length > 100, `the scan must cover the source tree, found ${files.length} files`);
    const hits = [];
    for (const file of files) {
        const lines = (await readFile(file, 'utf8')).split('\n');
        lines.forEach((line, index) => {
            if (GLOBAL_READ.test(line)) hits.push(`${path.relative(path.dirname(file), file).split(path.sep).pop()}:${index + 1}: ${line.trim()}`);
        });
    }
    assert.deepEqual(hits, [], 'these lines read marked / DOMPurify / Sortable as page globals');
});

test('neither the type checker nor the linter declares them as globals any more', async () => {
    const declarations = await read('../src/types/globals.d.ts');
    assert.doesNotMatch(declarations, /^\s*const (?:marked|DOMPurify|Sortable)\s*:/m, 'globals.d.ts: the three libraries are imports now, not ambient globals');
    const eslint = await read('../eslint.config.mjs');
    const block = (eslint.match(/const PAGE_UMD_GLOBALS = \{([^}]*)\}/) || [])[1] || '';
    const names = [...block.matchAll(/^\s*(\w+)\s*:/gm)].map((match) => match[1]);
    assert.deepEqual(names, ['Vue'], 'the linter declares only Vue as a page global (the generated assets/js shim reads it)');
});

test('the vendor folder keeps the UMD copies the standalone pages load; Sortable is no longer vendored', async () => {
    const source = await read('../scripts/prepare-vendor.mjs');
    const shipped = [...source.matchAll(/^\s*\['node_modules\/[^']+', '([^']+)'\]/gm)].map((match) => match[1]);
    assert.ok(shipped.length >= 5, `the vendor list was not read: ${shipped.length} entries`);
    // The standalone pages have no bundler, so they keep reading UMD copies:
    // marked in character/ and novel/, DOMPurify in character/ only.
    assert.ok(shipped.includes('marked.umd.js'), 'prepare-vendor must keep marked.umd.js');
    assert.ok(shipped.includes('purify.min.js'), 'prepare-vendor must keep purify.min.js');
    assert.ok(!shipped.includes('Sortable.min.js'), 'Sortable is imported from the package: nothing loads the UMD copy any more');

    const character = await read('../character/index.html');
    assert.ok(character.includes('assets/vendor/marked.umd.js'), 'character/index.html loads the vendored marked');
    assert.ok(character.includes('assets/vendor/purify.min.js'), 'character/index.html loads the vendored DOMPurify');
    const novel = await read('../novel/index.html');
    assert.ok(novel.includes('assets/vendor/marked.umd.js'), 'novel/index.html loads the vendored marked');
});
