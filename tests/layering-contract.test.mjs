// Layering guard (arch slimming A2): the dependency direction the slimming
// plan builds on must hold. app.mjs stays the single composition root —
// nothing else may import it; extracted modules must not grow dependencies
// back onto composables or components. Matching runs on import statements
// with comments stripped: about 40 files mention "app.mjs" in prose, so raw
// text matching would flood false positives.
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(REPO_ROOT, 'src');

const collectSourceFiles = async () => {
    const files = [];
    const walk = async (dir) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const child = join(dir, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (/\.(mjs|js|vue)$/.test(entry.name)) files.push(child);
        }
    };
    await walk(SRC_ROOT);
    return files.sort();
};

const repoRelative = (file) => relative(REPO_ROOT, file).split(sep).join('/');

// Strip line comments, block comments and HTML comments so prose cannot
// masquerade as an import; `[^:]` keeps `https://` intact.
const stripComments = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

// Every import specifier: static `... from '...'`, side-effect `import '...'`
// and dynamic `import('...')`. Only quoted specifiers are matched — a tripwire
// test below keeps template-literal imports out of src/.
const importSpecifiers = (source) =>
    [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g)].map(match => match[2]);

test('only src/main.js may import app.mjs', async () => {
    const offenders = [];
    let mainImportsIt = false;
    for (const file of await collectSourceFiles()) {
        const rel = repoRelative(file);
        const specs = importSpecifiers(stripComments(await readFile(file, 'utf8')));
        // Anchored at a path separator so a look-alike such as `chat-app.mjs`
        // is not mistaken for the composition root.
        if (!specs.some(spec => /(^|\/)app\.mjs([?#]|$)/.test(spec))) continue;
        if (rel === 'src/main.js') mainImportsIt = true;
        else offenders.push(rel);
    }
    assert.deepEqual(
        offenders,
        [],
        `only src/main.js may import app.mjs (composition root) — offenders: ${offenders.join(', ')}`
    );
    assert.ok(
        mainImportsIt,
        'src/main.js no longer imports app.mjs — update this guard together with the entry point'
    );
});

test('modules (except app.mjs) do not import composables or components', async () => {
    const offenders = [];
    for (const file of await collectSourceFiles()) {
        const rel = repoRelative(file);
        if (!rel.startsWith('src/modules/') || rel === 'src/modules/app.mjs') continue;
        const specs = importSpecifiers(stripComments(await readFile(file, 'utf8')));
        for (const spec of specs) {
            if (/composables\/|components\//.test(spec) || /\.vue([?#]|$)/.test(spec)) {
                offenders.push(`${rel} -> ${spec}`);
            }
        }
    }
    assert.deepEqual(
        offenders,
        [],
        `modules must stay below the composition root (no composable/component imports) — ` +
        `keep the module pure or move the logic into a composable. ` +
        `Offenders: ${offenders.join(', ')}`
    );
});

test('composables do not import components', async () => {
    const offenders = [];
    for (const file of await collectSourceFiles()) {
        const rel = repoRelative(file);
        if (!rel.startsWith('src/composables/')) continue;
        const specs = importSpecifiers(stripComments(await readFile(file, 'utf8')));
        for (const spec of specs) {
            if (/components\//.test(spec) || /\.vue([?#]|$)/.test(spec)) {
                offenders.push(`${rel} -> ${spec}`);
            }
        }
    }
    assert.deepEqual(
        offenders,
        [],
        `composables must not import components (pure modules and state only) — ` +
        `offenders: ${offenders.join(', ')}`
    );
});

test('no template-literal dynamic imports in src (they would evade this guard)', async () => {
    const offenders = [];
    for (const file of await collectSourceFiles()) {
        if (/import\s*\(\s*`/.test(await readFile(file, 'utf8'))) offenders.push(repoRelative(file));
    }
    assert.deepEqual(
        offenders,
        [],
        `import(\`...\`) is invisible to the layering guard, which matches quoted specifiers ` +
        `only — use a plain string specifier here. Offenders: ${offenders.join(', ')}`
    );
});
