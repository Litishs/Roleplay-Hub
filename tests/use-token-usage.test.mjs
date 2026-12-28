// Runtime (ESM import) tests for src/composables/useTokenUsage.mjs.
// The composable moved out of app.mjs in architecture slimming C3 (step 2).
// Dependencies are mutable refs / plain objects and recording fakes; the
// cache-outcome downgrade runs against the real cache-adaptive-tier and
// memory-detail-levels modules. Time-window records sit minutes away from
// their boundary so no assertion depends on the moment the suite runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isRef, nextTick, ref } from 'vue';
import { useTokenUsage } from '../src/composables/useTokenUsage.mjs';
import { normalizeApiUsage } from '../src/modules/utils.mjs';
import { CACHE_DOWNGRADE_STREAK } from '../src/modules/cache-adaptive-tier.mjs';
import { applyDetailTier, DETAIL_TIERS } from '../src/modules/memory-detail-levels.mjs';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A usage report the provider sent with a zero / non-zero cache read count.
const miss = (promptTokens) => ({ prompt_tokens: promptTokens, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } });
const hit = (promptTokens) => ({ prompt_tokens: promptTokens, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 12 } });

const createHarness = ({ listPageSize = 3, db = { name: 'db' } } = {}) => {
    const calls = { storeCalls: 0, stored: [], toasts: [], confirms: [], initDb: 0, clones: [] };
    let handle = db;
    let gate = null;
    let rejectNext = false;
    const currentCharacter = ref({ name: 'Alice' });
    const settings = {};
    const memorySettings = {};
    applyDetailTier(memorySettings, 'standard');
    const usage = useTokenUsage({
        currentCharacter,
        settings,
        memorySettings,
        LIST_PAGE_SIZE: listPageSize,
        cloneForStorage: (value) => { calls.clones.push(value); return JSON.parse(JSON.stringify(value)); },
        getDb: () => handle,
        initDB: async () => { calls.initDb += 1; handle = { name: 'db' }; },
        setStoredValue: async (name, value, options) => {
            calls.storeCalls += 1;
            if (gate) { const wait = gate; gate = null; await wait; }
            if (rejectNext) { rejectNext = false; throw new Error('disk full'); }
            calls.stored.push({ name, value, options });
        },
        showToast: (message, type, duration, action) => { calls.toasts.push({ message, type, duration, action }); },
        confirmAction: (message, callback) => { calls.confirms.push({ message, callback }); },
        getScopeId: () => 'scope-1'
    });
    return {
        usage, calls, currentCharacter, settings, memorySettings,
        holdNextStore: (promise) => { gate = promise; },
        failNextStore: () => { rejectNext = true; }
    };
};

const record = (type, timestamp, counts = {}) => ({
    id: `${type}@${timestamp}`,
    type,
    timestamp,
    model: 'm',
    detail: '',
    characterName: 'Alice',
    ...normalizeApiUsage(counts)
});
const setHistory = (usage, records) => { usage.tokenUsageHistory.value = records; };
const ids = (usage) => usage.filteredTokenUsageHistory.value.map((entry) => entry.id);
const streakOf = (h, providerId) => h.settings.cacheAdaptiveState?.streakByProvider?.[providerId] ?? 0;

// --- initial state, return surface and wiring ---

test('the history and its controls start empty and unfiltered', () => {
    const { usage } = createHarness();
    assert.deepEqual(usage.tokenUsageHistory.value, []);
    assert.equal(usage.tokenUsagePage.value, 1);
    assert.equal(usage.tokenUsageFilter.value, 'all');
    assert.equal(usage.tokenUsageTimeFilter.value, 'all');
    assert.equal(usage.showTokenUsageTimeFilter.value, false);
});

test('useTokenUsage returns the fourteen public members plus the save queue getter', () => {
    const { usage } = createHarness();
    assert.deepEqual(Object.keys(usage).sort(), [
        'tokenUsageHistory', 'tokenUsagePage', 'tokenUsageFilter', 'tokenUsageTimeFilter', 'showTokenUsageTimeFilter',
        'tokenUsageTimeFilterLabel', 'latestMainTokenUsage', 'recordApiUsage',
        'filteredTokenUsageHistory', 'tokenUsageStats', 'tokenUsagePageCount', 'displayedTokenUsageHistory',
        'clearTokenUsageHistory', 'saveTokenUsageHistoryNow', 'getTokenUsageSaveQueue'
    ].sort());
    assert.ok(isRef(usage.tokenUsageHistory));
    assert.ok(isRef(usage.latestMainTokenUsage));
    assert.equal(typeof usage.recordApiUsage, 'function');
    assert.equal(typeof usage.getTokenUsageSaveQueue, 'function');
});

