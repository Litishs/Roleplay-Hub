// useModelSelection — model list fetching and selection (arch slimming C6;
// moved verbatim from app.mjs setup()). Reads providerConfig (arch slimming
// C5) for provider names, keys and endpoints; the model browser state
// (modelsLoading / availableModels / providerModels / the tag and search
// refs) stays in useApiConfig and reaches this factory through
// apiConfigState, so the moved bodies keep their names.
import { recordModelWindows } from '../modules/model-context-window.mjs';

export function useModelSelection({ settings, DEFAULT_API_PROVIDER_ID, apiConfigState, showToast, providerConfig }) {
    const { syncApiKeyInput, getApiEndpoint } = providerConfig;
    const { modelsLoading, availableModels, providerModels, apiProviderOptions, customApiProviderOptions, getApiProviderById, isCustomApiProviderId, readCustomProviderUrl } = apiConfigState;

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

    return {
        fetchModels,
        fetchAllConfiguredProviderModels,
        fetchModelsForProvider,
        _modelListProviderId: () => _modelListProviderId
    };
}
