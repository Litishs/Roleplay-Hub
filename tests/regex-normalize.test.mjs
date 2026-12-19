// Runtime (ESM import) tests for src/modules/regex-normalize.mjs.
// The module moved out of app.mjs in architecture slimming B2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRegexScript, systemRegexNames } from '../src/modules/regex-normalize.mjs';

// --- systemRegexNames ---

test('systemRegexNames: lists the two scripts the app owns', () => {
    assert.deepEqual([...systemRegexNames], ['Auto Replace {{user}}', 'NAI画图正则']);
});

// --- normalizeRegexScript: enabled ---

test('normalizeRegexScript: enabled defaults to true', () => {
    assert.equal(normalizeRegexScript({}).enabled, true);
    assert.equal(normalizeRegexScript({ enabled: true }).enabled, true);
    assert.equal(normalizeRegexScript({ enabled: false }).enabled, false);
});

test('normalizeRegexScript: disabled is turned into enabled and removed', () => {
    const script = normalizeRegexScript({ disabled: true });
    assert.equal(script.enabled, false);
    assert.equal('disabled' in script, false);
    const enabled = normalizeRegexScript({ disabled: false });
    assert.equal(enabled.enabled, true);
    assert.equal('disabled' in enabled, false);
});

test('normalizeRegexScript: disabled wins over a stale enabled flag', () => {
    assert.equal(normalizeRegexScript({ enabled: true, disabled: true }).enabled, false);
    assert.equal(normalizeRegexScript({ enabled: false, disabled: false }).enabled, true);
});

// --- legacy field names ---

test('normalizeRegexScript: legacy field names are mapped to the current ones', () => {
    const script = normalizeRegexScript({
        scriptName: 'name', findRegex: 'pattern', replaceString: 'text', regexFlags: 'gi'
    });
    assert.equal(script.name, 'name');
    assert.equal(script.regex, 'pattern');
    assert.equal(script.replacement, 'text');
    assert.equal(script.flags, 'gi');
});

test('normalizeRegexScript: a current field is kept when the legacy one is also present', () => {
    const script = normalizeRegexScript({
        name: 'new', scriptName: 'old', regex: 'a', findRegex: 'b',
        replacement: 'new text', replaceString: 'old text', flags: 'i', regexFlags: 'g'
    });
    assert.equal(script.name, 'new');
    assert.equal(script.regex, 'a');
    assert.equal(script.replacement, 'new text');
    assert.equal(script.flags, 'i');
});

test('normalizeRegexScript: a legacy field fills in only the current field it maps to', () => {
    const script = normalizeRegexScript({ replaceString: 'text', regexFlags: 'i' });
    assert.equal(script.replacement, 'text');
    assert.equal(script.flags, 'i');
    assert.equal(script.regex, undefined);
});

test('normalizeRegexScript: legacy fields stay on the script (only disabled is removed)', () => {
    const script = normalizeRegexScript({ scriptName: 'x' });
    assert.equal(script.scriptName, 'x');
});

// --- defaults ---

test('normalizeRegexScript: flags default to g', () => {
    assert.equal(normalizeRegexScript({}).flags, 'g');
    assert.equal(normalizeRegexScript({ flags: 'i' }).flags, 'i');
});

test('normalizeRegexScript: placement defaults to user and assistant messages', () => {
    assert.deepEqual(normalizeRegexScript({}).placement, [1, 2]);
    assert.deepEqual(normalizeRegexScript({ placement: [1] }).placement, [1]);
    assert.deepEqual(normalizeRegexScript({ placement: 'not a list' }).placement, [1, 2]);
});

test('normalizeRegexScript: the boolean switches default to false', () => {
    const script = normalizeRegexScript({});
    assert.equal(script.markdownOnly, false);
    assert.equal(script.promptOnly, false);
    assert.equal(script.runOnEdit, false);
});

test('normalizeRegexScript: the depth bounds default to null (no bound)', () => {
    const script = normalizeRegexScript({});
    assert.equal(script.minDepth, null);
    assert.equal(script.maxDepth, null);
    assert.equal(normalizeRegexScript({ minDepth: 2, maxDepth: 8 }).minDepth, 2);
    assert.equal(normalizeRegexScript({ minDepth: 2, maxDepth: 8 }).maxDepth, 8);
});

test('normalizeRegexScript: a depth bound of 0 is kept', () => {
    assert.equal(normalizeRegexScript({ minDepth: 0 }).minDepth, 0);
});

// --- markdownOnly / promptOnly ---

test('normalizeRegexScript: promptOnly wins when both switches are set', () => {
    const script = normalizeRegexScript({ markdownOnly: true, promptOnly: true });
    assert.equal(script.markdownOnly, true);
    assert.equal(script.promptOnly, false);
});

test('normalizeRegexScript: each switch on its own is kept', () => {
    assert.equal(normalizeRegexScript({ markdownOnly: true }).promptOnly, false);
    assert.equal(normalizeRegexScript({ promptOnly: true }).promptOnly, true);
    assert.equal(normalizeRegexScript({ promptOnly: true }).markdownOnly, false);
});

// --- scope ---

test('normalizeRegexScript: scope is the fallback when the script names none', () => {
    assert.equal(normalizeRegexScript({}).scope, 'character');
    assert.equal(normalizeRegexScript({}, 'global').scope, 'global');
});

test('normalizeRegexScript: a script that says global stays global whatever the fallback', () => {
    assert.equal(normalizeRegexScript({ scope: 'global' }, 'character').scope, 'global');
});

test('normalizeRegexScript: a scope other than global falls back to the given scope', () => {
    assert.equal(normalizeRegexScript({ scope: 'Global' }).scope, 'character');
    assert.equal(normalizeRegexScript({ scope: 'Global' }, 'global').scope, 'global');
});

test('normalizeRegexScript: a system script is always global', () => {
    for (const name of systemRegexNames) {
        assert.equal(normalizeRegexScript({ name }, 'character').scope, 'global', name);
    }
});

test('normalizeRegexScript: a system script is recognized by its legacy name too', () => {
    assert.equal(normalizeRegexScript({ scriptName: systemRegexNames[0] }, 'character').scope, 'global');
});

test('normalizeRegexScript: a script that merely starts like a system name is not one', () => {
    assert.equal(normalizeRegexScript({ name: `${systemRegexNames[0]} extra` }, 'character').scope, 'character');
});

// --- shape ---

test('normalizeRegexScript: does not mutate the script it is given', () => {
    const input = { disabled: true, scope: 'global' };
    normalizeRegexScript(input);
    assert.deepEqual(input, { disabled: true, scope: 'global' });
});

test('normalizeRegexScript: a missing script is treated as an empty one', () => {
    assert.deepEqual(normalizeRegexScript(), normalizeRegexScript({}));
});