test('app.mjs wires useTokenUsage once, after confirmAction and before its consumers', async () => {
    const app = await readFile(new URL('../src/modules/app.mjs', import.meta.url), 'utf8');
    const call = '} = useTokenUsage({ currentCharacter, settings, memorySettings, LIST_PAGE_SIZE, cloneForStorage, getDb: () => db, initDB, setStoredValue, showToast, confirmAction, getScopeId: () => getCurrentChatStorageScopeId() });';
    assert.equal(app.split(call).length - 1, 1, 'exactly one call site');
    const at = app.indexOf(call);
    assert.ok(app.indexOf('const confirmAction = ') < at, 'confirmAction is declared before the call');
    for (const consumer of ['= useUiTemplatePipeline({', '= useMessageSender({', '= useDataLoader({']) {
        assert.ok(at < app.indexOf(consumer), `${consumer} is wired after useTokenUsage`);
    }
    // The reassignable queue stays inside the composable; the flush waits through the getter.
    assert.doesNotMatch(app, /\blet tokenUsageSaveQueue\b/);
    assert.match(app, /tasks\.push\(getTokenUsageSaveQueue\(\)/);
});

// --- recordApiUsage ---

test('recordApiUsage unshifts a normalized record and saves a cloned snapshot', async () => {
    const h = createHarness({ db: null });
    h.usage.recordApiUsage({ prompt_tokens: 10, completion_tokens: 5 }, { type: 'ui_template', model: 'gpt-x', detail: 'panel' });
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.usage.tokenUsageHistory.value.length, 1);
    const [entry] = h.usage.tokenUsageHistory.value;
    assert.equal(typeof entry.id, 'string');
    assert.ok(entry.id.length > 0);
    assert.ok(Math.abs(entry.timestamp - Date.now()) < MINUTE);
    assert.equal(entry.type, 'ui_template');
    assert.equal(entry.model, 'gpt-x');
    assert.equal(entry.detail, 'panel');
    assert.equal(entry.characterName, 'Alice');
    // 2026-12-28: the record carries its conversation scope so the 用量信息
    // bar can sum one session; a non-chat record has no speed.
    assert.equal(entry.scopeId, 'scope-1');
    assert.equal(entry.tokensPerSecond, null);
    assert.deepEqual(
        { inputTokens: entry.inputTokens, outputTokens: entry.outputTokens, totalTokens: entry.totalTokens, reported: entry.reported },
        { inputTokens: 10, outputTokens: 5, totalTokens: 15, reported: true }
    );
    // No database handle yet: the save opened it first.
    assert.equal(h.calls.initDb, 1);
    assert.equal(h.calls.stored.length, 1);
    assert.equal(h.calls.stored[0].name, 'token_usage_history');
    assert.deepEqual(h.calls.stored[0].options, { clone: false });
    // The clone was requested with the live history array, at save time.
    assert.equal(h.calls.clones[0], h.usage.tokenUsageHistory.value);
    assert.notEqual(h.calls.stored[0].value, h.usage.tokenUsageHistory.value, 'the stored value is the clone, not the live array');
    assert.deepEqual(h.calls.stored[0].value, [entry]);
});

test('recordApiUsage records chat streaming speed from durationMs', async () => {
    const h = createHarness();
    h.usage.recordApiUsage({ prompt_tokens: 100, completion_tokens: 50 }, { type: 'chat', model: 'm', durationMs: 1000 });
    h.usage.recordApiUsage({ prompt_tokens: 100, completion_tokens: 5 }, { type: 'chat', model: 'm', durationMs: 500 });
    h.usage.recordApiUsage({ prompt_tokens: 100, completion_tokens: 50 }, { type: 'chat', model: 'm' });
    h.usage.recordApiUsage({ prompt_tokens: 100, completion_tokens: 0 }, { type: 'chat', model: 'm', durationMs: 2000 });
    await h.usage.getTokenUsageSaveQueue();
    const [zeroOut, noDuration, fast, slow] = h.usage.tokenUsageHistory.value;
    assert.equal(slow.tokensPerSecond, 50, '50 output tokens in one second');
    assert.equal(fast.tokensPerSecond, 10);
    assert.equal(noDuration.tokensPerSecond, null, 'a record without durationMs has no speed');
    assert.equal(zeroOut.tokensPerSecond, null, 'zero output has no speed');
    // Duration is not persisted as a separate field; only the derived speed is.
    assert.equal('durationMs' in slow, false);
});

