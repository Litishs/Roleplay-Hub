// Runtime (ESM import) tests for src/modules/active-tools-ui.mjs.
//
// The module builds the UI model of a tool call (createActiveToolUi) and
// attaches, upserts or promotes calls on an assistant message, mutating the
// message it is given. Fixtures mirror what app.mjs hands these helpers: the
// tool definition is a normalized built-in, the call shape is the one
// findActiveToolCallsInText emits, and the message shape is the assistant
// message created by send-pipeline/assistant-stream-sink.mjs. Ids are random,
// so they are asserted by shape and by equality, never by value.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createDefaultActiveTool, createDefaultGrepTool, createDefaultWebTool, normalizeActiveTool } from '../src/modules/active-tools-definitions.mjs';
import {
    ACTIVE_TOOL_CANCELLED_ERROR,
    appendActiveToolCallsToAssistant,
    attachActiveToolCallsToAssistant,
    createActiveToolUi,
    isCancelledActiveToolCall,
    markActiveToolCallCancelled,
    upsertPendingActiveToolCallToAssistant
} from '../src/modules/active-tools-ui.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const assertUuid = (id) => assert.match(id, UUID_PATTERN, 'expected a v4-shaped UUID');
const stripId = (toolUi) => {
    const copy = { ...toolUi };
    delete copy.id;
    return copy;
};
const pick = (object, keys) => Object.fromEntries(keys.map(key => [key, object[key]]));

// The built-in tool definitions as getEnabledActiveTools() (useActiveTools)
// hands them to the parser, plus a plugin-contributed one in the shape
// plugin-registry.mjs getToolContributions() emits.
const memoryTool = normalizeActiveTool({ ...createDefaultActiveTool(), enabled: true });
const grepTool = normalizeActiveTool({ ...createDefaultGrepTool(), enabled: true });
const webTool = normalizeActiveTool({ ...createDefaultWebTool(), enabled: true });
const pluginTool = {
    id: 'plugin-dice', name: 'Dice roller', enabled: true, type: 'plugin', pluginId: 'dice', callName: 'roll_dice', resultCount: 5
};

// One parsed call, in the shape findActiveToolCallsInText
// (active-tools-scan.mjs) emits.
const parsedCall = (tool, overrides = {}) => ({
    tool,
    mode: 'add',
    callLabel: `${tool.callName}_add`,
    query: 'the origin of the old sword',
    raw: `<${tool.callName}_add:the origin of the old sword>`,
    toolRaw: `<${tool.callName}_add:the origin of the old sword>`,
    reason: '',
    index: 0,
    mainIndex: 0,
    ...overrides
});

// An assistant message with the fields createAssistantMessage() gives it.
const assistantMessage = (overrides = {}) => ({
    role: 'assistant',
    name: 'Aster',
    content: '',
    reasoning: '',
    id: 'assistant-1',
    shouldAnimate: true,
    isCotOpen: false,
    isReasoningOpen: true,
    isReasoningUserToggled: false,
    isReasoningAutoCollapsed: false,
    storageStatus: 'draft',
    ...overrides
});

// While a tool tag is still streaming, upsertPendingActiveToolCallToAssistant
// puts a "receiving" entry on the message and tracks it through
// _activeToolPendingUiId; once the tag completes, appendActiveToolCallsToAssistant
// promotes the first finished call into that slot.
const messageWithPlaceholder = (overrides = {}) => {
    const placeholder = {
        ...createActiveToolUi(parsedCall(memoryTool, { query: 'the orig' }), 'receiving'),
        ...overrides
    };
    const message = assistantMessage({ toolCalls: [placeholder], _activeToolPendingUiId: placeholder.id });
    return { message, placeholder };
};

// A finished call sitting in the message content, as
// promoteActiveToolCallsFromAssistant sees it: index is where raw starts.
const callInContent = (tool, before, after = '') => {
    const call = parsedCall(tool, { index: before.length });
    return { call, content: `${before}${call.raw}${after}` };
};

// --- createActiveToolUi ---

test('createActiveToolUi: maps the call and its tool definition onto the UI model', () => {
    const call = parsedCall(memoryTool);

    const toolUi = createActiveToolUi(call);

    assertUuid(toolUi.id);
    assert.deepStrictEqual(stripId(toolUi), {
        toolId: 'tool_memory',
        toolType: 'memory_ledger',
        toolResultCount: 5,
        name: '记忆账本主动检索',
        callName: 'tool_memory_add',
        baseCallName: 'tool_memory',
        mode: 'add',
        query: 'the origin of the old sword',
        raw: call.raw,
        reason: '',
        status: 'queued',
        isOpen: false,
        reasoning: '',
        isReasoningOpen: false,
        resultCount: 0,
        resultText: '',
        error: ''
    });
});

