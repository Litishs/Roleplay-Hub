// Chat render-window tail contract (2026-11-28 device smoke test, bug1).
//
// The chat is a windowed list: chatRenderStart/chatRenderLimit slice
// chatHistory for rendering. The length watcher MUST slide the window to
// the tail on every length change WITHOUT a "wasAtTail" gate. The gate was
// a ratchet: one transient desync (end < length) made every later append
// skip the slide, so the newest user/assistant exchange stayed unrendered
// until a scroll happened to re-arm loadLaterChatMessages — an aborted
// stream never scrolls and a theme-switch remount does not either, which
// read as "latest messages invisible until a new send" on a real device.
// Sliding unconditionally is idempotent for the healthy tail-aligned case
// (same start/limit math) and self-heals any desync on the next append.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

test('chat length watcher always slides the render window to the tail', async () => {
    const source = await read('src/modules/app.mjs');
    const watcherStart = source.indexOf("watch(() => chatHistory.value.length, (newLength) =>");
    assert.ok(watcherStart !== -1, 'the chatHistory length watcher exists in app.mjs');
    const watcherBody = source.slice(watcherStart, source.indexOf('});', watcherStart));

    assert.match(watcherBody, /newLength - chatRenderLimit\.value/,
        'the watcher slides chatRenderStart to keep the tail rendered');
    assert.match(watcherBody, /Math\.min\(CHAT_RENDER_MAX_LIMIT, Math\.max\(CHAT_RENDER_INITIAL_LIMIT, chatRenderLimit\.value\), newLength\)/,
        'the watcher still clamps the limit by policy');
    assert.doesNotMatch(watcherBody, /wasAtTail/,
        'no wasAtTail gate - the gate was a ratchet that made one transient desync permanent');
});
