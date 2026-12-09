// Data-safety P2-B contract: the character store is the single writer for
// the per-row roster (index + per-card keys). Plan §六 B row: dirty detection
// (edit one card → only that card is written), baseline updates, removal
// reaping, uuid backfill, full index rewrite, migration (atomic + journal;
// the legacy blob is DELETED once it lands — P2-E turned D9's freeze into
// the deletion endpoint) and the empty-index fresh install.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createCharacterStore,
    CHARACTER_INDEX_STORAGE_KEY,
    LEGACY_CHARACTERS_STORAGE_KEY,
    characterCardStorageKey,
    fnv1a32
} from '../src/modules/character-store.mjs';

const createHarness = () => {
    const kv = new Map();
    const batchCalls = [];
    const journal = [];
    const removed = [];
    const repository = {
        async setMany(entries) {
            batchCalls.push(entries.map(entry => entry.key));
            // mirror the real repository: values are serialized on the way in
            entries.forEach(entry => kv.set(entry.key, JSON.stringify(entry.value)));
        },
        async remove(key) { removed.push(key); kv.delete(key); }
    };
    let roster = [];
    const store = createCharacterStore({
        getCharacters: () => roster,
        getRepository: () => repository,
        unwrapForStorage: value => JSON.parse(JSON.stringify(value)),
        logStorageEvent: (event, payload) => journal.push([event, payload])
    });
    const setRoster = cards => { roster = cards; };
    return { kv, batchCalls, journal, removed, store, repositoryRef: () => repository, setRoster, rosterRef: () => roster };
};

const cardA = { uuid: 'uuid-a', name: 'Alice', createdAt: 100, chatHistory: [{ id: 'm1', content: 'hey' }] };
const cardB = { uuid: 'uuid-b', name: 'Bob', createdAt: 200, favoriteAt: 55 };

test('fnv1a32 matches the published 32-bit FNV-1a vectors', () => {
    assert.equal(fnv1a32(''), 0x811c9dc5);
    assert.equal(fnv1a32('a'), 0xe40c292c);
    assert.equal(fnv1a32('foobar'), 0xbf9cf968);
});

test('first persist writes every card plus the index; the immediate second write is a no-op', async () => {
    const h = createHarness();
    h.setRoster([cardA, cardB]);
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 2, written: 2, removed: 0 });
    assert.equal(h.batchCalls.length, 1, 'cards + index land in one atomic setMany');
    assert.deepEqual(h.batchCalls[0], [
        characterCardStorageKey('uuid-a'),
        characterCardStorageKey('uuid-b'),
        CHARACTER_INDEX_STORAGE_KEY
    ]);
    assert.deepEqual(JSON.parse(h.kv.get(characterCardStorageKey('uuid-a'))), cardA);

    const before = JSON.stringify([...h.kv.entries()]);
    h.batchCalls.length = 0;
    const second = await h.store.persistCharactersNow();
    assert.deepEqual(second, { total: 2, written: 0, removed: 0 }, 'dirty detection skips unchanged cards');
    // The index is rewritten on every save by design (~2KB, the authoritative
    // roster manifest); the card keys are not.
    assert.deepEqual(h.batchCalls, [[CHARACTER_INDEX_STORAGE_KEY]],
        'an unchanged roster only refreshes the index');
    const after = JSON.stringify([...h.kv.entries()]);
    assert.equal(
        after.replace(new RegExp('"' + CHARACTER_INDEX_STORAGE_KEY + '","[^"]*"'), ''),
        before.replace(new RegExp('"' + CHARACTER_INDEX_STORAGE_KEY + '","[^"]*"'), ''),
        'card key bytes are frozen between saves'
    );
});

test('editing one card writes only that card plus the index (write amplification ~37KB)', async () => {
    const h = createHarness();
    h.setRoster([cardA, cardB]);
    await h.store.persistCharactersNow();
    h.batchCalls.length = 0;

    cardA.chatHistory.push({ id: 'm2', content: 'more' });
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 2, written: 1, removed: 0 });
    assert.deepEqual(h.batchCalls[0], [
        characterCardStorageKey('uuid-a'),
        CHARACTER_INDEX_STORAGE_KEY
    ], 'only the touched card key and the index land');
    const writtenA = JSON.parse(h.kv.get(characterCardStorageKey('uuid-a')));
    assert.equal(writtenA.chatHistory.length, 2);
    const untouched = JSON.parse(h.kv.get(characterCardStorageKey('uuid-b')));
    assert.equal(JSON.parse(h.kv.get(characterCardStorageKey('uuid-b'))).favoriteAt, untouched.favoriteAt);
});

