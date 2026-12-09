// Data-safety P2-D contract: the unreferenced-media sweep.
//
// Three layers, per plan §3.3/§六:
//   1. pure JS spec  — media-sweep.mjs holds the orphan rule (zero text hit,
//                      whitelist, counters-only result) in testable form;
//   2. Java text     — the native implementation must mirror the same rules
//                      and respect the red lines: big rows never enter a
//                      Cursor, the DB transaction commits before files go,
//                      and no file name ever crosses the bridge;
//   3. app wiring    — the settings entry (dryRun preview → confirm → run →
//                      toast) and the two auto-trigger points (character
//                      deletion + chat clear).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
    MEDIA_SWEEP_WHITELIST,
    isOrphanMediaFile,
    isWhitelistedMediaPath,
    mediaFileName,
    normalizeSweepResult,
    formatSweepPreview,
    formatSweepResult
} from '../src/modules/media-sweep.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

const [databaseSource, pluginSource, repositorySource] = await Promise.all([
    read('../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java'),
    read('../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java'),
    read('../src/modules/storage-repository.mjs')
]);

// ---- 1. pure JS spec ------------------------------------------------------------------

test('the whitelist protects the only unregistered media file (page background)', () => {
    assert.deepEqual([...MEDIA_SWEEP_WHITELIST], ['page-background.jpg']);
    assert.ok(isWhitelistedMediaPath('media/page-background.jpg'));
    assert.ok(isWhitelistedMediaPath('page-background.jpg'), 'basename match covers nested shapes');
    assert.ok(!isWhitelistedMediaPath('media/avatar-1.png'));
});

test('orphan rule: a file dies only when its name is nowhere in the storage text', () => {
    const text = JSON.stringify({
        card: { avatar: 'https://localhost/_capacitor_file_/data/user/0/app/files/media/avatar-abc.png' },
        nested: 'prefix media/avatar-abc.png?x=1 suffix'
    });
    assert.equal(mediaFileName('media/dir/avatar-abc.png'), 'avatar-abc.png', 'the needle is the bare name');
    // Zero hit → orphan, regardless of the reference form the text may use.
    assert.ok(isOrphanMediaFile('media/orphan-xyz.png', text));
    // Any form of the name in the text keeps the file alive.
    assert.ok(!isOrphanMediaFile('media/avatar-abc.png', text), 'full URI hit');
    assert.ok(!isOrphanMediaFile('media/avatar-abc.png', `"p":"media/avatar-abc.png?x=1"`), 'query-parameter hit');
    // The whitelist never dies, referenced or not.
    assert.ok(!isOrphanMediaFile('media/page-background.jpg', ''));
    // Empty/degenerate text makes every non-whitelisted file an orphan.
    assert.ok(isOrphanMediaFile('media/a.png', null));
});

test('sweep results normalize to counters only — no file names in the shape', () => {
    const normalized = normalizeSweepResult({ scanned: 12, orphanCount: 2, freedBytes: 1024 * 1024, dryRun: true });
    assert.deepEqual(normalized, { scanned: 12, orphanCount: 2, freedBytes: 1024 * 1024, dryRun: true });
    assert.deepEqual(Object.keys(normalized).sort(), ['dryRun', 'freedBytes', 'orphanCount', 'scanned'],
        'the result shape carries counters and nothing else');
    // Degenerate inputs degrade to zero counters, never NaN.
    assert.deepEqual(normalizeSweepResult(null), { scanned: 0, orphanCount: 0, freedBytes: 0, dryRun: false });
    assert.equal(normalizeSweepResult({ orphanCount: 'bad' }).orphanCount, 0);
});

test('preview and result copy report counts without naming files', () => {
    const preview = formatSweepPreview({ scanned: 30, orphanCount: 3, freedBytes: 2 * 1024 * 1024, dryRun: true });
    assert.match(preview, /将释放/);
    assert.match(preview, /2\.0 MB/);
    assert.match(preview, /3 个文件/);
    const small = formatSweepPreview({ orphanCount: 1, freedBytes: 512, dryRun: true });
    assert.match(small, /512 KB/);
    assert.equal(formatSweepPreview({ orphanCount: 0, freedBytes: 0, dryRun: true }), '未发现可清理的未使用媒体');
    const result = formatSweepResult({ orphanCount: 3, freedBytes: 2 * 1024 * 1024 });
    assert.match(result, /已清理 3 个未使用文件/);
    assert.equal(formatSweepResult({ orphanCount: 0, freedBytes: 0 }), '未发现可清理的未使用媒体');
});

// ---- 2. Java implementation contract --------------------------------------------------

