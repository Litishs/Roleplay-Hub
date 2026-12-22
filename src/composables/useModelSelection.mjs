// useModelSelection — model list fetching and selection (arch slimming C6;
// moved verbatim from app.mjs setup()). Reads providerConfig (arch slimming
// C5) for provider names, keys and endpoints; the model browser state
// (modelsLoading / availableModels / providerModels / the tag and search
// refs) stays in useApiConfig and reaches this factory through
// apiConfigState, so the moved bodies keep their names.
import { computed } from 'vue';
import { recordModelWindows } from '../modules/model-context-window.mjs';

export function useModelSelection({ settings, DEFAULT_API_PROVIDER_ID, memorySettings, apiConfigState, uiState, showToast, providerConfig }) {
    const { getProviderDisplayName, isValidChatProviderId, syncApiKeyInput, getApiEndpoint, getChatProvider } = providerConfig;
    const { showModelSelector, showChatModelSelector, modelSelectionTarget } = uiState;
    const { currentModelMode, modelsLoading, availableModels, providerModels, activeProviderTag, activeModelTag, modelSearchQuery, popularModelFamilies, apiProviderOptions, customApiProviderOptions, getApiProviderById, isCustomApiProviderId, readCustomProviderUrl } = apiConfigState;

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
    const fetchAllConfiguredProviderModels = () => {
        const providerIds = [...apiProviderOptions, ...customApiProviderOptions.value]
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

    // 旧版 Web 端存储可能只保留了预设模型，未同步当前聊天模型。
    // 解析时优先保留用户当前选择；为空时按预设顺序回退，避免请求提交空 model。
    const resolveChatModel = () => [
        settings.model,
        settings.qualityModel,
        settings.balancedModel,
        settings.fastModel
    ].map(model => String(model || '').trim()).find(Boolean) || '';
    const syncChatModelFromPresets = () => {
        const model = resolveChatModel();
        if (model && settings.model !== model) settings.model = model;
        return model;
    };

    const modelMode = computed({
        get: () => {
            return currentModelMode.value;
        },
        set: (val) => {
            currentModelMode.value = val;
            if (val === 'fast') {
                settings.model = settings.fastModel;
            } else if (val === 'balanced') {
                settings.model = settings.balancedModel;
            } else {
                settings.model = settings.qualityModel;
            }
            showModelSelector.value = false;
            showChatModelSelector.value = false;
        }
    });

    // Inline control panel: three chat model slots derived from settings.
    // Each slot carries its own provider binding (2026-09-06): switching
    // slots swaps both the model and the chat provider, so a slot can jump
    // between e.g. DeepSeek and a LAN server in one tap.  A slot recorded
    // before this change has providerId '' and keeps the legacy behavior
    // (model switch only, provider unchanged).
    const chatModelSlots = computed(() => [
        { mode: 'quality', model: settings.qualityModel || '', providerId: settings.qualityModelProvider || '', providerLabel: getProviderDisplayName(settings.qualityModelProvider) },
        { mode: 'balanced', model: settings.balancedModel || '', providerId: settings.balancedModelProvider || '', providerLabel: getProviderDisplayName(settings.balancedModelProvider) },
        { mode: 'fast', model: settings.fastModel || '', providerId: settings.fastModelProvider || '', providerLabel: getProviderDisplayName(settings.fastModelProvider) },
    ]);
    const selectChatModelSlot = (slot) => {
        if (!slot || !slot.model) return;
        modelMode.value = slot.mode;
        if (isValidChatProviderId(slot.providerId)) {
            settings.chatProviderId = slot.providerId;
        }
    };

    const modelTags = computed(() => {
        const counts = { all: allProviderModels.value.length, other: 0 };
        const tags = new Set();

        allProviderModels.value.forEach(m => {
            const id = m.id.toLowerCase();
            let found = false;
            for (const family of popularModelFamilies) {
                if (id.includes(family)) {
                    tags.add(family);
                    counts[family] = (counts[family] || 0) + 1;
                    found = true;
                    break;
                }
            }
            if (!found) {
                counts.other++;
            }
        });
        const result = [{ name: 'all', count: counts.all }];
        Array.from(tags).sort().forEach(t => result.push({ name: t, count: counts[t] }));
        if (counts.other > 0) result.push({ name: 'other', count: counts.other });
        return result;
    });

    const allProviderModels = computed(() => {
        const output = [];
        Object.entries(providerModels).forEach(([providerId, models]) => {
            (Array.isArray(models) ? models : []).forEach(model => {
                output.push({ ...model, _providerId: providerId });
            });
        });
        return output;
    });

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

        if (activeModelTag.value && activeModelTag.value !== 'all') {
            if (activeModelTag.value === 'other') {
                result = result.filter(m => {
                    const id = m.id.toLowerCase();
                    return !popularModelFamilies.some(family => id.includes(family));
                });
            } else {
                result = result.filter(m => m.id.toLowerCase().includes(activeModelTag.value));
            }
        }

        const searchQuery = modelSearchQuery.value;
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            result = result.filter(m => m.id.toLowerCase().includes(query));
        }

        return result.sort((a, b) => {
            const providerDiff = String(a._providerId).localeCompare(String(b._providerId));
            if (providerDiff !== 0) return providerDiff;
            return a.id.localeCompare(b.id);
        });
    });

    const openModelSelector = (target) => {
        modelSelectionTarget.value = target;
        showModelSelector.value = true;
        activeProviderTag.value = 'all';
        fetchAllConfiguredProviderModels();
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
            // Vision model rides the chat request path (upstream parity):
            // picking one must NOT rebind the chat provider or a slot.
            settings.visionModel = modelId;
            showModelSelector.value = false;
            return;
        }

        settings[modelSelectionTarget.value] = modelId;
        if (selectedProviderId) settings.chatProviderId = selectedProviderId;
        // Slot targets remember their provider so the quick-settings panel
        // can swap provider+model together (see selectChatModelSlot).
        const slotProviderTargets = {
            qualityModel: 'qualityModelProvider',
            balancedModel: 'balancedModelProvider',
            fastModel: 'fastModelProvider'
        };
        if (slotProviderTargets[modelSelectionTarget.value] && selectedProviderId) {
            settings[slotProviderTargets[modelSelectionTarget.value]] = selectedProviderId;
        }

        if (
            (modelSelectionTarget.value === 'qualityModel' && currentModelMode.value === 'quality') ||
            (modelSelectionTarget.value === 'balancedModel' && currentModelMode.value === 'balanced') ||
            (modelSelectionTarget.value === 'fastModel' && currentModelMode.value === 'fast')
        ) {
            settings.model = modelId;
        }

        showModelSelector.value = false;
    };

    // 槽位批量写入（quickModels 模式关闭弹窗时调用）；slotProviders 可选，
    // 与 slotModels 一一对应（空串=该槽位不绑定供应商，保持现状）。
    const selectQuickModels = (slotModels, slotProviders = []) => {
        settings.qualityModel = slotModels[0] || '';
        settings.balancedModel = slotModels[1] || '';
        settings.fastModel = slotModels[2] || '';
        const slotProviderKeys = ['qualityModelProvider', 'balancedModelProvider', 'fastModelProvider'];
        slotProviderKeys.forEach((key, idx) => {
            const providerId = String(slotProviders?.[idx] || '').trim();
            if (providerId) settings[key] = providerId;
        });
        // 自动切到第一个非空槽位（modelMode setter 会同步 settings.model）
        const nonEmptyIdx = slotModels.findIndex(m => m);
        if (nonEmptyIdx >= 0) {
            const modeMap = ['quality', 'balanced', 'fast'];
            modelMode.value = modeMap[nonEmptyIdx];
            const boundProviderId = String(slotProviders?.[nonEmptyIdx] || '').trim();
            if (isValidChatProviderId(boundProviderId)) {
                settings.chatProviderId = boundProviderId;
            }
        } else {
            settings.model = '';
        }
    };

    return {
        resolveChatModel,
        syncChatModelFromPresets,
        modelMode,
        chatModelSlots,
        selectChatModelSlot,
        modelTags,
        allProviderModels,
        providerTags,
        filteredModels,
        openModelSelector,
        selectModel,
        selectQuickModels,
        fetchModels,
        fetchAllConfiguredProviderModels,
        fetchModelsForProvider,
        _modelListProviderId: () => _modelListProviderId
    };
}
