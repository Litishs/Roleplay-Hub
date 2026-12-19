// Runtime (ESM import) tests for src/modules/active-tools-definitions.mjs.
// The module holds the active-tool type constants, the Chinese prompt copy and
// the normalizers for tool definitions (moved verbatim out of app.mjs setup()
// in architecture slimming B1a). The text contracts pin the source text; these
// tests pin what the exports actually return. Every export is pure, so nothing
// here needs network, timers or randomness — the one generated value (the id
// of a custom tool) is asserted by shape.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    ACTIVE_TOOL_MEMORY_TYPE,
    ACTIVE_TOOL_KEYWORD_TYPE,
    ACTIVE_TOOL_WEB_TYPE,
    ACTIVE_TOOL_MIN_RESULT_COUNT,
    ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
    ACTIVE_TOOL_MAX_RESULT_COUNT,
    ACTIVE_TOOL_RESULT_COUNT_VERSION,
    ACTIVE_TOOL_AGGRESSIVENESS_FORCE,
    ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE,
    ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE,
    ACTIVE_TOOL_AGGRESSIVENESS_VERSION,
    ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS,
    ACTIVE_TOOL_REMINDERS,
    normalizeActiveToolAggressiveness,
    ACTIVE_TOOL_DEFAULT_DESCRIPTION,
    ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION,
    ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION,
    ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION,
    ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION,
    ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION,
    ACTIVE_TOOL_TAVILY_ENDPOINT,
    ACTIVE_TOOL_TAVILY_EXTRACT_ENDPOINT,
    ACTIVE_TOOL_TAVILY_SEARCH_DEPTH,
    ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS,
    createDefaultActiveTool,
    createDefaultGrepTool,
    createDefaultWebTool,
    getDefaultActiveToolDefinitions,
    normalizeActiveToolCallName,
    normalizeActiveToolBaseCallName,
    getActiveToolResultCountMin,
    getActiveToolResultCountMax,
    normalizeActiveTool,
    isMemoryActiveTool,
    isKeywordActiveTool,
    isWebActiveTool,
    isPluginActiveTool,
    getActiveToolDisplayDescription,
    getActiveToolCallLabels
} from '../src/modules/active-tools-definitions.mjs';

// A recognized default tool is rebuilt from its factory output; only the
// enabled flag differs, because a missing flag means true.
const normalizedDefault = (factory, extra = {}) => ({ ...factory(), enabled: true, ...extra });
// A custom tool: its id and call name match none of the built-in definitions.
const customTool = (extra = {}) => ({ id: 'custom-1', callName: 'tool_custom', ...extra });
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// ---- Type constants ----

test('ACTIVE_TOOL_MEMORY_TYPE: is the memory ledger tool type', () => {
    assert.equal(ACTIVE_TOOL_MEMORY_TYPE, 'memory_ledger');
    assert.equal(createDefaultActiveTool().type, ACTIVE_TOOL_MEMORY_TYPE);
});

test('ACTIVE_TOOL_KEYWORD_TYPE: is the keyword tool type', () => {
    assert.equal(ACTIVE_TOOL_KEYWORD_TYPE, 'keyword_dialogue');
    assert.equal(createDefaultGrepTool().type, ACTIVE_TOOL_KEYWORD_TYPE);
});

test('ACTIVE_TOOL_WEB_TYPE: is the web tool type', () => {
    assert.equal(ACTIVE_TOOL_WEB_TYPE, 'web_search');
    assert.equal(createDefaultWebTool().type, ACTIVE_TOOL_WEB_TYPE);
});

// ---- Result count constants ----

test('ACTIVE_TOOL_MIN_RESULT_COUNT: is the lower clamp bound', () => {
    assert.equal(ACTIVE_TOOL_MIN_RESULT_COUNT, 5);
});

test('ACTIVE_TOOL_DEFAULT_RESULT_COUNT: is the count every default tool ships with', () => {
    assert.equal(ACTIVE_TOOL_DEFAULT_RESULT_COUNT, 5);
    for (const tool of getDefaultActiveToolDefinitions()) {
        assert.equal(tool.resultCount, ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
    }
});

test('ACTIVE_TOOL_MAX_RESULT_COUNT: is the upper clamp bound', () => {
    assert.equal(ACTIVE_TOOL_MAX_RESULT_COUNT, 10);
    assert.ok(ACTIVE_TOOL_MAX_RESULT_COUNT > ACTIVE_TOOL_MIN_RESULT_COUNT);
});

test('ACTIVE_TOOL_RESULT_COUNT_VERSION: is stamped on every normalized tool', () => {
    assert.equal(ACTIVE_TOOL_RESULT_COUNT_VERSION, 4);
    assert.equal(normalizeActiveTool(customTool({ resultCountVersion: 1 })).resultCountVersion, ACTIVE_TOOL_RESULT_COUNT_VERSION);
});

// ---- Aggressiveness ----

test('ACTIVE_TOOL_AGGRESSIVENESS_FORCE: is the first option value', () => {
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_FORCE, 'force');
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS[0].value, ACTIVE_TOOL_AGGRESSIVENESS_FORCE);
});

test('ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE: is the second option value', () => {
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE, 'active');
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS[1].value, ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE);
});

test('ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE: is the third option value and the fallback', () => {
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE, 'adaptive');
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS[2].value, ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE);
    assert.equal(normalizeActiveToolAggressiveness(''), ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE);
});

test('ACTIVE_TOOL_AGGRESSIVENESS_VERSION: is the current aggressiveness schema version', () => {
    assert.equal(ACTIVE_TOOL_AGGRESSIVENESS_VERSION, 2);
});

