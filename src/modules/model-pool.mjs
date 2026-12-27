// model-pool — the persisted model pool (2026-12-26).
//
// The pool replaces the three fixed chat slots (quality / balanced / fast).
// Every provider the user added owns an ordered list of entries in
// settings.modelPool; chat, vision and memory each bind to one
// (provider, model) pair, and the pickers list the enabled entries without
// touching the network. The /models catalogue stays a cache that only the
// "add model" sheet reads, so a relay that hides models from /models is no
// longer a dead end: names can be typed in by hand.
//
// Everything here is pure: plain reads and writes on the settings object it
// is handed, no fetches, no reactivity.
//
// Contract locks: tests/model-pool.test.mjs.

export const MODEL_POOL_VERSION = 1;

/**
 * @typedef {Object} ModelPoolEntry
 * @property {string} id       Model id exactly as the provider spells it.
 * @property {boolean} on      Listed in the pickers. Off keeps alias and tags.
 * @property {string} alias    Display name; '' shows the id.
 * @property {boolean} vision  Tagged as able to read images.
 */

/**
 * @typedef {Object} ProviderModelPair
 * @property {string} providerId
 * @property {string} modelId
 */

/**
 * @typedef {Object} ModelPoolSettings
 * @property {Record<string, ModelPoolEntry[]>} modelPool
 * @property {string} chatProviderId
 * @property {string} apiProviderId
 * @property {string} model
 * @property {string} visionModel
 * @property {string} visionModelProvider
 */

/**
 * @typedef {Object} MemoryBinding
 * @property {string} memoryProviderId
 * @property {string} classicModel
 */

/**
 * @typedef {Object} PoolEntryPatch
 * @property {boolean} [on]
 * @property {string} [alias]
 * @property {boolean} [vision]
 */

/**
 * One enabled entry as the pickers list it: the entry plus its provider.
 *
 * @typedef {ModelPoolEntry & { providerId: string }} PoolModelRow
 */

/**
 * The provider a chat request goes to when no chat provider is bound.
 *
 * @param {ModelPoolSettings} settings
 * @returns {string}
 */
export function resolveChatProviderId(settings) {
    return String(settings.chatProviderId || '').trim() || String(settings.apiProviderId || '').trim();
}

/**
 * @param {string} modelId
 * @param {PoolEntryPatch} [patch]
 * @returns {ModelPoolEntry}
 */
export function createPoolEntry(modelId, patch = {}) {
    return {
        id: String(modelId || '').trim(),
        on: patch.on !== false,
        alias: String(patch.alias || '').trim(),
        vision: patch.vision === true
    };
}

/**
 * The live entry list of one provider. Unknown providers read as an empty
 * list; the result is a fresh array so nothing can grow a shared default.
 *
 * @param {ModelPoolSettings} settings
 * @param {unknown} providerId
 * @returns {ModelPoolEntry[]}
 */
export function poolEntries(settings, providerId) {
    const list = settings.modelPool?.[String(providerId || '')];
    return Array.isArray(list) ? list : [];
}

/**
 * @param {ModelPoolSettings} settings
 * @param {unknown} providerId
 * @param {unknown} modelId
 * @returns {ModelPoolEntry|null}
 */
export function findPoolEntry(settings, providerId, modelId) {
    const id = String(modelId || '');
    return poolEntries(settings, providerId).find(entry => entry.id === id) || null;
}

/**
 * Enabled entries of one provider — the number the provider row shows.
 *
 * @param {ModelPoolSettings} settings
 * @param {unknown} providerId
 * @returns {number}
 */
export function poolCount(settings, providerId) {
    return poolEntries(settings, providerId).filter(entry => entry.on).length;
}

/**
 * Add a model to a provider's pool unless it is already there. New entries
 * land at the end and are enabled; an existing entry keeps its alias and
 * tags and only takes the patch.
 *
 * @param {ModelPoolSettings} settings
 * @param {string} providerId
 * @param {string} modelId
 * @param {PoolEntryPatch} [patch]
 * @returns {ModelPoolEntry|null} The entry, or null for a blank model id.
 */
export function addToPool(settings, providerId, modelId, patch = {}) {
    const entry = createPoolEntry(modelId, patch);
    if (!entry.id || !providerId) return null;
    if (!settings.modelPool || typeof settings.modelPool !== 'object' || Array.isArray(settings.modelPool)) {
        settings.modelPool = {};
    }
    const existing = findPoolEntry(settings, providerId, entry.id);
    if (existing) {
        if (patch.on !== undefined) existing.on = patch.on === true;
        if (patch.alias !== undefined) existing.alias = String(patch.alias || '').trim();
        if (patch.vision !== undefined) existing.vision = patch.vision === true;
        return existing;
    }
    settings.modelPool[providerId] = [...poolEntries(settings, providerId), entry];
    return entry;
}

