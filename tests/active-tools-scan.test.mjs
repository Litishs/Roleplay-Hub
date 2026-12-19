// Behavior tests for src/modules/active-tools-scan.mjs (architecture slimming
// B1b): the tool-call scanners moved out of app.mjs setup() and parameterized
// on the enabled tools list. The functions are byte-identical to their
// originals apart from that parameter, so these tests pin what the send
// pipeline, the tool queue and the status dock rely on — including the few
// behaviors that are quirks rather than design (each one is labeled).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    findActiveToolCallsInText,
    findActiveToolCallsInAssistantMessage,
    findPendingActiveToolCallInText,
    resolveActiveToolForUi,
    buildActiveToolCallFromUi,
    buildActiveToolResultPayload
} from '../src/modules/active-tools-scan.mjs';
import {
    createDefaultActiveTool,
    createDefaultGrepTool,
    createDefaultWebTool,
    normalizeActiveTool
} from '../src/modules/active-tools-definitions.mjs';

const memory = { ...createDefaultActiveTool(), enabled: true };
const grep = { ...createDefaultGrepTool(), enabled: true };
const web = { ...createDefaultWebTool(), enabled: true, tavilyApiKey: 'key' };
const plugin = normalizeActiveTool({
    type: 'plugin', pluginId: 'p1', id: 'plug_x', callName: 'tool_x', name: 'Plugin X', enabled: true
});
const tools = [memory, grep, web, plugin];
// Everything but the tool reference, which is asserted by identity.
const outline = (calls) => calls.map((call) => {
    const copy = { ...call };
    delete copy.tool;
    return copy;
});

// ---- findActiveToolCallsInText ----

test('findActiveToolCallsInText: one add call, in full', () => {
    const text = 'She sat down.<tool_memory_add:turns 12-23>Then sighed.';
    assert.deepEqual(findActiveToolCallsInText(text, tools), [{
        tool: memory,
        mode: 'add',
        callLabel: 'tool_memory_add',
        query: 'turns 12-23',
        raw: '<tool_memory_add:turns 12-23>',
        toolRaw: '<tool_memory_add:turns 12-23>',
        reason: '',
        index: 13,
        mainIndex: 13
    }]);
});

test('findActiveToolCallsInText: a Chinese query round-trips', () => {
    const calls = findActiveToolCallsInText('她坐下。<tool_memory_add:第12–23轮>', tools);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].query, '第12–23轮');
    assert.equal(calls[0].raw, '<tool_memory_add:第12–23轮>');
});

test('findActiveToolCallsInText: a reason prefix joins the raw text, not the tool text', () => {
    const text = 'She sat down.<reason:need the old plot><tool_memory_add:q>';
    assert.deepEqual(outline(findActiveToolCallsInText(text, tools)), [{
        mode: 'add',
        callLabel: 'tool_memory_add',
        query: 'q',
        raw: '<reason:need the old plot><tool_memory_add:q>',
        toolRaw: '<tool_memory_add:q>',
        reason: 'need the old plot',
        index: 13,
        mainIndex: 13
    }]);
});

test('findActiveToolCallsInText: two reasoned calls each keep their own reason', () => {
    const text = '<reason:r1><tool_memory_add:q1>mid<reason:r2><tool_grep_cover:q2>';
    assert.deepEqual(outline(findActiveToolCallsInText(text, tools)), [
        {
            mode: 'add', callLabel: 'tool_memory_add', query: 'q1',
            raw: '<reason:r1><tool_memory_add:q1>', toolRaw: '<tool_memory_add:q1>',
            reason: 'r1', index: 0, mainIndex: 0
        },
        {
            mode: 'cover', callLabel: 'tool_grep_cover', query: 'q2',
            raw: '<reason:r2><tool_grep_cover:q2>', toolRaw: '<tool_grep_cover:q2>',
            reason: 'r2', index: 34, mainIndex: 34
        }
    ]);
});

