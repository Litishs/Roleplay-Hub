// Behavior tests for useModelSelection (arch slimming C6, step 1: the fetch
// half). The model browser state comes from a REAL useApiConfig; providerConfig
// is faked with the five C5 members the fetch functions need. fetch is
// replaced per test and restored in t.after.
import assert from 'node:assert/strict';
import test from 'node:test';
import { useModelSelection } from '../src/composables/useModelSelection.mjs';
import { useApiConfig } from '../src/composables/useApiConfig.mjs';

const DEEPSEEK_URL = 'https://api.deepseek.com/v1';

/** Fresh fixture with a recording fetch. */
function build({ settingsOverrides = {}, fetchImpl = null } = {}) {
    const settings = {
        apiProviderId: 'deepseek',
        apiUrl: DEEPSEEK_URL,
        apiKey: '',
        apiProviderKeys: {},
        model: '', qualityModel: '', balancedModel: '', fastModel: '',
        modelContextWindows: {},
        autoFetchModels: true,
        customApiProviders: [],
        customApiUrl: '',
        ...settingsOverrides
    };
    const apiConfigState = useApiConfig(settings);
    const toasts = [];
    const showToast = (message, type) => toasts.push({ message, type });
    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        fetchCalls.push({ url: String(url), auth: init?.headers?.Authorization });
        if (!fetchImpl) throw new Error('no fetch fixture for this test');
        return fetchImpl(url, init);
    };
    const originalConsoleError = console.error;
    const consoleErrors = [];
    console.error = (...args) => consoleErrors.push(args.map(a => String(a?.message || a)).join(' '));
    const providerConfig = {
        syncApiKeyInput: () => String(settings.apiKey || '').trim(),
        getApiEndpoint: (path) => {
            const baseUrl = (settings.apiUrl || '').replace(/\/+$/, '');
            const apiUrl = /\/v\d+$/i.test(baseUrl) ? baseUrl : baseUrl + '/v1';
            return apiUrl + '/' + String(path || '').replace(/^\/+/, '');
        },
        getProviderDisplayName: (id) => ({ deepseek: 'DeepSeek', sta1n: 'STA1N API' }[id] || String(id)),
        isValidChatProviderId: (id) => ['deepseek', 'sta1n'].includes(String(id).trim()),
        getChatProvider: () => ({ providerId: 'deepseek', apiUrl: DEEPSEEK_URL, apiKey: '', isFallback: true })
    };
    const api = useModelSelection({
        settings, DEFAULT_API_PROVIDER_ID: 'sta1n', memorySettings: {}, apiConfigState,
        uiState: {}, showToast, providerConfig
    });
    return { api, settings, apiConfigState, toasts, fetchCalls, consoleErrors, restore() { globalThis.fetch = originalFetch; console.error = originalConsoleError; } };
}

const okModels = async () => ({
    ok: true, status: 200, json: async () => ({ data: [{ id: 'fake-a' }, { id: 'fake-b' }] })
});

test('fetchModelsForProvider: no key refuses politely, only manual toasts', async () => {
    const t = build();
    try {
        await t.api.fetchModelsForProvider('deepseek');
        assert.equal(t.toasts.length, 0, 'an automatic fetch stays silent');
        await t.api.fetchModelsForProvider('deepseek', { isManual: true });
        assert.deepEqual(t.toasts, [{ message: '请先填写该供应商的 Key', type: 'info' }]);
        assert.equal(t.fetchCalls.length, 0);
    } finally { t.restore(); }
});

test('fetchModelsForProvider resolves custom and built-in endpoints with the key header', async () => {
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { custom_dyn_1: 'sk-cx', deepseek: 'sk-ds' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: 'https://mine.example.com/v1' }]
        },
        fetchImpl: okModels
    });
    try {
        await t.api.fetchModelsForProvider('custom_dyn_1');
        assert.deepEqual(t.fetchCalls[0], { url: 'https://mine.example.com/v1/models', auth: 'Bearer sk-cx' });
        await t.api.fetchModelsForProvider('deepseek');
        assert.deepEqual(t.fetchCalls[1], { url: 'https://api.deepseek.com/v1/models', auth: 'Bearer sk-ds' });
        assert.equal(t.apiConfigState.availableModels.value.length, 2, 'the last fetch wins the shared list');
        assert.deepEqual(t.apiConfigState.providerModels.custom_dyn_1.map(m => m.id), ['fake-a', 'fake-b']);
        assert.ok(t.settings.modelContextWindows && typeof t.settings.modelContextWindows === 'object',
            'the window cache object exists after the sweep');
    } finally { t.restore(); }
});

