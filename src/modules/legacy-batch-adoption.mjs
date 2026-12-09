// legacy-batch-adoption — startup retirement of the pre-uuid numeric scopes
// (data-safety P2-E, D14).
//
// History: chat scopes were once the character's ARRAY INDEX. 3ff22ad made
// entering a character adopt its numeric-scope chat into the uuid scope
// (migration-on-read), keeping the numeric rows as a permanent backup. That
// leaves three residue classes no steady-state code can reach:
//   - numeric chat rows of characters never re-opened after the upgrade;
//   - numeric memory kv shards (classic_memories_<N>, memories_<N>, …) which
//     the adoption window never reads (scope matching is by uuid);
//   - the audit trail reporting them as legacy_numeric forever.
// This module turns the steady state into a deterministic close-out: on
// launch, every strictly-numeric scope is adopted through the SAME primitive
// 3ff22ad uses (atomic replaceChat into the uuid scope) and then purged —
// chat rows and memory shards in the same batch (E3: same origin, same fate).
//
// E1 (ruling): the mapping is the array index — characters.value[N]. Verified
// empirically 2026-12-08: real snapshots carry ZERO numeric scopes, so the
// mapping's risk surface is near nil. A scope that cannot be mapped (index
// out of range, slot emptied) or whose uuid scope already has chat (the
// idempotent gate) is KEPT and reported — never guessed.
//
// E2 (ruling): a launch with kept scopes increments a persisted failure
// streak; three consecutive failing launches reach the terminal "无法过继"
// state and the pass stops running entirely. The residue stays visible
// through the diagnostics chatIntegrity legacy_numeric classification.
// The counter is a plain number under rp_hub_legacy_numeric_streak (zero
// plaintext). A restore of a v3.4 backup that baked in a terminal counter
// stays terminal by design — the state is conservative, and v2/v3.3 backups
// carry no counter at all, so the common restore paths restart fresh.
//
// Red line (④): adoption and deletion are separate steps — replaceChat lands
// first, the numeric rows and memory keys go only after it. A crash in
// between re-runs harmlessly: the uuid scope is then non-empty (gate skips)
// and the numeric rows survive for the next pass... until the streak hits its
// cap, which is the accepted worst case for an already-adopted scope (its
// data is safe in the uuid scope; the rows are just residue).
//
// Pure orchestration: every storage touch arrives through deps; the module
// holds no state. Journal events (all counters, zero plaintext):
//   legacy_scope_migrated  — scopes adopted this pass (count)
//   legacy_scope_purged    — memory keys deleted this pass (count + keyChars)
//   legacy_numeric         — scopes kept this pass (count)
//   legacy_adopt_terminal  — once, when the streak reaches the cap

// Strictly numeric scope ids only ("123"); branch scopes under a numeric
// owner ("123__branch__x") are NOT adoptable — they did not exist in the
// numeric era and stay in the legacy_numeric report.
export const NUMERIC_SCOPE_PATTERN = /^\d+$/;

// The five numeric-scoped memory key families purged with the chat rows
// (E3). Deliberately NOT the scoped-keys registry's SCOPED_KEY_FAMILIES:
// that list includes 'chat', which is a table here, and this purge targets
// exactly the kv shards of a dead numeric scope. The uuid-scope memories
// family is untouched — it is live adoption-window data (P2-E boundary).
export const LEGACY_ADOPT_MEMORY_FAMILIES = Object.freeze([
    'classic_memories',
    'memories',
    'memory_summaries',
    'memory_profile',
    'memory_ledger'
]);

export const MAX_LEGACY_ADOPT_STREAK = 3;

export const LEGACY_ADOPT_STREAK_STORAGE_KEY = 'legacy_numeric_streak';

// Distinct strictly-numeric scope ids from a chatAudit row set.
export const numericChatScopeIds = (auditRows) => {
    const ids = new Set();
    for (const row of (auditRows || [])) {
        const scopeId = String(row?.characterId ?? '');
        if (NUMERIC_SCOPE_PATTERN.test(scopeId)) ids.add(scopeId);
    }
    return [...ids];
};

// Full storage keys of one numeric scope's memory shards.
export const legacyMemoryKeysForScope = (scopeId, scopedKey) =>
    LEGACY_ADOPT_MEMORY_FAMILIES.map(family => scopedKey(family, scopeId));