/**
 * Drop an entry together with its alias and tags. Callers release the
 * bindings that point at it (see releasePoolPair) before or after — the
 * entry is gone either way.
 *
 * @param {ModelPoolSettings} settings
 * @param {string} providerId
 * @param {string} modelId
 * @returns {ModelPoolEntry|null} The removed entry, null when it was not in the pool.
 */
export function removeFromPool(settings, providerId, modelId) {
    const list = poolEntries(settings, providerId);
    const index = list.findIndex(entry => entry.id === String(modelId || ''));
    if (index === -1) return null;
    return list.splice(index, 1)[0] || null;
}

/**
 * @param {ModelPoolSettings} settings
 * @param {string} providerId
 * @param {string} modelId
 * @param {boolean} on
 * @returns {boolean} False when the entry does not exist.
 */
export function setPoolEnabled(settings, providerId, modelId, on) {
    const entry = findPoolEntry(settings, providerId, modelId);
    if (!entry) return false;
    entry.on = on === true;
    return true;
}

/**
 * Every enabled entry across providers, in pool order — what the pickers list.
 *
 * @param {ModelPoolSettings} settings
 * @returns {PoolModelRow[]}
 */
export function listPoolModels(settings) {
    /** @type {PoolModelRow[]} */
    const output = [];
    Object.keys(settings.modelPool || {}).forEach(providerId => {
        poolEntries(settings, providerId).forEach(entry => {
            if (entry.on) output.push({ ...entry, providerId });
        });
    });
    return output;
}

/**
 * @param {ProviderModelPair|null|undefined} a
 * @param {ProviderModelPair|null|undefined} b
 * @returns {boolean}
 */
export function samePair(a, b) {
    return Boolean(a && b && a.providerId === b.providerId && a.modelId === b.modelId);
}

/**
 * Let go of a pool entry's bindings once it is switched off or removed:
 * vision and memory that point at it are cleared, and the chat model moves
 * to the next enabled entry so a request is never sent with a stale model.
 * An empty vision provider is the legacy "rides the chat provider" binding
 * and counts as the chat provider here.
 *
 * @param {ModelPoolSettings} settings
 * @param {Partial<MemoryBinding>|null|undefined} memorySettings
 * @param {ProviderModelPair} pair
 * @returns {{ chatSwitched: boolean }} Whether the chat model found a successor.
 */
export function releasePoolPair(settings, memorySettings, pair) {
    const chatProviderId = resolveChatProviderId(settings);
    const visionProvider = String(settings.visionModelProvider || '').trim() || chatProviderId;
    if (pair.modelId === settings.visionModel && pair.providerId === visionProvider) {
        settings.visionModel = '';
        settings.visionModelProvider = '';
    }
    const memoryProvider = String(memorySettings?.memoryProviderId || '').trim() || chatProviderId;
    if (memorySettings && pair.modelId === String(memorySettings.classicModel || '') && pair.providerId === memoryProvider) {
        memorySettings.classicModel = '';
    }
    if (pair.modelId !== settings.model || pair.providerId !== chatProviderId) return { chatSwitched: false };
    const next = listPoolModels(settings)[0] || null;
    settings.model = next ? next.id : '';
    settings.chatProviderId = next ? next.providerId : '';
    return { chatSwitched: Boolean(next) };
}

/**
 * Which bindings point at a pool entry: 'chat', 'vision' or 'memory'. An
 * empty vision or memory provider means "follow the chat provider".
 *
 * @param {ModelPoolSettings} settings
 * @param {Partial<MemoryBinding>|null|undefined} memorySettings
 * @param {ProviderModelPair} pair
 * @returns {string[]}
 */
export function poolEntryUses(settings, memorySettings, pair) {
    const chatProviderId = resolveChatProviderId(settings);
    /** @type {string[]} */
    const uses = [];
    if (pair.modelId === settings.model && pair.providerId === chatProviderId) uses.push('chat');
    const visionProvider = String(settings.visionModelProvider || '').trim() || chatProviderId;
    if (pair.modelId === settings.visionModel && pair.providerId === visionProvider) uses.push('vision');
    const memoryProvider = String(memorySettings?.memoryProviderId || '').trim() || chatProviderId;
    if (pair.modelId === String(memorySettings?.classicModel || '') && pair.providerId === memoryProvider) uses.push('memory');
    return uses;
}

