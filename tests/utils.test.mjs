// Runtime (ESM import) tests for src/modules/utils.mjs pure helpers.
// The module is imported directly — all DOM references live inside function
// bodies, so a bare import is safe in Node. These tests complement the
// text-assertion contracts by pinning actual behavior of the shared helpers.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    generateUUID, parseCot, formatTokenCount, formatTokenAggregate, formatTokenUsageTime, getTokenUsageCategory,
    escapeRegexText, normalizeTavilyExtractUrl, stripCodeBlocksForToolDetection,
    removeActiveToolCallRawsFromText, stripUiTemplateContextInjection,
    runWithConcurrency, collapseNativeReasoning, throwApiError, stringifyErrorDetail,
    readUsageNumber, debounce, buildKeywordToolSnippet, stringifyUiSchema, normalizeApiUsage,
    DEFAULT_AVATAR, isDefaultAvatar
} from '../src/modules/utils.mjs';

test('isDefaultAvatar matches only the built-in placeholder', () => {
    assert.equal(isDefaultAvatar(DEFAULT_AVATAR), true);
    assert.equal(isDefaultAvatar('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDAgMTAwIj48cmVjdCB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2U1ZTdlYiIvPjwvc3ZnPg=='), true);
    // A real upload (media file URL, data URL) and empty values are not it.
    assert.equal(isDefaultAvatar('https://localhost/_capacitor_file_/data/user/0/com.roleplayhub.app/files/media/character-x.bin'), false);
    assert.equal(isDefaultAvatar('data:image/png;base64,iVBORw0KGgo='), false);
    assert.equal(isDefaultAvatar(''), false);
    assert.equal(isDefaultAvatar(null), false);
    assert.equal(isDefaultAvatar(undefined), false);
    // The placeholder is the exact inline SVG the app has always shipped.
    assert.match(DEFAULT_AVATAR, /^data:image\/svg\+xml;base64,/);
});

test('generateUUID produces canonical v4-shaped ids', () => {
    const id = generateUUID();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(id, generateUUID());
});

test('parseCot extracts think/cot content and handles unclosed tags', () => {
    assert.deepEqual(parseCot('hello'), { cot: '', main: 'hello', sys: '', isFinished: false });
    const closed = parseCot('<think>reasoning</think>story body');
    assert.equal(closed.cot, 'reasoning');
    assert.equal(closed.main, 'story body');
    assert.equal(closed.isFinished, true);
    // Unclosed tag: content still captured, main keeps the remainder.
    const unclosed = parseCot('<cot>partial plan\nmain continues');
    assert.ok(unclosed.cot.includes('partial plan'));
    // Tolerates malformed closing tags (missing slash / stray spaces).
    const sloppy = parseCot('<cot>plan<cot>tail');
    assert.ok(sloppy.cot.includes('plan'));
});

test('parseCot caching does not accumulate streaming prefixes', () => {
    // 流式输出每 50ms flush 一次，会依次喂进「越来越长的前缀」。若每个前缀都进
    // 持久缓存，单条消息就是 O(n²) 内存。cacheable=false 时走单槽易失缓存：
    // 结果仍然正确，但上一帧立即失去引用。
    const prefixes = Array.from({ length: 200 }, (_, index) => `<think>想</think>正文${'字'.repeat(index)}`);
    const midIndex = 100;
    let midFrameResult = null;

    prefixes.forEach((prefix, index) => {
        const parsed = parseCot(prefix, false);
        if (index === midIndex) midFrameResult = parsed;
        assert.equal(parsed.cot, '想');
        assert.ok(parsed.main.startsWith('正文'));
    });

    // 中途某一帧的结果不该留在任何缓存里：再解析同一文本会得到全新对象。
    // （若它进过持久 LRU，这里会命中并返回上面那个同一引用。）
    assert.notStrictEqual(parseCot(prefixes[midIndex], false), midFrameResult,
        '生成中的帧不应进入持久缓存');
    assert.notStrictEqual(parseCot(prefixes[midIndex], true), midFrameResult,
        '生成中的帧不应进入持久缓存');

    // 已完成的文本走持久 LRU，同一输入命中同一对象。
    const settled = '<think>想</think>最终正文';
    assert.strictEqual(parseCot(settled), parseCot(settled));
});