test('recordApiUsage defaults to a chat record with blank model and detail, newest first', async () => {
    const h = createHarness();
    h.usage.recordApiUsage({});
    h.currentCharacter.value = null;
    h.usage.recordApiUsage(null, {});
    await h.usage.getTokenUsageSaveQueue();
    const [latest, first] = h.usage.tokenUsageHistory.value;
    assert.equal(first.characterName, 'Alice');
    assert.equal(latest.characterName, '');
    for (const entry of [latest, first]) {
        assert.equal(entry.type, 'chat');
        assert.equal(entry.model, '');
        assert.equal(entry.detail, '');
    }
    assert.equal(latest.inputTokens, null);
    assert.equal(latest.reported, false);
    assert.notEqual(latest.id, first.id);
});

test('each save snapshots the history as it was when the save was requested', async () => {
    const h = createHarness();
    h.usage.recordApiUsage({ prompt_tokens: 1 });
    h.usage.recordApiUsage({ prompt_tokens: 2 });
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.calls.stored.length, 2);
    assert.equal(h.calls.stored[0].value.length, 1);
    assert.equal(h.calls.stored[1].value.length, 2);
});

// --- the save queue ---

test('saves run one after another and the getter yields the newest promise', async () => {
    const h = createHarness();
    let release;
    h.holdNextStore(new Promise((resolve) => { release = resolve; }));
    const first = h.usage.saveTokenUsageHistoryNow();
    assert.equal(h.usage.getTokenUsageSaveQueue(), first);
    const second = h.usage.saveTokenUsageHistoryNow();
    assert.equal(h.usage.getTokenUsageSaveQueue(), second);
    assert.notEqual(first, second);
    await nextTick();
    await nextTick();
    assert.equal(h.calls.storeCalls, 1, 'the second save waits for the first');
    release();
    await Promise.all([first, second]);
    assert.equal(h.calls.storeCalls, 2);
    assert.equal(h.calls.initDb, 0, 'an existing database handle is reused');
});

test('a failed save rejects its own promise but does not block the next save', async () => {
    const h = createHarness();
    h.failNextStore();
    const failing = h.usage.saveTokenUsageHistoryNow();
    const after = h.usage.saveTokenUsageHistoryNow();
    await assert.rejects(failing, /disk full/);
    await after;
    assert.equal(h.calls.storeCalls, 2);
    assert.equal(h.calls.stored.length, 1);
});

// --- derived views ---

test('latestMainTokenUsage is the newest chat record, or null', () => {
    const { usage } = createHarness();
    assert.equal(usage.latestMainTokenUsage.value, null);
    setHistory(usage, [record('summary', 30), record('tool_continuation', 20), record('chat', 10, { prompt_tokens: 3 })]);
    assert.equal(usage.latestMainTokenUsage.value.inputTokens, 3);
    setHistory(usage, [record('summary', 30), record('tool_continuation', 20)]);
    assert.equal(usage.latestMainTokenUsage.value, null);
});

test('filteredTokenUsageHistory routes record types through the shared category mapping', () => {
    const { usage } = createHarness();
    const now = Date.now();
    const all = ['chat', 'tool_continuation', 'summary', 'embedding', 'ui_template', 'something-new'];
    setHistory(usage, all.map((type, index) => record(type, now - index)));
    assert.deepEqual(ids(usage).map((id) => id.split('@')[0]), all);
    usage.tokenUsageFilter.value = 'chat';
    assert.deepEqual(ids(usage).map((id) => id.split('@')[0]), ['chat', 'tool_continuation', 'something-new']);
    usage.tokenUsageFilter.value = 'memory';
    assert.deepEqual(ids(usage).map((id) => id.split('@')[0]), ['summary', 'embedding']);
    usage.tokenUsageFilter.value = 'variables';
    assert.deepEqual(ids(usage).map((id) => id.split('@')[0]), ['ui_template']);
    usage.tokenUsageFilter.value = 'all';
    assert.deepEqual(ids(usage).map((id) => id.split('@')[0]), all);
});

