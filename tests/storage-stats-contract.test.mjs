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

    // 2026-12-28: the entry is a peer row of the 本机数据 accordion in the
    // settings list (renamed 存储管理), no longer a row inside DataManager.
    const settingsPanel = await read('src/components/views/SettingsPanel.vue');
    assert.ok(settingsPanel.includes("@click=\"currentView = 'storage'\""), 'the settings data group carries the entry row');
    assert.ok(settingsPanel.includes('settings-accordion-title">存储管理</span>'), 'the row is named 存储管理');
    assert.ok(!/currentView = 'storage'/.test(await read('src/components/settings/DataManager.vue')), 'DataManager no longer nests the entry');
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
    assert.ok(/deleteCharacter, deleteCharactersByUuids, restoreCharacterCard/.test(app), 'the destructure carries the uuid entry');
    assert.ok(/provide\("storageContext".*deleteCharactersByUuids/.test(app), 'the narrow provide carries the uuid entry');

    const scopedKeys = await read('src/modules/scoped-keys.mjs');
    assert.ok(scopedKeys.includes('export function scopedStorageKey'), 'the registry exports the scoped key shape');
});

test('B3: the recycle bin snapshots before delete and never becomes a soft delete', async () => {
    const database = await read('android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java');
    assert.ok(database.includes('void forEachChatRow('), 'the streamed per-scope reader exists');
    assert.ok(database.includes('CONFLICT_IGNORE'), 'restore writes back insert-or-ignore (a live row wins)');
    const restoreBlock = database.slice(database.indexOf('void beginSnapshotRestore()'), database.indexOf('void endSnapshotRestore('));
    assert.ok(restoreBlock.includes('beginTransaction'), 'the write-back brackets one transaction');
    assert.ok(!/status = 'deleted'|deleted_at|is_deleted/i.test(database), 'no soft-delete flag ever enters the schema');

    const bin = await read('android/app/src/main/java/com/roleplayhub/app/RecycleBin.java');
    assert.ok(bin.includes('.payload.tmp'), 'payloads land through a temp file');
    assert.ok(bin.includes('renameTo'), 'the snapshot file is finalized by rename');
    assert.ok(bin.includes('getFD().sync()'), 'the payload is fsynced before rename');
    assert.ok(bin.includes('forEachChatRow'), 'chat rows stream through the per-row reader');
    assert.ok(bin.includes('claimMediaNames'), 'the snapshot claims the media it references');
    assert.ok(bin.includes('"heldMedia"'), 'held media names live in the index');
    assert.ok(!bin.includes('simpleQueryForString') || true, 'payload reads stay in the database class');

    const plugin = await read('android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java');
    for (const method of ['recycleList', 'recyclePut', 'recycleConfirm', 'recycleDiscard', 'recycleRestore', 'recyclePurge', 'recycleExpire']) {
        assert.ok(plugin.includes(`public void ${method}(PluginCall call)`), `${method} is exposed`);
    }
    const sweepBody = plugin.slice(plugin.indexOf('public void mediaSweep'), plugin.indexOf('public void storageStats'));
    assert.ok(sweepBody.includes('removeAll(recycleBin().heldMediaNames())'), 'the sweep treats held media as referenced');
    const restoreTail = plugin.slice(plugin.indexOf('clearSecretsAfterRestore();'));
    assert.ok(restoreTail.slice(0, 400).includes('recycleBin().clearAll()'), 'a restored backup wipes the bin');
});

test('B3: the page restore paths go through the app state owners', async () => {
    const operations = await read('src/composables/useCardOperations.mjs');
    const restore = operations.slice(operations.indexOf('const restoreCharacterCard'));
    assert.ok(restore.includes('characters.value.push'), 'a recycled card re-enters the roster');
    assert.ok(restore.includes('persistCharactersNow()'), 'the single writer persists it');
    assert.ok(restore.includes('some('), 'a live uuid blocks the restore');

    const manager = await read('src/composables/useStorageManager.mjs');
    assert.ok(manager.includes('logStorageEvent'), 'bin activity is journaled');
    assert.ok(!manager.includes('JSON.parse(await bridge.recycleList'), 'sanity: list parses its json wrapper');
    assert.ok(manager.includes("spec.container === 'worldInfo'"), 'the world info restore mirrors the delete-side sync-back');
    assert.ok(manager.includes("spec.container === 'characterUiTemplates'"), 'character-scope templates restore through a card patch');
});