test('fetchModelsForProvider: manual success toasts the count, failures stay silent unless manual', async () => {
    let currentImpl = okModels;
    const t = build({ settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' } }, fetchImpl: (...args) => currentImpl(...args) });
    try {
        await t.api.fetchModelsForProvider('deepseek', { isManual: true });
        assert.deepEqual(t.toasts, [{ message: '成功获取 2 个模型', type: 'success' }]);
        t.toasts.length = 0;
        currentImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
        await t.api.fetchModelsForProvider('deepseek');
        assert.equal(t.toasts.length, 0, 'an automatic failure stays silent');
        assert.equal(t.consoleErrors.length, 1, 'it is logged');
        currentImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
        await t.api.fetchModelsForProvider('deepseek', { isManual: true });
        assert.ok(t.toasts[0].message.startsWith('获取模型失败: '), 'a manual failure explains itself');
        assert.equal(t.apiConfigState.modelsLoading.value, false, 'reset in finally');
    } finally { t.restore(); }
});

test('fetchAllConfiguredProviderModels sweeps the keyed providers', async () => {
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { deepseek: 'sk-1', custom_dyn_1: 'sk-2' },
            customApiProviders: [{ id: 'custom_dyn_1', name: '我的中转', apiUrl: DEEPSEEK_URL }]
        },
        fetchImpl: okModels
    });
    try {
        await t.api.fetchAllConfiguredProviderModels();
        assert.equal(t.fetchCalls.length, 2, 'one request per keyed provider');
        assert.ok(t.fetchCalls.every(c => c.auth === 'Bearer sk-1' || c.auth === 'Bearer sk-2'));
        // fetchAll is fire-and-forget in the app too (forEach, no await):
        // give the in-flight sweeps a beat before judging their toasts.
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(t.toasts.length, 0, 'the sweep is silent: manual successes never toast');
    } finally { t.restore(); }
});

test('fetchModels probes the editing provider and toasts both phases', async () => {
    const t = build({ settingsOverrides: { apiKey: 'sk-live' }, fetchImpl: okModels });
    try {
        await t.api.fetchModels(true);
        assert.deepEqual(t.toasts[0], { message: '正在获取模型列表...', type: 'info' });
        assert.deepEqual(t.toasts[1], { message: '成功获取 2 个模型', type: 'success' });
        assert.deepEqual(t.fetchCalls[0], { url: 'https://api.deepseek.com/v1/models', auth: 'Bearer sk-live' });
        assert.equal(t.apiConfigState.availableModels.value.length, 2);
    } finally { t.restore(); }
});

test('fetchModels with no arguments stays silent on a missing key', async () => {
    const t = build();
    try {
        await t.api.fetchModels();
        assert.equal(t.toasts.length, 0, 'the default call is the automatic one');
        assert.equal(t.fetchCalls.length, 0);
    } finally { t.restore(); }
});

test('fetchModels without a key explains itself and never requests', async () => {
    const t = build();
    try {
        await t.api.fetchModels(true);
        assert.deepEqual(t.toasts, [{ message: '请先填写当前 API 预设的 Key', type: 'info' }]);
        assert.equal(t.fetchCalls.length, 0);
        t.toasts.length = 0;
        await t.api.fetchModels(false);
        assert.equal(t.toasts.length, 0);
    } finally { t.restore(); }
});

