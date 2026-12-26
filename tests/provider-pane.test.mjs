// Behavior tests for the provider pane (2026-12-26 model pool): the
// composable behind the API 连接与服务 page's provider list / detail, and
// the page-overlay registry the Android back key consults.
import assert from 'node:assert/strict';
import test from 'node:test';
import { reactive } from 'vue';
import { useProviderPane } from '../src/composables/useProviderPane.mjs';
import {
    registerPageOverlay,
    pageOverlayOpen,
    closePageOverlay,
    resetPageOverlays
} from '../src/modules/page-overlay.mjs';
import { useProviderConfig } from '../src/composables/useProviderConfig.mjs';
import { useApiConfig } from '../src/composables/useApiConfig.mjs';

// A small world with two built-ins (one added, one not yet), the fixed
// custom slot and one dynamic custom provider. The real composables do the
// mutations so the pane is tested against the wiring it will run against.
const createHarness = ({ wide = false, balances = {} } = {}) => {
    const settings = reactive({
        apiUrl: '', apiKey: '', model: '', chatProviderId: '', visionModel: '', visionModelProvider: '',
        apiProviderId: 'sta1n', apiProviderKeys: { sta1n: 'sk-a', custom_dyn_2: 'sk-c' },
        customApiProviders: [{ id: 'custom_dyn_2', name: '我的中转', apiUrl: 'https://relay.example/v1' }],
        customApiUrl: '',
        apiProviderNameOverrides: {},
        addedApiProviders: ['sta1n'],
        modelPool: {
            sta1n: [
                { id: 'sta1n-chat', on: true, alias: '', vision: false },
                { id: 'sta1n-vision', on: true, alias: '看图', vision: true }
            ],
            custom_dyn_2: [{ id: 'relay-model', on: false, alias: '', vision: false }]
        },
        modelPoolVersion: 1,
        modelContextWindows: {},
        providerBalanceQueryEnabled: true
    });
    const memorySettings = reactive({ classicModel: '', memoryProviderId: '' });
    const apiConfigState = useApiConfig(settings);
    Object.keys(balances).forEach(id => { apiConfigState.providerBalances[id] = balances[id]; });
    const toasts = [];
    const showToast = (message, type) => toasts.push({ message, type });
    const providerConfig = useProviderConfig({ settings, DEFAULT_API_PROVIDER_ID: 'sta1n', memorySystemState: { memorySettings }, apiConfigState, showToast });
    const calls = [];
    const pane = useProviderPane({
        settings,
        memorySettings,
        apiConfigState,
        providerConfig,
        showToast,
        fetchModelsForProvider: (id, options) => calls.push({ id, options }),
        openModelSelector: target => calls.push({ target })
    });
    pane.isWide.value = wide;
    return { settings, memorySettings, apiConfigState, providerConfig, pane, toasts, calls };
};

test('the list shows added providers only, with model counts and a live dot for the browsed one', () => {
    const { pane } = createHarness({ balances: { sta1n: { status: 'ok', amount: 12.5, currency: 'CNY' } } });
    assert.deepEqual(pane.rows.value.map(row => row.id), ['sta1n', 'custom', 'custom_dyn_2'],
        'the added built-in, the fixed custom slot and the dynamic entry; every other built-in is not on the list');
    const sta1n = pane.rows.value[0];
    assert.equal(sta1n.sub, '2 个模型 · 余额 ¥12.50');
    assert.equal(sta1n.dot, 'off', 'no probe ran yet');
    const relay = pane.rows.value.find(row => row.id === 'custom_dyn_2');
    assert.equal(relay.builtin, false);
    assert.equal(relay.sub, '已启用 0 / 1 个模型', 'a partly enabled pool spells out both counts');
    assert.deepEqual(pane.addRows.value.map(row => row.id), ['deepseek', 'openrouter', 'siliconflow', 'bailian', 'zhipu'],
        'the add sheet offers every not-yet-added built-in');
    assert.equal(pane.addRows.value[0].sub, 'api.deepseek.com', 'each candidate shows its host');
    assert.equal(pane.addRows.value.some(row => row.id === 'sta1n'), false, 'an already added built-in is not offered again');
});