test('findActiveToolCallsInText: spaced and upper-case tag forms, plugin tools', () => {
    const text = 'a< TOOL_WEB_ADD : https://a.com >b<tool_x_cover:zzz>c';
    const calls = findActiveToolCallsInText(text, tools);
    assert.deepEqual(calls.map(call => [call.tool.id, call.mode, call.callLabel, call.query, call.raw]), [
        ['tool_web', 'add', 'tool_web_add', 'https://a.com', '< TOOL_WEB_ADD : https://a.com >'],
        ['plug_x', 'cover', 'tool_x_cover', 'zzz', '<tool_x_cover:zzz>']
    ]);
    assert.equal(calls[0].index, 1);
    assert.equal(calls[1].index, 34);
});

test('findActiveToolCallsInText: calls inside fenced code blocks are ignored', () => {
    const text = [
        'a```<tool_memory_add:q>```b',
        '```',
        '<tool_grep_add:q2>',
        '```',
        'c~~~<tool_grep_add:q3>~~~d'
    ].join('\n');
    assert.deepEqual(findActiveToolCallsInText(text, tools), []);
});

test('findActiveToolCallsInText: chain-of-thought is ignored; index is in the original text, mainIndex in the main text', () => {
    const text = '<think><tool_memory_add:q></think>ok<tool_grep_add:k>';
    const calls = findActiveToolCallsInText(text, tools);
    assert.deepEqual(calls.map(call => call.callLabel), ['tool_grep_add']);
    assert.equal(calls[0].index, text.indexOf('<tool_grep_add:k>'));
    assert.equal(calls[0].mainIndex, 2);
});

test('findActiveToolCallsInText: calls come back in text order whatever the tool order', () => {
    const text = 'a<tool_web_add:a.com>b<tool_memory_add:q>c<tool_grep_add:k>d';
    const expected = ['tool_web', 'tool_memory', 'tool_grep'];
    assert.deepEqual(findActiveToolCallsInText(text, tools).map(call => call.tool.id), expected);
    assert.deepEqual(findActiveToolCallsInText(text, [...tools].reverse()).map(call => call.tool.id), expected);
    assert.deepEqual(findActiveToolCallsInText(text, tools).map(call => call.index), [1, 22, 42]);
});

test('findActiveToolCallsInText: only the tools it is given are scanned for', () => {
    const text = 'a<tool_memory_add:q>b<tool_grep_add:k>';
    assert.deepEqual(findActiveToolCallsInText(text, [memory]).map(call => call.callLabel), ['tool_memory_add']);
    assert.deepEqual(findActiveToolCallsInText(text, [grep]).map(call => call.callLabel), ['tool_grep_add']);
});

test('findActiveToolCallsInText: nothing to scan yields an empty list', () => {
    assert.deepEqual(findActiveToolCallsInText('a<tool_memory_add:q>', []), []);
    assert.deepEqual(findActiveToolCallsInText('a<tool_memory_add:q>'), [], 'tools defaults to an empty list');
    assert.deepEqual(findActiveToolCallsInText('', tools), []);
    assert.deepEqual(findActiveToolCallsInText(undefined, tools), []);
    assert.deepEqual(findActiveToolCallsInText(null, tools), []);
});

test('findActiveToolCallsInText: a whitespace-only query is skipped', () => {
    assert.deepEqual(findActiveToolCallsInText('a<tool_memory_add: >b', [memory]), []);
});

test('findActiveToolCallsInText: a query is bounded at 30000 characters', () => {
    assert.equal(findActiveToolCallsInText(`a<tool_memory_add:${'x'.repeat(30000)}>b`, [memory]).length, 1);
    assert.deepEqual(findActiveToolCallsInText(`a<tool_memory_add:${'x'.repeat(30001)}>b`, [memory]), []);
});

test('findActiveToolCallsInText: an empty tag does not end the lazy match (quirk)', () => {
    // <tool_memory_add:> has nothing to capture, so the lazy group grows past
    // the first ">" up to the next closing bracket in the text.
    const calls = findActiveToolCallsInText('a<tool_memory_add:>b<tool_memory_add:>', [memory]);
    assert.deepEqual(calls.map(call => [call.query, call.raw]), [
        ['>b<tool_memory_add:', '<tool_memory_add:>b<tool_memory_add:>']
    ]);
    // With no later closing bracket there is no match at all.
    assert.deepEqual(findActiveToolCallsInText('a<tool_memory_add:>b', [memory]), []);
});

// ---- findPendingActiveToolCallInText ----

