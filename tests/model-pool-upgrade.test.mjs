// Upgrade-path regression for the model pool (2026-12-27).
//
// loadData over a saved install from the slot era, with the REAL settings
// defaults and the real provider catalogue. The first cut of the migration
// handed migrateAddedProviders the live reactive's list — the default [] plus
// the browsed provider normalizeApiProviderSettings() had pushed a moment
// earlier — so it read as "already migrated" and an upgrade kept no provider
// but the browsed one, although the chat / vision / memory models lived under
// the others and the new page could not reach them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { useDataLoader } from '../src/composables/useDataLoader.mjs';
import { useApiConfig } from '../src/composables/useApiConfig.mjs';
import { useProviderConfig } from '../src/composables/useProviderConfig.mjs';
import { createCharacterStore } from '../src/modules/character-store.mjs';

// The composable reads window.innerWidth / matchMedia for defaults; stub for Node.
if (typeof globalThis.window === 'undefined') {
    globalThis.window = { innerWidth: 1024, matchMedia: () => ({ matches: false }) };
}
const { useSettingsState } = await import('../src/composables/useSettingsState.mjs');

const SAVED_SETTINGS = {
    model: 'old-chat', chatProviderId: 'deepseek', apiProviderId: 'sta1n',
    qualityModel: 'old-quality', qualityModelProvider: 'sta1n',
    balancedModel: 'old-balanced', balancedModelProvider: '',
    visionModel: 'old-vision',
    slotProviderBindingVersion: 1,
    hiddenApiProviders: ['openrouter'],
    apiProviderKeys: { siliconflow: 'sk-sf' }
};
const SAVED_MEMORY = { classicModel: 'old-memory', memoryProviderId: 'zhipu', enabled: false };

/** A saved install, loaded the way app.mjs loads it (in-memory storage). */
const loadSaved = async ({ realNormalize = false, settingsBlob = SAVED_SETTINGS, memoryBlob = SAVED_MEMORY } = {}) => {
    const store = new Map();
    const getStoredValue = async (key) => structuredClone(store.get(key));
    const setStoredValue = async (key, value) => { store.set(key, structuredClone(value)); };
    const getStoredMany = async (keys) => keys.map(key => ({
        key,
        value: structuredClone(store.get(key.replace(/^rp_hub_/, '')))
    }));
    store.set('characters', [{ name: '旧卡', description: '旧卡描述' }]);
    store.set('user', { name: '老用户' });
    store.set('settings', settingsBlob);
    store.set('memory_settings', memoryBlob);

    const settingsState = useSettingsState();
    const settings = settingsState.settings;
    const apiConfigState = useApiConfig(settings);
    const memorySettings = {};
    const showToast = () => {};
    // realNormalize is the faithful startup order: loadData calls the real
    // normalize before the migration runs. Without it the migration is
    // isolated.
    const providerConfig = realNormalize
        ? useProviderConfig({
            settings, DEFAULT_API_PROVIDER_ID: settingsState.DEFAULT_API_PROVIDER_ID,
            memorySystemState: { memorySettings }, apiConfigState, showToast
        })
        : null;

    const charactersRef = { value: [] };
    const kvRepository = {
        async setMany(entries) {
            entries.forEach(entry => store.set(entry.key.replace(/^rp_hub_/, ''), JSON.parse(JSON.stringify(entry.value))));
        },
        async remove(key) { store.delete(key.replace(/^rp_hub_/, '')); }
    };
    const characterStore = createCharacterStore({
        getCharacters: () => charactersRef.value,
        getRepository: () => kvRepository,
        unwrapForStorage: value => JSON.parse(JSON.stringify(value)),
        logStorageEvent: () => {}
    });
    const user = {};
    const state = { loadFailed: false };
    const loader = useDataLoader({
        initDB: async () => { },
        getStoredValue, setStoredValue, getStoredMany, characterStore,
        characterCardStorageKey: (uuid) => `rp_hub_character_card_${uuid}`,
        characters: charactersRef,
        settings,
        presets: { value: [] },
        deletedDefaultPresetNames: { value: [] },
        globalRegexScripts: { value: [] },
        regexScripts: { value: [] },
        globalWorldInfo: { value: [] },
        worldInfo: { value: [] },
        worldInfoSettings: {},
        globalUiTemplates: { value: [] },
        activeTools: { value: [] },
        user,
        userProfiles: { value: [] },
        activeProfileId: { value: null },
        lastActiveCharacterId: { value: null },
        memorySettings,
        tokenUsageHistory: { value: [] },
        DEFAULT_API_PROVIDER_ID: settingsState.DEFAULT_API_PROVIDER_ID,
        MAX_CONTEXT_SIZE: settingsState.MAX_CONTEXT_SIZE,
        imageModelOptions: settingsState.imageModelOptions,
        imageSizeOptions: settingsState.imageSizeOptions,
        getApiProviderByUrl: () => null,
        apiProviderOptions: apiConfigState.apiProviderOptions,
        isValidChatProviderId: (id) => Boolean(apiConfigState.getApiProviderById(id)) || apiConfigState.isCustomApiProviderId(id),
        normalizeApiProviderSettings: providerConfig ? providerConfig.normalizeApiProviderSettings : () => { },
        normalizeFontFamily: (v) => v,
        applyFontFamily: () => { },
        syncChatModelFromPresets: () => '',
        normalizeActiveToolAggressivenessSettings: () => { },
        normalizePreset: (p) => p,
        normalizeRegexScript: (script) => ({ ...script }),
        normalizeWorldInfoEntry: (entry) => ({ ...entry }),
        normalizeUiTemplate: (t) => ({ ...t }),
        normalizeActiveTools: (items) => items,
        normalizeCharacterUiTemplates: (char) => { char.uiTemplates = []; },
        normalizeMemorySettings: () => { },
        setDataLoadFailed: (v) => { state.loadFailed = v; },
        showToast: () => {}
    });
    await loader.loadData();
    return { settings, store, user, state };
};

