// Runtime (ESM import) tests for src/modules/api-error.mjs.
// The module moved out of app.mjs in architecture slimming C1. Expected
// strings mirror the output baseline collected on main 89c9006 before the
// move (documents/架构瘦身/C1-api-error-baseline.json) byte for byte.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getApiErrorStatus,
    formatApiErrorMessage,
    extractApiErrorMessage,
    createAbortReason,
    abortSafely,
    raceWithTimeout,
    friendlyNetworkErrorMessage
} from '../src/modules/api-error.mjs';

// --- getApiErrorStatus ---

test('getApiErrorStatus: reads the seven candidates in order', () => {
    assert.equal(getApiErrorStatus({ status: 400, statusCode: 500, code: 402, error: { status: 403 } }), 400);
    assert.equal(getApiErrorStatus({ statusCode: '502' }), '502');
    assert.equal(getApiErrorStatus({ code: 404 }), 404);
    assert.equal(getApiErrorStatus({ error: { status: 403 } }), 403);
    assert.equal(getApiErrorStatus({ error: { statusCode: 409 } }), 409);
    assert.equal(getApiErrorStatus({ error: { code: 418 } }), 418);
});

test('getApiErrorStatus: non-numeric candidates are skipped, the fallback is the last resort', () => {
    assert.equal(getApiErrorStatus({ status: 'abc', code: 404 }), 404);
    assert.equal(getApiErrorStatus(null, 500), 500);
    assert.equal(getApiErrorStatus({}, 500), 500);
    assert.equal(getApiErrorStatus({ status: '' }, '499'), '499');
});

test('getApiErrorStatus: nothing usable yields an empty string', () => {
    assert.equal(getApiErrorStatus(null), '');
    assert.equal(getApiErrorStatus({}), '');
});

test('getApiErrorStatus: a numeric zero status degrades to the empty string (documented quirk)', () => {
    // The `|| ''` sits outside find(), so the found 0 falls through to ''.
    // This is the shipped behavior, pinned here on purpose — not a bug to fix.
    assert.equal(getApiErrorStatus({ status: 0 }), '');
});

// --- formatApiErrorMessage ---

test('formatApiErrorMessage: a blank status means no API Error line', () => {
    assert.equal(formatApiErrorMessage(undefined, 'bad request'), 'bad request');
    assert.equal(formatApiErrorMessage(null, 'bad request'), 'bad request');
    assert.equal(formatApiErrorMessage('', 'plain text'), 'plain text');
});

test('formatApiErrorMessage: an empty detail degrades to the generic fallback', () => {
    assert.equal(formatApiErrorMessage(undefined, ''), '请求失败');
    assert.equal(formatApiErrorMessage(undefined, null), '请求失败');
    assert.equal(formatApiErrorMessage(500, ''), 'API Error: 500\n请求失败');
});

test('formatApiErrorMessage: the status rides on top of the detail', () => {
    assert.equal(formatApiErrorMessage(400, 'bad request'), 'API Error: 400\nbad request');
    assert.equal(
        formatApiErrorMessage(401, { message: 'token expired', code: 401 }),
        'API Error: 401\n{\n  "message": "token expired",\n  "code": 401\n}'
    );
});

// --- extractApiErrorMessage ---

test('extractApiErrorMessage: a string error becomes the detail', () => {
    assert.equal(extractApiErrorMessage({ error: 'string error' }), 'string error');
    assert.equal(extractApiErrorMessage({ statusCode: 502, error: 'bad gateway' }), 'API Error: 502\nbad gateway');
});

test('extractApiErrorMessage: error.message wins inside the error object, error.detail beats the payload', () => {
    assert.equal(extractApiErrorMessage({ error: { message: 'm', detail: 'd' } }), 'm');
    assert.equal(extractApiErrorMessage({ error: { detail: 'd' } }), 'd');
    assert.equal(extractApiErrorMessage({ error: { detail: 'ed' }, message: 'pm' }), 'ed');
});

test('extractApiErrorMessage: top-level message/detail are used when error is absent', () => {
    assert.equal(extractApiErrorMessage({ message: 'top level' }), 'top level');
    assert.equal(extractApiErrorMessage({ detail: 'top detail' }), 'top detail');
});

test('extractApiErrorMessage: the caller fallbackStatus fills in for a missing payload status', () => {
    assert.equal(extractApiErrorMessage({ error: { message: 'm' } }, 401), 'API Error: 401\nm');
    assert.equal(extractApiErrorMessage({ message: 'fallback message' }, 403), 'API Error: 403\nfallback message');
});

