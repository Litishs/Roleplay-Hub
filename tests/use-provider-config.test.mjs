// Behavior tests for useProviderConfig (arch slimming C5, step 1).
//
// The composable owns provider selection, the API key glue and the custom
// provider catalogue actions; the state lives in a REAL useApiConfig over a
// plain settings object. The startup sequence (normalizeApiProviderSettings()
// + the two key watchers) runs inside the factory, exactly as it did in
// app.mjs. Clipboard/native bridges are injected per test and restored in
// t.after. No real key value is used anywhere — only sk-test strings.
import assert from 'node:assert/strict';
import test from 'node:test';
import { nextTick } from 'vue';
import { reactive } from 'vue';
import { useProviderConfig } from '../src/composables/useProviderConfig.mjs';
import { useApiConfig } from '../src/composables/useApiConfig.mjs';

const DEEPSEEK_URL = 'https://api.deepseek.com/v1';
const STA1N_URL = 'https://cdn.sta1n.cn/v1';

/** Fresh fixture. applyTheme-like watchers from app.mjs are not part of this factory. */
function build({ settingsOverrides = {} } = {}) {
    // settings is reactive in the app (useSettingsState); the two key watchers
    // only fire against a reactive object, so the fixture must be one too.
    const settings = reactive({
        apiProviderId: 'deepseek',
        apiUrl: DEEPSEEK_URL,
        apiKey: '',
        apiProviderKeys: {},
        chatProviderId: '',
        model: '', visionModel: '', visionModelProvider: '',
        modelPool: {}, addedApiProviders: ['deepseek'],
        customApiProviders: [],
        customApiUrl: '',
        apiProviderNameOverrides: {},
        ...settingsOverrides
    });
    const apiConfigState = useApiConfig(settings);
    const memorySettings = reactive({ memoryProviderId: '', classicModel: '' });
    const toasts = [];
    const showToast = (message, type) => toasts.push({ message, type });
    const inputEl = { value: '', focus() { this.focusCalls = (this.focusCalls || 0) + 1; }, focusCalls: 0 };
    apiConfigState.apiKeyInput.value = inputEl;
    const api = useProviderConfig({
        settings,
        DEFAULT_API_PROVIDER_ID: 'sta1n',
        memorySystemState: { memorySettings },
        apiConfigState,
        showToast
    });
    return { api, settings, apiConfigState, memorySettings, toasts, inputEl };
}

// ---------------------------------------------------------------- syncApiKeyInput
test('syncApiKeyInput reads the real input event target and writes settings', () => {
    const t = build();
    try {
        t.settings.apiKey = 'sk-old';
        const input = { tagName: 'INPUT', value: 'sk-new  ' };
        const trimmed = t.api.syncApiKeyInput({ target: input });
        assert.equal(t.settings.apiKey, 'sk-new  ', 'the raw value lands in settings');
        assert.equal(trimmed, 'sk-new', 'the return value is trimmed');
        // Unchanged values do not write.
        const same = { tagName: 'INPUT', value: 'sk-new  ' };
        t.api.syncApiKeyInput({ target: same });
        assert.equal(t.settings.apiKey, 'sk-new  ');
        // No event object: the registered input element is the source.
        t.inputEl.value = 'sk-from-dom';
        assert.equal(t.api.syncApiKeyInput(), 'sk-from-dom');
        assert.equal(t.settings.apiKey, 'sk-from-dom');
    } finally { /* nothing global */ }
});

// ------------------------------------------------------- clipboard + paste
test('readClipboardText prefers the native plugin, then the web clipboard, then empty', async () => {
    const t = build();
    // window/navigator are getter-only globals in modern Node: swap them with
    // defineProperty and restore the original descriptor (or delete the key).
    const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
        setGlobal('window', { Capacitor: { Plugins: { NativeStorage: { clipboardRead: async () => ({ text: 'sk-native' }) } } } });
        assert.equal(await t.api.readClipboardText(), 'sk-native');
        setGlobal('window', {});
        setGlobal('navigator', { clipboard: { readText: async () => 'sk-web' } });
        assert.equal(await t.api.readClipboardText(), 'sk-web');
        setGlobal('window', {});
        setGlobal('navigator', {});
        assert.equal(await t.api.readClipboardText(), '');
    } finally {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window;
        if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator); else delete globalThis.navigator;
    }
});

test('pasteApiKeyFromClipboard writes the key, syncs the input DOM and toasts', async () => {
    const t = build();
    const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalWarn = console.warn;
    try {
        setGlobal('window', { Capacitor: { Plugins: { NativeStorage: { clipboardRead: async () => ({ text: '  sk-pasted ' }) } } } });
        await t.api.pasteApiKeyFromClipboard();
        await nextTick();
        assert.equal(t.settings.apiKey, 'sk-pasted');
        assert.equal(t.inputEl.value, 'sk-pasted', 'the input DOM is forced in sync');
        assert.ok(t.inputEl.focusCalls >= 1, 'the input is focused after the paste');
        assert.ok(t.toasts.some(x => x.message === '已粘贴 API Key' && x.type === 'success'));
        // An empty clipboard explains itself and changes nothing.
        t.toasts.length = 0;
        setGlobal('window', { Capacitor: { Plugins: { NativeStorage: { clipboardRead: async () => ({ text: '   ' }) } } } });
        await t.api.pasteApiKeyFromClipboard();
        assert.deepEqual(t.toasts, [{ message: '剪贴板中没有可粘贴的内容', type: 'info' }]);
        // A failed read is a warning, not a crash.
        setGlobal('window', { Capacitor: { Plugins: { NativeStorage: { clipboardRead: async () => { throw new Error('bridge down'); } } } } });
        console.warn = () => {};
        await t.api.pasteApiKeyFromClipboard();
        assert.ok(t.toasts.some(x => x.message === '剪贴板中没有可粘贴的内容'));
    } finally {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window;
        console.warn = originalWarn;
    }
});

