// Runtime (ESM import) tests for src/modules/memory-utils.mjs pure helpers.
// v6 L3 removed the vector-stack helpers; the lexical query-term extractor
// stays because ledger retrieval and auto-recall still use it.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    getTimelineCharCount, factPreviewText, extractVectorQueryTerms,
    getClassicMemoryKey, trimMemoryText, normalizeKeepFloors,
    normalizeMemoryFactPayload, parseMemoryToolTurnRange
} from '../src/modules/memory-utils.mjs';

test('getTimelineCharCount counts code points, not utf-16 units', () => {
    assert.equal(getTimelineCharCount('abc'), 3);
    assert.equal(getTimelineCharCount('🐇🐇'), 2);
    assert.equal(getTimelineCharCount(null), 0);
});

test('factPreviewText renders a label per fact kind', () => {
    assert.equal(factPreviewText({ kind: 'entity', name: '晴人' }), '晴人');
    assert.equal(factPreviewText({ kind: 'relation', from: 'A', relKind: '姊妹', to: 'B' }), 'A → 姊妹 → B');
    assert.equal(factPreviewText({ kind: 'event', sourceTurn: 4, summary: '离家' }), '[第4轮] 离家');
    assert.equal(factPreviewText({ kind: 'state', subject: '天气', aspect: '晴雨', value: '雨' }), '天气·晴雨：雨');
    assert.equal(factPreviewText({ kind: 'quote', speaker: '樱', text: '不要' }), '樱：「不要」');
    assert.equal(factPreviewText({ kind: 'arc', startTurn: 1, endTurn: 9 }), '第1-9轮剧情弧');
    assert.equal(factPreviewText({ kind: 'audit', action: 'rollup' }), '审计:rollup');
    assert.equal(factPreviewText({ kind: 'meta' }), '元数据');
    assert.equal(factPreviewText({ kind: 'unknown' }), '');
    assert.equal(factPreviewText(null), '');
});

test('extractVectorQueryTerms keeps 2-grams on long CJK runs (recall regression)', () => {
    // A 16-char run used to consume the whole "longest 20" budget with
    // 4/3-grams, dropping every bigram; ledger recall then matched nothing
    // for "查雪夜的线索" against a digest that literally says 雪夜.
    const terms = extractVectorQueryTerms('第10轮用户：我们继续查雪夜的线索。');
    assert.ok(terms.includes('雪夜'), 'bigrams survive long CJK runs');
    assert.ok(terms.includes('线索'));
    assert.ok(terms.length <= 60);
});

test('extractVectorQueryTerms builds de-duplicated han grams and latin tokens', () => {
    const terms = extractVectorQueryTerms('送樱上学，why not go_HOME？呢');
    assert.ok(terms.includes('go_home'));
    assert.ok(terms.includes('送樱'));
    assert.ok(terms.every(term => !['呢', '的', '吗'].includes(term)), 'stopwords excluded');
    assert.ok(terms.every(term => term.length >= 1));
    assert.deepEqual(extractVectorQueryTerms('！？。。'), []);
});

test('getClassicMemoryKey prefers joined ids and falls back to the turn number', () => {
    assert.equal(getClassicMemoryKey(['a1', 'b2']), 'a1|b2');
    assert.equal(getClassicMemoryKey([null, ''], 7), 'turn:7');
});

test('trimMemoryText collapses newlines and truncates with an ellipsis', () => {
    assert.equal(trimMemoryText('a\n\n\n\nb'), 'a\n\nb');
    assert.equal(trimMemoryText('x'.repeat(30), 10), `${'x'.repeat(10)}...`);
    assert.equal(trimMemoryText('short', 10), 'short');
});

test('normalizeKeepFloors clamps and rounds to even numbers', () => {
    assert.equal(normalizeKeepFloors(15, 4, 20, 16), 16);
    assert.equal(normalizeKeepFloors(13, 4, 20, 16), 14);
    assert.equal(normalizeKeepFloors(3, 4, 20, 16), 4);
    assert.equal(normalizeKeepFloors(99, 4, 20, 16), 20);
    assert.equal(normalizeKeepFloors('abc', 4, 20, 16), 16);
});

// --- normalizeMemoryFactPayload (moved from app.mjs, arch slimming B2) ---

test('normalizeMemoryFactPayload: a character fact is keyed by name and carries a status', () => {
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'character', factKey: ' Alice ', text: ' tired ' }), {
        factKind: 'character', factKey: 'Alice', text: 'tired', status: '', deadline: ''
    });
});

test('normalizeMemoryFactPayload: a plot fact uses its text as the key and is open by default', () => {
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'plot', factKey: 'x', text: ' The sword is lost ' }), {
        factKind: 'plot', factKey: 'x', text: 'The sword is lost', status: 'open', deadline: ''
    });
});