test('extractApiErrorMessage: an object without any detail message is shown as JSON', () => {
    // detail falls back to the error object itself, pretty-printed.
    assert.equal(extractApiErrorMessage({ error: {} }), '{}');
});

test('extractApiErrorMessage: a bare error object defers to the payload message/detail', () => {
    assert.equal(extractApiErrorMessage({ error: {}, message: 'top' }), 'top');
    assert.equal(extractApiErrorMessage({ error: {}, detail: 'top detail' }), 'top detail');
});

test('extractApiErrorMessage: a null error field falls through to the payload message/detail', () => {
    assert.equal(extractApiErrorMessage({ error: null }), '');
    assert.equal(extractApiErrorMessage({ error: null, message: 'top' }), 'top');
});

test('extractApiErrorMessage: no detail at all returns an empty string', () => {
    assert.equal(extractApiErrorMessage({ status: 500 }), '');
    assert.equal(extractApiErrorMessage({}), '');
    assert.equal(extractApiErrorMessage(null), '');
    assert.equal(extractApiErrorMessage('a string'), '');
});

// --- createAbortReason ---

test('createAbortReason: default and custom messages carry the AbortError name', () => {
    const defaulted = createAbortReason();
    assert.equal(defaulted.name, 'AbortError');
    assert.equal(defaulted.message, 'Operation aborted');
    const custom = createAbortReason('custom reason');
    assert.equal(custom.name, 'AbortError');
    assert.equal(custom.message, 'custom reason');
});

test('createAbortReason: prefers the DOMException constructor when the runtime has one', () => {
    const reason = createAbortReason();
    if (typeof DOMException === 'function') {
        assert.ok(reason instanceof DOMException, 'a real DOMException in DOM-capable runtimes');
    } else {
        assert.ok(reason instanceof Error, 'a plain Error fallback elsewhere');
    }
});

// --- abortSafely ---

test('abortSafely: aborts a live controller with an AbortError reason', () => {
    const controller = new AbortController();
    assert.equal(abortSafely(controller, 'stop now'), undefined);
    assert.equal(controller.signal.aborted, true);
    assert.equal(controller.signal.reason.name, 'AbortError');
    assert.equal(controller.signal.reason.message, 'stop now');
});

test('abortSafely: leaves an already-aborted controller (and its reason) alone', () => {
    const controller = new AbortController();
    const first = new Error('first');
    controller.abort(first);
    abortSafely(controller, 'second');
    assert.equal(controller.signal.reason, first);
});

test('abortSafely: a null controller is a no-op', () => {
    assert.equal(abortSafely(null, 'x'), undefined);
});

// --- raceWithTimeout ---

test('raceWithTimeout: a settled operation wins and its value comes through', async () => {
    assert.equal(await raceWithTimeout(Promise.resolve('ok'), 1000), 'ok');
    // The first argument is a started Promise, not a factory: a plain value is resolved as-is.
    assert.equal(await raceWithTimeout(42, 10), 42);
});

test('raceWithTimeout: times out and onTimeout sees the very error the race rejects with', async () => {
    const pending = new Promise(() => { });
    let seen = null;
    let rejected = null;
    try {
        await raceWithTimeout(pending, 5, (error) => { seen = error; }, 'Operation timed out');
    } catch (error) {
        rejected = error;
    }
    assert.ok(seen, 'onTimeout ran');
    assert.equal(rejected, seen, 'onTimeout receives the exact rejection error');
    assert.equal(rejected.name, 'AbortError');
    assert.equal(rejected.message, 'Operation timed out');
});

test('raceWithTimeout: the timeout message is customizable', async () => {
    const pending = new Promise(() => { });
    await assert.rejects(
        raceWithTimeout(pending, 5, null, 'first byte timed out'),
        (error) => error.name === 'AbortError' && error.message === 'first byte timed out'
    );
});

test('raceWithTimeout: the default timeout message is Operation timed out', async () => {
    const pending = new Promise(() => { });
    await assert.rejects(
        raceWithTimeout(pending, 5),
        (error) => error.name === 'AbortError' && error.message === 'Operation timed out'
    );
});

