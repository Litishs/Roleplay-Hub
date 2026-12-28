// context-governor — the capacity gate's pure planner (plan v2 §4.2/§4.3).
//
// Input: the FINAL assembled message list (with block metadata markers:
// _worldInfoEntries / _contextFloor / _contextZone), the effective capacity
// and the output reservation actually being sent. Output: a trim plan —
// which world-info entries to yield, which held floors need pressure
// compaction, and the three-zone verdict. The sender executes the plan
// (filter wiGroups + re-assemble, await compaction, re-assemble) and owns
// every user-facing message; this module stays pure and async-free.
//
// Yield order (v2, cost ascending):
//   1. old re-fetchable attachments  — not separable blocks today; the plan
//      leaves a hook here (kind: 'attachment') for when tool payloads become
//      standalone messages.
//   2. held floors already covered   — the assembler's covered-first eviction
//      already removes those; nothing left for the governor to free.
//   3. low-priority world-info entries — constants yield before triggered,
//      lowest order first; the top triggered + top constant entry always
//      survive (same guarantee the old WI budget had).
//   4. uncovered held floors         — never dropped here; they request a
//      pressure compaction (memory pipeline) and only leave a later request
//      once a digest covers them (D4: no silent drops).
//
// Protected (never planned away): system/fixed settings, the current user
// input and its attachments, current tool results, the live floor window
// (last minProtectedFloors floors), and every memory-product block.

/**
 * One world-info entry as it rides on messages' _worldInfoEntries arrays.
 *
 * @typedef {Object} GovernorWiEntry
 * @property {string} [comment] Entry title shown in the join header.
 * @property {string} [content] Entry body.
 * @property {boolean} [constant] Constant (background) entry.
 * @property {number} [order] Priority; higher wins within its pool.
 */

/**
 * Trim plan produced by planContextTrim.
 *
 * @typedef {Object} GovernorPlan
 * @property {'normal'|'pressure'|'hard'} zone Three-zone verdict after the
 *     world-info trim this plan proposes.
 * @property {number} used Estimated input + output reserved (before drops).
 * @property {number} softLimit floor(W × 0.80).
 * @property {number} target floor(W × 0.70).
 * @property {number} hardInputCap W − O − guard.
 * @property {Array<{entry: GovernorWiEntry, messageIndex: number}>} wiDrop
 *     Entries to yield, in execution order. The sender filters them out of
 *     wiGroups (identity) and re-assembles.
 * @property {number} wiDropTokens Estimated tokens freed by wiDrop.
 * @property {number[]} heldFloors Floor numbers of held (uncovered, outside
 *     keepFloors) floors beyond the live window, oldest first.
 * @property {boolean} needsCompaction True when the request is still above
 *     the shrink target after the WI trim and held floors exist — the sender
 *     should run a pressure compaction and re-assemble.
 */

/**
 * Collects the world-info entries attached to a message list with their
 * owning message index.
 *
 * @param {Array<Record<string, unknown>>} messages
 * @returns {Array<{entry: GovernorWiEntry, messageIndex: number}>}
 */
const collectWiEntries = (messages) => {
    /** @type {Array<{entry: GovernorWiEntry, messageIndex: number}>} */
    const found = [];
    messages.forEach((message, messageIndex) => {
        const entries = message?._worldInfoEntries;
        if (!Array.isArray(entries)) return;
        entries.forEach(entry => {
            if (entry && typeof entry === 'object') found.push({ entry, messageIndex });
        });
    });
    return found;
};

/**
 * The yield order inside one pool: lowest order first ("entries with higher
 * order are more important" — the old WI budget's reading, kept as-is).
 *
 * @param {Array<{entry: GovernorWiEntry, messageIndex: number}>} pool
 * @returns {Array<{entry: GovernorWiEntry, messageIndex: number}>}
 */
const byOrderAscending = (pool) => [...pool].sort((a, b) => (Number(a.entry.order) || 0) - (Number(b.entry.order) || 0));

/**
 * The top (highest-order) item of one pool, or null when the pool is empty.
 *
 * @param {Array<{entry: GovernorWiEntry, messageIndex: number}>} pool
 * @returns {{entry: GovernorWiEntry, messageIndex: number} | null}
 */
const topOf = (pool) => pool.reduce((best, item) => {
    if (!best) return item;
    return (Number(item.entry.order) || 0) > (Number(best.entry.order) || 0) ? item : best;
}, null);

/**
 * Plans the trim for one request. Pure: reads messages + numbers, returns a
 * plan; never mutates.
 *
 * @param {Object} params
 * @param {Array<Record<string, unknown>>} params.messages Final assembled message list.
 * @param {number} params.capacityTokens Effective capacity W.
 * @param {number} params.outputReserved The max_tokens actually sent (O).
 * @param {(text: string) => number} params.estimateTokens Local token estimator.
 * @param {(list: Array<unknown>) => number} params.estimateMessagesTokens List estimator.
 * @param {number} params.minProtectedFloors Live window size (6) no floor below.
 * @param {boolean} [params.compactionAvailable] Whether the memory pipeline can
 *     serve a pressure compaction for this request.
 * @returns {GovernorPlan}
 */