test('ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS: is a frozen list of value/label pairs', () => {
    assert.ok(Object.isFrozen(ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS));
    assert.deepEqual(ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS, [
        { value: 'force', label: '强制' },
        { value: 'active', label: '积极' },
        { value: 'adaptive', label: '自适应' }
    ]);
});

test('ACTIVE_TOOL_REMINDERS: is frozen and keyed by the option values', () => {
    assert.ok(Object.isFrozen(ACTIVE_TOOL_REMINDERS));
    assert.deepEqual(Object.keys(ACTIVE_TOOL_REMINDERS), ['force', 'active', 'adaptive']);
    assert.equal(ACTIVE_TOOL_REMINDERS.unknown, undefined);
});

test('ACTIVE_TOOL_REMINDERS: force requires a tool call before the reply', () => {
    const reminder = ACTIVE_TOOL_REMINDERS[ACTIVE_TOOL_AGGRESSIVENESS_FORCE];
    assert.ok(reminder.startsWith('正式回复前必须先调用至少 1 个最相关工具'));
    assert.ok(reminder.includes('<active_tool_results>'));
});

test('ACTIVE_TOOL_REMINDERS: active prefers a tool call when the context is unclear', () => {
    const reminder = ACTIVE_TOOL_REMINDERS[ACTIVE_TOOL_AGGRESSIVENESS_ACTIVE];
    assert.ok(reminder.startsWith('积极补全不确定信息'));
    assert.ok(reminder.includes('上下文完全足够时可直接回复'));
});

test('ACTIVE_TOOL_REMINDERS: adaptive allows a direct reply once the context is enough', () => {
    const reminder = ACTIVE_TOOL_REMINDERS[ACTIVE_TOOL_AGGRESSIVENESS_ADAPTIVE];
    assert.ok(reminder.startsWith('上下文足够时直接回复'));
    assert.ok(reminder.includes('再调用工具'));
});

test('ACTIVE_TOOL_REMINDERS: holds one distinct non-empty reminder per option', () => {
    const reminders = ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS.map(option => ACTIVE_TOOL_REMINDERS[option.value]);
    assert.deepEqual(reminders, Object.values(ACTIVE_TOOL_REMINDERS));
    for (const reminder of reminders) assert.ok(reminder.length > 0);
    assert.equal(new Set(reminders).size, ACTIVE_TOOL_AGGRESSIVENESS_OPTIONS.length);
});

test('normalizeActiveToolAggressiveness: passes option values through unchanged', () => {
    assert.equal(normalizeActiveToolAggressiveness('force'), 'force');
    assert.equal(normalizeActiveToolAggressiveness('active'), 'active');
    assert.equal(normalizeActiveToolAggressiveness('adaptive'), 'adaptive');
});

test('normalizeActiveToolAggressiveness: falls back to adaptive for missing input', () => {
    assert.equal(normalizeActiveToolAggressiveness(undefined), 'adaptive');
    assert.equal(normalizeActiveToolAggressiveness(null), 'adaptive');
    assert.equal(normalizeActiveToolAggressiveness(''), 'adaptive');
});

test('normalizeActiveToolAggressiveness: rejects unknown strings', () => {
    assert.equal(normalizeActiveToolAggressiveness('FORCE'), 'adaptive', 'matching is exact, not case-insensitive');
    assert.equal(normalizeActiveToolAggressiveness(' adaptive '), 'adaptive', 'input is not trimmed');
    assert.equal(normalizeActiveToolAggressiveness('aggressive'), 'adaptive');
    assert.equal(normalizeActiveToolAggressiveness('强制'), 'adaptive', 'a label is not a value');
});

test('normalizeActiveToolAggressiveness: rejects non-string values', () => {
    assert.equal(normalizeActiveToolAggressiveness(0), 'adaptive');
    assert.equal(normalizeActiveToolAggressiveness(true), 'adaptive');
    assert.equal(normalizeActiveToolAggressiveness(['force']), 'adaptive', 'a wrapped value is not strict-equal to the option');
    assert.equal(normalizeActiveToolAggressiveness({ value: 'force' }), 'adaptive');
});

// ---- Prompt copy ----

test('ACTIVE_TOOL_DEFAULT_DESCRIPTION: teaches the memory_toc turn-range contract', () => {
    const opening = '当需要长期记忆、旧剧情、历史设定、过往关系、人物状态、物品来历或用户暗指内容时，'
        + '单独输出 <tool_memory_add:检索内容> 或 <tool_memory_cover:检索内容>。';
    assert.ok(ACTIVE_TOOL_DEFAULT_DESCRIPTION.startsWith(opening));
    assert.ok(ACTIVE_TOOL_DEFAULT_DESCRIPTION.includes('记忆目录（<memory_toc>）'));
    assert.ok(ACTIVE_TOOL_DEFAULT_DESCRIPTION.includes('轮次区间'));
    assert.ok(ACTIVE_TOOL_DEFAULT_DESCRIPTION.includes('条目编号'));
});

test('ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION: is a short user-facing summary', () => {
    assert.ok(ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION.startsWith('让角色在上下文信息不够明确时'));
    assert.ok(ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION.includes('记忆账本条目全文'));
});

test('ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION: opens with the grep call tags', () => {
    const opening = '当需要精准抓取当前对话历史里的原文内容时，'
        + '单独输出 <tool_grep_add:关键词> 或 <tool_grep_cover:关键词>。';
    assert.ok(ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION.startsWith(opening));
});