test('raceWithTimeout: removes the abort listener once the race settles', async () => {
    // Duck-typed signal: the helper only needs aborted/reason and the two
    // listener methods, so the cleanup contract is observable directly.
    const events = [];
    const registered = new Map();
    const signal = {
        aborted: false,
        reason: null,
        addEventListener(name, handler) { registered.set(name, handler); events.push(['add', name]); },
        removeEventListener(name, handler) { events.push(['remove', name, handler === registered.get(name)]); }
    };
    const result = await raceWithTimeout(Promise.resolve('ok'), 1000, null, 'x', signal);
    assert.equal(result, 'ok');
    assert.deepEqual(events[0], ['add', 'abort']);
    assert.equal(events.length, 2, 'exactly one add and one remove');
    assert.equal(events[1][0], 'remove');
    assert.equal(events[1][1], 'abort');
    assert.equal(events[1][2], true, 'the very handler that was registered gets removed');
});

test('raceWithTimeout: the operation rejecting itself rejects the race', async () => {
    await assert.rejects(
        raceWithTimeout(Promise.reject(new Error('op failed')), 1000),
        { name: 'Error', message: 'op failed' }
    );
});

test('raceWithTimeout: an already-aborted signal rejects with the signal reason', async () => {
    const controller = new AbortController();
    const reason = new Error('user stop');
    controller.abort(reason);
    await assert.rejects(
        raceWithTimeout(new Promise(() => { }), 5000, null, 'x', controller.signal),
        (error) => error === reason
    );
});

test('raceWithTimeout: a signal aborting mid-flight rejects with the signal reason', async () => {
    const controller = new AbortController();
    const reason = new Error('user stop');
    setTimeout(() => controller.abort(reason), 5);
    await assert.rejects(
        raceWithTimeout(new Promise(() => { }), 60000, null, 'x', controller.signal),
        (error) => error === reason
    );
});

test('raceWithTimeout: an abort without a reason rejects with the default AbortError', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);
    await assert.rejects(
        raceWithTimeout(new Promise(() => { }), 60000, null, 'x', controller.signal),
        (error) => error.name === 'AbortError' && /abort/i.test(error.message)
    );
});

// --- friendlyNetworkErrorMessage ---

test('friendlyNetworkErrorMessage: the watchdog timeout phases get their own copy', () => {
    assert.equal(
        friendlyNetworkErrorMessage({ name: 'AbortError', message: 'first byte timed out' }),
        '连接超时：服务器长时间未响应，请检查网络或稍后重试（可在 设置 → API 连接与服务 → 聊天参数 中调整）'
    );
    assert.equal(
        friendlyNetworkErrorMessage({ name: 'AbortError', message: 'first token timed out' }),
        '模型响应超时：长时间未收到输出。推理型模型思考较久属正常现象，可在 设置 → API 连接与服务 → 聊天参数 中调大等待时间'
    );
    assert.equal(
        friendlyNetworkErrorMessage({ name: 'AbortError', message: 'stream idle timed out' }),
        '生成中断：输出长时间没有新内容，请重试或检查网络（流式空闲阈值可在 设置 → API 连接与服务 → 聊天参数 中调整）'
    );
    assert.equal(
        friendlyNetworkErrorMessage({ name: 'AbortError', message: 'TIMED OUT' }),
        '请求超时（长时间无响应），请检查网络或稍后重试'
    );
});

test('friendlyNetworkErrorMessage: network failures map to the CORS hint', () => {
    const expected = '网络请求失败：可能是 CORS 限制、网络不可用或服务端无响应';
    assert.equal(friendlyNetworkErrorMessage(new TypeError('Failed to fetch')), expected);
    assert.equal(friendlyNetworkErrorMessage(new Error('NetworkError when attempting to fetch resource.')), expected);
    assert.equal(friendlyNetworkErrorMessage(new Error('NetworkRequestFailed')), expected);
    assert.equal(friendlyNetworkErrorMessage(new Error('Load failed')), expected);
});

test('friendlyNetworkErrorMessage: a timeout on a non-abort error passes through untouched', () => {
    assert.equal(friendlyNetworkErrorMessage(new Error('timed out but not an abort')), 'timed out but not an abort');
});

test('friendlyNetworkErrorMessage: anything else is returned as-is', () => {
    assert.equal(friendlyNetworkErrorMessage(new Error('plain message')), 'plain message');
    assert.equal(friendlyNetworkErrorMessage('a string'), 'a string');
    assert.equal(friendlyNetworkErrorMessage(null), '');
    assert.equal(friendlyNetworkErrorMessage(), '');
});
