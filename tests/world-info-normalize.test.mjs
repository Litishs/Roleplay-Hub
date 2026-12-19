// Runtime (ESM import) tests for src/modules/world-info-normalize.mjs.
// The module moved out of app.mjs in architecture slimming B2; these lock
// the behavior that used to be covered only by text assertions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeWorldInfoEntry,
    parseWorldInfoKeysText
} from '../src/modules/world-info-normalize.mjs';

const SYSTEM_NAMES = ['系统条目'];

// --- normalizeWorldInfoEntry: basic fields ---

test('normalizeWorldInfoEntry: fills every field with its default for an empty entry', () => {
    assert.deepEqual(normalizeWorldInfoEntry({}, SYSTEM_NAMES), {
        comment: '',
        content: '',
        enabled: true,
        scope: 'character',
        keys: [],
        useRegex: false,
        constant: false,
        position: 'at_depth',
        order: 0,
        depth: 4,
        scanDepth: null,
        stickyTurns: null,
        probability: 100,
        useProbability: true
    });
});

test('normalizeWorldInfoEntry: reads comment and content from the root', () => {
    const entry = normalizeWorldInfoEntry({ comment: '天气', content: '今天下雨' }, SYSTEM_NAMES);
    assert.equal(entry.comment, '天气');
    assert.equal(entry.content, '今天下雨');
});

test('normalizeWorldInfoEntry: extensions override the root and are merged into the entry', () => {
    const entry = normalizeWorldInfoEntry({
        comment: 'root',
        content: 'root content',
        extensions: { comment: 'ext', position: 'before_char' }
    }, SYSTEM_NAMES);
    assert.equal(entry.comment, 'ext');
    assert.equal(entry.content, 'root content');
    assert.equal(entry.position, 'before_char');
    assert.equal('extensions' in entry, false);
});

test('normalizeWorldInfoEntry: null and undefined extension values do not override the root', () => {
    const entry = normalizeWorldInfoEntry({
        comment: 'root',
        extensions: { comment: null, depth: undefined }
    }, SYSTEM_NAMES);
    assert.equal(entry.comment, 'root');
    assert.equal(entry.depth, 4);
});

// --- enabled ---

test('normalizeWorldInfoEntry: enabled defaults to true', () => {
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).enabled, true);
});

test('normalizeWorldInfoEntry: the string "false" disables an entry', () => {
    assert.equal(normalizeWorldInfoEntry({ enabled: 'false' }, SYSTEM_NAMES).enabled, false);
    assert.equal(normalizeWorldInfoEntry({ enabled: 'FALSE' }, SYSTEM_NAMES).enabled, false);
    assert.equal(normalizeWorldInfoEntry({ enabled: 'true' }, SYSTEM_NAMES).enabled, true);
});

test('normalizeWorldInfoEntry: enabled false disables an entry', () => {
    assert.equal(normalizeWorldInfoEntry({ enabled: false }, SYSTEM_NAMES).enabled, false);
});

test('normalizeWorldInfoEntry: a disable flag turns an entry off even when enabled is true', () => {
    assert.equal(normalizeWorldInfoEntry({ enabled: true, disable: true }, SYSTEM_NAMES).enabled, false);
    assert.equal(normalizeWorldInfoEntry({ enabled: true, disabled: 'true' }, SYSTEM_NAMES).enabled, false);
    assert.equal(normalizeWorldInfoEntry({ enabled: true, disabled: false }, SYSTEM_NAMES).enabled, true);
});

// --- scope ---

test('normalizeWorldInfoEntry: scope is character unless the entry or the system list says global', () => {
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).scope, 'character');
    assert.equal(normalizeWorldInfoEntry({ scope: 'global' }, SYSTEM_NAMES).scope, 'global');
    assert.equal(normalizeWorldInfoEntry({ scope: 'Global' }, SYSTEM_NAMES).scope, 'character');
});

test('normalizeWorldInfoEntry: an entry whose comment is a system name is always global', () => {
    assert.equal(normalizeWorldInfoEntry({ comment: '系统条目', scope: 'character' }, SYSTEM_NAMES).scope, 'global');
    assert.equal(normalizeWorldInfoEntry({ comment: 'other' }, SYSTEM_NAMES).scope, 'character');
});

test('normalizeWorldInfoEntry: an entry is global when its scope comes from an extension', () => {
    assert.equal(normalizeWorldInfoEntry({ extensions: { scope: 'global' } }, SYSTEM_NAMES).scope, 'global');
});

// --- keys ---

test('normalizeWorldInfoEntry: an array of keys is trimmed and kept', () => {
    assert.deepEqual(normalizeWorldInfoEntry({ keys: [' a ', 'b', '', null] }, SYSTEM_NAMES).keys, ['a', 'b']);
});

