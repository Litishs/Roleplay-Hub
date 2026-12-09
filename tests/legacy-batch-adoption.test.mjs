// Data-safety P2-E contract: the startup batch adoption of pre-uuid numeric
// scopes (plan §四/§六 E row).
//   - E1: mapping = array index (characters.value[N]); unmappable scopes are
//     kept and reported, never guessed;
//   - idempotent gate: a non-empty uuid scope skips (kept, retried);
//   - red line ④: replaceChat lands BEFORE the numeric rows/memory shards
//     are deleted (adoption and deletion are separate steps);
//   - E3: the five numeric memory-key families go with the chat rows;
//   - E2: a persisted failure streak caps retries at 3 consecutive failing
//     launches (terminal state), and a clean pass clears it;
//   - journal events carry counters only (zero plaintext).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
    NUMERIC_SCOPE_PATTERN,
    LEGACY_ADOPT_MEMORY_FAMILIES,
    MAX_LEGACY_ADOPT_STREAK,
    LEGACY_ADOPT_STREAK_STORAGE_KEY,
    numericChatScopeIds,
    legacyMemoryKeysForScope,
    adoptLegacyNumericScopes
} from '../src/modules/legacy-batch-adoption.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

const CHAR2 = { uuid: 'uuid-2', name: 'Second' };

// A harness reproducing the app.mjs bindings: numeric scopes are chat rows
// keyed by index, the uuid scope is empty unless seeded, memory shards live
// under rp_hub_<family>_<scopeId>.
const createHarness = ({ characters = [null, null, { ...CHAR2 }], audit = null, streak = 0 } = {}) => {
    const chats = new Map([['2', [{ id: 'm1', role: 'user', content: 'legacy' }]]]);
    const kv = new Map(LEGACY_ADOPT_MEMORY_FAMILIES.flatMap(family => [
        [`${family}_2`, '{"v":1}'],
        [`${family}_9`, '{"v":1}']
    ]));
    const calls = [];
    const journal = [];
    let streakValue = streak;
    const deps = {
        getCharacters: () => characters,
        chatAudit: async () => audit || [
            { characterId: '2', messages: 1, positions: 1, latestSaved: 1 },
            { characterId: '9', messages: 1, positions: 1, latestSaved: 1 }
        ],
        loadChat: async scopeId => chats.get(String(scopeId)) || [],
        replaceChat: async (scopeId, messages) => { calls.push(['replaceChat', scopeId, messages]); chats.set(String(scopeId), messages); },
        deleteChatScope: async scopeId => { calls.push(['deleteChat', scopeId]); chats.delete(String(scopeId)); },
        deleteKvKey: async key => { calls.push(['deleteKv', key]); kv.delete(key); },
        scopedKey: (family, scopeId) => `${family}_${scopeId}`,
        getStreak: async () => streakValue,
        setStreak: async n => { calls.push(['setStreak', n]); streakValue = n; },
        journal: (event, payload) => journal.push([event, payload])
    };
    return { chats, kv, calls, journal, deps, streakRef: () => streakValue };
};

test('numeric scope extraction: strict digits only, deduped, branch scopes excluded', () => {
    assert.ok(NUMERIC_SCOPE_PATTERN.test('0') && NUMERIC_SCOPE_PATTERN.test('12'));
    assert.ok(!NUMERIC_SCOPE_PATTERN.test('abc') && !NUMERIC_SCOPE_PATTERN.test('12ab'));
    assert.ok(!NUMERIC_SCOPE_PATTERN.test('12__branch__3'), 'branch scopes under a numeric owner are not adoptable');
    const rows = [
        { characterId: '2', messages: 1 },
        { characterId: '2', messages: 2 },
        { characterId: '12__branch__3', messages: 1 },
        { characterId: 'uuid-x', messages: 1 },
        { characterId: '', messages: 1 },
        null
    ];
    assert.deepEqual(numericChatScopeIds(rows), ['2']);
});

test('memory key families cover the five shards, never chat, never branches', () => {
    assert.deepEqual([...LEGACY_ADOPT_MEMORY_FAMILIES], [
        'classic_memories', 'memories', 'memory_summaries', 'memory_profile', 'memory_ledger'
    ]);
    assert.deepEqual(legacyMemoryKeysForScope('2', (family, id) => `rp_hub_${family}_${id}`), [
        'rp_hub_classic_memories_2',
        'rp_hub_memories_2',
        'rp_hub_memory_summaries_2',
        'rp_hub_memory_profile_2',
        'rp_hub_memory_ledger_2'
    ]);
});

