// Module free-variable guard (architecture slimming B1a, plan §3.2).
//
// A module under src/modules/ must not leak a name from app.mjs setup().
// When helpers are moved out, a missed reference fails neither npm test nor
// the vite build — it only throws a ReferenceError on the device at call
// time. This resolves real lexical scopes (espree + eslint-scope, the tools
// eslint already ships) and rejects every identifier that is neither
// imported, declared in the module, nor a JS/browser global. app.mjs is the
// composition root and is excluded; composables have their own guard in
// tests/composable-free-variables.test.mjs.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const espree = require('espree');
const eslintScope = require('eslint-scope');
const visitorKeys = require('eslint-visitor-keys');
const knownGlobals = require('globals');
const GLOBALS = new Set([...Object.keys(knownGlobals.builtin), ...Object.keys(knownGlobals.browser)]);

const MODULES_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'modules');

const unresolvedIdentifiers = (source) => {
    // range: eslint-scope compares identifier ranges when it resolves a
    // reference against a declaration inside a function scope.
    const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true });
    const manager = eslintScope.analyze(ast, { ecmaVersion: 2024, sourceType: 'module', impliedStrict: true, eslintVisitorKeys: visitorKeys });
    const found = new Map();
    for (const scope of manager.scopes) {
        for (const reference of scope.references) {
            if (reference.resolved || GLOBALS.has(reference.identifier.name)) continue;
            if (!found.has(reference.identifier.name)) found.set(reference.identifier.name, reference.identifier.loc.start.line);
        }
    }
    return [...found.entries()].map(([name, line]) => `${name} (line ${line})`);
};

const collectModules = async (dir, out = []) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const child = join(dir, entry.name);
        if (entry.isDirectory()) await collectModules(child, out);
        else if (entry.name.endsWith('.mjs') && entry.name !== 'app.mjs') out.push(child);
    }
    return out.sort();
};

test('the guard itself detects a leaked identifier', () => {
    // Both snippets resolve a reference against a declaration inside a
    // function scope, the path a too-simple self-check would skip.
    const leaked = unresolvedIdentifiers([
        "import { helper } from './utils.mjs';",
        'export const probe = () => {',
        '    const local = helper();',
        '    return local + setupOnlyName;',
        '};',
        ''
    ].join('\n'));
    assert.deepEqual(leaked, ['setupOnlyName (line 4)']);
    const clean = unresolvedIdentifiers([
        'const outer = () => {',
        '    const inner = 1;',
        '    return inner + Math.max(1, 2);',
        '};',
        'export const probe = outer;',
        ''
    ].join('\n'));
    assert.deepEqual(clean, []);
});

for (const file of await collectModules(MODULES_ROOT)) {
    test(`module has no unresolved free identifiers: ${relative(MODULES_ROOT, file).split(sep).join('/')}`, async () => {
        const free = unresolvedIdentifiers(await readFile(file, 'utf8'));
        assert.deepEqual(
            free,
            [],
            `identifiers neither imported, declared nor global — a setup()-scope name leaked into the module: ${free.join(', ')}`
        );
    });
}