// ----------------------------------------------------------------- the two watches
test('writing settings.apiKey lands in the selected provider slot (watch)', async () => {
    const t = build({ settingsOverrides: { apiKey: '' } });
    try {
        t.settings.apiKey = 'sk-watch';
        await nextTick();
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-watch');
    } finally { /* nothing */ }
});

test('writing settings.apiUrl lands on the selected custom entry (watch)', async () => {
    const t = build({ settingsOverrides: { apiProviderId: 'custom', customApiUrl: 'https://relay.example.com/v1' } });
    try {
        t.settings.apiUrl = 'https://relay.example.com/v2';
        await nextTick();
        assert.equal(t.settings.customApiUrl, 'https://relay.example.com/v2', 'the legacy custom slot follows');
    } finally { /* nothing */ }
});

// -------------------------------------------------- syncCurrentApiKeyToProvider
test('syncCurrentApiKeyToProvider writes the current key into the provider slot', () => {
    const t = build({ settingsOverrides: { apiKey: 'sk-live' } });
    try {
        t.api.syncCurrentApiKeyToProvider();
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-live');
        // A provider that no longer exists is never resurrected.
        t.settings.apiProviderId = 'ghost';
        delete t.settings.apiProviderKeys.ghost;
        t.api.syncCurrentApiKeyToProvider();
        assert.equal(t.settings.apiProviderKeys.ghost, undefined, 'dead providers get no slot');
    } finally { /* nothing */ }
});

// ------------------------------------------------- normalizeApiProviderSettings
test('normalizeApiProviderSettings fills slots, remembers custom URLs and cleans bindings', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'ghost',
            apiUrl: DEEPSEEK_URL,
            apiKey: 'sk-mirror',
            chatProviderId: 'nope'
        }
    });
    try {
        t.api.normalizeApiProviderSettings();
        for (const id of ['sta1n', 'deepseek', 'openrouter', 'siliconflow', 'bailian', 'zhipu', 'custom']) {
            assert.equal(typeof t.settings.apiProviderKeys[id], 'string', `slot filled for ${id}`);
        }
        assert.equal(t.settings.apiProviderId, 'deepseek', 'an unknown id falls back through the URL');
        assert.equal(t.settings.apiUrl, DEEPSEEK_URL);
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-mirror', 'the loose key is mirrored into the slot');
        assert.equal(t.settings.apiKey, 'sk-mirror');
        assert.equal(t.inputEl.value, 'sk-mirror', 'the input DOM follows');
        assert.equal(t.settings.chatProviderId, '', 'an invalid chat binding is cleared');
        assert.equal(t.api.selectedApiProviderId.value, 'deepseek');
    } finally { /* nothing */ }
});

test('normalizeApiProviderSettings migrates the legacy customApiUrl2 exactly once', () => {
    const t = build({ settingsOverrides: { customApiUrl2: 'https://legacy.example.com/v1 ' } });
    try {
        t.api.normalizeApiProviderSettings();
        assert.deepEqual(t.settings.customApiProviders, [{ id: 'custom2', name: '自定义2', apiUrl: 'https://legacy.example.com/v1' }]);
        assert.equal(t.settings.customApiUrl2, '', 'the legacy field is retired');
        t.api.normalizeApiProviderSettings();
        assert.equal(t.settings.customApiProviders.length, 1, 'the migration cannot replay');
        // The migration also initializes a non-array list before unshifting.
        t.settings.customApiProviders = undefined;
        t.settings.customApiUrl2 = 'https://legacy2/v1';
        t.api.normalizeApiProviderSettings();
        assert.deepEqual(t.settings.customApiProviders, [{ id: 'custom2', name: '自定义2', apiUrl: 'https://legacy2/v1' }]);
    } finally { /* nothing */ }
});

// --------------------------------------------------------- getProviderDisplayName
test('getProviderDisplayName resolves overrides, catalogue, dynamic and legacy names', () => {
    const t = build({
        settingsOverrides: {
            apiProviderNameOverrides: { deepseek: 'DS改名' },
            customApiProviders: [{ id: 'custom_dyn_5', name: '我的中转', apiUrl: '' }]
        }
    });
    try {
        assert.equal(t.api.getProviderDisplayName('deepseek'), 'DS改名');
        assert.equal(t.api.getProviderDisplayName('sta1n'), 'STA1N API');
        assert.equal(t.api.getProviderDisplayName('custom_dyn_5'), '我的中转');
        assert.equal(t.api.getProviderDisplayName('custom'), '自定义');
        assert.equal(t.api.getProviderDisplayName('custom2'), '自定义2', 'the legacy literal fallback stays');
        assert.equal(t.api.getProviderDisplayName('whoever'), 'whoever');
        assert.equal(t.api.getProviderDisplayName(''), '');
    } finally { /* nothing */ }
});