test('normalizeWorldInfoEntry: a comma-separated string of keys is split (ASCII and full-width commas)', () => {
    assert.deepEqual(normalizeWorldInfoEntry({ keys: 'a, b，c' }, SYSTEM_NAMES).keys, ['a', 'b', 'c']);
});

test('normalizeWorldInfoEntry: the singular `key` field is read when `keys` is missing', () => {
    assert.deepEqual(normalizeWorldInfoEntry({ key: 'sword' }, SYSTEM_NAMES).keys, ['sword']);
});

test('normalizeWorldInfoEntry: nested key groups are flattened into one list of OR triggers', () => {
    // ST "selective" exports carry key groups as arrays of arrays (context audit P0-4).
    assert.deepEqual(normalizeWorldInfoEntry({ keys: [['a', 'b'], 'c'] }, SYSTEM_NAMES).keys, ['a', 'b', 'c']);
});

test('normalizeWorldInfoEntry: a key that is not a string is stringified', () => {
    assert.deepEqual(normalizeWorldInfoEntry({ keys: [1, true] }, SYSTEM_NAMES).keys, ['1', 'true']);
});

test('normalizeWorldInfoEntry: keys of any other shape become an empty list', () => {
    assert.deepEqual(normalizeWorldInfoEntry({ keys: 42 }, SYSTEM_NAMES).keys, []);
    assert.deepEqual(normalizeWorldInfoEntry({ keys: { a: 1 } }, SYSTEM_NAMES).keys, []);
});

// --- position ---

test('normalizeWorldInfoEntry: position defaults to at_depth', () => {
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).position, 'at_depth');
});

test('normalizeWorldInfoEntry: an internal position name is kept', () => {
    for (const position of ['system_top', 'global_note', 'before_char', 'after_char', 'at_depth', 'user_top', 'assistant_top']) {
        assert.equal(normalizeWorldInfoEntry({ position }, SYSTEM_NAMES).position, position);
    }
});

test('normalizeWorldInfoEntry: an ST position name is mapped to the internal one', () => {
    const cases = {
        before_character: 'before_char',
        after_character: 'after_char',
        character_top: 'before_char',
        character_bottom: 'after_char',
        before_examples: 'before_char',
        after_examples: 'after_char',
        example_top: 'before_char',
        example_bottom: 'after_char',
        an_top: 'global_note',
        author_note: 'global_note',
        an_bottom: 'global_note'
    };
    for (const [stName, internal] of Object.entries(cases)) {
        assert.equal(normalizeWorldInfoEntry({ position: stName }, SYSTEM_NAMES).position, internal, stName);
    }
});

test('normalizeWorldInfoEntry: ST position names are matched case-insensitively and with spaces as underscores', () => {
    assert.equal(normalizeWorldInfoEntry({ position: 'Before Character' }, SYSTEM_NAMES).position, 'before_char');
});

test('normalizeWorldInfoEntry: an ST position number is mapped to the internal name', () => {
    assert.equal(normalizeWorldInfoEntry({ position: 0 }, SYSTEM_NAMES).position, 'before_char');
    assert.equal(normalizeWorldInfoEntry({ position: 1 }, SYSTEM_NAMES).position, 'after_char');
    assert.equal(normalizeWorldInfoEntry({ position: 2 }, SYSTEM_NAMES).position, 'global_note');
    assert.equal(normalizeWorldInfoEntry({ position: 3 }, SYSTEM_NAMES).position, 'global_note');
    assert.equal(normalizeWorldInfoEntry({ position: 4 }, SYSTEM_NAMES).position, 'at_depth');
});

test('normalizeWorldInfoEntry: a numeric position string is not mapped (existing behavior)', () => {
    // The string branch is tried first and only knows position names, so a
    // numeric string such as '1' falls through to the default. Only a real
    // number reaches the number mapping. Pinned as-is, not intended.
    assert.equal(normalizeWorldInfoEntry({ position: '1' }, SYSTEM_NAMES).position, 'at_depth');
});

test('normalizeWorldInfoEntry: an unknown position falls back to at_depth', () => {
    assert.equal(normalizeWorldInfoEntry({ position: 'somewhere_else' }, SYSTEM_NAMES).position, 'at_depth');
    assert.equal(normalizeWorldInfoEntry({ position: 99 }, SYSTEM_NAMES).position, 'at_depth');
});

// --- numbers ---

test('normalizeWorldInfoEntry: numeric fields are coerced and fall back to their defaults', () => {
    const entry = normalizeWorldInfoEntry({ order: '7', depth: '2', scanDepth: '', stickyTurns: null, probability: 'abc' }, SYSTEM_NAMES);
    assert.equal(entry.order, 7);
    assert.equal(entry.depth, 2);
    assert.equal(entry.scanDepth, null);
    assert.equal(entry.stickyTurns, null);
    assert.equal(entry.probability, 100);
});