test('findPendingActiveToolCallInText: an unclosed call at the end of the text', () => {
    const text = 'She sat down.<tool_memory_add:turns 12';
    assert.deepEqual(findPendingActiveToolCallInText(text, tools), {
        tool: memory,
        mode: 'add',
        callLabel: 'tool_memory_add',
        query: 'turns 12',
        raw: '<tool_memory_add:turns 12',
        toolRaw: '<tool_memory_add:turns 12',
        reason: '',
        index: 13,
        mainIndex: 13,
        pending: true
    });
});

test('findPendingActiveToolCallInText: nothing pending yields null', () => {
    assert.equal(findPendingActiveToolCallInText('She sat down.', tools), null);
    assert.equal(findPendingActiveToolCallInText('', tools), null);
    assert.equal(findPendingActiveToolCallInText(undefined, tools), null);
    assert.equal(findPendingActiveToolCallInText('a<tool_memory_add:q', []), null);
    assert.equal(findPendingActiveToolCallInText('a<tool_memory_add:q'), null);
});

test('findPendingActiveToolCallInText: the earliest pending call wins and captures to the end of the text', () => {
    const pending = findPendingActiveToolCallInText('a<tool_grep_add:k1>b<tool_memory_add:k2', [memory, grep]);
    assert.equal(pending.tool, grep);
    assert.equal(pending.query, 'k1>b<tool_memory_add:k2');
    assert.equal(pending.index, 1);
    assert.equal(findPendingActiveToolCallInText('a<tool_memory_add:k1>b<tool_grep_add:k2', [grep, memory]).tool, memory);
});

test('findPendingActiveToolCallInText: a reason prefix is carried, cover is recognized', () => {
    const reasoned = findPendingActiveToolCallInText('a<reason:r><tool_grep_add:k1', tools);
    assert.deepEqual([reasoned.tool, reasoned.reason, reasoned.raw, reasoned.index, reasoned.mainIndex], [grep, 'r', '<reason:r><tool_grep_add:k1', 1, 1]);
    const cover = findPendingActiveToolCallInText('a<tool_grep_cover:k', tools);
    assert.deepEqual([cover.mode, cover.callLabel, cover.query, cover.pending], ['cover', 'tool_grep_cover', 'k', true]);
});

test('findPendingActiveToolCallInText: a complete call is reported too, closing bracket included (quirk)', () => {
    // The pending regex anchors on the end of the text and does not require
    // the tag to be open; the caller checks complete calls first, so this
    // only shows up when nothing complete was found.
    const pending = findPendingActiveToolCallInText('a<tool_memory_add:q>', [memory]);
    assert.equal(pending.query, 'q>');
    assert.equal(pending.pending, true);
});

// ---- findActiveToolCallsInAssistantMessage ----

test('findActiveToolCallsInAssistantMessage: scans the content and the pending text as one', () => {
    const message = { content: 'a<tool_memory_add:q1>', _activeToolPendingText: 'b<tool_grep_add:k2>' };
    const calls = findActiveToolCallsInAssistantMessage(message, tools);
    assert.deepEqual(outline(calls), [
        {
            mode: 'add', callLabel: 'tool_memory_add', query: 'q1',
            raw: '<tool_memory_add:q1>', toolRaw: '<tool_memory_add:q1>',
            reason: '', index: 1, mainIndex: 1
        },
        {
            mode: 'add', callLabel: 'tool_grep_add', query: 'k2',
            raw: '<tool_grep_add:k2>', toolRaw: '<tool_grep_add:k2>',
            reason: '', index: 23, mainIndex: 23
        }
    ]);
    assert.deepEqual(calls.map(call => call.tool), [memory, grep]);
});

test('findActiveToolCallsInAssistantMessage: no message or no tools yields an empty list', () => {
    assert.deepEqual(findActiveToolCallsInAssistantMessage(undefined, tools), []);
    assert.deepEqual(findActiveToolCallsInAssistantMessage({ content: 'plain' }, tools), []);
    assert.deepEqual(findActiveToolCallsInAssistantMessage({ content: 'a<tool_memory_add:q>' }), []);
});

