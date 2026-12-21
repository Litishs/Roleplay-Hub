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
 * Options behind the usage history time filter dropdown.
 */
export const tokenUsageTimeFilterOptions = [
    { value: 'all', label: '全部' },
    { value: '24h', label: '24小时' },
    { value: '7d', label: '7天' },
    { value: '30d', label: '30天' }
];