test('normalizeWorldInfoEntry: scanDepth and stickyTurns are read from ST snake_case and internal camelCase', () => {
    assert.equal(normalizeWorldInfoEntry({ scan_depth: 3 }, SYSTEM_NAMES).scanDepth, 3);
    assert.equal(normalizeWorldInfoEntry({ scanDepth: 5 }, SYSTEM_NAMES).scanDepth, 5);
    assert.equal(normalizeWorldInfoEntry({ sticky_turns: 4 }, SYSTEM_NAMES).stickyTurns, 4);
    assert.equal(normalizeWorldInfoEntry({ stickyTurns: 6 }, SYSTEM_NAMES).stickyTurns, 6);
});

test('normalizeWorldInfoEntry: order is read from insertion_order or order', () => {
    assert.equal(normalizeWorldInfoEntry({ insertion_order: 9 }, SYSTEM_NAMES).order, 9);
    assert.equal(normalizeWorldInfoEntry({ order: 3 }, SYSTEM_NAMES).order, 3);
});

test('normalizeWorldInfoEntry: a zero scan depth is kept (it is a real value, not a missing one)', () => {
    assert.equal(normalizeWorldInfoEntry({ scan_depth: 0 }, SYSTEM_NAMES).scanDepth, 0);
});

test('normalizeWorldInfoEntry: every numeric field reads its own input field', () => {
    // One entry with all distinct values: a field read under the wrong name
    // would come back as its default.
    const entry = normalizeWorldInfoEntry({
        insertion_order: 11, depth: 6, scan_depth: 3, sticky_turns: 5, probability: 42
    }, SYSTEM_NAMES);
    assert.equal(entry.order, 11);
    assert.equal(entry.depth, 6);
    assert.equal(entry.scanDepth, 3);
    assert.equal(entry.stickyTurns, 5);
    assert.equal(entry.probability, 42);
});

// --- booleans ---

test('normalizeWorldInfoEntry: useRegex is read from use_regex or useRegex', () => {
    assert.equal(normalizeWorldInfoEntry({ use_regex: true }, SYSTEM_NAMES).useRegex, true);
    assert.equal(normalizeWorldInfoEntry({ useRegex: true }, SYSTEM_NAMES).useRegex, true);
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).useRegex, false);
});

test('normalizeWorldInfoEntry: constant defaults to false', () => {
    assert.equal(normalizeWorldInfoEntry({ constant: 'true' }, SYSTEM_NAMES).constant, true);
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).constant, false);
});

test('normalizeWorldInfoEntry: useProbability defaults to true and is read from either spelling', () => {
    assert.equal(normalizeWorldInfoEntry({}, SYSTEM_NAMES).useProbability, true);
    assert.equal(normalizeWorldInfoEntry({ use_probability: false }, SYSTEM_NAMES).useProbability, false);
    assert.equal(normalizeWorldInfoEntry({ useProbability: false }, SYSTEM_NAMES).useProbability, false);
});

// --- what is not kept ---

test('normalizeWorldInfoEntry: returns only the known fields, so unknown input fields are dropped', () => {
    const entry = normalizeWorldInfoEntry({ comment: 'x', unknownField: 'y', keys: ['a'] }, SYSTEM_NAMES);
    assert.equal('unknownField' in entry, false);
    assert.deepEqual(Object.keys(entry).sort(), [
        'comment', 'content', 'enabled', 'scope', 'keys', 'useRegex', 'constant',
        'position', 'order', 'depth', 'scanDepth', 'stickyTurns', 'probability', 'useProbability'
    ].sort());
});

test('normalizeWorldInfoEntry: does not mutate the entry it is given', () => {
    const input = { comment: 'x', extensions: { depth: 1 } };
    normalizeWorldInfoEntry(input, SYSTEM_NAMES);
    assert.deepEqual(input, { comment: 'x', extensions: { depth: 1 } });
});

// --- parseWorldInfoKeysText ---

test('parseWorldInfoKeysText: splits on ASCII and full-width commas and trims', () => {
    assert.deepEqual(parseWorldInfoKeysText('sword, shield，armor'), ['sword', 'shield', 'armor']);
});

test('parseWorldInfoKeysText: drops empty keys', () => {
    assert.deepEqual(parseWorldInfoKeysText('a,,b,  ,c,'), ['a', 'b', 'c']);
});

test('parseWorldInfoKeysText: an empty or missing text gives an empty list', () => {
    assert.deepEqual(parseWorldInfoKeysText(''), []);
    assert.deepEqual(parseWorldInfoKeysText(null), []);
    assert.deepEqual(parseWorldInfoKeysText(undefined), []);
});

test('parseWorldInfoKeysText: a single key without commas is one key', () => {
    assert.deepEqual(parseWorldInfoKeysText('sword'), ['sword']);
});

