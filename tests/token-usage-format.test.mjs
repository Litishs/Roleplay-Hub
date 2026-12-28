// Runtime (ESM import) tests for src/modules/token-usage-format.mjs.
// The module moved out of app.mjs in architecture slimming C3 (step 1).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getApiUsagePayload,
    extractApiUsageFromText,
    tokenUsageTimeRanges,
    getTokenUsageTypeLabel,
    tokenUsageTimeFilterOptions,
    buildTokenUsageBuckets,
    buildTokenUsageModelBreakdown,
    summarizeTokenUsage,
    formatTokenAxisCount,
    niceTokenAxisMax,
    buildUsageInfo,
    formatTokensPerSecond,
    formatUsagePercent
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

test('tokenUsageTimeFilterOptions lists 今天 / 7天 / 30天 / 全部 in order', () => {
    assert.deepEqual(tokenUsageTimeFilterOptions, [
        { value: '24h', label: '今天' },
        { value: '7d', label: '7天' },
        { value: '30d', label: '30天' },
        { value: 'all', label: '全部' }
    ]);
});

test('every windowed filter option has a matching time range', () => {
    assert.deepEqual(
        tokenUsageTimeFilterOptions.map(option => option.value).filter(value => value !== 'all'),
        Object.keys(tokenUsageTimeRanges)
    );
});

// --- buildTokenUsageBuckets ---

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

test('buildTokenUsageBuckets returns [] for an empty or unreadable history', () => {
    assert.deepEqual(buildTokenUsageBuckets([], 'all'), []);
    assert.deepEqual(buildTokenUsageBuckets(null, 'all'), []);
    assert.deepEqual(buildTokenUsageBuckets([{ timestamp: 'nope' }], 'all'), []);
});

test('buildTokenUsageBuckets buckets a fixed window relative to now and labels the days', () => {
    const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    const buckets = buildTokenUsageBuckets([
        { timestamp: now - HOUR, inputTokens: 100, outputTokens: 20 },
        { timestamp: now - 2 * DAY, inputTokens: 50, outputTokens: 5 }
    ], '7d', now);
    assert.equal(buckets.length, 7);
    const total = buckets.reduce((sum, bucket) => sum + bucket.totalTokens, 0);
    assert.equal(total, 175, 'every in-window record lands in some bucket');
    const requests = buckets.reduce((sum, bucket) => sum + bucket.requests, 0);
    assert.equal(requests, 2);
    // The last bucket is today's label; labels are month/day for day buckets.
    assert.equal(buckets[buckets.length - 1].label, '12/28');
    assert.match(buckets[0].label, /^\d{2}\/\d{2}$/);
    // Out-of-window records do not create a bucket entry.
    const empty = buildTokenUsageBuckets([{ timestamp: now - 20 * DAY }], '24h', now);
    assert.equal(empty.reduce((sum, bucket) => sum + bucket.requests, 0), 0);
});

test('buildTokenUsageBuckets uses hour labels only for 今天; all other windows label dates', () => {
    const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    const hourly = buildTokenUsageBuckets([{ timestamp: now - HOUR, inputTokens: 10 }], '24h', now);
    assert.equal(hourly.length, 8);
    for (const bucket of hourly) assert.match(bucket.label, /^\d{2}:00$/);
    assert.equal(hourly.reduce((sum, bucket) => sum + bucket.inputTokens, 0), 10);
    // 7天 / 30天 / 全部 keep date labels, even when the history only spans one day.
    for (const filter of ['7d', '30d', 'all']) {
        const daily = buildTokenUsageBuckets([{ timestamp: now - HOUR, inputTokens: 10 }], filter, now);
        for (const bucket of daily) assert.match(bucket.label, /^\d{2}\/\d{2}$/, `${filter} buckets label dates`);
        assert.equal(daily.reduce((sum, bucket) => sum + bucket.inputTokens, 0), 10);
    }
});