test('parseCot volatile slot still serves repeat reads of the same frame', () => {
    // MessageList 一次渲染里会对同一条消息调用 parseMessageCot 5 次，单槽必须
    // 能消掉这些重复，否则收紧缓存反而让生成中的渲染更慢。
    const frame = '<think>推理</think>这一帧的正文';
    const first = parseCot(frame, false);
    const second = parseCot(frame, false);

    assert.strictEqual(first, second);
    assert.equal(second.main, '这一帧的正文');
});

test('token formatters handle nullish and aggregate input', () => {
    assert.equal(formatTokenCount(undefined), '0');
    assert.equal(formatTokenCount(1234), '1,234');
    assert.equal(formatTokenAggregate(0, 3), '0');
    assert.equal(formatTokenAggregate(1500000, 2), '1.5M');
    // 2026-12-28: below one million the total keeps its grouped digits, the
    // way the per-request rows show them — it used to print "0M" for 376.
    assert.equal(formatTokenAggregate(376, 1), '376');
    assert.equal(formatTokenAggregate(5350, 2), '5,350');
    assert.equal(formatTokenAggregate(999999, 1), '999,999');
    assert.equal(formatTokenAggregate(2500000, 4), '2.5M');
    assert.equal(formatTokenAggregate(12000, 0), '0', 'no reports with usage reads as zero');
    assert.equal(getTokenUsageCategory('summary'), 'memory');
    assert.equal(getTokenUsageCategory('embedding'), 'memory');
    // The record types the memory system writes today, and the retired one.
    assert.equal(getTokenUsageCategory('memory'), 'memory');
    assert.equal(getTokenUsageCategory('fact'), 'memory');
    assert.equal(getTokenUsageCategory('ui_template'), 'variables');
    assert.equal(getTokenUsageCategory('ui_template_batch'), 'variables');
    assert.equal(getTokenUsageCategory('chat'), 'chat');
    assert.equal(getTokenUsageCategory('tool_continuation'), 'chat');
    assert.equal(getTokenUsageCategory('generation'), 'chat');
});

test('formatTokenUsageTime stays compact within the current year and leads with the year otherwise', () => {
    // Built from the test run's own year so the case never ages out.
    const year = new Date().getFullYear();
    assert.equal(formatTokenUsageTime(new Date(year, 11, 28, 15, 4)), '12/28 15:04');
    // Midnight must not print as 24:xx (hour12: false means h24 on some ICU builds).
    assert.equal(formatTokenUsageTime(new Date(year, 0, 5, 0, 5)), '01/05 00:05');
    assert.equal(formatTokenUsageTime(new Date(year - 1, 0, 5, 9, 7)), `${year - 1}/01/05 09:07`);
});

test('regex escaping and code block stripping', () => {
    assert.equal(escapeRegexText('a.b*c'), 'a\\.b\\*c');
    assert.equal(escapeRegexText(null), '');
    assert.equal(stripCodeBlocksForToolDetection('before ```js\ncode()\n``` after'), 'before  after');
    assert.equal(stripCodeBlocksForToolDetection('~~~py\ncode\n~~~ x'), ' x');
});

test('removeActiveToolCallRawsFromText honours explicit indices and falls back to indexOf', () => {
    const text = 'AAA BBB CCC';
    assert.equal(
        removeActiveToolCallRawsFromText(text, [{ raw: 'BBB', index: 0 }]),
        ' BBB CCC',
        'explicit index 0 removes the prefix by length, not the first occurrence of raw'
    );
    assert.equal(
        removeActiveToolCallRawsFromText(text, [{ raw: 'BBB' }]),
        'AAA  CCC',
        'without an index the raw text is matched'
    );
});

