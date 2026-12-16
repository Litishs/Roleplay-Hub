// world-info-sticky — cross-generation sticky retention for world info
// entries (steward M3).
//
// A triggered entry normally drops out the moment the scan window slides past
// its keys. Sticky retention keeps it in the triggered set for a grace window
// (default 2 turns, global setting `worldInfoSettings.stickyTurns`, per-entry
// override `entry.stickyTurns`, 0 disables) so a scene the user invoked stays
// online while it is still being played. Refresh-on-real-trigger only: a
// fresh key hit extends the window, merely riding the grace period does not
// (that would keep the entry forever).
//
// State is keyed by the RAW chat-history array identity: normal sends mutate
// that array in place, so the identity is stable across generations of one
// chat; loading, clearing or branching swaps the array, which resets the
// registry — nothing leaks across conversations, and nothing survives an app
// reload (sticky is a session-scene helper, not durable lore state).
//
// Contract locks: tests/world-info-scan-m3.test.mjs.

const store = new WeakMap(); // history snapshot array -> WeakMap entry -> untilTurn

export const WI_STICKY_DEFAULT_TURNS = 2;
export const WI_STICKY_MAX_TURNS = 20;

const bucketFor = (historySnapshot) => {
    if (!historySnapshot || typeof historySnapshot !== 'object') return null;
    let bucket = store.get(historySnapshot);
    if (!bucket) {
        bucket = new WeakMap();
        store.set(historySnapshot, bucket);
    }
    return bucket;
};

/**
 * Record that `entry` triggered at a generation whose turn count implies the
 * given `untilTurn`; it stays collectable while the live turn <= untilTurn.
 * Re-noting only ever extends the window (monotonic).
 */
export function noteWorldInfoSticky(historySnapshot, entry, untilTurn) {
    const bucket = bucketFor(historySnapshot);
    if (!bucket || !entry || typeof entry !== 'object') return;
    const turn = Number(untilTurn);
    if (!Number.isFinite(turn) || turn < 0) return;
    bucket.set(entry, Math.max(turn, bucket.get(entry) || 0));
}

/** The recorded untilTurn for `entry` in this chat, or undefined. */
export function peekWorldInfoSticky(historySnapshot, entry) {
    if (!historySnapshot || typeof historySnapshot !== 'object') return undefined;
    return store.get(historySnapshot)?.get(entry);
}
