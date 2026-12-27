// useModelPicker — the composer's 「选择模型」 menu (2026-12-26 model pool).
//
// Three tiers in one narrow popover: the provider row at the top swaps in a
// provider list, the middle lists that provider's enabled pool entries
// (with a search box), and the footer carries the 思考强度 slider. The list
// is the persisted pool, so opening or filtering it never touches the
// network; there is no "recently used" row by the maintainer's call.
//
// MessageInput.vue creates it and hands it to ModelPickerPopover.vue as a
// narrowed provided context. It receives domain objects only: the settings
// reactive, the open flag, the added-provider list, the chat pair setter and
// the reasoning slider — the same members appContext already carries.
import { computed, ref, watch } from 'vue';
import { listPoolModels, poolEntryLabel } from '../modules/model-pool.mjs';

const ALL_PROVIDERS = 'all';

export function useModelPicker({
    settings, open, addedProviderOptions, isCustomProvider,
    selectChatModel, reasoningEffortSlider, reasoningEffortLabel, manage
}) {
    // 'models' is the resting level; 'providers' replaces the list with the
    // provider rows while the user picks a scope.
    const level = ref('models');
    // Which provider's entries the list shows; 'all' groups them by provider.
    const providerId = ref(ALL_PROVIDERS);
    const query = ref('');

    const isBuiltin = (id) => !isCustomProvider(id);
    const nameOf = (id) => (addedProviderOptions.value.find(provider => provider.id === id) || {}).name || id;

    // Added providers that can offer at least one enabled entry, in list order.
    const providers = computed(() => {
        const counts = {};
        listPoolModels(settings).forEach((entry) => {
            counts[entry.providerId] = (counts[entry.providerId] || 0) + 1;
        });
        return addedProviderOptions.value
            .filter(provider => counts[provider.id])
            .map(provider => ({
                id: provider.id,
                name: provider.name,
                builtin: isBuiltin(provider.id),
                count: counts[provider.id]
            }));
    });
    const totalCount = computed(() => providers.value.reduce((sum, provider) => sum + provider.count, 0));

    // The model list: pool order within a provider, providers in list order.
    // The search matches ids and aliases.
    const groups = computed(() => {
        const search = String(query.value || '').trim().toLowerCase();
        const matches = entry => !search
            || entry.id.toLowerCase().includes(search)
            || String(entry.alias || '').toLowerCase().includes(search);
        const byProvider = new Map();
        listPoolModels(settings).filter(matches).forEach((entry) => {
            if (!byProvider.has(entry.providerId)) byProvider.set(entry.providerId, []);
            byProvider.get(entry.providerId).push({ ...entry, label: poolEntryLabel(entry) });
        });
        // Providers in list order (the level-1 rows' order); a provider whose
        // entries all fell to the search drops out.
        const order = providerId.value === ALL_PROVIDERS
            ? providers.value.map(provider => provider.id)
            : [providerId.value];
        return order.filter(id => byProvider.has(id)).map(id => ({
            providerId: id,
            name: nameOf(id),
            builtin: isBuiltin(id),
            models: byProvider.get(id)
        }));
    });
    const groupCount = computed(() => groups.value.reduce((sum, group) => sum + group.models.length, 0));

    // The tier-1 row: the provider whose entries are listed.
    const activeProvider = computed(() => {
        if (providerId.value === ALL_PROVIDERS) {
            return { id: ALL_PROVIDERS, name: '全部模型', builtin: true, count: totalCount.value };
        }
        return providers.value.find(provider => provider.id === providerId.value) || {
            id: providerId.value,
            name: nameOf(providerId.value),
            builtin: isBuiltin(providerId.value),
            count: 0
        };
    });

    const isCurrent = (id, modelId) => settings.chatProviderId === id && settings.model === modelId;

    const pick = (id, modelId) => selectChatModel(id, modelId);
    const showProviders = () => { level.value = 'providers'; };
    const showModels = (id) => {
        providerId.value = id || ALL_PROVIDERS;
        level.value = 'models';
        query.value = '';
    };
    // Every opening lands on the model list with an empty search; the
    // provider scope sticks between openings.
    watch(open, (isOpen) => {
        if (isOpen) level.value = 'models';
        query.value = '';
    });
    const manageModels = () => {
        open.value = false;
        manage();
    };

    return {
        open,
        level,
        providerId,
        query,
        providers,
        totalCount,
        groups,
        groupCount,
        activeProvider,
        isCurrent,
        pick,
        showProviders,
        showModels,
        effort: reasoningEffortSlider,
        effortLabel: reasoningEffortLabel,
        manage: manageModels
    };
}
