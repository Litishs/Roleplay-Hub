// useProviderPane — the provider list / provider detail pane of the
// API 连接与服务 page (2026-12-26 model pool).
//
// One state serves three layouts: phones drill from the provider list into
// one provider's detail, md+ shows list and detail side by side, and every
// editing surface (添加供应商 / 添加模型 / 编辑模型 / 重命名) is a sheet.
// app.mjs creates it once next to the other provider glue and exposes it as
// a reactive object, so ApiConfigPage.vue and its two children read it
// without injecting appContext. Domain objects in, like useModelPool; the
// pure pool rules stay in modules/model-pool.mjs.
import { computed, ref, watch } from 'vue';
import { formatBalance, isBalanceStale } from '../modules/provider-balance.mjs';
import { modelWindowCacheKey } from '../modules/model-context-window.mjs';
import { resolveContextCapacity, validateCapacityK, tokensToK } from '../modules/context-capacity.mjs';
import { useModelPool } from './useModelPool.mjs';

// Tailwind's md breakpoint, the same line isDesktopSidebarViewport draws.
const WIDE_QUERY = '(min-width: 768px)';

// poolEntryUses speaks in service ids; the model rows show them as words.
const USE_LABELS = { chat: '对话中', vision: '识图', memory: '记忆' };

const normalize = (value) => String(value || '').trim().toLowerCase();

const formatWindow = (tokens) => {
    const value = Number(tokens);
    if (!Number.isFinite(value) || value <= 0) return '';
    return value >= 1000000 ? `${Math.round(value / 100000) / 10}M` : `${Math.round(value / 1000)}k`;
};

const hostOf = (url) => {
    try {
        return new URL(String(url || '')).host;
    } catch {
        return '';
    }
};