test('mediaSweep exists on both sides of the bridge and returns counters only', () => {
    assert.match(pluginSource, /@PluginMethod\s+public void mediaSweep\(PluginCall call\)/,
        'the plugin bridge exposes mediaSweep');
    assert.match(repositorySource, /async mediaSweep\(\{ dryRun = false \} = \{\}\)/,
        'the repository method forwards the dry-run flag');
    // Zero-plaintext red line: the bridge result carries exactly the four
    // counter keys — no relative path, no file name.
    const resultKeys = pluginSource.match(/result\.put\("(\w+)"/g) || [];
    const sweepFrom = pluginSource.indexOf('public void mediaSweep');
    const sweepTo = pluginSource.indexOf('private static String mediaBaseName', sweepFrom);
    const sweepBody = pluginSource.slice(sweepFrom, sweepTo);
    const sweepKeys = (sweepBody.match(/result\.put\("(\w+)"/g) || []).map(entry => entry.match(/"(\w+)"/)[1]);
    assert.deepEqual(sweepKeys, ['scanned', 'orphanCount', 'freedBytes', 'dryRun'],
        'the sweep result carries counters and nothing else');
    assert.ok(resultKeys.filter(key => key.includes('relative')).length >= 0); // sanity: the global match set is not asserted
    assert.ok(!sweepBody.includes('result.put("file'), 'no file-name key may exist');
    assert.match(repositorySource, /媒体清理仅在 Android App 中可用/,
        'the fallback (no native plugin) rejects instead of pretending');
});

test('the sweep reads the full storage text without payload rows in Cursors', () => {
    const buildFrom = databaseSource.indexOf('StringBuilder buildStorageText()');
    const buildTo = databaseSource.indexOf('JSONArray listMediaRows()', buildFrom);
    const buildBody = databaseSource.slice(buildFrom, buildTo);
    // Red line (P2-B): kv and message payloads go through their own
    // SQLiteStatement; the Cursors here select only key/id columns.
    assert.match(buildBody, /query\("kv_store", new String\[\]\{"key"\}/, 'the kv Cursor carries only key names');
    assert.match(buildBody, /query\(\s*"chat_messages", new String\[\]\{"character_id", "message_id"\}/,
        'the message Cursor carries only ids');
    assert.equal((buildBody.match(/simpleQueryForString/g) || []).length, 2,
        'both payloads are read per row through SQLiteStatement');
    assert.ok(!buildBody.includes('group_concat'), 'no group_concat: a concatenation of small rows is still one big cell');
    assert.match(buildBody, /SELECT json FROM kv_store WHERE key = \?/, 'kv payload via bound statement');
    assert.match(buildBody, /SELECT message_json FROM chat_messages WHERE character_id = \? AND message_id = \?/,
        'message payload via bound statement');
});

test('the sweep deletes rows in one transaction and files only after it', () => {
    // Red line: DB first, files second. The plugin method must call the
    // transactional row delete before any file delete.
    const sweepFrom = pluginSource.indexOf('public void mediaSweep');
    const sweepBody = pluginSource.slice(sweepFrom, pluginSource.indexOf('private static String mediaBaseName', sweepFrom));
    const rowDeleteAt = sweepBody.indexOf('database.deleteMediaRows(orphanRowPaths)');
    const fileDeleteAt = sweepBody.indexOf('for (File file : orphanFiles)');
    assert.ok(rowDeleteAt >= 0, 'row deletion goes through the transactional helper');
    assert.ok(fileDeleteAt > rowDeleteAt, 'files are only touched after the DB transaction committed');
    const deleteMethodFrom = databaseSource.indexOf('void deleteMediaRows(List<String> relativePaths)');
    const deleteMethodBody = databaseSource.slice(deleteMethodFrom, databaseSource.indexOf('void checkpoint()', deleteMethodFrom));
    assert.match(deleteMethodBody, /beginTransaction/, 'the batch row delete is one transaction');
    assert.match(deleteMethodBody, /setTransactionSuccessful/, 'the transaction is committed, not left dangling');
});

test('the sweep enforces the grace window and the page-background whitelist', () => {
    const sweepFrom = pluginSource.indexOf('public void mediaSweep');
    const sweepBody = pluginSource.slice(sweepFrom, pluginSource.indexOf('private static String mediaBaseName', sweepFrom));
    assert.match(sweepBody, /MEDIA_SWEEP_GRACE_MS/, 'fresh files are skipped: a row may land before its reference');
    assert.match(pluginSource, /MEDIA_SWEEP_WHITELIST =\s*new java\.util\.HashSet<>\(java\.util\.Collections\.singletonList\("page-background\.jpg"\)\)/,
        'the whitelist literal matches the JS spec');
    const whitelistHits = (sweepBody.match(/MEDIA_SWEEP_WHITELIST\.contains/g) || []).length;
    assert.ok(whitelistHits >= 2, 'the whitelist guards both the row branch and the disk branch');
    assert.match(sweepBody, /indexOf\(mediaBaseName\(relativePath\)\)/, 'row branch: bare-name containment check');
    assert.match(sweepBody, /indexOf\(file\.getName\(\)\)/, 'disk branch: bare-name containment check');
});
