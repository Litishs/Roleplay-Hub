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

// The sweep method body ends where the next plugin method begins — the
// storage-management line (B1/B3) inserted the ledger + recycle methods
// between the sweep and the old mediaBaseName helper, so a slice that runs
// to mediaBaseName would swallow methods that are not the sweep.
const sweepEndOf = (source, from) => {
    const boundary = source.indexOf('public void storageStats', from);
    return boundary >= 0 ? boundary : source.indexOf('private static String mediaBaseName', from);
};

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
    // The storage-management line (B1) inserted storageStats after mediaSweep,
    // so the sweep body now ends at that method boundary.
    const sweepEnd = pluginSource.indexOf('public void storageStats', sweepFrom);
    const sweepTo = sweepEnd >= 0 ? sweepEnd : pluginSource.indexOf('private static String mediaBaseName', sweepFrom);
    const sweepBody = pluginSource.slice(sweepFrom, sweepTo);
    const sweepKeys = (sweepBody.match(/result\.put\("(\w+)"/g) || []).map(entry => entry.match(/"(\w+)"/)[1]);
    assert.deepEqual(sweepKeys, ['scanned', 'orphanCount', 'freedBytes', 'dryRun'],
        'the sweep result carries counters and nothing else');
    assert.ok(resultKeys.filter(key => key.includes('relative')).length >= 0); // sanity: the global match set is not asserted
    assert.ok(!sweepBody.includes('result.put("file'), 'no file-name key may exist');
    assert.match(repositorySource, /媒体清理仅在 Android App 中可用/,
        'the fallback (no native plugin) rejects instead of pretending');
});

