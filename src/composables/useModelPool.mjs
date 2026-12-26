// useModelPool — mutations on the persisted model pool (2026-12-26).
//
// The pure half lives in modules/model-pool.mjs; this factory owns the
// wiring: what a toggle, an add, a rename or a removal does to the bindings
// (chat / vision / memory) and what the user is told. It receives domain
// objects only — settings, memorySettings, the API config state, a toast
// and the provider resolvers — the same shape useModelSelection gets.
//
// Pattern contract (locked by tests/composables-contract.test.mjs): state
// lives in the settings reactive; nothing here fetches or renders.
import { computed } from 'vue';
import {
    addToPool,
    poolEntries,
    poolEntryLabel,
    poolEntryUses,
    releasePoolPair,
    removeFromPool,
    setPoolEnabled
} from '../modules/model-pool.mjs';

export function useModelPool({ settings, memorySettings, apiConfigState, showToast, providerConfig }) {
    const { providerModels } = apiConfigState;
    const { getProviderDisplayName } = providerConfig;

    // --- Service bindings (the two rows under 服务绑定) ---
    const describeBinding = (modelId, providerId) => {
        if (!String(modelId || '').trim()) return '未设置';
        const providerName = providerId ? getProviderDisplayName(providerId) : '';
        return providerName ? `${modelId} · ${providerName}` : String(modelId);
    };
    const visionBindingLabel = computed(() => describeBinding(settings.visionModel, settings.visionModelProvider));
    const memoryBindingLabel = computed(() => describeBinding(memorySettings.classicModel, memorySettings.memoryProviderId));

    // --- Rows of one provider's model card ---
    const poolEntryRows = (providerId) => poolEntries(settings, providerId).map(entry => ({
        ...entry,
        label: poolEntryLabel(entry),
        uses: poolEntryUses(settings, memorySettings, { providerId, modelId: entry.id })
    }));
    const poolUses = (providerId, modelId) => poolEntryUses(settings, memorySettings, { providerId, modelId });

    // --- Mutations ---
    // The switch on a model row: off keeps the entry (alias, tags) but drops
    // it from every picker, so anything bound to it moves on first.
    const togglePoolEntry = (providerId, modelId) => {
        const entry = poolEntries(settings, providerId).find(item => item.id === modelId);
        if (!entry) return false;
        const turningOff = entry.on;
        setPoolEnabled(settings, providerId, modelId, !entry.on);
        if (turningOff) {
            const { chatSwitched } = releasePoolPair(settings, memorySettings, { providerId, modelId });
            showToast(chatSwitched
                ? `已停用 ${poolEntryLabel(entry)}，对话改用 ${settings.model}`
                : `已停用 ${poolEntryLabel(entry)}`, 'info');
        } else {
            showToast(`已启用 ${poolEntryLabel(entry)}`, 'success');
        }
        return true;
    };
    // From the "add model" sheet: catalogue rows and typed-in names share
    // one entry point. The first model added becomes the chat model when
    // there is none, so a fresh provider is usable right away.
    const addPoolModel = (providerId, modelId) => {
        const id = String(modelId || '').trim();
        if (!id || !providerId) return false;
        if (poolEntries(settings, providerId).some(entry => entry.id === id)) {
            showToast(`${id} 已在模型池里`, 'info');
            return false;
        }
        addToPool(settings, providerId, id);
        if (!String(settings.model || '').trim()) {
            settings.model = id;
            settings.chatProviderId = providerId;
        }
        showToast(`已添加 ${id}`, 'success');
        return true;
    };
    const removePoolModel = (providerId, modelId) => {
        const entry = removeFromPool(settings, providerId, modelId);
        if (!entry) return false;
        releasePoolPair(settings, memorySettings, { providerId, modelId });
        showToast(`已移除 ${poolEntryLabel(entry)}，可在「添加模型」里找回`, 'info');
        return true;
    };
    const setPoolAlias = (providerId, modelId, alias) => {
        const entry = poolEntries(settings, providerId).find(item => item.id === modelId);
        if (!entry) return false;
        entry.alias = String(alias || '').trim();
        return true;
    };
    const setPoolVision = (providerId, modelId, vision) => {
        const entry = poolEntries(settings, providerId).find(item => item.id === modelId);
        if (!entry) return false;
        entry.vision = vision === true;
        return true;
    };

    // --- Catalogue for the "add model" sheet ---
    // What /models returned for a provider, minus nothing: the sheet marks
    // the rows that are already in the pool and offers the rest.
    const catalogModels = (providerId) => {
        const list = providerModels[providerId];
        return Array.isArray(list) ? list : [];
    };

    return {
        visionBindingLabel,
        memoryBindingLabel,
        poolEntryRows,
        poolUses,
        togglePoolEntry,
        addPoolModel,
        removePoolModel,
        setPoolAlias,
        setPoolVision,
        catalogModels
    };
}