test('buildTokenUsageBuckets snaps the all-time window to a bounded bucket count', () => {
    const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    const buckets = buildTokenUsageBuckets([
        { timestamp: now - HOUR, inputTokens: 10 },
        { timestamp: now - 400 * DAY, inputTokens: 5 }
    ], 'all', now);
    assert.ok(buckets.length >= 7 && buckets.length <= 12, `bounded bucket count, got ${buckets.length}`);
    assert.equal(buckets.reduce((sum, bucket) => sum + bucket.requests, 0), 2, 'the 400-day-old record sits inside the 12-bucket span');
});

// --- buildTokenUsageModelBreakdown ---

test('buildTokenUsageModelBreakdown sorts by total tokens and collapses the tail', () => {
    const records = [
        { model: 'a', inputTokens: 10, outputTokens: 0 },
        { model: 'b', inputTokens: 100, outputTokens: 50 },
        { model: 'c', inputTokens: 30, outputTokens: 20 },
        { model: 'd', inputTokens: 5, outputTokens: 5 },
        { model: 'e', inputTokens: 1, outputTokens: 0 },
        { model: '', inputTokens: 40, outputTokens: 0 }
    ];
    const rows = buildTokenUsageModelBreakdown(records, 2);
    assert.deepEqual(rows.map(row => row.model), ['b', 'c', '其他']);
    assert.equal(rows[0].totalTokens, 150);
    assert.equal(rows[0].requests, 1);
    assert.equal(rows[1].totalTokens, 50);
    assert.equal(rows[2].totalTokens, 40 + 10 + 10 + 1, 'the rest collapses into one 其他 row');
    assert.equal(rows[2].requests, 4);
    // Shares of the total token count add up to 100.
    const percentSum = rows.reduce((sum, row) => sum + row.percent, 0);
    assert.ok(Math.abs(percentSum - 100) < 1e-9, `percents sum to 100, got ${percentSum}`);
});

test('buildTokenUsageModelBreakdown returns [] for an empty history and handles zero totals', () => {
    assert.deepEqual(buildTokenUsageModelBreakdown([]), []);
    const rows = buildTokenUsageModelBreakdown([{ model: 'x', inputTokens: null, outputTokens: null }]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].totalTokens, 0);
    assert.equal(rows[0].percent, 0);
    assert.equal(rows[0].requestPercent, 100, 'a zero-token request still owns 100% of requests');
});

// --- summarizeTokenUsage ---

test('summarizeTokenUsage computes totals, cache hit rate and average per request', () => {
    const summary = summarizeTokenUsage({
        inputTokens: 5350,
        outputTokens: 376,
        cacheReadTokens: 2000,
        cacheReadTokensReports: 1
    }, 2);
    assert.deepEqual(summary, {
        inputTokens: 5350,
        outputTokens: 376,
        totalTokens: 5726,
        cacheReadTokens: 2000,
        cacheReadReports: 1,
        requestCount: 2,
        cacheHitPercent: 37.4,
        averageTokens: 2863
    });
});

test('summarizeTokenUsage hides the cache hit rate when no cache was reported', () => {
    const noCache = summarizeTokenUsage({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheReadTokensReports: 0 }, 1);
    assert.equal(noCache.cacheHitPercent, null);
    const noInput = summarizeTokenUsage({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 5, cacheReadTokensReports: 1 }, 0);
    assert.equal(noInput.cacheHitPercent, null, 'a zero input total has no meaningful hit rate');
    assert.equal(noInput.averageTokens, 0);
    assert.equal(summarizeTokenUsage(null, 0).totalTokens, 0);
});

// --- formatTokenAxisCount ---

test('formatTokenAxisCount stays plain below 1k, compact in k and M above', () => {
    assert.equal(formatTokenAxisCount(0), '0');
    assert.equal(formatTokenAxisCount(376), '376');
    assert.equal(formatTokenAxisCount(5400), '5.4k');
    assert.equal(formatTokenAxisCount(1500000), '1.5M');
    assert.equal(formatTokenAxisCount(-5), '0');
    assert.equal(formatTokenAxisCount('nope'), '0');
});

test('niceTokenAxisMax rounds a chart maximum up to a clean tick', () => {
    assert.equal(niceTokenAxisMax(0), 0);
    assert.equal(niceTokenAxisMax(-3), 0);
    assert.equal(niceTokenAxisMax('nope'), 0);
    assert.equal(niceTokenAxisMax(26500), 30000);
    assert.equal(niceTokenAxisMax(67600), 80000);
    assert.equal(niceTokenAxisMax(376), 400);
    assert.equal(niceTokenAxisMax(2), 2);
    assert.equal(niceTokenAxisMax(1000000), 1000000);
});