test('normalizeTavilyExtractUrl trims trailing punctuation and rejects non-http schemes', () => {
    assert.equal(normalizeTavilyExtractUrl('www.example.com。'), 'https://www.example.com/');
    // Trailing ')' is treated as sentence punctuation and stripped.
    assert.equal(normalizeTavilyExtractUrl('https://example.com/a(b)'), 'https://example.com/a(b');
    assert.equal(normalizeTavilyExtractUrl('ftp://example.com'), '');
    assert.equal(normalizeTavilyExtractUrl('not a url'), '');
    assert.equal(normalizeTavilyExtractUrl(''), '');
});

test('runWithConcurrency keeps result order and respects the worker limit', async () => {
    let active = 0;
    let maxActive = 0;
    const result = await runWithConcurrency([40, 10, 30, 20], 2, async (value) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setTimeout(resolve, value));
        active -= 1;
        return value * 2;
    });
    assert.deepEqual(result, [80, 20, 60, 40]);
    assert.ok(maxActive <= 2, `concurrency must not exceed limit (was ${maxActive})`);
});

test('collapseNativeReasoning only auto-closes unseen assistant reasoning', () => {
    const message = { role: 'assistant', reasoning: ' thinking ', isReasoningOpen: true };
    collapseNativeReasoning(message);
    assert.equal(message.isReasoningOpen, false);
    assert.equal(message.isReasoningAutoCollapsed, true);
    // User-toggled or already-collapsed messages are left alone.
    const toggled = { role: 'assistant', reasoning: 'x', isReasoningUserToggled: true, isReasoningOpen: true };
    collapseNativeReasoning(toggled);
    assert.equal(toggled.isReasoningOpen, true);
});

test('throwApiError marks the error as an API error', () => {
    assert.throws(() => throwApiError('boom'), (error) => error.isApiError === true && error.message === 'boom');
});

test('stringifyErrorDetail and stringifyUiSchema handle primitives and objects', () => {
    assert.equal(stringifyErrorDetail(null), '');
    assert.equal(stringifyErrorDetail('plain'), 'plain');
    assert.equal(stringifyErrorDetail({ a: 1 }), '{\n  "a": 1\n}');
    assert.equal(stringifyUiSchema(undefined), '');
    assert.equal(stringifyUiSchema('raw'), 'raw');
    assert.equal(stringifyUiSchema({ b: 2 }), '{\n  "b": 2\n}');
});

test('readUsageNumber returns the first finite non-negative rounded value', () => {
    assert.equal(readUsageNumber('12.6', 5), 13);
    assert.equal(readUsageNumber(undefined, -1, 3), 3);
    assert.equal(readUsageNumber('x'), null);
});

test('readUsageNumber skips null, undefined and the empty string instead of reading them as zero', () => {
    // Number(null) and Number('') are 0; a count the provider left empty is
    // "not reported", so it must not come back as a reported zero.
    assert.equal(readUsageNumber(null), null);
    assert.equal(readUsageNumber(''), null);
    assert.equal(readUsageNumber(undefined), null);
    assert.equal(readUsageNumber(null, '', undefined, 7), 7);
    // a real zero is still a zero
    assert.equal(readUsageNumber(0), 0);
    assert.equal(readUsageNumber('0'), 0);
});

// --- normalizeApiUsage (moved from app.mjs, arch slimming B2) ---

const NO_USAGE = {
    inputTokens: null, outputTokens: null, totalTokens: null, cacheReadTokens: null,
    cacheWriteTokens: 0, reasoningTokens: null, reported: false
};

test('normalizeApiUsage: no usage object reports nothing', () => {
    assert.deepEqual(normalizeApiUsage(undefined), NO_USAGE);
    assert.deepEqual(normalizeApiUsage(null), NO_USAGE);
    assert.deepEqual(normalizeApiUsage({}), NO_USAGE);
    assert.deepEqual(normalizeApiUsage('not an object'), NO_USAGE);
});

test('normalizeApiUsage: reads the OpenAI field names', () => {
    assert.deepEqual(normalizeApiUsage({
        prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
        prompt_tokens_details: { cached_tokens: 40 },
        completion_tokens_details: { reasoning_tokens: 7 }
    }), {
        inputTokens: 100, outputTokens: 20, totalTokens: 120, cacheReadTokens: 40,
        cacheWriteTokens: 0, reasoningTokens: 7, reported: true
    });
});

