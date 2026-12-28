// model-context-window — infer a model's context window from /models
// payloads (steward M5-D1, capacity era: plan 上下文容量与软阈值方案 v2).
//
// OpenAI-compatible /models payloads increasingly carry window metadata
// (DeepSeek: context_window + max_output_tokens; OpenRouter: context_length;
// some gateways: max_context_tokens / max_input_tokens). The fetch layer
// records whatever a provider reports into settings.modelContextWindows
// ("providerId|model" → {contextWindow, maxOutputTokens}); the capacity
// getter (src/modules/context-capacity.mjs) then prefers the sanitized probe
// over the manual override table and the 256K default. The old budget
// derivation (deriveContextBudget / deriveWorldInfoBudget, 8K–64K clamp)
// was removed with the budget setting — this module now only infers and
// caches what providers report.
//
// Everything here is pure: no fetches, no reactivity, fully table-testable.
//
// Contract locks: tests/model-context-window-contract.test.mjs.

const WINDOW_FIELDS = ['context_window', 'context_length', 'max_context_tokens', 'max_input_tokens'];
const MAX_OUTPUT_FIELDS = ['max_output_tokens', 'max_completion_tokens'];

/**
 * @param {unknown} value
 * @returns {number|null} The value as a finite number greater than 0, else null.
 */
const positiveNumber = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * First field of `fields` that reads as a positive number on `entry`.
 *
 * @param {unknown} entry
 * @param {readonly string[]} fields
 * @returns {number|null}
 */
const firstPositive = (entry, fields) => {
    if (!entry || typeof entry !== 'object') return null;
    for (const field of fields) {
        const hit = positiveNumber(/** @type {Record<string, unknown>} */ (entry)[field]);
        if (hit !== null) return hit;
    }
    return null;
};

/**
 * Infer the model's total context window from a /models entry.
 * Returns a positive token count, or null when the payload carries nothing
 * the module trusts.
 *
 * @param {unknown} modelEntry One entry of a /models response.
 * @returns {number|null}
 */
export function inferContextWindow(modelEntry) {
    return firstPositive(modelEntry, WINDOW_FIELDS);
}

/**
 * Infer the model's output ceiling. Deliberately narrower than the window
 * field list: `max_tokens` is ambiguous across gateways (some mean the total
 * budget) and is ignored here. null → the caller keeps its own default.
 *
 * @param {unknown} modelEntry One entry of a /models response.
 * @returns {number|null}
 */
export function inferMaxOutputTokens(modelEntry) {
    return firstPositive(modelEntry, MAX_OUTPUT_FIELDS);
}

/** "providerId|model" cache key for settings.modelContextWindows.
 *
 * @param {unknown} providerId
 * @param {unknown} model
 * @returns {string}
 */
export function modelWindowCacheKey(providerId, model) {
    return `${String(providerId || '')}|${String(model || '')}`;
}

/**
 * What is stored per model in settings.modelContextWindows.
 *
 * @typedef {Object} ModelWindowRecord
 * @property {number} contextWindow Total context window in tokens.
 * @property {number|null} maxOutputTokens Output ceiling, null when not reported.
 */

/**
 * settings.modelContextWindows: "providerId|model" (see modelWindowCacheKey) → record.
 *
 * @typedef {Record<string, ModelWindowRecord>} ModelContextWindows
 */

/**
 * Pull window metadata out of one /models entry for the cache. Returns
 * {contextWindow, maxOutputTokens} or null when the entry has no usable
 * window field (a max-output-only entry is not recorded: without a window
 * there is nothing to derive from).
 *
 * @param {unknown} modelEntry
 * @returns {ModelWindowRecord | null}
 */
export function extractWindowRecord(modelEntry) {
    const contextWindow = inferContextWindow(modelEntry);
    if (contextWindow === null) return null;
    return { contextWindow, maxOutputTokens: inferMaxOutputTokens(modelEntry) };
}

/**
 * Sweep a fetched model list into the cache object (mutates it). Existing
 * keys are overwritten — a provider re-fetch refreshes its metadata.
 * Returns the number of records written.
 *
 * @param {Record<string, ModelWindowRecord>} cache The cache object (settings.modelContextWindows); mutated in place.
 * @param {unknown} providerId
 * @param {unknown} modelEntries The /models response body; only arrays are swept.
 * @returns {number}
 */
export function recordModelWindows(cache, providerId, modelEntries) {
    if (!cache || typeof cache !== 'object' || !Array.isArray(modelEntries)) return 0;
    let written = 0;
    for (const entry of modelEntries) {
        const record = extractWindowRecord(entry);
        if (!record) continue;
        const id = String(entry?.id || '');
        if (!id) continue;
        cache[modelWindowCacheKey(providerId, id)] = record;
        written += 1;
    }
    return written;
}

/**
 * The sanitized probe window for the current chat model, or 0 when nothing
 * usable is cached (caller falls through to the manual/default path). The
 * sanity check lives in context-capacity; this helper keeps returning the
 * raw positive window for callers that want the reported number.
 *
 * @param {unknown} modelContextWindows settings.modelContextWindows.
 * @param {unknown} providerId
 * @param {unknown} model
 * @returns {number}
 */
export function resolveAutoContextBudget(modelContextWindows, providerId, model) {
    if (!modelContextWindows || typeof modelContextWindows !== 'object') return 0;
    const record = /** @type {Partial<ModelContextWindows>} */ (modelContextWindows)[modelWindowCacheKey(providerId, model)];
    if (!record || typeof record !== 'object') return 0;
    return positiveNumber(record.contextWindow) ?? 0;
}

// globalThis bridge (§2.1): diagnostics can inspect what a provider reported.
globalThis.RPHModelContextWindow = { inferContextWindow, inferMaxOutputTokens, resolveAutoContextBudget };
if (typeof window !== 'undefined') window.RPHModelContextWindow = globalThis.RPHModelContextWindow;
