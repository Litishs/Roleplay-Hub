// useModelSelection — model selection over the persisted pool, plus the
// /models catalogue fetch (arch slimming C6; moved verbatim from app.mjs
// setup(), pool-based since 2026-12-26).
//
// The pickers list settings.modelPool through the pool computeds below and
// never touch the network. The /models catalogue (providerModels) is a cache
// that only the "add model" sheet reads. The model browser state
// (modelsLoading / availableModels / providerModels / the provider tag and
// search refs) stays in useApiConfig and reaches this factory through
// apiConfigState, so the moved bodies keep their names.
import { computed } from 'vue';
import { recordModelWindows } from '../modules/model-context-window.mjs';
import { listPoolModels } from '../modules/model-pool.mjs';

export function useModelSelection({ settings, DEFAULT_API_PROVIDER_ID, memorySettings, apiConfigState, uiState, showToast, providerConfig }) {
    const { getProviderDisplayName, isValidChatProviderId, syncApiKeyInput, getApiEndpoint, getChatProvider } = providerConfig;
    const { showModelSelector, showChatModelSelector, modelSelectionTarget } = uiState;
    const { modelsLoading, availableModels, providerModels, activeProviderTag, modelSearchQuery, addedProviderOptions, getApiProviderById, isCustomApiProviderId, readCustomProviderUrl } = apiConfigState;

    let _modelListProviderId = '';
    const fetchModelsForProvider = async (providerId, options = {}) => {
        const { isManual = false } = options;
        const resolvedId = String(providerId || '');
        let apiUrl = '';
        if (isCustomApiProviderId(resolvedId)) {
            apiUrl = readCustomProviderUrl(resolvedId);
        } else {
            const provider = getApiProviderById(resolvedId);
            apiUrl = provider ? provider.apiUrl : settings.apiUrl;
        }
        const apiKey = settings.apiProviderKeys?.[resolvedId] || '';
        if (!apiKey) {
            if (isManual) showToast('请先填写该供应商的 Key', 'info');
            return;
        }
        modelsLoading.value = true;
        try {
            const baseUrl = (apiUrl || '').replace(/\/+$/, '');
            const url = `${(/\/v\d+$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`)}/models`;
            const response = await fetch(url, {
                headers: { 'Authorization': `Bearer ${apiKey}` },
                signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
            });
            if (!response.ok) throw new Error('Failed to fetch models');
            const data = await response.json();
            availableModels.value = data.data || [];
            providerModels[resolvedId] = data.data || [];
            _modelListProviderId = resolvedId;
            // M5-D1: sweep window metadata into the settings cache so the
            // context budget can derive per model (manual override wins).
            if (!settings.modelContextWindows || typeof settings.modelContextWindows !== 'object') {
                settings.modelContextWindows = {};
            }
            recordModelWindows(settings.modelContextWindows, resolvedId, data.data || []);
            if (isManual) showToast(`成功获取 ${availableModels.value.length} 个模型`, 'success');
        } catch (error) {
            console.error(error);
            if (isManual) showToast('获取模型失败: ' + error.message, 'error');
        } finally {
            modelsLoading.value = false;
        }
    };
    // Only providers on the list are probed: a built-in that was never added
    // has nothing to offer even if a stale key survived.
    const fetchAllConfiguredProviderModels = () => {
        const providerIds = addedProviderOptions.value
            .map(provider => provider.id)
            .filter(id => settings.apiProviderKeys && String(settings.apiProviderKeys[id] || '').trim());
        if (providerIds.length === 0) {
            // 至少保证当前编辑的供应商有模型列表可拉（即使未填 Key 也会失败，静默）
            if (settings.apiProviderId) providerIds.push(settings.apiProviderId);
        }
        providerIds.forEach(id => fetchModelsForProvider(id, { isManual: false }));
    };

    const fetchModels = async (isManual = false) => {
        const apiKey = syncApiKeyInput();
        if (!apiKey) {
            if (isManual) showToast('请先填写当前 API 预设的 Key', 'info');
            return;
        }
        modelsLoading.value = true;
        try {
            if (isManual) showToast('正在获取模型列表...', 'info');
            const url = getApiEndpoint('models');
            const response = await fetch(url, {
                headers: { 'Authorization': `Bearer ${apiKey}` },
                signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
            });
            if (!response.ok) throw new Error('Failed to fetch models');
            const data = await response.json();
            availableModels.value = data.data || [];
            _modelListProviderId = settings.apiProviderId || DEFAULT_API_PROVIDER_ID;
            // Same window sweep as the per-provider fetch (M5-D1).
            if (!settings.modelContextWindows || typeof settings.modelContextWindows !== 'object') {
                settings.modelContextWindows = {};
            }
            recordModelWindows(settings.modelContextWindows, _modelListProviderId, data.data || []);
            if (isManual) showToast(`成功获取 ${availableModels.value.length} 个模型`, 'success');
        } catch (error) {
            console.error(error);
            // 2026-08-05: 仅手动拉取失败时弹 toast；启动/自动拉取失败保持静默，
            // 避免断网启动应用时弹出无意义提示（连接状态由设置页状态灯呈现）。
            if (isManual) showToast('获取模型失败: ' + error.message, 'error');
        } finally {
            modelsLoading.value = false;
        }
    };

    // The chat model is one (provider, model) pair since the pool replaced
    // the slots; the two helpers keep their names for the existing callers.
    const resolveChatModel = () => String(settings.model || '').trim();
    const syncChatModelFromPresets = () => resolveChatModel();

    // --- The pool, shaped for the pickers ---
    // One row per enabled entry in pool order; `_providerId` is the key the
    // model selector template and its row keys already read.
    const allProviderModels = computed(() => listPoolModels(settings)
        .map(entry => ({ ...entry, _providerId: entry.providerId })));

    const providerTags = computed(() => {
        const counts = {};
        allProviderModels.value.forEach(model => {
            counts[model._providerId] = (counts[model._providerId] || 0) + 1;
        });
        return [
            { id: 'all', name: '全部', count: allProviderModels.value.length },
            ...Object.entries(counts).map(([id, count]) => ({
                id,
                name: getProviderDisplayName(id),
                count
            }))
        ];
    });

    const filteredModels = computed(() => {
        let result = allProviderModels.value;

        if (activeProviderTag.value && activeProviderTag.value !== 'all') {
            result = result.filter(m => m._providerId === activeProviderTag.value);
        }

        const searchQuery = modelSearchQuery.value;
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            result = result.filter(m => m.id.toLowerCase().includes(query) || String(m.alias || '').toLowerCase().includes(query));
        }

        return result;
    });

    // Opening a picker is a pure read of the pool: no network, no loading
    // state. A provider whose catalogue is wanted asks for it explicitly
    // (fetchModelsForProvider) from the "add model" sheet.
    const openModelSelector = (target) => {
        modelSelectionTarget.value = target;
        showModelSelector.value = true;
        activeProviderTag.value = 'all';
        modelSearchQuery.value = '';
    };

    const selectModel = (modelId, providerId = '') => {
        const selectedProviderId = String(providerId || '').trim() || getChatProvider().providerId;
        if (modelSelectionTarget.value === 'memoryClassicModel') {
            memorySettings.classicModel = modelId;
            if (selectedProviderId) memorySettings.memoryProviderId = selectedProviderId;
            showModelSelector.value = false;
            return;
        }
        if (modelSelectionTarget.value === 'visionModel') {
            // Vision binds to a (provider, model) pair (2026-12-26): the call
            // goes to that provider, not to the chat one. An invalid provider
            // falls back to the legacy "rides the chat provider" binding.
            settings.visionModel = modelId;
            settings.visionModelProvider = isValidChatProviderId(selectedProviderId) ? selectedProviderId : '';
            showModelSelector.value = false;
            return;
        }

        settings[modelSelectionTarget.value] = modelId;
        if (selectedProviderId) settings.chatProviderId = selectedProviderId;
        showModelSelector.value = false;
    };

    // Composer picker (三级菜单): switch the chat model and its provider in
    // one go. Nothing happens for a pair the pool would not list.
    const selectChatModel = (providerId, modelId) => {
        const model = String(modelId || '').trim();
        const provider = String(providerId || '').trim();
        if (!model || !isValidChatProviderId(provider)) return false;
        settings.model = model;
        settings.chatProviderId = provider;
        showChatModelSelector.value = false;
        return true;
    };

    return {
        resolveChatModel,
        syncChatModelFromPresets,
        allProviderModels,
        providerTags,
        filteredModels,
        openModelSelector,
        selectModel,
        selectChatModel,
        fetchModels,
        fetchAllConfiguredProviderModels,
        fetchModelsForProvider,
        _modelListProviderId: () => _modelListProviderId
    };
}