test('normalizeApiUsage: reads the Anthropic field names and rebuilds the input from its parts', () => {
    // Anthropic reports input_tokens without the cache reads and writes.
    const usage = normalizeApiUsage({
        input_tokens: 100, output_tokens: 20,
        cache_read_input_tokens: 40, cache_creation_input_tokens: 10
    });
    assert.equal(usage.inputTokens, 150);
    assert.equal(usage.cacheReadTokens, 40);
    assert.equal(usage.cacheWriteTokens, 10);
    assert.equal(usage.totalTokens, 170, 'total is input plus output when not reported');
});

test('normalizeApiUsage: reads the Gemini field names', () => {
    const usage = normalizeApiUsage({
        promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120, thoughtsTokenCount: 5
    });
    assert.deepEqual(usage, {
        inputTokens: 100, outputTokens: 20, totalTokens: 120, cacheReadTokens: null,
        cacheWriteTokens: 0, reasoningTokens: 5, reported: true
    });
});

test('normalizeApiUsage: the prompt count wins over a native input count', () => {
    assert.equal(normalizeApiUsage({ prompt_tokens: 100, input_tokens: 900 }).inputTokens, 100);
});

test('normalizeApiUsage: the cache counts are read from every spelling', () => {
    const spellings = [
        [{ prompt_tokens_details: { cached_tokens: 1 } }, 1],
        [{ prompt_tokens_details: { cache_read_tokens: 2 } }, 2],
        [{ cache_read_input_tokens: 3 }, 3],
        [{ cache_read_tokens: 4 }, 4],
        [{ cachedContentTokenCount: 5 }, 5],
        [{ cached_content_token_count: 6 }, 6]
    ];
    for (const [usage, expected] of spellings) {
        assert.equal(normalizeApiUsage(usage).cacheReadTokens, expected, JSON.stringify(usage));
    }
});

test('normalizeApiUsage: the cache write count is read from every spelling', () => {
    const spellings = [
        [{ prompt_tokens_details: { cache_creation_tokens: 1 } }, 1],
        [{ prompt_tokens_details: { cache_write_tokens: 2 } }, 2],
        [{ cache_creation_input_tokens: 3 }, 3],
        [{ cache_creation_tokens: 4 }, 4],
        [{ cache_write_input_tokens: 5 }, 5],
        [{ cache_write_tokens: 6 }, 6]
    ];
    for (const [usage, expected] of spellings) {
        assert.equal(normalizeApiUsage(usage).cacheWriteTokens, expected, JSON.stringify(usage));
    }
});

test('normalizeApiUsage: the total is computed from input and output when it is not reported', () => {
    assert.equal(normalizeApiUsage({ prompt_tokens: 100, completion_tokens: 20 }).totalTokens, 120);
    assert.equal(normalizeApiUsage({ prompt_tokens: 100 }).totalTokens, 100);
    assert.equal(normalizeApiUsage({ completion_tokens: 20 }).totalTokens, 20);
});

test('normalizeApiUsage: a reported total is kept even when it disagrees with the parts', () => {
    assert.equal(normalizeApiUsage({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 999 }).totalTokens, 999);
});

test('normalizeApiUsage: a cache count alone counts as a report but does not make an input count', () => {
    // The input is rebuilt from cache counts only when a native input_tokens
    // is there to add them to.
    const usage = normalizeApiUsage({ cache_read_input_tokens: 10 });
    assert.equal(usage.reported, true);
    assert.equal(usage.inputTokens, null);
});

test('normalizeApiUsage: counts are rounded and non-numeric or negative counts read as missing', () => {
    const usage = normalizeApiUsage({ prompt_tokens: 100.4, completion_tokens: -5, total_tokens: 'abc' });
    assert.equal(usage.inputTokens, 100);
    assert.equal(usage.outputTokens, null);
    assert.equal(usage.totalTokens, 100);
});

