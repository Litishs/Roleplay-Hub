// Model pool contract (2026-12-26): the persisted pool that replaced the
// three chat slots.
//
// Behavior (import): pool add / toggle / remove, binding release when an
// entry goes away, the one-time slot → pool migration and the hidden →
// added providers migration. Text: the settings fields, the data-loader
// migration call and the composable wiring.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    MODEL_POOL_VERSION,
    addToPool,
    findPoolEntry,
    listPoolModels,
    migrateAddedProviders,
    migrateToModelPool,
    poolCount,
    poolEntries,
    poolEntryLabel,
    poolEntryUses,
    releasePoolPair,
    removeFromPool,
    resolveChatProviderId,
    setPoolEnabled
} from '../src/modules/model-pool.mjs';

const BUILTINS = ['sta1n', 'deepseek', 'openrouter', 'zhipu'];
const knownProvider = id => BUILTINS.includes(id) || id === 'custom';

const seededSettings = () => ({
    modelPool: {},
    chatProviderId: '',
    apiProviderId: 'deepseek',
    model: 'deepseek-chat',
    visionModel: 'glm-4v',
    visionModelProvider: 'zhipu'
});

test('addToPool appends enabled entries and never duplicates a model', () => {
    const settings = seededSettings();
    assert.equal(addToPool(settings, 'deepseek', 'deepseek-chat')?.on, true);
    addToPool(settings, 'deepseek', ' deepseek-reasoner ', { alias: '推理版', vision: true });
    addToPool(settings, 'deepseek', 'deepseek-chat', { on: false, alias: '重复' });
    assert.deepEqual(poolEntries(settings, 'deepseek').map(entry => entry.id), ['deepseek-chat', 'deepseek-reasoner']);
    // An existing entry keeps its state unless the patch spells it out.
    assert.equal(findPoolEntry(settings, 'deepseek', 'deepseek-chat').on, false);
    assert.equal(findPoolEntry(settings, 'deepseek', 'deepseek-chat').alias, '重复');
    assert.equal(findPoolEntry(settings, 'deepseek', 'deepseek-reasoner').alias, '推理版');
    assert.equal(findPoolEntry(settings, 'deepseek', 'deepseek-reasoner').vision, true);
    // Blank ids and missing providers are refused.
    assert.equal(addToPool(settings, 'deepseek', '  '), null);
    assert.equal(addToPool(settings, '', 'x'), null);
});

test('the pickers list only enabled entries, in pool order, across providers', () => {
    const settings = seededSettings();
    addToPool(settings, 'zhipu', 'glm-5');
    addToPool(settings, 'deepseek', 'deepseek-chat', { on: false });
    addToPool(settings, 'deepseek', 'deepseek-reasoner');
    assert.deepEqual(listPoolModels(settings).map(entry => `${entry.providerId}:${entry.id}`), ['zhipu:glm-5', 'deepseek:deepseek-reasoner']);
    assert.equal(poolCount(settings, 'deepseek'), 1);
    assert.equal(poolCount(settings, 'openrouter'), 0);
    assert.deepEqual(poolEntries(settings, 'nope'), []);
    assert.equal(setPoolEnabled(settings, 'deepseek', 'deepseek-chat', true), true);
    assert.equal(setPoolEnabled(settings, 'deepseek', 'ghost', true), false);
    assert.equal(poolCount(settings, 'deepseek'), 2);
});

test('removeFromPool hands back the entry and stays quiet on a miss', () => {
    const settings = seededSettings();
    addToPool(settings, 'deepseek', 'deepseek-reasoner', { alias: '推理版' });
    assert.deepEqual(removeFromPool(settings, 'deepseek', 'deepseek-reasoner'), { id: 'deepseek-reasoner', on: true, alias: '推理版', vision: false });
    assert.equal(removeFromPool(settings, 'deepseek', 'deepseek-reasoner'), null);
    assert.equal(poolEntryLabel({ id: 'x', alias: '' }), 'x');
});

test('releasePoolPair moves the chat model to the next enabled entry', () => {
    const settings = seededSettings();
    settings.chatProviderId = 'deepseek';
    addToPool(settings, 'deepseek', 'deepseek-chat');
    addToPool(settings, 'zhipu', 'glm-5');
    setPoolEnabled(settings, 'deepseek', 'deepseek-chat', false);
    const result = releasePoolPair(settings, { memoryProviderId: '', classicModel: '' }, { providerId: 'deepseek', modelId: 'deepseek-chat' });
    assert.deepEqual(result, { chatSwitched: true });
    assert.equal(settings.model, 'glm-5');
    assert.equal(settings.chatProviderId, 'zhipu');
});