export function useProviderPane({
    settings, memorySettings, apiConfigState, providerConfig, showToast, fetchModelsForProvider, openModelSelector
}) {
    const {
        apiStatus, apiLatency, apiKeyVisible, toggleApiKeyVisibility, providerBalances, modelsLoading,
        addedProviderOptions, unaddedBuiltinProviderOptions, isCustomApiProviderId
    } = apiConfigState;
    const {
        selectedApiProviderId, selectApiProvider, addProvider, addCustomProvider, renameProvider,
        removeProvider, checkApiStatus, syncApiKeyInput, pasteApiKeyFromClipboard
    } = providerConfig;
    const {
        visionBindingLabel, memoryBindingLabel, poolEntryRows, catalogModels,
        togglePoolEntry, addPoolModel, removePoolModel, setPoolAlias, setPoolVision
    } = useModelPool({ settings, memorySettings, apiConfigState, showToast, providerConfig });

    // --- Viewport ---
    // The list ⇄ detail drill-in only exists below md; from md up both stay
    // on screen and the back key never treats the detail as an overlay.
    const wideQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(WIDE_QUERY)
        : null;
    const isWide = ref(Boolean(wideQuery && wideQuery.matches));
    if (wideQuery && typeof wideQuery.addEventListener === 'function') {
        wideQuery.addEventListener('change', (event) => { isWide.value = event.matches; });
    }

    // --- Layout state ---
    const detailOpen = ref(false);
    const sheet = ref('');
    const menu = ref(null);
    const addQuery = ref('');
    const manualDraft = ref('');
    const focusManual = ref(false);
    const editModelId = ref('');
    const aliasDraft = ref('');
    const renameTarget = ref(null);
    const renameDraft = ref('');
    let armTimer = 0;

    // --- Read models ---
    const balanceLine = (providerId) => {
        if (!settings.providerBalanceQueryEnabled) return '';
        const entry = providerBalances[providerId];
        if (!entry || entry.status !== 'ok') return '';
        const text = formatBalance(entry);
        return text && text !== '—' ? `余额 ${text}` : '';
    };
    // The live probe belongs to the browsed provider alone; every other row
    // carries a neutral dot and lets its sub-line do the talking. A provider
    // without a key never shows a probe colour: checkApiStatus reports the
    // missing key as an error, which would read as a broken connection.
    const browsedHasKey = computed(() => Boolean(String(settings.apiProviderKeys?.[selectedApiProviderId.value] || '').trim()));
    const status = computed(() => {
        if (!browsedHasKey.value) return { dot: 'off', text: '未配置 Key', checked: false };
        const state = apiStatus.value;
        if (state === 'connected') return { dot: 'ok', text: `已连接 · ${apiLatency.value} ms`, checked: true };
        if (state === 'checking') return { dot: 'check', text: '检测中…', checked: true };
        if (state === 'error') return { dot: 'err', text: '连接失败', checked: true };
        return { dot: 'off', text: '未检测', checked: false };
    });
    const describeRow = (provider) => {
        const id = provider.id;
        const entries = poolEntryRows(id);
        const hasKey = Boolean(String(settings.apiProviderKeys?.[id] || '').trim());
        const enabledCount = entries.filter(entry => entry.on).length;
        const balance = balanceLine(id);
        const counts = entries.length === 0
            ? (hasKey ? '还没有模型' : '')
            : enabledCount === entries.length
                ? `${enabledCount} 个模型`
                : `已启用 ${enabledCount} / ${entries.length} 个模型`;
        const parts = [hasKey ? '' : '未配置 Key', counts, balance].filter(Boolean);
        return {
            provider,
            id,
            name: provider.name,
            builtin: !isCustomApiProviderId(id),
            hasKey,
            modelCount: entries.length,
            enabledCount,
            sub: parts.join(' · '),
            dot: id === selectedApiProviderId.value ? status.value.dot : 'off'
        };
    };
    const rows = computed(() => addedProviderOptions.value.map(describeRow));
    const detail = computed(() => rows.value.find(row => row.id === selectedApiProviderId.value) || null);
    const detailBalance = computed(() => {
        const row = detail.value;
        if (!row) return '';
        const entry = providerBalances[row.id];
        const line = balanceLine(row.id);
        if (!line) return entry && entry.status === 'exhausted' ? '余额不足' : '';
        return isBalanceStale(entry) ? `${line} · 数据已过期` : line;
    });
    const modelRows = computed(() => poolEntryRows(selectedApiProviderId.value).map(entry => ({
        ...entry,
        uses: entry.uses.map(use => USE_LABELS[use] || use),
        contextWindow: formatWindow(settings.modelContextWindows?.[modelWindowCacheKey(selectedApiProviderId.value, entry.id)]?.contextWindow)
    })));
    const addRows = computed(() => unaddedBuiltinProviderOptions.value.map(provider => ({
        id: provider.id,
        name: provider.name,
        icon: provider.icon || '',
        sub: hostOf(provider.apiUrl)
    })));

    // --- List ⇄ detail ---
    const onRowTap = (row) => {
        selectApiProvider(row.provider);
        detailOpen.value = true;
    };
    // The fixed 自定义 slot is part of the manual-URL flow and stays.
    const closeDetail = () => { detailOpen.value = false; };

    // --- Sheets ---
    const openSheet = (name) => { sheet.value = name; };
    const closeSheet = () => { sheet.value = ''; };
    const openAddProvider = () => openSheet('addProvider');
    // A new provider lands in its detail straight away: the next thing to do
    // is paste a key.
    const afterAdd = () => {
        closeSheet();
        detailOpen.value = true;
    };
    const addBuiltin = (row) => { addProvider(row.id); afterAdd(); };
    const addCustom = () => { addCustomProvider(); afterAdd(); };

    // Opening the "add model" sheet refreshes the /models cache for this
    // provider in the background; the pool itself never waits on it.
    const openAddModel = (options = {}) => {
        addQuery.value = '';
        focusManual.value = options.focusManual === true;
        openSheet('addModel');
        fetchModelsForProvider(selectedApiProviderId.value, { isManual: false });
    };
    const refreshCatalog = () => fetchModelsForProvider(selectedApiProviderId.value, { isManual: true });
    const pooledRows = computed(() => {
        const query = normalize(addQuery.value);
        return modelRows.value.filter(row => !query
            || row.id.toLowerCase().includes(query)
            || String(row.alias || '').toLowerCase().includes(query));
    });
    const catalogRows = computed(() => {
        const query = normalize(addQuery.value);
        const pooled = new Set(poolEntryRows(selectedApiProviderId.value).map(entry => entry.id));
        const rowsSeen = new Set();
        const list = [];
        catalogModels(selectedApiProviderId.value).forEach((model) => {
            const id = String(model?.id || '').trim();
            if (!id || pooled.has(id) || rowsSeen.has(id)) return;
            if (query && !id.toLowerCase().includes(query)) return;
            rowsSeen.add(id);
            list.push({ id });
        });
        return list;
    });
    const addEmpty = computed(() => pooledRows.value.length === 0 && catalogRows.value.length === 0);
    const catalogFetched = computed(() => catalogModels(selectedApiProviderId.value).length > 0);
    const toggleCatalog = (modelId) => {
        const providerId = selectedApiProviderId.value;
        if (poolEntryRows(providerId).some(entry => entry.id === modelId)) removePoolModel(providerId, modelId);
        else addPoolModel(providerId, modelId);
    };
    const submitManual = () => {
        if (addPoolModel(selectedApiProviderId.value, manualDraft.value)) manualDraft.value = '';
    };

    const editingModel = computed(() => modelRows.value.find(row => row.id === editModelId.value) || null);
    // Capacity editor (plan v2 §3.1): the pool entry editor is the SINGLE
    // place a per-model capacity override can be written. The draft holds K
    // (empty = no override); 恢复自动 deletes the override entry.
    const capacityDraft = ref('');
    const capacityError = ref('');
    const editingCapacityKey = computed(() => modelWindowCacheKey(selectedApiProviderId.value, editModelId.value));
    const editingCapacity = computed(() => resolveContextCapacity({
        overrides: settings.modelContextCapacityOverrides,
        windows: settings.modelContextWindows,
        providerId: selectedApiProviderId.value,
        model: editModelId.value
    }));
    const editingHasOverride = computed(() => {
        const overrides = /** @type {Record<string, unknown> | undefined} */ (settings.modelContextCapacityOverrides);
        const manual = Number(overrides?.[editingCapacityKey.value]);
        return Number.isFinite(manual) && manual > 0;
    });
    const CAPACITY_SOURCE_LABELS = { manual: '手动', auto: '自动探测', default: '默认 256K' };
    const editingCapacityLabel = computed(() =>
        `${tokensToK(editingCapacity.value.tokens)}K · ${CAPACITY_SOURCE_LABELS[editingCapacity.value.source] || editingCapacity.value.source}`);
    const openEdit = (modelId) => {
        const row = modelRows.value.find(item => item.id === modelId);
        if (!row) return;
        editModelId.value = modelId;
        aliasDraft.value = row.alias || '';
        const overrides = /** @type {Record<string, unknown> | undefined} */ (settings.modelContextCapacityOverrides);
        const manual = Number(overrides?.[modelWindowCacheKey(selectedApiProviderId.value, modelId)]);
        capacityDraft.value = Number.isFinite(manual) && manual > 0 ? String(tokensToK(manual)) : '';
        capacityError.value = '';
        openSheet('editModel');
    };
    const saveCapacity = () => {
        const draft = capacityDraft.value.trim();
        if (!settings.modelContextCapacityOverrides || typeof settings.modelContextCapacityOverrides !== 'object') {
            settings.modelContextCapacityOverrides = {};
        }
        if (!draft) {
            delete settings.modelContextCapacityOverrides[editingCapacityKey.value];
            capacityError.value = '';
            closeSheet();
            return;
        }
        const verdict = validateCapacityK(draft);
        if (!verdict.ok) {
            capacityError.value = verdict.error;
            return;
        }
        settings.modelContextCapacityOverrides[editingCapacityKey.value] = verdict.tokens;
        capacityError.value = '';
        closeSheet();
    };
    const clearCapacityOverride = () => {
        if (settings.modelContextCapacityOverrides && typeof settings.modelContextCapacityOverrides === 'object') {
            delete settings.modelContextCapacityOverrides[editingCapacityKey.value];
        }
        capacityDraft.value = '';
        capacityError.value = '';
    };
    // 当前聊天模型容量行（2026-12-29 维护者改版）：行内直接输入（单位 K）。
    // 草稿默认填自动探测值，探测不出按默认 256K；清空 = 回到自动。
    // 来源徽标（自动探测/手动）按裁决去掉，小字改为当前聊天模型名。
    const currentChatCapacityLabel = computed(() => {
        const capacity = resolveContextCapacity({
            overrides: settings.modelContextCapacityOverrides,
            windows: settings.modelContextWindows,
            providerId: String(settings.chatProviderId || settings.apiProviderId || ''),
            model: settings.model
        });
        const sourceLabel = CAPACITY_SOURCE_LABELS[capacity.source] || capacity.source;
        return settings.model ? `${tokensToK(capacity.tokens)}K · ${sourceLabel}` : '—';
    });
    const chatCapacityKey = computed(() => modelWindowCacheKey(String(settings.chatProviderId || settings.apiProviderId || ''), String(settings.model || '')));
    const currentChatModelName = computed(() => String(settings.model || ''));
    const chatCapacityDraft = ref('');
    const syncChatCapacityDraft = () => {
        const overrides = settings.modelContextCapacityOverrides;
        const manual = Number(overrides?.[chatCapacityKey.value]);
        if (Number.isFinite(manual) && manual > 0) {
            chatCapacityDraft.value = String(tokensToK(manual));
            return;
        }
        const capacity = resolveContextCapacity({
            overrides: settings.modelContextCapacityOverrides,
            windows: settings.modelContextWindows,
            providerId: String(settings.chatProviderId || settings.apiProviderId || ''),
            model: settings.model
        });
        chatCapacityDraft.value = String(Math.max(1, Math.round(capacity.tokens / 1024)));
    };
    syncChatCapacityDraft();
    watch(() => `${chatCapacityKey.value}|${JSON.stringify(settings.modelContextCapacityOverrides || {})}`, syncChatCapacityDraft);
    const onChatCapacityInput = (event) => {
        chatCapacityDraft.value = event.target.value;
    };
    const saveChatCapacity = () => {
        const draft = chatCapacityDraft.value.trim();
        if (!settings.modelContextCapacityOverrides || typeof settings.modelContextCapacityOverrides !== 'object') {
            settings.modelContextCapacityOverrides = {};
        }
        if (!draft) {
            delete settings.modelContextCapacityOverrides[chatCapacityKey.value];
            syncChatCapacityDraft();
            return;
        }
        const verdict = validateCapacityK(draft);
        if (!verdict.ok) {
            showToast(verdict.error, 'error');
            syncChatCapacityDraft();
            return;
        }
        settings.modelContextCapacityOverrides[chatCapacityKey.value] = verdict.tokens;
    };
    const saveAlias = () => {
        if (setPoolAlias(selectedApiProviderId.value, editModelId.value, aliasDraft.value)) closeSheet();
    };
    const toggleEditingVision = () => {
        setPoolVision(selectedApiProviderId.value, editModelId.value, !(editingModel.value && editingModel.value.vision));
    };
    const removeEditingModel = () => {
        removePoolModel(selectedApiProviderId.value, editModelId.value);
        closeSheet();
    };

    // --- Provider menu (long-press / right-click): 重命名 + 移除 ---
    const openMenu = (row, x, y) => {
        const width = typeof window !== 'undefined' ? window.innerWidth : 360;
        const height = typeof window !== 'undefined' ? window.innerHeight : 640;
        const maxX = width - 150;
        const maxY = height - 110;
        const pressX = Number(x) || 0;
        const pressY = Number(y) || 0;
        if (armTimer) { clearTimeout(armTimer); armTimer = 0; }
        // Continuity spec pattern f: the menu grows out of the press point.
        // When the clamp pulled it away from the press, the growth origin
        // flips to the clamped edge instead.
        menu.value = {
            id: row.id,
            name: row.name,
            removable: row.id !== 'custom',
            // Removing a provider deletes its key and its pool entries; the
            // armed state spells that out before the second tap.
            wipes: row.hasKey || row.modelCount > 0,
            modelCount: row.modelCount,
            x: Math.max(8, Math.min(pressX, maxX)),
            y: Math.max(8, Math.min(pressY, maxY)),
            flipX: pressX > maxX,
            flipY: pressY > maxY,
            armed: false
        };
    };
    const closeMenu = () => {
        if (armTimer) { clearTimeout(armTimer); armTimer = 0; }
        menu.value = null;
    };
    const menuRename = () => {
        const row = rows.value.find(item => item.id === menu.value?.id);
        closeMenu();
        if (!row) return;
        renameTarget.value = { id: row.id, name: row.name };
        renameDraft.value = row.name;
        openSheet('rename');
    };
    const menuRemove = () => {
        const current = menu.value;
        if (!current) return;
        if (!current.armed) {
            menu.value = { ...current, armed: true };
            armTimer = setTimeout(() => {
                if (menu.value) menu.value = { ...menu.value, armed: false };
            }, 3500);
            return;
        }
        closeMenu();
        removeProvider(current.id);
        // A phone was looking at the removed provider: back to the list.
        detailOpen.value = false;
    };
    const saveRename = () => {
        const target = renameTarget.value;
        if (target && renameProvider(target.id, renameDraft.value)) closeSheet();
    };

    // --- Service bindings ---
    const openBinding = (target) => openModelSelector(target);
    const recheck = () => { checkApiStatus(); };

    // --- Back key ---
    // Sheets and the menu stack above the drill-in view: one press peels
    // one layer (registered through modules/page-overlay.mjs).
    const overlayOpen = () => Boolean(menu.value) || Boolean(sheet.value) || (!isWide.value && detailOpen.value);
    const closeOverlay = () => {
        if (menu.value) { closeMenu(); return; }
        if (sheet.value) { closeSheet(); return; }
        detailOpen.value = false;
    };

    return {
        settings,
        isWide,
        detailOpen,
        sheet,
        menu,
        rows,
        detail,
        detailBalance,
        status,
        modelRows,
        addRows,
        addQuery,
        manualDraft,
        focusManual,
        pooledRows,
        catalogRows,
        addEmpty,
        catalogFetched,
        modelsLoading,
        editModelId,
        editingModel,
        aliasDraft,
        capacityDraft,
        capacityError,
        editingCapacityLabel,
        editingHasOverride,
        saveCapacity,
        clearCapacityOverride,
        currentChatCapacityLabel,
        currentChatModelName,
        chatCapacityDraft,
        onChatCapacityInput,
        saveChatCapacity,
        renameTarget,
        renameDraft,
        visionBindingLabel,
        memoryBindingLabel,
        apiKeyVisible,
        toggleApiKeyVisibility,
        syncApiKeyInput,
        pasteApiKeyFromClipboard,
        onRowTap,
        closeDetail,
        closeSheet,
        openAddProvider,
        addBuiltin,
        addCustom,
        openAddModel,
        refreshCatalog,
        toggleCatalog,
        submitManual,
        openEdit,
        saveAlias,
        toggleEditingVision,
        removeEditingModel,
        togglePoolEntry,
        openMenu,
        closeMenu,
        menuRename,
        menuRemove,
        saveRename,
        openBinding,
        recheck,
        overlayOpen,
        closeOverlay
    };
}