test('createActiveToolUi: maps each tool kind onto the UI model', () => {
    const rows = [
        [memoryTool, { mode: 'cover', callLabel: 'tool_memory_cover' },
            { toolId: 'tool_memory', toolType: 'memory_ledger', name: '记忆账本主动检索', callName: 'tool_memory_cover', baseCallName: 'tool_memory', mode: 'cover' }],
        [grepTool, {},
            { toolId: 'tool_grep', toolType: 'keyword_dialogue', name: '关键词检索', callName: 'tool_grep_add', baseCallName: 'tool_grep', mode: 'add' }],
        [webTool, { mode: 'cover', callLabel: 'tool_web_cover', query: 'https://example.com/wiki/aster' },
            { toolId: 'tool_web', toolType: 'web_search', name: 'Tavily 联网搜索', callName: 'tool_web_cover', baseCallName: 'tool_web', mode: 'cover', query: 'https://example.com/wiki/aster' }],
        [pluginTool, { query: 'roll 2d6' },
            { toolId: 'plugin-dice', toolType: 'plugin', name: 'Dice roller', callName: 'roll_dice_add', baseCallName: 'roll_dice', mode: 'add', query: 'roll 2d6' }]
    ];

    for (const [tool, overrides, expected] of rows) {
        const toolUi = createActiveToolUi(parsedCall(tool, overrides));
        assert.deepStrictEqual(pick(toolUi, Object.keys(expected)), expected, `${tool.id} call`);
    }
});

test('createActiveToolUi: defaults a minimal call to the built-in memory tool', () => {
    const toolUi = createActiveToolUi({});

    assertUuid(toolUi.id);
    // The whole model, key set included: nothing else is ever added to a UI entry.
    assert.deepStrictEqual(stripId(toolUi), {
        toolId: '',
        toolType: 'memory_ledger',
        toolResultCount: 5,
        name: '记忆账本主动检索',
        callName: 'tool_memory_add',
        baseCallName: 'tool_memory',
        mode: 'add',
        query: '',
        raw: undefined,
        reason: '',
        status: 'queued',
        isOpen: false,
        reasoning: '',
        isReasoningOpen: false,
        resultCount: 0,
        resultText: '',
        error: ''
    });
});

test('createActiveToolUi: defaults the status to queued and honours an explicit initial status', () => {
    const call = parsedCall(grepTool);
    assert.equal(createActiveToolUi(call).status, 'queued');
    assert.equal(createActiveToolUi(call, 'receiving').status, 'receiving');
    assert.equal(createActiveToolUi(call, 'running').status, 'running');
});

test('createActiveToolUi: takes the call name from the call label before the tool definition', () => {
    const labelled = createActiveToolUi(parsedCall(memoryTool, { callLabel: 'tool_memory_cover' }));
    assert.equal(labelled.callName, 'tool_memory_cover');
    assert.equal(labelled.baseCallName, 'tool_memory', 'the base call name always comes from the tool definition');

    // Without a label the call name falls back to the base name, with no mode suffix.
    const unlabelled = createActiveToolUi(parsedCall(memoryTool, { callLabel: '' }));
    assert.equal(unlabelled.callName, 'tool_memory');
});

test('createActiveToolUi: cleans the reason text', () => {
    const call = parsedCall(memoryTool);
    assert.equal(createActiveToolUi({ ...call, reason: '  the user asked about the sword  ' }).reason, 'the user asked about the sword');
    assert.equal(createActiveToolUi({ ...call, reason: 'the user asked about the sword</reason>' }).reason, 'the user asked about the sword');
    assert.equal(createActiveToolUi({ ...call, reason: null }).reason, '');
});

test('createActiveToolUi: stores the query as is', () => {
    const query = `  ${'word '.repeat(60)}\n\n\nend  `;
    assert.equal(createActiveToolUi(parsedCall(memoryTool, { query })).query, query, 'no trimming and no length cap');
});

