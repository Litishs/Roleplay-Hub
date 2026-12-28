// useTokenUsage — token usage history: the records, their persistence queue,
// the cache-outcome downgrade hook and the derived views the usage panel and
// the latest-usage bar read.
//
// Arch slimming C3: the moved code is byte-identical to the app.mjs originals
// except for the deps destructuring at the top, the one-indent-level shift and
// the db guard in saveTokenUsageHistoryNow (read through getDb(), because the
// handle is still null when this composable is created).
//
// Pattern contract (deps-injecting logic factory, see useMessageSender.mjs):
// app.mjs calls it once per setup(), after confirmAction (its last dep) and
// before the composables that receive recordApiUsage / tokenUsageHistory.
// Contract locks: tests/use-token-usage.test.mjs, tests/composable-free-variables.test.mjs.

import { ref, computed, watch } from 'vue';
import { normalizeApiUsage, generateUUID, getTokenUsageCategory } from '../modules/utils.mjs';
import { ensureCacheAdaptiveState, recordCacheOutcome, shouldDowngrade, resetProviderStreak, markDowngradeNoticed, CACHE_DOWNGRADE_STREAK } from '../modules/cache-adaptive-tier.mjs';
import { applyDetailTier, DETAIL_TIER_LABELS } from '../modules/memory-detail-levels.mjs';
import { tokenUsageTimeRanges, tokenUsageTimeFilterOptions } from '../modules/token-usage-format.mjs';