test('ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION: is a short user-facing summary', () => {
    assert.ok(ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION.startsWith('按关键词精准抓取当前对话历史里的原文片段'));
});

test('ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION: opens with the web call tags', () => {
    const opening = '当本地上下文、角色记忆、关键词检索都不足以确认作品设定、同人资料、冷门角色、现实最新信息或网页资料时，'
        + '单独输出 <tool_web_add:联网搜索内容或网页链接> 或 <tool_web_cover:联网搜索内容或网页链接>。';
    assert.ok(ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION.startsWith(opening));
});

test('ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION: mentions Tavily', () => {
    assert.ok(ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION.includes('Tavily'));
});

test('prompt descriptions: each teaches both call tags and the per-reply tag cap', () => {
    const pairs = [
        [createDefaultActiveTool(), ACTIVE_TOOL_DEFAULT_DESCRIPTION],
        [createDefaultGrepTool(), ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION],
        [createDefaultWebTool(), ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION]
    ];
    for (const [tool, description] of pairs) {
        const labels = getActiveToolCallLabels(tool);
        assert.ok(description.includes(`<${labels.add}:`), `${tool.id}: add tag`);
        assert.ok(description.includes(`<${labels.cover}:`), `${tool.id}: cover tag`);
        assert.ok(description.includes('单次回复最多 5 个工具标签'), `${tool.id}: tag cap`);
    }
});

test('display descriptions: each is a non-empty string shorter than its prompt description', () => {
    const pairs = [
        [ACTIVE_TOOL_DEFAULT_DESCRIPTION, ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION],
        [ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION, ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION],
        [ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION, ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION]
    ];
    for (const [prompt, display] of pairs) {
        assert.equal(typeof prompt, 'string');
        assert.ok(prompt.length > 0);
        assert.equal(typeof display, 'string');
        assert.ok(display.length > 0);
        assert.ok(display.length < prompt.length);
    }
});

// ---- Tavily constants ----

test('ACTIVE_TOOL_TAVILY_ENDPOINT: is the Tavily search URL', () => {
    assert.equal(ACTIVE_TOOL_TAVILY_ENDPOINT, 'https://api.tavily.com/search');
});

test('ACTIVE_TOOL_TAVILY_EXTRACT_ENDPOINT: is the Tavily extract URL', () => {
    assert.equal(ACTIVE_TOOL_TAVILY_EXTRACT_ENDPOINT, 'https://api.tavily.com/extract');
});

test('ACTIVE_TOOL_TAVILY_SEARCH_DEPTH: requests the advanced depth', () => {
    assert.equal(ACTIVE_TOOL_TAVILY_SEARCH_DEPTH, 'advanced');
});

