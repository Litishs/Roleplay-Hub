// recycle-bin-model — pure shaping of the recycle bin's entries for the
// storage page (storage-management line, B3). Type island module: no Vue, no
// app state. The native recycleList payload carries metadata only (ids,
// titles, byte figures); this module adds remaining-day math, kind labels
// and the display sort.
//
// Retention: 30 days from the delete, then the entry is purged (expired)
// by the native recycleExpire pass. A "pending" entry whose delete flow
// never confirmed is discarded after one hour (recycleExpire) — it only
// ever exists when the process died between snapshot and delete.

/**
 * @typedef {Object} BinEntry
 * @property {string} id
 * @property {string} kind 'card' | 'world' | 'preset' | 'regex' | 'template'
 * @property {string} title User-facing name; only for the UI, never logged.
 * @property {string} state 'pending' | 'held'
 * @property {number} deletedAt Epoch millis.
 * @property {number} expiresAt Epoch millis.
 * @property {number} payloadBytes Snapshot file bytes.
 * @property {number} heldBytes Media bytes the entry keeps alive.
 * @property {number} heldMediaCount
 */
/**
 * @typedef {Object} ShapedBinEntry
 * @property {string} id
 * @property {string} kind
 * @property {string} kindLabel
 * @property {string} title
 * @property {string} state
 * @property {number} deletedAt
 * @property {number} expiresAt
 * @property {number} totalBytes payloadBytes + heldBytes
 * @property {number} remainingDays Whole days until expiry (0 on the last day).
 * @property {boolean} expiringSoon True in the last 3 days.
 */

export const BIN_RETENTION_DAYS = 30;
const DAY_MS = 86400000;

/**
 * UI label per kind (the app's surface language).
 * @param {string} kind
 * @returns {string}
 */
export function binKindLabel(kind) {
    /** @type {Record<string, string>} */
    const labels = {
        card: '角色卡',
        world: '世界书',
        preset: '预设',
        regex: '正则',
        template: 'UI 模板'
    };
    return labels[kind] || '条目';
}

/**
 * Whole days left before expiry (0 once today is the last day).
 * @param {number} expiresAt
 * @param {number} [now]
 * @returns {number}
 */
export function binRemainingDays(expiresAt, now = Date.now()) {
    const left = Math.ceil((expiresAt - now) / DAY_MS);
    return Math.max(0, Math.min(BIN_RETENTION_DAYS, left));
}

/**
 * True once the entry is within its last 3 days.
 * @param {number} expiresAt
 * @param {number} [now]
 * @returns {boolean}
 */
export function binExpiringSoon(expiresAt, now = Date.now()) {
    return expiresAt - now <= 3 * DAY_MS;
}

/**
 * Shape + sort the native entries: most recently deleted first.
 * @param {BinEntry[]} items
 * @param {number} [now]
 * @returns {ShapedBinEntry[]}
 */
export function shapeBinEntries(items, now = Date.now()) {
    return (items || [])
        .filter((item) => item && item.id)
        .map((item) => ({
            id: String(item.id),
            kind: String(item.kind || ''),
            kindLabel: binKindLabel(item.kind),
            title: String(item.title || ''),
            state: String(item.state || ''),
            deletedAt: item.deletedAt || 0,
            expiresAt: item.expiresAt || 0,
            totalBytes: (item.payloadBytes || 0) + (item.heldBytes || 0),
            remainingDays: binRemainingDays(item.expiresAt, now),
            expiringSoon: binExpiringSoon(item.expiresAt, now)
        }))
        .sort((a, b) => b.deletedAt - a.deletedAt);
}

/**
 * Totals for the page header line.
 * @param {ShapedBinEntry[]} entries
 * @returns {{count: number, bytes: number}}
 */
export function binTotals(entries) {
    return {
        count: (entries || []).length,
        bytes: (entries || []).reduce((sum, entry) => sum + entry.totalBytes, 0)
    };
}
