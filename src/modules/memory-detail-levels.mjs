// memory-detail-levels — the three-tier detail selector (steward M5-C1).
//
// The pre-M5 panel exposed raw scheduling knobs (verbatim floors, batch size)
// whose interplay was hard to reason about. C1 collapses them into three
// named tiers; the raw values remain the single source of truth for every
// consumer (scheduler, reconciler, assembler) — applying a tier just writes
// through to them, so nothing downstream changes shape.
//
//   lite     — few verbatim turns, small batches, short skeleton recency
//   standard — equals the historical defaults (16 floors / 12-turn batches /
//              30-turn skeleton); migration snaps every legacy value here
//              (or to a neighbor tier) exactly once, version-marked
//   verbose  — the "remember everything" end of the range
//
// The skeleton recency window rides along (story-skeleton M5 note): the
// assembler reads memorySettings.skeletonWindowTurns with a fallback to the
// historical constant, so callers that do not know about tiers keep working.
//
// Contract locks: tests/memory-detail-levels-contract.test.mjs.

export const DETAIL_LEVEL_VERSION = 1;

/**
 * The ids of the three named tiers, in order.
 *
 * @typedef {'lite'|'standard'|'verbose'} DetailTierId
 */

/** @type {DetailTierId[]} */
export const DETAIL_TIER_IDS = ['lite', 'standard', 'verbose'];

/**
 * The raw scheduling values one tier stands for.
 *
 * @typedef {Object} DetailTier
 * @property {number} verbatimTurns Turns kept verbatim; two floors per turn.
 * @property {number} batch Turns summarized per batch.
 * @property {number} skeletonTurns Recency window of the story skeleton.
 */

/** @type {Record<DetailTierId, DetailTier>} */
export const DETAIL_TIERS = {
    lite: { verbatimTurns: 4, batch: 8, skeletonTurns: 12 },
    standard: { verbatimTurns: 8, batch: 12, skeletonTurns: 30 },
    verbose: { verbatimTurns: 16, batch: 16, skeletonTurns: 48 }
};

/** @type {DetailTierId} */
export const DEFAULT_DETAIL_TIER = 'standard';

// UI labels (Chinese — user-facing copy lives here so the panel stays thin).
export const DETAIL_TIER_LABELS = {
    lite: { name: '省', description: '保留最近 4 轮原文，摘要更紧凑，上下文占用最小' },
    standard: { name: '标准', description: '保留最近 8 轮原文（历史默认），均衡的召回与成本' },
    verbose: { name: '详尽', description: '保留最近 16 轮原文，梗概窗更长，尽量少依赖摘要' }
};

/**
 * The memory settings object as this module touches it. Only the fields read
 * or written here are listed; the reactive holds many more.
 *
 * @typedef {Object} MemoryDetailSettings
 * @property {number} [keepFloors] Verbatim floors; written as verbatimTurns * 2.
 * @property {number} [summaryBatchSize] Written from the tier.
 * @property {number} [skeletonWindowTurns] Written from the tier.
 * @property {DetailTierId} [detailLevel] Written by applyDetailTier.
 * @property {number} [detailLevelVersion] Written by applyDetailTier.
 */

/**
 * Tier object for an id, falling back to the default tier.
 *
 * @param {DetailTierId} tierId A value outside the known ids still falls back
 *   to the default tier at runtime.
 * @returns {DetailTier}
 */
export function getDetailTier(tierId) {
    return DETAIL_TIERS[DETAIL_TIER_IDS.includes(tierId) ? tierId : DEFAULT_DETAIL_TIER]
        || DETAIL_TIERS[DEFAULT_DETAIL_TIER];
}

/**
 * Snap legacy raw values onto the nearest tier. The verbatim window is the
 * ranking signal: turns = floors/2 (two floors per turn, the app's standing
 * convention). ≤5 turns → lite, 6–12 → standard, ≥13 → verbose; missing or
 * invalid values land on the default tier.
 *
 * @param {unknown} keepFloors Coerced with Number().
 * @returns {DetailTierId}
 */
export function snapDetailLevel(keepFloors) {
    const floors = Number(keepFloors);
    if (!Number.isFinite(floors) || floors <= 0) return DEFAULT_DETAIL_TIER;
    const turns = Math.floor(floors / 2);
    if (turns <= 5) return 'lite';
    if (turns <= 12) return 'standard';
    return 'verbose';
}

/**
 * Write a tier through to the raw scheduling values. Mutates memorySettings
 * (the reactive is the persistence unit — the debounced saver picks the
 * fields up) and returns the applied tier id.
 *
 * @param {MemoryDetailSettings|null|undefined} memorySettings Left untouched
 *   unless it is an object; a non-object makes the default tier id come back
 *   unsaved.
 * @param {DetailTierId} tierId A value outside the known ids applies the
 *   default tier at runtime.
 * @returns {DetailTierId} The tier that was (or would have been) applied.
 */
export function applyDetailTier(memorySettings, tierId) {
    if (!memorySettings || typeof memorySettings !== 'object') return DEFAULT_DETAIL_TIER;
    const id = DETAIL_TIER_IDS.includes(tierId) ? tierId : DEFAULT_DETAIL_TIER;
    const tier = DETAIL_TIERS[id];
    memorySettings.keepFloors = tier.verbatimTurns * 2;
    memorySettings.summaryBatchSize = tier.batch;
    memorySettings.skeletonWindowTurns = tier.skeletonTurns;
    memorySettings.detailLevel = id;
    memorySettings.detailLevelVersion = DETAIL_LEVEL_VERSION;
    return id;
}

/**
 * One-time, idempotent migration: a settings blob without the current
 * version marker is snapped onto the nearest tier (from its persisted
 * verbatim window) and marked. Already-migrated blobs pass through untouched
 * — safe to call on every boot.
 *
 * @param {MemoryDetailSettings|null|undefined} memorySettings The settings
 *   blob; a missing or non-object value is reported as unchanged.
 * @returns {{ changed: boolean, tierId: DetailTierId }}
 */
export function migrateDetailLevel(memorySettings) {
    if (!memorySettings || typeof memorySettings !== 'object') {
        return { changed: false, tierId: DEFAULT_DETAIL_TIER };
    }
    const version = Number(memorySettings.detailLevelVersion);
    if (version === DETAIL_LEVEL_VERSION && DETAIL_TIER_IDS.includes(memorySettings.detailLevel)) {
        return { changed: false, tierId: memorySettings.detailLevel };
    }
    const tierId = snapDetailLevel(memorySettings.keepFloors);
    applyDetailTier(memorySettings, tierId);
    return { changed: true, tierId };
}

// globalThis bridge (§2.1): the module is wired through app.mjs, but the
// tier table is useful to diagnostics in the console as well.
globalThis.RPHMemoryDetailLevels = { DETAIL_TIERS, DETAIL_TIER_IDS, snapDetailLevel, applyDetailTier, migrateDetailLevel };
if (typeof window !== 'undefined') window.RPHMemoryDetailLevels = globalThis.RPHMemoryDetailLevels;
