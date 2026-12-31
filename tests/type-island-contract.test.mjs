// Type island guard (arch slimming B0): jsconfig.json `include` is the list
// of source files the type checker looks at. The list only grows — a module
// leaves the island by mistake far more easily than it joins on purpose, so
// the pinned table below has to match `include` exactly.
//
// The island deliberately excludes app.mjs, the dependency-bag composables
// and every .vue file; a third test keeps those names out of `include`.
import { access, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Pinned island membership. Add a file here in the same commit that adds it
// to jsconfig.json; nothing may be removed without a maintainer decision.
const PINNED_ISLAND = [
    'src/modules/active-tools-definitions.mjs',
    'src/modules/active-tools-format.mjs',
    'src/modules/active-tools-ui.mjs',
    'src/modules/active-tools-scan.mjs',
    'src/modules/memory-utils.mjs',
    'src/modules/content-hash.mjs',
    'src/modules/memory-ledger.mjs',
    'src/modules/utils.mjs',
    'src/modules/runtime-policy.mjs',
    'src/modules/world-info-normalize.mjs',
    'src/modules/regex-normalize.mjs',
    'src/modules/chat-serialize.mjs',
    'src/modules/motion-preference.mjs',
    'src/modules/when-element-appears.mjs',
    'src/modules/flat-list-sortable.mjs',
    'src/modules/pointer-list-sortable.mjs',
    'src/modules/cache-adaptive-tier.mjs',
    'src/modules/memory-detail-levels.mjs',
    'src/modules/model-context-window.mjs',
    'src/modules/context-capacity.mjs',
    'src/modules/context-governor.mjs',
    'src/modules/api-error.mjs',
    'src/modules/diagnostics-format.mjs',
    'src/modules/token-usage-format.mjs',
    'src/modules/avatar-media.mjs',
    'src/modules/host-theme.mjs',
    'src/modules/model-pool.mjs',
    'src/modules/page-overlay.mjs',
    'src/modules/composer-popovers.mjs',
    'src/modules/storage-stats.mjs',
    'src/modules/recycle-bin-model.mjs'
];
const PINNED_DECLARATIONS = ['src/types/globals.d.ts', 'src/types/sortablejs.d.ts'];

const readIslandConfig = async () => {
    const raw = await readFile(join(REPO_ROOT, 'jsconfig.json'), 'utf8');
    // jsconfig.json allows comments; strip them before parsing.
    const json = raw.replace(/^\s*\/\/.*$/gm, '');
    return JSON.parse(json);
};

const exists = (file) => access(join(REPO_ROOT, file)).then(() => true, () => false);

test('the island list in jsconfig.json matches the pinned table', async () => {
    const config = await readIslandConfig();
    assert.deepEqual(
        [...config.include].sort(),
        [...PINNED_ISLAND, ...PINNED_DECLARATIONS].sort(),
        'jsconfig.json include drifted from the pinned island table'
    );
});

test('every island file exists', async () => {
    const missing = [];
    for (const file of [...PINNED_ISLAND, ...PINNED_DECLARATIONS]) {
        if (!(await exists(file))) missing.push(file);
    }
    assert.deepEqual(missing, []);
});

test('app.mjs, composables and .vue files stay out of the island', async () => {
    const config = await readIslandConfig();
    const forbidden = config.include.filter(file => (
        file === 'src/modules/app.mjs'
        || file.startsWith('src/composables/')
        || file.endsWith('.vue')
    ));
    assert.deepEqual(forbidden, []);
});

test('the island disallows implicit any', async () => {
    // With implicit any allowed, a parameter without a type is `any`, and a
    // misspelled property read on anything that flows from it passes silently
    // (found in B0: only a typedef made it an error). Turning this off would
    // quietly take the teeth out of the check, so the flag is pinned.
    const config = await readIslandConfig();
    assert.equal(config.compilerOptions.noImplicitAny, true);
    assert.equal(config.compilerOptions.checkJs, true);
    assert.equal(config.compilerOptions.noEmit, true);
});

test('npm run typecheck exits 0', { timeout: 180_000 }, async () => {
    const result = spawnSync(process.execPath, [
        join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
        '-p', 'jsconfig.json'
    ], { cwd: REPO_ROOT, encoding: 'utf8' });
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 0, `typecheck failed:\n${output}`);
});

test('the island is closed under imports (no file is half-checked)', async () => {
    const config = await readIslandConfig();
    const island = new Set(config.include.map(file => file.split(sep).join('/')));
    const outside = [];
    for (const file of config.include) {
        // Every island file counts, the declaration file included: a
        // `typeof import('../modules/x.mjs')` in globals.d.ts puts x into the
        // program just like a value import does. Skipping .d.ts here once left
        // three checked modules out of the pinned list.
        if (!/\.(mjs|js|ts)$/.test(file)) continue;
        const source = await readFile(join(REPO_ROOT, file), 'utf8');
        const specifiers = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g)]
            .map(match => match[2])
            .filter(specifier => specifier.startsWith('.'));
        for (const specifier of specifiers) {
            const resolved = relative(REPO_ROOT, join(dirname(join(REPO_ROOT, file)), specifier)).split(sep).join('/');
            if (!island.has(resolved)) outside.push(`${file} -> ${specifier}`);
        }
    }
    assert.deepEqual(outside, [], 'island files import source that is not in the island');
});
