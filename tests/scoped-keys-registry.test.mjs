// Data-safety P2-A contract: the scoped key registry is the single source of
// truth for chat-scope deletion. Plan §4.3:
//   - the family literal list lives ONLY in scoped-keys.mjs;
//   - every deletion site goes through the registry helpers;
//   - the registry traversal matches deleteScopeData's implementation;
//   - bare per-key deletes outside the registry (beyond the whitelisted
//     derived-store singles) are a violation.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import {
    SCOPED_KEY_FAMILIES,
    CHARACTER_KEYS,
    CLEAR_CHAT_MEMORY_FAMILIES,
    deleteScopeData,
    deleteCharacterData,
    deleteBranchSubtreeData
} from '../src/modules/scoped-keys.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

const createMockStorage = () => {
    const calls = [];
    return {
        calls,
        deleteScopedStoredValue: async (name, scopeId) => { calls.push(['kv', name, scopeId]); }
    };
};

test('registry declares the six scoped key families', () => {
    assert.deepEqual(SCOPED_KEY_FAMILIES, [
        'chat', 'classic_memories', 'memories',
        'memory_summaries', 'memory_profile', 'memory_ledger'
    ]);
});

test('registry documents the character-level keys; the fragment channel retired (P2-C)', async () => {
    // 2026-12-13 (status dock): view_prefs joined the registry — the card's
    // view preferences (the per-card status dock switch), the card's own like
    // the branch state, so deleting a card must reap it too.
    assert.deepEqual(CHARACTER_KEYS, ['branches', 'view_prefs']);
    // P2-C: the memory_fragments table is dropped (DATABASE_VERSION 3), so
    // the registry no longer documents a fragment channel — the constant and
    // the adapter member must stay gone. The repo-wide reverse assertion for
    // the retired bridge literals lives in native-chat-audit-contract.
    const registry = await import('../src/modules/scoped-keys.mjs');
    assert.ok(!('FRAGMENT_FAMILY' in registry), 'FRAGMENT_FAMILY must stay retired');
});

test('clearChat subset is registry-derived: everything but chat and memories', () => {
    assert.deepEqual(
        CLEAR_CHAT_MEMORY_FAMILIES,
        SCOPED_KEY_FAMILIES.filter(name => name !== 'chat' && name !== 'memories')
    );
    assert.deepEqual(CLEAR_CHAT_MEMORY_FAMILIES, [
        'classic_memories', 'memory_summaries', 'memory_profile', 'memory_ledger'
    ]);
});

test('deleteScopeData removes every family of the scope (fragments retired, P2-C)', async () => {
    const storage = createMockStorage();
    await deleteScopeData(storage, 'scope-1');
    const kvCalls = storage.calls.filter(([kind]) => kind === 'kv');
    assert.deepEqual(
        kvCalls.map(([, name, scopeId]) => [name, scopeId]),
        SCOPED_KEY_FAMILIES.map(name => [name, 'scope-1'])
    );
    assert.equal(storage.calls.length, SCOPED_KEY_FAMILIES.length,
        'no fragments call may remain — the channel retired with P2-C');
});

test('deleteScopeData traverses the SCOPED_KEY_FAMILIES constant, not a re-hardcoded list', async () => {
    const source = await read('../src/modules/scoped-keys.mjs');
    const body = source.slice(source.indexOf('export function deleteScopeData'));
    assert.match(body, /SCOPED_KEY_FAMILIES\.map\(/, 'deleteScopeData must iterate the registry constant');
    assert.ok(!body.includes('deleteFragments'), 'deleteScopeData must not clear the retired fragment channel');
    // No family literal may reappear inside the helper implementations.
    const helpers = source.slice(source.indexOf('export function deleteScopeData'));
    for (const family of SCOPED_KEY_FAMILIES) {
        assert.ok(
            !helpers.includes(`'${family}'`),
            `helper implementations must not re-hardcode family "${family}"`
        );
    }
});

test('deleteCharacterData cleans every scope plus character-level keys', async () => {
    const storage = createMockStorage();
    await deleteCharacterData(storage, ['main-uuid', 'uuid_branch_a'], 'main-uuid');
    const kvNames = storage.calls.filter(([kind]) => kind === 'kv').map(([, name, scopeId]) => [name, scopeId]);
    for (const scopeId of ['main-uuid', 'uuid_branch_a']) {
        for (const family of SCOPED_KEY_FAMILIES) {
            assert.ok(kvNames.some(([name, sid]) => name === family && sid === scopeId));
        }
    }
    const branchCalls = kvNames.filter(([name]) => name === 'branches');
    assert.deepEqual(branchCalls, [['branches', 'main-uuid']]);
    const viewPrefsCalls = kvNames.filter(([name]) => name === 'view_prefs');
    assert.deepEqual(viewPrefsCalls, [['view_prefs', 'main-uuid']], 'the status dock switch is reaped with its card');
    assert.equal(storage.calls.length, SCOPED_KEY_FAMILIES.length * 2 + CHARACTER_KEYS.length,
        'each scope clears exactly its six families (fragments retired, P2-C), plus the character-level keys once');
});

test('deleteBranchSubtreeData cleans each scope and leaves character-level keys alone', async () => {
    const storage = createMockStorage();
    await deleteBranchSubtreeData(storage, ['s1', 's2']);
    const kvNames = storage.calls.filter(([kind]) => kind === 'kv').map(([, name]) => name);
    assert.equal(kvNames.filter(name => name === 'branches').length, 0, 'branch pruning must not delete the branches key');
    assert.equal(storage.calls.filter(([kind]) => kind === 'kv').length, SCOPED_KEY_FAMILIES.length * 2);
});

const FAMILY_DELETE_CALL = /deleteScopedStoredValue\(\s*'(chat|memories|classic_memories|memory_summaries|memory_profile|memory_ledger|branches)'\s*,/g;
// clearAllMemories resets individual derived memory layers (keeps pins and the
// ledger when pins survive) — that is not a scope wipe, so exactly these three
// singles in app.mjs are whitelisted.
const DERIVED_LAYER_SINGLE_ALLOWANCE = new Map([
    ['src/modules/app.mjs', new Map([['memory_summaries', 1], ['memory_profile', 1], ['memory_ledger', 1]])]
]);

test('bare family deletes outside the registry are a violation', async () => {
    const root = new URL('../src/', import.meta.url);
    const walk = async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true });
        const files = [];
        for (const entry of entries) {
            if (entry.isDirectory()) {
                files.push(...await walk(new URL(entry.name + '/', dir)));
            } else if (entry.name.endsWith('.mjs')) {
                files.push(new URL(entry.name, dir));
            }
        }
        return files;
    };
    const sources = await Promise.all((await walk(root)).map(async (url) => {
        const href = url.href;
        const suffix = 'src/';
        return [href.slice(href.indexOf(suffix)), await readFile(url, 'utf8')];
    }));
    const offenders = [];
    for (const [path, source] of sources) {
        if (path === 'src/modules/scoped-keys.mjs') continue;
        const allowance = DERIVED_LAYER_SINGLE_ALLOWANCE.get(path) || new Map();
        const counts = new Map();
        for (const match of source.matchAll(FAMILY_DELETE_CALL)) {
            const family = match[1];
            counts.set(family, (counts.get(family) || 0) + 1);
        }
        for (const [family, count] of counts) {
            const allowed = allowance.get(family) || 0;
            if (count > allowed) offenders.push(`${path}: ${count} bare delete(s) of '${family}' (allowed ${allowed})`);
        }
    }
    assert.deepEqual(offenders, [], `bare family deletes outside the registry:\n${offenders.join('\n')}`);
});