test('ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS: is bound to the default result count', () => {
    assert.equal(ACTIVE_TOOL_TAVILY_EXTRACT_MAX_URLS, ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
});

// ---- Default tool factories ----

test('createDefaultActiveTool: returns a disabled memory ledger tool', () => {
    assert.deepEqual(createDefaultActiveTool(), {
        id: 'tool_memory',
        name: '记忆账本主动检索',
        enabled: false,
        type: ACTIVE_TOOL_MEMORY_TYPE,
        callName: 'tool_memory',
        resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
        resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
        description: ACTIVE_TOOL_DEFAULT_DESCRIPTION,
        displayDescription: ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION
    });
});

test('createDefaultGrepTool: returns a disabled keyword tool', () => {
    assert.deepEqual(createDefaultGrepTool(), {
        id: 'tool_grep',
        name: '关键词检索',
        enabled: false,
        type: ACTIVE_TOOL_KEYWORD_TYPE,
        callName: 'tool_grep',
        resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
        resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
        description: ACTIVE_TOOL_GREP_DEFAULT_DESCRIPTION,
        displayDescription: ACTIVE_TOOL_GREP_DEFAULT_DISPLAY_DESCRIPTION
    });
});

test('createDefaultWebTool: returns a disabled web tool with an empty api key', () => {
    assert.deepEqual(createDefaultWebTool(), {
        id: 'tool_web',
        name: 'Tavily 联网搜索',
        enabled: false,
        type: ACTIVE_TOOL_WEB_TYPE,
        callName: 'tool_web',
        resultCount: ACTIVE_TOOL_DEFAULT_RESULT_COUNT,
        resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
        description: ACTIVE_TOOL_WEB_DEFAULT_DESCRIPTION,
        displayDescription: ACTIVE_TOOL_WEB_DEFAULT_DISPLAY_DESCRIPTION,
        tavilyApiKey: ''
    });
});

test('default factories: return a fresh object on every call', () => {
    for (const factory of [createDefaultActiveTool, createDefaultGrepTool, createDefaultWebTool]) {
        const pristineId = factory().id;
        const first = factory();
        first.enabled = true;
        first.id = 'mutated';
        const second = factory();
        assert.equal(second.id, pristineId);
        assert.equal(second.enabled, false);
    }
});

test('getDefaultActiveToolDefinitions: returns the memory, grep and web tools in order', () => {
    assert.deepEqual(getDefaultActiveToolDefinitions(), [createDefaultActiveTool(), createDefaultGrepTool(), createDefaultWebTool()]);
    assert.deepEqual(getDefaultActiveToolDefinitions().map(tool => tool.callName), ['tool_memory', 'tool_grep', 'tool_web']);
});

test('getDefaultActiveToolDefinitions: returns a fresh array on every call', () => {
    const first = getDefaultActiveToolDefinitions();
    first.pop();
    first[0].enabled = true;
    const second = getDefaultActiveToolDefinitions();
    assert.equal(second.length, 3);
    assert.equal(second[0].enabled, false);
});

// ---- Call name normalizers ----

test('normalizeActiveToolCallName: returns a plain call name unchanged and trimmed', () => {
    assert.equal(normalizeActiveToolCallName('tool_weather'), 'tool_weather');
    assert.equal(normalizeActiveToolCallName('  tool_foo\t'), 'tool_foo');
});

test('normalizeActiveToolCallName: falls back to tool_memory for empty input', () => {
    assert.equal(normalizeActiveToolCallName(undefined), 'tool_memory');
    assert.equal(normalizeActiveToolCallName(null), 'tool_memory');
    assert.equal(normalizeActiveToolCallName(''), 'tool_memory');
    assert.equal(normalizeActiveToolCallName('   '), 'tool_memory');
});

test('normalizeActiveToolCallName: extracts the name from a tool tag', () => {
    assert.equal(normalizeActiveToolCallName('<tool_memory_add:检索内容>'), 'tool_memory_add');
    assert.equal(normalizeActiveToolCallName('< tool_foo :bar>'), 'tool_foo');
});

test('normalizeActiveToolCallName: strips brackets and colons from untagged input', () => {
    assert.equal(normalizeActiveToolCallName('tool_memory_add:检索内容'), 'tool_memory_add检索内容');
    assert.equal(normalizeActiveToolCallName('tool_a：查询'), 'tool_a查询');
    assert.equal(normalizeActiveToolCallName('tool<add>'), 'tooladd');
    assert.equal(normalizeActiveToolCallName('<tool>'), 'tool');
});

test('normalizeActiveToolCallName: replaces whitespace runs with underscores', () => {
    assert.equal(normalizeActiveToolCallName('my  tool'), 'my_tool');
    assert.equal(normalizeActiveToolCallName('my\ttool name'), 'my_tool_name');
});

test('normalizeActiveToolCallName: coerces non-string input through String()', () => {
    assert.equal(normalizeActiveToolCallName(123), '123');
    assert.equal(normalizeActiveToolCallName({}), '[object_Object]');
    assert.equal(normalizeActiveToolCallName(0), 'tool_memory', 'a falsy value takes the empty path');
    assert.equal(normalizeActiveToolCallName(false), 'tool_memory');
});

test('normalizeActiveToolBaseCallName: strips the add and cover suffixes', () => {
    assert.equal(normalizeActiveToolBaseCallName('tool_memory_add'), 'tool_memory');
    assert.equal(normalizeActiveToolBaseCallName('tool_memory_cover'), 'tool_memory');
});

test('normalizeActiveToolBaseCallName: strips the suffix case-insensitively', () => {
    assert.equal(normalizeActiveToolBaseCallName('tool_memory_ADD'), 'tool_memory');
    assert.equal(normalizeActiveToolBaseCallName('Tool_Memory_Cover'), 'Tool_Memory', 'the base name keeps its own casing');
});

test('normalizeActiveToolBaseCallName: accepts a full tool tag', () => {
    assert.equal(normalizeActiveToolBaseCallName('<tool_grep_add:关键词>'), 'tool_grep');
});

test('normalizeActiveToolBaseCallName: leaves names without a trailing suffix alone', () => {
    assert.equal(normalizeActiveToolBaseCallName('tool_memory'), 'tool_memory');
    assert.equal(normalizeActiveToolBaseCallName('tool_memory_add_extra'), 'tool_memory_add_extra');
    assert.equal(normalizeActiveToolBaseCallName('tool_memory_addcover'), 'tool_memory_addcover');
});

test('normalizeActiveToolBaseCallName: falls back to tool_memory for empty input', () => {
    assert.equal(normalizeActiveToolBaseCallName(undefined), 'tool_memory');
    assert.equal(normalizeActiveToolBaseCallName(''), 'tool_memory');
});

// ---- Result count bounds ----

test('getActiveToolResultCountMin: returns the lower bound and ignores its argument', () => {
    assert.equal(getActiveToolResultCountMin(), ACTIVE_TOOL_MIN_RESULT_COUNT);
    assert.equal(getActiveToolResultCountMin({ type: ACTIVE_TOOL_WEB_TYPE }), ACTIVE_TOOL_MIN_RESULT_COUNT);
    assert.equal(getActiveToolResultCountMin(undefined), ACTIVE_TOOL_MIN_RESULT_COUNT);
});

test('getActiveToolResultCountMax: returns the upper bound and ignores its argument', () => {
    assert.equal(getActiveToolResultCountMax(), ACTIVE_TOOL_MAX_RESULT_COUNT);
    assert.equal(getActiveToolResultCountMax({ type: ACTIVE_TOOL_WEB_TYPE }), ACTIVE_TOOL_MAX_RESULT_COUNT);
    assert.equal(getActiveToolResultCountMax(undefined), ACTIVE_TOOL_MAX_RESULT_COUNT);
});

// ---- normalizeActiveTool: input shape ----

test('normalizeActiveTool: fills defaults for a minimal definition', () => {
    const expected = normalizedDefault(createDefaultActiveTool);
    assert.deepEqual(normalizeActiveTool(), expected);
    assert.deepEqual(normalizeActiveTool({}), expected);
});

test('normalizeActiveTool: an undefined entry reads as the default memory tool', () => {
    assert.deepEqual(normalizeActiveTool(), normalizedDefault(createDefaultActiveTool));
});

test('normalizeActiveTool: returns null for null and other non-object entries', () => {
    // normalizeActiveTools filters these out. Until 2026-12-19 null threw and
    // took the whole stored list down; the primitives came back as a memory tool.
    for (const input of [null, '', 0, 7, true]) {
        assert.equal(normalizeActiveTool(input), null, `input ${String(input)}`);
    }
});

test('normalizeActiveTool: enables a tool unless enabled is literally false', () => {
    assert.equal(normalizeActiveTool({ callName: 'tool_grep' }).enabled, true, 'a missing flag means enabled');
    assert.equal(normalizeActiveTool({ callName: 'tool_grep', enabled: 'false' }).enabled, true, 'only the boolean false disables');
    assert.equal(normalizeActiveTool({ callName: 'tool_grep', enabled: false }).enabled, false);
    assert.deepEqual(normalizeActiveTool(createDefaultGrepTool()), createDefaultGrepTool(), 'an explicit false survives');
});

// ---- normalizeActiveTool: default tools ----

test('normalizeActiveTool: recognizes the default memory tool by id or call name', () => {
    const expected = normalizedDefault(createDefaultActiveTool);
    assert.deepEqual(normalizeActiveTool({ id: 'tool_memory' }), expected);
    assert.deepEqual(normalizeActiveTool({ callName: 'tool_memory_cover' }), expected);
});

test('normalizeActiveTool: recognizes the default grep tool by its call name', () => {
    const expected = normalizedDefault(createDefaultGrepTool);
    assert.deepEqual(normalizeActiveTool({ callName: 'tool_grep' }), expected);
    assert.deepEqual(normalizeActiveTool({ id: 'legacy-grep', callName: 'tool_grep_add' }), expected, 'a foreign id is replaced by the default id');
});

test('normalizeActiveTool: recognizes the default web tool by id', () => {
    assert.deepEqual(normalizeActiveTool({ id: 'tool_web' }), normalizedDefault(createDefaultWebTool));
});

test('normalizeActiveTool: discards edits to the canonical fields of a default tool', () => {
    const normalized = normalizeActiveTool({
        id: 'tool_memory',
        name: '改名',
        type: 'custom',
        callName: 'tool_memory',
        description: '自定义',
        displayDescription: '自定义说明',
        enabled: false,
        resultCount: 8
    });
    assert.deepEqual(normalized, normalizedDefault(createDefaultActiveTool, { enabled: false, resultCount: 8 }));
});

test('normalizeActiveTool: an id names its default tool even without a call name', () => {
    // Until 2026-12-19 the lookup ran in one pass and the memory definition
    // won through the call-name fallback before the grep id was reached.
    assert.deepEqual(normalizeActiveTool({ id: 'tool_grep', type: ACTIVE_TOOL_KEYWORD_TYPE }), normalizedDefault(createDefaultGrepTool));
    assert.deepEqual(normalizeActiveTool({ id: 'tool_web' }), normalizedDefault(createDefaultWebTool));
});

test('normalizeActiveTool: the id wins over a conflicting call name', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_grep', callName: 'tool_memory' }).id, 'tool_grep');
    assert.equal(normalizeActiveTool({ id: 'tool_memory', callName: 'tool_grep' }).id, 'tool_memory');
    // A custom id gives way to the call name.
    assert.equal(normalizeActiveTool({ id: 'custom-1', callName: 'tool_grep' }).id, 'tool_grep');
});