test('adoption maps by array index, lands replaceChat first, then deletes rows and shards', async () => {
    const h = createHarness();
    const summary = await adoptLegacyNumericScopes(h.deps);
    assert.deepEqual(summary, { terminal: false, considered: 2, adopted: 1, kept: 1, purgedKeys: 5 });
    // Scope 2 (mappable): the uuid scope got the legacy chat...
    assert.deepEqual(h.chats.get(CHAR2.uuid), [{ id: 'm1', role: 'user', content: 'legacy' }]);
    // ...then the numeric chat rows and its five memory shards went...
    assert.ok(!h.chats.has('2'));
    assert.ok(!h.kv.has('memories_2'), 'the uuid-scope-shaped shard of the dead numeric scope is purged');
    // ...and red line ④ holds: replaceChat(2 → uuid) ran before any delete.
    const order = h.calls.map(([kind]) => kind);
    assert.equal(order.indexOf('replaceChat'), 0);
    assert.equal(order.indexOf('deleteChat'), 1);
    assert.ok(order.indexOf('deleteChat') < order.indexOf('deleteKv'), 'shards go after the adoption landed');
    assert.deepEqual(h.calls.slice(2, 7).map(([, key]) => key), legacyMemoryKeysForScope('2', (f, s) => `${f}_${s}`));
    // Scope 9 (index out of range): kept, untouched (E1 — never guess).
    assert.equal(h.calls.filter(([, key]) => String(key).endsWith('_9')).length, 0,
        'no key of the unmappable scope may be deleted');
    assert.ok(h.kv.has('memories_9'));
    // E2: one failing launch → streak 1.
    assert.equal(h.streakRef(), 1);
});

test('the idempotent gate skips a non-empty uuid scope without deleting anything', async () => {
    const h = createHarness();
    h.chats.set(CHAR2.uuid, [{ id: 'new', role: 'user', content: 'already adopted or chatted' }]);
    const summary = await adoptLegacyNumericScopes(h.deps);
    assert.equal(summary.adopted, 0);
    assert.equal(summary.kept, 2);
    assert.ok(h.chats.has('2'), 'numeric rows stay as the backup layer');
    assert.deepEqual(h.calls.filter(([kind]) => kind === 'replaceChat' || kind === 'deleteChat'), [],
        'no adoption and no deletion may touch a gated scope');
    assert.equal(h.streakRef(), 1, 'a gated launch counts as failing (design §四.2)');
});

test('a replaceChat failure keeps the scope and deletes nothing (red line ④)', async () => {
    const h = createHarness();
    h.deps.replaceChat = async () => { throw new Error('bridge down'); };
    const summary = await adoptLegacyNumericScopes(h.deps);
    assert.equal(summary.adopted, 0);
    assert.equal(summary.kept, 2);
    assert.ok(h.chats.has('2'), 'the numeric chat rows survive a failed adoption');
    assert.equal(h.calls.filter(([kind]) => kind === 'deleteKv').length, 0, 'no memory shard may be purged after a failed adoption');
});

test('the streak caps retries at three consecutive failing launches (E2 terminal)', async () => {
    const h = createHarness({ streak: MAX_LEGACY_ADOPT_STREAK });
    const summary = await adoptLegacyNumericScopes(h.deps);
    assert.deepEqual(summary, { terminal: true, considered: 0, adopted: 0, kept: 0, purgedKeys: 0 });
    assert.equal(h.calls.length, 0, 'the terminal state must not enumerate, adopt or journal');
    assert.equal(h.journal.length, 0);
});

test('a clean pass resets the streak; an empty audit clears it too', async () => {
    const succeeding = createHarness({ streak: 2 });
    succeeding.chats.set('9', [{ id: 'm9', role: 'user', content: 'legacy-9' }]);
    succeeding.deps.getCharacters = () => [null, null, { ...CHAR2 }, null, null, null, null, null, null, { uuid: 'uuid-9' }];
    const summary = await adoptLegacyNumericScopes(succeeding.deps);
    assert.equal(summary.adopted, 2);
    assert.equal(summary.kept, 0);
    assert.equal(succeeding.streakRef(), 0, 'a pass with zero kept scopes resets the streak');

    const empty = createHarness({ streak: 2, audit: [] });
    const emptySummary = await adoptLegacyNumericScopes(empty.deps);
    assert.equal(emptySummary.considered, 0);
    assert.equal(empty.streakRef(), 0, 'no numeric scopes left → the counter clears');
    assert.deepEqual(empty.calls, [['setStreak', 0]]);
});

test('journal events are counters-only and aggregated per pass', async () => {
    const h = createHarness();
    await adoptLegacyNumericScopes(h.deps);
    const events = Object.fromEntries(h.journal.map(([event, payload]) => [event, payload]));
    const expectedKeyChars = legacyMemoryKeysForScope('2', (family, id) => `${family}_${id}`).join('').length;
    assert.deepEqual(events.legacy_scope_migrated, { count: 1 });
    assert.deepEqual(events.legacy_scope_purged, { count: 5, keyChars: expectedKeyChars });
    assert.deepEqual(events.legacy_numeric, { count: 1 });
    assert.ok(!('legacy_adopt_terminal' in events), 'one failing launch does not reach the terminal event');
    for (const [, payload] of h.journal) {
        assert.deepEqual(Object.keys(payload).sort().filter(k => !['count', 'keyChars'].includes(k)), [],
            'journal payloads carry counters only (zero plaintext)');
    }
});