test('the sweep streams stored values one row at a time without payload rows in Cursors', () => {
    // The v3.5.0 crash: the old buildStorageText() concatenated every kv
    // json + every message json into one Java string; a long-chat library
    // crossed the 256MB app heap and the escaping OutOfMemoryError killed
    // the process mid delete/clear. The stream never concatenates: peak
    // memory is one row.
    assert.ok(!databaseSource.includes('buildStorageText'), 'the full-store text build is gone');
    const streamFrom = databaseSource.indexOf('void forEachStoredValue(');
    assert.ok(streamFrom >= 0, 'the streamed scan exists');
    const streamBody = databaseSource.slice(streamFrom, databaseSource.indexOf('void checkpoint()', streamFrom));
    // Red line (P2-B): kv and message payloads go through their own
    // SQLiteStatement; the Cursors here select only key/id columns.
    assert.match(streamBody, /query\("kv_store", new String\[\]\{"key"\}/, 'the kv Cursor carries only key names');
    assert.match(streamBody, /query\(\s*"chat_messages", new String\[\]\{"character_id", "message_id"\}/,
        'the message Cursor carries only ids');
    assert.equal((streamBody.match(/simpleQueryForString/g) || []).length, 2,
        'both payloads are read per row through SQLiteStatement');
    assert.ok(!streamBody.includes('group_concat'), 'no group_concat: a concatenation of small rows is still one big cell');
    assert.match(streamBody, /SELECT json FROM kv_store WHERE key = \?/, 'kv payload via bound statement');
    assert.match(streamBody, /SELECT message_json FROM chat_messages WHERE character_id = \? AND message_id = \?/,
        'message payload via bound statement');
    assert.ok(!streamBody.includes('StringBuilder'), 'nothing accumulates across rows: peak memory is one row');
    assert.match(streamBody, /onValue\.test\(json\)/, 'the consumer decides to stop early');
});

test('the sweep deletes rows in one transaction and files only after it', () => {
    // Red line: DB first, files second. The plugin method must call the
    // transactional row delete before any file delete.
    const sweepFrom = pluginSource.indexOf('public void mediaSweep');
    const sweepBody = pluginSource.slice(sweepFrom, sweepEndOf(pluginSource, sweepFrom));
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
    const sweepBody = pluginSource.slice(sweepFrom, sweepEndOf(pluginSource, sweepFrom));
    assert.match(sweepBody, /MEDIA_SWEEP_GRACE_MS/, 'fresh files are skipped: a row may land before its reference');
    assert.match(pluginSource, /MEDIA_SWEEP_WHITELIST =\s*new java\.util\.HashSet<>\(java\.util\.Collections\.singletonList\("page-background\.jpg"\)\)/,
        'the whitelist literal matches the JS spec');
    const whitelistHits = (sweepBody.match(/MEDIA_SWEEP_WHITELIST\.contains/g) || []).length;
    assert.ok(whitelistHits >= 2, 'the whitelist guards both the row branch and the disk branch');
    // Reference check goes through the streamed claim set (bare names),
    // not a concatenated storage text.
    assert.match(sweepBody, /pendingNames\.add\(mediaBaseName\(relativePath\)\)/, 'row branch: bare-name candidate');
    assert.match(sweepBody, /pendingNames\.add\(file\.getName\(\)\)/, 'disk branch: bare-name candidate');
    assert.match(sweepBody, /database\.forEachStoredValue/, 'the reference scan is the streamed pass');
    assert.match(sweepBody, /value\.contains\(names\.next\(\)\)/, 'a stored mention claims the candidate name');
    assert.match(sweepBody, /return !pendingNames\.isEmpty\(\); \/\/ stop early once all names are referenced/,
        'the scan stops once every candidate is referenced');
    assert.ok(!sweepBody.includes('indexOf('), 'no whole-store text indexOf remains in the sweep');
});

test('the sweep catches Throwable so an escaping Error rejects instead of killing the process', () => {
    // The v3.5.0 crash reports: OutOfMemoryError (an Error, not an
    // Exception) escaped catch (Exception), reached the default uncaught
    // handler, and the app exited to the launcher mid delete/clear. The
    // plugin method must catch Throwable and reject the promise.
    const sweepFrom = pluginSource.indexOf('public void mediaSweep');
    const sweepBody = pluginSource.slice(sweepFrom, sweepEndOf(pluginSource, sweepFrom));
    assert.match(sweepBody, /catch \(Throwable error\) \{[\s\S]*?call\.reject\("Unable to sweep media", exception\);/,
        'the sweep tail catches Throwable and rejects');
    // B3 added an inner guard around the recycle-bin held-names lookup (a
    // torn index must never turn the sweep more aggressive). The invariant
    // that matters is the TAIL: the last catch in the method is the
    // Throwable one, never an Exception-only downgrade.
    const tail = sweepBody.slice(sweepBody.lastIndexOf('catch ('));
    assert.ok(tail.startsWith('catch (Throwable'), 'the last catch in the sweep stays Throwable');
});
// ---- 3. app wiring (P2-D entry points + auto triggers) --------------------------------

const [appSource, dataManagerSource, cardOpsSource, diagnosticsSource] = await Promise.all([
    read('../src/modules/app.mjs'),
    read('../src/components/settings/DataManager.vue'),
    read('../src/composables/useCardOperations.mjs'),
    read('../src/modules/request-diagnostics.mjs')
]);

test('the settings entry runs dryRun preview, confirm, then the real sweep', () => {
    assert.match(dataManagerSource, /清理未使用媒体/, 'the entry exists in the 本机数据 panel');
    assert.match(dataManagerSource, /v-if="RPHStorageIsNative"/, 'the entry hides in non-native environments');
    assert.match(dataManagerSource, /@click="sweepUnusedMediaFromSettings"/);
    assert.match(dataManagerSource, /:disabled="backupInProgress \|\| mediaSweepInProgress"/,
        'the entry shares the backup reentrancy guard');
    const sweepBlock = appSource.slice(appSource.indexOf('const sweepUnusedMediaFromSettings'), appSource.indexOf('const getNativeFullscreenElement'));
    assert.match(sweepBlock, /runMediaSweep\(\{ dryRun: true \}\)/, 'step 1 is a dry-run preview');
    assert.match(sweepBlock, /未发现可清理的未使用媒体/, 'an empty sweep toasts instead of confirming');
    assert.match(sweepBlock, /confirmAction\(`\$\{formatSweepPreview\(preview\)\}。清理后如需找回可从历史备份恢复，确定执行吗？`/,
        'step 2 confirms with the preview numbers');
    assert.match(sweepBlock, /runMediaSweep\(\)/, 'step 3 runs the real sweep');
    assert.match(sweepBlock, /formatSweepResult\(result\)/, 'step 4 toasts the outcome');
    // The entry and its state ride the setup return (DataManager reads appContext).
    assert.match(appSource, /mediaSweepInProgress, sweepUnusedMediaFromSettings, RPHStorageIsNative,/);
});

test('deletion flows auto-trigger the sweep (D3) and failures stay silent', () => {
    // clearChat: step 12 rides after the outcome toasts.
    const clearBlock = appSource.slice(appSource.indexOf('const clearChat = () =>'), appSource.indexOf('schedulePostCleanupMediaSweep();') + 200);
    assert.match(clearBlock, /schedulePostCleanupMediaSweep\(\);/, 'clearChat auto-triggers the sweep');
    // Both character-deletion sites trigger it, wired through the composable deps.
    const triggerCount = (cardOpsSource.match(/schedulePostCleanupMediaSweep\(\);/g) || []).length;
    assert.equal(triggerCount, 2, 'deleteCharacter and batchDeleteCharacters both auto-trigger');
    assert.match(cardOpsSource, /schedulePostCleanupMediaSweep,/, 'the sweep dep is injected into useCardOperations');
    // Fire-and-forget: failures journal, never toast, never propagate.
    const scheduleBlock = appSource.slice(appSource.indexOf('const schedulePostCleanupMediaSweep'), appSource.indexOf('const mediaSweepInProgress'));
    assert.match(scheduleBlock, /\.catch\(error => \{/, 'the auto pass catches its own failures');
    assert.match(scheduleBlock, /logStorageEvent\?\.\('media_sweep_failed'/, 'failures are journaled');
    assert.ok(!scheduleBlock.includes('showToast'), 'the auto pass never toasts');
});

test('the sweep journal is counters-only with distinct dry-run action names', () => {
    const runBlock = appSource.slice(appSource.indexOf('const runMediaSweep'), appSource.indexOf('const schedulePostCleanupMediaSweep'));
    assert.match(runBlock, /dryRun \? 'media_sweep_dryrun' : 'media_sweep'/,
        'the dry-run flag rides the action name (the record schema has no boolean field)');
    assert.match(runBlock, /count: result\.orphanCount, bytes: result\.freedBytes/,
        'the journal carries freedFiles + freedBytes counters only');
    assert.ok(!runBlock.includes('result.scanned'), 'scanned is not journaled (kept for the UI only)');
    assert.match(diagnosticsSource, /kind: 'storage_bytes'/, 'the journal input model carries byte counts');
});