test('createActiveToolUi: gives every call a fresh UUID-shaped id', () => {
    const call = parsedCall(memoryTool);
    const first = createActiveToolUi(call);
    const second = createActiveToolUi(call);
    assertUuid(first.id);
    assertUuid(second.id);
    assert.notEqual(first.id, second.id, 'the same call built twice yields two distinct entries');
});

test('createActiveToolUi: does not mutate the call it is given', () => {
    const call = Object.freeze({ ...parsedCall(Object.freeze({ ...memoryTool })) });
    assert.doesNotThrow(() => createActiveToolUi(call));
});

test('createActiveToolUi: carries the tool result count, falling back to the default', () => {
    const call = parsedCall(grepTool);
    assert.equal(createActiveToolUi({ ...call, tool: { ...grepTool, resultCount: 8 } }).toolResultCount, 8);
    assert.equal(createActiveToolUi({ ...call, tool: { ...grepTool, resultCount: 0 } }).toolResultCount, 5);
    assert.equal(createActiveToolUi({ ...call, tool: { ...grepTool, resultCount: undefined } }).toolResultCount, 5);
});

test('createActiveToolUi: throws on a null or undefined call', () => {
    assert.throws(() => createActiveToolUi(null), TypeError);
    assert.throws(() => createActiveToolUi(undefined), TypeError);
});

// --- appendActiveToolCallsToAssistant ---

test('appendActiveToolCallsToAssistant: returns an empty list and leaves the message alone when there is nothing to append', () => {
    const calls = [parsedCall(memoryTool)];
    // Frozen on purpose: the module is strict-mode ESM, so any write to the
    // message (toolCalls, skipReveal) would throw here.
    const untouched = Object.freeze(assistantMessage({ content: 'She pauses.' }));

    for (const toolCalls of [undefined, null, 'not-a-list', []]) {
        assert.deepEqual(appendActiveToolCallsToAssistant(untouched, toolCalls), []);
    }
    assert.deepEqual(appendActiveToolCallsToAssistant(null, calls), []);
    assert.deepEqual(appendActiveToolCallsToAssistant(undefined, calls), []);
    assert.equal(untouched.content, 'She pauses.');
});

test('appendActiveToolCallsToAssistant: creates the tool call list when the message has none or holds a non-array value', () => {
    for (const toolCalls of [undefined, null, { length: 0 }]) {
        const message = assistantMessage({ toolCalls });
        const where = `initial toolCalls: ${typeof toolCalls === 'object' ? JSON.stringify(toolCalls) : String(toolCalls)}`;

        const toolUis = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool), parsedCall(grepTool, { query: 'old sword' })]);

        assert.ok(Array.isArray(message.toolCalls), where);
        assert.equal(toolUis.length, 2, `every call is appended once (${where})`);
        assert.deepStrictEqual(message.toolCalls.map(ui => [ui.callName, ui.query, ui.status]), [
            ['tool_memory_add', 'the origin of the old sword', 'queued'],
            ['tool_grep_add', 'old sword', 'queued']
        ], `input order is kept (${where})`);
    }
});

test('appendActiveToolCallsToAssistant: appends every call as given, without deduplicating', () => {
    // Deduplication is the caller's job: promoteActiveToolCallsFromAssistant
    // (app.mjs) strips the raw text of promoted calls from the pending buffer.
    const call = parsedCall(memoryTool);
    const message = assistantMessage();

    appendActiveToolCallsToAssistant(message, [call]);
    appendActiveToolCallsToAssistant(message, [{ ...call }]);

    assert.equal(message.toolCalls.length, 2);
    assert.notEqual(message.toolCalls[0].id, message.toolCalls[1].id);
});

test('appendActiveToolCallsToAssistant: keeps the calls already on the message and adds the new ones after them', () => {
    const doneUi = { ...createActiveToolUi(parsedCall(webTool)), id: 'ui-done', status: 'done', resultCount: 3 };
    const message = assistantMessage({ toolCalls: [doneUi] });

    const toolUis = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool), parsedCall(grepTool)]);

    assert.strictEqual(message.toolCalls[0], doneUi, 'the existing entry is kept as is');
    assert.equal(doneUi.status, 'done');
    assert.deepStrictEqual(message.toolCalls.map(ui => ui.id), ['ui-done', toolUis[0].id, toolUis[1].id]);
    assert.equal(new Set(message.toolCalls.map(ui => ui.id)).size, 3, 'no entry is duplicated');
});

