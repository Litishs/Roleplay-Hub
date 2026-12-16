// model-context-window — infer a model's context window and derive the
// context-token budget from it (steward M5-D1).
//
// OpenAI-compatible /models payloads increasingly carry window metadata
// (DeepSeek: context_window + max_output_tokens; OpenRouter: context_length;
// some gateways: max_context_tokens / max_input_tokens). The fetch layer
// records whatever a provider reports into settings.modelContextWindows
// ("providerId|model" → {contextWindow, maxOutputTokens}); the budget getter
// then derives a per-model ceiling instead of the flat default. A user who
// moves the budget slider sets the manual flag and exits auto mode until the
// flag is cleared.
//
// Everything here is pure: no fetches, no reactivity, fully table-testable.
//
// Contract locks: tests/model-context-window-contract.test.mjs.

const WINDOW_FIELDS = ['context_window', 'context_length', 'max_context_tokens', 'max_input_tokens'];
const MAX_OUTPUT_FIELDS = ['max_output_tokens', 'max_completion_tokens'];

const positiveNumber = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
};

const firstPositive = (entry, fields) => {
    if (!entry || typeof entry !== 'object') return null;
    for (const field of fields) {
        const hit = positiveNumber(entry[field]);
        if (hit !== null) return hit;
    }
    return null;
};

/**
 * Infer the model's total context window from a /models entry.
 * Returns a positive token count, or null when the payload carries nothing
 * the module trusts.
 */
export function inferContextWindow(modelEntry) {
    return firstPositive(modelEntry, WINDOW_FIELDS);
}

/**
 * Infer the model's output ceiling. Deliberately narrower than the window
 * field list: `max_tokens` is ambiguous across gateways (some mean the total
 * budget) and is ignored here. null → the caller keeps its own default.
 */
export function inferMaxOutputTokens(modelEntry) {
    return firstPositive(modelEntry, MAX_OUTPUT_FIELDS);
}

export const CONTEXT_BUDGET_MIN = 8000;
export const CONTEXT_BUDGET_MAX = 64000;
export const CONTEXT_BUDGET_HEADROOM = 2000; // window − output − headroom

/**
 * Derive the context budget from a window. The output ceiling defaults to
 * 4096 (the app's default maxOutputTokens) when the payload lacks one; the
 * remainder minus headroom is clamped into the app-wide budget range.
 */
export function deriveContextBudget(contextWindow, maxOutputTokens) {
    const window = positiveNumber(contextWindow);
    if (window === null) return null;
    const output = positiveNumber(maxOutputTokens) ?? 4096;
    const raw = window - output - CONTEXT_BUDGET_HEADROOM;
    return Math.max(CONTEXT_BUDGET_MIN, Math.min(CONTEXT_BUDGET_MAX, Math.round(raw)));
}

/** "providerId|model" cache key for settings.modelContextWindows. */
export function modelWindowCacheKey(providerId, model) {
    return `${String(providerId || '')}|${String(model || '')}`;
}

/**
 * Pull window metadata out of one /models entry for the cache. Returns
 * {contextWindow, maxOutputTokens} or null when the entry has no usable
 * window field (a max-output-only entry is not recorded: without a window
 * there is nothing to derive from).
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
 * The auto budget for the current chat model, or 0 when nothing is known
 * (caller falls back to the manual/default path). Unknown provider or model
 * simply misses the cache.
 */
export function resolveAutoContextBudget(modelContextWindows, providerId, model) {
    if (!modelContextWindows || typeof modelContextWindows !== 'object') return 0;
    const record = modelContextWindows[modelWindowCacheKey(providerId, model)];
    if (!record || typeof record !== 'object') return 0;
    return deriveContextBudget(record.contextWindow, record.maxOutputTokens) ?? 0;
}

// M5-C2: the world-info budget rides the same automation family. 15% of the
// effective context budget, clamped into its own tighter range; 0 (the
// context-unlimited sentinel) yields null so the caller falls through to the
// stored value instead of forcing the floor.
export const WORLD_INFO_BUDGET_MIN = 800;
export const WORLD_INFO_BUDGET_MAX = 6000;
export const WORLD_INFO_BUDGET_SHARE = 0.15;

export function deriveWorldInfoBudget(contextBudget) {
    const budget = Number(contextBudget);
    if (!Number.isFinite(budget) || budget <= 0) return null;
    return Math.max(WORLD_INFO_BUDGET_MIN, Math.min(WORLD_INFO_BUDGET_MAX, Math.round(budget * WORLD_INFO_BUDGET_SHARE)));
}

// globalThis bridge (§2.1): diagnostics can inspect what a provider reported.
globalThis.RPHModelContextWindow = { inferContextWindow, inferMaxOutputTokens, deriveContextBudget, resolveAutoContextBudget };
if (typeof window !== 'undefined') window.RPHModelContextWindow = globalThis.RPHModelContextWindow;