test('filteredTokenUsageHistory keeps records inside the chosen time window', () => {
    const { usage } = createHarness();
    const now = Date.now();
    const inside24 = record('chat', now - DAY + 10 * MINUTE);
    const outside24 = record('chat', now - DAY - 10 * MINUTE);
    const inside7 = record('chat', now - 7 * DAY + HOUR);
    const outside7 = record('chat', now - 7 * DAY - HOUR);
    const inside30 = record('chat', now - 30 * DAY + HOUR);
    const outside30 = record('chat', now - 30 * DAY - HOUR);
    const undated = record('chat', 'not-a-date');
    setHistory(usage, [inside24, outside24, inside7, outside7, inside30, outside30, undated]);
    assert.deepEqual(ids(usage), [inside24, outside24, inside7, outside7, inside30, outside30, undated].map((entry) => entry.id));
    usage.tokenUsageTimeFilter.value = '24h';
    assert.deepEqual(ids(usage), [inside24.id]);
    usage.tokenUsageTimeFilter.value = '7d';
    // A record outside the 24-hour window is still inside the week.
    assert.deepEqual(ids(usage), [inside24.id, outside24.id, inside7.id]);
    usage.tokenUsageTimeFilter.value = '30d';
    assert.deepEqual(ids(usage), [inside24.id, outside24.id, inside7.id, outside7.id, inside30.id]);
    // An unknown window value has no range and behaves like "all".
    usage.tokenUsageTimeFilter.value = 'nope';
    assert.equal(ids(usage).length, 7);
});

test('a record exactly on the window edge counts as inside', () => {
    // The cutoff is computed when the filter runs, so the edge is only exact
    // under a pinned clock.
    const { usage } = createHarness();
    const fixedNow = 1_800_000_000_000;
    const realNow = Date.now;
    Date.now = () => fixedNow;
    try {
        const onTheEdge = record('chat', fixedNow - DAY);
        const oneMsOutside = record('chat', fixedNow - DAY - 1);
        setHistory(usage, [onTheEdge, oneMsOutside]);
        usage.tokenUsageTimeFilter.value = '24h';
        assert.deepEqual(ids(usage), [onTheEdge.id]);
    } finally {
        Date.now = realNow;
    }
});

test('the type and time filters combine', () => {
    const { usage } = createHarness();
    const now = Date.now();
    const recentSummary = record('summary', now - HOUR);
    const recentChat = record('chat', now - 2 * HOUR);
    const oldSummary = record('summary', now - 40 * HOUR);
    setHistory(usage, [recentSummary, recentChat, oldSummary]);
    usage.tokenUsageFilter.value = 'memory';
    usage.tokenUsageTimeFilter.value = '24h';
    assert.deepEqual(ids(usage), [recentSummary.id]);
});

test('tokenUsageStats sums only finite counts and reports how many records carried each', () => {
    const { usage } = createHarness();
    const zero = { inputTokens: 0, inputTokensReports: 0, outputTokens: 0, outputTokensReports: 0, cacheReadTokens: 0, cacheReadTokensReports: 0 };
    assert.deepEqual(usage.tokenUsageStats.value, zero);
    setHistory(usage, [
        record('chat', 1, { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } }),
        record('chat', 2, { prompt_tokens: 7 }),
        { ...record('chat', 3), inputTokens: 'n/a', outputTokens: null, cacheReadTokens: undefined }
    ]);
    assert.deepEqual(usage.tokenUsageStats.value, {
        inputTokens: 17, inputTokensReports: 2, outputTokens: 5, outputTokensReports: 1, cacheReadTokens: 2, cacheReadTokensReports: 1
    });
    // The stats follow the filter.
    usage.tokenUsageFilter.value = 'memory';
    assert.deepEqual(usage.tokenUsageStats.value, zero);
});