test('normalizeMemoryFactPayload: a plot fact falls back to its key as the text', () => {
    assert.equal(normalizeMemoryFactPayload({ factKind: 'plot', factKey: 'The sword is lost' }).text, 'The sword is lost');
    // A character fact does not: with no text it is an error instead.
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'character', factKey: 'Alice' }), { error: '角色状态不能为空' });
});

test('normalizeMemoryFactPayload: a plot fact can be closed and can carry a deadline', () => {
    const fact = normalizeMemoryFactPayload({ factKind: 'plot', factKey: 'x', text: 'y', status: 'closed', deadline: ' 第10轮 ' });
    assert.equal(fact.status, 'closed');
    assert.equal(fact.deadline, '第10轮');
});

test('normalizeMemoryFactPayload: a status other than closed reads as open, and only for plots', () => {
    assert.equal(normalizeMemoryFactPayload({ factKind: 'plot', factKey: 'x', status: 'done' }).status, 'open');
    // A character fact ignores status and deadline.
    const character = normalizeMemoryFactPayload({ factKind: 'character', factKey: 'Alice', text: 'tired', status: 'closed', deadline: 'soon' });
    assert.equal(character.status, '');
    assert.equal(character.deadline, '');
});

test('normalizeMemoryFactPayload: any fact kind other than plot reads as character', () => {
    assert.equal(normalizeMemoryFactPayload({ factKey: 'Alice', text: 'tired' }).factKind, 'character');
    assert.equal(normalizeMemoryFactPayload({ factKind: 'something-else', factKey: 'Alice', text: 'tired' }).factKind, 'character');
});

test('normalizeMemoryFactPayload: a missing key is an error naming the kind of fact', () => {
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'plot' }), { error: '伏笔内容不能为空' });
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'character' }), { error: '角色名称不能为空' });
    assert.deepEqual(normalizeMemoryFactPayload({ factKey: '   ' }), { error: '角色名称不能为空' });
});

test('normalizeMemoryFactPayload: a character fact with no text is an error', () => {
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'character', factKey: 'Alice' }), { error: '角色状态不能为空' });
});

test('normalizeMemoryFactPayload: a plot fact with no key and no text is an error', () => {
    assert.deepEqual(normalizeMemoryFactPayload({ factKind: 'plot', text: '' }), { error: '伏笔内容不能为空' });
});

test('normalizeMemoryFactPayload: an empty payload is a character fact with a missing name', () => {
    assert.deepEqual(normalizeMemoryFactPayload(), { error: '角色名称不能为空' });
    // A valid result never carries an error.
    assert.equal('error' in normalizeMemoryFactPayload({ factKey: 'Alice', text: 'ok' }), false);
});

// --- parseMemoryToolTurnRange (moved from app.mjs, arch slimming B2) ---

test('parseMemoryToolTurnRange: reads a range in the forms the memory TOC uses', () => {
    const expected = { fromTurn: 12, toTurn: 23 };
    assert.deepEqual(parseMemoryToolTurnRange('第12–23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('第12-23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('第12~23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('第12—23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('第12至23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('第12到23轮'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('12–23'), expected);
    assert.deepEqual(parseMemoryToolTurnRange('12 至 23'), expected);
});

test('parseMemoryToolTurnRange: reads a single turn', () => {
    assert.deepEqual(parseMemoryToolTurnRange('第8轮'), { fromTurn: 8, toTurn: 8 });
});

test('parseMemoryToolTurnRange: a reversed range comes back in ascending order', () => {
    assert.deepEqual(parseMemoryToolTurnRange('第23–12轮'), { fromTurn: 12, toTurn: 23 });
});

test('parseMemoryToolTurnRange: a range starting at zero is not a range', () => {
    assert.equal(parseMemoryToolTurnRange('第0–5轮'), null);
    assert.equal(parseMemoryToolTurnRange('第5–0轮'), null);
});

test('parseMemoryToolTurnRange: a bare number without 第…轮 is not a single turn', () => {
    assert.equal(parseMemoryToolTurnRange('8'), null);
    assert.equal(parseMemoryToolTurnRange('第8'), null);
});

test('parseMemoryToolTurnRange: free text gives null', () => {
    assert.equal(parseMemoryToolTurnRange('the old sword'), null);
    assert.equal(parseMemoryToolTurnRange(''), null);
    assert.equal(parseMemoryToolTurnRange(null), null);
    assert.equal(parseMemoryToolTurnRange(undefined), null);
});

test('parseMemoryToolTurnRange: finds the range inside a longer query', () => {
    assert.deepEqual(parseMemoryToolTurnRange('找一下 第12–23轮 的剧情'), { fromTurn: 12, toTurn: 23 });
});