test('appendActiveToolCallsToAssistant: returns the live entries on the message', () => {
    const message = assistantMessage();
    const toolUis = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)]);

    assert.strictEqual(toolUis[0], message.toolCalls[0]);
    // The pipeline drives a call through the returned object (status, results...).
    toolUis[0].status = 'running';
    toolUis[0].resultCount = 4;
    assert.equal(message.toolCalls[0].status, 'running');
    assert.equal(message.toolCalls[0].resultCount, 4);
});

test('appendActiveToolCallsToAssistant: leaves the message content alone and flags it to skip the reveal animation', () => {
    const message = assistantMessage({ content: 'She pauses.', reasoning: 'streamed reasoning', skipReveal: false });

    appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)]);

    assert.equal(message.content, 'She pauses.');
    assert.equal(message.reasoning, 'streamed reasoning');
    assert.equal(message.skipReveal, true);
});

test('appendActiveToolCallsToAssistant: replaces the tracked receiving call in place, keeping its id and open state', () => {
    const doneUi = { ...createActiveToolUi(parsedCall(webTool)), id: 'ui-done', status: 'done' };
    const { message, placeholder } = messageWithPlaceholder({ isOpen: true, isReasoningOpen: true });
    message.toolCalls.unshift(doneUi);

    const toolUis = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool), parsedCall(grepTool)]);

    assert.strictEqual(toolUis[0], message.toolCalls[1], 'the finished call takes the placeholder slot, not the end of the list');
    assert.notStrictEqual(toolUis[0], placeholder, 'the slot is refilled with a fresh entry');
    assert.equal(toolUis[0].id, placeholder.id, 'the entry keeps the id the pending marker tracked');
    assert.equal(toolUis[0].query, 'the origin of the old sword');
    assert.equal(toolUis[0].status, 'queued');
    assert.equal(toolUis[0].isOpen, true);
    assert.equal(toolUis[0].isReasoningOpen, true);
    assert.strictEqual(message.toolCalls[0], doneUi, 'the other entries are untouched');
    assert.strictEqual(message.toolCalls[2], toolUis[1], 'only the first finished call takes the slot; later ones are appended');
    assert.equal(message.toolCalls.length, 3);
});

test('appendActiveToolCallsToAssistant: clears the pending marker once the receiving call is replaced', () => {
    const { message } = messageWithPlaceholder();
    assert.equal(typeof message._activeToolPendingUiId, 'string');

    appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)]);

    assert.equal('_activeToolPendingUiId' in message, false);
});

test('appendActiveToolCallsToAssistant: carries the receiving call reason and reasoning over when the finished call has none', () => {
    const { message } = messageWithPlaceholder({ reason: 'needs the sword', reasoning: 'streamed so far' });

    const [toolUi] = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)]);

    assert.equal(toolUi.reason, 'needs the sword');
    assert.equal(toolUi.reasoning, 'streamed so far');
});

test('appendActiveToolCallsToAssistant: keeps the finished call own reason over the receiving call one', () => {
    const { message } = messageWithPlaceholder({ reason: 'stale reason', reasoning: 'streamed so far' });

    const [toolUi] = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool, { reason: 'the finished reason' })]);

    assert.equal(toolUi.reason, 'the finished reason');
    assert.equal(toolUi.reasoning, 'streamed so far', 'reasoning always follows the receiving call');
});

test('appendActiveToolCallsToAssistant: appends instead when the tracked call is no longer receiving', () => {
    const { message, placeholder } = messageWithPlaceholder({ status: 'error' });

    const [toolUi] = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)]);

    assert.strictEqual(message.toolCalls[0], placeholder, 'the failed entry is left alone');
    assert.strictEqual(message.toolCalls[1], toolUi, 'the finished call goes to the end of the list');
    assert.notEqual(toolUi.id, placeholder.id);
    assert.equal(message._activeToolPendingUiId, placeholder.id, 'the stale marker is not consumed here');
});

test('appendActiveToolCallsToAssistant: accepts a third argument without changing the result', () => {
    // promoteActiveToolCallsFromAssistant (app.mjs) forwards its own options object.
    const message = assistantMessage();

    const [toolUi] = appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool)], { reveal: false });

    assert.strictEqual(message.toolCalls[0], toolUi);
    assert.equal(message.skipReveal, true);
});

test('appendActiveToolCallsToAssistant: throws when the list holds a null entry', () => {
    const message = assistantMessage();
    assert.throws(() => appendActiveToolCallsToAssistant(message, [parsedCall(memoryTool), null]), TypeError);
});

