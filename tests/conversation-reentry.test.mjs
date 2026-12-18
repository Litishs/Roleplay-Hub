// Contract tests for the same-scope re-entry fast path in selectCharacter
// (useCardOperations.mjs, 2026-12-18). Mobile flow: backing out of a chat
// mid-generation must NOT stop the stream, and tapping the SAME conversation
// row again must re-enter without the scope-switch machinery — the busy
// guard would kill the stream and the storage reload would swap the
// chatHistory array under the live streaming pipeline. Switching to a
// DIFFERENT card while busy keeps today's stop-first semantics.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { computed, ref } from 'vue';
import { useCardOperations } from '../src/composables/useCardOperations.mjs';

function fixture(overrides = {}) {
    const characters = ref([{ uuid: 'old-card' }, { uuid: 'new-card', name: 'New card' }]);
    const currentCharacterIndex = ref(0);
    const chatHistory = ref([{ id: 'old-message' }]);
    const events = [];
    const toasts = [];
    const deps = {
        characters, currentCharacterIndex, chatHistory,
        currentCharacter: computed(() => characters.value[currentCharacterIndex.value]),
        isConversationBusy: ref(false), isAutoImageGenEnabled: ref(false),
        worldInfo: ref([]), recentGenerationTimes: ref([]), currentView: ref('home'),
        // Busy-guard sequence (different-card path): log the order so tests
        // can pin stop -> idle-wait -> save ahead of any scope work.
        stopGeneration: () => { events.push(['stop']); },
        waitForConversationIdle: async () => { events.push(['idle']); return true; },
        saveChatHistoryNow: async () => { events.push(['save-history']); },
        flushPendingChatHistorySave: async () => {},
        abortUiTemplateUpdate() {}, stopSpeaking() {},
        abortClassicBatchExtraction() {}, abortRollingSummary() {},
        readStoryBranchesForCharacter: async () => ({ activeBranchId: 'new-branch', branches: [] }),
        getStoryBranchScopeId: (uuid, id) => `${uuid}:${id}`,
        loadStoredChatHistory: async () => [{ id: 'new-message' }],
        setApplyingCharacterScopedData() {}, finishApplyingCharacterScopedData() {},
        saveGlobalUiTemplateRuntimeForCharacter() {}, loadGlobalUiTemplateRuntimeForCharacter() {},
        applyStoryBranchState() {},
        resetChatRenderWindow() {}, resetChatRenderWindowPreview() {},
        normalizeCharacterUiTemplates() {},
        getCombinedWorldInfo: () => [], combineRegexScriptsForCharacter() {},
        ensureDefaultUserRegex() {}, enforceSpecialRules() {},
        loadCharacterMemories: async () => {},
        scrollChatToBottom: async () => { events.push(['scroll']); },
        beginEarlyPagePush: (view) => { events.push(['early-begin', view]); return true; },
        abortEarlyPagePush: () => { events.push(['early-abort']); },
        saveData() {},
        showToast: (...args) => { toasts.push(args); },
        getDb: () => ({}), initDB: async () => {}, persistCharactersNow: async () => {},
        ...overrides,
    };
    return { ...useCardOperations(deps), deps, events, toasts };
}

test('re-entering the active conversation while busy keeps the stream and skips the scope switch', async () => {
    const state = fixture({ isConversationBusy: ref(true) });
    // Tapping the ALREADY-active row mid-generation: only the view flip and
    // the scroll happen — no stop, no storage reload, no save cycle, no toast.
    await state.selectCharacter(0);
    assert.equal(state.deps.currentView.value, 'chat', 're-entry must flip back into the chat view');
    assert.deepEqual(state.events, [['scroll']], 'only scrollChatToBottom may run');
    assert.equal(state.deps.currentCharacterIndex.value, 0, 'active card unchanged');
    assert.equal(state.deps.chatHistory.value[0].id, 'old-message', 'live history array untouched');
    assert.equal(state.deps.chatHistory.value.length, 1, 'no reload swap under the streaming pipeline');
    assert.deepEqual(state.toasts, [], 'no "stopping generation" toast on re-entry');
});

test('re-entering the active conversation while idle also skips the pointless scope reload', async () => {
    const state = fixture();
    await state.selectCharacter(0);
    assert.equal(state.deps.currentView.value, 'chat');
    assert.deepEqual(state.events, [['scroll']], 'no early push, no storage reads, no save cycle');
    assert.equal(state.deps.chatHistory.value[0].id, 'old-message', 'in-memory state stays authoritative');
});

test('switching to a different card while busy still stops the stream before the scope switch', async () => {
    const state = fixture({ isConversationBusy: ref(true) });
    await state.selectCharacter(1);
    // Requested semantic (2026-12-18): leaving a generation alive is scoped
    // to same-card re-entry; an actual card switch interrupts it as before.
    assert.deepEqual(state.events.slice(0, 3),
        [['stop'], ['idle'], ['save-history']],
        'busy guard sequence must stay stop -> idle-wait -> save');
    assert.ok(state.events.some(([name]) => name === 'early-begin'),
        'the scope switch proceeds after the stop');
    // The interruption must be observable (device feedback: a silent cut
    // read as "nothing happened to the generation").
    assert.deepEqual(state.toasts[0], ['已中断「原卡」的生成', 'info'],
        'an info toast names the interrupted card after a successful stop');
    assert.equal(state.deps.currentCharacterIndex.value, 1, 'switch committed');
    assert.equal(state.deps.chatHistory.value[0].id, 'new-message', 'target history loaded');
    assert.equal(state.deps.currentView.value, 'chat');
});

test('source contract: the fast path precedes the busy guard and decides identity by uuid', async () => {
    const source = await readFile(new URL('../src/composables/useCardOperations.mjs', import.meta.url), 'utf8');
    const fastPathAt = source.indexOf('Same-scope re-entry fast path');
    const busyGuardAt = source.indexOf('if (isConversationBusy.value)');
    assert.ok(fastPathAt !== -1, 'fast-path comment present');
    assert.ok(busyGuardAt !== -1, 'busy guard present');
    assert.ok(fastPathAt < busyGuardAt, 'fast path must run before the busy guard can stop anything');
    const segment = source.slice(fastPathAt, busyGuardAt);
    assert.match(segment, /targetChar\?\.uuid/, 'target must have a uuid (startup fallback index stays on the slow path)');
    assert.match(segment, /targetChar\.uuid === currentCharacter\.value\?\.uuid/,
        'identity is the storage scope key, not the positional roster index');
    assert.match(segment, /currentView\.value = 'chat'/, 're-entry flips the view');
    assert.ok(!segment.includes('stopGeneration'), 'the fast path must not stop generation');
    assert.ok(!segment.includes('loadStoredChatHistory'), 'the fast path must not reload the scope');
    assert.match(segment, /!isNewImport/, 'a fresh import never fast-paths');
});