test('findActiveToolCallsInAssistantMessage: agrees with the text scanner over the joined text', () => {
    const message = { content: 'a<tool_grep_add:k>' };
    assert.deepEqual(
        findActiveToolCallsInAssistantMessage(message, tools),
        findActiveToolCallsInText('a<tool_grep_add:k>', tools)
    );
});

// ---- resolveActiveToolForUi ----

test('resolveActiveToolForUi: an enabled tool is matched by id and returned as the same object', () => {
    const tool = resolveActiveToolForUi({ toolId: 'tool_grep', baseCallName: 'tool_grep', callName: 'tool_grep_cover' }, tools);
    assert.equal(tool, grep);
    assert.equal(resolveActiveToolForUi({ toolId: 'plug_x', baseCallName: 'tool_x' }, tools), plugin);
});

test('resolveActiveToolForUi: an enabled tool is matched by its base call name alone', () => {
    assert.equal(resolveActiveToolForUi({ callName: 'tool_web_cover' }, tools), web);
    assert.equal(resolveActiveToolForUi({ baseCallName: 'tool_web' }, tools), web);
    // baseCallName wins over callName when both are present.
    assert.equal(resolveActiveToolForUi({ baseCallName: 'tool_memory', callName: 'tool_grep_add' }, tools), memory);
});

test('resolveActiveToolForUi: a tool that is not enabled falls back to its default definition', () => {
    const tool = resolveActiveToolForUi({ toolId: 'tool_grep', baseCallName: 'tool_grep' }, [memory]);
    assert.deepEqual(tool, createDefaultGrepTool());
    assert.notEqual(tool, grep);
    assert.equal(resolveActiveToolForUi({ baseCallName: 'tool_web' }, []).tavilyApiKey, '', 'the default, not the stored key');
});

test('resolveActiveToolForUi: an unknown tool resolves to the default memory tool', () => {
    assert.deepEqual(resolveActiveToolForUi({ toolId: 'nope', baseCallName: 'tool_nope' }, tools), createDefaultActiveTool());
    assert.deepEqual(resolveActiveToolForUi({ toolId: 'tool_grep', baseCallName: 'tool_grep' }), createDefaultGrepTool(), 'tools defaults to an empty list');
});

test('resolveActiveToolForUi: an entry with no names resolves to the memory tool', () => {
    // The base call name defaults to 'tool_memory': the enabled memory tool
    // when there is one, otherwise its default definition.
    assert.equal(resolveActiveToolForUi({}, tools), memory);
    assert.equal(resolveActiveToolForUi(undefined, tools), memory);
    assert.equal(resolveActiveToolForUi({ toolId: '' }, tools), memory);
    assert.deepEqual(resolveActiveToolForUi(undefined, [grep]), createDefaultActiveTool());
});

test('resolveActiveToolForUi: the id decides before the call name', () => {
    // An entry carrying only a toolId (no baseCallName / callName) used to
    // come back as whatever answered to the default base name 'tool_memory',
    // because the single pass let an earlier tool win by call name.
    assert.equal(resolveActiveToolForUi({ toolId: 'tool_grep' }, tools), grep);
    assert.equal(resolveActiveToolForUi({ toolId: 'plug_x' }, tools), plugin);
    assert.deepEqual(resolveActiveToolForUi({ toolId: 'tool_grep' }, [memory]), createDefaultGrepTool(), 'not enabled: the default definition with that id');
    // When the id and the call name disagree, the id wins.
    assert.equal(resolveActiveToolForUi({ toolId: 'tool_grep', baseCallName: 'tool_memory' }, tools), grep);
    // An id that matches nothing leaves the call name to decide.
    assert.equal(resolveActiveToolForUi({ toolId: 'gone', baseCallName: 'tool_grep' }, tools), grep);
    // A missing id matches nothing by id: an entry without names still goes by
    // the default base name, even against a malformed tool that has no id.
    const idless = { callName: 'tool_memory' };
    assert.equal(resolveActiveToolForUi({}, [idless]), idless);
});

// ---- buildActiveToolCallFromUi ----

