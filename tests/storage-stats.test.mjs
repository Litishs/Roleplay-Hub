// Behavior tests for the storage ledger pure module (storage-management B1).
// The module is a type-island import — plain ESM import, no vm bridge needed.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildCardRows,
    buildChatRanking,
    buildChatRows,
    buildStorageOverview,
    buildSuggestions,
    classifyKvKey,
    formatBytes,
    scopeOwnerUuid,
    sumChatScopes,
    summarizeKvEntries,
    CONTENT_KEYS
} from '../src/modules/storage-stats.mjs';

const STATS = {
    chatScopes: [
        { scopeId: 'uuid-a', messages: 10, bytes: 1200, latestSaved: 1 },
        { scopeId: 'uuid-a__branch__1', messages: 4, bytes: 300, latestSaved: 2 },
        { scopeId: 'ghost', messages: 2, bytes: 99, latestSaved: 3 }
    ],
    kvEntries: [
        { key: 'rp_hub_character_card_uuid-a', bytes: 5000 },
        { key: 'rp_hub_character_index', bytes: 200 },
        { key: 'rp_hub_presets', bytes: 800 },
        { key: 'rp_hub_settings', bytes: 400 }
    ],
    media: { registeredCount: 3, registeredBytes: 700, fileBytes: 700 },
    database: { dbBytes: 45056, walBytes: 8192, freelistBytes: 16384 },
    cache: { bytes: 32768, files: 5 },
    recycle: { entries: 0, bytes: 0, heldBytes: 0 }
};

test('kv classification: cards, content and system buckets', () => {
    assert.equal(classifyKvKey('rp_hub_character_card_x'), 'cards');
    assert.equal(classifyKvKey('rp_hub_character_index'), 'cards');
    assert.equal(classifyKvKey('rp_hub_presets'), 'content');
    assert.equal(classifyKvKey('rp_hub_global_ui_templates'), 'content');
    assert.equal(classifyKvKey('rp_hub_settings'), 'system');
    assert.equal(classifyKvKey('rp_hub_token_usage_history'), 'system');
});

test('the content key list covers every user-authored library', () => {
    // Presets only exist as rp_hub_presets / rp_hub_preset_groups (there is
    // no rp_hub_global_presets); the other libraries carry global variants.
    assert.ok(CONTENT_KEYS.includes('rp_hub_presets'));
    assert.ok(CONTENT_KEYS.includes('rp_hub_preset_groups'));
    for (const family of ['worldinfo', 'regex', 'ui_templates']) {
        assert.ok(CONTENT_KEYS.includes(`rp_hub_${family}`), `missing rp_hub_${family}`);
        assert.ok(CONTENT_KEYS.includes(`rp_hub_global_${family}`), `missing rp_hub_global_${family}`);
    }
});

test('kv and chat summaries add up', () => {
    const kv = summarizeKvEntries(STATS.kvEntries);
    assert.equal(kv.cardsBytes, 5200);
    assert.equal(kv.cardsCount, 2);
    assert.equal(kv.contentBytes, 800);
    assert.equal(kv.systemBytes, 400);
    const chat = sumChatScopes(STATS.chatScopes);
    assert.equal(chat.bytes, 1599);
    assert.equal(chat.messages, 16);
    assert.equal(chat.scopes, 3);
});

test('overview: six categories, no double counting between media and the bin', () => {
    const withBin = {
        ...STATS,
        media: { registeredCount: 4, registeredBytes: 900, fileBytes: 900 },
        recycle: { entries: 1, bytes: 640, heldBytes: 400 }
    };
    const overview = buildStorageOverview(withBin);
    assert.equal(overview.mediaBytes, 500, 'held media must leave the media category');
    assert.equal(overview.recycleBytes, 640);
    assert.equal(overview.categories.length, 6);
    const names = overview.categories.map((cat) => cat.id);
    assert.deepEqual(names, ['chat', 'media', 'cards', 'cache', 'bin', 'other']);
    const categorySum = overview.categories.reduce((acc, cat) => acc + cat.bytes, 0);
    assert.equal(overview.logicalBytes, categorySum, 'the logical total is the sum of the categories');
    assert.equal(overview.chatBytes, 1599);
    assert.equal(overview.cardsBytes, 6000);
    assert.equal(overview.cacheBytes, 32768 + 16384);
    assert.equal(overview.otherBytes, 400 + 45056 + 8192);
});

test('overview tolerates a malformed held figure without going negative', () => {
    const overview = buildStorageOverview({
        ...STATS,
        recycle: { entries: 1, bytes: 99999, heldBytes: 99999 }
    });
    assert.equal(overview.mediaBytes, 0);
});

test('overview survives an empty payload', () => {
    const overview = buildStorageOverview(null);
    assert.equal(overview.logicalBytes, 0);
    assert.equal(overview.categories.length, 6);
    assert.equal(overview.categories.find((cat) => cat.id === 'bin').sub, '空');
});