// ---------------------------------------------------- getChat/getMemoryProvider
test('getChatProvider falls back and resolves custom endpoints', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'deepseek',
            apiProviderKeys: { deepseek: 'sk-ds', custom_dyn_1: 'sk-cx' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: 'https://mine.example.com/v1' }]
        }
    });
    try {
        const fallback = t.api.getChatProvider();
        assert.deepEqual(fallback, { providerId: 'deepseek', apiUrl: DEEPSEEK_URL, apiKey: 'sk-ds', isFallback: true });
        t.settings.chatProviderId = 'custom_dyn_1';
        const custom = t.api.getChatProvider();
        assert.equal(custom.apiUrl, 'https://mine.example.com/v1', 'custom entries carry their own URL');
        assert.equal(custom.isFallback, false);
        // A dead binding falls back to the editing provider.
        t.settings.chatProviderId = 'ghost';
        const dead = t.api.getChatProvider();
        assert.equal(dead.providerId, 'deepseek');
        assert.equal(dead.isFallback, false, 'isFallback only means no binding was requested');
    } finally { /* nothing */ }
});

test('getMemoryProvider follows the memory binding, not the chat binding', () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { sta1n: 'sk-st' } }
    });
    try {
        t.memorySettings.memoryProviderId = 'sta1n';
        const bound = t.api.getMemoryProvider();
        assert.equal(bound.providerId, 'sta1n');
        assert.equal(bound.apiUrl, STA1N_URL);
        assert.equal(bound.apiKey, 'sk-st');
        t.memorySettings.memoryProviderId = '';
        const fallback = t.api.getMemoryProvider();
        assert.equal(fallback.providerId, 'deepseek', 'an empty memory binding follows the editing provider');
        assert.equal(fallback.isFallback, true);
    } finally { /* nothing */ }
});

test('describeProvider resolves a provider endpoint by id, or null for an unknown id', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'deepseek',
            apiProviderKeys: { deepseek: 'sk-ds', custom_dyn_1: 'sk-cx' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '中转', apiUrl: 'https://mine.example.com/v1' }]
        }
    });
    try {
        assert.deepEqual(t.api.describeProvider('deepseek'), { providerId: 'deepseek', apiUrl: DEEPSEEK_URL, apiKey: 'sk-ds' });
        assert.deepEqual(t.api.describeProvider('custom_dyn_1'), { providerId: 'custom_dyn_1', apiUrl: 'https://mine.example.com/v1', apiKey: 'sk-cx' },
            'custom entries carry their own URL');
        // The chat binding never leaks into it: this is a lookup by id only.
        t.settings.chatProviderId = 'custom_dyn_1';
        assert.equal(t.api.describeProvider('deepseek').apiUrl, DEEPSEEK_URL);
        // Unknown, blank and malformed ids resolve to nothing.
        assert.equal(t.api.describeProvider('ghost'), null);
        assert.equal(t.api.describeProvider(''), null);
        assert.equal(t.api.describeProvider(undefined), null);
        // A built-in without a key is still a provider, with an empty key.
        assert.equal(t.api.describeProvider('sta1n').apiKey, '');
    } finally { /* nothing */ }
});

// -------------------------------------------------------------------- endpoints
test('getVisionProvider follows the vision binding and falls back for legacy data', () => {
    const t = build({
        settingsOverrides: {
            chatProviderId: 'deepseek',
            visionModelProvider: 'openrouter',
            apiProviderKeys: { openrouter: 'sk-or' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: 'https://mine/v1' }]
        }
    });
    try {
        assert.deepEqual({ ...t.api.getVisionProvider() }, { providerId: 'openrouter', apiUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or', isFallback: false });
        assert.equal(t.api.getVisionApiEndpoint('chat/completions'), 'https://openrouter.ai/api/v1/chat/completions');
        t.settings.visionModelProvider = 'custom_dyn_1';
        assert.equal(t.api.getVisionApiEndpoint('chat/completions'), 'https://mine/v1/chat/completions', 'a custom vision provider reads its own URL');
        // Legacy data (no provider) and a dead binding both ride the chat provider.
        t.settings.visionModelProvider = '';
        assert.equal(t.api.getVisionProvider().providerId, 'deepseek');
        assert.equal(t.api.getVisionProvider().isFallback, true);
        t.settings.visionModelProvider = 'ghost';
        assert.equal(t.api.getVisionProvider().providerId, 'deepseek');
    } finally { /* nothing */ }
});

test('the endpoint builders keep an existing version segment and add /v1 otherwise', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'custom',
            customApiUrl: 'https://relay.example.com'
        }
    });
    try {
        t.settings.chatProviderId = 'custom';
        assert.equal(t.api.getChatProviderEndpoint('chat/completions'), 'https://relay.example.com/v1/chat/completions',
            'a bare host gains /v1');
        t.settings.customApiUrl = 'https://api.deepseek.com/v1';
        assert.equal(t.api.getChatProviderEndpoint('/models'), 'https://api.deepseek.com/v1/models',
            'an existing /vN segment is kept and a leading slash is dropped');
        t.memorySettings.memoryProviderId = 'sta1n';
        assert.equal(t.api.getMemoryApiEndpoint('chat/completions'), `${STA1N_URL}/chat/completions`);
    } finally { /* nothing */ }
});