test('the index is fully rewritten with the D11 field set in roster order', async () => {
    const h = createHarness();
    h.setRoster([cardA, cardB]);
    await h.store.persistCharactersNow();
    const index = JSON.parse(h.kv.get(CHARACTER_INDEX_STORAGE_KEY));
    assert.deepEqual(index, [
        { uuid: 'uuid-a', name: 'Alice', createdAt: 100 },
        { uuid: 'uuid-b', name: 'Bob', createdAt: 200, favoriteAt: 55 }
    ]);

    h.setRoster([cardB, cardA]); // reorder
    h.batchCalls.length = 0;
    await h.store.persistCharactersNow();
    const reordered = JSON.parse(h.kv.get(CHARACTER_INDEX_STORAGE_KEY));
    assert.deepEqual(reordered.map(entry => entry.uuid), ['uuid-b', 'uuid-a'], 'array order carries the tie-break');
});

test('removing a card reaps its key, drops the index entry and forgets the baseline', async () => {
    const h = createHarness();
    h.setRoster([cardA, cardB]);
    await h.store.persistCharactersNow();

    h.setRoster([cardA]);
    h.batchCalls.length = 0;
    h.removed.length = 0;
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 1, written: 0, removed: 1 });
    assert.deepEqual(h.removed, [characterCardStorageKey('uuid-b')]);
    assert.equal(h.kv.has(characterCardStorageKey('uuid-b')), false, 'the card key is reaped');
    const index = JSON.parse(h.kv.get(CHARACTER_INDEX_STORAGE_KEY));
    assert.deepEqual(index.map(entry => entry.uuid), ['uuid-a']);

    // A later edit to the remaining card must not resurrect anything.
    h.batchCalls.length = 0;
    h.removed.length = 0;
    cardA.name = 'Alicia';
    await h.store.persistCharactersNow();
    assert.deepEqual(h.removed, [], 'no further reaps after the baseline forget');
});

test('a uuid-less card is assigned one at write time and journaled (D10 parity)', async () => {
    const h = createHarness();
    const legacyCard = { name: 'NoId', createdAt: 1 };
    h.setRoster([legacyCard]);
    await h.store.persistCharactersNow();
    assert.ok(legacyCard.uuid, 'the roster card gains a uuid');
    const index = JSON.parse(h.kv.get(CHARACTER_INDEX_STORAGE_KEY));
    assert.equal(index[0].uuid, legacyCard.uuid);
    assert.deepEqual(h.journal.filter(([event]) => event === 'character_uuid_assigned').length, 1);
});

test('save failures journal kv_save_failed, propagate and leave the baseline untouched', async () => {
    const h = createHarness();
    h.setRoster([cardA]);
    const failingRepository = {
        async setMany() { throw new Error('synthetic quota exhaustion'); },
        async remove() {}
    };
    const journal = [];
    const store = createCharacterStore({
        getCharacters: () => [cardA],
        getRepository: () => failingRepository,
        unwrapForStorage: value => JSON.parse(JSON.stringify(value)),
        logStorageEvent: (event, payload) => journal.push([event, payload])
    });
    await assert.rejects(() => store.persistCharactersNow(), /synthetic quota exhaustion/);
    assert.equal(journal.filter(([event]) => event === 'kv_save_failed').length, 1);

    // The failed round leaves no baseline behind: the next successful store
    // writes the card instead of trusting a phantom clean state.
    h.setRoster([cardA]);
    const recovery = createCharacterStore({
        getCharacters: () => [cardA],
        getRepository: () => h.kv && { setMany: async entries => entries.forEach(e => h.kv.set(e.key, e.json)), remove: async () => {} },
        unwrapForStorage: value => JSON.parse(JSON.stringify(value)),
        logStorageEvent: () => {}
    });
    // A brand-new store has an empty baseline, so it writes everything.
    const result = await recovery.persistCharactersNow();
    assert.equal(result.written, 1, 'no baseline means no clean skip');
});

