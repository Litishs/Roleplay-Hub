// storage-stats — pure mapping of the native storage ledger into the storage
// page's overview (storage-management line, B1). The native storageStats
// bridge returns numbers and ids only; this module turns them into the six
// overview categories, totals and byte formatting. No Vue, no app state —
// type island module (jsconfig include + tests/type-island-contract pin).
//
// Category math (plan §3.2):
//   聊天记录 = sum of every chat scope's payload bytes;
//   图片     = media file bytes minus the bytes the recycle bin holds
//              (held media belongs to the bin category, never double-counted);
//   角色与设定 = per-card kv keys + the index + the content keys (presets,
//              world info, regex, UI templates and their globals);
//   缓存     = cache directory + database freelist (fragmentation); the
//              unreferenced-media figure only exists after an explicit sweep
//              dry-run, so it is reported separately, not folded in here;
//   回收站   = the bin's own footprint (payloads + held media);
//   其他     = system kv keys + database file + WAL.
// The disk-side total (db + wal + files + bin + cache) is reported too — it
// will not equal the logical total (page overhead, indexes) and the page must
// not pretend otherwise.

/**
 * @typedef {Object} ChatScopeStat
 * @property {string} scopeId Storage scope id (a character uuid, a branch
 *     scope `uuid__branch__<id>`, or an orphan id).
 * @property {number} messages
 * @property {number} bytes UTF-8 payload bytes (LENGTH(CAST(... AS BLOB))).
 * @property {number} latestSaved Epoch millis of the newest row.
 */
/**
 * @typedef {Object} KvEntrySize
 * @property {string} key
 * @property {number} bytes
 */
/**
 * @typedef {Object} NativeStorageStats
 * @property {ChatScopeStat[]} chatScopes
 * @property {KvEntrySize[]} kvEntries
 * @property {{registeredCount: number, registeredBytes: number, fileBytes: number}} media
 * @property {{dbBytes: number, walBytes: number, freelistBytes: number}} database
 * @property {{bytes: number, files: number}} cache
 * @property {{entries: number, bytes: number, heldBytes: number}} recycle
 */
/**
 * @typedef {Object} StorageCategory
 * @property {string} id
 * @property {string} name UI label (Chinese, the app's surface language).
 * @property {number} bytes
 * @property {string} sub Secondary line for the legend row.
 * @property {boolean} muted True when the category is empty (legend dims it).
 */
/**
 * @typedef {Object} StorageOverview
 * @property {number} logicalBytes Sum of the six categories.
 * @property {number} diskBytes Database + WAL + media files + cache + bin.
 * @property {number} chatBytes
 * @property {number} mediaBytes
 * @property {number} cardsBytes
 * @property {number} cardsCount Per-character card keys + the index.
 * @property {number} cacheBytes Cleanable base: cache dir + freelist.
 * @property {number} recycleBytes
 * @property {number} recycleEntries
 * @property {number} otherBytes
 * @property {number} freelistBytes
 * @property {number} cacheDirBytes
 * @property {number} cacheDirFiles
 * @property {number} webCacheBytes Alias of cacheDirBytes (the only web
 *     cache the app owns is the system cache directory).
 * @property {number} databaseBytes db file + WAL (reported under 其他).
 * @property {number} chatScopes Chat scope count.
 * @property {number} chatMessages Total stored messages.
 * @property {number} mediaFileBytes
 * @property {number} mediaRegisteredCount
 * @property {StorageCategory[]} categories Legend order.
 */

/** Per-character card keys (`rp_hub_character_card_<uuid>`). */
export const CHARACTER_CARD_KEY_PREFIX = 'rp_hub_character_card_';
export const CHARACTER_INDEX_KEY = 'rp_hub_character_index';

// Content keys: user-authored definition libraries (the 角色与设定 category
// together with the card keys). Kept as an explicit list — new content keys
// join the card category by adding them here (contract test pins the list).
export const CONTENT_KEYS = [
    'rp_hub_presets',
    'rp_hub_preset_groups',
    'rp_hub_deleted_default_presets',
    'rp_hub_deleted_default_v2_presets',
    'rp_hub_worldinfo',
    'rp_hub_global_worldinfo',
    'rp_hub_regex',
    'rp_hub_global_regex',
    'rp_hub_ui_templates',
    'rp_hub_global_ui_templates'
];

/**
 * Which overview bucket a kv entry belongs to.
 * @param {string} key
 * @returns {'cards' | 'content' | 'system'}
 */
export function classifyKvKey(key) {
    const storageKey = String(key);
    if (storageKey === CHARACTER_INDEX_KEY || storageKey.startsWith(CHARACTER_CARD_KEY_PREFIX)) return 'cards';
    if (CONTENT_KEYS.includes(storageKey)) return 'content';
    return 'system';
}

/**
 * @param {KvEntrySize[]} kvEntries
 * @returns {{cardsBytes: number, contentBytes: number, systemBytes: number, cardsCount: number}}
 */
