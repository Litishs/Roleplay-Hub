// Runtime (ESM import) tests for src/modules/token-usage-format.mjs.
// The module moved out of app.mjs in architecture slimming C3 (step 1).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getApiUsagePayload,
    extractApiUsageFromText,
    tokenUsageTimeRanges,
    getTokenUsageTypeLabel,
    tokenUsageTimeFilterOptions
} from '../src/modules/token-usage-format.mjs';

const data = (payload) => `data: ${JSON.stringify(payload)}`;

// --- getApiUsagePayload ---

test('getApiUsagePayload returns the usage object itself when present', () => {
    const usage = { prompt_tokens: 3, completion_tokens: 1 };
    assert.equal(getApiUsagePayload({ usage }), usage);
});

test('getApiUsagePayload reads Gemini-style usageMetadata when there is no usage', () => {
    const usageMetadata = { promptTokenCount: 5, candidatesTokenCount: 2 };
    assert.equal(getApiUsagePayload({ usageMetadata }), usageMetadata);
});

test('getApiUsagePayload prefers usage over usageMetadata when both are present', () => {
    const usage = { prompt_tokens: 3 };
    assert.equal(getApiUsagePayload({ usage, usageMetadata: { promptTokenCount: 5 } }), usage);
});

test('getApiUsagePayload returns null when the payload carries neither', () => {
    assert.equal(getApiUsagePayload({}), null);
    assert.equal(getApiUsagePayload({ choices: [{ text: 'hi' }] }), null);
    assert.equal(getApiUsagePayload(null), null);
    assert.equal(getApiUsagePayload(undefined), null);
});

test('getApiUsagePayload ignores usage fields that are not objects', () => {
    assert.equal(getApiUsagePayload({ usage: 7 }), null);
    assert.equal(getApiUsagePayload({ usage: 'x' }), null);
    assert.equal(getApiUsagePayload({ usage: true }), null);
    assert.equal(getApiUsagePayload({ usage: null, usageMetadata: 3 }), null);
    assert.equal(getApiUsagePayload({ usage: '', usageMetadata: false }), null);
});

// --- extractApiUsageFromText ---

test('extractApiUsageFromText reads a whole-body JSON response', () => {
    const usage = { prompt_tokens: 10, completion_tokens: 5 };
    assert.deepEqual(extractApiUsageFromText(JSON.stringify({ id: 'r1', choices: [], usage })), usage);
});

test('extractApiUsageFromText reads whole-body JSON with usageMetadata', () => {
    const usageMetadata = { promptTokenCount: 4 };
    assert.deepEqual(extractApiUsageFromText(JSON.stringify({ usageMetadata })), usageMetadata);
});

test('extractApiUsageFromText returns null for whole-body JSON without usage', () => {
    assert.equal(extractApiUsageFromText(JSON.stringify({ id: 'r2', choices: [{ text: 'hi' }] })), null);
});

test('extractApiUsageFromText walks SSE data lines and keeps the last valid value', () => {
    const sse = [
        'event: message',
        data({ choices: [{ delta: { content: 'a' } }] }),
        '',
        'data:{"usage":{"prompt_tokens":1}}',
        'data: {broken json',
        '   ',
        'data: [DONE]',
        'data:   {"usage":{"prompt_tokens":2}}  '
    ].join('\n');
    assert.deepEqual(extractApiUsageFromText(sse), { prompt_tokens: 2 });
});

test('extractApiUsageFromText handles CRLF line endings', () => {
    const sse = [data({ choices: [] }), data({ usage: { prompt_tokens: 8 } }), 'data: [DONE]'].join('\r\n');
    assert.deepEqual(extractApiUsageFromText(sse), { prompt_tokens: 8 });
});

test('extractApiUsageFromText does not let a later usage-less line reset the value', () => {
    const sse = [data({ usage: { prompt_tokens: 5 } }), data({ choices: [{ delta: { content: 'b' } }] }), 'data: [DONE]'].join('\n');
    assert.deepEqual(extractApiUsageFromText(sse), { prompt_tokens: 5 });
});

test('extractApiUsageFromText reads usageMetadata from SSE lines too', () => {
    assert.deepEqual(extractApiUsageFromText(data({ usageMetadata: { promptTokenCount: 6 } })), { promptTokenCount: 6 });
});

test('extractApiUsageFromText parses a bare JSON line that has no data prefix', () => {
    assert.deepEqual(extractApiUsageFromText(`event: ping\n${JSON.stringify({ usage: { prompt_tokens: 9 } })}`), { prompt_tokens: 9 });
});

test('extractApiUsageFromText yields null when nothing parses', () => {
    assert.equal(extractApiUsageFromText('not json at all'), null);
    assert.equal(extractApiUsageFromText('{not json'), null);
    assert.equal(extractApiUsageFromText(''), null);
    assert.equal(extractApiUsageFromText(null), null);
    assert.equal(extractApiUsageFromText(undefined), null);
    assert.equal(extractApiUsageFromText([data({ choices: [] }), 'data: {broken', 'data: [DONE]'].join('\n')), null);
});

// --- tokenUsageTimeRanges ---

test('tokenUsageTimeRanges holds the day windows in milliseconds', () => {
    assert.deepEqual(tokenUsageTimeRanges, {
        '24h': 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
        '30d': 30 * 24 * 60 * 60 * 1000
    });
    assert.equal(tokenUsageTimeRanges['24h'], 86400000);
    assert.equal(tokenUsageTimeRanges['7d'], 604800000);
    assert.equal(tokenUsageTimeRanges['30d'], 2592000000);
});

// --- getTokenUsageTypeLabel ---

test('getTokenUsageTypeLabel names the chat category', () => {
    assert.equal(getTokenUsageTypeLabel('chat'), '主对话');
    assert.equal(getTokenUsageTypeLabel('tool_continuation'), '主对话');
});

test('getTokenUsageTypeLabel names the memory category', () => {
    assert.equal(getTokenUsageTypeLabel('summary'), '记忆系统');
    assert.equal(getTokenUsageTypeLabel('embedding'), '记忆系统');
    // The steward's usage journal and the retired fact extraction are memory work too.
    assert.equal(getTokenUsageTypeLabel('memory'), '记忆系统');
    assert.equal(getTokenUsageTypeLabel('fact'), '记忆系统');
});

test('getTokenUsageTypeLabel names the variables category', () => {
    assert.equal(getTokenUsageTypeLabel('ui_template'), '变量分析');
    // The batched analysis pass lands in the same filter as the per-template one.
    assert.equal(getTokenUsageTypeLabel('ui_template_batch'), '变量分析');
});

test('getTokenUsageTypeLabel reads unknown types as the chat category', () => {
    assert.equal(getTokenUsageTypeLabel('something-new'), '主对话');
    assert.equal(getTokenUsageTypeLabel(''), '主对话');
    assert.equal(getTokenUsageTypeLabel(undefined), '主对话');
});

// --- tokenUsageTimeFilterOptions ---

test('tokenUsageTimeFilterOptions lists all and the three day windows with Chinese labels', () => {
    assert.deepEqual(tokenUsageTimeFilterOptions, [
        { value: 'all', label: '全部' },
        { value: '24h', label: '24小时' },
        { value: '7d', label: '7天' },
        { value: '30d', label: '30天' }
    ]);
});

test('every windowed filter option has a matching time range', () => {
    assert.deepEqual(
        tokenUsageTimeFilterOptions.map(option => option.value).filter(value => value !== 'all'),
        Object.keys(tokenUsageTimeRanges)
    );
});
