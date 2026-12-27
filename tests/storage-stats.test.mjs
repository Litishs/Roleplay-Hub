// Behavior tests for the storage ledger pure module (storage-management B1).
// The module is a type-island import — plain ESM import, no vm bridge needed.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildStorageOverview,
    classifyKvKey,
    formatBytes,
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
