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

// ---- B2: per-role rows, ranking and tidy-up suggestions ----

/** Idle threshold (days since the scope's last write) for the tidy-up hint. */
export const IDLE_CHAT_DAYS = 90;
/** A card whose kv payload exceeds this is flagged as oversized. */
export const BIG_CARD_BYTES = 1.5 * 1024 * 1024;
const DAY_MS = 86400000;

/**
 * @typedef {Object} CharacterRef
 * @property {string} [uuid]
 * @property {string} [name]
 */
/**
 * @typedef {Object} ChatRow
 * @property {string} uuid Owning character uuid (orphan scopes keep their id).
 * @property {string} name Roster name, '' when orphaned.
 * @property {number} bytes All scopes of the role (mainline + branches).
 * @property {number} messages
 * @property {number} scopes Branch scopes included.
 * @property {boolean} orphan True when no roster character owns the scope.
 * @property {number} idleDays Days since the newest write.
 * @property {number} latestSaved
 */
/**
 * @typedef {Object} CardRow
 * @property {string} uuid
 * @property {string} name
 * @property {number} bytes kv payload bytes (0 when the card key is missing).
 * @property {boolean} big Over BIG_CARD_BYTES.
 */

/**
 * The character uuid a chat scope belongs to: mainline scope === uuid,
 * branch scopes are `<uuid>__branch__<id>` (the collector in app.mjs builds
 * scope ids this way).
 * @param {string} scopeId
 * @returns {string}
 */
export function scopeOwnerUuid(scopeId) {
    const id = String(scopeId);
    const cut = id.indexOf('__branch__');
    return cut >= 0 ? id.slice(0, cut) : id;
}

/**
 * One row per owning uuid: every scope of the role aggregated (mainline and
 * branch scopes share a row). Orphan scopes — no roster character with that
 * uuid — aggregate under their own id with orphan = true.
 * @param {NativeStorageStats} stats
 * @param {CharacterRef[]} characters
 * @param {number} [now] Clock for the idle figure; injectable for tests.
 * @returns {ChatRow[]}
 */
export function buildChatRows(stats, characters, now = Date.now()) {
    const roster = new Map();
    for (const character of (characters || [])) {
        if (character && character.uuid) roster.set(String(character.uuid), String(character.name || ''));
    }
    /** @type {Map<string, ChatRow>} */
    const rows = new Map();
    for (const scope of ((stats && stats.chatScopes) || [])) {
        const owner = scopeOwnerUuid(scope.scopeId);
        const existing = rows.get(owner);
        if (existing) {
            existing.bytes += scope.bytes;
            existing.messages += scope.messages;
            existing.scopes += 1;
            existing.latestSaved = Math.max(existing.latestSaved, scope.latestSaved);
        } else {
            rows.set(owner, {
                uuid: owner,
                name: roster.get(owner) || '',
                bytes: scope.bytes,
                messages: scope.messages,
                scopes: 1,
                orphan: !roster.has(owner),
                idleDays: scope.latestSaved ? Math.max(0, Math.floor((now - scope.latestSaved) / DAY_MS)) : 0,
                latestSaved: scope.latestSaved || 0
            });
        }
    }
    for (const row of rows.values()) {
        row.idleDays = row.latestSaved ? Math.max(0, Math.floor((now - row.latestSaved) / DAY_MS)) : 0;
    }
    return [...rows.values()];
}

/**
 * One row per roster character with its kv payload size.
 * @param {NativeStorageStats} stats
 * @param {CharacterRef[]} characters
 * @returns {CardRow[]}
 */
export function buildCardRows(stats, characters) {
    const sizes = new Map();
    for (const entry of ((stats && stats.kvEntries) || [])) {
        if (String(entry.key).startsWith(CHARACTER_CARD_KEY_PREFIX)) {
            sizes.set(String(entry.key).slice(CHARACTER_CARD_KEY_PREFIX.length), entry.bytes);
        }
    }
    return (characters || [])
        .filter((character) => character && character.uuid)
        .map((character) => {
            const bytes = sizes.get(String(character.uuid)) || 0;
            return {
                uuid: String(character.uuid),
                name: String(character.name || ''),
                bytes,
                big: bytes > BIG_CARD_BYTES
            };
        });
}

/**
 * The largest chats first.
 * @param {ChatRow[]} rows
 * @param {number} [limit]
 * @returns {ChatRow[]}
 */
export function buildChatRanking(rows, limit = 3) {
    return [...(rows || [])].sort((a, b) => b.bytes - a.bytes).slice(0, limit || 3);
}

/**
 * @typedef {Object} StorageSuggestion
 * @property {string} id
 * @property {string} title
 * @property {string} sub
 * @property {string} action Button label.
 * @property {{kind: 'chats'|'cards', filter: 'orphan'|'idle'|'big'}} [open] Detail list to open.
 * @property {'cache'} [cache] Marks the cache hint (the cleanable card handles it).
 */
/**
 * The four tidy-up hints (plan §3.3): orphaned chats, idle chats, oversized
 * cards, cleanable cache. Only entries with something to act on are returned.
 * @param {ChatRow[]} chatRows
 * @param {CardRow[]} cardRows
 * @param {StorageOverview} overview
 * @returns {StorageSuggestion[]}
 */
export function buildSuggestions(chatRows, cardRows, overview) {
    /** @type {StorageSuggestion[]} */
    const out = [];
    const orphans = (chatRows || []).filter((row) => row.orphan);
    if (orphans.length) {
        const bytes = orphans.reduce((sum, row) => sum + row.bytes, 0);
        out.push({
            id: 'orphan',
            title: orphans.length + ' 个会话的角色已删除',
            sub: '聊天记录已无法再打开，占用 ' + formatBytes(bytes),
            action: '查看',
            open: { kind: 'chats', filter: 'orphan' }
        });
    }
    const idle = (chatRows || []).filter((row) => !row.orphan && row.idleDays >= IDLE_CHAT_DAYS);
    if (idle.length) {
        const bytes = idle.reduce((sum, row) => sum + row.bytes, 0);
        out.push({
            id: 'idle',
            title: idle.length + ' 个会话超过 ' + IDLE_CHAT_DAYS + ' 天未活跃',
            sub: '共占用 ' + formatBytes(bytes),
            action: '查看',
            open: { kind: 'chats', filter: 'idle' }
        });
    }
    const big = (cardRows || []).filter((row) => row.big);
    if (big.length) {
        out.push({
            id: 'bigcard',
            title: big.length + ' 张角色卡体积偏大',
            sub: '内嵌设定过长，会拖慢角色列表加载',
            action: '查看',
            open: { kind: 'cards', filter: 'big' }
        });
    }
    if (overview && overview.cacheBytes > 0) {
        out.push({
            id: 'cache',
            title: '缓存占用 ' + formatBytes(overview.cacheBytes),
            sub: '网页缓存与数据库碎片，可安全清理',
            action: '清理',
            cache: 'cache'
        });
    }
    return out;
}