// --- upsertPendingActiveToolCallToAssistant ---

test('upsertPendingActiveToolCallToAssistant: returns null and leaves the message alone when the message or the call is missing', () => {
    const call = parsedCall(memoryTool);
    // Frozen on purpose, like the append guard test above.
    const untouched = Object.freeze(assistantMessage());

    assert.equal(upsertPendingActiveToolCallToAssistant(null, call), null);
    assert.equal(upsertPendingActiveToolCallToAssistant(undefined, call), null);
    assert.equal(upsertPendingActiveToolCallToAssistant(untouched, null), null);
    assert.equal(upsertPendingActiveToolCallToAssistant(untouched, undefined), null);
    assert.equal(upsertPendingActiveToolCallToAssistant(untouched, ''), null);
});

test('upsertPendingActiveToolCallToAssistant: appends a receiving call when the message has no pending one', () => {
    const message = assistantMessage({ skipReveal: false });

    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool));

    assert.strictEqual(message.toolCalls[0], toolUi, 'the returned UI is the live entry on the message');
    assert.equal(message.toolCalls.length, 1);
    assertUuid(toolUi.id);
    assert.equal(toolUi.status, 'receiving');
    assert.equal(toolUi.query, 'the origin of the old sword');
    assert.equal(message._activeToolPendingUiId, toolUi.id, 'the new entry becomes the tracked pending call');
    assert.equal(message.skipReveal, true);
});

test('upsertPendingActiveToolCallToAssistant: appends after the calls already on the message', () => {
    const doneUi = { ...createActiveToolUi(parsedCall(grepTool)), id: 'ui-done', status: 'done' };
    const message = assistantMessage({ toolCalls: [doneUi] });

    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool));

    assert.strictEqual(message.toolCalls[0], doneUi, 'the existing entry is kept as is');
    assert.strictEqual(message.toolCalls[1], toolUi);
    assert.equal(message._activeToolPendingUiId, toolUi.id);
});

test('upsertPendingActiveToolCallToAssistant: updates the pending call in place, keeping its id', () => {
    const message = assistantMessage();
    const before = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { raw: '<tool_memory_add:the orig' }));
    const pendingUiId = message._activeToolPendingUiId;

    // Next streaming frame: more parameter text has arrived for the same tag.
    const after = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { raw: '<tool_memory_add:the origin of the old sword' }));

    assert.strictEqual(after, before, 'the same UI object is updated, no new entry');
    assert.equal(message.toolCalls.length, 1);
    assert.equal(after.id, before.id);
    assert.equal(after.query, 'the origin of the old sword');
    assert.equal(after.raw, '<tool_memory_add:the origin of the old sword');
    assert.equal(after.status, 'receiving');
    assert.equal(message._activeToolPendingUiId, pendingUiId, 'the tracked id does not move');
});

test('upsertPendingActiveToolCallToAssistant: shows the receiving placeholder while the query is still empty', () => {
    const message = assistantMessage();
    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { query: '' }));
    assert.equal(toolUi.query, '正在接收工具参数...');

    upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { query: '   ' }));
    assert.equal(toolUi.query, '正在接收工具参数...', 'whitespace only counts as empty');

    upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { query: '  the sword  ' }));
    assert.equal(toolUi.query, 'the sword', 'the preview is trimmed once text arrives');
});

test('upsertPendingActiveToolCallToAssistant: resets the query to the placeholder when an update carries no query text', () => {
    const message = assistantMessage();
    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool));
    assert.equal(toolUi.query, 'the origin of the old sword');

    upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { query: '' }));

    assert.equal(toolUi.query, '正在接收工具参数...', 'unlike reason and raw, the query never falls back to the pending value');
});

test('upsertPendingActiveToolCallToAssistant: caps the query preview at 160 characters', () => {
    const message = assistantMessage();
    const query = `${'a'.repeat(80)}\n\n\n${'b'.repeat(80)}X`;

    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { query }));

    assert.equal(toolUi.query, `${'a'.repeat(80)}\n\n${'b'.repeat(78)}...`);
});

test('upsertPendingActiveToolCallToAssistant: falls back to the pending reason and raw when the update carries none', () => {
    const message = assistantMessage();
    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { reason: 'the user asked about the sword', raw: '<tool_memory_add:the orig' }));

    upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { reason: '', raw: '' }));

    assert.equal(toolUi.reason, 'the user asked about the sword');
    assert.equal(toolUi.raw, '<tool_memory_add:the orig');
});