test('the fetch sweeps window metadata into settings.modelContextWindows', async () => {
    const windows = {};
    const t = build({
        settingsOverrides: {
            apiProviderKeys: { deepseek: 'sk-ds' },
            modelContextWindows: windows
        },
        fetchImpl: async () => ({
            ok: true, status: 200,
            json: async () => ({ data: [{ id: 'fake-a', context_window: 8192 }, { id: 'fake-b', context_length: 32768 }] })
        })
    });
    try {
        await t.api.fetchModelsForProvider('deepseek');
        assert.equal(windows['deepseek|fake-a'].contextWindow, 8192, 'the sweep writes per provider|model keys');
        assert.equal(windows['deepseek|fake-b'].contextWindow, 32768);
    } finally { t.restore(); }
});

test('a garbage window cache is re-initialized before the sweep', async () => {
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' }, modelContextWindows: 42 },
        fetchImpl: async () => ({
            ok: true, status: 200,
            json: async () => ({ data: [{ id: 'fake-a', context_window: 4096 }] })
        })
    });
    try {
        await t.api.fetchModelsForProvider('deepseek');
        assert.equal(typeof t.settings.modelContextWindows, 'object', 're-initialized');
        assert.equal(t.settings.modelContextWindows['deepseek|fake-a'].contextWindow, 4096);
    } finally { t.restore(); }
});

test('the failure toast carries its exact wording and error type, in both fetch paths', async () => {
    let currentImpl = async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) });
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' }, apiKey: 'sk-live' },
        fetchImpl: (...args) => currentImpl(...args)
    });
    try {
        currentImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
        await t.api.fetchModelsForProvider('deepseek', { isManual: true });
        assert.deepEqual(t.toasts, [{ message: '获取模型失败: Failed to fetch models', type: 'error' }]);
        t.toasts.length = 0;
        await t.api.fetchModels(true);
        assert.deepEqual(t.toasts[1], { message: '获取模型失败: Failed to fetch models', type: 'error' });
    } finally { t.restore(); }
});

test('modelsLoading flips true during and false after both fetch paths', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let currentImpl = async () => gate.then(() => ({ ok: true, status: 200, json: async () => ({ data: [] }) }));
    const t = build({
        settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' }, apiKey: 'sk-live' },
        fetchImpl: (...args) => currentImpl(...args)
    });
    try {
        const sweep = t.api.fetchModelsForProvider('deepseek');
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(t.apiConfigState.modelsLoading.value, true, 'per-provider fetch sets the flag');
        release();
        await sweep;
        assert.equal(t.apiConfigState.modelsLoading.value, false, 'reset in finally (per-provider)');
        // The editing-provider fetch has its own flag handling.
        let release2;
        const gate2 = new Promise((resolve) => { release2 = resolve; });
        currentImpl = async () => gate2.then(() => ({ ok: true, status: 200, json: async () => ({ data: [] }) }));
        const sweep2 = t.api.fetchModels(true);
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(t.apiConfigState.modelsLoading.value, true, 'editing-provider fetch sets the flag');
        release2();
        await sweep2;
        assert.equal(t.apiConfigState.modelsLoading.value, false, 'reset in finally (editing provider)');
    } finally { t.restore(); }
});

test('the timeout signal reaches fetch in both fetch paths', async () => {
    const t = build({ settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' }, apiKey: 'sk-live' }, fetchImpl: okModels });
    try {
        const seen = [];
        globalThis.fetch = async (url, init) => { seen.push(init?.signal); return okModels(); };
        await t.api.fetchModelsForProvider('deepseek');
        await t.api.fetchModels(true);
        assert.ok(seen[0] instanceof AbortSignal, 'per-provider fetch attaches the timeout signal');
        assert.ok(seen[1] instanceof AbortSignal, 'editing-provider fetch attaches the timeout signal');
    } finally { t.restore(); }
});

test('the 15s timeout signal reaches fetch through fetchModelsForProvider', async () => {
    const t = build({ settingsOverrides: { apiProviderKeys: { deepseek: 'sk-ds' } } });
    try {
        let seenSignal = null;
        globalThis.fetch = async (url, init) => { seenSignal = init?.signal; return okModels(); };
        await t.api.fetchModelsForProvider('deepseek');
        assert.ok(seenSignal instanceof AbortSignal, 'the timeout signal is attached');
    } finally { t.restore(); }
});
