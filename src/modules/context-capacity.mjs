// context-capacity — effective model context window resolution + thresholds.
//
// Replaces the old "context token budget" family (a clamped input-only
// budget) with a per-model TOTAL context capacity (input + output). Priority:
// manual override (settings.modelContextCapacityOverrides, keyed by
// "providerId|model") > probe cache (settings.modelContextWindows, written
// from provider /models payloads) > DEFAULT_CONTEXT_CAPACITY.
//
// Plan: documents/上下文容量与软阈值方案.md (v2). The soft trigger line is
// 80% of capacity; once triggered the governor shrinks toward 70% (hysteresis
// band). The hard boundary is capacity minus the output reservation minus a
// small estimation guard — crossing it with nothing left to shrink is a
// user-facing error, never a silent cut.
//
// Pure module (type island): no Vue, no app.mjs state. Probe values are
// sanitized at READ time (PROBE_SANITY_MAX) so dirty values already sitting
// in the stored cache cannot disable the soft line.

import { modelWindowCacheKey } from './model-context-window.mjs';

/** Default capacity when nothing is probed and the user has not set one. */
export const DEFAULT_CONTEXT_CAPACITY = 256 * 1024;

/** Soft trigger ratio: used = input estimate + output reserved above this starts shrinking. */
export const CONTEXT_SOFT_TRIGGER_RATIO = 0.80;

/** Shrink target ratio once the soft line fires (hysteresis vs the trigger line). */
export const CONTEXT_TRIM_TARGET_RATIO = 0.70;

/**
 * Probe values above this are treated as garbage (relay `/models` payloads
 * sometimes report 999999 or 10M). Manual entries are NOT sanitized — the
 * input validation range is the only gate for user-typed values.
 */
export const PROBE_SANITY_MAX = 2 * 1024 * 1024;

/** Pre-send wait cap for a pressure compaction (plan v2 §4.4); past it the
 * request fail-opens instead of stalling the send. */
export const PRESSURE_COMPACTION_TIMEOUT_MS = 30000;

/** Input validation range for the K-field (UI shows integers in K, 1K = 1024). */
export const CAPACITY_K_MIN = 8;
export const CAPACITY_K_MAX = 4096;

/**
 * Estimation guard used ONLY by the hard boundary; absorbs local estimator
 * error. Not user-facing.
 *
 * @param {number} capacityTokens
 * @returns {number}
 */
export const contextHardGuard = (capacityTokens) => {
    const w = Number(capacityTokens);
    if (!Number.isFinite(w) || w <= 0) return 256;
    return Math.min(2000, Math.max(256, Math.round(w * 0.02)));
};

/**
 * "providerId|model" cache key (re-exported shape helper for callers that
 * only want capacity). Same key format as settings.modelContextWindows.
 *
 * @param {unknown} providerId
 * @param {unknown} model
 * @returns {string}
 */
export const capacityCacheKey = (providerId, model) => modelWindowCacheKey(providerId, model);

/**
 * K (as typed in the UI) → tokens. Returns NaN for non-finite input; range
 * validation is validateCapacityK's job (no silent clamping anywhere).
 *
 * @param {unknown} k
 * @returns {number}
 */
export const kToTokens = (k) => {
    const value = Number(k);
    if (!Number.isFinite(value)) return NaN;
    return Math.round(value * 1024);
};

/**
 * Tokens → K for display (one decimal only below 10K, integers above).
 *
 * @param {unknown} tokens
 * @returns {number}
 */
export const tokensToK = (tokens) => {
    const value = Number(tokens);
    if (!Number.isFinite(value)) return NaN;
    const k = value / 1024;
    return k >= 10 ? Math.round(k) : Math.round(k * 10) / 10;
};

/**
 * Validates a user-typed capacity in K. Reports the problem instead of
 * clamping — the plan forbids silent coercion on this input.
 *
 * @param {unknown} k
 * @returns {{ok: boolean, tokens: number, error: string}} tokens is NaN unless ok.
 */
export const validateCapacityK = (k) => {
    const value = Number(k);
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
        return { ok: false, tokens: NaN, error: '请输入整数（单位 K）' };
    }
    if (value < CAPACITY_K_MIN || value > CAPACITY_K_MAX) {
        return { ok: false, tokens: NaN, error: `范围 ${CAPACITY_K_MIN}K–${CAPACITY_K_MAX}K` };
    }
    return { ok: true, tokens: kToTokens(value), error: '' };
};

/**
 * Reads one sanitized probe record from the cache. Returns null when the
 * record is missing, malformed, or reports a window above PROBE_SANITY_MAX.
 *
 * @param {unknown} windows settings.modelContextWindows.
 * @param {string} key
 * @returns {number|null}
 */
