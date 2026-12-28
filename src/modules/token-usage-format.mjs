// token-usage-format — pure helpers around the API token usage records:
// the payload extractors the chat sender and the UI template pipeline share,
// the record type label and the two time filter tables (arch slimming C3:
// moved out of app.mjs setup()).

import { getTokenUsageCategory } from './utils.mjs';

/**
 * A provider's usage object as it arrives; the typedef lives in utils.mjs.
 * @typedef {import('./utils.mjs').ApiUsageReport} ApiUsageReport
 */

/**
 * Pulls the usage object out of an API response payload: OpenAI-style
 * responses carry `usage`, Gemini-style ones carry `usageMetadata`;
 * `usage` wins when a response carries both.
 *
 * @param {{ usage?: Record<string, any>, usageMetadata?: Record<string, any> }} data
 * @returns {ApiUsageReport | null}
 */
export const getApiUsagePayload = (data) => {
    if (data?.usage && typeof data.usage === 'object') return data.usage;
    if (data?.usageMetadata && typeof data.usageMetadata === 'object') return data.usageMetadata;
    return null;
};

/**
 * Extracts the usage object from a raw response body: the whole body may
 * be JSON, or an SSE stream whose `data:` lines each carry a JSON payload
 * (the last valid value wins). Unparseable input yields null.
 *
 * @param {string} rawText
 * @returns {ApiUsageReport | null}
 */
export const extractApiUsageFromText = (rawText) => {
    try {
        return getApiUsagePayload(JSON.parse(rawText));
    } catch (_) { }
    /** @type {ApiUsageReport | null} */
    let usage = null;
    String(rawText || '').split(/\r?\n/).forEach(line => {
        const payload = line.trim().replace(/^data:\s*/, '');
        if (!payload || payload === '[DONE]') return;
        try {
            usage = getApiUsagePayload(JSON.parse(payload)) || usage;
        } catch (_) { }
    });
    return usage;
};

/**
 * Time windows (in ms) behind the usage history time filter values.
 * @type {Record<string, number>}
 */
export const tokenUsageTimeRanges = {
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000
};

/**
 * Human label for a usage record type, routed through the shared category
 * mapping (unknown types read as the chat category).
 *
 * @param {string} type
 * @returns {string}
 */
export const getTokenUsageTypeLabel = (type) => ({
    chat: '主对话',
    memory: '记忆系统',
    variables: '变量分析'
})[getTokenUsageCategory(type)];

/**
 * Options behind the usage history time filter pills.
 * Order: 今天 / 7天 / 30天 / 全部 (2026-12-28 maintainer request: the widest
 * window closes the row, and the 24h window reads as 今天).
 */
export const tokenUsageTimeFilterOptions = [
    { value: '24h', label: '今天' },
    { value: '7d', label: '7天' },
    { value: '30d', label: '30天' },
    { value: 'all', label: '全部' }
];

/**
 * A usage history record, as the panel's chart, breakdown, and composer bar
 * helpers read it.
 *
 * @typedef {Object} TokenUsageRecordLike
 * @property {number | null} [timestamp]
 * @property {number | null} [inputTokens]
 * @property {number | null} [outputTokens]
 * @property {number | null} [totalTokens]
 * @property {number | null} [cacheReadTokens]
 * @property {number | null} [tokensPerSecond]
 * @property {string | null} [model]
 * @property {string | null} [type]
 * @property {string | null} [scopeId]
 * @property {string | null} [characterName]
 */

/**
 * One time bucket of the usage trend chart.
 *
 * @typedef {Object} TokenUsageBucket
 * @property {string} key Stable key for v-for.
 * @property {string} label Short axis label ("HH:00" or "MM/DD").
 * @property {number} inputTokens Sum of input tokens in the bucket.
 * @property {number} outputTokens Sum of output tokens in the bucket.
 * @property {number} totalTokens Sum of input + output tokens.
 * @property {number} requests Number of records in the bucket.
 */

/**
 * One model row of the usage breakdown card.
 *
 * @typedef {Object} TokenUsageModelRow
 * @property {string} model Model name, or 未知模型 / 其他.
 * @property {number} inputTokens
 * @property {number} outputTokens
 * @property {number} totalTokens
 * @property {number} requests
 * @property {number} percent Share of the total token count (0-100).
 * @property {number} requestPercent Share of the request count (0-100).
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Coerces a token count to a finite number, treating anything else as 0.
 *
 * @param {unknown} value
 * @returns {number}
 */
const finiteToken = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * @param {number} value
 * @returns {string}
 */