test('releasePoolPair clears the chat model when nothing is left', () => {
    const settings = seededSettings();
    settings.chatProviderId = 'deepseek';
    addToPool(settings, 'deepseek', 'deepseek-chat');
    removeFromPool(settings, 'deepseek', 'deepseek-chat');
    const result = releasePoolPair(settings, null, { providerId: 'deepseek', modelId: 'deepseek-chat' });
    assert.deepEqual(result, { chatSwitched: false });
    assert.equal(settings.model, '');
    assert.equal(settings.chatProviderId, '');
});

test('releasePoolPair lets go of vision and memory only when they point at the pair', () => {
    const settings = seededSettings();
    settings.visionModel = 'glm-4v';
    settings.visionModelProvider = 'zhipu';
    const memorySettings = { memoryProviderId: 'deepseek', classicModel: 'deepseek-chat' };
    releasePoolPair(settings, memorySettings, { providerId: 'zhipu', modelId: 'glm-4v' });
    assert.equal(settings.visionModel, '');
    assert.equal(settings.visionModelProvider, '');
    assert.equal(memorySettings.classicModel, 'deepseek-chat');
    // Same model id on another provider is a different entry.
    releasePoolPair(settings, memorySettings, { providerId: 'zhipu', modelId: 'deepseek-chat' });
    assert.equal(memorySettings.classicModel, 'deepseek-chat');
    releasePoolPair(settings, memorySettings, { providerId: 'deepseek', modelId: 'deepseek-chat' });
    assert.equal(memorySettings.classicModel, '');
});

test('a legacy vision binding (no provider) counts as the chat provider', () => {
    const settings = seededSettings();
    settings.visionModelProvider = '';
    settings.chatProviderId = 'deepseek';
    assert.deepEqual(poolEntryUses(settings, { memoryProviderId: '', classicModel: '' }, { providerId: 'deepseek', modelId: 'glm-4v' }), ['vision']);
    releasePoolPair(settings, null, { providerId: 'deepseek', modelId: 'glm-4v' });
    assert.equal(settings.visionModel, '');
});

test('poolEntryUses names every binding that points at an entry', () => {
    const settings = seededSettings();
    settings.model = 'glm-4v';
    settings.chatProviderId = 'zhipu';
    const memorySettings = { memoryProviderId: 'zhipu', classicModel: 'glm-4v' };
    assert.deepEqual(poolEntryUses(settings, memorySettings, { providerId: 'zhipu', modelId: 'glm-4v' }), ['chat', 'vision', 'memory']);
    assert.deepEqual(poolEntryUses(settings, memorySettings, { providerId: 'deepseek', modelId: 'glm-4v' }), []);
    assert.equal(resolveChatProviderId({ ...settings, chatProviderId: '' }), 'deepseek');
});

test('migrateToModelPool folds the three slots, the chat / vision / memory models into the pool', () => {
    const settings = {
        ...seededSettings(),
        apiProviderId: 'deepseek',
        chatProviderId: 'zhipu',
        model: 'glm-5',
        qualityModel: 'glm-5',
        qualityModelProvider: 'zhipu',
        balancedModel: '',
        balancedModelProvider: '',
        // A legacy slot without a provider lands under the chat provider.
        fastModel: 'glm-5-air',
        fastModelProvider: '',
        visionModel: 'glm-4v',
        visionModelProvider: '',
        slotProviderBindingVersion: 1
    };
    const memorySettings = { memoryProviderId: 'deepseek', classicModel: 'deepseek-chat' };
    assert.equal(migrateToModelPool(settings, memorySettings, knownProvider), true);
    assert.deepEqual(listPoolModels(settings).map(entry => `${entry.providerId}:${entry.id}`), [
        'zhipu:glm-5', 'zhipu:glm-5-air', 'zhipu:glm-4v', 'deepseek:deepseek-chat'
    ]);
    // The legacy vision binding is frozen to the chat provider and tagged.
    assert.equal(settings.visionModelProvider, 'zhipu');
    assert.equal(findPoolEntry(settings, 'zhipu', 'glm-4v').vision, true);
    assert.equal(settings.modelPoolVersion, MODEL_POOL_VERSION);
    for (const key of ['qualityModel', 'balancedModel', 'fastModel', 'qualityModelProvider', 'balancedModelProvider', 'fastModelProvider', 'slotProviderBindingVersion']) {
        assert.equal(key in settings, false, `${key} should be gone`);
    }
    // Second run is a no-op.
    assert.equal(migrateToModelPool(settings, memorySettings, knownProvider), false);
});

test('migrateToModelPool skips providers that no longer exist', () => {
    const settings = {
        ...seededSettings(),
        visionModel: '',
        visionModelProvider: '',
        qualityModel: 'ghost-model',
        qualityModelProvider: 'custom_dyn_9',
        balancedModel: '',
        fastModel: ''
    };
    assert.equal(migrateToModelPool(settings, null, knownProvider), true);
    assert.deepEqual(listPoolModels(settings).map(entry => `${entry.providerId}:${entry.id}`), ['deepseek:deepseek-chat']);
});

