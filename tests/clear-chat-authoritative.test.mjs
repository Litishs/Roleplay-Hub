// Contract: clearChat is an authoritative storage operation (data-safety P0,
// plan §4.1). The 12-07 incident: clear relied on the diff save to derive
// deletes, so a stale baseline silently turned the clear into upsert-only and
// the old rows came back on reload. These assertions pin the new 11-step
// sequence: stop producers → drain the save queue → authoritative replaceChat
// → read-back verification → baseline re-anchor → awaited memory-key deletes
// → memory swap last → conditional toasts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');

const clearChatBody = () => {
    const from = app.indexOf('const clearChat = () => {');
    assert.ok(from >= 0, 'clearChat is defined in app.mjs');
    const to = app.indexOf('const getNativeFullscreenElement', from);
    assert.ok(to > from, 'clearChat section boundary is stable');
    return app.slice(from, to);
};

test('clearChat confirms with a branch-aware, irreversible warning', () => {
    const body = clearChatBody();
    assert.match(body, /当前分支/, 'the confirm copy must mention the current branch');
    assert.match(body, /此操作无法撤销/);
});

test('clearChat stops the producers before touching storage', () => {
    const body = clearChatBody();
    const stopGen = body.indexOf('stopGeneration()');
    const waitIdle = body.indexOf('await waitForConversationIdle()');
    const stopDraft = body.indexOf('stopDraftPersistence()');
    const clearImages = body.indexOf('clearPendingChatImages()');
    assert.ok(stopGen >= 0, 'generation must be aborted first');
    assert.ok(waitIdle > stopGen, 'the idle wait follows the abort');
    assert.ok(stopDraft > waitIdle, 'the draft timer stops once idle');
    assert.ok(clearImages > stopDraft, 'pending images clear with the producers');
    assert.match(body, /正在停止生成，请稍后再清空/, 'an unidle conversation must bail out with a warning');
});

test('clearChat drains the save queue before the authoritative replace', () => {
    const body = clearChatBody();
    const flush = body.indexOf('await flushPendingChatHistorySave()');
    const replace = body.indexOf("setScopedStoredValue('chat', scopeId, newHistory)");
    assert.ok(flush >= 0, 'the pending save queue must be drained');
    assert.ok(replace > flush, 'the replaceChat-channel write must come after the drain');
    assert.match(body, /await getScopedStoredValue\('chat', scopeId\)/, 'the stored result is read back');
});

test('clearChat verifies, re-anchors the baseline, then swaps memory', () => {
    const body = clearChatBody();
    const replace = body.indexOf("setScopedStoredValue('chat', scopeId, newHistory)");
    const verify = body.indexOf("getScopedStoredValue('chat', scopeId)");
    const baseline = body.indexOf('resetPersistedChatBaseline(scopeId, newHistory)');
    const memorySwap = body.indexOf('chatHistory.value = newHistory');
    assert.ok(verify > replace, 'verification follows the replace');
    assert.ok(baseline > verify, 'the baseline re-anchor follows verification');
    assert.ok(memorySwap > baseline, 'memory swaps only after the DB is authoritative');
    assert.match(body, /clear_verify_failed/, 'a verification miss is journaled');
    assert.match(body, /clear_chat_failed/, 'a replace failure is journaled');
    assert.match(body, /清空失败，原记录已保留，请稍后重试/);
    assert.match(body, /return;[\s\S]*?showToast\('清空失败/, 'a failed clear must not fall through to the memory swap');
});

test('clearChat deletes the registry-derived memory subset awaiting and collects failures (D1 + P2-A)', () => {
    const body = clearChatBody();
    // P2-A: the key subset comes from the scoped-keys registry, not a
    // hand-copied literal list.
    assert.match(body, /CLEAR_CHAT_MEMORY_FAMILIES\.map\(async \(name\)/, 'memory-key deletes iterate the registry subset');
    assert.match(body, /await deleteScopedStoredValue\(name, scopeId\);/, 'each subset key is deleted');
    assert.ok(!/\['memory_summaries', 'memory_profile', 'memory_ledger', 'classic_memories'\]/.test(body),
        'no hand-copied family list may remain in clearChat');
    assert.ok(!/deleteScopedStoredValue\('memory_summaries', scopeId\)\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(body),
        'the old silent .catch(() => {}) swallow is gone');
    assert.match(body, /memoryKeyFailures/, 'failures are collected for the partial-failure toast');
});

test('clearChat success toast is conditional on the memory-key cleanup', () => {
    const body = clearChatBody();
    const guard = body.indexOf('memoryKeyFailures.length > 0');
    const partialToast = body.indexOf('聊天已清空，但记忆数据清理失败');
    const successToast = body.indexOf("showToast('聊天记录、记忆和变量记录已清空'");
    assert.ok(guard >= 0 && partialToast > guard, 'the partial-failure toast sits in the failure branch');
    assert.ok(successToast > guard, 'the success toast is guarded, no longer unconditional');
});

test('clearChat marks classic memories unloaded so no empty row is rewritten', () => {
    const body = clearChatBody();
    assert.match(body, /_classicMemoriesLoaded = false/,
        'a cleared scope must not be re-persisted as an empty classic_memories key');
});

test('draft persistence rides the save queue so a clear can drain it', () => {
    const from = app.indexOf('const persistSingleDraft =');
    assert.ok(from >= 0, 'persistSingleDraft is defined in app.mjs');
    const to = app.indexOf('const startDraftPersistence', from);
    assert.ok(to > from);
    const body = app.slice(from, to);
    assert.match(body, /chatHistorySaveQueue = chatHistorySaveQueue\.then\(task, task\)/,
        'draft writes share the diff-save chain (flush drains both)');
});