// sta1n: browsed. deepseek: chat + vision. siliconflow: holds a key. zhipu: memory.
// openrouter was hidden and nothing points at it.
const EXPECTED_ADDED = ['sta1n', 'deepseek', 'siliconflow', 'zhipu'];

/** Everything an upgrade from the slot era must preserve and fold into the pool. */
const assertUpgraded = (t, label) => {
    const { settings } = t;
    assert.equal(t.state.loadFailed, false, `${label}: no load failure`);
    assert.equal(settings.modelPoolVersion, 1, `${label}: the migration ran once`);
    assert.equal('qualityModel' in settings, false, `${label}: the slot fields are gone`);
    assert.equal(settings.model, 'old-chat', `${label}: the chat pair survives`);
    assert.equal(settings.chatProviderId, 'deepseek');
    assert.equal(settings.visionModel, 'old-vision');
    assert.equal(settings.visionModelProvider, 'deepseek', `${label}: a legacy vision binding freezes to the chat provider`);
    assert.equal(Object.keys(settings.modelPool).sort().join(), 'deepseek,sta1n,zhipu', `${label}: slot, chat, vision and memory models landed in the pool`);
    assert.deepEqual([...settings.modelPool.deepseek].map(entry => entry.id), ['old-balanced', 'old-chat', 'old-vision']);
    assert.equal(settings.modelPool.deepseek[2].vision, true);
    assert.deepEqual([...settings.addedApiProviders], EXPECTED_ADDED, `${label}: every provider something points at stays reachable`);
    assert.equal('hiddenApiProviders' in settings, false);
    assert.equal(t.store.get('character_index').length, 1, `${label}: the character came through`);
    assert.equal(t.user.name, '老用户', `${label}: the user came through`);
};

test('an upgrade keeps every bound provider on the added list (faithful startup order)', async () => {
    assertUpgraded(await loadSaved({ realNormalize: true }), 'first load');
});

test('the migration itself derives the added list without the normalize step', async () => {
    assertUpgraded(await loadSaved(), 'load');
});

test('a blob already in pool shape is loaded as saved: the migration does not run again', async () => {
    const first = await loadSaved();
    // The user removes every built-in but the chat provider, the app saves.
    first.settings.addedApiProviders.splice(0, first.settings.addedApiProviders.length, 'deepseek');
    const saved = JSON.parse(JSON.stringify(first.settings));
    assert.equal(saved.modelPoolVersion, 1);
    const again = await loadSaved({ settingsBlob: saved });
    assert.deepEqual([...again.settings.addedApiProviders], ['deepseek'], 'the saved list is left alone');
    assert.equal(Object.keys(again.settings.modelPool).sort().join(), 'deepseek,sta1n,zhipu', 'the pool is untouched');
});

test('an install migrated with a broken list is repaired on load', async () => {
    // What the first cut of the migration could leave behind: version 1, the
    // pool intact, but only the browsed provider on the list.
    const broken = JSON.parse(JSON.stringify((await loadSaved()).settings));
    broken.addedApiProviders = ['sta1n'];
    const repaired = await loadSaved({ realNormalize: true, settingsBlob: broken });
    // Providers that hold pool entries or carry a binding come back; one that
    // only ever had a key is not inferred and is re-added by hand.
    assert.deepEqual([...repaired.settings.addedApiProviders], ['sta1n', 'deepseek', 'zhipu']);
    assert.equal(repaired.settings.modelPoolVersion, 1, 'no second migration');
});