// ---- normalizeActiveTool: custom tools ----

test('normalizeActiveTool: keeps the own fields of a custom tool, trimmed', () => {
    assert.deepEqual(
        normalizeActiveTool({
            id: 'custom-1',
            name: ' 天气查询 ',
            enabled: false,
            type: 'custom',
            callName: '<weather_add:城市>',
            resultCount: 8,
            description: ' 查询天气 ',
            displayDescription: ' 查天气 '
        }),
        {
            id: 'custom-1',
            name: '天气查询',
            enabled: false,
            type: 'custom',
            callName: 'weather',
            resultCount: 8,
            resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION,
            description: '查询天气',
            displayDescription: '查天气'
        }
    );
});

test('normalizeActiveTool: generates a UUID-shaped id for a custom tool without one', () => {
    assert.match(normalizeActiveTool({ callName: 'tool_custom' }).id, UUID_SHAPE);
});

test('normalizeActiveTool: fills a custom tool with the memory type and the default copy', () => {
    const normalized = normalizeActiveTool(customTool());
    assert.equal(normalized.type, ACTIVE_TOOL_MEMORY_TYPE);
    assert.equal(normalized.name, createDefaultActiveTool().name);
    assert.equal(normalized.description, ACTIVE_TOOL_DEFAULT_DESCRIPTION);
    assert.equal(normalized.displayDescription, ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION);
});

test('normalizeActiveTool: replaces blank custom copy with the default copy', () => {
    // Whitespace-only values: they survive the "|| fallback" pick and are
    // caught by the check after trimming.
    const normalized = normalizeActiveTool(customTool({ name: '   ', description: '   ', displayDescription: '   ' }));
    assert.equal(normalized.name, createDefaultActiveTool().name);
    assert.equal(normalized.description, ACTIVE_TOOL_DEFAULT_DESCRIPTION);
    assert.equal(normalized.displayDescription, ACTIVE_TOOL_DEFAULT_DISPLAY_DESCRIPTION);
});

test('normalizeActiveTool: returns a fixed key set and drops unknown fields', () => {
    assert.deepEqual(Object.keys(normalizeActiveTool({ id: 'custom-1', type: 'plugin', callName: 'tool_demo', extra: 1 })), [
        'id', 'name', 'enabled', 'type', 'callName', 'resultCount', 'resultCountVersion', 'description', 'displayDescription'
    ]);
});

