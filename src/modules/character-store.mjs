// character-store — per-row characters persistence (data-safety P2-B)
//
// The single writer for the character roster. The legacy single 1MB
// rp_hub_characters blob is replaced by per-card keys plus a small index:
//
//   rp_hub_character_index       = [{ uuid, name, createdAt, favoriteAt? }, ...]
//   rp_hub_character_card_<uuid> = { ...complete character card... }
//
// Runtime shape is unchanged — characters.value stays a full card-object
// array; only the persistence layer swaps. persistCharactersNow() is the
// ONE write path (D13): every former scattered write site (saveData segment
// A, saveConversationMutationNow, both uuid backfills, the load-time
// normalization writeback) funnels through it. Writes are diffed against an
// FNV-1a baseline (D12, dirty detection only) so a typical single-card edit
// lands ~index + 1 card (~37KB) instead of the whole 1MB roster, and a bad
// write can only hurt one card (the 10-19 structural fix).
//
// The legacy blob itself is DELETED once the migration lands (P2-E, D9's
// endpoint): the per-row keys + index are the only roster storage, and the
// backup-restore bridge is the new-format data itself (a v2 backup re-runs
// the migration on launch, P2-B proven). Rolled-back old apps can no longer
// restore a v3 backup anyway (the manifest databaseVersion check rejects
// it), so keeping the blob served nobody.
//
// Pure module: receives its collaborators through deps (AGENTS.md §2.1);
// no state beyond the baseline map owned by the factory instance.

import { generateUUID } from './utils.mjs';

// Full storage keys (the app.mjs storageKey()/scopedStorageKey() shapes).
export const CHARACTER_INDEX_STORAGE_KEY = 'rp_hub_character_index';
export const LEGACY_CHARACTERS_STORAGE_KEY = 'rp_hub_characters';
export const characterCardStorageKey = (uuid) => `rp_hub_character_card_${uuid}`;

// 32-bit FNV-1a over the serialized card text. Hand-rolled on purpose
// (D12): no crypto dependency, O(1) memory per card. A hash collision can
// at worst skip rewriting one unchanged card — dirty detection, NOT an
// integrity checksum, and must never be promoted to one.
export const fnv1a32 = (text) => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
};

