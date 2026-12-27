// Wiring + red-line contract for the storage ledger (storage-management B1).
// Text assertions stay on wiring and layout per AGENTS §2.2; the mapping
// behaviour lives in storage-stats.test.mjs.
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(join(ROOT, path), 'utf8');

test('the ledger SQL aggregates byte lengths and never selects payload columns', async () => {
    const database = await read('android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java');
    // Bytes must be BLOB byte lengths (LENGTH on TEXT counts characters).
    assert.ok(
        database.includes('SUM(LENGTH(CAST(message_json AS BLOB)))'),
        'chatScopeStats must measure bytes with LENGTH(CAST(... AS BLOB))'
    );
    assert.ok(
        database.includes('SELECT key, LENGTH(CAST(json AS BLOB)) AS bytes FROM kv_store'),
        'kvEntrySizes must select only the key and the byte length'
    );
    assert.ok(database.includes('COALESCE(SUM(byte_size), 0)'), 'mediaTotals aggregates registered media bytes');
    assert.ok(database.includes('PRAGMA freelist_count'), 'freelistBytes reads the freelist');
    const kvMethod = database.slice(database.indexOf('JSONArray kvEntrySizes'), database.indexOf('JSONObject mediaTotals'));
    assert.ok(!/SELECT json\b/.test(kvMethod), 'kvEntrySizes must not read the json payload through a Cursor');
});

test('the plugin exposes the ledger as plugin methods with zero-plaintext results', async () => {
    const plugin = await read('android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java');
    const statsMethod = plugin.slice(plugin.indexOf('public void storageStats'), plugin.indexOf('public void deviceStorage'));
    assert.ok(statsMethod.length > 0, 'storageStats method exists');
    assert.ok(plugin.includes('@PluginMethod'), 'plugin methods are annotated');
    assert.ok(statsMethod.includes('catch (Throwable'), 'storageStats rejects on Throwable (the mediaSweep OOM lesson)');
    assert.ok(statsMethod.includes('result.put("chatScopes"'), 'storageStats returns the chat scope aggregates');
    assert.ok(statsMethod.includes('recycleFootprint()'), 'storageStats reports the recycle bin footprint');
    assert.ok(plugin.includes('RECYCLE_BIN_DIRECTORY = "recycle_bin"'), 'the bin lives in its own files/ directory');
    const footprint = plugin.slice(plugin.indexOf('private org.json.JSONObject recycleFootprint'), plugin.indexOf('private org.json.JSONObject directoryFootprint'));
    assert.ok(footprint.includes('"heldBytes"'), 'the footprint reserves the held-media figure');
    const deviceMethod = plugin.slice(plugin.indexOf('public void deviceStorage'), plugin.indexOf('private org.json.JSONObject recycleFootprint'));
    assert.ok(deviceMethod.includes('StatFs'), 'deviceStorage reads the volume via StatFs');
});

test('the storage page is wired: tab mapping, async panel, mount point, entry row', async () => {
    const navigation = await read('src/modules/tab-navigation.mjs');
    assert.ok(/storage: 'settings'/.test(navigation), 'storage maps to the settings tab root');

    const app = await read('src/modules/app.mjs');
    assert.ok(app.includes("import('../components/views/StoragePanel.vue')"), 'StoragePanel is an async chunk');
    assert.ok(app.includes("'storage-panel': AsyncStoragePanel"), 'the kebab tag is registered');
    assert.ok(app.includes('provide("storageContext"'), 'the page gets a narrowed context');
    assert.ok(!/inject\("appContext"\)/.test(await read('src/components/views/StoragePanel.vue')), 'the new panel must not inject the whole appContext');

    const index = await read('index.html');
    assert.ok(index.includes('data-page-view="storage"'), 'the panel mounts with a page view hook');

    const dataManager = await read('src/components/settings/DataManager.vue');
    assert.ok(dataManager.includes("currentView = 'storage'"), 'the 本机数据 group carries the entry row');
});

test('B2: storage-page deletions route through the authoritative batch flow', async () => {
    const operations = await read('src/composables/useCardOperations.mjs');
    assert.ok(operations.includes('const deleteCharactersByUuids = '), 'the uuid-addressed entry exists');
    // The uuid entry must reuse batchDeleteCharacters, not splice on its own.
    const entryStart = operations.indexOf('const deleteCharactersByUuids');
    const entryEnd = operations.indexOf('const duplicateCharacter', entryStart);
    const entry = operations.slice(entryStart, entryEnd);
    assert.ok(entry.includes('batchDeleteCharacters()'), 'it delegates to the authoritative batch body');
    assert.ok(!entry.includes('splice('), 'it never mutates the roster itself');

    const app = await read('src/modules/app.mjs');
    assert.ok(/deleteCharacter, deleteCharactersByUuids, toggleCharacterFavorite/.test(app), 'the destructure carries the uuid entry');
    assert.ok(/provide\("storageContext".*deleteCharactersByUuids/.test(app), 'the narrow provide carries the uuid entry');

    const scopedKeys = await read('src/modules/scoped-keys.mjs');
    assert.ok(scopedKeys.includes('export function scopedStorageKey'), 'the registry exports the scoped key shape');
});

test('the storage-stats module sits in the type island (both lists agree)', async () => {
    const jsconfig = JSON.parse((await read('jsconfig.json')).replace(/^\s*\/\/.*$/gm, ''));
    assert.ok(jsconfig.include.includes('src/modules/storage-stats.mjs'), 'jsconfig include carries the module');
    const islandTest = await read('tests/type-island-contract.test.mjs');
    assert.ok(islandTest.includes("'src/modules/storage-stats.mjs'"), 'the island pin table carries the module');
});