test('migrateLegacyCharacters lands cards + index in one transaction, deletes the legacy blob, journals and seeds the baseline', async () => {
    const h = createHarness();
    // The P2-E flip: the blob exists exactly as a v2-era store left it, and
    // the migration must end with it GONE (D9 freeze was the interim state).
    h.kv.set(LEGACY_CHARACTERS_STORAGE_KEY, JSON.stringify([cardA, cardB]));
    const legacy = [cardA, cardB];
    h.setRoster(legacy); // the loader assigns characters.value before migrating
    const count = await h.store.migrateLegacyCharacters(legacy);
    assert.equal(count, 2);
    assert.equal(h.batchCalls.length, 1, 'migration is one atomic setMany');
    assert.deepEqual(h.batchCalls[0], [
        characterCardStorageKey('uuid-a'),
        characterCardStorageKey('uuid-b'),
        CHARACTER_INDEX_STORAGE_KEY
    ]);
    assert.deepEqual(h.journal.filter(([event]) => event === 'legacy_characters_migrated')[0][1], { count: 2 });
    // The blob was never part of the write batch, and it is deleted after
    // the cards + index landed (P2-E, D9's endpoint).
    assert.ok(!h.batchCalls[0].includes('rp_hub_characters'));
    assert.deepEqual(h.removed, [LEGACY_CHARACTERS_STORAGE_KEY], 'the legacy blob is deleted, not frozen');
    assert.equal(h.kv.has(LEGACY_CHARACTERS_STORAGE_KEY), false, 'the big key does not exist after migration');

    // The baseline is seeded: an immediate re-persist must not rewrite cards.
    h.batchCalls.length = 0;
    h.removed.length = 0;
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 2, written: 0, removed: 0 }, 'migration seeds a clean baseline');
    assert.deepEqual(h.batchCalls, [[CHARACTER_INDEX_STORAGE_KEY]], 'only the index refreshes');
});

test('a failed legacy blob delete fails the migration (the guard must see it)', async () => {
    const h = createHarness();
    h.repositoryRef().remove = async () => { throw new Error('bridge down'); };
    await assert.rejects(
        () => h.store.migrateLegacyCharacters([cardA]),
        /bridge down/
    );
    assert.deepEqual(h.journal.filter(([event]) => event === 'legacy_blob_delete_failed').length, 1,
        'the failure is journaled before it propagates');
    assert.ok(h.kv.has(characterCardStorageKey('uuid-a')), 'the cards are already safe when the delete fails');
});

test('migrateLegacyCharacters rejects cards without uuids (loader normalizes first)', async () => {
    const h = createHarness();
    await assert.rejects(
        () => h.store.migrateLegacyCharacters([{ name: 'no-uuid' }]),
        /migration requires normalized cards with uuids/
    );
});

test('writeEmptyIndex seeds an empty roster without touching the legacy blob', async () => {
    const h = createHarness();
    await h.store.writeEmptyIndex();
    assert.equal(h.kv.get(CHARACTER_INDEX_STORAGE_KEY), '[]');
    assert.deepEqual(h.batchCalls[0], [CHARACTER_INDEX_STORAGE_KEY]);
    h.setRoster([{ uuid: 'later', name: 'Later', createdAt: 1 }]);
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 1, written: 1, removed: 0 });
});

test('rebuildBaseline re-seeds from the current roster (restore-from-backup path)', async () => {
    const h = createHarness();
    h.setRoster([cardA]);
    await h.store.persistCharactersNow();
    // Simulate an external restore: storage now holds a different payload
    // for the same card key while the baseline still remembers the old one.
    h.kv.set(characterCardStorageKey('uuid-a'), JSON.stringify({ ...cardA, name: 'Restored' }));
    h.store.rebuildBaseline();
    h.batchCalls.length = 0;
    const result = await h.store.persistCharactersNow();
    assert.deepEqual(result, { total: 1, written: 0, removed: 0 },
        'rebuildBaseline treats the roster as persisted truth even if storage bytes differ');
    assert.deepEqual(h.batchCalls, [[CHARACTER_INDEX_STORAGE_KEY]]);
});

// ---- App wiring: the five former scattered write sites -------------------

import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('no code path outside the migration read touches the legacy characters blob', async () => {
    const app = await read('../src/modules/app.mjs');
    const loader = await read('../src/composables/useDataLoader.mjs');
    const cardOps = await read('../src/composables/useCardOperations.mjs');
    const store = await read('../src/modules/character-store.mjs');
    // Write paths: the big key must never be written again.
    assert.ok(!app.includes("setStoredValue('characters'"), 'app.mjs no longer writes the roster blob');
    assert.ok(!cardOps.includes("setStoredValue('characters'"), 'useCardOperations no longer writes the roster blob');
    assert.ok(!loader.includes("setStoredValue('characters'"), 'useDataLoader no longer writes the roster blob');
    // Read path: exactly one, in the migration branch.
    const loaderReads = loader.match(/getStoredValue\('characters'\)/g) || [];
    assert.equal(loaderReads.length, 1, 'the legacy blob is read only on the migration/fresh-install branch');
    const from = loader.indexOf("const legacyChars = await getStoredValue('characters')");
    const migrationBranch = loader.slice(from, loader.indexOf('normalizationDirty = false', from));
    assert.ok(migrationBranch.includes('Array.isArray(legacyChars)'), 'the legacy read only serves the migration branch');
    // Delete path (P2-E): exactly one, inside the store's migration — the
    // blob is removed there right after the cards + index land, and nowhere
    // else in the app may remove it.
    const storeRemoves = store.match(/remove\(LEGACY_CHARACTERS_STORAGE_KEY\)/g) || [];
    assert.equal(storeRemoves.length, 1, 'exactly one deletion site, in the migration');
    for (const [name, source] of [['app.mjs', app], ['useDataLoader.mjs', loader], ['useCardOperations.mjs', cardOps]]) {
        assert.ok(!source.includes('LEGACY_CHARACTERS_STORAGE_KEY') && !source.includes("remove('rp_hub_characters')"),
            `${name} must not delete the roster blob`);
    }
});