export async function adoptLegacyNumericScopes(deps) {
    const {
        // () => the loaded roster (characters.value) — index semantics
        getCharacters,
        // () => chatAudit rows [{characterId, ...}] (native bridge; null → no audit)
        chatAudit,
        // (scopeId) => Promise<message[]> — missing scope resolves []
        loadChat,
        // (scopeId, messages) => Promise — the atomic 3ff22ad primitive
        replaceChat,
        // (scopeId) => Promise — deletes the numeric scope's chat rows
        deleteChatScope,
        // (fullStorageKey) => Promise
        deleteKvKey,
        // (family, scopeId) => full storage key
        scopedKey,
        // () => Promise<number> — persisted failure streak
        getStreak,
        // (n) => Promise — n > 0 persists, 0 clears
        setStreak,
        // (event, payload) => void
        journal
    } = deps;

    const streak = await getStreak();
    if (streak >= MAX_LEGACY_ADOPT_STREAK) {
        // E2 terminal: stop enumerating, stop journaling. The residue keeps
        // reporting through chatIntegrity legacy_numeric.
        return { terminal: true, considered: 0, adopted: 0, kept: 0, purgedKeys: 0 };
    }

    const rows = await chatAudit();
    const scopes = numericChatScopeIds(rows);
    if (scopes.length === 0) {
        // Nothing left (first launch after a clean upgrade, or the previous
        // pass finished the job): clear any stale counter and stay quiet.
        if (streak > 0) await setStreak(0);
        return { terminal: false, considered: 0, adopted: 0, kept: 0, purgedKeys: 0 };
    }

    const characters = getCharacters() || [];
    let adopted = 0;
    let kept = 0;
    let purgedKeys = 0;
    let purgedKeyChars = 0;
    const unmappableScopes = [];

    for (const scopeId of scopes) {
        const index = Number(scopeId);
        const character = Number.isInteger(index) ? characters[index] : undefined;
        const uuid = character && typeof character === 'object' ? character.uuid : null;
        if (!uuid) { kept++; unmappableScopes.push(scopeId); continue; } // E1: keep, never guess
        try {
            // Idempotent gate: the uuid scope already has chat — either the
            // on-read migration copied it earlier or the user chatted since.
            // Kept (not purged): this pass cannot prove the numeric content
            // is the adopted content, so the rows stay as the backup layer.
            const uuidChat = await loadChat(uuid);
            if (Array.isArray(uuidChat) && uuidChat.length > 0) { kept++; continue; }
            const legacyChat = await loadChat(scopeId);
            if (!Array.isArray(legacyChat) || legacyChat.length === 0) {
                // The audit listed rows that are already gone (mid-pass kill
                // during a previous attempt). Nothing to adopt; the scope
                // will simply not appear in the next audit. Keep (no purge —
                // E3's purge is conditioned on a successful adoption).
                kept++; continue;
            }
            // Red line ④: adoption lands FIRST, deletion only after it.
            await replaceChat(uuid, legacyChat);
            await deleteChatScope(scopeId);
            for (const key of legacyMemoryKeysForScope(scopeId, scopedKey)) {
                await deleteKvKey(key);
                purgedKeys++;
                purgedKeyChars += key.length;
            }
            adopted++;
        } catch (_) {
            // Storage failure on this scope: keep everything, count it, retry
            // next launch (the on-read migration remains the per-character
            // safety net in the meantime).
            kept++;
        }
    }

    const nextStreak = kept > 0 ? streak + 1 : 0;
    await setStreak(nextStreak);

    // §4.4 parenthetical: an unmappable scope that just hit the retry cap is
    // terminal — its memory shards are pure residue with no future reader,
    // so they are purged in the transition pass while its chat rows stay for
    // the legacy_numeric report (E2). Past the transition the pass stays
    // silent, so this runs exactly once per scope.
    if (nextStreak >= MAX_LEGACY_ADOPT_STREAK) {
        for (const scopeId of unmappableScopes) {
            for (const key of legacyMemoryKeysForScope(scopeId, scopedKey)) {
                try {
                    await deleteKvKey(key);
                    purgedKeys++;
                    purgedKeyChars += key.length;
                } catch (_) { /* terminal residue persists; the report shows it */ }
            }
        }
    }

    // Aggregated, counters-only journaling (a multi-scope pass must not have
    // its second event eaten by the 5s throttle on the same action name).
    if (adopted > 0) journal?.('legacy_scope_migrated', { count: adopted });
    if (purgedKeys > 0) journal?.('legacy_scope_purged', { count: purgedKeys, keyChars: purgedKeyChars });
    if (kept > 0) {
        journal?.('legacy_numeric', { count: kept });
        if (nextStreak >= MAX_LEGACY_ADOPT_STREAK) {
            journal?.('legacy_adopt_terminal', { count: kept });
        }
    }

    return { terminal: false, considered: scopes.length, adopted, kept, purgedKeys };
}