/**
 * One-time migration from the three chat slots to the pool (runs when
 * modelPoolVersion is below the current version). The slots, the live chat
 * model, the vision model and the memory model all land in the pool; a
 * legacy vision binding (no provider) is frozen to the chat provider so the
 * request keeps going where it went before. The slot fields are deleted —
 * same stance as the 2026-09-06 slot migration: no silent downgrade.
 *
 * @param {ModelPoolSettings & Record<string, unknown>} settings
 * @param {Partial<MemoryBinding>|null|undefined} memorySettings
 * @param {(providerId: string) => boolean} isValidProvider
 * @returns {boolean} True when the migration ran.
 */
export function migrateToModelPool(settings, memorySettings, isValidProvider) {
    if (Number(settings.modelPoolVersion || 0) >= MODEL_POOL_VERSION) return false;
    if (!settings.modelPool || typeof settings.modelPool !== 'object' || Array.isArray(settings.modelPool)) {
        settings.modelPool = {};
    }
    const chatProviderId = resolveChatProviderId(settings);
    /**
     * @param {string} providerId
     * @param {unknown} modelId
     * @param {PoolEntryPatch} [patch]
     */
    const keep = (providerId, modelId, patch) => {
        const pid = String(providerId || '').trim();
        const mid = String(modelId || '').trim();
        if (!pid || !mid || !isValidProvider(pid) || findPoolEntry(settings, pid, mid)) return;
        settings.modelPool[pid] = [...poolEntries(settings, pid), createPoolEntry(mid, patch)];
    };
    /** @type {[string, string][]} */
    const slots = [
        ['qualityModel', 'qualityModelProvider'],
        ['balancedModel', 'balancedModelProvider'],
        ['fastModel', 'fastModelProvider']
    ];
    for (const [modelKey, providerKey] of slots) {
        keep(String(settings[providerKey] || '').trim() || chatProviderId, settings[modelKey]);
    }
    keep(chatProviderId, settings.model);
    if (String(settings.visionModel || '').trim()) {
        if (!String(settings.visionModelProvider || '').trim()) settings.visionModelProvider = chatProviderId;
        keep(settings.visionModelProvider, settings.visionModel, { vision: true });
    }
    keep(
        String(memorySettings?.memoryProviderId || '').trim() || chatProviderId,
        memorySettings?.classicModel
    );
    for (const key of [...slots.flat(), 'slotProviderBindingVersion']) delete settings[key];
    settings.modelPoolVersion = MODEL_POOL_VERSION;
    return true;
}

/**
 * One-time migration of the hidden-providers list into the added-providers
 * list. A built-in counts as added when it has a key, holds pool entries or
 * is still bound (browsed, chat, vision, memory); a built-in the user hid
 * is only kept when one of those bindings still needs it.
 *
 * @param {Object} settings
 * @param {string} [settings.apiProviderId]
 * @param {string} [settings.chatProviderId]
 * @param {string} [settings.visionModelProvider]
 * @param {unknown} [settings.addedApiProviders]
 * @param {unknown} [settings.hiddenApiProviders]
 * @param {unknown} [settings.apiProviderKeys]
 * @param {Record<string, ModelPoolEntry[]>} [settings.modelPool]
 * @param {Partial<MemoryBinding>|null|undefined} memorySettings
 * @param {readonly string[]} builtinIds
 * @returns {boolean} True when the migration ran.
 */
export function migrateAddedProviders(settings, memorySettings, builtinIds) {
    // The caller decides what counts as "already migrated": this returns as
    // soon as the list is an array, so the loader must not hand it the live
    // reactive's list (defaults plus whatever normalize() pushed — see
    // useDataLoader, 2026-12-27).
    if (Array.isArray(settings.addedApiProviders)) return false;
    const keys = settings.apiProviderKeys && typeof settings.apiProviderKeys === 'object'
        ? /** @type {Record<string, unknown>} */ (settings.apiProviderKeys)
        : {};
    const hidden = Array.isArray(settings.hiddenApiProviders)
        ? settings.hiddenApiProviders.map(id => String(id))
        : [];
    const bound = new Set([
        settings.apiProviderId, settings.chatProviderId, settings.visionModelProvider, memorySettings?.memoryProviderId
    ].map(id => String(id || '').trim()).filter(Boolean));
    settings.addedApiProviders = builtinIds.filter(id => {
        if (bound.has(id)) return true;
        if (hidden.includes(id)) return false;
        return String(keys[id] || '').trim() !== '' || poolEntries(/** @type {ModelPoolSettings} */ (settings), id).length > 0;
    });
    delete settings.hiddenApiProviders;
    return true;
}

/**
 * @param {ModelPoolEntry} entry
 * @returns {string} What the pickers show for the entry.
 */
export function poolEntryLabel(entry) {
    return entry.alias || entry.id;
}