// -------------------------------------------- memory label + select options
test('memoryProviderLabel explains the fallback and honours overrides', () => {
    const t = build({ settingsOverrides: { apiProviderNameOverrides: { deepseek: 'DS改名' } } });
    try {
        assert.equal(t.api.memoryProviderLabel.value, '聊天供应商（DeepSeek）', 'the fallback names the chat provider (raw catalogue name, no override)');
        t.memorySettings.memoryProviderId = 'sta1n';
        assert.equal(t.api.memoryProviderLabel.value, 'STA1N API');
        t.memorySettings.memoryProviderId = 'custom';
        assert.equal(t.api.memoryProviderLabel.value, '自定义');
        t.memorySettings.memoryProviderId = '';
    } finally { /* nothing */ }
});

test('memoryProviderSelectOptions lists the default, the built-ins and the custom entries', () => {
    const t = build({
        settingsOverrides: {
            apiProviderNameOverrides: { openrouter: 'OR改名' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: '' }]
        }
    });
    try {
        const options = t.api.memoryProviderSelectOptions.value;
        assert.deepEqual(options[0], { id: '', name: '聊天供应商（默认）' });
        const or = options.find(o => o.id === 'openrouter');
        assert.equal(or.name, 'OR改名');
        assert.ok(options.some(o => o.id === 'custom_dyn_1' && o.name === '自定义2'));
    } finally { /* nothing */ }
});

// ------------------------------------------------- selectedApiProvider computed
test('selectedApiProvider prefers custom, then the catalogue, then the URL lookup', () => {
    const t = build({ settingsOverrides: { apiProviderNameOverrides: { sta1n: 'STA改名' } } });
    try {
        assert.equal(t.api.selectedApiProvider.value.id, 'deepseek');
        assert.equal(t.api.isCustomApiProvider.value, false);
        t.settings.apiProviderId = 'sta1n';
        t.api.selectedApiProviderId.value = 'sta1n';
        assert.equal(t.api.selectedApiProvider.value.name, 'STA改名', 'built-in overrides apply');
        t.settings.apiProviderId = 'custom';
        t.api.selectedApiProviderId.value = 'custom';
        assert.equal(t.api.selectedApiProvider.value.id, 'custom');
        assert.equal(t.api.isCustomApiProvider.value, true);
    } finally { /* nothing */ }
});

// ------------------------------------------------------------- selectApiProvider
test('selectApiProvider syncs the outgoing key and resets the status only on change', () => {
    const t = build({
        settingsOverrides: { apiKey: 'sk-out', apiProviderKeys: { sta1n: 'sk-in' } }
    });
    try {
        t.apiConfigState.apiStatus.value = 'connected';
        t.apiConfigState.apiLatency.value = 120;
        t.inputEl.value = 'sk-out';
        const sta1n = t.apiConfigState.apiProviderOptions.find(p => p.id === 'sta1n');
        t.api.selectApiProvider(sta1n);
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-out', 'the outgoing key is written to its slot');
        assert.equal(t.settings.apiProviderId, 'sta1n');
        assert.equal(t.settings.apiUrl, STA1N_URL);
        assert.equal(t.settings.apiKey, 'sk-in', 'the incoming key comes from the slot');
        assert.equal(t.inputEl.value, 'sk-in', 'the input DOM is forced in sync (no cross-provider key leak)');
        assert.equal(t.apiConfigState.apiStatus.value, 'unknown', 'the stale probe result is dropped');
        assert.equal(t.apiConfigState.apiLatency.value, 0);
        assert.equal(t.apiConfigState.showApiProviderSelector.value, false);
        // Selecting the SAME provider again must not reset the status.
        t.apiConfigState.apiStatus.value = 'connected';
        t.api.selectApiProvider(sta1n);
        assert.equal(t.apiConfigState.apiStatus.value, 'connected', 'no reset for the same id');
    } finally { /* nothing */ }
});

// ------------------------------------------------------------- addCustomProvider
test('addCustomProvider appends the next dynamic entry and selects it', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_2', name: '自定义2', apiUrl: '' }] } });
    try {
        t.api.addCustomProvider();
        assert.equal(t.settings.customApiProviders.length, 2);
        const entry = t.settings.customApiProviders[1];
        assert.equal(entry.id, 'custom_dyn_3', 'the id sequence skips used ids');
        assert.equal(entry.name, '自定义3');
        assert.equal(t.settings.apiProviderId, 'custom_dyn_3', 'the new entry is selected');
        assert.equal(t.settings.apiUrl, '', 'its URL starts empty');
        assert.ok(t.toasts.some(x => x.message === '已新建「自定义3」，填入 API 地址即可使用'));
    } finally { /* nothing */ }
});

// -------------------------------------------------------------- renameProvider
test('renameProvider renames custom entries and overrides built-ins', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: '' }] } });
    try {
        assert.equal(t.api.renameProvider('custom_dyn_1', '  我的中转  '), true);
        assert.equal(t.settings.customApiProviders[0].name, '我的中转');
        assert.ok(t.toasts.some(x => x.message === '已重命名为「我的中转」'));
        assert.equal(t.api.renameProvider('deepseek', 'DS改名'), true);
        assert.equal(t.settings.apiProviderNameOverrides.deepseek, 'DS改名', 'built-ins get a display override');
        assert.equal(t.api.renameProvider('custom_dyn_1', '   '), false, 'an empty name is rejected');
        assert.equal(t.api.renameProvider('ghost', 'x'), false, 'an unknown id is rejected');
    } finally { /* nothing */ }
});

