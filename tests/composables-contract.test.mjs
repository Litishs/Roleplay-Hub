// Contract tests for the Phase 2 composables extraction pattern.
//
// Locks the pattern established by the pilot extraction (useMemorySystem):
// - Domain state lives in src/composables/*.mjs, created and returned by a
//   single composable function; the composable holds NO business logic.
// - app.mjs imports the composable, calls it exactly once in setup(), and
//   destructures the returned properties at the original declaration sites
//   so every identifier keeps its previous name (provide("appContext") and
//   window.__RPH__ ctx contract unchanged).
// - Mutable module-level guards are destructured with `let` so existing
//   reassignment sites keep working.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isRef, isReactive } from 'vue';

const app = (await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const utilsSource = (await readFile(new URL('../src/modules/utils.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const memoryState = (await readFile(new URL('../src/composables/useMemorySystem.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const worldInfoState = (await readFile(new URL('../src/composables/useWorldInfo.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const characterSource = (await readFile(new URL('../src/composables/useCharacterState.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const uiStateSource = (await readFile(new URL('../src/composables/useUiState.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const settingsStateSource = (await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// (arch slimming C1) the update glue lives in its own composable now
const appUpdate = (await readFile(new URL('../src/composables/useAppUpdate.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const apiConfigSource = (await readFile(new URL('../src/composables/useApiConfig.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const chatStateSource = (await readFile(new URL('../src/composables/useChatState.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const senderSource = (await readFile(new URL('../src/composables/useMessageSender.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const sourceOf = async (relative) => (await readFile(new URL(`../${relative}`, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const rendererSource = (await readFile(new URL('../src/composables/useTemplateRenderer.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const cardOpsSource = (await readFile(new URL('../src/composables/useCardOperations.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const _dataIoSource = (await readFile(new URL('../src/composables/useDataIO.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const backupRestoreSource = (await readFile(new URL('../src/composables/useBackupRestore.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The balance glue moved here in arch slimming C4.
const useProviderBalanceSource = (await readFile(new URL('../src/composables/useProviderBalance.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The provider selection glue moved here in arch slimming C5.
const useProviderConfigSource = (await readFile(new URL('../src/composables/useProviderConfig.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The model selection glue moved here in arch slimming C6.
const useModelSelectionSource = (await readFile(new URL('../src/composables/useModelSelection.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const dataLoaderSource = (await readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const pipelineSource = (await readFile(new URL('../src/composables/useUiTemplatePipeline.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The UI template library state and editor CRUD moved here in arch slimming C7.
const useUiTemplateStateSource = (await readFile(new URL('../src/composables/useUiTemplateState.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The UI template runtime ledger moved here in arch slimming C8.
const useUiTemplateRuntimeSource = (await readFile(new URL('../src/composables/useUiTemplateRuntime.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
// The main-model update chain moved here in arch slimming C9.
const useUiTemplateMainModelUpdatesSource = (await readFile(new URL('../src/composables/useUiTemplateMainModelUpdates.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const activeToolPipelineSource = (await readFile(new URL('../src/composables/useActiveToolPipeline.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const specialRulesSource = (await readFile(new URL('../src/composables/useSpecialRules.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const _rollingSummarySource = (await readFile(new URL('../src/composables/useRollingSummary.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const _regexPipelineSource = (await readFile(new URL('../src/composables/useRegexPipeline.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const branchingSource = (await readFile(new URL('../src/composables/useStoryBranching.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('useMemorySystem composable exists and is pure state', () => {
    assert.ok(memoryState.includes("import { ref, reactive } from 'vue';"), 'imports vue reactivity');
    assert.ok(memoryState.includes('export function useMemorySystem()'), 'named export');
    // pure state holder: no business logic allowed
    assert.ok(!memoryState.includes('fetch('), 'no network calls');
    assert.ok(!memoryState.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!memoryState.includes('saveData('), 'no persistence logic');
});

test('app.mjs wires useMemorySystem with single call and site destructuring', () => {
    assert.ok(app.includes("import { useMemorySystem } from '../composables/useMemorySystem.mjs';"), 'import');
    assert.equal(app.split('useMemorySystem()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const memorySystemState = useMemorySystem();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { showNoMemoryNeededModal } = memorySystemState;'));
    assert.ok(app.includes('const { showMemorySettings } = memorySystemState;'));
    assert.ok(app.includes('memorySettings,'));
    // mutable guards use let-destructuring
    assert.ok(app.includes('let {\n            _summaryInFlight,'));
});

test('the legacy fact layer (schemaLib/RPHMemorySchema) is fully removed', () => {
    // The producer (assets/js/memory-schema.js) was deleted in the P3
    // refactor (4eb3bee) but its consumers silently survived until the
    // 2026-09-06 audit removed them. Guard against any resurrection of the
    // dead-reference pattern.
    assert.ok(!app.includes('RPHMemorySchema'), 'no dead global reference');
    assert.ok(!app.includes('schemaLib'), 'schemaLib helper removed');
    for (const dead of ['loadMemoryFacts', 'saveMemoryFactsNow', 'startFactExtractionPatrol',
        'runFactMaintenance', 'restoreArchivedFact', 'parseFactExtractionResponse']) {
        assert.ok(!app.includes(dead), `${dead} removed from app.mjs`);
    }
});

test('app.mjs no longer declares memory state inline', () => {
    assert.ok(!app.includes('const memories = ref('), 'memories moved to composable');
    assert.ok(!app.includes('const memorySettings = reactive('), 'memorySettings moved to composable');
    assert.ok(!app.includes('const memoryFacts = ref('), 'memoryFacts moved to composable');
    assert.ok(!app.includes('const showMemorySettings = ref('), 'panel flag moved to composable');
    // general data-load guards stay in app.mjs (not memory domain)
    assert.ok(app.includes('let _initComplete = false;'));
    assert.ok(app.includes('let _dataLoadFailed = false;'));
    assert.ok(app.includes('let _isApplyingCharacterScopedData = false;'));
});

test('useMemorySystem returns live reactive state (runtime)', async () => {
    const { useMemorySystem } = await import('../src/composables/useMemorySystem.mjs');
    const state = useMemorySystem();
    // a second call must return an independent instance (no module-level shared state)
    const other = useMemorySystem();
    assert.notEqual(state.classicMemories, other.classicMemories, 'independent instances per call');
    assert.notEqual(state.memoryLedger, other.memoryLedger, 'independent instances per call');

    assert.ok(isRef(state.classicMemories) && Array.isArray(state.classicMemories.value));
    assert.ok(isReactive(state.memorySettings), 'memorySettings is reactive');
    assert.equal(state.memorySettings.enabled, false);
    assert.equal(state.memorySettings.keepFloors, 16);
    assert.equal(state.memorySettings.summaryBatchSize, 12);
    assert.equal(state.memorySettings.profileStaleAfter, 40);
    assert.ok(!('relations' in state.memorySettings), 'relations never lived in memory settings');
    // v6 L3: the vector/embedding knobs are gone from the settings shape.
    for (const dead of ['mode', 'embeddingBackend', 'embeddingModel', 'localEmbeddingModel',
        'vectorTopK', 'similarityThreshold', 'defaultDepth', 'vectorExtractedTurns', 'emptyTurns']) {
        assert.ok(!(dead in state.memorySettings), `${dead} must stay removed`);
    }

    for (const key of [
        'classicMemories', 'classicMemoryPage', 'memorySummaries', 'memoryProfile', 'memoryLedger',
        'summaryProgress', 'memoryGraphView', 'showNoMemoryNeededModal', 'showMemorySettings',
        'LIST_PAGE_SIZE', 'MIN_CONTEXT_FLOORS', 'SUMMARY_BATCH_SIZE_DEFAULT'
    ]) {
        assert.ok(key in state, `exposes ${key}`);
    }
    assert.equal(state.LIST_PAGE_SIZE, 10);
    // fact layer removed (2026-09-06 audit): the composable must not expose it
    for (const dead of ['memoryFacts', 'isFactExtracting', 'isFactMaintaining', 'factExtractProgress',
        'factMaintenancePreview', 'factBaselineStatus', 'factShowRecycleBin']) {
        assert.ok(!(dead in state), `${dead} must stay removed`);
    }
});

test('useWorldInfo composable exists and is pure state', () => {
    assert.ok(worldInfoState.includes("import { ref, reactive } from 'vue';"), 'imports vue reactivity');
    assert.ok(worldInfoState.includes('export function useWorldInfo()'), 'named export');
    assert.ok(!worldInfoState.includes('fetch('), 'no network calls');
    assert.ok(!worldInfoState.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!worldInfoState.includes('saveData('), 'no persistence logic');
});

test('app.mjs wires useWorldInfo with single call and site destructuring', () => {
    assert.ok(app.includes("import { useWorldInfo } from '../composables/useWorldInfo.mjs';"), 'import');
    assert.equal(app.split('useWorldInfo()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const worldInfoState = useWorldInfo();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { systemWorldInfoNames } = worldInfoState;'));
    assert.ok(app.includes('const { showWorldInfoEditor } = worldInfoState;'));
    assert.ok(app.includes('const { worldInfoPositionOptions } = worldInfoState;'));
    assert.ok(app.includes('const { globalWorldInfo, worldInfo } = worldInfoState;'));
    assert.ok(app.includes('const { showWorldInfoSettings } = worldInfoState;'));
    assert.ok(app.includes('const { worldInfoSettings } = worldInfoState;'));
    assert.ok(app.includes('const { editingWorldInfo, worldInfoKeysText } = worldInfoState;'));
    // currentHoverWorldInfo is no longer destructured in app.mjs — nothing read
    // it (2026-11-27 audit lint pass); the composable still exposes the ref.
    assert.ok(!app.includes('const { currentHoverWorldInfo } = worldInfoState;'), 'hover destructure removed as dead');
    // data-IO export type moved to useDataIO (Phase 2.2); chat-context trigger
    // records moved to useChatState (locked in the useChatState wiring test)
    assert.ok(!app.includes('const exportType = ref(null);'), 'exportType moved to useDataIO');
});

test('app.mjs no longer declares world info state inline', () => {
    assert.ok(!app.includes('const worldInfo = ref('), 'worldInfo moved to composable');
    assert.ok(!app.includes('const globalWorldInfo = ref('), 'globalWorldInfo moved to composable');
    assert.ok(!app.includes('const worldInfoSettings = reactive('), 'worldInfoSettings moved to composable');
    assert.ok(!app.includes('const editingWorldInfo = reactive('), 'editingWorldInfo moved to composable');
    assert.ok(!app.includes("const systemWorldInfoNames = ['自动生图'];"), 'system names moved to composable');
    assert.ok(!app.includes('const currentHoverWorldInfo = ref('), 'hover state moved to composable');
});

test('useWorldInfo returns live reactive state (runtime)', async () => {
    const { useWorldInfo } = await import('../src/composables/useWorldInfo.mjs');
    const state = useWorldInfo();
    const other = useWorldInfo();
    assert.notEqual(state.worldInfo, other.worldInfo, 'independent instances per call');

    assert.ok(isRef(state.worldInfo) && Array.isArray(state.worldInfo.value));
    assert.ok(isRef(state.globalWorldInfo) && Array.isArray(state.globalWorldInfo.value));
    assert.ok(isReactive(state.worldInfoSettings), 'worldInfoSettings is reactive');
    assert.equal(state.worldInfoSettings.scanDepth, 2);
    assert.equal(state.worldInfoSettings.maxDepth, 0);
    assert.ok(isReactive(state.editingWorldInfo), 'editingWorldInfo is reactive');
    assert.deepEqual(state.systemWorldInfoNames, ['自动生图']);
    assert.equal(state.worldInfoPositionOptions.length, 7);
    assert.ok(state.worldInfoPositionOptions.every(opt => 'group' in opt && 'value' in opt && 'label' in opt));

    for (const key of [
        'showWorldInfoEditor', 'showWorldInfoSettings', 'worldInfoKeysText',
        'currentHoverWorldInfo'
    ]) {
        assert.ok(isRef(state[key]), `exposes ref ${key}`);
    }
});

test('useCharacterState composable exists and is pure state', () => {
    assert.ok(characterSource.includes("import { ref, reactive, computed } from 'vue';"), 'imports vue reactivity');
    assert.ok(characterSource.includes('export function useCharacterState()'), 'named export');
    assert.ok(!characterSource.includes('fetch('), 'no network calls');
    assert.ok(!characterSource.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!characterSource.includes('saveData('), 'no persistence logic');
});

test('app.mjs wires useCharacterState with single call and site destructuring', () => {
    assert.ok(app.includes("import { useCharacterState } from '../composables/useCharacterState.mjs';"), 'import');
    assert.equal(app.split('useCharacterState()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const characterState = useCharacterState();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { showCharacterEditor } = characterState;'));
    assert.ok(app.includes('const { characterDisplayLimit } = characterState;'));
    assert.ok(app.includes('const { characterSearchQuery } = characterState;'));
    assert.ok(app.includes('const { characters, showAddCharacterMenu, currentCharacterIndex } = characterState;'));
    assert.ok(app.includes('const { lastActiveCharacterId } = characterState;'));
    assert.ok(app.includes('const { editingCharacter, editorTab, isBatchDeleteMode, selectedCharacterIndices } = characterState;'));
    assert.ok(app.includes('const { showCharacterExportModal, characterToExportIndex } = characterState;'));
    assert.ok(app.includes('const { currentCharacter } = characterState;'));
    assert.ok(app.includes('const { isCharacterFavorite, filteredCharacters, displayedCharacters, loadMoreCharacters } = characterState;'));
});

test('app.mjs no longer declares character state inline', () => {
    assert.ok(!app.includes('const characters = ref('), 'characters moved to composable');
    assert.ok(!app.includes('const currentCharacter = computed('), 'currentCharacter moved to composable');
    assert.ok(!app.includes('const filteredCharacters = computed('), 'filteredCharacters moved to composable');
    assert.ok(!app.includes('const editingCharacter = reactive('), 'editingCharacter moved to composable');
    assert.ok(!app.includes('const characterSearchQuery = ref('), 'search query moved to composable');
    assert.ok(!app.includes('const showCharacterEditor = ref('), 'editor flag moved to composable');
});

test('useCharacterState returns live reactive state (runtime)', async () => {
    const { useCharacterState } = await import('../src/composables/useCharacterState.mjs');
    const state = useCharacterState();
    const other = useCharacterState();
    assert.notEqual(state.characters, other.characters, 'independent instances per call');

    assert.ok(isRef(state.characters) && Array.isArray(state.characters.value));
    assert.equal(state.currentCharacterIndex.value, -1);
    assert.equal(state.currentCharacter.value, null, 'no character selected initially');
    assert.ok(isReactive(state.editingCharacter), 'editingCharacter is reactive');
    assert.ok(state.selectedCharacterIndices.value instanceof Set);
    assert.equal(state.editorTab.value, 'basic');
    assert.equal(state.characterDisplayLimit.value, 8);

    // derived state reacts to collection mutations
    state.characters.value = [
        { uuid: 'a', name: 'Beta', favoriteAt: 0, createdAt: 1 },
        { uuid: 'b', name: 'Alpha', favoriteAt: 5, createdAt: 2 }
    ];
    assert.equal(state.currentCharacterIndex.value, -1);
    state.currentCharacterIndex.value = 0;
    assert.equal(state.currentCharacter.value.name, 'Beta');
    assert.equal(state.filteredCharacters.value[0].uuid, 'b', 'favorite sorts first');
    assert.equal(state.filteredCharacters.value[0].originalIndex, 1, 'original index preserved');
    state.characterSearchQuery.value = 'alpha';
    assert.equal(state.filteredCharacters.value.length, 1);
    assert.equal(state.displayedCharacters.value.length, 1);
    state.characterSearchQuery.value = '';
    assert.equal(state.displayedCharacters.value.length, 2);
    state.loadMoreCharacters();
    assert.equal(state.characterDisplayLimit.value, 16);
    assert.equal(state.isCharacterFavorite(state.characters.value[1]), true);
    assert.equal(state.getCharacterFavoriteTime(state.characters.value[0]), 0);
});

test('useUiState composable exists and is pure state', () => {
    assert.ok(uiStateSource.includes("import { ref, reactive } from 'vue';"), 'imports vue reactivity');
    assert.ok(uiStateSource.includes('export function useUiState()'), 'named export');
    assert.ok(!uiStateSource.includes('fetch('), 'no network calls');
    assert.ok(!uiStateSource.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!uiStateSource.includes('saveData('), 'no persistence logic');
});

test('app.mjs wires useUiState with single call and site destructuring', () => {
    assert.ok(app.includes("import { useUiState } from '../composables/useUiState.mjs';"), 'import');
    assert.equal(app.split('useUiState()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const uiState = useUiState();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { globalConfirmModal, showVueConfirmModal } = uiState;'));
    assert.ok(app.includes('const { showAuthorNoticeModal, showConfirmModal, confirmMessage, confirmCallback } = uiState;'));
    assert.ok(app.includes('const { toasts } = uiState;'));
    assert.ok(app.includes('const { showInstructionPanel } = uiState;'));
    assert.ok(app.includes('const { showContextViewerModal } = uiState;'));
    assert.ok(app.includes('const { quotaValue, quotaLoading, quotaError, backupInProgress } = uiState;'));
    // mutable non-reactive guards use let-destructuring
    assert.ok(app.includes('let { nativeAppStateListener, nativeBackButtonListener } = uiState;'));
    assert.ok(app.includes('let { toastIdSeed } = uiState;'));
    // UI template run lifecycle guards moved to useUiTemplatePipeline (Phase 3.0)
    assert.ok(!uiStateSource.includes('let uiTemplateUpdateSeq'), 'seq guard moved to pipeline');
    assert.ok(!uiStateSource.includes('let uiTemplateUpdateAbortController'), 'abort guard moved to pipeline');
    // active-tool pipeline contexts moved to useChatState (locked in the
    // useChatState wiring test)
    // check/update logic moved to useAppUpdate (arch slimming C1) while the
    // display state stayed in useUiState
    assert.ok(appUpdate.includes('const checkForUpdates = async (showResult = false) => {'));
    assert.ok(appUpdate.includes('const openReleasePage = async () => {'));
});

test('app.mjs no longer declares UI shell state inline', () => {
    assert.ok(!app.includes('const globalConfirmModal = ref('), 'globalConfirmModal moved to composable');
    assert.ok(!app.includes('const currentView = ref('), 'currentView moved to composable');
    assert.ok(!app.includes('const isSidebarCollapsed = ref('), 'sidebar flag moved to composable');
    assert.ok(!app.includes('const uiTemplateUpdateStatus = reactive('), 'template status moved to composable');
    assert.ok(!app.includes('const tempUserSetup = reactive('), 'user setup draft moved to composable');
    assert.ok(!app.includes('const toasts = ref('), 'toasts moved to composable');
    assert.ok(!app.includes('const updateAvailable = ref('), 'update state moved to composable');
    assert.ok(!app.includes('const showAuthorNoticeModal = ref('), 'notice flag moved to composable');
    assert.ok(!app.includes('const showInstructionPanel = ref('), 'instruction panel flag moved to composable');
});

test('useUiState returns live reactive state (runtime)', async () => {
    const { useUiState } = await import('../src/composables/useUiState.mjs');
    const state = useUiState();
    const other = useUiState();
    assert.notEqual(state.globalConfirmModal, other.globalConfirmModal, 'independent instances per call');

    assert.equal(state.currentView.value, 'home', 'the app lands on the conversation list');
    assert.equal(state.isSidebarCollapsed.value, false);
    assert.ok(isReactive(state.uiTemplateUpdateStatus), 'uiTemplateUpdateStatus is reactive');
    assert.equal(state.uiTemplateUpdateStatus.state, 'idle');
    assert.ok(isReactive(state.tempUserSetup), 'tempUserSetup is reactive');
    assert.equal(state.tempUserSetup.person, 'second');
    assert.ok(state.toasts.value instanceof Array);

    for (const key of [
        'appVersionName', 'appVersionCode', 'appBuildType', 'isAdvancedNavOpen', 'isOnlineNavOpen', 'showModelSelector',
        'showPresetEditor', 'showUiTemplateEditor', 'showRegexEditor', 'showUserSetupModal',
        'quotaValue', 'backupInProgress', 'updateAvailable',
        'showConfirmModal', 'confirmMessage', 'confirmCallback', 'updateNoticeDismissedToday'
    ]) {
        assert.ok(isRef(state[key]), `exposes ref ${key}`);
    }

    // "今日不再提示" flag starts false and is a plain ref
    assert.equal(state.updateNoticeDismissedToday.value, false);

    // toggleAdvancedNav flips only the advanced-nav flag
    state.isSidebarCollapsed.value = false;
    state.toggleAdvancedNav();
    assert.equal(state.isAdvancedNavOpen.value, true);
    state.toggleAdvancedNav();
    assert.equal(state.isAdvancedNavOpen.value, false);

    // toggleOnlineNav flips only the online-nav flag
    state.isSidebarCollapsed.value = false;
    state.toggleOnlineNav();
    assert.equal(state.isOnlineNavOpen.value, true);
    state.toggleOnlineNav();
    assert.equal(state.isOnlineNavOpen.value, false);

    // toggleOnlineNav while collapsed expands the sidebar and opens the group
    state.isSidebarCollapsed.value = true;
    state.isOnlineNavOpen.value = false;
    state.toggleOnlineNav();
    assert.equal(state.isSidebarCollapsed.value, false, 'collapsed sidebar is expanded first');
    assert.equal(state.isOnlineNavOpen.value, true, 'group opens in the same step');

    // showVueConfirmModal resolves through the shared modal ref
    const pending = state.showVueConfirmModal('t', 'm');
    assert.equal(state.globalConfirmModal.value.show, true);
    assert.equal(state.globalConfirmModal.value.title, 't');
    state.globalConfirmModal.value.onConfirm();
    assert.equal(await pending, true);
    assert.equal(state.globalConfirmModal.value.show, false);

    // syncUserSetupName reads INPUT targets into the draft
    state.syncUserSetupName({ target: { tagName: 'INPUT', value: '阿明' } });
    assert.equal(state.tempUserSetup.name, '阿明');
});

test('useSettingsState composable exists and is pure state', () => {
    assert.ok(settingsStateSource.includes("import { ref, reactive, computed } from 'vue';"), 'imports vue reactivity');
    assert.ok(settingsStateSource.includes('export function useSettingsState()'), 'named export');
    assert.ok(!settingsStateSource.includes('fetch('), 'no network calls');
    assert.ok(!settingsStateSource.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!settingsStateSource.includes('saveData('), 'no persistence logic');
    assert.ok(!settingsStateSource.includes('document.documentElement'), 'no DOM application (stays in app.mjs)');
});

test('app.mjs wires useSettingsState with single call and site destructuring', () => {
    assert.ok(app.includes("import { useSettingsState } from '../composables/useSettingsState.mjs';"), 'import');
    assert.equal(app.split('useSettingsState()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const settingsState = useSettingsState();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { user } = settingsState;'));
    assert.ok(app.includes('const { userProfiles, activeProfileId, showProfileDropdown } = settingsState;'));
    assert.ok(app.includes('const { normalizeFontFamily } = settingsState;'));
    assert.ok(app.includes('const { themeMedia, resolveTheme } = settingsState;'));
    assert.ok(app.includes('const { settingsHelpTopic } = settingsState;'));
    assert.ok(app.includes('const { settingsSectionsOpen } = settingsState;'));
    // theme/font DOM application stays in app.mjs; token estimation moved to utils.mjs (Phase 2.3)
    assert.ok(app.includes('const applyTheme = () => {'));
    assert.ok(app.includes('const applyFontFamily = (value) => {'));
    assert.ok(utilsSource.includes('export const estimateTokens = (text) => {'));
    assert.ok(app.includes('estimateTokens'), 'app still references estimateTokens via import');
});

test('app.mjs no longer declares settings state inline', () => {
    assert.ok(!app.includes('const settings = reactive('), 'settings moved to composable');
    assert.ok(!app.includes('const user = reactive('), 'user persona moved to composable');
    assert.ok(!app.includes('const userProfiles = ref('), 'profiles moved to composable');
    assert.ok(!app.includes('const MAX_CONTEXT_SIZE = 1000000;'), 'context constants moved to composable');
    assert.ok(!app.includes("const DEFAULT_API_PROVIDER_ID = 'deepseek';"), 'API defaults moved to composable');
    assert.ok(!app.includes("const THEME_MODES = ['system', 'light', 'dark'];"), 'theme constants moved to composable');
    assert.ok(!app.includes('const settingsSectionsOpen = reactive('), 'accordion state moved to composable');
});

test('useSettingsState returns live reactive state (runtime)', async () => {
    // the composable reads window.innerWidth/matchMedia for defaults; stub for Node
    if (typeof globalThis.window === 'undefined') {
        globalThis.window = { innerWidth: 1024, matchMedia: () => ({ matches: false }) };
    }
    const { useSettingsState } = await import('../src/composables/useSettingsState.mjs');
    const state = useSettingsState();
    const other = useSettingsState();
    assert.notEqual(state.settings, other.settings, 'independent instances per call');

    assert.ok(isReactive(state.settings), 'settings is reactive');
    assert.ok(isReactive(state.user), 'user is reactive');
    assert.equal(state.user.person, 'second');
    assert.equal(state.settings.themeMode, 'system');
    assert.equal(state.MAX_CONTEXT_SIZE, 1000000);
    assert.equal(state.DEFAULT_API_PROVIDER_ID, 'sta1n');
    assert.equal(state.DEFAULT_API_CONFIG.apiUrl, 'https://cdn.sta1n.cn/v1');
    assert.equal(state.settings.imageGenProviderId, 'sta1n', 'image-gen defaults to the STA1N provider');
    assert.ok(isRef(state.userProfiles) && Array.isArray(state.userProfiles.value));
    assert.ok(isRef(state.activeProfileId) && state.activeProfileId.value === null);
    assert.ok(isReactive(state.settingsSectionsOpen), 'settingsSectionsOpen is reactive');
    assert.equal(state.settingsSectionsOpen.user, false);

    // Capacity era (plan v2): the old budget fields are gone from the
    // defaults; the capacity getter resolves manual > probe > 256K default.
    assert.equal(state.settings.contextTokenBudget, undefined, 'legacy budget default removed');
    assert.deepEqual(state.settings.modelContextCapacityOverrides, {});
    assert.equal(state.getContextCapacity().tokens, 262144);
    assert.equal(state.getContextCapacity().source, 'default');
    // sanitized probe: a reported window becomes the auto value; garbage
    // above 2M is ignored and falls back to the default
    state.settings.chatProviderId = 'p1';
    state.settings.model = 'm1';
    state.settings.modelContextWindows = { 'p1|m1': { contextWindow: 131072, maxOutputTokens: null } };
    assert.equal(state.getContextCapacity().tokens, 131072);
    assert.equal(state.getContextCapacity().source, 'auto');
    state.settings.modelContextWindows = { 'p1|m1': { contextWindow: 9999999, maxOutputTokens: null } };
    assert.equal(state.getContextCapacity().tokens, 262144, 'probe above PROBE_SANITY_MAX is treated as garbage');
    assert.equal(state.getContextCapacity().source, 'default');
    // manual override wins over the probe and survives probe refreshes
    state.settings.modelContextWindows = { 'p1|m1': { contextWindow: 131072, maxOutputTokens: null } };
    state.settings.modelContextCapacityOverrides = { 'p1|m1': 32768 };
    assert.equal(state.getContextCapacity().tokens, 32768);
    assert.equal(state.getContextCapacity().source, 'manual');
    state.settings.modelContextCapacityOverrides = {};
    state.settings.maxOutputTokens = 999999;
    assert.equal(state.getMaxOutputTokens(), 8192);

    // theme resolution follows the mode
    assert.equal(state.normalizeThemeMode('bogus'), 'system');
    state.settings.themeMode = 'dark';
    assert.equal(state.resolveTheme(), 'dark');
    assert.equal(state.normalizeFontFamily('bogus'), 'modern');
    assert.equal(state.themeModeOptions.length, 3);
    assert.equal(state.imageStyleOptions.length, 7);
    assert.equal(state.imageModelOptions.length, 2, 'V4.5 / V5 完整版 (upstream parity)');
    assert.equal(state.availableImageStyleOptions.value.length, 7, 'V4.5 shows every style');
    state.settings.imageModel = 'nai-diffusion-5-full';
    assert.equal(state.availableImageStyleOptions.value.length, 4, 'V5 hides r18/lolita25d/anime');
    state.settings.imageModel = 'nai-diffusion-4-5-full';
    assert.equal(state.imageSizeOptions.length, 3, '竖图/横图/方图 (credit cost moved to 生图版本)');
    assert.equal(state.imageGenCountOptions.length, 7);
});

test('useApiConfig composable exists and is pure state', () => {
    assert.ok(apiConfigSource.includes("import { ref, reactive, computed } from 'vue';"), 'imports vue reactivity');
    assert.ok(apiConfigSource.includes('export function useApiConfig(settings = null)'), 'named export (optional settings feeds the dynamic custom catalogue)');
    assert.ok(!apiConfigSource.includes('await fetch'), 'no network calls');
    assert.ok(!apiConfigSource.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!apiConfigSource.includes('saveData('), 'no persistence logic');
    // 2026-12-01: the custom-provider catalogue grew settings-aware (dynamic
    // entries via settings.customApiProviders, the legacy customApiUrl slot,
    // and the long-press menu's name overrides); 2026-12-26 the hidden list
    // became the added-providers list. Those are still the only settings
    // touches allowed in the composable.
    const settingsTouches = apiConfigSource.match(/settings\??\.\w+/g) || [];
    for (const touch of settingsTouches) {
        assert.match(touch, /^settings\??\.(customApiProviders|customApiUrl|apiProviderNameOverrides|addedApiProviders)$/, `unexpected settings access: ${touch}`);
    }
});

test('app.mjs wires useApiConfig with single call and site destructuring', () => {
    assert.ok(app.includes("import { useApiConfig } from '../composables/useApiConfig.mjs';"), 'import');
    assert.equal(app.split('useApiConfig(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const apiConfigState = useApiConfig(settingsState.settings);'), 'state holder binding (settings rides along for the dynamic custom-provider catalogue)');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { imageGenProviderOptions, getImageGenProviderById, imageGenUnavailable } = apiConfigState;'));
    assert.ok(app.includes('const { apiProviderOptions } = apiConfigState;'));
    // 2026-11-25: account-balance display state joined this destructure
    // (providerBalances / balancesLoading), so the assertion tracks the new list.
    assert.ok(app.includes('const { apiStatus, apiLatency, imageGenStatus, imageGenLatency, providerBalances, balancesLoading } = apiConfigState;'));
    assert.ok(app.includes('const { apiKeyInput, apiKeyVisible, toggleApiKeyVisibility, ttsProviderOptions, getTtsProviderById } = apiConfigState;'));
    assert.ok(!app.includes('currentModelMode'), 'the slot mode is retired with the slots (2026-12-26)');
    // settings-dependent logic and computed live in useProviderConfig (arch slimming C5)
    assert.ok(useProviderConfigSource.includes('const selectedApiProviderId = ref(DEFAULT_API_PROVIDER_ID);'));
    assert.ok(useProviderConfigSource.includes('const syncCurrentApiKeyToProvider = () => {'));
    assert.ok(useProviderConfigSource.includes('const normalizeApiProviderSettings = () => {'));
    assert.ok(useProviderConfigSource.includes('const selectedApiProvider = computed(() => {'));
    assert.ok(useModelSelectionSource.includes('const fetchModelsForProvider = async (providerId, options = {}) => {'));
    // 2026-12-26: the slot mode computed left with the slots; the composer
    // picker binds the chat pair through selectChatModel.
    assert.ok(useModelSelectionSource.includes('const selectChatModel = (providerId, modelId) => {'));
});

test('the UI template runtime ledger lives in useUiTemplateRuntime (arch slimming C8)', () => {
    // the creation call sits at the old attachUiTemplateBlocksToLastAssistant
    // site, after the C7 library products and the chat helpers it reads
    assert.ok(app.includes('} = useUiTemplateRuntime({'));
    assert.ok(app.includes("library: { activeUiTemplates, currentUiTemplates, ensureGlobalUiTemplates, renderUiTemplateHtml }"));
    assert.ok(app.includes('pipeline: { status: uiTemplateUpdateStatus, mark: (...args) => markUiTemplateStatus(...args), abort: (...args) => abortUiTemplateUpdate(...args) }'));
    assert.ok(!app.includes('const attachUiTemplateBlocksToLastAssistant = ({'), 'attach moved to the composable');
    assert.ok(!app.includes('const pruneUiTemplateChangesFromTurn = (turn) => {'), 'prune moved to the composable');
    assert.ok(!app.includes('const copyUiTemplateRuntimeForBranch = (parentScopeId'), 'branch copy moved to the composable');
    assert.ok(!app.includes('const swapUiTemplateTurn = (segment'), 'segment swap moved to the composable');
    assert.ok(useUiTemplateRuntimeSource.includes('const getUiTemplateRuntimeKey = (char = currentCharacter.value) => {'));
    assert.ok(useUiTemplateRuntimeSource.includes('const { status: uiTemplateUpdateStatus, mark: markUiTemplateStatus, abort: abortUiTemplateUpdate } = pipeline;'));
});

test('the UI template main-model update chain lives in useUiTemplateMainModelUpdates (arch slimming C9)', () => {
    // the creation call replaces the old buildUiTemplateContextSystemPrompt
    // site, after the C8 runtime composable and getAssistantTurnAtIndex
    assert.ok(app.includes('} = useUiTemplateMainModelUpdates({'));
    assert.ok(app.includes('runtime: { attachUiTemplateBlocksToLastAssistant, buildUiTemplateStateAtTurn, saveGlobalUiTemplateRuntimeForCharacter }'));
    assert.ok(app.includes('pipeline: { mark: (...args) => markUiTemplateStatus(...args), fail: (...args) => failUiTemplateAnalysis(...args) }'));
    assert.ok(!app.includes('const applyMainModelUiTemplateUpdates = (targetMessage'), 'the applier moved to the composable');
    assert.ok(!app.includes('const buildUiTemplateContextSystemPrompt = () => {'), 'the context prompt moved to the composable');
    assert.ok(!app.includes('const UI_TEMPLATE_UPDATES_OPEN_TAG'), 'the tag constants moved to the composable');
    assert.ok(useUiTemplateMainModelUpdatesSource.includes("const UI_TEMPLATE_UPDATES_PATTERN = /<ui_template_updates\\b[^>]*>([\\s\\S]*?)<\\/ui_template_updates>/i;"));
    assert.ok(useUiTemplateMainModelUpdatesSource.includes('const buildMainModelUiTemplateUpdatePrompt = () => {'));
    assert.ok(useUiTemplateMainModelUpdatesSource.includes('const applyMainModelUiTemplateUpdates = (targetMessage, model = settings.model) => {'));
});

test('UI template library state and editor CRUD live in useUiTemplateState (arch slimming C7)', () => {
    // the creation call replaces the old globalUiTemplates declaration and
    // stays ahead of the auto-save watcher and saveData (setup-time readers)
    assert.ok(app.includes('} = useUiTemplateState({'));
    assert.ok(app.includes('saveData: (...args) => saveData(...args),'));
    assert.ok(app.includes('confirmAction: (...args) => confirmAction(...args)'));
    assert.ok(!app.includes('const globalUiTemplates = ref([]);'), 'library state moved to the composable');
    assert.ok(!app.includes('const editingUiTemplate = reactive('), 'editing dialog state moved to the composable');
    assert.ok(!app.includes('const createUiTemplate = () => {'), 'editor CRUD moved to the composable');
    assert.ok(useUiTemplateStateSource.includes('const globalUiTemplates = ref([]);'));
    assert.ok(useUiTemplateStateSource.includes("const editingUiTemplate = reactive({ id: undefined, data: {}, tab: 'history' });"));
    assert.ok(useUiTemplateStateSource.includes('const saveUiTemplate = () => {'));
    assert.ok(useUiTemplateStateSource.includes('const normalizeCharacterUiTemplates = (char) => {'));
});

test('app.mjs no longer declares API config state inline', () => {
    assert.ok(!app.includes('const apiProviderOptions = ['), 'provider catalogue moved to composable');
    assert.ok(!app.includes('const apiStatus = ref('), 'connection status moved to composable');
    assert.ok(!app.includes('const availableModels = ref('), 'model list moved to composable');
    assert.ok(!app.includes('const providerModels = reactive('), 'provider models moved to composable');
    assert.ok(!app.includes('const customApiProviderOptions = ['), 'custom providers moved to composable');
    assert.ok(!app.includes("const currentModelMode = ref('quality');"), 'model mode moved to composable');
    assert.ok(!app.includes('const apiKeyVisible = ref('), 'key visibility moved to composable');
});

test('useApiConfig returns live reactive state (runtime)', async () => {
    const { useApiConfig } = await import('../src/composables/useApiConfig.mjs');
    const state = useApiConfig();
    const other = useApiConfig();
    assert.notEqual(state.availableModels, other.availableModels, 'independent instances per call');

    assert.equal(state.apiProviderOptions.length, 6);
    assert.ok(state.apiProviderOptions.every(p => 'id' in p && 'name' in p && 'apiUrl' in p));
    assert.equal(state.apiProviderOptions[0].id, 'sta1n');
    assert.equal(state.apiProviderOptions[0].name, 'STA1N API');
    assert.equal(state.apiProviderOptions[0].apiUrl, 'https://cdn.sta1n.cn/v1');
    assert.equal(state.imageGenProviderOptions.length, 1, 'STA1N image-gen provider is provisioned');
    assert.equal(state.imageGenProviderOptions[0].id, 'sta1n');
    assert.equal(state.imageGenProviderOptions[0].apiUrl, 'https://nai.sta1n.cn');
    assert.equal(state.getImageGenProviderById('sta1n').name, 'STA1N 生图');
    assert.equal(state.imageGenUnavailable.value, false, 'image-gen controls unlock once a provider exists');
    assert.equal(state.apiStatus.value, 'unknown');
    assert.equal(state.imageGenStatus.value, 'unknown');
    assert.equal(state.activeProviderTag.value, 'all');
    // 2026-12-26: the provider list only shows added built-ins plus customs.
    assert.deepEqual(state.builtinProviderOptions.value, []);
    assert.equal(state.unaddedBuiltinProviderOptions.value.length, 6);
    assert.equal(state.addedProviderOptions.value.length, 1, 'the fixed 自定义 slot is always listed');
    assert.ok(isReactive(state.providerModels), 'providerModels is reactive');
    assert.ok(isRef(state.modelSearchQuery) && state.modelSearchQuery.value === '');
    assert.equal(state.isCustomApiProviderId('custom'), true);
    // 2026-12-01: custom2 is no longer a fixed slot — dynamic entries ride in
    // settings.customApiProviders (the settings object passed to the factory).
    assert.equal(state.isCustomApiProviderId('custom2'), false, 'custom2 is dynamic now, not a fixed slot');
    assert.equal(state.isCustomApiProviderId('deepseek'), false);
    const dynamicSettings = { customApiProviders: [{ id: 'custom_dyn_2', name: '自定义2', apiUrl: 'https://api.example.com/v1' }] };
    const dynamic = useApiConfig(dynamicSettings);
    assert.equal(dynamic.isCustomApiProviderId('custom_dyn_2'), true, 'dynamic entries are custom providers');
    assert.equal(dynamic.customApiProviderOptions.value.length, 2, 'fixed slot + one dynamic entry');
    assert.equal(dynamic.readCustomProviderUrl('custom_dyn_2'), 'https://api.example.com/v1', 'dynamic URL lives on the entry');
    dynamic.writeCustomProviderUrl('custom_dyn_2', 'https://changed.example.com/v1');
    assert.equal(dynamicSettings.customApiProviders[0].apiUrl, 'https://changed.example.com/v1', 'writes land on the entry');
    assert.equal(dynamic.readCustomProviderUrl('custom'), '', 'the legacy slot reads settings.customApiUrl');
    assert.equal(state.getApiProviderById('zhipu').name, '智谱');
    assert.equal(state.getApiProviderById('nope'), undefined);
    assert.equal(state.getApiProviderByUrl('https://api.deepseek.com/v1/').id, 'deepseek', 'trailing slash normalized');
    assert.equal(state.getApiProviderByUrl('https://example.com'), undefined);
    assert.equal(state.customApiProviderOptions.value.length, 1, 'only the fixed slot without dynamic entries');

    // toggleApiKeyVisibility flips the shared ref
    assert.equal(state.apiKeyVisible.value, false);
    state.toggleApiKeyVisibility();
    assert.equal(state.apiKeyVisible.value, true);
});

test('useChatState composable exists and is pure state', () => {
    assert.ok(chatStateSource.includes("import { ref, computed } from 'vue';"), 'imports vue reactivity');
    assert.ok(chatStateSource.includes("import { RPHRuntimePolicy } from '../modules/runtime-policy.mjs';"), 'imports runtime policy for render limits');
    assert.ok(chatStateSource.includes('export function useChatState()'), 'named export');
    assert.ok(!chatStateSource.includes('fetch('), 'no network calls');
    assert.ok(!chatStateSource.includes('watch('), 'no watchers (belong to app.mjs for now)');
    assert.ok(!chatStateSource.includes('saveData('), 'no persistence logic');
    assert.ok(!chatStateSource.includes('settings.'), 'no settings access');
});

test('app.mjs wires useChatState with single call and site destructuring', () => {
    assert.ok(app.includes("import { useChatState } from '../composables/useChatState.mjs';"), 'import');
    assert.equal(app.split('useChatState()').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const chatState = useChatState();'), 'state holder binding');
    // destructured at original declaration sites — identifiers keep previous names
    assert.ok(app.includes('const { pendingActiveToolContext, activeToolResultContexts } = chatState;'));
    assert.ok(app.includes('const { lastContextMessages, lastTriggeredWorldInfos, lastContextTotalLength } = chatState;'));
    assert.ok(app.includes('const { recentGenerationTimes, currentWaitTime, waitHint, estimatedGenerationTime } = chatState;'));
    // mutable non-reactive guards use let-destructuring
    assert.ok(app.includes('let { activeToolQueueAbortController } = chatState;'));
    assert.ok(app.includes('let { isLoadingEarlierChatMessages, isLoadingLaterChatMessages, isChatTopUnlockArmed } = chatState;'));
    assert.ok(app.includes('let { chatStatsTimer } = chatState;'));
    // waitTimer moved out of useChatState to useMessageSender (Phase 2.2):
    // every read/write of it lives inside the generation pipeline
    assert.ok(!app.includes('let { waitTimer } = chatState;'));
    assert.ok(!chatStateSource.includes('let waitTimer = null;'));
    // generation pipeline logic and tool-inline computeds stay in app.mjs
    assert.ok(app.includes('const sendMessage = async () => {'));
    assert.ok(app.includes('function hasActiveToolContinuationWork()'));
    assert.ok(app.includes('const hasActiveToolInlineWork = computed(() => {'));
    assert.ok(app.includes('const isConversationBusy = computed(() => isGenerating.value || isRemoteGenerating.value || hasActiveToolInlineWork.value);'));
});

test('app.mjs no longer declares chat state inline', () => {
    assert.ok(!app.includes('const chatHistory = ref('), 'chatHistory moved to composable');
    assert.ok(!app.includes('const isGenerating = ref('), 'generation flag moved to composable');
    assert.ok(!app.includes('const abortController = ref('), 'abort controller moved to composable');
    assert.ok(!app.includes('const userInput = ref('), 'input moved to composable');
    assert.ok(!app.includes('const chatContainer = ref('), 'container ref moved to composable');
    assert.ok(!app.includes('const isChatFullscreen = ref('), 'fullscreen flag moved to composable');
    assert.ok(!app.includes('const inputBox = ref('), 'input ref moved to composable');
    assert.ok(!app.includes('const chatRenderLimit = ref('), 'render window moved to composable');
    assert.ok(!app.includes('const lastContextMessages = ref('), 'context snapshot moved to composable');
    assert.ok(!app.includes('const currentWaitTime = ref('), 'wait time moved to composable');
    assert.ok(!app.includes('const estimatedGenerationTime = computed('), 'timer computed moved to composable');
});

test('useChatState returns live reactive state (runtime)', async () => {
    const { useChatState } = await import('../src/composables/useChatState.mjs');
    const state = useChatState();
    const other = useChatState();
    assert.notEqual(state.chatHistory, other.chatHistory, 'independent instances per call');

    assert.ok(isRef(state.chatHistory) && Array.isArray(state.chatHistory.value));
    assert.equal(state.isGenerating.value, false);
    assert.equal(state.userInput.value, '');
    assert.equal(state.isChatFullscreen.value, false);
    assert.equal(state.chatRenderLimit.value, 20, 'render limit defaults to runtime policy chatInitial');
    assert.equal(state.CHAT_RENDER_BATCH_SIZE, 10);
    assert.equal(state.CHAT_RENDER_MAX_LIMIT, 40);
    assert.equal(state.CHAT_ESTIMATED_MESSAGE_HEIGHT, 180);
    assert.equal(state.currentWaitTime.value, '0.0');
    assert.equal(state.pendingActiveToolContext.value, '');
    assert.ok(Array.isArray(state.activeToolResultContexts.value));
    assert.equal(state.estimatedGenerationTime.value, null);

    // derived computeds react to their domain state
    state.lastContextMessages.value = [{ content: 'hello' }, { content: 'world!' }];
    assert.equal(state.lastContextTotalLength.value, 11);
    state.recentGenerationTimes.value = [1000, 3000];
    assert.equal(state.estimatedGenerationTime.value, '2.0');

    for (const key of [
        'isRemoteGenerating', 'isReceiving', 'isThinking', 'activeToolHandoffPending',
        'chatContainer', 'inputBox', 'messageElements', 'chatRenderStart',
        'lastTriggeredWorldInfos', 'chatRoundStats', 'conversationBodyLength',
        'summaryCompressedBodyLength', 'longPressTimer', 'remoteEstimatedTime'
    ]) {
        assert.ok(isRef(state[key]), `exposes ref ${key}`);
    }
});

// --- useMessageSender (Phase 2, roadmap 2.2): chat generation pipeline ---

test('useMessageSender composable holds the chat generation pipeline', async () => {
    // 2026-11-28 (audit #7): reactive message creation moved into the
    // assistant-stream-sink stage; the composable only needs nextTick.
    const sinkSource = await sourceOf('src/composables/send-pipeline/assistant-stream-sink.mjs');
    assert.ok(senderSource.includes("import { nextTick } from 'vue';"), 'imports vue');
    assert.ok(sinkSource.includes("import { reactive } from 'vue';"), 'reactive message creation lives in the stream sink');
    assert.ok(senderSource.includes("import { create as createChatRequestGuard } from '../modules/chat-request-guard.mjs';"), 'imports the chat request guard');
    assert.ok(senderSource.includes('export function useMessageSender(deps)'), 'deps-injecting factory export');
    assert.ok(senderSource.includes('const generateResponseCore = async (startTime = null, options = {}) => {'), 'owns generateResponseCore');
    assert.ok(senderSource.includes('const generateResponse = async (startTime = null, options = {}) => {'), 'owns generateResponse');
    assert.ok(senderSource.includes('return { generateResponse };'), 'exposes only generateResponse');
    // chat request resilience policy moved along with the pipeline
    // 2026-09-22: 超时阈值改为从 settings 解析（见 runtime-policy.resolveRequestTimeouts）
    assert.ok(senderSource.includes('const chatTimeouts = resolveRequestTimeouts(settings);'), 'timeouts configurable from settings');
    assert.ok(senderSource.includes('const sleepChatRetry = (attempt) =>'));
    assert.ok(senderSource.includes('const truncateErrorMessage = (message, maxLength = 600) => {'));
    // waitTimer is private to the pipeline (all its uses moved here)
    assert.ok(senderSource.includes('let waitTimer = null;'));
});

test('app.mjs wires useMessageSender with a single deps call', () => {
    assert.ok(app.includes("import { useMessageSender } from '../composables/useMessageSender.mjs';"), 'import');
    assert.equal(app.split('useMessageSender(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { generateResponse } = useMessageSender({'), 'destructures generateResponse from deps call');
    // app.mjs keeps the send/regenerate/continuation call sites
    assert.ok(app.includes('const sendMessage = async () => {'));
    assert.ok(app.includes('await generateResponse(startTime);'));
});

test('app.mjs no longer declares the generation pipeline inline', () => {
    assert.ok(!app.includes('const generateResponseCore = async'), 'generateResponseCore moved to composable');
    assert.ok(!app.includes('CHAT_FIRST_BYTE_TIMEOUT_MS'), 'retry policy moved to composable');
    assert.ok(!app.includes('const truncateErrorMessage ='), 'error helpers moved to composable');
    assert.ok(!app.includes("import { create as createChatRequestGuard } from './chat-request-guard.mjs';"), 'guard import moved to composable');
});

test('useMessageSender returns callable generateResponse (runtime smoke)', async () => {
    const { useMessageSender } = await import('../src/composables/useMessageSender.mjs');
    const sender = useMessageSender({});
    const other = useMessageSender({});
    assert.equal(typeof sender.generateResponse, 'function');
    assert.notEqual(sender.generateResponse, other.generateResponse, 'independent closures per call');
});

test('useMessageSender sends max_tokens and guards reasoning-only replies without content', async () => {
    // 2026-08-31 regression: the main chat request never sent max_tokens, so a
    // thinking model could exhaust its default output budget inside the reasoning
    // phase and return only thinking with an empty body (then variable analysis
    // ran on the empty reply). The request now carries the configured budget and
    // a reasoning-only reply without pending tool calls is treated as degenerate.
    assert.ok(senderSource.includes('max_tokens: getMaxOutputTokens()') || senderSource.includes('max_tokens:'), 'chat request sends the configured output budget');
    assert.ok(app.includes('getMaxOutputTokens,'), 'app wires getMaxOutputTokens into useMessageSender deps');
    // 2026-09-04 decision: bug2 auto-retry was rolled back. Detection still uses
    // a single pure predicate (`isDegenerateReasoningOnlyReply`), but a
    // degenerate reply is reported directly as an error for the user to retry
    // manually — no sampling jitter, no automatic re-sends.
    assert.ok(senderSource.includes('isDegenerateReasoningOnlyReply = ({'), 'shared degenerate-reply predicate is declared');
    assert.ok(senderSource.includes('const degenerateEmptyReply = isDegenerateReasoningOnlyReply({'), 'postprocess guard uses the shared predicate');
    assert.ok(senderSource.includes("请手动重试"), 'final banner asks the user to retry manually');
    assert.ok(senderSource.includes('generatedAssistantMessageId = degenerateEmptyReply ? null : assistantMessage.id;'), 'skips post-generation steps for degenerate replies');
    assert.ok(senderSource.includes('if (!degenerateEmptyReply && settings.uiTemplateEnabled && settings.uiTemplateMainModelAnalysis)'), 'skips variable analysis for degenerate replies');
    // 2026-09-04 Scheme-2 anti-degenerate nudge: a short, model-agnostic Chinese
    // reminder is appended to the last real user message in the request COPY, so
    // a thinking-heavy model actually writes a body after thinking.  It must run
    // on apiMessages (the fresh {role,name,content} map), never on the persisted
    // chatHistory, and must skip injected active-tool results.
    // 2026-11-28 (audit #7): the helper lives in the assembly stage module; the
    // sender imports it and applies it to the request copy.
    const assemblySource = (await readFile(new URL('../src/composables/send-pipeline/message-assembly.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    assert.ok(assemblySource.includes('const appendDegeneratePreventionReminder = '), 'scheme-2 reminder helper is declared in the assembly stage');
    assert.ok(assemblySource.includes("不要在思考之后只输出思考") || assemblySource.includes('请在思考之后输出角色的正文回复'), 'reminder uses the anti-degenerate Chinese nudge');
    assert.ok(senderSource.includes('appendDegeneratePreventionReminder(apiMessages);') || assemblySource.includes('appendDegeneratePreventionReminder(apiMessages);'), 'reminder is applied to the request copy');
    assert.ok(assemblySource.includes("!content.includes('<active_tool_results>')"), 'reminder skips active-tool result payloads');
});

test('useMessageSender does NOT auto-retry reasoning-only degenerate replies', () => {
    // Bug2 real-device export from 2026-09-04 confirmed deepseek-v4-flash
    // sometimes produced ~1100 reasoning tokens with zero content tokens.  We
    // previously auto-retried up to 3 times with sampling jitter
    // (temperature +0.2, max_tokens +50%), but that proved fragile across models
    // and wasted tokens.  Decision: report the degenerate reply as an error and
    // let the user retry manually.  No auto-retry marker / factory / loop wiring
    // may exist.
    assert.ok(!senderSource.includes('makeDegenerateRetryableError'), 'no degenerate retryable error factory');
    assert.ok(!senderSource.includes('isDegenerateRetryableError'), 'no degenerate retryable error guard');
    assert.ok(!senderSource.includes('degenerate_empty_reply_early_retry'), 'no early-retry diagnostic behavior');
    assert.ok(!senderSource.includes('tempDelta'), 'no temperature delta on retry');
    assert.ok(!senderSource.includes('maxTokensBoost'), 'no max_tokens boost on retry');
});

// --- useTemplateRenderer (Phase 2, roadmap 2.2): markdown/template rendering ---

test('useTemplateRenderer composable holds the rendering pipeline', () => {
    assert.ok(rendererSource.includes("import { RPHRuntimePolicy } from '../modules/runtime-policy.mjs';"), 'imports runtime policy for render caches');
    assert.ok(rendererSource.includes("import { parseCot } from '../modules/utils.mjs';"), 'imports parseCot');
    assert.ok(rendererSource.includes('export function useTemplateRenderer(deps)'), 'deps-injecting factory export');
    assert.ok(rendererSource.includes('const renderMarkdownCache = new RPHRuntimePolicy.LruCache('), 'owns the render LRU cache');
    assert.ok(rendererSource.includes('const htmlFrameDetectionCache = new RPHRuntimePolicy.LruCache('), 'owns the frame detection cache');
    assert.ok(rendererSource.includes('const htmlBlockStartPattern = '), 'owns HTML block detection');
    assert.ok(rendererSource.includes('const contentUsesHtmlFrame = (text, role'), 'owns frame detection');
    assert.ok(rendererSource.includes('const messageUsesWideLayout = (msg) => {'), 'owns layout predicates');
    assert.ok(rendererSource.includes('const renderMarkdown = (text, role'), 'owns renderMarkdown');
    assert.ok(rendererSource.includes('const clearRenderCaches = () => {'), 'exposes cache clearing for the app.mjs watcher');
    // 2026-12-13 (status dock): renderMarkdownDocked is the second entry point
    // over the same pipeline (text minus its standalone HTML documents, plus
    // those documents as card sources), and the two per-message predicates are
    // what tells a reply that carries cards from one that does not.
    assert.ok(rendererSource.includes('const renderMarkdownDocked = (text, role'), 'owns renderMarkdownDocked (status dock)');
    assert.ok(rendererSource.includes('return { renderMarkdown, renderMarkdownDocked, messageUsesWideLayout, messageUsesHtmlFrame, messageHasUiTemplateBlocks, clearRenderCaches };'), 'exposes exactly the members consumers need');
    // no watchers inside the composable (they stay in app.mjs for now)
    assert.ok(!rendererSource.includes('watch('), 'no watchers');
});

test('app.mjs wires useTemplateRenderer and keeps the cache-clear watcher', () => {
    assert.ok(app.includes("import { useTemplateRenderer } from '../composables/useTemplateRenderer.mjs';"), 'import');
    assert.equal(app.split('useTemplateRenderer(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { renderMarkdown, renderMarkdownDocked, messageUsesWideLayout, messageUsesHtmlFrame, messageHasUiTemplateBlocks, clearRenderCaches } = useTemplateRenderer({'), 'destructures at the wiring site');
    // the invalidation watcher stays in app.mjs and calls the returned helper
    assert.ok(app.includes("watch(() => [settings.disableImages, regexScripts.value], () => {\n            clearRenderCaches();\n        }, { deep: true });"));
    // consumers (MessageList etc.) keep reading renderMarkdown/messageUsesWideLayout from ctx
    assert.ok(app.includes('renderMarkdown, messageUsesWideLayout, parseCot,'));
});

test('app.mjs no longer declares the rendering pipeline inline', () => {
    assert.ok(!app.includes('const renderMarkdown = (text, role'), 'renderMarkdown moved to composable');
    assert.ok(!app.includes('const renderMarkdownCache = new RPHRuntimePolicy.LruCache('), 'render cache moved to composable');
    assert.ok(!app.includes('const htmlBlockStartPattern = '), 'HTML block detection moved to composable');
    assert.ok(!app.includes('const messageUsesWideLayout = (msg) => {'), 'layout predicates moved to composable');
});

test('useTemplateRenderer returns callable members (runtime smoke)', async () => {
    const { useTemplateRenderer } = await import('../src/composables/useTemplateRenderer.mjs');
    const renderer = useTemplateRenderer({});
    const other = useTemplateRenderer({});
    assert.equal(typeof renderer.renderMarkdown, 'function');
    assert.equal(typeof renderer.messageUsesWideLayout, 'function');
    assert.equal(typeof renderer.clearRenderCaches, 'function');
    assert.notEqual(renderer.renderMarkdown, other.renderMarkdown, 'independent closures per call');
    assert.equal(renderer.messageUsesWideLayout(null), false, 'null guard works without deps');
});

// --- useCardOperations (Phase 2, roadmap 2.2): character card operations ---

test('useCardOperations composable holds the card CRUD/selection logic', () => {
    assert.ok(cardOpsSource.includes("import { generateUUID } from '../modules/utils.mjs';"), 'imports generateUUID');
    assert.ok(cardOpsSource.includes('export function useCardOperations(deps)'), 'deps-injecting factory export');
    assert.ok(cardOpsSource.includes('const createNewCharacter = () => {'), 'owns createNewCharacter');
    assert.ok(cardOpsSource.includes('const saveCharacter = () => {'), 'owns saveCharacter');
    assert.ok(cardOpsSource.includes('const deleteCharacter = (index) => {'), 'owns deleteCharacter');
    assert.ok(cardOpsSource.includes('const batchDeleteCharacters = () => {'), 'owns batch delete');
    assert.ok(cardOpsSource.includes('const selectCharacter = async (index, isNewImport = false) => {'), 'owns selectCharacter');
    assert.ok(cardOpsSource.includes('const characterCardPressStates = new WeakMap();'), 'owns card press animation');
    // the shared data-load guard is bridged through a setter, never the raw binding
    assert.ok(cardOpsSource.includes('setApplyingCharacterScopedData(true);'));
    assert.ok(!/_{1}_isApplyingCharacterScopedDatas*=/.test(cardOpsSource), 'raw guard binding must not be assigned inside the composable');
    assert.ok(cardOpsSource.includes('return {'), 'returns the operation functions');
    assert.ok(cardOpsSource.includes('selectCharacter'), 'exposes selectCharacter');
    // no watchers inside the composable
    assert.ok(!cardOpsSource.includes('watch('), 'no watchers');
});

test('app.mjs wires useCardOperations with the guard bridge in place', () => {
    assert.ok(app.includes("import { useCardOperations } from '../composables/useCardOperations.mjs';"), 'import');
    assert.equal(app.split('useCardOperations(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const setApplyingCharacterScopedData = (value) => {'), 'guard setter bridge stays in app.mjs');
    assert.ok(app.includes('_isApplyingCharacterScopedData = value;'), 'bridge writes the shared let binding');
    // call sites stay wired through ctx
    assert.ok(app.includes('createNewCharacter, editCharacter, saveCharacter,'));
});

// --- useBackupRestore (Phase 2, roadmap 2.2): full backup / restore ---

test('useBackupRestore composable holds backup and restore', () => {
    assert.ok(backupRestoreSource.includes("import { RPHStorage } from '../modules/storage-repository.mjs';"), 'imports storage repository');
    assert.ok(backupRestoreSource.includes('export function useBackupRestore(deps)'), 'deps-injecting factory export');
    assert.ok(backupRestoreSource.includes('const exportNativeBackup = async () => {'), 'owns exportNativeBackup');
    assert.ok(backupRestoreSource.includes('const restoreNativeBackup = async () => {'), 'owns restoreNativeBackup');
    assert.ok(backupRestoreSource.includes('await RPHStorage.exportBackup();'), 'delegates to the native plugin');
    assert.ok(backupRestoreSource.includes('window.location.reload();'), 'restore reloads the webview');
    assert.ok(backupRestoreSource.includes("showVueConfirmModal(\n                    '导入备份',"), 'restore asks before replacing data');
    assert.ok(backupRestoreSource.includes('此操作无法撤销'), 'the confirm spells out that import is irreversible');
    assert.ok(backupRestoreSource.includes('return { exportNativeBackup, restoreNativeBackup };'));
    assert.ok(!backupRestoreSource.includes('watch('), 'no watchers');
});

test('app.mjs wires useBackupRestore after its last dep', () => {
    assert.ok(app.includes("import { useBackupRestore } from '../composables/useBackupRestore.mjs';"), 'import');
    assert.equal(app.split('useBackupRestore(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { exportNativeBackup, restoreNativeBackup } = useBackupRestore({'), 'destructures at the wiring site');
    // ctx keeps exposing both functions for the settings data manager
    assert.ok(app.includes('backupInProgress, exportNativeBackup, restoreNativeBackup,'));
    assert.ok(!app.includes('const exportNativeBackup = async'), 'moved out of app.mjs');
});

test('useBackupRestore returns callable members (runtime smoke)', async () => {
    const { useBackupRestore } = await import('../src/composables/useBackupRestore.mjs');
    const br = useBackupRestore({});
    const other = useBackupRestore({});
    assert.equal(typeof br.exportNativeBackup, 'function');
    assert.equal(typeof br.restoreNativeBackup, 'function');
    assert.notEqual(br.exportNativeBackup, other.exportNativeBackup, 'independent closures per call');
});

test('every showVueConfirmModal call site declares its own button labels', () => {
    // The global confirm dialog no longer hardcodes context-specific button
    // text (取消中断/立即重试). Each caller passes confirmLabel/cancelLabel
    // matching its own action: restore backup shows 立即恢复/取消恢复, the three
    // retry prompts show 立即重试/取消. A new call site without labels fails
    // here on purpose so the button semantics are decided at the call site.
    // The balance guard moved to useProviderBalance (arch slimming C4); its
    // labelled call site is counted there now.
    const combined = app + '\n' + backupRestoreSource + '\n' + useProviderBalanceSource;
    const callCount = (combined.match(/showVueConfirmModal\(/g) || []).length;
    const confirmCount = (combined.match(/confirmLabel:\s*'/g) || []).length;
    const cancelCount = (combined.match(/cancelLabel:\s*'/g) || []).length;
    // 2026-09-06: the fact-extraction retry prompt was removed with the dead
    // fact layer.  2026-09-26: the startup crash notice (diagnostics 4-layer
    // plan L3-3) adds a labelled site; the classic-batch retry prompt was
    // removed with the dead startClassicBatchMemoryExtraction. Remaining
    // sites: restore-backup + crash notice (the vector patrol retry prompt
    // was removed with the embedding stack in v6 L3).  2026-11-25: the
    // account-balance guard adds one labelled site (send anyway?).
    assert.equal(callCount, 3, 'exactly three confirm call sites (restore + crash notice + balance guard)');
    assert.equal(confirmCount, callCount, 'every call site must pass confirmLabel');
    assert.equal(cancelCount, callCount, 'every call site must pass cancelLabel');
    assert.ok(!combined.includes('取消中断'), 'mistranslated Cancel label must not reappear');
});

// --- useUiTemplatePipeline (Phase 3.0): UI template variable analysis pipeline ---

test('useUiTemplatePipeline composable owns the analysis pipeline', () => {
    assert.ok(pipelineSource.includes("import { generateUUID, parseCot, runWithConcurrency, stringifyUiSchema } from '../modules/utils.mjs';"), 'imports utils helpers');
    assert.ok(pipelineSource.includes("import engine from '../modules/ui-template-engine.mjs';"), 'imports template engine');
    assert.ok(pipelineSource.includes('export function useUiTemplatePipeline(deps)'), 'deps-injecting factory export');
    assert.ok(pipelineSource.includes('const updateUiTemplatesFromChat = async ({ manual = false, targetMessageId = null, forceSuggestions = false } = {}) => {'), 'owns updateUiTemplatesFromChat');
    assert.ok(pipelineSource.includes('const markUiTemplateStatus = (state, message, remaining = 0, targetMessageId = null) => {'), 'owns status marker');
    assert.ok(pipelineSource.includes('const failUiTemplateAnalysis = (message, targetMessageId = null) => {'), 'owns failure marker');
    assert.ok(pipelineSource.includes('const abortUiTemplateUpdate = (targetMessageId = null) => {'), 'owns run abort');
    // run lifecycle guards are private to the pipeline now
    assert.ok(pipelineSource.includes('let uiTemplateUpdateSeq = 0;'), 'private seq guard');
    assert.ok(pipelineSource.includes('let uiTemplateUpdateAbortController = null;'), 'private abort guard');
    assert.ok(pipelineSource.includes('return { markUiTemplateStatus, failUiTemplateAnalysis, abortUiTemplateUpdate, updateUiTemplatesFromChat };'));
    assert.ok(!pipelineSource.includes('showToast('), 'no toast side effects (inline status bar only)');
});

test('app.mjs wires useUiTemplatePipeline after its last dep', () => {
    assert.ok(app.includes("import { useUiTemplatePipeline } from '../composables/useUiTemplatePipeline.mjs';"), 'import');
    assert.equal(app.split('useUiTemplatePipeline(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const {\n            markUiTemplateStatus,\n            failUiTemplateAnalysis,\n            abortUiTemplateUpdate,\n            updateUiTemplatesFromChat\n        } = useUiTemplatePipeline({'), 'destructures at the wiring site');
    // app.mjs no longer holds the moved definitions or the uiState guards
    assert.ok(!app.includes('const updateUiTemplatesFromChat = async'), 'moved out of app.mjs');
    assert.ok(!app.includes('const markUiTemplateStatus = '), 'moved out of app.mjs');
    assert.ok(!app.includes('let { uiTemplateUpdateSeq, uiTemplateUpdateAbortController } = uiState;'), 'lifecycle guards removed from uiState destructuring');
    // useCardOperations and ctx still receive abortUiTemplateUpdate / updateUiTemplatesFromChat
    assert.ok(app.includes('abortUiTemplateUpdate,'));
    assert.ok(app.includes('updateUiTemplatesFromChat,'));
});

test('useUiTemplatePipeline returns callable members (runtime smoke)', async () => {
    const { useUiTemplatePipeline } = await import('../src/composables/useUiTemplatePipeline.mjs');
    const pipeline = useUiTemplatePipeline({});
    const other = useUiTemplatePipeline({});
    assert.equal(typeof pipeline.updateUiTemplatesFromChat, 'function');
    assert.equal(typeof pipeline.markUiTemplateStatus, 'function');
    assert.equal(typeof pipeline.failUiTemplateAnalysis, 'function');
    assert.equal(typeof pipeline.abortUiTemplateUpdate, 'function');
    assert.notEqual(pipeline.updateUiTemplatesFromChat, other.updateUiTemplatesFromChat, 'independent closures per call');
});

// --- useActiveToolPipeline (Phase 3.0): active tool queue execution ---

test('useActiveToolPipeline composable owns the tool queue run', () => {
    assert.ok(activeToolPipelineSource.includes("import { cleanupActiveToolCaptureState, stripActiveToolCallsFromAssistant } from '../modules/utils.mjs';"), 'imports utils helpers');
    assert.ok(activeToolPipelineSource.includes('export function useActiveToolPipeline(deps)'), 'deps-injecting factory export');
    assert.ok(activeToolPipelineSource.includes('const handleActiveToolCallFromAssistant = async (assistantMessage, activeToolDepth = 0) => {'), 'owns handleActiveToolCallFromAssistant');
    assert.ok(activeToolPipelineSource.includes('const ACTIVE_TOOL_MAX_AUTO_CONTINUE = 4;'), 'owns the auto-continue limit');
    // run AbortController is reached through the shared-guard accessors, never rebound locally
    assert.ok(activeToolPipelineSource.includes('setActiveToolQueueAbortController(toolAbort);'), 'stores run controller through bridge');
    assert.ok(activeToolPipelineSource.includes('getActiveToolQueueAbortController() === toolAbort'), 'clears run controller through bridge');
    assert.ok(!activeToolPipelineSource.includes('activeToolQueueAbortController ='), 'no local reassignment of the shared binding');
    assert.ok(activeToolPipelineSource.includes('return { handleActiveToolCallFromAssistant };'));
});

test('app.mjs wires useActiveToolPipeline with a late-bound bridge into useMessageSender', () => {
    assert.ok(app.includes("import { useActiveToolPipeline } from '../composables/useActiveToolPipeline.mjs';"), 'import');
    assert.equal(app.split('useActiveToolPipeline(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('let activeToolPipeline = null;'), 'late-bound bridge binding declared before both factories');
    // mutual recursion: useMessageSender receives the wrapper, pipeline receives generateResponse
    assert.ok(app.includes('handleActiveToolCallFromAssistant: (...args) => activeToolPipeline.handleActiveToolCallFromAssistant(...args),'), 'useMessageSender dep is the late-bound wrapper');
    assert.ok(app.includes('const { handleActiveToolCallFromAssistant } = useActiveToolPipeline({'), 'destructures at the wiring site');
    assert.ok(app.includes('activeToolPipeline = { handleActiveToolCallFromAssistant };'), 'bridge assigned after wiring');
    // app.mjs no longer holds the moved definition or the auto-continue constant
    assert.ok(!app.includes('const handleActiveToolCallFromAssistant = async'), 'moved out of app.mjs');
    assert.ok(!app.includes('const ACTIVE_TOOL_MAX_AUTO_CONTINUE = 4;'), 'constant moved to the pipeline');
    // the shared chatState guard binding stays in app.mjs for stopGeneration
    assert.ok(app.includes('let { activeToolQueueAbortController } = chatState;'));
    assert.ok(app.includes('const getActiveToolQueueAbortController = () => activeToolQueueAbortController;'), 'getter accessor defined');
});

test('useActiveToolPipeline returns a callable member (runtime smoke)', async () => {
    const { useActiveToolPipeline } = await import('../src/composables/useActiveToolPipeline.mjs');
    const pipeline = useActiveToolPipeline({});
    const other = useActiveToolPipeline({});
    assert.equal(typeof pipeline.handleActiveToolCallFromAssistant, 'function');
    assert.notEqual(pipeline.handleActiveToolCallFromAssistant, other.handleActiveToolCallFromAssistant, 'independent closures per call');
});

// --- useDataLoader (Phase 3.0): startup data load / migration ---

test('useDataLoader composable owns loadData', () => {
    assert.ok(dataLoaderSource.includes("import { generateUUID } from '../modules/utils.mjs';"), 'imports utils helper');
    assert.ok(dataLoaderSource.includes('export function useDataLoader(deps)'), 'deps-injecting factory export');
    assert.ok(dataLoaderSource.includes('const loadData = async () => {'), 'owns loadData');
    assert.ok(dataLoaderSource.includes('setDataLoadFailed(true); // 阻止后续 saveData 用默认空值覆盖存储中的数据'), 'flips the failure guard through the bridge');
    assert.ok(!/_dataLoadFailed\s*[=!]/.test(dataLoaderSource), 'no direct access to the shared guard binding');
    // migrations stay intact (the migration marker is the guard flag itself —
    // its console.log went away in batch A3, 2026-12-05)
    assert.ok(dataLoaderSource.includes('let migrated = false;'), 'character UUID migration kept');
    assert.ok(dataLoaderSource.includes("normalizeRegexScript(script, 'character')"), 'character regex normalization kept');
    assert.ok(dataLoaderSource.includes('Migrate single user to profiles'), 'user profile migration kept');
    assert.ok(dataLoaderSource.includes('Number(settings.modelPoolVersion || 0) < MODEL_POOL_VERSION'),
        'one-time model-pool migration: the slots fold into the pool once on load (2026-12-26)');
    assert.ok(dataLoaderSource.includes('settings.modelPoolVersion = MODEL_POOL_VERSION;'),
        'migration flag is bumped so the migration runs exactly once');
    assert.ok(dataLoaderSource.includes('return { loadData };'));
});

test('app.mjs wires useDataLoader after its last dep', () => {
    assert.ok(app.includes("import { useDataLoader } from '../composables/useDataLoader.mjs';"), 'import');
    assert.equal(app.split('useDataLoader(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { loadData } = useDataLoader({'), 'destructures at the wiring site');
    // the wiring comment must pin the placement reason (last dep defined above)
    assert.ok(app.includes('after its last dep (normalizeCharacterUiTemplates, above) is defined.'), 'late wiring documented');
    // app.mjs no longer holds the moved definition
    assert.ok(!app.includes('const loadData = async'), 'moved out of app.mjs');
    assert.ok(app.includes('/* extracted loadData — src/composables/useDataLoader.mjs (Phase 3.0) */'), 'marker comment at the original site');
    // the shared guard stays in app.mjs for saveData, with the setter bridge
    assert.ok(app.includes('let _dataLoadFailed = false;'));
    assert.ok(app.includes('const setDataLoadFailed = (value) => {'), 'setter bridge defined');
    assert.ok(app.includes('if (_dataLoadFailed) {'), 'saveData still reads the guard');
});

test('useDataLoader restores data end-to-end with mocked storage (runtime)', async () => {
    const { useDataLoader } = await import('../src/composables/useDataLoader.mjs');
    const { createCharacterStore } = await import('../src/modules/character-store.mjs');
    // in-memory storage mock
    const store = new Map();
    const getStoredValue = async (key) => structuredClone(store.get(key));
    const setStoredValue = async (key, value) => { store.set(key, structuredClone(value)); };
    // P2-B: full-key batched read over the same in-memory store.
    const getStoredMany = async (keys) => keys.map(key => ({
        key,
        value: structuredClone(store.get(key.replace(/^rp_hub_/, '')))
    }));
    const normalizeRegexScript = (script, scope) => ({ ...script, scope: script.scope || scope });
    const normalizeWorldInfoEntry = (entry) => ({ ...entry });
    const normalizeUiTemplate = (t) => ({ ...t });
    const normalizeActiveTools = (items) => items;
    const normalizeApiProviderSettings = () => { };
    const normalizeActiveToolAggressivenessSettings = () => { };
    const normalizeMemorySettings = () => { };
    const normalizeFontFamily = (v) => v;
    const applyFontFamily = () => { };
    const syncChatModelFromPresets = () => 'm';
    const getApiProviderByUrl = () => null;
    let loadFailed = false;

    // legacy character without uuid/createdAt + scenario field, plus saved user/settings
    store.set('characters', [{ name: '旧卡', scenario: '旧场景', worldInfo: [{ scope: 'global', id: 'g1' }], regexScripts: [{ name: 'r', scope: 'global' }] }]);
    store.set('user', { name: '老用户' });
    store.set('settings', { model: 'm1' });
    let loadErrorToast = null;
    // The real character store, wired to the same in-memory kv (the
    // repository mock strips the rp_hub_ prefix).
    const kvRepository = {
        async setMany(entries) {
            // mirror the real repository: values arrive as objects, serialized here
            entries.forEach(entry => store.set(entry.key.replace(/^rp_hub_/, ''), JSON.parse(JSON.stringify(entry.value))));
        },
        async remove(key) { store.delete(key.replace(/^rp_hub_/, '')); }
    };
    const charactersRef = { value: [] };
    const characterStore = createCharacterStore({
        getCharacters: () => charactersRef.value,
        getRepository: () => kvRepository,
        unwrapForStorage: value => JSON.parse(JSON.stringify(value)),
        logStorageEvent: () => {}
    });
    const loader = useDataLoader({
        initDB: async () => { },
        getStoredValue, setStoredValue, getStoredMany, characterStore,
        characterCardStorageKey: (uuid) => `rp_hub_character_card_${uuid}`,
        characters: charactersRef,
        settings: { model: '', fontFamily: 'modern', fontFamilyVersion: 4, contextSize: 0, apiProviderId: '', stream: false },
        presets: { value: [] },
        deletedDefaultPresetNames: { value: [] },
        globalRegexScripts: { value: [] },
        regexScripts: { value: [] },
        globalWorldInfo: { value: [] },
        worldInfo: { value: [] },
        worldInfoSettings: {},
        globalUiTemplates: { value: [] },
        activeTools: { value: [] },
        user: {},
        userProfiles: { value: [] },
        activeProfileId: { value: null },
        lastActiveCharacterId: { value: null },
        memorySettings: {},
        tokenUsageHistory: { value: [] },
        DEFAULT_API_PROVIDER_ID: 'default',
        MAX_CONTEXT_SIZE: 64,
        imageModelOptions: [
            { value: 'nai-diffusion-4-5-full', label: 'V4.5 完整版（-1）' },
            { value: 'nai-diffusion-5-full', label: 'V5 完整版（-5）' }
        ],
        imageSizeOptions: [{ value: '竖图', label: '竖图' }, { value: '横图', label: '横图' }, { value: '方图', label: '方图' }],
        getApiProviderByUrl,
        apiProviderOptions: [{ id: 'sta1n' }],
        isValidChatProviderId: (id) => id === 'sta1n',
        normalizeApiProviderSettings,
        normalizeFontFamily,
        applyFontFamily,
        syncChatModelFromPresets,
        normalizeActiveToolAggressivenessSettings,
        normalizePreset: (p) => p,
        normalizeRegexScript,
        normalizeWorldInfoEntry,
        normalizeUiTemplate,
        normalizeActiveTools,
        normalizeCharacterUiTemplates: (char) => { char.uiTemplates = []; },
        normalizeMemorySettings,
        setDataLoadFailed: (v) => { loadFailed = v; },
        showToast: (msg) => { loadErrorToast = msg; }
    });

    await loader.loadData();
    assert.equal(loadFailed, false, 'no failure guard flip on the happy path');
    assert.equal(loadErrorToast, null, 'no error toast on the happy path');
    // P2-B: the legacy blob migrated — the roster now lives in card keys
    // plus the index. P2-E flipped D9's freeze into deletion: after the
    // cards + index land, the big key is GONE.
    const index = store.get('character_index');
    assert.equal(index.length, 1, 'the index carries the migrated roster');
    const migratedUuid = index[0].uuid;
    assert.ok(migratedUuid, 'legacy character migrated to uuid');
    assert.equal(index[0].name, '旧卡');
    assert.ok(index[0].createdAt, 'legacy character migrated to createdAt');
    const cardKey = `character_card_${migratedUuid}`;
    const storedCard = store.get(cardKey);
    assert.ok(storedCard, 'the per-card key landed');
    assert.ok(!('scenario' in storedCard), 'legacy scenario field dropped');
    assert.ok(!storedCard.worldInfo.some(entry => entry.scope === 'global'), 'global worldinfo entries filtered');
    assert.equal(storedCard.name, '旧卡', 'the migrated card carries the legacy data');
    assert.equal(store.get('characters'), undefined, 'the legacy blob does not exist after migration (P2-E)');
    // user restored
    assert.equal(store.get('user').name, '老用户');
    // settings merged (existing key only) + forced fields
    assert.equal(store.get('settings').model, 'm1');
});

test('useDataLoader flips the failure guard on storage errors (runtime)', async () => {
    const { useDataLoader } = await import('../src/composables/useDataLoader.mjs');
    let loadFailed = false;
    let errorToast = null;
    const loader = useDataLoader({
        initDB: async () => { throw new Error('db unavailable'); },
        getStoredValue: async () => undefined,
        setStoredValue: async () => { },
        getScopedStoredValue: async () => undefined,
        setScopedStoredValue: async () => { },
        deleteScopedStoredValue: async () => { },
        characters: { value: [] },
        settings: {},
        presets: { value: [] },
        deletedDefaultPresetNames: { value: [] },
        globalRegexScripts: { value: [] },
        regexScripts: { value: [] },
        globalWorldInfo: { value: [] },
        worldInfo: { value: [] },
        worldInfoSettings: {},
        globalUiTemplates: { value: [] },
        activeTools: { value: [] },
        user: {},
        userProfiles: { value: [] },
        activeProfileId: { value: null },
        lastActiveCharacterId: { value: null },
        memorySettings: {},
        tokenUsageHistory: { value: [] },
        DEFAULT_API_PROVIDER_ID: 'default',
        MAX_CONTEXT_SIZE: 64,
        getApiProviderByUrl: () => null,
        normalizeApiProviderSettings: () => { },
        normalizeFontFamily: (v) => v,
        applyFontFamily: () => { },
        syncChatModelFromPresets: () => '',
        normalizeActiveToolAggressivenessSettings: () => { },
        normalizePreset: (p) => p,
        normalizeRegexScript: (s, scope) => ({ ...s, scope }),
        normalizeWorldInfoEntry: (e) => e,
        normalizeUiTemplate: (t) => t,
        normalizeActiveTools: (i) => i,
        normalizeCharacterUiTemplates: () => { },
        normalizeMemorySettings: () => { },
        setDataLoadFailed: (v) => { loadFailed = v; },
        showToast: (msg) => { errorToast = msg; }
    });
    await loader.loadData();
    assert.equal(loadFailed, true, 'guard flipped so saveData refuses to overwrite storage with defaults');
    assert.equal(errorToast, '读取本地数据失败，已停止自动保存，请勿清除数据');
});

// --- useSpecialRules (Phase 3.0): image-gen special rule injection ---

test('useSpecialRules composable owns enforceSpecialRules', () => {
    assert.ok(specialRulesSource.includes("import { RPHubCardUtils } from '../modules/card-utils.mjs';"), 'imports card utils');
    assert.ok(specialRulesSource.includes('export function useSpecialRules(deps)'), 'deps-injecting factory export');
    assert.ok(specialRulesSource.includes('const enforceSpecialRules = () => {'), 'owns enforceSpecialRules');
    // rule injection behavior markers stay intact
    assert.ok(specialRulesSource.includes("const imageGenRegexName = 'NAI画图正则';"), 'NAI regex rule kept');
    assert.ok(specialRulesSource.includes("const autoImageGenWIName = '自动生图';"), 'auto image-gen world info kept');
    assert.ok(specialRulesSource.includes("regexScripts.value.unshift(imageGenRegexContent);"), 'regex list injection kept');
    assert.ok(specialRulesSource.includes("worldInfo.value.unshift(autoImageGenWIContent);"), 'worldinfo injection kept');
    assert.ok(specialRulesSource.includes('return { enforceSpecialRules };'));
    assert.ok(!specialRulesSource.includes('showToast('), 'no toast side effects');
    assert.ok(!specialRulesSource.includes('saveData('), 'no persistence side effects');
});

test('app.mjs wires useSpecialRules at the original declaration site', () => {
    assert.ok(app.includes("import { useSpecialRules } from '../composables/useSpecialRules.mjs';"), 'import');
    assert.equal(app.split('useSpecialRules(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { enforceSpecialRules } = useSpecialRules({'), 'destructures at the wiring site');
    assert.ok(!app.includes('const enforceSpecialRules = () => {'), 'moved out of app.mjs');
    // call sites stay: settings watch, character switch (useCardOperations), ctx export
    assert.ok(app.includes('enforceSpecialRules();'), 'call sites kept in app.mjs');
    assert.ok(app.includes('enforceSpecialRules,'), 'ctx export kept');
});

// --- useStoryBranching (Phase 3.0): story branch creation ---

test('app.mjs activates the executable-iframe lifecycle limiter (active iframes ≤ 3)', () => {
    // The module self-initializes on import: IntersectionObserver + MutationObserver
    // pick up every iframe.executable-html-frame and suspend offscreen frames.
    assert.ok(app.includes("import './html-frame-lifecycle.mjs';"), 'side-effect import wired');
});

test('app.mjs wires useStoryBranching after its last dep', () => {
    assert.ok(app.includes("import { useStoryBranching } from '../composables/useStoryBranching.mjs';"), 'import');
    assert.equal(app.split('useStoryBranching(').length - 1, 1, 'exactly one composable call per setup()');
    assert.ok(app.includes('const { createStoryBranch } = useStoryBranching({'), 'destructures at the wiring site');
    assert.ok(app.includes('after its last dep (copyUiTemplateRuntimeForBranch, above) is defined.'), 'late wiring documented');
    assert.ok(!app.includes('const createStoryBranch = async'), 'moved out of app.mjs');
    // ctx export kept
    assert.ok(app.includes('openStoryBranchModal, createStoryBranch, switchStoryBranch,'));
    // v6 L3: the legacy memories_* load guard was removed with the vector stack.
    assert.ok(!app.includes('setMemoriesLoaded'), 'vector memories guard setter removed');
    // fact-layer guard setters removed with the fact layer (2026-09-06 audit)
    assert.ok(!app.includes('setFactFragmentsLoaded'), 'fact guard setters removed');
});

test('Phase 3.0 device-caught dep regressions stay locked', () => {
    // v6 L3: the vector patrol and its embed-batch dep are gone.
    assert.ok(!app.includes('_doBatchEmbedMemoryChunks'), 'embedding batch helper removed');
    // updateActiveToolResultContext: missing dep broke tool result bookkeeping
    assert.ok(activeToolPipelineSource.includes('        updateActiveToolResultContext,'), 'tool pipeline destructures updateActiveToolResultContext');
    // cloneForStorage: missing dep broke branch seeding (device logcat);
    // memoryFacts dep removed with the fact layer (2026-09-06 audit)
    assert.ok(branchingSource.includes('        cloneForStorage,'), 'branching destructures cloneForStorage');
    assert.ok(!branchingSource.includes('memoryFacts'), 'fact dep stays removed');
});

test('v6: character deletion clears the memory ledger (via the scoped-keys registry)', () => {
    // P2-A: the per-family list moved into deleteCharacterData; the sites
    // call the helper (which covers memory_ledger among the six families).
    const hits = (cardOpsSource.match(/deleteCharacterData\(/g) || []).length;
    assert.equal(hits, 2, 'single and batch deletion both go through deleteCharacterData');
});
