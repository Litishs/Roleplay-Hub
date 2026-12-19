// cache-adaptive-tier — auto-downgrade the detail tier when a provider
// reports zero prompt-cache hits three requests in a row (steward M5-D2).
//
// Rationale (plan §M5-D2): the tier economy assumes prefix caching — a longer
// verbatim window is cheap because most of it is cached. A provider that
// never reports cache hits makes every extra verbatim turn full price; the
// auto mode then walks the tier one step down (verbose → standard → lite)
// after three consecutive reported-but-zero requests, tells the user via a
// toast with a one-tap restore, and keeps the streak bookkeeping per provider
// so one bad endpoint cannot poison another's decision.
//
// "Reported but zero" is the only signal: a usage payload without usable
// numbers (reported=false) says nothing about caching and never moves the
// streak — providers that simply don't return usage are invisible to this
// feature (ruling 4: default on, no-op for such providers).
//
// Contract locks: tests/cache-adaptive-tier-contract.test.mjs.

import { DETAIL_TIER_IDS } from './memory-detail-levels.mjs';

/** The named tier ids; defined by memory-detail-levels.mjs.
 *
 * @typedef {import('./memory-detail-levels.mjs').DetailTierId} DetailTierId
 */

export const CACHE_DOWNGRADE_STREAK = 3;

/**
 * The persisted shape (settings.cacheAdaptiveState). Missing or malformed
 * blobs are filled in place — a stale settings file from before D2 gains the
 * fields with defaults, an existing one keeps its values.
 *
 * @typedef {Object} CacheAdaptiveState
 * @property {Record<string, number>} streakByProvider Provider id → consecutive zero-hit requests.
 * @property {number} lastNoticeAt Date.now() of the last downgrade toast; 0 when none fired.
 * @property {boolean} enabled Ruling 4: default on.
 */

/**
 * What the state functions accept: a settings blob loaded from disk may predate
 * a field or carry a wrong-typed value, so every field is optional on input.
 * The functions ignore anything that is not an object and repair what is.
 *
 * @typedef {Partial<CacheAdaptiveState>} CacheAdaptiveStateInput
 */

/**
 * Settings holding the cache-adaptive state. The blob is created in place when absent.
 *
 * @typedef {Object} CacheAdaptiveSettings
 * @property {CacheAdaptiveStateInput} [cacheAdaptiveState]
 */

/**
 * @param {CacheAdaptiveSettings | null | undefined} settings
 * @returns {CacheAdaptiveState | null} null when settings is not an object.
 */
export function ensureCacheAdaptiveState(settings) {
    if (!settings || typeof settings !== 'object') return null;
    if (!settings.cacheAdaptiveState || typeof settings.cacheAdaptiveState !== 'object') {
        settings.cacheAdaptiveState = { streakByProvider: {}, lastNoticeAt: 0, enabled: true };
    }
    const state = /** @type {CacheAdaptiveState} */ (settings.cacheAdaptiveState);
    if (!state.streakByProvider || typeof state.streakByProvider !== 'object') {
        state.streakByProvider = {};
    }
    state.enabled = state.enabled !== false; // default on (ruling 4)
    state.lastNoticeAt = Number(state.lastNoticeAt) || 0;
    return state;
}

/**
 * A usage report as recordCacheOutcome reads it. Only the two fields below
 * matter: `reported` marks that the provider returned usable numbers at all.
 *
 * @typedef {Object} CacheUsageReport
 * @property {boolean} [reported]
 * @property {number | string | null} [cacheReadTokens] A count, or the same
 *   as a numeric string. Absent, null or '' when the provider gave no count.
 */

/**
 * @typedef {Object} UsageNumbers
 * @property {boolean} reported
 * @property {number|null} cacheRead null when the value is not a finite number.
 */

/**
 * @param {CacheUsageReport | null | undefined} usage
 * @returns {UsageNumbers}
 */