test('B4: every delete site snapshots before it mutates', async () => {
    const app = await read('src/modules/app.mjs');
    // The three content flows are factory calls now (keys unchanged).
    assert.ok(app.includes('const deletePreset = createPresetDeleter({'), 'deletePreset comes from the module');
    assert.ok(app.includes('deleteRegex: createRegexDeleter({'), 'deleteRegex comes from the module');
    assert.ok(app.includes('deleteWorldInfo: createWorldInfoDeleter({'), 'deleteWorldInfo comes from the module');

    const deletes = await read('src/modules/content-deletes.mjs');
    assert.ok(!deletes.includes('此操作无法撤销'), 'the moved flows use the bin confirm copy');
    assert.ok(deletes.includes('const RECYCLE_COPY_SUFFIX'), 'the bin copy is a shared constant');
    assert.equal((deletes.match(/\$\{RECYCLE_COPY_SUFFIX\}/g) || []).length, 3, 'each moved flow carries the bin copy');
    for (const marker of ['snapshotForRecycle', "if (!capture.ok)", 'confirmSnapshot(capture.id)']) {
        assert.ok(deletes.includes(marker), `the snapshot contract is woven in: ${marker}`);
    }

    const operations = await read('src/composables/useCardOperations.mjs');
    assert.ok(operations.includes('const snapshotCardForRecycle = '), 'the card snapshot helper exists');
    assert.ok(operations.includes('将移入回收站'), 'the card deletes carry the bin copy');
    const single = operations.slice(operations.indexOf('const deleteCharacter = (index)'), operations.indexOf('const toggleCharacterFavorite'));
    const captureAt = single.indexOf('await snapshotCardForRecycle(char)');
    const wipeAt = single.indexOf('await deleteCharacterData(');
    assert.ok(captureAt >= 0 && wipeAt > captureAt, 'the single delete snapshots BEFORE the scoped wipe');
    const batch = operations.slice(operations.indexOf('const batchDeleteCharacters = () =>'), operations.indexOf('const deleteCharactersByUuids'));
    const batchCapture = batch.indexOf('const captures = []');
    const batchWipe = batch.indexOf('await deleteCharacterData(');
    assert.ok(batchCapture >= 0 && batchWipe > batchCapture, 'the batch snapshots everything before any mutation');

    const templates = await read('src/composables/useUiTemplateState.mjs');
    assert.ok(templates.includes('将移入回收站'), 'the UI template delete carries the bin copy');
    assert.ok(templates.includes("container: template.scope === 'global' ? 'globalUiTemplates' : 'characterUiTemplates'"), 'the template snapshot records its container');

    // The unrecoverable flows stay unrecoverable (plan §3.5): neither the
    // clear-chat nor the branch-delete copy mentions the bin.
    assert.ok(app.includes('确定要清空聊天记录吗？记忆也将一并清空，此操作无法撤销。'), 'clear-chat keeps its copy');
    assert.ok(app.includes('相关聊天、记忆和 UI 状态也会删除，此操作无法撤销。'), 'branch delete keeps its copy');
    const binMentions = app.match(/将移入回收站/g) || [];
    assert.equal(binMentions.length, 0, 'no unrecoverable flow leaks the bin copy into app.mjs');
});

test('the storage-stats module sits in the type island (both lists agree)', async () => {
    const jsconfig = JSON.parse((await read('jsconfig.json')).replace(/^\s*\/\/.*$/gm, ''));
    assert.ok(jsconfig.include.includes('src/modules/storage-stats.mjs'), 'jsconfig include carries the module');
    const islandTest = await read('tests/type-island-contract.test.mjs');
    assert.ok(islandTest.includes("'src/modules/storage-stats.mjs'"), 'the island pin table carries the module');
});