test('formatBytes: KB / MB / GB steps and the zero case', () => {
    assert.equal(formatBytes(0), '0');
    assert.equal(formatBytes(512), '1 KB');
    assert.equal(formatBytes(1024 * 1024), '1.0 MB');
    assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
});

// ---- B2: rows, ranking, suggestions ----

const NOW = 200 * 86400000;
const ROSTER = [
    { uuid: 'uuid-a', name: 'Alpha' },
    { uuid: 'uuid-b', name: 'Beta' }
];

test('scopeOwnerUuid splits branch scopes from their mainline uuid', () => {
    assert.equal(scopeOwnerUuid('uuid-a'), 'uuid-a');
    assert.equal(scopeOwnerUuid('uuid-a__branch__42'), 'uuid-a');
});

test('chat rows aggregate mainline and branch scopes per role', () => {
    const stats = {
        chatScopes: [
            { scopeId: 'uuid-a', messages: 10, bytes: 1000, latestSaved: NOW - 10 * 86400000 },
            { scopeId: 'uuid-a__branch__1', messages: 4, bytes: 200, latestSaved: NOW - 2 * 86400000 },
            { scopeId: 'ghost', messages: 2, bytes: 50, latestSaved: NOW - 100 * 86400000 }
        ]
    };
    const rows = buildChatRows(stats, ROSTER, NOW);
    assert.equal(rows.length, 2, 'the two uuid-a scopes fold into one role row');
    const alpha = rows.find((row) => row.uuid === 'uuid-a');
    assert.equal(alpha.bytes, 1200, 'branch scope bytes fold into the role row');
    assert.equal(alpha.messages, 14);
    assert.equal(alpha.scopes, 2);
    assert.equal(alpha.idleDays, 2, 'idle days follow the newest write of the role');
    const ghost = rows.find((row) => row.uuid === 'ghost');
    assert.equal(ghost.orphan, true);
    assert.equal(ghost.name, '');
    assert.equal(ghost.idleDays, 100);
});

test('card rows join the roster with the kv payload sizes', () => {
    const stats = {
        kvEntries: [
            { key: 'rp_hub_character_card_uuid-a', bytes: 2 * 1024 * 1024 },
            { key: 'rp_hub_character_card_uuid-b', bytes: 900 }
        ]
    };
    const rows = buildCardRows(stats, ROSTER);
    assert.equal(rows.length, 2);
    const alpha = rows.find((row) => row.uuid === 'uuid-a');
    assert.equal(alpha.big, true);
    const beta = rows.find((row) => row.uuid === 'uuid-b');
    assert.equal(beta.bytes, 900);
    assert.equal(beta.big, false);
});

test('ranking sorts by bytes and honors the limit', () => {
    const rows = [
        { uuid: 'a', name: 'A', bytes: 10, messages: 1, scopes: 1, orphan: false, idleDays: 0, latestSaved: 0 },
        { uuid: 'b', name: 'B', bytes: 300, messages: 1, scopes: 1, orphan: false, idleDays: 0, latestSaved: 0 },
        { uuid: 'c', name: 'C', bytes: 200, messages: 1, scopes: 1, orphan: false, idleDays: 0, latestSaved: 0 }
    ];
    const top = buildChatRanking(rows, 2);
    assert.deepEqual(top.map((row) => row.uuid), ['b', 'c']);
});

test('suggestions: the four hints, each only when actionable', () => {
    const overview = buildStorageOverview(null);
    overview.cacheBytes = 5000;
    const rows = [
        { uuid: 'ghost', name: '', bytes: 50, messages: 2, scopes: 1, orphan: true, idleDays: 400, latestSaved: 1 },
        { uuid: 'uuid-a', name: 'Alpha', bytes: 1000, messages: 10, scopes: 1, orphan: false, idleDays: 120, latestSaved: 1 },
        { uuid: 'uuid-b', name: 'Beta', bytes: 1000, messages: 10, scopes: 1, orphan: false, idleDays: 3, latestSaved: 1 }
    ];
    const cards = [
        { uuid: 'uuid-a', name: 'Alpha', bytes: 2 * 1024 * 1024, big: true }
    ];
    const suggestions = buildSuggestions(rows, cards, overview);
    const ids = suggestions.map((suggestion) => suggestion.id);
    assert.deepEqual(ids, ['orphan', 'idle', 'bigcard', 'cache']);
    assert.ok(suggestions[0].title.startsWith('1 个会话的角色已删除'));
    assert.deepEqual(suggestions[1].open, { kind: 'chats', filter: 'idle' });
    assert.deepEqual(suggestions[2].open, { kind: 'cards', filter: 'big' });

    const quiet = buildSuggestions(
        [{ uuid: 'uuid-b', name: 'Beta', bytes: 10, messages: 1, scopes: 1, orphan: false, idleDays: 1, latestSaved: 1 }],
        [{ uuid: 'uuid-b', name: 'Beta', bytes: 10, big: false }],
        buildStorageOverview(null)
    );
    assert.deepEqual(quiet.map((suggestion) => suggestion.id), [], 'nothing actionable means no suggestions');
});
