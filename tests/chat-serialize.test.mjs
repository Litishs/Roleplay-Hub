// Runtime (ESM import) tests for src/modules/chat-serialize.mjs.
// The module moved out of app.mjs in architecture slimming B2. The app's
// unwrap reads Vue.toRaw; here a plain deep clone stands in for it, since the
// serializer only relies on getting plain data back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_RUNTIME_ONLY_FIELDS, serializeChatMessage } from '../src/modules/chat-serialize.mjs';

const unwrap = (value) => JSON.parse(JSON.stringify(value));

// --- CHAT_RUNTIME_ONLY_FIELDS ---

test('CHAT_RUNTIME_ONLY_FIELDS: holds the runtime-only message fields', () => {
    assert.deepEqual([...CHAT_RUNTIME_ONLY_FIELDS].sort(), [
        'shouldAnimate', 'skipReveal', 'isEditing_Message', 'editContent',
        'isCotOpen', 'isReasoningOpen', 'isReasoningUserToggled', 'isReasoningAutoCollapsed',
        'styleFilterHits'
    ].sort());
});

test('CHAT_RUNTIME_ONLY_FIELDS: does not contain anything a stored message needs', () => {
    // Persistence passthrough: these must survive a save and reload.
    for (const field of ['swipes', 'activeSwipeIndex', 'content', 'role', 'toolCalls', 'usage']) {
        assert.equal(CHAT_RUNTIME_ONLY_FIELDS.has(field), false, field);
    }
});

// --- runtime-only fields ---

test('serializeChatMessage: removes every runtime-only field', () => {
    const message = { id: 'm1', role: 'assistant', content: 'hi' };
    for (const field of CHAT_RUNTIME_ONLY_FIELDS) message[field] = 'x';
    const stored = serializeChatMessage(message, unwrap);
    for (const field of CHAT_RUNTIME_ONLY_FIELDS) {
        assert.equal(field in stored, false, field);
    }
    assert.equal(stored.content, 'hi');
});

test('serializeChatMessage: style filter hits never reach storage', () => {
    const stored = serializeChatMessage({ id: 'm1', styleFilterHits: [{ term: 'x' }] }, unwrap);
    assert.equal('styleFilterHits' in stored, false);
});

test('serializeChatMessage: removes every underscore-prefixed field', () => {
    const stored = serializeChatMessage({ id: 'm1', _activeToolPendingUiId: 'p', _draft: true, content: 'x' }, unwrap);
    assert.deepEqual(Object.keys(stored).sort(), ['content', 'id', 'storageStatus']);
});

test('serializeChatMessage: keeps an underscore in the middle of a field name', () => {
    const stored = serializeChatMessage({ id: 'm1', some_field: 1 }, unwrap);
    assert.equal(stored.some_field, 1);
});

// --- stored fields survive ---

test('serializeChatMessage: keeps swipes and the active swipe index', () => {
    const message = { id: 'm1', swipes: ['a', 'b'], activeSwipeIndex: 1 };
    assert.deepEqual(serializeChatMessage(message, unwrap), {
        id: 'm1', swipes: ['a', 'b'], activeSwipeIndex: 1, storageStatus: 'final'
    });
});

test('serializeChatMessage: keeps nested data such as tool calls and usage', () => {
    const message = {
        id: 'm1',
        toolCalls: [{ id: 't1', query: 'sword', status: 'done' }],
        usage: { inputTokens: 10, outputTokens: 5 }
    };
    const stored = serializeChatMessage(message, unwrap);
    assert.deepEqual(stored.toolCalls, message.toolCalls);
    assert.deepEqual(stored.usage, message.usage);
});

// --- id ---

test('serializeChatMessage: keeps the id a message already has', () => {
    assert.equal(serializeChatMessage({ id: 'm1' }, unwrap).id, 'm1');
});

test('serializeChatMessage: generates an id for a message that has none', () => {
    const stored = serializeChatMessage({ content: 'x' }, unwrap);
    assert.match(stored.id, /^[0-9a-f-]{36}$/);
});

test('serializeChatMessage: writes the generated id back onto the live message', () => {
    const message = { content: 'x' };
    const stored = serializeChatMessage(message, unwrap);
    assert.equal(message.id, stored.id);
});

test('serializeChatMessage: a missing message still gets an id (the history can hold null)', () => {
    assert.ok(serializeChatMessage(null, unwrap).id);
    assert.ok(serializeChatMessage(undefined, unwrap).id);
});

// --- storageStatus ---

test('serializeChatMessage: storageStatus defaults to final', () => {
    assert.equal(serializeChatMessage({ id: 'm1' }, unwrap).storageStatus, 'final');
});

test('serializeChatMessage: keeps the storageStatus a message already has', () => {
    assert.equal(serializeChatMessage({ id: 'm1', storageStatus: 'draft' }, unwrap).storageStatus, 'draft');
});

test('serializeChatMessage: the status override wins over the message own status', () => {
    assert.equal(serializeChatMessage({ id: 'm1', storageStatus: 'draft' }, unwrap, 'final').storageStatus, 'final');
    assert.equal(serializeChatMessage({ id: 'm1' }, unwrap, 'draft').storageStatus, 'draft');
});

test('serializeChatMessage: an empty override falls back to the message own status', () => {
    assert.equal(serializeChatMessage({ id: 'm1', storageStatus: 'draft' }, unwrap, '').storageStatus, 'draft');
});

// --- plain data ---

test('serializeChatMessage: returns what the unwrap function produced, not the live message', () => {
    const message = { id: 'm1', nested: { a: 1 } };
    const stored = serializeChatMessage(message, unwrap);
    assert.notEqual(stored, message);
    assert.notEqual(stored.nested, message.nested);
    assert.deepEqual(stored.nested, message.nested);
});

test('serializeChatMessage: passes the message to the unwrap function unchanged', () => {
    let received;
    serializeChatMessage({ id: 'm1' }, (value) => { received = value; return { ...value }; });
    assert.deepEqual(received, { id: 'm1' });
});

test('serializeChatMessage: hands an empty object to unwrap when there is no message', () => {
    let received;
    serializeChatMessage(null, (value) => { received = value; return { ...value }; });
    assert.deepEqual(received, {});
});

test('serializeChatMessage: the original message keeps its runtime-only fields', () => {
    const message = { id: 'm1', skipReveal: true, _draft: true };
    serializeChatMessage(message, unwrap);
    assert.equal(message.skipReveal, true);
    assert.equal(message._draft, true);
});