export function summarizeKvEntries(kvEntries) {
    const totals = { cardsBytes: 0, contentBytes: 0, systemBytes: 0, cardsCount: 0 };
    for (const entry of (kvEntries || [])) {
        const bucket = classifyKvKey(entry.key);
        if (bucket === 'cards') {
            totals.cardsBytes += entry.bytes;
            totals.cardsCount += 1;
        } else if (bucket === 'content') {
            totals.contentBytes += entry.bytes;
        } else {
            totals.systemBytes += entry.bytes;
        }
    }
    return totals;
}

/**
 * @param {ChatScopeStat[]} chatScopes
 * @returns {{bytes: number, messages: number, scopes: number}}
 */
export function sumChatScopes(chatScopes) {
    const totals = { bytes: 0, messages: 0, scopes: 0 };
    for (const scope of (chatScopes || [])) {
        totals.bytes += scope.bytes;
        totals.messages += scope.messages;
        totals.scopes += 1;
    }
    return totals;
}

/**
 * Build the six-category overview from one native storageStats payload.
 * @param {NativeStorageStats} stats
 * @returns {StorageOverview}
 */
export function buildStorageOverview(stats) {
    /** @type {Partial<NativeStorageStats>} */
    const payload = stats || {};
    const chatScopes = payload.chatScopes || [];
    const chat = sumChatScopes(chatScopes);
    const kv = summarizeKvEntries(payload.kvEntries);
    const media = payload.media || { registeredCount: 0, registeredBytes: 0, fileBytes: 0 };
    const database = payload.database || { dbBytes: 0, walBytes: 0, freelistBytes: 0 };
    const cache = payload.cache || { bytes: 0, files: 0 };
    const recycle = payload.recycle || { entries: 0, bytes: 0, heldBytes: 0 };

    // Held media moved from the media category into the bin category; the
    // guard keeps a malformed payload from producing a negative figure.
    const heldBytes = Math.min(recycle.heldBytes || 0, media.fileBytes || 0);
    const mediaBytes = Math.max(0, (media.fileBytes || 0) - heldBytes);
    const cardsBytes = kv.cardsBytes + kv.contentBytes;
    const cacheBytes = (cache.bytes || 0) + (database.freelistBytes || 0);
    const otherBytes = kv.systemBytes + (database.dbBytes || 0) + (database.walBytes || 0);
    const recycleBytes = recycle.bytes || 0;
    const logicalBytes = chat.bytes + mediaBytes + cardsBytes + cacheBytes + recycleBytes + otherBytes;
    const diskBytes = (database.dbBytes || 0) + (database.walBytes || 0) + (media.fileBytes || 0)
        + (cache.bytes || 0) + recycleBytes;

    return {
        logicalBytes,
        diskBytes,
        chatBytes: chat.bytes,
        chatScopes: chat.scopes,
        chatMessages: chat.messages,
        mediaBytes,
        mediaFileBytes: media.fileBytes || 0,
        mediaRegisteredCount: media.registeredCount || 0,
        cardsBytes,
        cardsCount: kv.cardsCount,
        cacheBytes,
        cacheDirBytes: cache.bytes || 0,
        cacheDirFiles: cache.files || 0,
        webCacheBytes: cache.bytes || 0,
        freelistBytes: database.freelistBytes || 0,
        databaseBytes: (database.dbBytes || 0) + (database.walBytes || 0),
        recycleBytes,
        recycleEntries: recycle.entries || 0,
        otherBytes,
        categories: [
            { id: 'chat', name: '聊天记录', bytes: chat.bytes, sub: chat.scopes + ' 个会话 · ' + chat.messages + ' 条消息', muted: chat.bytes === 0 },
            { id: 'media', name: '图片', bytes: mediaBytes, sub: '头像与聊天图片', muted: mediaBytes === 0 },
            { id: 'cards', name: '角色与设定', bytes: cardsBytes, sub: kv.cardsCount + ' 张角色卡 · 预设与世界书', muted: cardsBytes === 0 },
            { id: 'cache', name: '缓存', bytes: cacheBytes, sub: '可安全清理', muted: cacheBytes === 0 },
            { id: 'bin', name: '回收站', bytes: recycleBytes, sub: recycleBytes === 0 ? '空' : recycle.entries + ' 项待过期', muted: recycleBytes === 0 },
            { id: 'other', name: '其他', bytes: otherBytes, sub: '设置、日志等系统数据', muted: false }
        ]
    };
}

/**
 * Format a byte count for the page: '0' for empty, KB below 0.1 MB, GB above
 * 1 GB with two decimals, MB with one decimal otherwise.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
    const size = Number(bytes) || 0;
    if (size <= 0) return '0';
    if (size < 100 * 1024) return Math.max(1, Math.round(size / 1024)) + ' KB';
    if (size < 1024 * 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
    return (size / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