test('the whitelisted derived-layer singles keep their conditional shape', async () => {
    const app = await read('../src/modules/app.mjs');
    // clearAllMemories keeps the ledger when pins survive; if the allowance
    // above starts hiding a scope wipe, this pin makes the drift visible.
    assert.ok(app.includes("deleteScopedStoredValue('memory_summaries', scopeId);"));
    assert.ok(app.includes("deleteScopedStoredValue('memory_profile', scopeId);"));
    assert.match(app, /clearAllMemories/);
});

test('registry module itself contains the family list (sanity for the exclusion above)', async () => {
    const source = await read('../src/modules/scoped-keys.mjs');
    assert.match(source, /export const SCOPED_KEY_FAMILIES = \[/);
});

test('character deletion sites go through deleteCharacterData', async () => {
    const cardOps = await read('../src/composables/useCardOperations.mjs');
    const deleteCount = (cardOps.match(/deleteCharacterData\(/g) || []).length;
    assert.ok(deleteCount >= 2, 'deleteCharacter and batchDeleteCharacters must both call deleteCharacterData');
    assert.equal((cardOps.match(/deleteBranchSubtreeData\(/g) || []).length, 0);
    assert.ok(!cardOps.includes("deleteScopedStoredValue('chat'"), 'no hand-copied family list may remain');
    assert.ok(!cardOps.includes("deleteScopedStoredValue('branches'"), 'branches key must be deleted by the helper');
});

test('branch subtree deletion sites go through deleteBranchSubtreeData', async () => {
    const app = await read('../src/modules/app.mjs');
    const branching = await read('../src/composables/useStoryBranching.mjs');
    assert.ok(app.includes('deleteBranchSubtreeData('), 'deleteSelectedStoryBranch must use the helper');
    assert.ok(!app.includes("deleteScopedStoredValue('chat', scopeId)"), 'no hand-copied family list in app.mjs branch deletion');
    assert.ok(branching.includes('deleteBranchSubtreeData('), 'branch creation rollback must use the helper');
    assert.ok(!branching.includes("deleteScopedStoredValue('chat'"), 'no hand-copied family list in branching rollback');
});

test('clearChat derives its memory-key subset from the registry', async () => {
    const app = await read('../src/modules/app.mjs');
    assert.ok(
        app.includes('CLEAR_CHAT_MEMORY_FAMILIES'),
        'clearChat must iterate the registry-derived subset constant'
    );
    assert.ok(
        !app.includes("['memory_summaries', 'memory_profile', 'memory_ledger', 'classic_memories']"),
        'clearChat must not hand-copy the memory family list'
    );
});

test('app.mjs imports the registry helpers it needs', async () => {
    const app = await read('../src/modules/app.mjs');
    assert.match(app, /import\s*\{[^}]*CLEAR_CHAT_MEMORY_FAMILIES[^}]*\}\s*from\s*'\.\/scoped-keys\.mjs';/);
    assert.match(app, /import\s*\{[^}]*deleteBranchSubtreeData[^}]*\}\s*from\s*'\.\/scoped-keys\.mjs';/);
});

test('composables import the registry helpers directly', async () => {
    const cardOps = await read('../src/composables/useCardOperations.mjs');
    const branching = await read('../src/composables/useStoryBranching.mjs');
    assert.match(cardOps, /from\s*'\.\.\/modules\/scoped-keys\.mjs';/);
    assert.match(branching, /from\s*'\.\.\/modules\/scoped-keys\.mjs';/);
});
