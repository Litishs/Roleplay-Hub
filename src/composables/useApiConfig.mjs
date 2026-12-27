// useApiConfig — API provider & model-selector state (Phase 2, roadmap 2.1)
//
// Owns the API-configuration state previously inlined in app.mjs setup():
// the named provider catalogue and custom provider definitions, image
// generation provider options (extension point, currently empty), connection
// status/latency display state, the model browser state (search/tag filters
// and fetched model lists), and the API key input helpers that are pure
// state manipulation. Also returns the pure provider resolver helpers
// (getApiProviderById/getApiProviderByUrl/normalizeApiProviderUrl/...).
//
// Pattern contract (locked by tests/composables-contract.test.mjs):
// - The composable creates state and returns it; it holds NO business logic
//   (provider normalization against settings, model fetching, connection
//   checks and clipboard reading stay in app.mjs).
// - app.mjs calls this composable exactly once per setup() and destructures
//   the returned properties at the original declaration sites, so every
//   identifier keeps its previous name and the provide("appContext") ctx
//   contract is unchanged.
// - DEFAULT_API_PROVIDER_ID / DEFAULT_API_CONFIG live in useSettingsState
//   (the settings reactive needs them at construction); selectedApiProviderId
//   and the settings-dependent computeds therefore stay in app.mjs.

import { ref, reactive, computed } from 'vue';