// -------------------------------------------------------------- removeProvider
test('removeProvider deletes a custom entry, its pool and its bindings, then sweeps', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'custom_dyn_1',
            chatProviderId: 'custom_dyn_1',
            model: 'm-a',
            visionModel: 'm-v', visionModelProvider: 'custom_dyn_1',
            apiProviderKeys: { custom_dyn_1: 'sk-x' },
            modelPool: { custom_dyn_1: [{ id: 'm-a', on: true, alias: '', vision: false }] },
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: 'https://mine/v1' }]
        }
    });
    try {
        t.memorySettings.memoryProviderId = 'custom_dyn_1';
        t.memorySettings.classicModel = 'm-mem';
        assert.equal(t.api.removeProvider('custom_dyn_1'), true);
        assert.equal(t.settings.customApiProviders.length, 0);
        assert.equal(t.settings.apiProviderKeys.custom_dyn_1, undefined, 'the key slot is gone');
        assert.equal(t.settings.chatProviderId, '');
        assert.equal(t.settings.model, '', 'the chat model does not outlive its provider');
        assert.equal(t.settings.visionModel, '');
        assert.equal(t.settings.visionModelProvider, '');
        assert.equal(t.memorySettings.memoryProviderId, '');
        assert.equal(t.memorySettings.classicModel, '');
        assert.deepEqual(t.settings.modelPool, {});
        assert.equal(t.settings.apiProviderId, 'deepseek', 'the next provider on the list opens');
        assert.equal(t.settings.apiProviderKeys.custom_dyn_1, undefined, 'the re-selection sweep cannot resurrect the slot');
        assert.deepEqual(t.toasts[0], { message: '已移除「我的中转」，其 Key 与模型已一并删除', type: 'success' });
    } finally { /* nothing */ }
});

test('removeProvider takes a built-in off the added list; addProvider puts it back and selects it', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'deepseek',
            addedApiProviders: ['deepseek', 'openrouter'],
            apiProviderKeys: { deepseek: 'sk-d', openrouter: '' }
        }
    });
    try {
        // Removing another built-in leaves the selection alone.
        assert.equal(t.api.removeProvider('openrouter'), true);
        assert.deepEqual(t.settings.addedApiProviders, ['deepseek']);
        assert.equal(t.settings.apiProviderId, 'deepseek');
        assert.deepEqual(t.toasts[0], { message: '已移除「OpenRouter」', type: 'success' });
        // Removing the browsed one moves the selection on and spells out the key loss.
        assert.equal(t.api.removeProvider('deepseek'), true);
        assert.equal(t.settings.apiProviderKeys.deepseek, undefined, 'the key goes with it');
        assert.equal(t.settings.apiProviderId, 'custom', 'no built-in left: the fixed 自定义 slot is next');
        assert.deepEqual(t.settings.addedApiProviders, []);
        assert.ok(t.toasts[1].message.startsWith('已移除「DeepSeek」，其 Key 与模型已一并删除'));
        assert.equal(t.toasts[1].type, 'success');
        // addProvider brings a built-in back and opens it.
        assert.equal(t.api.addProvider('openrouter'), true);
        assert.deepEqual(t.settings.addedApiProviders, ['openrouter']);
        assert.equal(t.settings.apiProviderId, 'openrouter');
        assert.deepEqual(t.toasts[2], { message: '已添加「OpenRouter」，填入 Key 即可使用', type: 'success' });
        assert.equal(t.api.addProvider('ghost'), false);
        // The fixed 自定义 slot is part of the manual-URL flow and cannot be removed.
        assert.equal(t.api.removeProvider('custom'), false);
        assert.equal(t.api.removeProvider('ghost'), false);
    } finally { /* nothing */ }
});

// ----------------------------------------------------- applyProviderNameOverride
test('applyProviderNameOverride copies with the override and passes null through', () => {
    const t = build({ settingsOverrides: { apiProviderNameOverrides: { deepseek: 'DS改名' } } });
    try {
        const provider = { id: 'deepseek', name: 'DeepSeek' };
        const renamed = t.api.applyProviderNameOverride(provider);
        assert.deepEqual(renamed, { id: 'deepseek', name: 'DS改名' });
        assert.deepEqual(t.api.applyProviderNameOverride(provider), { id: 'deepseek', name: 'DS改名' });
        assert.equal(t.api.applyProviderNameOverride(null), null);
        const other = { id: 'sta1n', name: 'STA1N API' };
        assert.equal(t.api.applyProviderNameOverride(other), other, 'no override returns the same object');
    } finally { /* nothing */ }
});


// ------------------------------------------------- mutation-gap closures (C5 step 1)

test('syncApiKeyInput with no event and no element returns the trimmed key without writing', () => {
    const t = build();
    try {
        t.apiConfigState.apiKeyInput.value = null;
        t.settings.apiKey = '  sk-idle  ';
        const trimmed = t.api.syncApiKeyInput();
        assert.equal(trimmed, 'sk-idle');
        assert.equal(t.settings.apiKey, '  sk-idle  ', 'no element means no write-back');
    } finally { /* nothing */ }
});