test('a row tap selects the provider and opens the drill-in view; the back layers peel one at a time', () => {
    const { pane, settings } = createHarness();
    const relay = pane.rows.value.find(row => row.id === 'custom_dyn_2');
    pane.onRowTap(relay);
    assert.equal(settings.apiProviderId, 'custom_dyn_2');
    assert.equal(pane.detail.value.id, 'custom_dyn_2');
    assert.equal(pane.overlayOpen(), true, 'on a phone the drill-in view is a back-key layer');
    pane.openAddModel();
    assert.equal(pane.sheet.value, 'addModel');
    pane.closeOverlay();
    assert.equal(pane.sheet.value, '', 'the first back closes the sheet only');
    assert.equal(pane.detailOpen.value, true);
    pane.closeOverlay();
    assert.equal(pane.detailOpen.value, false, 'the second back returns to the list');
    assert.equal(pane.overlayOpen(), false);
});

test('on a wide screen the detail is not a back-key layer', () => {
    const { pane } = createHarness({ wide: true });
    pane.onRowTap(pane.rows.value[0]);
    assert.equal(pane.detailOpen.value, true);
    assert.equal(pane.overlayOpen(), false, 'both columns are visible; back goes straight to the page');
});

test('adding a provider lands in its detail with the sheet closed', () => {
    const { pane, settings } = createHarness();
    pane.openAddProvider();
    const candidate = pane.addRows.value[0];
    pane.addBuiltin(candidate);
    assert.equal(pane.sheet.value, '');
    assert.equal(settings.apiProviderId, candidate.id);
    assert.ok(settings.addedApiProviders.includes(candidate.id));
    assert.equal(pane.detailOpen.value, true);
    assert.equal(pane.rows.value.filter(row => row.id === candidate.id).length, 1);
    assert.equal(pane.addRows.value.some(row => row.id === candidate.id), false, 'the sheet no longer offers it');
});

test('the add-model sheet refreshes the catalogue in the background and splits pooled from available rows', () => {
    const { pane, apiConfigState, calls } = createHarness();
    apiConfigState.providerModels.sta1n = [
        { id: 'sta1n-chat' }, { id: 'sta1n-new' }, { id: 'sta1n-new' }, { id: '' }
    ];
    pane.openAddModel();
    assert.deepEqual(calls, [{ id: 'sta1n', options: { isManual: false } }], 'opening fetches without a toast');
    assert.deepEqual(pane.pooledRows.value.map(row => row.id), ['sta1n-chat', 'sta1n-vision']);
    assert.deepEqual(pane.catalogRows.value.map(row => row.id), ['sta1n-new'], 'already pooled and duplicate ids are offered once or not at all');
    assert.equal(pane.catalogFetched.value, true);
    pane.addQuery.value = '看图';
    assert.deepEqual(pane.pooledRows.value.map(row => row.id), ['sta1n-vision'], 'the search matches aliases too');
    assert.deepEqual(pane.catalogRows.value, []);
    pane.addQuery.value = 'zzz';
    assert.equal(pane.addEmpty.value, true);
    // Toggling a catalogue row adds it; toggling a pooled row removes it.
    pane.addQuery.value = '';
    pane.toggleCatalog('sta1n-new');
    assert.equal(pane.pooledRows.value.some(row => row.id === 'sta1n-new'), true);
    pane.toggleCatalog('sta1n-vision');
    assert.equal(pane.pooledRows.value.some(row => row.id === 'sta1n-vision'), false);
});

test('a typed-in model name adds on submit and clears the box', () => {
    const { pane } = createHarness();
    pane.openAddModel();
    pane.manualDraft.value = '  manual-model ';
    pane.submitManual();
    assert.equal(pane.manualDraft.value, '');
    assert.equal(pane.pooledRows.value.some(row => row.id === 'manual-model'), true);
    pane.manualDraft.value = 'manual-model';
    pane.submitManual();
    assert.equal(pane.manualDraft.value, 'manual-model', 'a duplicate is refused and the draft stays');
});