const pad2 = (value) => String(value).padStart(2, '0');

/**
 * Picks the bucket count, step and axis label unit for a window. Only the
 * 今天 window (24h) uses hour buckets so its axis shows times of day; every
 * other window (7天 / 30天 / 全部) buckets by day so its axis shows dates.
 * "all" snaps to a small number of readable day buckets so a year of history
 * never turns into 365 hairline bars.
 *
 * @param {number} spanMs
 * @param {string} timeFilter
 * @returns {{ count: number, stepMs: number, unit: 'hour' | 'day' }}
 */
const pickTokenUsageBucketPlan = (spanMs, timeFilter) => {
    if (timeFilter === '24h') return { count: 8, stepMs: 3 * HOUR_MS, unit: 'hour' };
    if (timeFilter === '7d') return { count: 7, stepMs: DAY_MS, unit: 'day' };
    if (timeFilter === '30d') return { count: 10, stepMs: 3 * DAY_MS, unit: 'day' };
    if (spanMs <= 7 * DAY_MS) return { count: 7, stepMs: DAY_MS, unit: 'day' };
    if (spanMs <= 30 * DAY_MS) return { count: 10, stepMs: 3 * DAY_MS, unit: 'day' };
    const days = Math.ceil(spanMs / DAY_MS);
    const stepDays = Math.max(1, Math.ceil(days / 12));
    return { count: 12, stepMs: stepDays * DAY_MS, unit: 'day' };
};

/**
 * Buckets the (already type/time filtered) usage records into the bars of the
 * trend chart. Hour buckets label their start ("14:00"); day buckets label
 * the day they end on, so a rolling 7-day window always ends on today.
 *
 * @param {Array<TokenUsageRecordLike> | null | undefined} records
 * @param {string} timeFilter
 * @param {number} [now]
 * @returns {TokenUsageBucket[]}
 */