test('upsertPendingActiveToolCallToAssistant: refreshes the tool metadata from the latest call', () => {
    const message = assistantMessage();
    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool, { reason: 'first reason' }));

    upsertPendingActiveToolCallToAssistant(message, parsedCall(grepTool, { mode: 'cover', callLabel: 'tool_grep_cover', reason: 'second reason' }));

    assert.deepStrictEqual(pick(toolUi, ['toolId', 'toolType', 'name', 'callName', 'baseCallName', 'mode', 'reason', 'status']), {
        toolId: 'tool_grep',
        toolType: 'keyword_dialogue',
        name: '关键词检索',
        callName: 'tool_grep_cover',
        baseCallName: 'tool_grep',
        mode: 'cover',
        reason: 'second reason',
        status: 'receiving'
    });
    assert.equal(message.toolCalls.length, 1, 'still a single pending entry');
});

test('upsertPendingActiveToolCallToAssistant: keeps the pending tool metadata when the update carries none', () => {
    const message = assistantMessage();
    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(grepTool, { mode: 'cover', callLabel: 'tool_grep_cover', reason: 'first reason' }));

    // A later chunk of the same tag: query text only, no tool, label or mode.
    upsertPendingActiveToolCallToAssistant(message, { query: 'the origin of the old', reason: '', raw: '<tool_grep_cover:the origin of the old' });

    assert.deepStrictEqual(pick(toolUi, ['toolId', 'toolType', 'name', 'callName', 'baseCallName', 'mode', 'reason', 'status']), {
        toolId: 'tool_grep',
        toolType: 'keyword_dialogue',
        name: '关键词检索',
        callName: 'tool_grep_cover',
        baseCallName: 'tool_grep',
        mode: 'cover',
        reason: 'first reason',
        status: 'receiving'
    });
});

test('upsertPendingActiveToolCallToAssistant: appends a new pending call when the tracked one is no longer receiving', () => {
    const message = assistantMessage();
    const stale = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool));
    // What the pipeline does with a tool tag that never completed.
    stale.status = 'error';

    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(grepTool));

    assert.notStrictEqual(toolUi, stale);
    assert.equal(message.toolCalls.length, 2);
    assert.strictEqual(message.toolCalls[1], toolUi);
    assert.equal(stale.status, 'error', 'the old entry is left alone');
    assert.equal(message._activeToolPendingUiId, toolUi.id, 'the marker moves to the new entry');
});

test('upsertPendingActiveToolCallToAssistant: finds the pending call by the marker, not by its status', () => {
    // cleanupActiveToolCaptureState (utils.mjs) removes the marker; an entry
    // still marked "receiving" is then not adopted and a second one is appended.
    const orphan = { ...createActiveToolUi(parsedCall(memoryTool), 'receiving') };
    const message = assistantMessage({ toolCalls: [orphan] });

    const toolUi = upsertPendingActiveToolCallToAssistant(message, parsedCall(memoryTool));

    assert.strictEqual(message.toolCalls[0], orphan, 'the untracked entry is left alone');
    assert.strictEqual(message.toolCalls[1], toolUi);
    assert.equal(message._activeToolPendingUiId, toolUi.id);
});

test('upsertPendingActiveToolCallToAssistant: defaults a minimal call to the built-in memory tool', () => {
    const message = assistantMessage();

    const toolUi = upsertPendingActiveToolCallToAssistant(message, {});

    assertUuid(toolUi.id);
    assert.deepStrictEqual(stripId(toolUi), {
        toolId: '',
        toolType: 'memory_ledger',
        toolResultCount: 5,
        name: '记忆账本主动检索',
        callName: 'tool_memory_add',
        baseCallName: 'tool_memory',
        mode: 'add',
        query: '正在接收工具参数...',
        raw: '',
        reason: '',
        status: 'receiving',
        isOpen: false,
        reasoning: '',
        isReasoningOpen: false,
        resultCount: 0,
        resultText: '',
        error: ''
    });
});

// --- attachActiveToolCallsToAssistant ---

test('attachActiveToolCallsToAssistant: returns an empty list and leaves the message untouched when nothing can attach', () => {
    const calls = [parsedCall(memoryTool)];
    // Frozen on purpose, like the append guard test above.
    const untouched = Object.freeze(assistantMessage({ content: '  <tool_memory_add:x>  ' }));

    assert.deepEqual(attachActiveToolCallsToAssistant(untouched, []), []);
    assert.deepEqual(attachActiveToolCallsToAssistant(untouched, undefined), []);
    assert.deepEqual(attachActiveToolCallsToAssistant(null, calls), []);

    assert.equal(untouched.content, '  <tool_memory_add:x>  ', 'the content is not even normalised');
});