test('a failed clipboard read warns with its cause', async () => {
    const t = build();
    const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalWarn = console.warn;
    const warns = [];
    try {
        console.warn = (...args) => warns.push(args.map(a => String(a?.message || a)).join(' '));
        setGlobal('window', { Capacitor: { Plugins: { NativeStorage: { clipboardRead: async () => { throw new Error('bridge down'); } } } } });
        await t.api.pasteApiKeyFromClipboard();
        assert.deepEqual(warns, ['Clipboard read failed: bridge down']);
    } finally {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window;
        console.warn = originalWarn;
    }
});

test('syncCurrentApiKeyToProvider writes custom slots through the fallback chain and keeps the entry URL', () => {
    const t = build({
        settingsOverrides: {
            apiProviderId: 'custom_dyn_1',
            apiKey: 'sk-cx',
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: 'https://mine/v1' }]
        }
    });
    try {
        const entry = t.settings.customApiProviders[0];
        assert.equal(entry.apiUrl, 'https://mine/v1', 'normalize remembered the URL');
        t.api.syncCurrentApiKeyToProvider();
        assert.equal(t.settings.apiProviderKeys.custom_dyn_1, 'sk-cx', 'a custom provider gets its own slot');
        assert.equal(entry.apiUrl, 'https://mine/v1', 'the entry URL survives the sync');
        // An empty settings.apiProviderId falls back through selectedApiProvider.
        t.settings.apiProviderId = '';
        t.settings.apiKey = 'sk-via-fallback';
        t.api.syncCurrentApiKeyToProvider();
        assert.equal(t.settings.apiProviderKeys.custom_dyn_1, 'sk-via-fallback',
            'the fallback chain resolves through selectedApiProvider (custom_dyn_1)');
    } finally { /* nothing */ }
});

test('garbage apiProviderKeys is re-initialized on every write path', async () => {
    const t = build({ settingsOverrides: { apiProviderKeys: 'garbage' } });
    try {
        assert.equal(typeof t.settings.apiProviderKeys, 'object', 'normalize re-initialized at creation');
        t.settings.apiProviderKeys = 'garbage';
        t.settings.apiKey = 'sk-sync';
        t.api.syncCurrentApiKeyToProvider();
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-sync');
        t.settings.apiProviderKeys = 'garbage';
        t.settings.apiKey = 'sk-watch';
        await nextTick();
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-watch', 'the watch re-initializes too');
        // removeProvider on a custom entry must not choke on a garbage map.
        t.settings.apiProviderKeys = 'garbage';
        t.settings.customApiProviders = [{ id: 'custom_dyn_9', name: '自定义9', apiUrl: '' }];
        t.api.removeProvider('custom_dyn_9');
        assert.equal(t.settings.customApiProviders.length, 0);
    } finally { /* nothing */ }
});

test('garbage apiProviderNameOverrides is re-initialized by the rename path', () => {
    const t = build({ settingsOverrides: { apiProviderNameOverrides: 42 } });
    try {
        assert.equal(t.api.renameProvider('deepseek', 'DS改名'), true);
        assert.equal(t.settings.apiProviderNameOverrides.deepseek, 'DS改名');
    } finally { /* nothing */ }
});

test('normalize keeps a valid chatProviderId (trimmed) and mirrors the slot key over the loose key', () => {
    const t = build({
        settingsOverrides: { chatProviderId: ' deepseek ', apiKey: 'sk-loose', apiProviderKeys: { deepseek: 'sk-slot' } }
    });
    try {
        assert.equal(t.settings.chatProviderId, 'deepseek');
        assert.equal(t.settings.apiKey, 'sk-slot', 'a filled slot wins over the loose key');
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-slot');
    } finally { /* nothing */ }
});

test('normalize remembers an empty custom URL from settings.apiUrl', () => {
    const t = build({ settingsOverrides: { apiProviderId: 'custom', customApiUrl: '', apiUrl: 'https://loose.example.com/v1' } });
    try {
        assert.equal(t.settings.customApiUrl, 'https://loose.example.com/v1', 'the loose URL is remembered onto the slot');
        assert.equal(t.settings.apiUrl, 'https://loose.example.com/v1');
    } finally { /* nothing */ }
});

test('the custom2 migration replays safely even when the legacy field is refilled', () => {
    const t = build({ settingsOverrides: { customApiUrl2: 'https://legacy/v1' } });
    try {
        t.api.normalizeApiProviderSettings();
        assert.equal(t.settings.customApiProviders.length, 1);
        t.settings.customApiUrl2 = 'https://legacy2/v1';
        t.api.normalizeApiProviderSettings();
        assert.equal(t.settings.customApiProviders.length, 1, 'an existing custom2 entry is never duplicated');
    } finally { /* nothing */ }
});

test('getMemoryProvider falls back for a dead binding and the label knows 自定义2', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom2', name: '自定义2', apiUrl: '' }] } });
    try {
        t.memorySettings.memoryProviderId = 'ghost';
        const dead = t.api.getMemoryProvider();
        assert.equal(dead.providerId, 'deepseek', 'a dead memory binding falls back to the editing provider');
        t.memorySettings.memoryProviderId = 'custom2';
        assert.equal(t.api.memoryProviderLabel.value, '自定义2');
    } finally { /* nothing */ }
});