export function useApiConfig(settings = null) {
// --- Image generation provider options (STA1N image-hosting service) ---
// enforceSpecialRules (useSpecialRules.mjs) resolves the provider through
// getImageGenProviderById(<persisted imageGenProviderId>) and reads .apiUrl as
// the /generate base; a resolvable provider here is what unlocks the
// image-gen controls, the NAI画图正则 and the 自动生图 world info entry.
const imageGenProviderOptions = [
    {
        id: 'sta1n',
        name: 'STA1N 生图',
        apiUrl: 'https://nai.sta1n.cn',
        models: [
            { value: 'nai-diffusion-4-5-full', label: 'NAI Diffusion 4.5 Full' }
        ]
    }
];
const getImageGenProviderById = (id) => imageGenProviderOptions.find(provider => provider.id === id);
const imageGenUnavailable = computed(() => imageGenProviderOptions.length === 0);

// --- Cloud TTS provider options (OpenAI-compatible /audio/speech format) ---
// The 'custom' entry is the generic escape hatch: user supplies baseUrl,
// model and voice by hand (relay stations, fish-speech OpenAI mode, LAN
// gateways). Presets prefill baseUrl/models/voices but stay overridable.
const ttsProviderOptions = [
    {
        id: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        models: ['tts-1', 'tts-1-hd', 'gpt-4o-mini-tts'],
        voices: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer']
    },
    {
        id: 'custom',
        name: '自定义（OpenAI 兼容）',
        baseUrl: '',
        models: [],
        voices: []
    }
];
const getTtsProviderById = (id) => ttsProviderOptions.find(provider => provider.id === id);

    // --- Named API provider catalogue ---
    const apiProviderOptions = [
        {
            id: 'sta1n',
            name: 'STA1N API',
            apiUrl: 'https://cdn.sta1n.cn/v1',
            icon: 'https://picui.ogmua.cn/s1/2026/08/21/6a87a751bf871.webp'
        },
        {
            id: 'deepseek',
            name: 'DeepSeek',
            apiUrl: 'https://api.deepseek.com/v1',
            icon: 'https://www.deepseek.com/favicon.ico'
        },
        {
            id: 'openrouter',
            name: 'OpenRouter',
            apiUrl: 'https://openrouter.ai/api/v1',
            icon: 'https://openrouter.ai/favicon.ico'
        },
        {
            id: 'siliconflow',
            name: 'SiliconFlow',
            apiUrl: 'https://api.siliconflow.cn/v1',
            icon: 'https://siliconflow.cn/favicon.ico'
        },
        {
            id: 'bailian',
            name: '阿里百炼',
            apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            icon: 'https://www.aliyun.com/favicon.ico'
        },
        {
            id: 'zhipu',
            name: '智谱',
            apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
            icon: ''
        }
    ];

    // --- Connection status display state ---
    const apiStatus = ref('unknown'); // 'unknown', 'checking', 'connected', 'error'
    const apiLatency = ref(0);
    const imageGenStatus = ref('unknown');
    const imageGenLatency = ref(0);

    // --- API key input (sync/validation logic stays in app.mjs) ---
    const apiKeyInput = ref(null);
    const apiKeyVisible = ref(false);
    const toggleApiKeyVisibility = () => { apiKeyVisible.value = !apiKeyVisible.value; };

    // --- Custom provider definitions + pure resolvers ---
    const customApiProviderOption = {
        id: 'custom',
        name: '自定义',
        apiUrl: '',
        icon: ''
    };
    // 2026-12-01 (maintainer call): 自定义2 stopped being a fixed slot — the
    // settings page grew a "+ 新建" chip that appends entries to
    // settings.customApiProviders (persisted with settings; each entry owns
    // its URL). A legacy customApiUrl2 is migrated once in app.mjs.
    const getCustomProviderById = (id) => (
        Array.isArray(settings?.customApiProviders) ? settings.customApiProviders : []
    ).find(provider => provider.id === id) || null;
    // Name overrides (settings.apiProviderNameOverrides, id -> display name)
    // let the long-press menu rename built-ins without touching the pure
    // catalogue. The provider list only shows built-ins the user added
    // (settings.addedApiProviders, 2026-12-26) plus every custom entry, while
    // id/url resolution keeps working for the whole catalogue.
    const builtinNameOf = (id, fallback) => (
        settings?.apiProviderNameOverrides && settings.apiProviderNameOverrides[id]
    ) || fallback;
    const isAddedBuiltin = (id) => (
        Array.isArray(settings?.addedApiProviders) && settings.addedApiProviders.includes(id)
    );
    const builtinProviderOptions = computed(() => apiProviderOptions
        .filter(provider => isAddedBuiltin(provider.id))
        .map(provider => ({ ...provider, name: builtinNameOf(provider.id, provider.name) })));
    // Built-ins still on the shelf: what 「添加供应商」 offers.
    const unaddedBuiltinProviderOptions = computed(() => apiProviderOptions
        .filter(provider => !isAddedBuiltin(provider.id))
        .map(provider => ({ ...provider, name: builtinNameOf(provider.id, provider.name) })));
    const customApiProviderOptions = computed(() => {
        const entries = Array.isArray(settings?.customApiProviders) ? settings.customApiProviders : [];
        const fixedName = builtinNameOf(customApiProviderOption.id, customApiProviderOption.name);
        const fixed = fixedName === customApiProviderOption.name
            ? customApiProviderOption
            : { ...customApiProviderOption, name: fixedName };
        return [fixed, ...entries];
    });
    // Everything the provider list shows, built-ins first.
    const addedProviderOptions = computed(() => [...builtinProviderOptions.value, ...customApiProviderOptions.value]);
    const isCustomApiProviderId = (id) => customApiProviderOptions.value.some(provider => provider.id === id);
    // URL storage: the legacy 'custom' slot keeps settings.customApiUrl;
    // dynamic entries carry their URL on the entry itself. Centralized here so
    // every reader/writer uses the same rule.
    const readCustomProviderUrl = (id) => {
        if (id === customApiProviderOption.id) return String(settings?.customApiUrl || '');
        const entry = getCustomProviderById(id);
        return entry ? String(entry.apiUrl || '') : '';
    };
    const writeCustomProviderUrl = (id, url) => {
        if (id === customApiProviderOption.id) { settings.customApiUrl = String(url || ''); return; }
        const entry = getCustomProviderById(id);
        if (entry) entry.apiUrl = String(url || '');
    };
    const normalizeApiProviderUrl = (url) => String(url || '').replace(/\/+$/, '').toLowerCase();
    const getApiProviderById = (id) => apiProviderOptions.find(provider => provider.id === id);
    const getApiProviderByUrl = (url) => {
        const currentUrl = normalizeApiProviderUrl(url);
        return apiProviderOptions.find(provider => normalizeApiProviderUrl(provider.apiUrl) === currentUrl);
    };

    // --- Provider balance display state (2026-11-25) ---
    // Cached account balances keyed by provider id. Fetch/parse/persist logic
    // lives in useProviderBalance (arch slimming C4; provider-balance.mjs is
    // the pure half); this is display state only, mirroring how
    // apiStatus/apiLatency are split.
    const providerBalances = reactive({});
    const balancesLoading = ref(false);

    // --- Model browser state ---
    // The pickers read the persisted model pool; the two refs below filter
    // that list. providerModels is the /models catalogue cache that only the
    // "add model" sheet reads.
    const modelSearchQuery = ref('');
    const availableModels = ref([]);
    const providerModels = reactive({});
    const activeProviderTag = ref('all');
    // True while a /models fetch is in flight — lets the model selector split
    // "loading" from a genuine empty result (mobile UX audit B2).
    const modelsLoading = ref(false);

    // --- Provider selector panel flag ---
    const showApiProviderSelector = ref(false);

    return {
        modelsLoading,
        imageGenProviderOptions,
        getImageGenProviderById,
        imageGenUnavailable,
        ttsProviderOptions,
        getTtsProviderById,
        apiProviderOptions,
        apiStatus,
        apiLatency,
        imageGenStatus,
        imageGenLatency,
        apiKeyInput,
        apiKeyVisible,
        toggleApiKeyVisibility,
        providerBalances,
        balancesLoading,
        customApiProviderOption,
        builtinProviderOptions,
        unaddedBuiltinProviderOptions,
        addedProviderOptions,
        customApiProviderOptions,
        isCustomApiProviderId,
        getCustomProviderById,
        readCustomProviderUrl,
        writeCustomProviderUrl,
        normalizeApiProviderUrl,
        getApiProviderById,
        getApiProviderByUrl,
        modelSearchQuery,
        availableModels,
        providerModels,
        activeProviderTag,
        showApiProviderSelector
    };
}