test('normalizeActiveTool: a plugin tool keeps its plugin id and is never taken for the legacy web tool', () => {
    // The pipeline dispatches a plugin call, and the host-tool filter tells it
    // apart from the built-ins, by pluginId. Until 2026-12-19 the normalizer
    // dropped the id, so a contributed tool came back as a plain custom tool.
    const normalized = normalizeActiveTool({
        id: 'tool_semantic', type: 'plugin', pluginId: 'semantic', callName: 'tool_semantic',
        name: 'Tavily 语义检索', description: 'd', displayDescription: 'dd'
    });
    assert.equal(normalized.pluginId, 'semantic');
    assert.equal(normalized.id, 'tool_semantic');
    assert.equal(normalized.type, 'plugin');
    assert.equal(normalized.callName, 'tool_semantic');
    assert.equal(isPluginActiveTool(normalized), true);
    // A plugin id on a tool that is not of the plugin type is not kept.
    assert.ok(!('pluginId' in normalizeActiveTool(customTool({ pluginId: 'orphan' }))));
});

test('normalizeActiveTool: falls back to callPattern when callName is missing', () => {
    assert.equal(normalizeActiveTool({ id: 'custom-1', callPattern: 'tool_pattern_add' }).callName, 'tool_pattern');
});

test('normalizeActiveTool: prefers callName over callPattern', () => {
    assert.equal(normalizeActiveTool({ id: 'custom-1', callName: 'tool_primary', callPattern: 'tool_pattern' }).callName, 'tool_primary');
});

// ---- normalizeActiveTool: result count ----

test('normalizeActiveTool: clamps resultCount to the min/max range', () => {
    assert.equal(normalizeActiveTool(customTool({ resultCount: 3 })).resultCount, ACTIVE_TOOL_MIN_RESULT_COUNT);
    assert.equal(normalizeActiveTool(customTool({ resultCount: -1 })).resultCount, ACTIVE_TOOL_MIN_RESULT_COUNT);
    assert.equal(normalizeActiveTool(customTool({ resultCount: null })).resultCount, ACTIVE_TOOL_MIN_RESULT_COUNT, 'Number(null) is 0');
    assert.equal(normalizeActiveTool(customTool({ resultCount: 100 })).resultCount, ACTIVE_TOOL_MAX_RESULT_COUNT);
    assert.equal(normalizeActiveTool(customTool({ resultCount: 7 })).resultCount, 7);
});

test('normalizeActiveTool: applies the same clamp to every tool kind', () => {
    const inputs = [{ callName: 'tool_memory' }, { callName: 'tool_grep' }, { callName: 'tool_web' }, customTool()];
    for (const input of inputs) {
        assert.equal(normalizeActiveTool({ ...input, resultCount: 100, resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION }).resultCount, ACTIVE_TOOL_MAX_RESULT_COUNT);
    }
});

test('normalizeActiveTool: rounds a fractional resultCount before clamping', () => {
    assert.equal(normalizeActiveTool(customTool({ resultCount: 6.5 })).resultCount, 7);
    assert.equal(normalizeActiveTool(customTool({ resultCount: 3.6 })).resultCount, ACTIVE_TOOL_MIN_RESULT_COUNT);
});

test('normalizeActiveTool: accepts a numeric string resultCount', () => {
    assert.equal(normalizeActiveTool(customTool({ resultCount: '7' })).resultCount, 7);
});

test('normalizeActiveTool: falls back to the default count for a non-numeric resultCount', () => {
    for (const resultCount of [undefined, 'abc', NaN, Infinity]) {
        assert.equal(normalizeActiveTool(customTool({ resultCount })).resultCount, ACTIVE_TOOL_DEFAULT_RESULT_COUNT, `resultCount ${String(resultCount)}`);
    }
});

test('normalizeActiveTool: resets an old default tool count of 10 to the default', () => {
    // A default memory/grep tool saved before the current resultCountVersion
    // (a missing version reads as 1) has a count of 10 folded onto the default.
    assert.equal(normalizeActiveTool({ id: 'tool_memory', resultCount: 10 }).resultCount, ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
    assert.equal(normalizeActiveTool({ id: 'tool_memory', resultCount: 10, resultCountVersion: 3 }).resultCount, ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
    assert.equal(normalizeActiveTool({ callName: 'tool_grep', resultCount: 10 }).resultCount, ACTIVE_TOOL_DEFAULT_RESULT_COUNT);
});

test('normalizeActiveTool: keeps an in-range count from an old default tool', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_memory', resultCount: 7 }).resultCount, 7);
});

test('normalizeActiveTool: keeps a count of 10 once resultCountVersion is current', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_memory', resultCount: 10, resultCountVersion: ACTIVE_TOOL_RESULT_COUNT_VERSION }).resultCount, 10);
});

test('normalizeActiveTool: exempts the web tool and custom tools from the old-count migration', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_web', resultCount: 10 }).resultCount, 10);
    assert.equal(normalizeActiveTool(customTool({ resultCount: 10 })).resultCount, 10);
});

// ---- normalizeActiveTool: removed world tools ----

test('normalizeActiveTool: returns null for a removed world tool id or call name', () => {
    const inputs = [
        { id: 'tool_world', callName: 'tool_world' },
        { id: 'custom-1', callName: 'tool_world_add' },
        { id: 'custom-1', callName: 'tool_world_list' },
        { id: 'custom-1', callPattern: 'tool_world_cover' },
        { id: 'tool_world_read', callName: 'tool_memory' },
        { id: 'tool_world_edit', callName: 'tool_custom' }
    ];
    for (const input of inputs) {
        assert.equal(normalizeActiveTool(input), null, JSON.stringify(input));
    }
});