test('selectedApiProvider resolves through every fallback rung', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: '' }] } });
    try {
        t.settings.apiProviderId = 'custom_dyn_1';
        t.api.selectedApiProviderId.value = 'custom';
        t.settings.apiUrl = DEEPSEEK_URL;
        assert.equal(t.api.selectedApiProvider.value.id, 'custom',
            'the fixed custom entry matches the selected ref first (find order)');
        t.settings.apiProviderId = 'ghost';
        t.api.selectedApiProviderId.value = 'deepseek';
        assert.equal(t.api.selectedApiProvider.value.id, 'deepseek', 'the selected ref fills a dead editing id');
        t.api.selectedApiProviderId.value = 'ghost2';
        t.settings.apiUrl = 'https://nowhere.example.com/v1';
        assert.equal(t.api.selectedApiProvider.value.id, 'custom', 'an unknown URL ends at the fixed custom option');
    } finally { /* nothing */ }
});

test('addCustomProvider starts the sequence at 自定义2 and skips used ids', () => {
    const t = build();
    try {
        t.api.addCustomProvider();
        assert.equal(t.settings.customApiProviders[0].id, 'custom_dyn_2');
        assert.deepEqual(t.toasts[0], { message: '已新建「自定义2」，填入 API 地址即可使用', type: 'success' });
    } finally { /* nothing */ }

    const t2 = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_3', name: '自定义2', apiUrl: '' }] } });
    try {
        t2.api.addCustomProvider();
        assert.equal(t2.settings.customApiProviders[1].id, 'custom_dyn_4', 'the id skips a used candidate');
    } finally { /* nothing */ }
});

test('rename / remove / add toasts carry the success type', () => {
    const t = build();
    try {
        t.api.renameProvider('deepseek', 'DS改名');
        t.api.renameProvider('deepseek', 'DS改名2');
        const renames = t.toasts.filter(x => String(x.message).startsWith('已重命名为'));
        assert.deepEqual(renames, [
            { message: '已重命名为「DS改名」', type: 'success' },
            { message: '已重命名为「DS改名2」', type: 'success' }
        ]);
        t.api.removeProvider('openrouter');
        assert.deepEqual(t.toasts[2], { message: '已移除「OpenRouter」', type: 'success' });
        t.api.addProvider('openrouter');
        assert.deepEqual(t.toasts[3], { message: '已添加「OpenRouter」，填入 Key 即可使用', type: 'success' });
    } finally { /* nothing */ }
});

test('removing the browsed built-in opens the next one on the list; removing another does not', () => {
    const t = build({ settingsOverrides: { apiProviderId: 'deepseek', addedApiProviders: ['deepseek', 'zhipu'] } });
    try {
        t.api.removeProvider('deepseek');
        assert.equal(t.settings.apiProviderId, 'zhipu', 'the next provider on the list opens');
        assert.deepEqual(t.settings.addedApiProviders, ['zhipu']);
        t.settings.apiProviderId = 'deepseek';
        t.settings.apiUrl = DEEPSEEK_URL;
        t.api.removeProvider('openrouter');
        assert.equal(t.settings.apiProviderId, 'deepseek', 'removing another built-in leaves the selection alone');
    } finally { /* nothing */ }
});

test('removeProvider releases the pool entries of the provider and moves the chat model on', () => {
    const t = build({
        settingsOverrides: {
            chatProviderId: 'custom_dyn_1', model: 'm-a',
            modelPool: {
                custom_dyn_1: [{ id: 'm-a', on: true, alias: '', vision: false }],
                deepseek: [{ id: 'deepseek-chat', on: true, alias: '', vision: false }]
            },
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: '' }]
        }
    });
    try {
        t.api.removeProvider('custom_dyn_1');
        assert.equal(t.settings.model, 'deepseek-chat', 'the chat model moves to the next enabled entry');
        assert.equal(t.settings.chatProviderId, 'deepseek');
        assert.deepEqual(Object.keys(t.settings.modelPool), ['deepseek'], "the other providers' pools stay");
    } finally { /* nothing */ }
});

test('addProvider initializes a non-array added list', () => {
    const t = build({ settingsOverrides: { addedApiProviders: 42 } });
    try {
        t.api.addProvider('zhipu');
        assert.deepEqual(t.settings.addedApiProviders, ['deepseek', 'zhipu'], 'the browsed provider stays first');
    } finally { /* nothing */ }
});


test('addCustomProvider initializes a non-array customApiProviders list', () => {
    const t = build();
    try {
        t.settings.customApiProviders = undefined;
        t.api.addCustomProvider();
        assert.deepEqual(t.settings.customApiProviders, [{ id: 'custom_dyn_2', name: '自定义2', apiUrl: '' }]);
    } finally { /* nothing */ }

    const t3 = build();
    try {
        t3.settings.customApiProviders = undefined;
        t3.api.normalizeApiProviderSettings();
        assert.ok(Array.isArray(t3.settings.customApiProviders), 'normalize leaves an array behind');
    } finally { /* nothing */ }
});

test('selectedApiProvider does not let a URL hit rescue a dead double fallback', () => {
    const t = build();
    try {
        t.settings.apiProviderId = 'ghost';
        t.api.selectedApiProviderId.value = 'deepseek';
        t.settings.apiUrl = 'https://nowhere.example.com/v1';
        assert.equal(t.api.selectedApiProvider.value.id, 'deepseek',
            'the selected ref fills the dead editing id (before the URL rung)');
    } finally { /* nothing */ }
});