test('attachActiveToolCallsToAssistant: wires the calls onto a message that had none', () => {
    const { call, content } = callInContent(memoryTool, 'She pauses.');
    const message = assistantMessage({ content, skipReveal: false });

    const toolUis = attachActiveToolCallsToAssistant(message, [call]);

    assert.strictEqual(toolUis[0], message.toolCalls[0], 'the returned UI is the live entry on the message');
    assertUuid(toolUis[0].id);
    assert.equal(toolUis[0].callName, 'tool_memory_add');
    assert.equal(toolUis[0].status, 'queued');
    assert.equal(message.skipReveal, true);
});

test('attachActiveToolCallsToAssistant: attaches every call and cuts the content at the earliest one', () => {
    const later = parsedCall(grepTool, { query: 'old sword' });
    const earlier = parsedCall(memoryTool);
    const content = `She pauses.${earlier.raw}\n\n\nHe nods.${later.raw}`;
    earlier.index = content.indexOf(earlier.raw);
    later.index = content.indexOf(later.raw);
    const message = assistantMessage({ content, reasoning: 'streamed reasoning' });

    const toolUis = attachActiveToolCallsToAssistant(message, [later, earlier]);

    assert.deepStrictEqual(message.toolCalls, toolUis);
    assert.deepStrictEqual(toolUis.map(toolUi => toolUi.callName), ['tool_grep_add', 'tool_memory_add'], 'list order is kept');
    assert.equal(message.content, 'She pauses.', 'the tool tags and everything after the first one leave the content');
    assert.equal(message.reasoning, 'streamed reasoning');
});

test('attachActiveToolCallsToAssistant: locates the raw text in the content when the call carries no index', () => {
    const call = parsedCall(webTool, { query: 'https://example.com/wiki/aster', index: undefined });
    const message = assistantMessage({ content: `Let me look that up.\n${call.raw}\n\nShe nods.` });

    const [toolUi] = attachActiveToolCallsToAssistant(message, [call]);

    assert.equal(message.content, 'Let me look that up.');
    assert.equal(toolUi.status, 'queued');
});

test('attachActiveToolCallsToAssistant: keeps the content when the calls match nothing in it', () => {
    const call = parsedCall(memoryTool, { index: undefined });
    const message = assistantMessage({ content: '  She pauses.\n\n\n\nHe nods.  ' });

    attachActiveToolCallsToAssistant(message, [call]);

    assert.equal(message.toolCalls.length, 1, 'the call is attached regardless');
    assert.equal(message.content, 'She pauses.\n\nHe nods.', 'only surrounding whitespace and long blank runs are normalised');
});

test('attachActiveToolCallsToAssistant: promotes the tracked receiving call and strips it from the content', () => {
    const { message, placeholder } = messageWithPlaceholder();
    const call = parsedCall(memoryTool, { index: 0 });
    message.content = call.raw;

    const [toolUi] = attachActiveToolCallsToAssistant(message, [call]);

    assert.strictEqual(toolUi, message.toolCalls[0]);
    assert.notStrictEqual(toolUi, placeholder);
    assert.equal(toolUi.id, placeholder.id);
    assert.equal(toolUi.query, 'the origin of the old sword');
    assert.equal(toolUi.status, 'queued');
    assert.equal(message.toolCalls.length, 1);
    assert.equal('_activeToolPendingUiId' in message, false);
    assert.equal(message.content, '');
});

test('attachActiveToolCallsToAssistant: accepts an options argument without changing the result', () => {
    const { call, content } = callInContent(memoryTool, 'She pauses.');
    const plain = assistantMessage({ content });
    const withOptions = assistantMessage({ content });

    attachActiveToolCallsToAssistant(plain, [call]);
    attachActiveToolCallsToAssistant(withOptions, [{ ...call }], { reveal: false });

    assert.deepStrictEqual(stripId(withOptions.toolCalls[0]), stripId(plain.toolCalls[0]));
    assert.equal(withOptions.content, plain.content);
    assert.equal(withOptions.skipReveal, plain.skipReveal);
});