export function planContextTrim({
    messages,
    capacityTokens,
    outputReserved,
    estimateTokens,
    estimateMessagesTokens,
    minProtectedFloors,
    compactionAvailable = false
}) {
    const list = Array.isArray(messages) ? messages : [];
    const reserved = Number(outputReserved) > 0 ? Number(outputReserved) : 0;
    const baseInput = Number(estimateMessagesTokens(list)) || 0;
    const used = baseInput + reserved;

    // Hard boundary: even a full WI yield cannot make the input fit.
    const guard = Math.min(2000, Math.max(256, Math.round((Number(capacityTokens) || 0) * 0.02)));
    const hardInputCap = (Number(capacityTokens) || 0) - reserved - guard;
    if (!Number.isFinite(hardInputCap) || hardInputCap <= 0 || baseInput > hardInputCap) {
        return {
            zone: 'hard', used, softLimit: Math.floor((Number(capacityTokens) || 0) * 0.80),
            target: Math.floor((Number(capacityTokens) || 0) * 0.70), hardInputCap,
            wiDrop: [], wiDropTokens: 0, heldFloors: [], needsCompaction: false
        };
    }

    const softLimit = Math.floor((Number(capacityTokens) || 0) * 0.80);
    const target = Math.floor((Number(capacityTokens) || 0) * 0.70);
    if (used <= softLimit) {
        return {
            zone: 'normal', used, softLimit, target, hardInputCap,
            wiDrop: [], wiDropTokens: 0, heldFloors: [], needsCompaction: false
        };
    }

    // --- World-info yield (cost order 3) ---
    const all = collectWiEntries(list);
    const triggeredPool = all.filter(item => !item.entry.constant);
    const constantPool = all.filter(item => item.entry.constant);
    // Forced guarantees: the top (highest-order) triggered and constant
    // entry each survive, mirroring the old WI budget's floor.
    /** @type {Set<GovernorWiEntry>} */
    const forced = new Set();
    const topTriggered = /** @type {{entry: GovernorWiEntry, messageIndex: number} | null} */ (topOf(triggeredPool));
    const topConstant = /** @type {{entry: GovernorWiEntry, messageIndex: number} | null} */ (topOf(constantPool));
    if (topTriggered) forced.add(topTriggered.entry);
    if (topConstant) forced.add(topConstant.entry);

    // Constants yield first (background), then triggered; lowest order first.
    const yieldOrder = [...byOrderAscending(constantPool), ...byOrderAscending(triggeredPool)];

    /** @type {Array<{entry: GovernorWiEntry, messageIndex: number}>} */
    const wiDrop = [];
    let freed = 0;
    let projected = used;
    for (const item of yieldOrder) {
        if (forced.has(item.entry)) continue;
        if (projected <= target) break;
        freed += Number(estimateTokens(String(item.entry?.content || ''))) || 0;
        wiDrop.push(item);
        projected = used - freed;
    }

    // --- Held floors beyond the live window (cost order 4: compaction) ---
    /** @type {number[]} */
    const floorPositions = [];
    list.forEach((message, index) => {
        if (typeof message?._contextFloor === 'number') floorPositions.push(index);
    });
    // The live window = the LAST minProtectedFloors floors; everything
    // before them is a compaction candidate (plan v2 §4.3: never below the
    // live floor).
    const protectedCount = Math.min(minProtectedFloors, floorPositions.length);
    const candidatePositions = floorPositions.slice(0, floorPositions.length - protectedCount);
    /** @type {number[]} */
    const heldFloors = [];
    candidatePositions.forEach(index => {
        const message = list[index];
        if (!message || message._contextZone !== 'held') return;
        if (typeof message._contextFloor !== 'number') return;
        heldFloors.push(message._contextFloor);
    });
    heldFloors.sort((a, b) => a - b);

    const projectedAfterWi = used - freed;
    const needsCompaction = projectedAfterWi > target
        && heldFloors.length > 0
        && compactionAvailable === true;

    return {
        zone: projectedAfterWi > hardInputCap ? 'hard' : 'pressure',
        used, softLimit, target, hardInputCap,
        wiDrop,
        wiDropTokens: freed,
        heldFloors,
        needsCompaction
    };
}

/**
 * Describes what a hard-boundary refusal would list, for the sender's
 * user-facing error. Returns machine-readable category keys; the sender
 * renders the Chinese copy.
 *
 * @param {Array<Record<string, unknown>>} messages
 * @returns {{hasFixedSettings: boolean, hasLiveWindow: boolean, hasMemoryProducts: boolean, inputChars: number}}
 */
export function describeHardBoundary(messages) {
    const list = Array.isArray(messages) ? messages : [];
    let hasFixedSettings = false;
    let hasLiveWindow = false;
    let hasMemoryProducts = false;
    let inputChars = 0;
    list.forEach((message, index) => {
        const content = String(message?.content || '');
        if (message?.role === 'system' || Array.isArray(message?._worldInfoEntries)) hasFixedSettings = true;
        if (message?._contextSkeleton || message?._memoryDigest) hasMemoryProducts = true;
        if (typeof message?._contextFloor === 'number') hasLiveWindow = true;
        if (index === list.length - 1 && message?.role === 'user') inputChars += content.length;
    });
    return { hasFixedSettings, hasLiveWindow, hasMemoryProducts, inputChars };
}