test('normalizeApiUsage: a count the provider left empty reads as not reported, not as zero', () => {
    // Some gateways send "cached_tokens": null. Reading that as 0 made the
    // request count as a reported cache miss in the adaptive cache tier.
    const usage = normalizeApiUsage({ prompt_tokens: null, completion_tokens: 5 });
    assert.equal(usage.inputTokens, null);
    assert.equal(usage.outputTokens, 5);
    assert.equal(usage.reported, true);
});

test('normalizeApiUsage: a null cache count alone is not a report', () => {
    const usage = normalizeApiUsage({ prompt_tokens_details: { cached_tokens: null }, total_tokens: null });
    assert.equal(usage.cacheReadTokens, null);
    assert.equal(usage.totalTokens, null);
    assert.equal(usage.reported, false);
});

test('normalizeApiUsage: a null cache count next to reported tokens stays null', () => {
    const usage = normalizeApiUsage({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: null } });
    assert.equal(usage.inputTokens, 100);
    assert.equal(usage.cacheReadTokens, null);
});

test('normalizeApiUsage: an empty string reads as not reported and the next spelling is tried', () => {
    const usage = normalizeApiUsage({ prompt_tokens: '', promptTokenCount: 100 });
    assert.equal(usage.inputTokens, 100);
    assert.equal(normalizeApiUsage({ prompt_tokens: '' }).reported, false);
});

test('normalizeApiUsage: the output count is read from every spelling', () => {
    const spellings = ['completion_tokens', 'output_tokens', 'candidatesTokenCount', 'outputTokenCount'];
    for (const field of spellings) {
        assert.equal(normalizeApiUsage({ [field]: 20 }).outputTokens, 20, field);
    }
});

test('normalizeApiUsage: the reasoning count is read from the details object or the top level', () => {
    assert.equal(normalizeApiUsage({ completion_tokens_details: { reasoning_tokens: 7 } }).reasoningTokens, 7);
    assert.equal(normalizeApiUsage({ output_tokens_details: { reasoning_tokens: 7 } }).reasoningTokens, 7);
    assert.equal(normalizeApiUsage({ reasoning_tokens: 7 }).reasoningTokens, 7);
    assert.equal(normalizeApiUsage({ thoughtsTokenCount: 7 }).reasoningTokens, 7);
});

test('debounce coalesces bursts into a single trailing call', async () => {
    let calls = 0;
    let lastArg = null;
    const debounced = debounce((value) => { calls += 1; lastArg = value; }, 30);
    debounced('a');
    debounced('b');
    await new Promise(resolve => setTimeout(resolve, 10));
    debounced('c');
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(calls, 1);
    assert.equal(lastArg, 'c');
});

test('debounce flush runs a pending invocation immediately and no-ops when idle', async () => {
    let calls = 0;
    let lastArg = null;
    const debounced = debounce((value) => { calls += 1; lastArg = value; return `saved:${value}`; }, 30);
    assert.equal(debounced.flush(), undefined, 'flush with nothing pending does nothing');
    debounced('a');
    debounced('b');
    assert.equal(debounced.flush(), 'saved:b', 'flush fires the pending call with the latest args and returns its result');
    assert.equal(calls, 1);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(calls, 1, 'the cancelled timer never fires after a flush');
    assert.equal(lastArg, 'b');
    // Normal debouncing keeps working after a flush.
    debounced('c');
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(calls, 2);
    assert.equal(lastArg, 'c');
});

test('buildKeywordToolSnippet keeps short text and slices long text around the first match', () => {
    const short = 'short text';
    assert.equal(buildKeywordToolSnippet(short, ['short']), short);
    const long = `${'x'.repeat(500)}needle${'y'.repeat(1500)}`;
    const snippet = buildKeywordToolSnippet(long, ['needle']);
    assert.ok(snippet.startsWith('...'));
    assert.ok(snippet.endsWith('...'));
    assert.ok(snippet.includes('needle'));
    assert.ok(snippet.length < long.length);
});

test('stripUiTemplateContextInjection removes complete and unterminated state blocks', () => {
    const text = 'head<ui_template_state_context>secret</ui_template_state_context>tail';
    assert.equal(stripUiTemplateContextInjection(text), 'headtail');
    assert.equal(stripUiTemplateContextInjection('head<ui_template_state_context>truncated'), 'head');
});