test('migrateAddedProviders keeps built-ins with pool entries or a live binding, and honours an old hide', () => {
    const settings = {
        apiProviderId: 'openrouter',
        chatProviderId: '',
        visionModelProvider: 'zhipu',
        apiProviderKeys: { sta1n: 'sk-1', deepseek: '  ', openrouter: '', zhipu: '' },
        hiddenApiProviders: ['sta1n', 'zhipu'],
        modelPool: { deepseek: [{ id: 'deepseek-chat', on: true, alias: '', vision: false }] },
        addedApiProviders: undefined
    };
    assert.equal(migrateAddedProviders(settings, null, BUILTINS), true);
    // sta1n: hidden, nothing points at it (its key is left alone). deepseek: holds pool entries. openrouter: browsed. zhipu: hidden but bound by vision.
    assert.deepEqual(settings.addedApiProviders, ['deepseek', 'openrouter', 'zhipu']);
    assert.equal('hiddenApiProviders' in settings, false);
    // Already migrated data is left alone.
    assert.equal(migrateAddedProviders(settings, null, BUILTINS), false);
});

test('migrateAddedProviders drops a hidden built-in that nothing points at', () => {
    const settings = {
        apiProviderId: 'deepseek',
        apiProviderKeys: { deepseek: 'sk-1', openrouter: '' },
        hiddenApiProviders: ['openrouter']
    };
    migrateAddedProviders(settings, null, BUILTINS);
    assert.deepEqual(settings.addedApiProviders, ['deepseek']);
});

test('settings declare the pool and no longer declare the slots', async () => {
    const source = await readFile(new URL('../src/composables/useSettingsState.mjs', import.meta.url), 'utf8');
    for (const field of ['modelPool:', 'modelPoolVersion:', 'addedApiProviders:', 'visionModelProvider:']) {
        assert.ok(source.includes(field), `useSettingsState should declare ${field}`);
    }
    for (const retired of ['qualityModel', 'balancedModel', 'fastModel', 'slotProviderBindingVersion', 'hiddenApiProviders']) {
        assert.equal(source.includes(retired), false, `${retired} is retired`);
    }
});

test('the data loader runs both migrations once, below the pool version', async () => {
    const source = await readFile(new URL('../src/composables/useDataLoader.mjs', import.meta.url), 'utf8');
    assert.ok(source.includes('Number(settings.modelPoolVersion || 0) < MODEL_POOL_VERSION'));
    assert.ok(source.includes('migrateToModelPool(legacy, savedMemorySettings, isValidChatProviderId)'));
    assert.ok(source.includes('migrateAddedProviders(legacy, savedMemorySettings, apiProviderOptions.map(provider => provider.id))'));
    assert.ok(source.includes('settings.modelPoolVersion = MODEL_POOL_VERSION'));
    assert.equal(source.includes('slotProviderBindingVersion'), false);
});

test('composables expose the pool wiring and drop the slot / hide helpers', async () => {
    const read = path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');
    const [selection, providers, pool, app] = await Promise.all([
        read('composables/useModelSelection.mjs'),
        read('composables/useProviderConfig.mjs'),
        read('composables/useModelPool.mjs'),
        read('modules/app.mjs')
    ]);
    assert.ok(selection.includes('selectChatModel'));
    assert.ok(selection.includes('listPoolModels(settings)'));
    assert.equal(selection.includes('qualityModel'), false);
    const openPicker = selection.slice(selection.indexOf('const openModelSelector'), selection.indexOf('const selectModel'));
    assert.equal(openPicker.includes('fetch'), false, 'opening a picker must not fetch');
    assert.ok(providers.includes('const addProvider = (providerId) => {'));
    assert.ok(providers.includes('const getVisionProvider = () => {'));
    assert.equal(providers.includes('restoreHiddenProviders'), false);
    assert.equal(providers.includes('hiddenApiProviders'), false);
    assert.ok(pool.includes('const togglePoolEntry = (providerId, modelId) => {'));
    assert.ok(pool.includes('const addPoolModel = (providerId, modelId) => {'));
    assert.ok(app.includes("import { useModelPool } from '../composables/useModelPool.mjs'"));
    assert.ok(app.includes('} = useModelPool({ settings, memorySettings, apiConfigState, showToast, providerConfig })'));
    assert.ok(app.includes('selectApiProvider, addCustomProvider, addProvider, renameProvider, removeProvider'));
    assert.equal(app.includes('restoreHiddenProviders'), false);
});
