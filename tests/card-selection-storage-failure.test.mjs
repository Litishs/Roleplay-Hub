import test from 'node:test';
import assert from 'node:assert/strict';
import { computed, ref } from 'vue';
import { useCardOperations } from '../src/composables/useCardOperations.mjs';

function fixture(overrides = {}) {
    const characters = ref([{ uuid: 'old-card' }, { uuid: 'new-card', name: 'New card' }]);
    const currentCharacterIndex = ref(0);
    const chatHistory = ref([{ id: 'old-message' }]);
    const branch = ref('old-branch');
    const events = [];
    const toasts = [];
    let applying = false;
    const deps = {
        characters, currentCharacterIndex, chatHistory,
        currentCharacter: computed(() => characters.value[currentCharacterIndex.value]),
        isConversationBusy: ref(false), isAutoImageGenEnabled: ref(false),
        worldInfo: ref([]), recentGenerationTimes: ref([]), currentView: ref('cards'),
        flushPendingChatHistorySave: async () => {},
        abortUiTemplateUpdate() {}, stopSpeaking() {},
        abortVectorBatchExtraction() {}, abortClassicBatchExtraction() {}, abortRollingSummary() {},
        readStoryBranchesForCharacter: async () => ({ activeBranchId: 'new-branch', branches: [] }),
        getStoryBranchScopeId: (uuid, id) => `${uuid}:${id}`,
        loadStoredChatHistory: async () => [{ id: 'new-message' }],
        setApplyingCharacterScopedData: value => { applying = value; },
        saveGlobalUiTemplateRuntimeForCharacter(char) { events.push(['save-runtime', char.uuid, branch.value]); },
        applyStoryBranchState(state) {
            assert.equal(applying, true, 'scope watchers must be guarded during the switch');
            events.push(['apply-branch']);
            branch.value = state.activeBranchId;
        },
        resetChatRenderWindow() {}, normalizeCharacterUiTemplates() {},
        // 2026-12-03 smoothness batch: the early-armed push (sheet slides at
        // the tap) and the entry preview window, logged so the tests can pin
        // the arm/abort ordering around the storage reads.
        beginEarlyPagePush: (view) => { events.push(['early-begin', view]); return true; },
        abortEarlyPagePush: () => { events.push(['early-abort']); },
        resetChatRenderWindowPreview: () => { events.push(['preview-reset']); },
        loadGlobalUiTemplateRuntimeForCharacter() {}, getCombinedWorldInfo: () => [],
        combineRegexScriptsForCharacter() {}, finishApplyingCharacterScopedData() {},
        ensureDefaultUserRegex() {}, enforceSpecialRules() {},
        loadCharacterMemories: async () => {}, scrollChatToBottom: async () => {},
        saveData() { events.push(['save', currentCharacterIndex.value, branch.value, chatHistory.value[0].id]); },
        showToast: (...args) => toasts.push(args),
        ...overrides,
    };
    return { ...useCardOperations(deps), deps, branch, events, toasts };
}

test('failed chat reads preserve the current character, history, and branch while pending and after rejection', async () => {
    let rejectRead;
    let signalRead;
    const started = new Promise(resolve => { signalRead = resolve; });
    const pending = new Promise((_, reject) => { rejectRead = reject; });
    const state = fixture({
        loadStoredChatHistory: async (_char, _index, scope) => {
            assert.equal(scope, 'new-card:new-branch', 'read the staged target branch');
            signalRead();
            return pending;
        },
    });
    const selection = state.selectCharacter(1);
    await started;
    const assertUnchanged = () => {
        assert.equal(state.deps.currentCharacterIndex.value, 0);
        assert.equal(state.deps.chatHistory.value[0].id, 'old-message');
        assert.equal(state.branch.value, 'old-branch');
    };
    assertUnchanged();
    // The early push armed at the tap (sheet sliding); the pending read has
    // not resolved, so nothing is committed and nothing retracted yet.
    assert.deepEqual(state.events, [['early-begin', 'chat']]);
    rejectRead(new Error('Synthetic unreadable chat'));
    await selection;
    assertUnchanged();
    // The storage failure retracts the armed push - never leave a landed
    // sheet over the list with no navigation behind it.
    assert.deepEqual(state.events, [['early-begin', 'chat'], ['early-abort']]);
    assert.equal(state.toasts[0][1], 'error');
});

test('failed branch reads do not read or save a different conversation', async () => {
    const state = fixture({
        readStoryBranchesForCharacter: async () => { throw new Error('Synthetic unreadable branch'); },
        loadStoredChatHistory: async () => assert.fail('chat read must not start'),
    });
    await state.selectCharacter(1);
    assert.equal(state.deps.currentCharacterIndex.value, 0);
    assert.equal(state.deps.chatHistory.value[0].id, 'old-message');
    assert.equal(state.branch.value, 'old-branch');
    // Armed at the tap, retracted by the failed branch read.
    assert.deepEqual(state.events, [['early-begin', 'chat'], ['early-abort']]);
    assert.equal(state.toasts[0][1], 'error');
});

test('successful selection arms the early push, previews the window, saves the previous runtime before committing, and defers memories', async () => {
    const state = fixture();
    await state.selectCharacter(1);
    assert.deepEqual(state.events, [
        ['early-begin', 'chat'],
        ['save-runtime', 'old-card', 'old-branch'],
        ['apply-branch'],
        ['preview-reset'],
        ['save', 1, 'new-branch', 'new-message'],
    ]);
});
