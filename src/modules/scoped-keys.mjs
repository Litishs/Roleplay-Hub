// scoped-keys — registry of chat-scoped storage key families (data-safety P2-A)
//
// Every chat-scope deletion used to hand-copy the family list (chat,
// memories, classic_memories, memory_summaries, memory_profile,
// memory_ledger) plus the branches channel. Five independent copies of that
// list meant one missed entry silently orphaned data (the 10-19 class of
// incidents). This module is the single source of truth: the families are
// declared once and the deletion sites call the orchestration helpers below
// instead of listing keys.
//
// Scope semantics (D8, 2026-12-08 ruling): deleting a character or branch
// deletes the `memories` family with it — that is the existing behavior of
// every deletion site and this batch is a refactor, not a behavior change.
//
// The fragment channel (memory_fragments table) retired with data-safety
// P2-C: its only remaining call chain was scope deletion, so scopes now own
// exactly the six kv families below plus the character-level branches key.
//
// Pure orchestration only: the helpers receive a storage adapter and scope
// ids, and hold no state of their own. The adapter shape mirrors what the
// deletion sites already use:
//   { deleteScopedStoredValue(name, scopeId) }
// app.mjs builds the single adapter around its own storage closures; tests
// pass plain mocks.

// The six chat-scoped key families (scopedStorageKey(name, scopeId)).
export const SCOPED_KEY_FAMILIES = [
    'chat',
    'classic_memories',
    'memories',
    'memory_summaries',
    'memory_profile',
    'memory_ledger'
];

// Character-level (not chat-scope-level) keys, scoped by character uuid:
// story branch state, and the card's view preferences (status dock switch).
// Both are the card's own, so neither splits per chat scope.
export const CHARACTER_KEYS = ['branches', 'view_prefs'];

// Memory families a chat clear must drop: the chat itself is replaced
// authoritatively (replaceChat — not a key delete) and the v4-legacy
// `memories` shards are intentionally kept on clear (existing behavior).
export const CLEAR_CHAT_MEMORY_FAMILIES = SCOPED_KEY_FAMILIES.filter(
    name => name !== 'chat' && name !== 'memories'
);

// Delete every channel of one chat scope: all six key families.
export function deleteScopeData(storage, scopeId) {
    return Promise.all(SCOPED_KEY_FAMILIES.map(
        name => storage.deleteScopedStoredValue(name, scopeId)
    ));
}

// The storage key of one family inside one scope (`rp_hub_<family>_<id>` —
// the same shape app.mjs's local closure builds). Exported so the storage
// page's orphan-scope cleanup can name the keys for the native channel
// without re-deriving the shape (storage-management B2).
export function scopedStorageKey(name, id) {
    return `rp_hub_${name}_${id}`;
}

// Delete everything owned by a character: every chat scope of the character
// (mainline + branch subtrees, as computed by collectCharacterScopeIds) plus
// the character-level keys (story branch state). P2-B note: the per-card key
// and the index entry are NOT touched here — card/index lifecycle belongs to
// the single writer (persistCharactersNow), which derives removals from its
// baseline on the next save; the delete flows invoke it after the splice.
export function deleteCharacterData(storage, scopeIds, characterId) {
    const operations = (scopeIds || []).map(scopeId => deleteScopeData(storage, scopeId));
    CHARACTER_KEYS.forEach(key => {
        operations.push(storage.deleteScopedStoredValue(key, characterId));
    });
    return Promise.all(operations);
}

// Delete the scope data of a pruned branch subtree (one entry per branch
// scope id). Deliberately does not touch character-level keys — pruning
// branches re-saves the branch state instead of deleting it.
export function deleteBranchSubtreeData(storage, scopeIds) {
    return Promise.all((scopeIds || []).map(scopeId => deleteScopeData(storage, scopeId)));
}