test('tokenUsageTimeFilterLabel names the selected window and falls back to 全部', () => {
    const { usage } = createHarness();
    assert.equal(usage.tokenUsageTimeFilterLabel.value, '全部');
    usage.tokenUsageTimeFilter.value = '24h';
    assert.equal(usage.tokenUsageTimeFilterLabel.value, '今天');
    usage.tokenUsageTimeFilter.value = '7d';
    assert.equal(usage.tokenUsageTimeFilterLabel.value, '7天');
    usage.tokenUsageTimeFilter.value = '30d';
    assert.equal(usage.tokenUsageTimeFilterLabel.value, '30天');
    usage.tokenUsageTimeFilter.value = 'nope';
    assert.equal(usage.tokenUsageTimeFilterLabel.value, '全部');
});

// --- paging ---

test('tokenUsagePageCount is at least 1 and the displayed page slices by LIST_PAGE_SIZE', () => {
    const { usage } = createHarness({ listPageSize: 3 });
    assert.equal(usage.tokenUsagePageCount.value, 1);
    assert.deepEqual(usage.displayedTokenUsageHistory.value, []);
    setHistory(usage, [1, 2, 3, 4, 5, 6, 7].map((n) => record('chat', n)));
    assert.equal(usage.tokenUsagePageCount.value, 3);
    const shown = () => usage.displayedTokenUsageHistory.value.map((entry) => entry.id);
    assert.deepEqual(shown(), ['chat@1', 'chat@2', 'chat@3']);
    usage.tokenUsagePage.value = 2;
    assert.deepEqual(shown(), ['chat@4', 'chat@5', 'chat@6']);
    usage.tokenUsagePage.value = 3;
    assert.deepEqual(shown(), ['chat@7']);
});

test('changing a filter sends the page back to 1', async () => {
    const { usage } = createHarness();
    setHistory(usage, [1, 2, 3, 4, 5, 6, 7].map((n) => record('chat', n)));
    usage.tokenUsagePage.value = 3;
    usage.tokenUsageFilter.value = 'chat';
    await nextTick();
    assert.equal(usage.tokenUsagePage.value, 1);
    usage.tokenUsagePage.value = 3;
    usage.tokenUsageTimeFilter.value = '30d';
    await nextTick();
    assert.equal(usage.tokenUsagePage.value, 1);
});

test('the page is clamped when the page count shrinks', async () => {
    const { usage } = createHarness({ listPageSize: 3 });
    setHistory(usage, [1, 2, 3, 4, 5, 6, 7].map((n) => record('chat', n)));
    usage.tokenUsagePage.value = 3;
    setHistory(usage, [1, 2, 3, 4].map((n) => record('chat', n)));
    await nextTick();
    assert.equal(usage.tokenUsagePageCount.value, 2);
    assert.equal(usage.tokenUsagePage.value, 2);
});

// --- clearing ---

test('clearTokenUsageHistory asks first and clears, saves and confirms only after the user agrees', async () => {
    const h = createHarness({ listPageSize: 3 });
    setHistory(h.usage, [1, 2, 3, 4].map((n) => record('chat', n)));
    h.usage.tokenUsagePage.value = 2;
    h.usage.clearTokenUsageHistory();
    assert.equal(h.calls.confirms.length, 1);
    assert.equal(h.calls.confirms[0].message, '确定要清空全部 Token 用量记录吗？此操作无法撤销。');
    // Nothing has changed while the dialog is open.
    assert.equal(h.usage.tokenUsageHistory.value.length, 4);
    assert.equal(h.calls.storeCalls, 0);
    assert.equal(h.calls.toasts.length, 0);
    await h.calls.confirms[0].callback();
    assert.deepEqual(h.usage.tokenUsageHistory.value, []);
    assert.equal(h.usage.tokenUsagePage.value, 1);
    assert.equal(h.calls.stored.length, 1);
    assert.deepEqual(h.calls.stored[0].value, []);
    assert.equal(h.calls.toasts.length, 1);
    assert.equal(h.calls.toasts[0].message, 'Token 用量记录已清空');
    assert.equal(h.calls.toasts[0].type, 'success');
});

test('a dismissed clear dialog leaves the history untouched', () => {
    const h = createHarness();
    setHistory(h.usage, [record('chat', 1), record('chat', 2)]);
    h.usage.clearTokenUsageHistory();
    assert.equal(h.calls.confirms.length, 1);
    assert.equal(h.usage.tokenUsageHistory.value.length, 2);
    assert.equal(h.calls.storeCalls, 0);
    assert.equal(h.calls.toasts.length, 0);
});