test('the edit sheet edits alias and vision of one entry and can remove it', () => {
    const { pane, settings } = createHarness();
    settings.model = 'sta1n-chat';
    settings.chatProviderId = 'sta1n';
    pane.openEdit('sta1n-chat');
    assert.equal(pane.editingModel.value.uses[0], '对话中', 'the row names the services bound to it');
    pane.aliasDraft.value = '主力';
    pane.saveAlias();
    assert.equal(settings.modelPool.sta1n[0].alias, '主力');
    assert.equal(pane.sheet.value, '');
    pane.openEdit('sta1n-chat');
    pane.toggleEditingVision();
    assert.equal(settings.modelPool.sta1n[0].vision, true);
    pane.removeEditingModel();
    assert.deepEqual(settings.modelPool.sta1n.map(entry => entry.id), ['sta1n-vision']);
    assert.equal(settings.model, 'sta1n-vision', 'the chat model moves to the next enabled entry');
    assert.equal(pane.sheet.value, '');
});

test('the provider menu renames, and removal needs the armed second tap', () => {
    const { pane, settings, toasts } = createHarness();
    const relay = pane.rows.value.find(row => row.id === 'custom_dyn_2');
    pane.openMenu(relay, 5000, 5000);
    assert.equal(pane.menu.value.x < 5000, true, 'the menu is clamped into the viewport');
    assert.equal(pane.menu.value.flipX, true);
    assert.equal(pane.menu.value.wipes, true, 'the row has models, so the armed note applies');
    pane.menuRename();
    assert.equal(pane.sheet.value, 'rename');
    assert.equal(pane.renameDraft.value, '我的中转');
    pane.renameDraft.value = '备用中转';
    pane.saveRename();
    assert.equal(settings.customApiProviders[0].name, '备用中转');
    // Remove: first tap arms, second tap removes and returns to the list.
    pane.detailOpen.value = true;
    pane.openMenu(relay, 10, 10);
    pane.menuRemove();
    assert.equal(pane.menu.value.armed, true);
    assert.deepEqual(settings.customApiProviders.map(provider => provider.id), ['custom_dyn_2']);
    pane.menuRemove();
    assert.deepEqual(settings.customApiProviders, []);
    assert.equal(settings.apiProviderKeys.custom_dyn_2, undefined, 'the key goes with the provider');
    assert.equal(pane.detailOpen.value, false);
    assert.ok(toasts.some(toast => /已移除/.test(toast.message)));
});

test('service bindings open the pool picker with their own target', () => {
    const { pane, calls } = createHarness();
    pane.openBinding('visionModel');
    pane.openBinding('memoryClassicModel');
    assert.deepEqual(calls.map(call => call.target), ['visionModel', 'memoryClassicModel']);
});

test('page overlays: the newest open probe closes first and unregistered probes stop claiming', () => {
    resetPageOverlays();
    const order = [];
    const state = { a: true, b: false, c: true };
    const probe = key => [() => state[key], () => { state[key] = false; order.push(key); }];
    const unregisterA = registerPageOverlay(probe('a'));
    const unregisterB = registerPageOverlay(probe('b'));
    const unregisterC = registerPageOverlay(probe('c'));
    assert.equal(pageOverlayOpen(), true);
    assert.equal(closePageOverlay(), true);
    assert.deepEqual(order, ['c'], 'the newest open probe wins');
    assert.equal(closePageOverlay(), true);
    assert.deepEqual(order, ['c', 'a'], 'a closed probe does not answer twice');
    unregisterB();
    unregisterB();
    unregisterC();
    unregisterA();
    assert.equal(pageOverlayOpen(), false);
    assert.equal(closePageOverlay(), false, 'nothing left to close');
});