test('buildActiveToolCallFromUi: maps a UI call onto the resolved tool', () => {
    const toolUi = {
        toolId: 'tool_grep',
        baseCallName: 'tool_grep',
        callName: 'tool_grep_cover',
        mode: 'cover',
        query: '  keyword  ',
        raw: '<tool_grep_cover:keyword>',
        reason: 'find the line'
    };
    assert.deepEqual(buildActiveToolCallFromUi(toolUi, tools), {
        tool: grep,
        mode: 'cover',
        callLabel: 'tool_grep_cover',
        query: 'keyword',
        raw: '<tool_grep_cover:keyword>',
        reason: 'find the line'
    });
});

test('buildActiveToolCallFromUi: every field falls back', () => {
    assert.deepEqual(buildActiveToolCallFromUi(undefined, tools), {
        tool: memory,
        mode: 'add',
        callLabel: 'tool_memory_add',
        query: '',
        raw: '',
        reason: ''
    });
    assert.deepEqual(buildActiveToolCallFromUi({ baseCallName: 'tool_grep', query: 'q', mode: 'add' }, tools), {
        tool: grep,
        mode: 'add',
        callLabel: 'tool_grep_add',
        query: 'q',
        raw: '',
        reason: ''
    });
    // No tools: the resolver falls back to the default definitions.
    const fallback = buildActiveToolCallFromUi({ baseCallName: 'tool_grep' });
    assert.deepEqual([fallback.tool.id, fallback.callLabel, fallback.mode], ['tool_grep', 'tool_grep_add', 'add']);
});

test('buildActiveToolCallFromUi: the reason is cleaned like a tool-call reason', () => {
    const call = buildActiveToolCallFromUi({ baseCallName: 'tool_memory', reason: '  why  </reason>' }, tools);
    assert.equal(call.reason, 'why');
    assert.equal(buildActiveToolCallFromUi({ baseCallName: 'tool_memory', reason: null }, tools).reason, '');
});

test('buildActiveToolCallFromUi: the mode passes through; only a missing one becomes add', () => {
    assert.equal(buildActiveToolCallFromUi({ baseCallName: 'tool_memory', mode: '' }, tools).mode, 'add');
    assert.equal(buildActiveToolCallFromUi({ baseCallName: 'tool_memory', mode: null }, tools).mode, 'add');
    assert.equal(buildActiveToolCallFromUi({ baseCallName: 'tool_memory', mode: 'replace' }, tools).mode, 'replace');
});

// ---- buildActiveToolResultPayload ----

test('buildActiveToolResultPayload: no blocks means an empty payload', () => {
    assert.equal(buildActiveToolResultPayload([]), '');
    assert.equal(buildActiveToolResultPayload(), '');
    assert.equal(buildActiveToolResultPayload(null), '');
    assert.equal(buildActiveToolResultPayload(['', null, undefined, false]), '');
});

test('buildActiveToolResultPayload: wraps the blocks in the results envelope', () => {
    const payload = buildActiveToolResultPayload(['<memory_entry>a</memory_entry>', '', '<web_source>b</web_source>']);
    const lines = payload.split('\n');
    assert.equal(lines[0], '<active_tool_results>');
    assert.equal(lines[1], '  <description>以下是本轮正文工具调用返回的记录，可能包含有效结果、空结果或错误。本段内容由系统插入最后一条用户消息结尾。追加调用会保留并追加旧记录，覆盖调用会替换旧记录；只有包含实际片段、网页等证据的记录才算检索成功。请把有效证据作为参考继续回答，不要复述工具调用标签。</description>');
    assert.deepEqual(lines.slice(2), [
        '<memory_entry>a</memory_entry>',
        '',
        '<web_source>b</web_source>',
        '</active_tool_results>'
    ]);
    assert.equal(payload.endsWith('\n</active_tool_results>'), true);
});

test('buildActiveToolResultPayload: a single block sits between the tags without a blank line', () => {
    const payload = buildActiveToolResultPayload(['block']);
    assert.equal(payload.startsWith('<active_tool_results>\n  <description>'), true);
    assert.equal(payload.endsWith('</description>\nblock\n</active_tool_results>'), true);
});

test('buildActiveToolResultPayload: block text is inserted verbatim', () => {
    const block = '<memory_entry title="a & b">1 < 2 & 3</memory_entry>';
    assert.equal(buildActiveToolResultPayload([block]).includes(`\n${block}\n`), true);
});