test('renaming a custom entry toasts success too', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_1', name: '自定义2', apiUrl: '' }] } });
    try {
        t.api.renameProvider('custom_dyn_1', '我的中转');
        assert.deepEqual(t.toasts[0], { message: '已重命名为「我的中转」', type: 'success' });
    } finally { /* nothing */ }
});

test('renaming a built-in adds to an existing override table (objects are kept)', () => {
    const t = build({ settingsOverrides: { apiProviderNameOverrides: { sta1n: '旧名' } } });
    try {
        t.api.renameProvider('deepseek', 'DS改名');
        assert.equal(t.settings.apiProviderNameOverrides.sta1n, '旧名',
            'an object table is kept as-is: only missing/garbage maps are re-initialized');
        assert.equal(t.settings.apiProviderNameOverrides.deepseek, 'DS改名');
    } finally { /* nothing */ }
});

test('removeProvider deletes the key from an object slot map and tolerates undefined', () => {
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { custom_dyn_9: 'sk-x' },
            customApiProviders: [{ id: 'custom_dyn_9', name: '自定义9', apiUrl: '' }]
        }
    });
    try {
        t.api.removeProvider('custom_dyn_9');
        assert.equal(t.settings.apiProviderKeys.custom_dyn_9, undefined, 'both sweeps delete the entry');
    } finally { /* nothing */ }

    const t2 = build({
        settingsOverrides: {
            apiProviderKeys: undefined,
            customApiProviders: [{ id: 'custom_dyn_9', name: '自定义9', apiUrl: '' }]
        }
    });
    try {
        t2.api.removeProvider('custom_dyn_9');
        assert.equal(t2.settings.customApiProviders.length, 0, 'no throw on a missing key map');
    } finally { /* nothing */ }
});

test('removing a custom entry toasts success', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_9', name: '自定义9', apiUrl: '' }] } });
    try {
        t.api.removeProvider('custom_dyn_9');
        assert.deepEqual(t.toasts[0], { message: '已移除「自定义9」', type: 'success' });
    } finally { /* nothing */ }
});

test('the apiKey watch keeps an object key map and uses the fallback chain', async () => {
    const t = build({ settingsOverrides: { apiProviderKeys: { sta1n: 'sk-keep' } } });
    try {
        t.settings.apiProviderId = '';
        t.settings.apiUrl = DEEPSEEK_URL;
        t.settings.apiKey = 'sk-w2';
        await nextTick();
        assert.equal(t.settings.apiProviderKeys.sta1n, 'sk-keep',
            'an object key map is kept as-is (only missing/garbage maps re-initialize)');
        assert.equal(t.settings.apiProviderKeys.deepseek, 'sk-w2',
            'the slot resolves through selectedApiProvider when apiProviderId is empty');
    } finally { /* nothing */ }
});

// ------------------------------------------------- step 2 (C5): the three strays

test('isValidChatProviderId accepts built-ins, custom entries and nothing else', () => {
    const t = build({ settingsOverrides: { customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: '' }] } });
    try {
        assert.equal(t.api.isValidChatProviderId('deepseek'), true);
        assert.equal(t.api.isValidChatProviderId('custom_dyn_1'), true);
        assert.equal(t.api.isValidChatProviderId(''), false);
        assert.equal(t.api.isValidChatProviderId('   '), false);
        assert.equal(t.api.isValidChatProviderId('ghost'), false);
    } finally { /* nothing */ }
});

test('getApiEndpoint follows the editing provider URL with the /v1 rule', () => {
    const t = build();
    try {
        t.settings.apiUrl = 'https://api.deepseek.com/v1';
        assert.equal(t.api.getApiEndpoint('chat/completions'), 'https://api.deepseek.com/v1/chat/completions');
        t.settings.apiUrl = 'https://relay.example.com';
        assert.equal(t.api.getApiEndpoint('/models'), 'https://relay.example.com/v1/models');
    } finally { /* nothing */ }
});

test('checkApiStatus fails fast without URL or key and probes /models otherwise', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    const originalWarn = console.warn;
    try {
        const t = build();
        // The recorder is installed before the first probe so the fast-fail
        // branch cannot be masked by a real network call.
        globalThis.fetch = async (url, init) => {
            calls.push({ url: String(url), auth: init?.headers?.Authorization });
            return { ok: true, json: async () => ({ data: [] }) };
        };
        console.warn = () => {};
        // No key: immediate error, no request.
        t.apiConfigState.apiStatus.value = 'connected';
        await t.api.checkApiStatus();
        assert.equal(t.apiConfigState.apiStatus.value, 'error');
        assert.equal(calls.length, 0);
        // With key and URL: probes getApiEndpoint('models') with the key header.
        t.settings.apiKey = 'sk-probe';
        t.inputEl.value = 'sk-probe';
        await t.api.checkApiStatus();
        assert.equal(t.apiConfigState.apiStatus.value, 'connected');
        assert.deepEqual(calls, [{ url: 'https://api.deepseek.com/v1/models', auth: 'Bearer sk-probe' }]);
        // A failed probe flips to error.
        const warns = [];
        console.warn = (...args) => warns.push(args.map(a => String(a?.message || a)).join(' '));
        globalThis.fetch = async () => { throw new Error('down'); };
        await t.api.checkApiStatus();
        assert.equal(t.apiConfigState.apiStatus.value, 'error');
        assert.deepEqual(warns, ['API Status Check Failed: down']);
    } finally {
        globalThis.fetch = originalFetch;
        console.warn = originalWarn;
    }
});