// --- the cache-outcome downgrade hook (context steward M5-D2) ---

test('a full run of cache misses on the chat provider downgrades the detail tier one step and offers a restore', async () => {
    const h = createHarness();
    applyDetailTier(h.memorySettings, 'verbose');
    for (let i = 1; i < CACHE_DOWNGRADE_STREAK; i += 1) {
        h.usage.recordApiUsage(miss(100 + i), { type: 'chat', providerId: 'p1' });
        assert.equal(h.memorySettings.detailLevel, 'verbose');
        assert.equal(streakOf(h, 'p1'), i);
    }
    assert.equal(h.calls.toasts.length, 0);
    h.usage.recordApiUsage(miss(104), { type: 'chat', providerId: 'p1' });
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.memorySettings.detailLevel, 'standard');
    assert.equal(h.memorySettings.keepFloors, DETAIL_TIERS.standard.verbatimTurns * 2);
    assert.equal(h.calls.toasts.length, 1);
    const [toast] = h.calls.toasts;
    assert.equal(toast.message, `当前供应商连续 ${CACHE_DOWNGRADE_STREAK} 次未命中提示缓存，已自动降到「标准」档以节省开销`);
    assert.equal(toast.type, 'info');
    assert.equal(toast.duration, 8000);
    assert.equal(toast.action.label, '改回上一档');
    // The downgrade reset the streak and stamped the notice.
    assert.equal(streakOf(h, 'p1'), 0);
    assert.ok(h.settings.cacheAdaptiveState.lastNoticeAt > 0);
    // One tap puts the previous tier back.
    toast.action.run();
    assert.equal(h.memorySettings.detailLevel, 'verbose');
    assert.equal(h.memorySettings.keepFloors, DETAIL_TIERS.verbose.verbatimTurns * 2);
});

test('a cache hit resets the streak', async () => {
    const h = createHarness();
    applyDetailTier(h.memorySettings, 'verbose');
    for (let i = 1; i < CACHE_DOWNGRADE_STREAK; i += 1) h.usage.recordApiUsage(miss(100 + i), { type: 'chat', providerId: 'p1' });
    h.usage.recordApiUsage(hit(200), { type: 'chat', providerId: 'p1' });
    assert.equal(streakOf(h, 'p1'), 0);
    for (let i = 1; i < CACHE_DOWNGRADE_STREAK; i += 1) h.usage.recordApiUsage(miss(300 + i), { type: 'chat', providerId: 'p1' });
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.memorySettings.detailLevel, 'verbose');
    assert.equal(h.calls.toasts.length, 0);
});

test('records that are not chat or carry no provider id never touch the streak', async () => {
    const h = createHarness();
    applyDetailTier(h.memorySettings, 'verbose');
    for (let i = 0; i <= CACHE_DOWNGRADE_STREAK; i += 1) {
        h.usage.recordApiUsage(miss(400 + i), { type: 'summary', providerId: 'p1' });
        h.usage.recordApiUsage(miss(500 + i), { type: 'chat' });
    }
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.memorySettings.detailLevel, 'verbose');
    assert.equal(streakOf(h, 'p1'), 0);
    assert.equal(h.calls.toasts.length, 0);
    assert.equal(h.usage.tokenUsageHistory.value.length, (CACHE_DOWNGRADE_STREAK + 1) * 2, 'they are still recorded');
});

test('usage without a reported cache count does not count as a miss', async () => {
    const h = createHarness();
    applyDetailTier(h.memorySettings, 'verbose');
    for (let i = 0; i <= CACHE_DOWNGRADE_STREAK; i += 1) {
        h.usage.recordApiUsage({ prompt_tokens: 1 }, { type: 'chat', providerId: 'p1' });
    }
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.memorySettings.detailLevel, 'verbose');
    assert.equal(streakOf(h, 'p1'), 0);
});

test('the downgrade stops at the lite tier', async () => {
    const h = createHarness();
    applyDetailTier(h.memorySettings, 'lite');
    for (let i = 0; i <= CACHE_DOWNGRADE_STREAK; i += 1) {
        h.usage.recordApiUsage(miss(600 + i), { type: 'chat', providerId: 'p1' });
    }
    await h.usage.getTokenUsageSaveQueue();
    assert.equal(h.memorySettings.detailLevel, 'lite');
    assert.equal(h.calls.toasts.length, 0);
});