test('parseWorldInfoKeysText: without preserveRegex a regex key is split on its inner comma', () => {
    assert.deepEqual(parseWorldInfoKeysText('/a,b/'), ['/a', 'b/']);
});

test('parseWorldInfoKeysText: with preserveRegex a comma inside a regex does not split', () => {
    assert.deepEqual(parseWorldInfoKeysText('/a,b/, sword', true), ['/a,b/', 'sword']);
});

test('parseWorldInfoKeysText: with preserveRegex a comma inside a character class does not close the regex', () => {
    assert.deepEqual(parseWorldInfoKeysText('/[a,b]/, x', true), ['/[a,b]/', 'x']);
});

test('parseWorldInfoKeysText: a slash in the middle of a key does not start a regex', () => {
    assert.deepEqual(parseWorldInfoKeysText('a/b, c', true), ['a/b', 'c']);
});

test('parseWorldInfoKeysText: an escaped slash inside a regex does not close it', () => {
    // \/ is escaped, so the regex runs to the real closing slash.
    assert.deepEqual(parseWorldInfoKeysText('/a\\/b/, c', true), ['/a\\/b/', 'c']);
});

test('parseWorldInfoKeysText: a regex that is never closed keeps the rest of the text', () => {
    assert.deepEqual(parseWorldInfoKeysText('/a, b', true), ['/a, b']);
});

test('parseWorldInfoKeysText: with preserveRegex ordinary keys still split on commas', () => {
    assert.deepEqual(parseWorldInfoKeysText('a, b, c', true), ['a', 'b', 'c']);
});

test('parseWorldInfoKeysText: whitespace-only keys are dropped with preserveRegex on', () => {
    assert.deepEqual(parseWorldInfoKeysText('   , a ,  ', true), ['a']);
});

test('parseWorldInfoKeysText: with preserveRegex a full-width comma still separates keys', () => {
    assert.deepEqual(parseWorldInfoKeysText('a，/b,c/，d', true), ['a', '/b,c/', 'd']);
});

test('parseWorldInfoKeysText: a comma escaped inside a regex does not end the regex', () => {
    // The backslash escapes the next character, whatever it is.
    assert.deepEqual(parseWorldInfoKeysText('/a\\,b/, c', true), ['/a\\,b/', 'c']);
});

test('parseWorldInfoKeysText: a bracket escaped inside a regex does not open or close a class', () => {
    assert.deepEqual(parseWorldInfoKeysText('/a\\]b/, c', true), ['/a\\]b/', 'c']);
    assert.deepEqual(parseWorldInfoKeysText('/a\\[b,c/, d', true), ['/a\\[b,c/', 'd']);
});

test('parseWorldInfoKeysText: a slash inside a character class does not close the regex, one after the class does', () => {
    // Inside [...] the slash is an ordinary character.
    assert.deepEqual(parseWorldInfoKeysText('/[a/b], c', true), ['/[a/b], c']);
    // After the class closes, the slash ends the regex.
    assert.deepEqual(parseWorldInfoKeysText('/[a]b/, c', true), ['/[a]b/', 'c']);
});

test('normalizeWorldInfoEntry: enabled accepts TRUE in any letter case', () => {
    assert.equal(normalizeWorldInfoEntry({ enabled: 'TRUE' }, SYSTEM_NAMES).enabled, true);
    assert.equal(normalizeWorldInfoEntry({ enabled: 'True' }, SYSTEM_NAMES).enabled, true);
    assert.equal(normalizeWorldInfoEntry({ enabled: 'False' }, SYSTEM_NAMES).enabled, false);
});

test('normalizeWorldInfoEntry: a boolean field with another value falls back to truthiness', () => {
    assert.equal(normalizeWorldInfoEntry({ enabled: 1 }, SYSTEM_NAMES).enabled, true);
    assert.equal(normalizeWorldInfoEntry({ enabled: 0 }, SYSTEM_NAMES).enabled, false);
    assert.equal(normalizeWorldInfoEntry({ enabled: 'yes' }, SYSTEM_NAMES).enabled, true);
    assert.equal(normalizeWorldInfoEntry({ enabled: '' }, SYSTEM_NAMES).enabled, false);
});

test('normalizeWorldInfoEntry: the numeric position mapping needs a real number, not a numeric string', () => {
    // Both land on the default: the string branch runs first and knows only
    // position names. Existing behavior, pinned as-is.
    assert.equal(normalizeWorldInfoEntry({ position: 2 }, SYSTEM_NAMES).position, 'global_note');
    assert.equal(normalizeWorldInfoEntry({ position: '2' }, SYSTEM_NAMES).position, 'at_depth');
    assert.equal(normalizeWorldInfoEntry({ position: 'x' }, SYSTEM_NAMES).position, 'at_depth');
});
