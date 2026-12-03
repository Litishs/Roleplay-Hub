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
    // 2026-12-03: the INITIAL floor yields while an entry preview owns the
    // window (a conversation switch REPLACES chatHistory and fires this
    // watcher right after the preview reset - a hard floor would instantly
    // heal the trim away). Outside the preview the floor is unconditional.
    assert.match(watcherBody, /const initialFloor = chatPreviewWindowActive \? 0 : CHAT_RENDER_INITIAL_LIMIT;\s*\n?\s*chatRenderLimit\.value = Math\.min\(CHAT_RENDER_MAX_LIMIT, Math\.max\(initialFloor, chatRenderLimit\.value\), newLength\)/,
        'the watcher still clamps the limit by policy, with the preview-aware floor');
    assert.doesNotMatch(watcherBody, /wasAtTail/,
        'no wasAtTail gate - the gate was a ratchet that made one transient desync permanent');
});

test('character entry renders a tail preview and grows to the full window at idle', async () => {
    // 2026-12-03 device finding: the full 20-row entry render was the biggest
    // markdown long-task on the tap->entry path (~580ms of blocked main
    // thread), yet only the last few floors sit above the fold after
    // scrollChatToBottom. selectCharacter renders a 6-floor preview; the
    // growth to the standard window runs after the entry settles (600ms +
    // idle, capped), so scrolling up into the history stays seamless. A send
    // before the growth heals the window through the length watcher above;
    // scrolling up arms the batch loader as before.
    const source = await read('src/modules/app.mjs');
    const cardOps = await read('src/composables/useCardOperations.mjs');
    assert.match(source, /const CHAT_RENDER_ENTRY_PREVIEW = 6;/);
    assert.match(source, /let chatPreviewWindowActive = false;/);
    assert.match(source, /const resetChatRenderWindowPreview = \(\) => \{\s*chatPreviewWindowActive = true;\s*\n?\s*chatRenderLimit\.value = Math\.min\(CHAT_RENDER_ENTRY_PREVIEW, chatHistory\.value\.length\);\s*\n?\s*chatRenderStart\.value = Math\.max\(0, chatHistory\.value\.length - chatRenderLimit\.value\);\s*\n?\s*isChatTopUnlockArmed = true;/);
    // The growth path reuses the batch loader (anchor-preserving, skipReveal
    // on the added floors) and never exceeds the standard initial window.
    // It retires the preview first so the watcher floor applies again.
    assert.match(source, /const growChatRenderWindowToInitial = \(\) => \{\s*chatPreviewWindowActive = false;\s*\n?\s*if \(chatRenderLimit\.value >= CHAT_RENDER_INITIAL_LIMIT\) return;\s*\n?\s*const missing = CHAT_RENDER_INITIAL_LIMIT - chatRenderLimit\.value;\s*\n?\s*if \(missing <= 0 \|\| hiddenChatMessageCount\.value <= 0\) return;\s*\n?\s*loadEarlierChatMessages\(missing\);/);
    assert.match(source, /chatPreviewGrowTimer = setTimeout\(\(\) => \{[\s\S]{0,400}requestIdleCallback\(\(\) => \{\s*chatPreviewGrowIdleHandle = 0;\s*growChatRenderWindowToInitial\(\);/);
    // selectCharacter takes the preview reset (full-window reset stays the
    // fallback for fixtures/callers without it).
    assert.match(cardOps, /\(resetChatRenderWindowPreview \|\| resetChatRenderWindow\)\(\);/);
});

test('loaded floors render at rest: no per-bubble entrance replay on entry', async () => {
    // 2026-12-03 smoothness batch: prepareLoadedChatHistoryForDisplay armed
    // shouldAnimate on EVERY loaded floor - 20 bubbles of animation
    // bookkeeping stacked onto the entry long-tasks, and a second entrance
    // fade racing the panel-level page-in-reveal. The panel reveal is the
    // entry animation; loaded floors render at rest (same stance the
    // swipe-switch path already pins).
    const source = await read('src/modules/app.mjs');
    const fnStart = source.indexOf('const prepareLoadedChatHistoryForDisplay');
    const fnBody = source.slice(fnStart, source.indexOf('};', fnStart));
    assert.ok(fnStart !== -1, 'prepareLoadedChatHistoryForDisplay exists');
    assert.match(fnBody, /delete msg\.skipReveal;[\s\S]{0,600}?msg\.shouldAnimate = false;/);
    assert.doesNotMatch(fnBody, /msg\.shouldAnimate = true;/,
        'loaded floors must not replay the per-bubble entrance animation');
});