const sanitizedProbe = (windows, key) => {
    if (!windows || typeof windows !== 'object') return null;
    const record = /** @type {Record<string, {contextWindow?: unknown}>} */ (windows)[key];
    if (!record || typeof record !== 'object') return null;
    const window = Number(record.contextWindow);
    if (!Number.isFinite(window) || window <= 0) return null;
    if (window > PROBE_SANITY_MAX) return null;
    return window;
};

/** Capacity resolution result.
 *
 * @typedef {Object} ResolvedCapacity
 * @property {number} tokens Effective capacity in tokens (always > 0).
 * @property {'manual'|'auto'|'default'} source Where the value came from.
 */

/**
 * Resolves the effective capacity for one provider|model pair. Manual
 * overrides win over the (sanitized) probe, which wins over the default.
 *
 * @param {Object} params
 * @param {unknown} params.overrides settings.modelContextCapacityOverrides.
 * @param {unknown} params.windows settings.modelContextWindows.
 * @param {unknown} params.providerId
 * @param {unknown} params.model
 * @returns {ResolvedCapacity}
 */
export const resolveContextCapacity = ({ overrides, windows, providerId, model }) => {
    const key = capacityCacheKey(providerId, model);
    if (overrides && typeof overrides === 'object') {
        const manual = Number(/** @type {Record<string, unknown>} */ (overrides)[key]);
        if (Number.isFinite(manual) && manual > 0) return { tokens: Math.round(manual), source: 'manual' };
    }
    const probe = sanitizedProbe(windows, key);
    if (probe !== null) return { tokens: probe, source: 'auto' };
    return { tokens: DEFAULT_CONTEXT_CAPACITY, source: 'default' };
};

/**
 * Soft trigger line: floor(W × 0.80). used (input estimate + output
 * reserved) above it starts shrinking.
 *
 * @param {number} capacityTokens
 * @returns {number}
 */
export const softTriggerTokens = (capacityTokens) => {
    const w = Number(capacityTokens);
    if (!Number.isFinite(w) || w <= 0) return Infinity;
    return Math.floor(w * CONTEXT_SOFT_TRIGGER_RATIO);
};

/**
 * Shrink target: floor(W × 0.70).
 *
 * @param {number} capacityTokens
 * @returns {number}
 */
export const trimTargetTokens = (capacityTokens) => {
    const w = Number(capacityTokens);
    if (!Number.isFinite(w) || w <= 0) return Infinity;
    return Math.floor(w * CONTEXT_TRIM_TARGET_RATIO);
};

/**
 * Hard input ceiling: W − O − guard. The final input estimate above this
 * (with nothing left to shrink) refuses to send.
 *
 * @param {number} capacityTokens
 * @param {number} outputReserved
 * @returns {number} ≤ 0 when the output reservation alone cannot fit.
 */
export const hardInputLimit = (capacityTokens, outputReserved) => {
    const w = Number(capacityTokens);
    const o = Number(outputReserved);
    if (!Number.isFinite(w) || w <= 0) return 0;
    if (!Number.isFinite(o) || o < 0) return 0;
    return w - o - contextHardGuard(w);
};

/** Three-zone usage classification result.
 *
 * @typedef {Object} UsageVerdict
 * @property {'normal'|'pressure'|'hard'} zone normal = send as-is; pressure =
 *     above the soft line with shrink work available; hard = input cannot fit
 *     even with nothing left to shrink.
 * @property {number} used Input estimate + output reserved.
 * @property {number} softLimit floor(W × 0.80).
 * @property {number} target floor(W × 0.70).
 * @property {number} hardInputCap W − O − guard.
 */

/**
 * Classifies one request's estimated usage against the capacity.
 *
 * @param {Object} params
 * @param {number} params.inputTokens Local estimate of the full request input.
 * @param {number} params.outputReserved The max_tokens actually sent.
 * @param {number} params.capacityTokens Effective capacity W.
 * @returns {UsageVerdict}
 */
export const classifyUsage = ({ inputTokens, outputReserved, capacityTokens }) => {
    const i = Number(inputTokens);
    const o = Number(outputReserved);
    const input = Number.isFinite(i) && i > 0 ? i : 0;
    const reserved = Number.isFinite(o) && o > 0 ? o : 0;
    const hardInputCap = hardInputLimit(capacityTokens, reserved);
    const used = input + reserved;
    const zone = input > hardInputCap || hardInputCap <= 0 ? 'hard' : 'pressure';
    return {
        zone: used <= softTriggerTokens(capacityTokens) && zone !== 'hard' ? 'normal' : zone,
        used,
        softLimit: softTriggerTokens(capacityTokens),
        target: trimTargetTokens(capacityTokens),
        hardInputCap
    };
};

// globalThis bridge (§2.1): diagnostics and tests can resolve capacities
// without importing the module graph.
globalThis.RPHContextCapacity = { resolveContextCapacity, classifyUsage, validateCapacityK, DEFAULT_CONTEXT_CAPACITY };
if (typeof window !== 'undefined') window.RPHContextCapacity = globalThis.RPHContextCapacity;