export function createCharacterStore(deps) {
    const {
        // () => the live roster (characters.value) — read at call time
        getCharacters,
        // () => initialized StorageRepository handle (or null)
        getRepository,
        // app.mjs Vue-aware unwrap (toRaw + recursion) — cards are reactive
        unwrapForStorage,
        // diagnostics journal (optional; the store must work without it)
        logStorageEvent
    } = deps;

    // uuid -> hash of the json as last successfully persisted.
    const baseline = new Map();

    const serializeCard = (card) => JSON.stringify(unwrapForStorage(card));

    // Recompute the baseline from the current roster (load path: the cards
    // just loaded ARE the persisted state).
    const rebuildBaseline = () => {
        baseline.clear();
        for (const card of (getCharacters() || [])) {
            if (!card || !card.uuid) continue;
            baseline.set(String(card.uuid), fnv1a32(serializeCard(card)));
        }
    };

    // D11: index entries carry the tie-break fields (name display, createdAt
    // ordering, favoriteAt pin ordering) plus the array order itself; sorting
    // stays derived at render time, never persisted.
    const buildIndexEntry = (plain) => {
        const entry = {
            uuid: String(plain.uuid),
            name: typeof plain.name === 'string' ? plain.name : '',
            createdAt: plain.createdAt || 0
        };
        if (plain.favoriteAt !== undefined) entry.favoriteAt = plain.favoriteAt;
        return entry;
    };

    const unwrapRoster = () => {
        const unwrapped = [];
        for (const card of (getCharacters() || [])) {
            if (!card) continue;
            const plain = unwrapForStorage(card);
            if (!plain.uuid) {
                // D10 parity: a card without a uuid cannot own a per-row key.
                // The load path assigns these before any save can run; this
                // is the defensive counterpart (expected zero occurrences).
                const uuid = generateUUID();
                plain.uuid = uuid;
                card.uuid = uuid;
                logStorageEvent?.('character_uuid_assigned', { uuidChars: uuid.length });
            }
            unwrapped.push(plain);
        }
        return unwrapped;
    };

    // The single write point. Diffes the roster against the baseline and
    // lands dirty cards + a full index rewrite in one atomic setMany;
    // removals are reaped after the index no longer references them (an
    // interrupted reap leaves a harmless orphan key, an interrupted index
    // write must never reference a reaped key). Baseline updates only after
    // success; failures journal kv_save_failed and propagate.
    const persistCharactersNow = async () => {
        const repository = getRepository();
        if (!repository) throw new Error('[CharacterStore] storage repository is not initialized');
        const plainCards = unwrapRoster();

        const dirty = [];
        const indexPayload = [];
        for (const plain of plainCards) {
            const uuid = String(plain.uuid);
            const hash = fnv1a32(JSON.stringify(plain));
            indexPayload.push(buildIndexEntry(plain));
            if (baseline.get(uuid) !== hash) {
                dirty.push({ uuid, plain, hash });
            }
        }

        const removed = [...baseline.keys()].filter(uuid => !plainCards.some(plain => String(plain.uuid) === uuid));

        // setMany takes VALUES (it serializes + clones internally); the
        // baseline hash above is computed over the exact same bytes
        // (JSON.stringify of the unwrapped plain object is stable).
        const entries = dirty.map(item => ({ key: characterCardStorageKey(item.uuid), value: item.plain }));
        entries.push({ key: CHARACTER_INDEX_STORAGE_KEY, value: indexPayload });
        try {
            await repository.setMany(entries);
        } catch (error) {
            logStorageEvent?.('kv_save_failed', { error });
            throw error;
        }
        for (const uuid of removed) {
            await repository.remove(characterCardStorageKey(uuid));
        }

        for (const item of dirty) baseline.set(item.uuid, item.hash);
        for (const uuid of removed) baseline.delete(uuid);
        return { total: plainCards.length, written: dirty.length, removed: removed.length };
    };

    // One-shot migration of the legacy blob (plan §5.3 branch 3): the cards
    // arrive already normalized (uuid/createdAt/scenario/templates); this
    // writes every per-card key plus the index in ONE atomic transaction,
    // then DELETES the legacy blob (P2-E — D9's freeze was the interim
    // state). An interrupted migration simply re-runs on the next launch
    // (CONFLICT_REPLACE makes the card writes idempotent); a failed blob
    // delete throws into the load-failure guard — the roster is already
    // safe, but the session must not write while storage misbehaves.
    // Returns the number of migrated cards.
    const migrateLegacyCharacters = async (normalizedCards) => {
        const repository = getRepository();
        if (!repository) throw new Error('[CharacterStore] storage repository is not initialized');
        const cards = (normalizedCards || []).filter(Boolean);
        const entries = cards.map(card => {
            const plain = unwrapForStorage(card);
            if (!plain.uuid) throw new Error('[CharacterStore] migration requires normalized cards with uuids');
            return { key: characterCardStorageKey(String(plain.uuid)), value: plain };
        });
        entries.push({
            key: CHARACTER_INDEX_STORAGE_KEY,
            value: cards.map(card => buildIndexEntry(unwrapForStorage(card)))
        });
        try {
            await repository.setMany(entries);
        } catch (error) {
            logStorageEvent?.('kv_save_failed', { error });
            throw error;
        }
        try {
            await repository.remove(LEGACY_CHARACTERS_STORAGE_KEY);
        } catch (error) {
            logStorageEvent?.('legacy_blob_delete_failed', { error });
            throw error;
        }
        logStorageEvent?.('legacy_characters_migrated', { count: cards.length });
        rebuildBaseline();
        return cards.length;
    };

    // Fresh install (plan §5.3 branch 4): an empty index so the roster is
    // queryable from the very first save; the legacy blob is never touched.
    const writeEmptyIndex = async () => {
        const repository = getRepository();
        if (!repository) throw new Error('[CharacterStore] storage repository is not initialized');
        await repository.setMany([{ key: CHARACTER_INDEX_STORAGE_KEY, value: [] }]);
        baseline.clear();
    };

    return { persistCharactersNow, rebuildBaseline, migrateLegacyCharacters, writeEmptyIndex };
}