test('normalizeActiveTool: returns null for every removed world tool name used as the id', () => {
    // Call names fold onto their base before the list is checked, so the
    // suffixed entries of the list only ever match through the id.
    for (const id of ['tool_world', 'tool_world_add', 'tool_world_cover', 'tool_world_list', 'tool_world_read', 'tool_world_edit']) {
        assert.equal(normalizeActiveTool({ id, callName: 'tool_custom' }), null, id);
    }
});

test('normalizeActiveTool: returns null for the legacy world_info types', () => {
    for (const type of ['world_info', 'world_info_list', 'world_info_read', 'world_info_edit']) {
        assert.equal(normalizeActiveTool(customTool({ type })), null, type);
    }
});

test('normalizeActiveTool: only removes exact world tool names', () => {
    assert.equal(normalizeActiveTool({ id: 'custom-1', callName: 'tool_worldwide' }).callName, 'tool_worldwide');
});

test('normalizeActiveTool: removes a world tool before the web detection runs', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_web', callName: 'tool_web', type: 'world_info' }), null);
});

// ---- normalizeActiveTool: legacy web tools ----

test('normalizeActiveTool: canonicalizes legacy web tools into the default web tool', () => {
    const inputs = [
        { callName: 'tool_web' },
        { callName: 'tool_web_cover' },
        { type: 'web_search', callName: 'tool_custom' },
        { type: 'tavily', callName: 'tool_custom' },
        { type: 'tavily_search', callName: 'tool_custom' },
        { id: 'tool_web', callName: 'tool_custom' },
        { id: 'tool_web_add', callName: 'tool_custom' },
        { id: 'tool_web_cover', callName: 'tool_custom' },
        { name: 'Tavily 备用', callName: 'tool_custom' },
        { name: 'tavily', callName: 'tool_custom' },
        { name: '我的联网搜索', callName: 'tool_custom' }
    ];
    for (const input of inputs) {
        assert.deepEqual(
            normalizeActiveTool({ ...input, tavilyApiKey: 'k-legacy' }),
            normalizedDefault(createDefaultWebTool, { tavilyApiKey: 'k-legacy' }),
            JSON.stringify(input)
        );
    }
});

test('normalizeActiveTool: reads the web api key from tavilyApiKey or the legacy apiKey alias', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_web', tavilyApiKey: ' k-1 ' }).tavilyApiKey, 'k-1', 'the key is trimmed');
    assert.equal(normalizeActiveTool({ id: 'tool_web', apiKey: 'k-2' }).tavilyApiKey, 'k-2');
    assert.equal(normalizeActiveTool({ id: 'tool_web', tavilyApiKey: 'k-1', apiKey: 'k-2' }).tavilyApiKey, 'k-1', 'tavilyApiKey wins');
});

test('normalizeActiveTool: adds an empty tavilyApiKey to a web tool without one', () => {
    assert.equal(normalizeActiveTool({ id: 'tool_web' }).tavilyApiKey, '');
});

test('normalizeActiveTool: adds tavilyApiKey only to the web tool', () => {
    assert.equal('tavilyApiKey' in normalizeActiveTool({ callName: 'tool_web' }), true);
    assert.equal('tavilyApiKey' in normalizeActiveTool({ callName: 'tool_grep' }), false);
    assert.equal('tavilyApiKey' in normalizeActiveTool(customTool()), false);
});

// ---- Tool predicates ----

// The predicate falls back to true for a tool without a call name (see below),
// so type-only recognition is asserted with a non-memory call name attached.
test('isMemoryActiveTool: recognizes the memory type', () => {
    assert.equal(isMemoryActiveTool({ type: ACTIVE_TOOL_MEMORY_TYPE, callName: 'tool_custom' }), true);
});

test('isMemoryActiveTool: recognizes the legacy vector_memory type', () => {
    assert.equal(isMemoryActiveTool({ type: 'vector_memory', callName: 'tool_custom' }), true);
});

test('isMemoryActiveTool: recognizes the call name with a suffix or as a tag', () => {
    assert.equal(isMemoryActiveTool({ callName: 'tool_memory' }), true);
    assert.equal(isMemoryActiveTool({ callName: 'tool_memory_add' }), true);
    assert.equal(isMemoryActiveTool({ callName: '<tool_memory_cover:q>' }), true);
});

test('isMemoryActiveTool: rejects the other tool kinds once they carry a call name', () => {
    assert.equal(isMemoryActiveTool({ type: ACTIVE_TOOL_KEYWORD_TYPE, callName: 'tool_grep' }), false);
    assert.equal(isMemoryActiveTool({ type: ACTIVE_TOOL_WEB_TYPE, callName: 'tool_web' }), false);
    assert.equal(isMemoryActiveTool({ type: 'plugin', pluginId: 'demo', callName: 'tool_demo' }), false);
});

test('isMemoryActiveTool: falls back to true for a tool without a call name', () => {
    // normalizeActiveToolBaseCallName(undefined) is the default memory call
    // name, so anything that names neither a memory type nor a call name reads
    // as a memory tool.
    for (const tool of [undefined, null, {}, { type: 'plugin', pluginId: 'demo' }]) {
        assert.equal(isMemoryActiveTool(tool), true);
    }
});