export function useTokenUsage({ currentCharacter, settings, memorySettings, LIST_PAGE_SIZE, cloneForStorage, getDb, initDB, setStoredValue, showToast, confirmAction, getScopeId }) {
    // --- history state and filter controls ---
    const tokenUsageHistory = ref([]);
    const tokenUsagePage = ref(1);
    const tokenUsageFilter = ref('all');
    const tokenUsageTimeFilter = ref('all');
    const showTokenUsageTimeFilter = ref(false);
    const tokenUsageTimeFilterLabel = computed(() => (
        tokenUsageTimeFilterOptions.find(option => option.value === tokenUsageTimeFilter.value)?.label || '全部'
    ));
    // --- persistence and recording ---
    let tokenUsageSaveQueue = Promise.resolve();
    const saveTokenUsageHistoryNow = () => {
        const snapshot = cloneForStorage(tokenUsageHistory.value);
        const saveTask = async () => {
            if (!getDb()) await initDB();
            await setStoredValue('token_usage_history', snapshot, { clone: false });
        };
        tokenUsageSaveQueue = tokenUsageSaveQueue.then(saveTask, saveTask);
        return tokenUsageSaveQueue;
    };
    const recordApiUsage = (usage, meta = {}) => {
        const normalized = normalizeApiUsage(usage);
        // 2026-12-28 (用量信息 bar): the record belongs to the conversation
        // that was open when the request flew (character uuid, or the branch
        // scope id), and a chat reply records its streaming speed from the
        // sender's durationMs so the composer can show tok/s.
        const durationMs = Number(meta.durationMs);
        const tokensPerSecond = Number.isFinite(durationMs) && durationMs > 0
            && Number.isFinite(normalized.outputTokens) && normalized.outputTokens > 0
            ? Math.round((normalized.outputTokens / (durationMs / 1000)) * 10) / 10
            : null;
        tokenUsageHistory.value.unshift({
            id: generateUUID(),
            timestamp: Date.now(),
            type: meta.type || 'chat',
            model: String(meta.model || ''),
            detail: String(meta.detail || ''),
            characterName: currentCharacter.value?.name || '',
            scopeId: String(meta.scopeId || (typeof getScopeId === 'function' ? getScopeId() || '' : '')),
            tokensPerSecond,
            ...normalized
        });
        // M5-D2: fold the request's cache outcome into the per-provider
        // streak. Only chat-type calls with a provider id count; a full
        // zero-hit streak downgrades the detail tier one step and tells
        // the user with a one-tap restore. Toast/state functions are
        // declared later in setup() but only run at request time.
        if ((meta.type === 'chat') && meta.providerId) {
            const adaptiveState = ensureCacheAdaptiveState(settings);
            if (recordCacheOutcome(adaptiveState, meta.providerId, normalized) === 'miss') {
                const downgradeTier = shouldDowngrade(adaptiveState, meta.providerId, memorySettings.detailLevel);
                if (downgradeTier) {
                    const previousTier = memorySettings.detailLevel;
                    applyDetailTier(memorySettings, downgradeTier);
                    resetProviderStreak(adaptiveState, meta.providerId);
                    markDowngradeNoticed(adaptiveState);
                    showToast(
                        `当前供应商连续 ${CACHE_DOWNGRADE_STREAK} 次未命中提示缓存，已自动降到「${DETAIL_TIER_LABELS[downgradeTier].name}」档以节省开销`,
                        'info',
                        8000,
                        {
                            label: '改回上一档',
                            run: () => {
                                applyDetailTier(memorySettings, previousTier);
                                resetProviderStreak(adaptiveState, meta.providerId);
                            }
                        }
                    );
                }
            }
        }
        saveTokenUsageHistoryNow().catch(error => console.error('Token usage history save failed:', error));
    };
    // --- derived views for the usage panel and the latest-usage bar ---
    // Inline control panel "latest usage" bar: most recent main-chat request
    // (tool continuations, summary/embedding/ui-template records excluded).
    const latestMainTokenUsage = computed(() => (
        tokenUsageHistory.value.find(entry => entry.type === 'chat') || null
    ));
    const filteredTokenUsageHistory = computed(() => {
        const timeRange = tokenUsageTimeRanges[tokenUsageTimeFilter.value];
        const cutoff = timeRange ? Date.now() - timeRange : 0;
        return tokenUsageHistory.value.filter(record => {
            const matchesType = tokenUsageFilter.value === 'all'
                || getTokenUsageCategory(record.type) === tokenUsageFilter.value;
            if (!matchesType || !timeRange) return matchesType;
            const timestamp = Number(record.timestamp);
            return Number.isFinite(timestamp) && timestamp >= cutoff;
        });
    });
    const tokenUsageStats = computed(() => filteredTokenUsageHistory.value.reduce((stats, record) => {
        ['inputTokens', 'outputTokens', 'cacheReadTokens'].forEach(key => {
            if (!Number.isFinite(record[key])) return;
            stats[key] += record[key];
            stats[`${key}Reports`]++;
        });
        return stats;
    }, {
        inputTokens: 0,
        inputTokensReports: 0,
        outputTokens: 0,
        outputTokensReports: 0,
        cacheReadTokens: 0,
        cacheReadTokensReports: 0
    }));
    const tokenUsagePageCount = computed(() => Math.max(1, Math.ceil(filteredTokenUsageHistory.value.length / LIST_PAGE_SIZE)));
    const displayedTokenUsageHistory = computed(() => {
        const start = (tokenUsagePage.value - 1) * LIST_PAGE_SIZE;
        return filteredTokenUsageHistory.value.slice(start, start + LIST_PAGE_SIZE);
    });
    watch([tokenUsageFilter, tokenUsageTimeFilter], () => { tokenUsagePage.value = 1; });
    watch(tokenUsagePageCount, pageCount => { tokenUsagePage.value = Math.min(tokenUsagePage.value, pageCount); });
    const clearTokenUsageHistory = () => {
        confirmAction('确定要清空全部 Token 用量记录吗？此操作无法撤销。', async () => {
            tokenUsageHistory.value = [];
            tokenUsagePage.value = 1;
            await saveTokenUsageHistoryNow();
            showToast('Token 用量记录已清空', 'success');
        });
    };

    return {
        tokenUsageHistory, tokenUsagePage, tokenUsageFilter, tokenUsageTimeFilter, showTokenUsageTimeFilter,
        tokenUsageTimeFilterLabel, latestMainTokenUsage, saveTokenUsageHistoryNow, recordApiUsage,
        filteredTokenUsageHistory, tokenUsageStats, tokenUsagePageCount, displayedTokenUsageHistory,
        clearTokenUsageHistory,
        // The queue is reassigned on every save: a getter hands the background
        // flush the newest promise, not the one that existed at creation.
        getTokenUsageSaveQueue: () => tokenUsageSaveQueue
    };
}
