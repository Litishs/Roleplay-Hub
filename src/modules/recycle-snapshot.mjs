// recycle-snapshot — the capture half of the recycle bin (storage-management
// B4). Delete flows call snapshotForRecycle BEFORE mutating anything: a
// successful put means the flow may proceed (and confirm at its tail), a
// failure means the delete must abort (快照失败 = 不删除), and a missing
// native channel (browser dev without the stub) skips the snapshot and lets
// the delete proceed unchanged.
//
// Confirmation is intentionally decoupled: the delete flow fires
// confirmSnapshot at its tail best-effort. If the process dies between
// snapshot and delete, the entry stays "pending" and recycleExpire discards
// it after one hour — the pending state exists exactly for that window.
//
// Zero plaintext: ids, kinds and counters may be journaled; titles never.

export const recyclePlugin = () => globalThis.Capacitor?.Plugins?.NativeStorage || null;

export const newBinId = () => `bin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/**
 * Snapshot one deletion. spec: { kind, title, head, scopes, keys }.
 * @returns {Promise<{ok: boolean, skipped: boolean, id: string|null}>}
 *     ok=false → the caller must abort the delete; skipped=true → no native
 *     channel existed, the delete proceeds without a bin entry.
 */
export async function snapshotForRecycle(spec) {
    const plugin = recyclePlugin();
    if (!plugin || typeof plugin.recyclePut !== 'function') return { ok: true, skipped: true, id: null };
    const id = newBinId();
    try {
        await plugin.recyclePut({ id, ...spec });
        globalThis.RPHRequestDiagnostics?.logStorageEvent?.('recycle_put', { kind: spec.kind });
        return { ok: true, skipped: false, id };
    } catch (error) {
        globalThis.RPHRequestDiagnostics?.logStorageEvent?.('recycle_put_failed', { kind: spec.kind });
        return { ok: false, skipped: false, id: null };
    }
}

/** Best-effort tail confirmation; a missed confirm self-heals via expiry. */
export function confirmSnapshot(id) {
    if (!id) return;
    const plugin = recyclePlugin();
    if (!plugin || typeof plugin.recycleConfirm !== 'function') return;
    Promise.resolve(plugin.recycleConfirm({ id })).catch(() => { /* expiry discards it */ });
}
