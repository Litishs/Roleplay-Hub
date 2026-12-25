// useProviderConfig — provider selection, API key handling and the custom
// provider catalogue actions (arch slimming C5; moved verbatim from app.mjs
// setup(), including the startup normalizeApiProviderSettings() call and the
// two key watchers, which now run at the same point of setup as before — the
// factory is created exactly where selectedApiProviderId used to be declared).
//
// State lives in useApiConfig (apiConfigState) and the settings reactive; this
// factory owns the glue that reads and writes them. Deps:
// - DEFAULT_API_PROVIDER_ID comes from useSettingsState;
// - memorySettings is reached through memorySystemState because app.mjs
//   destructures it later than this factory is created;
// - showToast arrives as a wrapper for the same reason.
import { ref, computed, watch, nextTick } from 'vue';
import { checkConnectionStatus } from '../modules/utils.mjs';

export function useProviderConfig({ settings, DEFAULT_API_PROVIDER_ID, memorySystemState, apiConfigState, showToast }) {
    const { memorySettings } = memorySystemState;
    const { apiKeyInput, showApiProviderSelector, customApiProviderOption, customApiProviderOptions, isCustomApiProviderId, getCustomProviderById, readCustomProviderUrl, writeCustomProviderUrl, getApiProviderById, getApiProviderByUrl, apiProviderOptions, apiStatus, apiLatency } = apiConfigState;

    const syncApiKeyInput = event => {
        const eventTarget = event?.target;
        const input = eventTarget?.tagName === 'INPUT' ? eventTarget : apiKeyInput.value;
        if (input && settings.apiKey !== input.value) settings.apiKey = input.value;
        return String(settings.apiKey || '').trim();
    };
    const readClipboardText = async () => {
        const native = window.Capacitor?.Plugins?.NativeStorage;
        if (native && typeof native.clipboardRead === 'function') {
            const result = await native.clipboardRead();
            return String(result?.text || '');
        }
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
            return String(await navigator.clipboard.readText() || '');
        }
        return '';
    };
    const pasteApiKeyFromClipboard = async () => {
        let text = '';
        try { text = await readClipboardText(); } catch (error) { console.warn('Clipboard read failed:', error); }
        text = String(text || '').trim();
        if (!text) { showToast('剪贴板中没有可粘贴的内容', 'info'); return; }
        settings.apiKey = text;
        if (apiKeyInput.value) {
            apiKeyInput.value.value = text;
        }
        await nextTick();
        if (apiKeyInput.value) apiKeyInput.value.focus();
        showToast('已粘贴 API Key', 'success');
    };

    const selectedApiProviderId = ref(DEFAULT_API_PROVIDER_ID);
    const syncCurrentApiKeyToProvider = () => {
        const providerId = settings.apiProviderId || selectedApiProvider.value.id || DEFAULT_API_PROVIDER_ID;
        // A provider that no longer exists (e.g. deleted moments ago in
        // removeProvider) has no slot to sync into: writing would resurrect
        // the key entry that was just cleared. Normal switches always
        // target a live provider, so skipping here only guards that path.
        if (!getApiProviderById(providerId) && !getCustomProviderById(providerId)) return;
        if (!settings.apiProviderKeys || typeof settings.apiProviderKeys !== 'object' || Array.isArray(settings.apiProviderKeys)) {
            settings.apiProviderKeys = {};
        }
        settings.apiProviderKeys[providerId] = settings.apiKey || '';
        if (isCustomApiProviderId(providerId)) {
            writeCustomProviderUrl(providerId, settings.apiUrl || '');
        }
    };
    const normalizeApiProviderSettings = () => {
        if (!settings.apiProviderKeys || typeof settings.apiProviderKeys !== 'object' || Array.isArray(settings.apiProviderKeys)) {
            settings.apiProviderKeys = {};
        }
        [...apiProviderOptions, ...customApiProviderOptions.value].forEach(provider => {
            if (typeof settings.apiProviderKeys[provider.id] !== 'string') {
                settings.apiProviderKeys[provider.id] = '';
            }
        });

        // 2026-12-01: 自定义2 became a dynamic entry. Carry a legacy URL
        // over once so existing installs keep their configured provider,
        // then retire the old key so the migration cannot replay.
        if (String(settings.customApiUrl2 || '').trim()) {
            if (!Array.isArray(settings.customApiProviders)) settings.customApiProviders = [];
            if (!settings.customApiProviders.some(provider => provider.id === 'custom2')) {
                settings.customApiProviders.unshift({ id: 'custom2', name: '自定义2', apiUrl: String(settings.customApiUrl2).trim() });
            }
            settings.customApiUrl2 = '';
        }
        if (!Array.isArray(settings.customApiProviders)) settings.customApiProviders = [];

        let provider = getApiProviderById(settings.apiProviderId);
        if (!provider && !isCustomApiProviderId(settings.apiProviderId)) {
            provider = getApiProviderByUrl(settings.apiUrl);
            settings.apiProviderId = provider?.id || DEFAULT_API_PROVIDER_ID;
        }
        if (isCustomApiProviderId(settings.apiProviderId)) {
            const remembered = readCustomProviderUrl(settings.apiProviderId) || settings.apiUrl || '';
            writeCustomProviderUrl(settings.apiProviderId, remembered);
            settings.apiUrl = remembered;
        } else {
            provider = getApiProviderById(settings.apiProviderId) || getApiProviderById(DEFAULT_API_PROVIDER_ID);
            settings.apiProviderId = provider.id;
            settings.apiUrl = provider.apiUrl;
        }

        selectedApiProviderId.value = settings.apiProviderId;
        if (settings.apiKey && !settings.apiProviderKeys[settings.apiProviderId]) {
            settings.apiProviderKeys[settings.apiProviderId] = settings.apiKey;
        }
        settings.apiKey = settings.apiProviderKeys[settings.apiProviderId] || '';
        if (apiKeyInput.value) apiKeyInput.value.value = settings.apiKey;
        const chatProviderId = String(settings.chatProviderId || '').trim();
        settings.chatProviderId = chatProviderId
            && (getApiProviderById(chatProviderId) || isCustomApiProviderId(chatProviderId))
            ? chatProviderId
            : '';
    };
    const getProviderDisplayName = (id) => {
        const override = settings.apiProviderNameOverrides?.[id];
        if (override) return override;
        const named = getApiProviderById(id);
        if (named) return named.name;
        const dynamic = getCustomProviderById(id);
        if (dynamic) return dynamic.name;
        if (id === 'custom') return '自定义';
        if (id === 'custom2') return '自定义2';
        return String(id || '');
    };
    // --- 聊天供应商（与设置页浏览供应商解耦；选模型时自动绑定） ---
    const getChatProvider = () => {
        const requestedId = String(settings.chatProviderId || '').trim();
        const fallbackId = settings.apiProviderId || DEFAULT_API_PROVIDER_ID;
        const providerId = requestedId && (getApiProviderById(requestedId) || isCustomApiProviderId(requestedId))
            ? requestedId
            : fallbackId;
        let apiUrl = '';
        if (isCustomApiProviderId(providerId)) {
            apiUrl = readCustomProviderUrl(providerId);
        } else {
            const provider = getApiProviderById(providerId);
            apiUrl = provider ? provider.apiUrl : settings.apiUrl;
        }
        const apiKey = settings.apiProviderKeys?.[providerId] || '';
        return { providerId, apiUrl, apiKey, isFallback: !requestedId };
    };
    const getChatProviderEndpoint = (path) => {
        const baseUrl = (getChatProvider().apiUrl || '').replace(/\/+$/, '');
        const apiUrl = /\/v\d+$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
        return `${apiUrl}/${String(path || '').replace(/^\/+/, '')}`;
    };
    // --- 记忆供应商（P6：记忆服务可绑定独立供应商，与聊天解耦） ---
    const getMemoryProvider = () => {
        const requestedId = String(memorySettings.memoryProviderId || '').trim();
        const fallbackId = settings.apiProviderId || DEFAULT_API_PROVIDER_ID;
        const providerId = requestedId && (getApiProviderById(requestedId) || isCustomApiProviderId(requestedId))
            ? requestedId
            : fallbackId;
        let apiUrl = '';
        if (isCustomApiProviderId(providerId)) {
            apiUrl = readCustomProviderUrl(providerId);
        } else {
            const provider = getApiProviderById(providerId);
            apiUrl = provider ? provider.apiUrl : settings.apiUrl;
        }
        const apiKey = settings.apiProviderKeys?.[providerId] || '';
        return { providerId, apiUrl, apiKey, isFallback: !requestedId };
    };
    const getMemoryApiEndpoint = (path) => {
        const baseUrl = (getMemoryProvider().apiUrl || '').replace(/\/+$/, '');
        const apiUrl = /\/v\d+$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
        return `${apiUrl}/${String(path || '').replace(/^\/+/, '')}`;
    };
    const memoryProviderLabel = computed(() => {
        const provider = getMemoryProvider();
        if (provider.isFallback) {
            const chatProvider = getApiProviderById(settings.apiProviderId);
            return `聊天供应商（${chatProvider ? chatProvider.name : settings.apiProviderId}）`;
        }
        const named = getApiProviderById(provider.providerId);
        if (named) return applyProviderNameOverride(named).name;
        if (provider.providerId === 'custom') return '自定义';
        if (provider.providerId === 'custom2') return '自定义2';
        return provider.providerId;
    });
    const memoryProviderSelectOptions = computed(() => [
        { id: '', name: '聊天供应商（默认）' },
        ...apiProviderOptions.map(provider => ({ id: provider.id, name: applyProviderNameOverride(provider).name })),
        ...customApiProviderOptions.value.map(provider => ({ id: provider.id, name: provider.name }))
    ]);

    const selectedApiProvider = computed(() => {
        const customProvider = customApiProviderOptions.value.find(provider => (
            provider.id === settings.apiProviderId || provider.id === selectedApiProviderId.value
        ));
        if (customProvider) return customProvider;
        const selectedProvider = getApiProviderById(settings.apiProviderId) || getApiProviderById(selectedApiProviderId.value);
        if (selectedProvider) return applyProviderNameOverride(selectedProvider);
        return getApiProviderByUrl(settings.apiUrl) || customApiProviderOption;
    });
    const isCustomApiProvider = computed(() => isCustomApiProviderId(selectedApiProvider.value.id));
    const selectApiProvider = (provider) => {
        syncApiKeyInput();
        syncCurrentApiKeyToProvider();
        // The connection status belongs to the outgoing provider. Carrying
        // it over made a freshly selected provider display "已连接" with
        // the previous provider's probe result until the next check ran.
        if (selectedApiProviderId.value !== provider.id) {
            apiStatus.value = 'unknown';
            apiLatency.value = 0;
        }
        selectedApiProviderId.value = provider.id;
        settings.apiProviderId = provider.id;
        settings.apiUrl = isCustomApiProviderId(provider.id)
            ? readCustomProviderUrl(provider.id)
            : provider.apiUrl;
        settings.apiKey = settings.apiProviderKeys[provider.id] || '';
        // 强制同步输入框 DOM，避免旧 Key 残留被 change/blur 写回新供应商槽（跨供应商串 Key）
        if (apiKeyInput.value) apiKeyInput.value.value = settings.apiKey;
        showApiProviderSelector.value = false;
    };
    // 2026-12-01: the "+ 新建" chip appends a user-defined custom provider
    // (persisted in settings.customApiProviders) and selects it so the URL
    // input shows up right away. IDs are stable `custom_dyn_N`; names keep
    // the 自定义N sequence counting the fixed 自定义 slot as #1.
    const addCustomProvider = () => {
        if (!Array.isArray(settings.customApiProviders)) settings.customApiProviders = [];
        const usedIds = new Set(settings.customApiProviders.map(provider => provider.id));
        let maxSeq = 1;
        settings.customApiProviders.forEach(provider => {
            const match = /^自定义(\d+)$/.exec(String(provider.name || ''));
            if (match) maxSeq = Math.max(maxSeq, Number(match[1]));
        });
        let n = maxSeq + 1;
        while (usedIds.has(`custom_dyn_${n}`)) n += 1;
        const entry = { id: `custom_dyn_${n}`, name: `自定义${n}`, apiUrl: '' };
        settings.customApiProviders.push(entry);
        selectApiProvider(entry);
        showToast(`已新建「${entry.name}」，填入 API 地址即可使用`, 'success');
    };
    // Long-press menu actions (2026-12-01): both dynamic entries AND
    // built-ins. Renaming a built-in stores a display-name override; the
    // pure catalogue stays untouched so id/url resolution keeps working.
    const renameProvider = (id, name) => {
        const clean = String(name || '').trim();
        if (!clean) return false;
        const custom = getCustomProviderById(id);
        if (custom) {
            custom.name = clean;
            showToast(`已重命名为「${clean}」`, 'success');
            return true;
        }
        if (getApiProviderById(id)) {
            if (!settings.apiProviderNameOverrides || typeof settings.apiProviderNameOverrides !== 'object' || Array.isArray(settings.apiProviderNameOverrides)) {
                settings.apiProviderNameOverrides = {};
            }
            settings.apiProviderNameOverrides[id] = clean;
            showToast(`已重命名为「${clean}」`, 'success');
            return true;
        }
        return false;
    };
    const removeProvider = (id) => {
        const custom = getCustomProviderById(id);
        if (custom) {
            const name = custom.name;
            settings.customApiProviders = settings.customApiProviders.filter(provider => provider.id !== id);
            if (settings.apiProviderKeys && typeof settings.apiProviderKeys === 'object') {
                delete settings.apiProviderKeys[id];
            }
            // Bindings that point at the deleted id fall back to their defaults.
            if (settings.chatProviderId === id) settings.chatProviderId = '';
            if (memorySettings.memoryProviderId === id) memorySettings.memoryProviderId = '';
            ['qualityModelProvider', 'balancedModelProvider', 'fastModelProvider'].forEach(field => {
                if (settings[field] === id) settings[field] = '';
            });
            if (settings.apiProviderId === id) {
                selectApiProvider(getApiProviderById(DEFAULT_API_PROVIDER_ID));
            }
            // The re-selection above runs the outgoing-key sync, so sweep
            // the deleted id again: no write-back path may resurrect the
            // removed provider's key entry (device bug 2026-12-01).
            if (settings.apiProviderKeys && typeof settings.apiProviderKeys === 'object') {
                delete settings.apiProviderKeys[id];
            }
            showToast(`已删除「${name}」`, 'success');
            return;
        }
        if (getApiProviderById(id)) {
            if (!Array.isArray(settings.hiddenApiProviders)) settings.hiddenApiProviders = [];
            if (settings.hiddenApiProviders.includes(id)) return;
            settings.hiddenApiProviders.push(id);
            // Hiding the selected provider moves the selection to the
            // default so no chip silently stays active while unlisted.
            if (selectedApiProvider.value.id === id) {
                selectApiProvider(getApiProviderById(DEFAULT_API_PROVIDER_ID));
            }
            showToast('已隐藏该供应商，可随时恢复显示', 'success');
        }
    };
    const restoreHiddenProviders = () => {
        const count = Array.isArray(settings.hiddenApiProviders) ? settings.hiddenApiProviders.length : 0;
        if (!count) return;
        settings.hiddenApiProviders = [];
        showToast(`已恢复 ${count} 个隐藏的供应商`, 'success');
    };
    const applyProviderNameOverride = (provider) => {
        if (!provider) return provider;
        const override = settings.apiProviderNameOverrides?.[provider.id];
        return override ? { ...provider, name: override } : provider;
    };
    normalizeApiProviderSettings();

    watch(() => settings.apiKey, (newKey) => {
        if (!settings.apiProviderKeys || typeof settings.apiProviderKeys !== 'object' || Array.isArray(settings.apiProviderKeys)) {
            settings.apiProviderKeys = {};
        }
        const providerId = settings.apiProviderId || selectedApiProvider.value.id || DEFAULT_API_PROVIDER_ID;
        if (settings.apiProviderKeys[providerId] !== (newKey || '')) {
            settings.apiProviderKeys[providerId] = newKey || '';
        }
    });

    watch(() => settings.apiUrl, (newUrl) => {
        if (isCustomApiProviderId(settings.apiProviderId)) {
            writeCustomProviderUrl(settings.apiProviderId, newUrl || '');
        }
    });

    const isValidChatProviderId = (providerId) => {
        const id = String(providerId || '').trim();
        return Boolean(id) && (Boolean(getApiProviderById(id)) || isCustomApiProviderId(id));
    };
    const getApiEndpoint = (path) => {
        const baseUrl = (settings.apiUrl || '').replace(/\/+$/, '');
        const apiUrl = /\/v\d+$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
        return `${apiUrl}/${String(path || '').replace(/^\/+/, '')}`;
    };
    const checkApiStatus = async () => {
        syncApiKeyInput();
        if (!settings.apiUrl || !settings.apiKey) {
            apiStatus.value = 'error';
            return;
        }
        await checkConnectionStatus(apiStatus, apiLatency, 'API', signal => (
            fetch(getApiEndpoint('models'), {
                headers: { 'Authorization': `Bearer ${settings.apiKey}` },
                signal
            })
        ));
    };

    return {
        isValidChatProviderId,
        getApiEndpoint,
        checkApiStatus,
        syncApiKeyInput,
        readClipboardText,
        pasteApiKeyFromClipboard,
        selectedApiProviderId,
        syncCurrentApiKeyToProvider,
        normalizeApiProviderSettings,
        getProviderDisplayName,
        getChatProvider,
        getChatProviderEndpoint,
        getMemoryProvider,
        getMemoryApiEndpoint,
        memoryProviderLabel,
        memoryProviderSelectOptions,
        selectedApiProvider,
        isCustomApiProvider,
        selectApiProvider,
        addCustomProvider,
        renameProvider,
        removeProvider,
        restoreHiddenProviders,
        applyProviderNameOverride
    };
}