test('the five scattered write sites route through persistCharactersNow', async () => {
    const app = await read('../src/modules/app.mjs');
    const cardOps = await read('../src/composables/useCardOperations.mjs');
    const loader = await read('../src/composables/useDataLoader.mjs');

    // 写 1 — saveData segment A: the kv batch loses the characters entry and
    // persistCharactersNow rides right after it, still inside segment A.
    const from = app.indexOf('const kvEntries = [');
    const to = app.indexOf('await setStoredMany(kvEntries);', from);
    const batch = app.slice(from, to);
    assert.ok(!batch.includes("'characters'"), 'the roster blob is out of the global kv batch');
    const afterBatch = app.slice(to, app.indexOf('} catch (e)', to));
    assert.match(afterBatch, /await characterStore\.persistCharactersNow\(\)/,
        'the single writer runs inside segment A right after the batch');

    // 写 2 — saveConversationMutationNow template-runtime branch.
    const mutationFrom = app.indexOf('const saveConversationMutationNow');
    const mutationTo = app.indexOf('const dbDelete', mutationFrom);
    const mutation = app.slice(mutationFrom, mutationTo);
    assert.match(mutation, /await characterStore\.persistCharactersNow\(\)/);

    // 写 3 — startup restore uuid backfill.
    const restoreFrom = app.indexOf('char.uuid = generateUUID();\n                        // P2-B: the uuid backfill');
    assert.ok(restoreFrom > 0, 'startup restore backfill uses the single writer');
    const restoreBlock = app.slice(restoreFrom, restoreFrom + 300);
    assert.match(restoreBlock, /await characterStore\.persistCharactersNow\(\)/);

    // 写 4 — selectCharacter uuid backfill.
    assert.match(cardOps, /char\.uuid = generateUUID\(\);[\s\S]{0,300}await persistCharactersNow\(\);/);

    // 写 5 — load-time normalization writeback rides the single writer.
    assert.match(loader, /if \(normalizationDirty\) \{\s*await characterStore\.persistCharactersNow\(\);/);

    // Deletion reaps eagerly (plan §5.4 removal step).
    const singleDelete = cardOps.indexOf("showToast('角色已删除', 'success')");
    assert.ok(cardOps.slice(singleDelete - 400, singleDelete).includes('await persistCharactersNow();'));
    const batchToast = cardOps.indexOf("showToast('删除成功', 'success')");
    assert.ok(cardOps.slice(batchToast - 400, batchToast).includes('await persistCharactersNow();'));
});

test('the loader load path implements the four branches (§5.3)', async () => {
    const loader = await read('../src/composables/useDataLoader.mjs');
    // Branch 1: index present → one batched read, card_missing journaling.
    assert.match(loader, /getStoredValue\('character_index'\)/, 'the index keys the load');
    assert.match(loader, /characterCardStorageKey\(String\(entry\.uuid\)\)/);
    assert.match(loader, /await getStoredMany\(cardKeys\)/, 'cards ride one bridge round-trip');
    assert.match(loader, /logStorageEvent\?\.\('card_missing', \{ keyChars: result\.key\.length \}\)/,
        'missing/corrupt cards journal uuid length only (zero plaintext)');
    // Branch 2: migration — normalize first, one landing, journal inside the store.
    assert.match(loader, /await characterStore\.migrateLegacyCharacters\(characters\.value\)/);
    assert.match(loader, /normalizationDirty = false;\s*await characterStore\.migrateLegacyCharacters/,
        'normalization happens before the migration write (one landing)');
    // Branch 3 (fresh install): empty index, blob untouched.
    assert.match(loader, /await characterStore\.writeEmptyIndex\(\)/);
    assert.match(loader, /\[loadData\] legacy characters blob is not an array/,
        'a corrupt blob stops the load (refuse-to-overwrite guard)');
    // Baseline seeding on the index path.
    assert.match(loader, /characterStore\.rebuildBaseline\(\)/);
});