test('isKeywordActiveTool: recognizes the keyword type', () => {
    assert.equal(isKeywordActiveTool({ type: ACTIVE_TOOL_KEYWORD_TYPE, callName: 'tool_custom' }), true);
});

test('isKeywordActiveTool: recognizes the call name with a suffix or as a tag', () => {
    assert.equal(isKeywordActiveTool({ callName: 'tool_grep' }), true);
    assert.equal(isKeywordActiveTool({ callName: 'tool_grep_cover' }), true);
    assert.equal(isKeywordActiveTool({ callName: '< tool_grep_add :q>' }), true);
});

test('isKeywordActiveTool: rejects other tools and missing input', () => {
    assert.equal(isKeywordActiveTool({ callName: 'tool_memory' }), false);
    assert.equal(isKeywordActiveTool({ type: ACTIVE_TOOL_MEMORY_TYPE }), false);
    assert.equal(isKeywordActiveTool(undefined), false);
    assert.equal(isKeywordActiveTool({}), false);
});

test('isWebActiveTool: recognizes the web type', () => {
    assert.equal(isWebActiveTool({ type: ACTIVE_TOOL_WEB_TYPE, callName: 'tool_custom' }), true);
});

test('isWebActiveTool: recognizes the call name or a web tool id', () => {
    assert.equal(isWebActiveTool({ callName: 'tool_web' }), true);
    assert.equal(isWebActiveTool({ callName: 'tool_web_add' }), true);
    assert.equal(isWebActiveTool({ id: 'tool_web' }), true);
    assert.equal(isWebActiveTool({ id: 'tool_web_add' }), true);
    assert.equal(isWebActiveTool({ id: 'tool_web_cover' }), true);
});

test('isWebActiveTool: recognizes a Tavily-flavoured display name case-insensitively', () => {
    assert.equal(isWebActiveTool({ name: 'TAVILY 搜索' }), true);
    assert.equal(isWebActiveTool({ name: '我的联网搜索' }), true);
});

test('isWebActiveTool: rejects other tools and missing input', () => {
    assert.equal(isWebActiveTool({ callName: 'tool_memory' }), false);
    assert.equal(isWebActiveTool({ type: ACTIVE_TOOL_MEMORY_TYPE }), false);
    assert.equal(isWebActiveTool(undefined), false);
    assert.equal(isWebActiveTool({}), false);
});

test('isWebActiveTool: does not treat the legacy tavily types as web', () => {
    // normalizeActiveTool folds them into the default web tool; the predicate
    // only knows the canonical type.
    assert.equal(isWebActiveTool({ type: 'tavily' }), false);
    assert.equal(isWebActiveTool({ type: 'tavily_search' }), false);
});

test('isPluginActiveTool: requires both the plugin type and a plugin id', () => {
    assert.equal(isPluginActiveTool({ type: 'plugin', pluginId: 'demo' }), true);
    assert.equal(isPluginActiveTool({ type: 'plugin' }), false);
    assert.equal(isPluginActiveTool({ type: 'plugin', pluginId: '' }), false);
    assert.equal(isPluginActiveTool({ type: ACTIVE_TOOL_MEMORY_TYPE, pluginId: 'demo' }), false);
});

test('isPluginActiveTool: rejects missing input with a boolean', () => {
    assert.equal(isPluginActiveTool(undefined), false);
    assert.equal(isPluginActiveTool(null), false);
});

// ---- Display description and call labels ----

test('getActiveToolDisplayDescription: returns the display description of the tool', () => {
    assert.equal(getActiveToolDisplayDescription({ displayDescription: '查询天气' }), '查询天气');
});

test('getActiveToolDisplayDescription: falls back to a placeholder when the description is missing or empty', () => {
    const placeholder = '暂无说明';
    assert.equal(getActiveToolDisplayDescription({}), placeholder);
    assert.equal(getActiveToolDisplayDescription({ displayDescription: '' }), placeholder);
    assert.equal(getActiveToolDisplayDescription(undefined), placeholder);
    assert.equal(getActiveToolDisplayDescription(null), placeholder);
});

test('getActiveToolDisplayDescription: returns whitespace-only text untrimmed', () => {
    assert.equal(getActiveToolDisplayDescription({ displayDescription: '  ' }), '  ');
});

test('getActiveToolCallLabels: derives the add and cover labels from a base call name', () => {
    assert.deepEqual(getActiveToolCallLabels({ callName: 'tool_memory' }), { add: 'tool_memory_add', cover: 'tool_memory_cover' });
    assert.deepEqual(getActiveToolCallLabels({ callName: 'tool_web' }), { add: 'tool_web_add', cover: 'tool_web_cover' });
});

test('getActiveToolCallLabels: strips a suffix or tag from the call name first', () => {
    assert.deepEqual(getActiveToolCallLabels({ callName: 'tool_grep_cover' }), { add: 'tool_grep_add', cover: 'tool_grep_cover' });
    assert.deepEqual(getActiveToolCallLabels({ callName: '<weather_add:城市>' }), { add: 'weather_add', cover: 'weather_cover' });
    assert.deepEqual(getActiveToolCallLabels({ callName: 'my tool' }), { add: 'my_tool_add', cover: 'my_tool_cover' });
});

test('getActiveToolCallLabels: defaults to the memory tool labels', () => {
    const expected = { add: 'tool_memory_add', cover: 'tool_memory_cover' };
    assert.deepEqual(getActiveToolCallLabels(undefined), expected);
    assert.deepEqual(getActiveToolCallLabels({}), expected);
    assert.deepEqual(getActiveToolCallLabels({ callName: '' }), expected);
});