// --- a call the user stopped ---
// The user presses stop while a call is still working: the call is filed as an
// error (history and the pipeline know nothing else), carrying one fixed text.
// The step list tells that apart from a real failure through these two helpers.

test('markActiveToolCallCancelled: files the call as an error carrying the cancelled text', () => {
    const { call } = callInContent(memoryTool, 'She pauses.');
    const toolUi = createActiveToolUi(call, 'running');

    markActiveToolCallCancelled(toolUi);

    assert.equal(toolUi.status, 'error');
    assert.equal(toolUi.error, ACTIVE_TOOL_CANCELLED_ERROR);
    assert.equal(toolUi.resultText, ACTIVE_TOOL_CANCELLED_ERROR, 'the detail block shows the text when nothing was produced');
    assert.equal(isCancelledActiveToolCall(toolUi), true);
});

test('markActiveToolCallCancelled: keeps a result the call had already produced', () => {
    const { call } = callInContent(memoryTool, 'She pauses.');
    const toolUi = createActiveToolUi(call, 'continuing');
    toolUi.resultText = '<active_tool_result name="记忆账本主动检索">';

    markActiveToolCallCancelled(toolUi);

    assert.equal(toolUi.status, 'error');
    assert.equal(toolUi.resultText, '<active_tool_result name="记忆账本主动检索">');
});

test('isCancelledActiveToolCall: only an error carrying the exact cancelled text', () => {
    const { call } = callInContent(memoryTool, 'She pauses.');
    const running = createActiveToolUi(call, 'running');
    const failed = { ...createActiveToolUi(call), status: 'error', error: '工具检索失败' };
    const done = { ...createActiveToolUi(call), status: 'done', error: ACTIVE_TOOL_CANCELLED_ERROR };
    const cancelled = { ...createActiveToolUi(call), status: 'error', error: ACTIVE_TOOL_CANCELLED_ERROR };

    assert.equal(isCancelledActiveToolCall(running), false);
    assert.equal(isCancelledActiveToolCall(failed), false, 'a real failure is not a cancellation');
    assert.equal(isCancelledActiveToolCall(done), false, 'the text alone does not make it cancelled');
    assert.equal(isCancelledActiveToolCall(cancelled), true);
    assert.equal(isCancelledActiveToolCall(null), false);
    assert.equal(isCancelledActiveToolCall(undefined), false);
});

// --- wiring: the one writer and the one reader ---

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

test('wiring: a user stop files the working calls through markActiveToolCallCancelled', () => {
    const app = read('../src/modules/app.mjs');
    const start = app.indexOf('const markActiveToolInlineWorkCancelled = () => {');
    assert.ok(start !== -1, 'markActiveToolInlineWorkCancelled exists');
    const body = app.slice(start, app.indexOf('return changed;', start));
    assert.match(body, /markActiveToolCallCancelled\(toolCall\);/);
    assert.match(app, /import \{[^}]*\bmarkActiveToolCallCancelled\b[^}]*\} from '\.\/active-tools-ui\.mjs';/);
});

test('wiring: the timeline step carries the cancelled flag and the step list shows "已中止" for it', () => {
    const app = read('../src/modules/app.mjs');
    const list = read('../src/components/chat/MessageList.vue');
    assert.match(app, /cancelled: isCancelledActiveToolCall\(toolCall\)/);
    assert.match(list, /\{\{ step\.cancelled \? '已中止' : '失败' \}\}/);
    // A cancelled step is no failure to the eye either: no red marker ring,
    // and the badge and the detail block take the amber look.
    assert.match(list, /'border-red-300': step\.status === 'error' && !step\.cancelled/);
    assert.ok((list.match(/step\.cancelled \? 'bg-amber-50\/70 text-amber-800 border-amber-100'/g) || []).length >= 1);
    assert.match(list, /step\.cancelled \? 'text-amber-800 bg-amber-50\/70 border-amber-100' : 'text-red-600 bg-red-50 border-red-100'/);
});

test('wiring: every class of the cancelled look has a dark-theme override', () => {
    const css = read('../assets/css/styles.css');
    const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Classes as the stylesheet spells them (an opacity modifier keeps its backslash).
    for (const token of ['bg-amber-50\\/70', 'text-amber-800', 'border-amber-100']) {
        const mapped = new RegExp(`\\[data-theme='dark'\\] \\.${escapeRe(token)}\\b`).test(css);
        assert.ok(mapped, `${token} is mapped in the dark theme`);
    }
});
