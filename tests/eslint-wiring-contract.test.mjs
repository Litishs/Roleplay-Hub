// ESLint wiring contract (2026-11-27 audit P0 #5): the repo must keep a
// correctness-oriented linter in devDependencies, a `npm run lint` script,
// and a lint step in the push/PR test workflow. The first lint pass caught a
// real back-button bug (undefined closeCharacterEditor reference), which is
// exactly the class of defect this gate exists for.
//
// Orientation stays correctness-only: undefined references, unused imports,
// unsafe patterns. Style rules are intentionally absent — do not add
// stylistic plugins or formatting rules here.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

test('package.json wires npm run lint to eslint', async () => {
    const pkg = JSON.parse(await read('../package.json'));
    assert.equal(pkg.scripts.lint, 'eslint .', 'the lint script must run eslint over the whole repo');
    assert.ok(pkg.devDependencies.eslint, 'eslint must stay a devDependency');
    assert.ok(pkg.devDependencies['eslint-plugin-vue'], 'eslint-plugin-vue must stay a devDependency');
});

test('the push/PR workflow runs lint before the tests', async () => {
    const workflow = await read('../.github/workflows/test.yml');
    const lint = workflow.indexOf('run: npm run lint');
    const build = workflow.indexOf('run: npm run build:js');
    assert.ok(lint !== -1, 'test.yml must contain a `npm run lint` step');
    assert.ok(build !== -1, 'test.yml must keep the build:js step');
    assert.ok(lint < build, 'lint runs before the bundle step so failures surface first');
});

test('the flat config keeps the correctness-only orientation', async () => {
    const config = await read('../eslint.config.mjs');
    assert.match(config, /import js from '@eslint\/js'/, 'the base must be eslint recommended');
    assert.match(config, /pluginVue\.configs\['flat\/essential'\]/, 'Vue SFCs use the essential (correctness) preset');
    assert.match(config, /'no-useless-assignment': 'off'/, 'dead-store cleanup is a separate pass, keep the rule off');
    assert.match(config, /'preserve-caught-error': 'off'/, 'adding { cause } changes runtime behavior, keep the rule off');
    assert.match(config, /'android\/\*\*'/, 'the native android tree stays ignored');
    assert.doesNotMatch(config, /@stylistic\/|eslint-plugin-prettier|eslint-config-prettier|'semi':|'quotes':/,
        'no stylistic tooling by design');
});