// --- buildUsageInfo + usage info bar formatters ---

test('buildUsageInfo sums the open conversation and reads the latest chat reply', () => {
    const records = [
        { type: 'chat', scopeId: 'char-1', timestamp: 100, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 300, tokensPerSecond: null },
        { type: 'chat', scopeId: 'char-1', timestamp: 300, inputTokens: 500, outputTokens: 100, cacheReadTokens: 100, tokensPerSecond: 42.5 },
        { type: 'memory', scopeId: 'char-1', timestamp: 400, inputTokens: 200, outputTokens: 0, cacheReadTokens: 0, tokensPerSecond: null },
        { type: 'chat', scopeId: 'char-2', timestamp: 500, inputTokens: 9999, outputTokens: 9999, cacheReadTokens: 9999, tokensPerSecond: 99 }
    ];
    const info = buildUsageInfo(records, 'char-1', 8000, 4096, 'Alice');
    assert.equal(info.requestCount, 3, 'other conversations are not counted');
    assert.equal(info.totalTokens, 2000, 'input + output across all three requests');
    assert.equal(info.cacheReadTokens, 400);
    assert.equal(info.cacheHitPercent, 23.5, '400 / 1700 input tokens');
    assert.equal(info.tokensPerSecond, 42.5, 'speed comes from the newest chat reply');
    assert.equal(info.contextTokens, 500, 'context capacity is the latest chat prompt size');
    assert.equal(info.contextCapacity, 8000);
    assert.equal(info.contextPercent, 57, '(500 + 4096) / 8000 rounded to 57%');
});

test('buildUsageInfo falls back to the character name for legacy records and hides unknown figures', () => {
    const legacy = [
        { type: 'chat', characterName: 'Alice', timestamp: 10, inputTokens: 10, outputTokens: 5 },
        { type: 'chat', characterName: 'Bob', timestamp: 20, inputTokens: 90, outputTokens: 0 }
    ];
    const info = buildUsageInfo(legacy, 'char-1', 0, 0, 'Alice');
    assert.equal(info.requestCount, 1, 'a legacy record without scopeId matches by character name');
    assert.equal(info.totalTokens, 15);
    assert.equal(info.cacheHitPercent, null, 'no cache reports');
    assert.equal(info.tokensPerSecond, null, 'no speed recorded');
    assert.equal(info.contextPercent, null, 'unknown capacity hides the context ring');
    assert.equal(info.contextCapacity, 0);
    // An empty scope and no name matches nothing (no accidental cross-session sums).
    assert.equal(buildUsageInfo(legacy, '', 8000, 0, '').requestCount, 0);
    assert.equal(buildUsageInfo(null, 'char-1', 8000, 0, 'Alice').totalTokens, 0);
});

test('buildUsageInfo caps the context ring at 100% and accepts a branch scope id', () => {
    const records = [
        { type: 'chat', scopeId: 'char-1__branch__b1', timestamp: 1, inputTokens: 12000, outputTokens: 10, cacheReadTokens: 0 }
    ];
    const info = buildUsageInfo(records, 'char-1__branch__b1', 8000, 0, 'Alice');
    assert.equal(info.contextPercent, 100);
});

test('formatTokensPerSecond and formatUsagePercent render labels with em-dash fallbacks', () => {
    assert.equal(formatTokensPerSecond(194.4), '194 tok/s');
    assert.equal(formatTokensPerSecond(12.6), '13 tok/s');
    assert.equal(formatTokensPerSecond(1200), '1.2k tok/s');
    assert.equal(formatTokensPerSecond(null), '—');
    assert.equal(formatTokensPerSecond(0), '—');
    assert.equal(formatUsagePercent(42.6), '43%');
    assert.equal(formatUsagePercent(0), '0%');
    assert.equal(formatUsagePercent(null), '—');
    assert.equal(formatUsagePercent(undefined), '—');
});