test('the terminal transition is journaled once, on the third failing launch', async () => {
    const h = createHarness({ streak: 2 });
    await adoptLegacyNumericScopes(h.deps);
    const events = h.journal.map(([event]) => event);
    assert.ok(events.includes('legacy_adopt_terminal'), 'the third failing launch enters the terminal state');
    assert.equal(events.filter(event => event === 'legacy_adopt_terminal').length, 1);
    assert.equal(h.streakRef(), 3);
});

test('the streak counter key stays a bare number under the rp_hub prefix (zero plaintext)', () => {
    assert.equal(LEGACY_ADOPT_STREAK_STORAGE_KEY, 'legacy_numeric_streak');
});

// ---- App wiring -------------------------------------------------------------------------

test('app.mjs binds the adoption pass and the loader runs it at the tail of loadData', async () => {
    const app = await read('../src/modules/app.mjs');
    const loader = await read('../src/composables/useDataLoader.mjs');
    assert.match(app, /import \{ adoptLegacyNumericScopes, LEGACY_ADOPT_STREAK_STORAGE_KEY \} from '\.\/legacy-batch-adoption\.mjs';/);
    assert.match(app, /const runLegacyBatchAdoption = \(\) => adoptLegacyNumericScopes\(\{/, 'the wrapper binds the app storage closures');
    assert.match(app, /runLegacyBatchAdoption$/m, 'the pass is injected into useDataLoader deps');
    const loaderTail = loader.slice(loader.indexOf('// Data-safety P2-E (D14)'), loader.indexOf('} catch (e) {', loader.indexOf('// Data-safety P2-E (D14)')));
    assert.match(loaderTail, /await runLegacyBatchAdoption\(\)\.catch/, 'the pass runs before the load finishes and never throws out');
    assert.match(loaderTail, /legacy_adopt_failed/, 'pass failures are journaled');
    // The 3ff22ad on-read migration stays untouched as the safety net
    // (its journal site lives in app.mjs loadStoredChatHistory).
    assert.match(app, /legacy_scope_migrated/, 'the on-read migration site is still present');
});

test('the migration deletes the legacy blob instead of freezing it (P2-E)', async () => {
    const store = await read('../src/modules/character-store.mjs');
    assert.match(store, /export const LEGACY_CHARACTERS_STORAGE_KEY = 'rp_hub_characters';/);
    const migrateFrom = store.indexOf('const migrateLegacyCharacters');
    const migrateTo = store.indexOf('// Fresh install', migrateFrom);
    const migrateBody = store.slice(migrateFrom, migrateTo);
    const setManyAt = migrateBody.indexOf('await repository.setMany(entries)');
    const removeAt = migrateBody.indexOf("await repository.remove(LEGACY_CHARACTERS_STORAGE_KEY)");
    assert.ok(setManyAt >= 0 && removeAt > setManyAt, 'the blob goes only after the cards + index landed');
    assert.match(migrateBody, /legacy_blob_delete_failed/, 'a failed blob delete is journaled before throwing');
    // The write ban is unchanged: no steady-state path may WRITE the blob.
    assert.ok(!migrateBody.includes("set('rp_hub_characters'"), 'the blob is deleted, never rewritten');
});

test('the terminal transition purges unmappable scopes memory shards but keeps their chat rows (plan §4.4)', async () => {
    const h = createHarness({ streak: 2 });
    h.chats.set('9', [{ id: 'm9', role: 'user', content: 'unmappable legacy' }]);
    await adoptLegacyNumericScopes(h.deps); // third failing launch → transition
    assert.equal(h.streakRef(), 3);
    assert.ok(h.chats.has('9'), 'the unmappable scope chat rows stay (E2 terminal visibility)');
    assert.ok(!h.kv.has('memories_9') && !h.kv.has('classic_memories_9'),
        'the terminal scope memory shards are purged in the transition pass');
    const purged = h.journal.filter(([event]) => event === 'legacy_scope_purged')[0]?.[1];
    assert.ok(purged && purged.count === 10, 'the purge count covers adoption + terminal shards');
    assert.ok(h.journal.some(([event]) => event === 'legacy_adopt_terminal'));
    // The transition runs exactly once: a launch past the cap skips entirely.
    h.calls.length = 0;
    const summary = await adoptLegacyNumericScopes(h.deps);
    assert.equal(summary.terminal, true);
    assert.equal(h.calls.length, 0, 'no enumeration after the terminal state');
});