const usageNumbers = (usage) => {
    if (!usage || typeof usage !== 'object') return { reported: false, cacheRead: null };
    const reported = usage.reported === true;
    // A count the provider left empty is "no number", not zero: Number(null)
    // is 0, which would read as a reported cache miss.
    const raw = usage.cacheReadTokens;
    const cacheRead = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
    return { reported, cacheRead: Number.isFinite(cacheRead) ? cacheRead : null };
};

/**
 * Fold one request's usage into the per-provider streak. Returns the outcome:
 *   'miss'    — reported with cacheReadTokens === 0 → streak +1
 *   'hit'     — reported with cacheReadTokens > 0 → streak reset to 0
 *   'ignored' — no usable numbers (or disabled) → untouched
 *
 * @param {CacheAdaptiveStateInput | null | undefined} state
 * @param {unknown} providerId
 * @param {CacheUsageReport | null | undefined} usage
 * @returns {'miss'|'hit'|'ignored'}
 */
export function recordCacheOutcome(state, providerId, usage) {
    if (!state || typeof state !== 'object') return 'ignored';
    if (state.enabled === false) return 'ignored';
    const { reported, cacheRead } = usageNumbers(usage);
    if (!reported || cacheRead === null) return 'ignored';
    const key = String(providerId || '');
    if (!key) return 'ignored';
    if (cacheRead > 0) {
        state.streakByProvider[key] = 0;
        return 'hit';
    }
    state.streakByProvider[key] = (Number(state.streakByProvider[key]) || 0) + 1;
    return 'miss';
}

/** The provider's current consecutive zero-hit streak (0 when absent).
 *
 * @param {CacheAdaptiveStateInput | null | undefined} state
 * @param {unknown} providerId
 * @returns {number}
 */
export function streakFor(state, providerId) {
    if (!state || typeof state !== 'object' || !state.streakByProvider) return 0;
    return Number(state.streakByProvider[String(providerId || '')]) || 0;
}

/**
 * One step toward lite on the tier ladder; null when already at the bottom.
 * Unknown tier ids behave like the bottom (null, nothing below).
 *
 * @param {DetailTierId | string} currentTierId
 * @returns {DetailTierId | null}
 */
export function downgradeTierFor(currentTierId) {
    const index = DETAIL_TIER_IDS.indexOf(/** @type {DetailTierId} */ (currentTierId));
    if (index <= 0) return null; // 'lite' or unknown → nothing below
    return DETAIL_TIER_IDS[index - 1];
}

/**
 * The downgrade decision for a provider: a full streak AND a tier to step
 * down to. Returns null when no downgrade is due (streak short, already
 * lite, or the feature off).
 *
 * @param {CacheAdaptiveStateInput | null | undefined} state
 * @param {unknown} providerId
 * @param {DetailTierId | string} currentTierId
 * @returns {DetailTierId | null}
 */
export function shouldDowngrade(state, providerId, currentTierId) {
    if (!state || typeof state !== 'object') return null;
    if (state.enabled === false) return null;
    if (streakFor(state, providerId) < CACHE_DOWNGRADE_STREAK) return null;
    return downgradeTierFor(currentTierId);
}

/** Record that the downgrade toast fired (the panel reads the timestamp).
 *
 * @param {CacheAdaptiveStateInput | null | undefined} state
 * @returns {void}
 */
export function markDowngradeNoticed(state) {
    if (!state || typeof state !== 'object') return;
    state.lastNoticeAt = Date.now();
}

/** The restore path: reset the provider's streak so a manual tier stays.
 *
 * @param {CacheAdaptiveStateInput | null | undefined} state
 * @param {unknown} providerId
 * @returns {void}
 */
export function resetProviderStreak(state, providerId) {
    if (!state || typeof state !== 'object' || !state.streakByProvider) return;
    state.streakByProvider[String(providerId || '')] = 0;
}

// globalThis bridge (§2.1): diagnostics can read the streak table.
globalThis.RPHCacheAdaptiveTier = { CACHE_DOWNGRADE_STREAK, recordCacheOutcome, streakFor, shouldDowngrade, ensureCacheAdaptiveState };
if (typeof window !== 'undefined') window.RPHCacheAdaptiveTier = globalThis.RPHCacheAdaptiveTier;