export const buildTokenUsageBuckets = (records, timeFilter, now = Date.now()) => {
    const list = Array.isArray(records) ? records : [];
    if (list.length === 0) return [];
    const timestamps = list
        .map(record => Number(record?.timestamp))
        .filter(timestamp => Number.isFinite(timestamp));
    const fixedSpan = tokenUsageTimeRanges[timeFilter];
    let spanMs = fixedSpan || 0;
    if (!spanMs) {
        if (timestamps.length === 0) return [];
        spanMs = Math.max(DAY_MS, now - Math.min(...timestamps));
    }
    const plan = pickTokenUsageBucketPlan(spanMs, timeFilter);
    const start = now - plan.count * plan.stepMs;
    const buckets = Array.from({ length: plan.count }, (_, index) => {
        const bucketStart = start + index * plan.stepMs;
        const labelTime = plan.unit === 'hour' ? bucketStart : bucketStart + plan.stepMs - 1;
        const date = new Date(labelTime);
        return {
            key: `${plan.unit}-${Math.round(bucketStart)}`,
            label: plan.unit === 'hour'
                ? `${pad2(date.getHours())}:00`
                : `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            requests: 0
        };
    });
    for (const record of list) {
        const timestamp = Number(record?.timestamp);
        if (!Number.isFinite(timestamp) || timestamp < start || timestamp > now) continue;
        const index = Math.min(plan.count - 1, Math.max(0, Math.floor((timestamp - start) / plan.stepMs)));
        const bucket = buckets[index];
        const input = finiteToken(record?.inputTokens);
        const output = finiteToken(record?.outputTokens);
        bucket.inputTokens += input;
        bucket.outputTokens += output;
        bucket.totalTokens += input + output;
        bucket.requests += 1;
    }
    return buckets;
};

/**
 * Aggregates the records by model for the breakdown card, sorted by total
 * tokens (ties: requests, then name). Rows past the limit collapse into one
 * 其他 row so the bar list stays short on a phone.
 *
 * @param {Array<TokenUsageRecordLike> | null | undefined} records
 * @param {number} [limit]
 * @returns {TokenUsageModelRow[]}
 */
export const buildTokenUsageModelBreakdown = (records, limit = 4) => {
    const list = Array.isArray(records) ? records : [];
    /** @type {Map<string, { model: string, inputTokens: number, outputTokens: number, totalTokens: number, requests: number }>} */
    const byModel = new Map();
    for (const record of list) {
        const model = String(record?.model || '').trim() || '未知模型';
        const row = byModel.get(model) || { model, inputTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 };
        const input = finiteToken(record?.inputTokens);
        const output = finiteToken(record?.outputTokens);
        row.inputTokens += input;
        row.outputTokens += output;
        row.totalTokens += input + output;
        row.requests += 1;
        byModel.set(model, row);
    }
    const sorted = [...byModel.values()].sort((a, b) => (
        b.totalTokens - a.totalTokens
        || b.requests - a.requests
        || a.model.localeCompare(b.model)
    ));
    const totalTokens = sorted.reduce((sum, row) => sum + row.totalTokens, 0);
    const totalRequests = sorted.reduce((sum, row) => sum + row.requests, 0);
    const safeLimit = Math.max(1, Math.floor(Number(limit) || 1));
    const rows = sorted.slice(0, safeLimit);
    if (sorted.length > safeLimit) {
        const rest = sorted.slice(safeLimit);
        rows.push({
            model: '其他',
            inputTokens: rest.reduce((sum, row) => sum + row.inputTokens, 0),
            outputTokens: rest.reduce((sum, row) => sum + row.outputTokens, 0),
            totalTokens: rest.reduce((sum, row) => sum + row.totalTokens, 0),
            requests: rest.reduce((sum, row) => sum + row.requests, 0)
        });
    }
    return rows.map(row => ({
        ...row,
        percent: totalTokens > 0 ? row.totalTokens / totalTokens * 100 : 0,
        requestPercent: totalRequests > 0 ? row.requests / totalRequests * 100 : 0
    }));
};

/**
 * The headline numbers of the usage page, derived from the filtered totals.
 * cacheHitPercent is null until at least one record reported cache reads and
 * the input total is positive — the panel shows a dash instead of a fake 0%.
 *
 * @param {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheReadTokensReports?: number } | null | undefined} stats
 * @param {number} requestCount
 * @returns {{ inputTokens: number, outputTokens: number, totalTokens: number, cacheReadTokens: number, cacheReadReports: number, requestCount: number, cacheHitPercent: number | null, averageTokens: number }}
 */
export const summarizeTokenUsage = (stats, requestCount) => {
    const source = stats && typeof stats === 'object' ? stats : {};
    const inputTokens = finiteToken(source.inputTokens);
    const outputTokens = finiteToken(source.outputTokens);
    const cacheReadTokens = finiteToken(source.cacheReadTokens);
    const cacheReadReports = finiteToken(source.cacheReadTokensReports);
    const count = typeof requestCount === 'number' && Number.isFinite(requestCount)
        ? Math.max(0, requestCount)
        : 0;
    const totalTokens = inputTokens + outputTokens;
    const cacheHitPercent = inputTokens > 0 && cacheReadReports > 0
        ? Math.round((cacheReadTokens / inputTokens) * 1000) / 10
        : null;
    return {
        inputTokens,
        outputTokens,
        totalTokens,
        cacheReadTokens,
        cacheReadReports,
        requestCount: count,
        cacheHitPercent,
        averageTokens: count > 0 ? Math.round(totalTokens / count) : 0
    };
};

/**
 * Compact count for chart axis labels: 376 stays 376, 5350 becomes 5.4k,
 * 1.5M stays 1.5M (shares the aggregate formatter's million threshold).
 *
 * @param {number} value
 * @returns {string}
 */
export const formatTokenAxisCount = (value) => {
    const count = Number(value);
    if (!Number.isFinite(count) || count <= 0) return '0';
    if (count >= 1000000) return `${Number((count / 1000000).toFixed(1))}M`;
    if (count >= 1000) return `${Number((count / 1000).toFixed(1))}k`;
    return String(Math.round(count));
};

/**
 * Rounds a chart maximum up to a clean tick (30k for 26.5k, 80k for 67.6k) so
 * the top axis label and its halfway mark read as round numbers.
 *
 * @param {number} max
 * @returns {number}
 */
export const niceTokenAxisMax = (max) => {
    const value = Number(max);
    if (!Number.isFinite(value) || value <= 0) return 0;
    const unit = 10 ** Math.floor(Math.log10(value));
    const scaled = value / unit;
    const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    const step = steps.find((candidate) => scaled <= candidate) || 10;
    return step * unit;
};

/**
 * The four figures of the composer's 用量信息 bar.
 *
 * @typedef {Object} UsageInfoView
 * @property {number} totalTokens Tokens used by the whole conversation (all request types).
 * @property {number} requestCount Requests recorded in the conversation.
 * @property {number} cacheReadTokens Cache reads summed over the conversation.
 * @property {number | null} cacheHitPercent Cache reads / input tokens (0-100, one decimal), null without cache reports.
 * @property {number | null} tokensPerSecond Generation speed of the latest main-chat reply, null when unreported.
 * @property {number} contextTokens Prompt tokens of the latest main-chat request.
 * @property {number} contextCapacity Effective model context capacity (0 when unknown).
 * @property {number | null} contextPercent (contextTokens + outputReserved) / capacity (0-100), null when the capacity is unknown.
 */

/**
 * Builds the composer's 用量信息 figures for the open conversation. Records
 * carry the conversation scopeId; legacy records (recorded before scopeId
 * existed) fall back to the character name so old history keeps counting.
 * Capacity era (plan v2 §5): the ring's denominator is the model's TOTAL
 * capacity and the numerator adds the output reservation that every request
 * carves out of it — percent = (latest input + O) / W.
 *
 * @param {Array<TokenUsageRecordLike> | null | undefined} records
 * @param {string} scopeId Current conversation scope id (character uuid, or character__branch__x).
 * @param {unknown} contextCapacity Effective context capacity in tokens; 0 or missing means unknown.
 * @param {unknown} outputReserved The output reservation (maxOutputTokens) each request carries.
 * @param {string} [characterName] Current character name for the legacy fallback.
 * @returns {UsageInfoView}
 */
export const buildUsageInfo = (records, scopeId, contextCapacity, outputReserved, characterName = '') => {
    const list = Array.isArray(records) ? records : [];
    const scope = String(scopeId || '');
    const name = String(characterName || '').trim();
    /**
     * @param {TokenUsageRecordLike | null | undefined} record
     * @returns {boolean}
     */
    const inScope = (record) => {
        if (!record || typeof record !== 'object') return false;
        const recordScope = String(record.scopeId || '');
        if (recordScope) return recordScope === scope;
        return !!name && String(record.characterName || '').trim() === name;
    };
    let totalTokens = 0;
    let inputTokens = 0;
    let cacheReadTokens = 0;
    let requestCount = 0;
    /** @type {TokenUsageRecordLike | null} */
    let latestChat = null;
    for (const record of list) {
        if (!inScope(record)) continue;
        requestCount += 1;
        const input = finiteToken(record.inputTokens);
        const output = finiteToken(record.outputTokens);
        inputTokens += input;
        totalTokens += input + output > 0 ? input + output : finiteToken(record.totalTokens);
        cacheReadTokens += finiteToken(record.cacheReadTokens);
        if (record.type === 'chat' && (!latestChat || (Number(record.timestamp) || 0) > (Number(latestChat.timestamp) || 0))) {
            latestChat = record;
        }
    }
    const cacheHitPercent = inputTokens > 0 && cacheReadTokens > 0
        ? Math.round((cacheReadTokens / inputTokens) * 1000) / 10
        : null;
    const speedValue = Number(latestChat?.tokensPerSecond);
    const tokensPerSecond = Number.isFinite(speedValue) && speedValue > 0 ? speedValue : null;
    const contextTokens = latestChat ? finiteToken(latestChat.inputTokens) : 0;
    const capacity = Number(contextCapacity);
    const reserved = Number(outputReserved);
    const denominator = Number.isFinite(capacity) && capacity > 0 ? capacity : 0;
    const numerator = contextTokens + (Number.isFinite(reserved) && reserved > 0 ? reserved : 0);
    const contextPercent = denominator > 0
        ? Math.min(100, Math.max(0, Math.round((numerator / denominator) * 100)))
        : null;
    return {
        totalTokens, requestCount, cacheReadTokens, cacheHitPercent,
        tokensPerSecond, contextTokens, contextCapacity: denominator, contextPercent
    };
};

/**
 * Generation speed label: "194 tok/s" (rounded; "1.2k tok/s" past 1000), or
 * an em dash when the latest reply carried no speed.
 *
 * @param {unknown} value
 * @returns {string}
 */
export const formatTokensPerSecond = (value) => {
    const speed = Number(value);
    if (!Number.isFinite(speed) || speed <= 0) return '—';
    if (speed >= 1000) return `${Number((speed / 1000).toFixed(1))}k tok/s`;
    return `${Math.round(speed)} tok/s`;
};

/**
 * Percentage label for the usage bar: rounded integer percent, or an em dash
 * when the figure is unavailable (null).
 *
 * @param {unknown} value
 * @returns {string}
 */
export const formatUsagePercent = (value) => {
    if (value === null || value === undefined) return '—';
    const percent = Number(value);
    if (!Number.isFinite(percent)) return '—';
    return `${Math.round(percent)}%`;
};
