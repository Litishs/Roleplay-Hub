// appContext consumer budget (arch slimming A2): panels must stop growing the
// whole-app context habit. The cap counts .vue files that actually call
// inject("appContext") — comments are stripped first, so prose mentions do
// not count. The number only goes down: new panels take a narrowed context or
// props/emits (AGENTS.md §2.3, the 2026-12-19 appContext freeze rule);
// existing panels are grandfathered.
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_CONTEXT_CONSUMER_CAP = 44;

const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

const collectVueFiles = async () => {
    const files = [];
    const walk = async (dir) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const child = join(dir, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (entry.name.endsWith('.vue')) files.push(child);
        }
    };
    await walk(SRC_ROOT);
    return files.sort();
};

// Strip line comments, block comments and HTML comments so prose cannot look
// like code; `[^:]` keeps `https://` intact.
const stripComments = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const injectsWholeAppContext = (source) =>
    /inject\(\s*(['"])appContext\1/.test(stripComments(source));

test('the appContext consumer cap is pinned (it only goes down)', () => {
    assert.equal(APP_CONTEXT_CONSUMER_CAP, 44);
});

test('no more components inject the whole appContext', async () => {
    const consumers = [];
    for (const file of await collectVueFiles()) {
        if (injectsWholeAppContext(await readFile(file, 'utf8'))) consumers.push(file);
    }
    assert.ok(
        consumers.length <= APP_CONTEXT_CONSUMER_CAP,
        `${consumers.length} components inject("appContext"), over the cap of ${APP_CONTEXT_CONSUMER_CAP}. ` +
        `New panels must take a narrowed context or props/emits instead — AGENTS.md §2.3, the ` +
        `2026-12-19 appContext freeze rule. Lower the cap rather than raising it. Consumers: ` +
        `${consumers.join(', ')}`
    );
});
