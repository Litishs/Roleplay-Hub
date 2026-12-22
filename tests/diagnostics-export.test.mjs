// Runtime tests for src/composables/useDiagnosticsExport.mjs (arch slimming C1).
// The composable talks to the real request-diagnostics journal (a module
// singleton). Records are seeded through the journal's own public API and
// wiped between tests; a localStorage stub lets the journal's persist path
// succeed in Node so its revision bumps (and onChange listeners) fire, which
// is what drives the Vue counters. The native bridges (window.Capacitor,
// navigator.clipboard) are faked per test and restored in t.after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, reactive, ref } from 'vue';
import { useDiagnosticsExport } from '../src/composables/useDiagnosticsExport.mjs';
import { RPHRequestDiagnostics } from '../src/modules/request-diagnostics.mjs';

// --- environment shims -------------------------------------------------------

// The journal persists through globalThis.localStorage; without it the
// revision never bumps and the reactive counters stay stale in-process.
const storageMap = new Map();
globalThis.localStorage = {
    getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, value) => { storageMap.set(key, String(value)); },
    removeItem: (key) => { storageMap.delete(key); }
};

const withWindow = (t, windowValue) => {
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const original = globalThis.window;
    globalThis.window = windowValue;
    t.after(() => {
        if (had) globalThis.window = original;
        else delete globalThis.window;
    });
};

const withNavigatorClipboard = async (t, impl) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
        value: { clipboard: { writeText: impl } },
        configurable: true, writable: true
    });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    });
};

// --- harness -----------------------------------------------------------------

const createHarness = (overrides = {}) => {
    const calls = { toasts: [], confirms: [], downloads: [], branches: 0 };
    const harness = {
        calls,
        currentView: overrides.currentView || { value: 'chat' },
        settings: overrides.settings || { chatProviderId: 'prov-1' },
        appVersionName: { value: overrides.versionName ?? '3.5.0' },
        appVersionCode: { value: overrides.versionCode ?? 205000 },
        appBuildType: { value: overrides.buildType ?? 'release' },
        characters: { value: overrides.characters ?? [{ uuid: 'char-1' }] },
        readStoryBranchesForCharacter: async () => { calls.branches += 1; return { branches: [] }; },
        showToast: (message, type = 'info') => { calls.toasts.push({ message, type }); },
        confirmAction: (message, callback) => { calls.confirms.push({ message, callback }); }
    };
    harness.cardUtils = 'cardUtils' in overrides
        ? overrides.cardUtils
        : {
            downloadBlob: async (blob, fileName) => {
                calls.downloads.push({ blob, fileName });
                return { saved: true, target: 'native' };
            }
        };
    harness.deps = {
        currentView: harness.currentView,
        settings: harness.settings,
        appVersionName: harness.appVersionName,
        appVersionCode: harness.appVersionCode,
        appBuildType: harness.appBuildType,
        characters: harness.characters,
        readStoryBranchesForCharacter: harness.readStoryBranchesForCharacter,
        showToast: harness.showToast,
        confirmAction: harness.confirmAction,
        cardUtils: harness.cardUtils
    };
    harness.composable = useDiagnosticsExport(harness.deps);
    return harness;
};

const seedRecord = ({ category = 'chat', severity, outcome = 'ok' } = {}) => {
    const handle = RPHRequestDiagnostics.begin({ category, action: 'seed', ...(severity ? { severity } : {}) });
    if (outcome === 'ok') handle.complete({ result: 'ok' });
    else handle.fail({ name: 'SeedError', message: 'seed failure' });
    return handle;
};

const drain = async () => {
    // The journal debounces its revision bump on a 40 ms persist timer, so
    // the reactive counters only settle after that window.
    await new Promise((resolve) => setTimeout(resolve, 60));
    await nextTick();
    await new Promise((resolve) => setImmediate(resolve));
};

// Deterministic variant for mutation→assertion chains: wait until the
// journal's own revision actually moved past `before`, then let Vue settle.
const drainUntilBumped = async (before) => {
    for (let i = 0; i < 50 && RPHRequestDiagnostics.getRevision() === before; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await drain();
};

test.beforeEach(() => {
    RPHRequestDiagnostics.clear();
});

// --- copy flow ---------------------------------------------------------------

test('copy with an empty journal reports the empty state instead of exporting', async (t) => {
    withWindow(t, {});
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: false, empty: true });
    assert.deepEqual(h.calls.toasts, [{ message: '暂无诊断记录', type: 'info' }]);
    assert.equal(h.calls.downloads.length, 0);
});

test('copy writes the BOM-prefixed JSON to the clipboard and toasts success', async (t) => {
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: true, mode: 'copy' });
    assert.equal(written.charCodeAt(0), 0xFEFF, 'the export carries a UTF-8 BOM');
    const json = JSON.parse(written.slice(1));
    assert.equal(json.appVersion, '3.5.0 (205000)');
    assert.equal(json.buildType, 'release');
    assert.ok(Array.isArray(json.records) && json.records.length >= 1);
    assert.deepEqual(h.calls.toasts, [{ message: '诊断日志已复制到剪贴板', type: 'success' }]);
});

test('a failed clipboard write toasts the failure copy', async (t) => {
    withWindow(t, {});
    await withNavigatorClipboard(t, undefined); // no clipboard API at all
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: false, mode: 'copy' });
    assert.deepEqual(h.calls.toasts, [{ message: '复制失败，请稍后重试', type: 'error' }]);
});

// --- file flow ---------------------------------------------------------------

const expectBlobBom = async (blob) => {
    // Blob.text() strips a leading UTF-8 BOM, so inspect the raw bytes.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.deepEqual([bytes[0], bytes[1], bytes[2]], [0xEF, 0xBB, 0xBF], 'the export carries a UTF-8 BOM');
    return JSON.parse(await blob.text());
};

test('file mode hands the BOM-prefixed JSON with a chatIntegrity section to downloadBlob', async (t) => {
    withWindow(t, {}); // no native chatAudit bridge → chatIntegrity exports null
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('file');
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'file');
    assert.equal(result.target, 'native');
    assert.match(result.fileName, /^rph-diagnostics-\d{8}-\d{6}\.json$/);
    assert.deepEqual(result.fileName, h.calls.downloads[0].fileName);
    const json = await expectBlobBom(h.calls.downloads[0].blob);
    assert.ok('chatIntegrity' in json, 'the integrity section rides along (null on desktop)');
    assert.deepEqual(h.calls.toasts, [{ message: `已导出 ${json.records.length} 条诊断日志为 ${result.fileName}`, type: 'success' }]);
});

test('the integrity section is built through the native bridge and the branch reader', async (t) => {
    withWindow(t, { Capacitor: { Plugins: { NativeStorage: { chatAudit: async () => ({ json: '[]' }) } } } });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.exportRequestDiagnostics('file');
    const json = await expectBlobBom(h.calls.downloads[0].blob);
    // Report shape from chat-integrity.mjs: three buckets, one per audit row
    // class (empty audit rows → everything healthy-entries-none).
    assert.deepEqual(Object.keys(json.chatIntegrity), ['healthy', 'collapsed', 'orphan']);
    assert.equal(h.calls.branches, 1, 'readStoryBranchesForCharacter ran per character');
});

test('without cardUtils and without a DOM the file export fails gracefully', async (t) => {
    withWindow(t, {});
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness({ cardUtils: undefined });
    const result = await h.composable.exportRequestDiagnostics('file');
    assert.deepEqual(result, { ok: false, mode: 'file' });
    assert.deepEqual(h.calls.toasts, [{ message: '导出诊断日志失败，请稍后重试', type: 'error' }]);
});

// --- clear -------------------------------------------------------------------

test('clear goes through the confirmation first and only clears on confirm', async (t) => {
    withWindow(t, {});
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    h.composable.clearRequestDiagnostics();
    assert.equal(h.calls.confirms.length, 1);
    assert.equal(h.calls.confirms[0].message, '确定要清空全部运行日志吗？此操作无法撤销。');
    assert.equal(RPHRequestDiagnostics.getAll().length, 1, 'nothing cleared before the user confirms');
    await h.calls.confirms[0].callback();
    await drain();
    assert.equal(RPHRequestDiagnostics.getAll().length, 0);
    assert.deepEqual(h.calls.toasts, [{ message: '运行日志已清空', type: 'success' }]);
});

// --- toast action ------------------------------------------------------------

test('the failure-toast action triggers a clipboard export', async (t) => {
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const action = h.composable.buildDiagnosticsToastAction();
    assert.equal(action.label, '导出诊断');
    action.run();
    await drain();
    assert.ok(written.length > 0, 'the clipboard received the export');
    assert.deepEqual(h.calls.toasts, [{ message: '诊断日志已复制到剪贴板', type: 'success' }]);
});

// --- summary copy ------------------------------------------------------------

test('copyDiagnosticsSummary writes the journal short summary and toasts success', async (t) => {
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.copyDiagnosticsSummary();
    assert.equal(written, RPHRequestDiagnostics.buildShortSummary());
    assert.deepEqual(h.calls.toasts, [{ message: '摘要已复制，可直接粘贴分享', type: 'success' }]);
});

test('copyDiagnosticsSummary toasts the failure copy when the clipboard is unavailable', async (t) => {
    withWindow(t, {});
    await withNavigatorClipboard(t, undefined);
    const h = createHarness();
    await h.composable.copyDiagnosticsSummary();
    assert.deepEqual(h.calls.toasts, [{ message: '复制失败，请稍后重试', type: 'error' }]);
});

// --- breadcrumb watches ------------------------------------------------------

test('the view/provider breadcrumb watches stamp records created after a switch', async (t) => {
    withWindow(t, {});
    // The watches need real reactivity: plain objects would never fire.
    const h = createHarness({ currentView: ref('chat'), settings: reactive({ chatProviderId: 'prov-1' }) });
    h.currentView.value = 'settings';
    h.settings.chatProviderId = 'prov-2';
    await nextTick();
    const handle = RPHRequestDiagnostics.begin({ category: 'runtime', action: 'after-breadcrumbs' });
    handle.complete({ result: 'ok' });
    // Only runtime records carry the breadcrumb trail (journal rule).
    const record = RPHRequestDiagnostics.getAll().find((r) => r.action === 'after-breadcrumbs');
    const names = record.breadcrumbs.map((b) => b.name);
    assert.ok(names.includes('view_change'), 'view switch stamped');
    assert.ok(names.includes('provider_switch'), 'provider switch stamped');
});

// --- failure-list and clipboard details --------------------------------------

test('pending records stay out of the failure list', async () => {
    RPHRequestDiagnostics.begin({ category: 'chat', action: 'in-flight' }); // never completed
    seedRecord({ category: 'chat', severity: 'fatal', outcome: 'failed' });
    const h = createHarness();
    const list = h.composable.diagnosticsFailureRecords.value;
    assert.equal(list.length, 1);
    assert.equal(list[0].result, 'failed');
});

test('writeClipboardText prefers the native bridge when it offers clipboardWrite', async (t) => {
    const nativeWrites = [];
    withWindow(t, { Capacitor: { Plugins: { NativeStorage: { clipboardWrite: async ({ text }) => { nativeWrites.push(text); } } } } });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: true, mode: 'copy' });
    assert.equal(nativeWrites.length, 1);
    assert.equal(nativeWrites[0].charCodeAt(0), 0xFEFF, 'the native bridge receives the BOM-prefixed JSON');
    assert.deepEqual(h.calls.toasts, [{ message: '诊断日志已复制到剪贴板', type: 'success' }]);
});

test('an empty build type falls back to web, or capacitor when a bridge exists', async (t) => {
    seedRecord({ category: 'chat', outcome: 'ok' });
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    const webHarness = createHarness({ buildType: '' });
    await webHarness.composable.exportRequestDiagnostics('copy');
    assert.equal(JSON.parse(written.slice(1)).buildType, 'web');
    withWindow(t, { Capacitor: { Plugins: {} } });
    written = '';
    const capacitorHarness = createHarness({ buildType: '' });
    await capacitorHarness.composable.exportRequestDiagnostics('copy');
    assert.equal(JSON.parse(written.slice(1)).buildType, 'capacitor');
});

test('a thrown clipboard failure lands in the export catch branch', async (t) => {
    withWindow(t, {});
    await withNavigatorClipboard(t, async () => { throw new Error('boom'); });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.equal(result.ok, false);
    assert.equal(result.error.message, 'boom');
    assert.deepEqual(h.calls.toasts, [{ message: '导出诊断失败: boom', type: 'error' }]);
});

test('a thrown clipboard failure in the summary copy lands in its catch branch', async (t) => {
    withWindow(t, {});
    await withNavigatorClipboard(t, async () => { throw new Error('boom'); });
    const h = createHarness();
    await h.composable.copyDiagnosticsSummary();
    assert.deepEqual(h.calls.toasts, [{ message: '复制摘要失败', type: 'error' }]);
});

// --- integrity bridge details ------------------------------------------------

test('a chatAudit reply without json falls back to empty audit rows', async (t) => {
    withWindow(t, { Capacitor: { Plugins: { NativeStorage: { chatAudit: async () => ({}) } } } });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.exportRequestDiagnostics('file');
    const json = await expectBlobBom(h.calls.downloads[0].blob);
    assert.deepEqual(Object.keys(json.chatIntegrity), ['healthy', 'collapsed', 'orphan'], 'the audit still ran, not an error entry');
});

test('a failing chatAudit surfaces a truncated error entry in the section', async (t) => {
    withWindow(t, { Capacitor: { Plugins: { NativeStorage: { chatAudit: async () => { throw new Error('x'.repeat(120)); } } } } });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.exportRequestDiagnostics('file');
    const json = await expectBlobBom(h.calls.downloads[0].blob);
    assert.equal(json.chatIntegrity.error.length, 80, 'the error text is clamped to 80 chars');
});

test('an audit error without a message falls back to the error name', async (t) => {
    withWindow(t, { Capacitor: { Plugins: { NativeStorage: { chatAudit: async () => { throw { name: 'Oops' }; } } } } });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.exportRequestDiagnostics('file');
    const json = await expectBlobBom(h.calls.downloads[0].blob);
    assert.equal(json.chatIntegrity.error, 'Oops');
});

// --- export mechanics --------------------------------------------------------

test('the export JSON is pretty-printed with a two-space indent', async (t) => {
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.exportRequestDiagnostics('copy');
    assert.ok(written.includes('\n  "schemaVersion"'), 'two-space indent');
});

test('the export filename starts with the current year and month', async (t) => {
    withWindow(t, {});
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('file');
    const now = new Date();
    const prefix = `rph-diagnostics-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    assert.ok(result.fileName.startsWith(prefix), `${result.fileName} starts with ${prefix}`);
});

test('export defaults to copy mode when called without arguments', async (t) => {
    withWindow(t, {});
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics();
    assert.deepEqual(result, { ok: true, mode: 'copy' });
    assert.ok(written.length > 0);
});

// --- copy→file promotion (the v3.5.0 truncated-crash-export incident) ---------

const withNativeFileBridge = (t) => {
    withWindow(t, {
        Capacitor: {
            Plugins: {
                NativeStorage: {
                    exportFileStart: async () => ({ ready: true }),
                    exportFileEnd: async () => ({ saved: true })
                }
            }
        }
    });
};

test('copy promotes to the native file channel instead of truncating on the clipboard', async (t) => {
    withNativeFileBridge(t);
    let written = '';
    await withNavigatorClipboard(t, async (text) => { written = text; return true; });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    // The crash notice and failure toast pass 'copy'; on a device with the
    // chunked export bridge the full JSON must land in a file, not in a
    // paste target that clamps it.
    assert.deepEqual(h.calls.downloads.length, 1, 'downloadBlob was used');
    assert.equal(written, '', 'the clipboard was not touched');
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'file');
});

test('an empty journal still short-circuits before the native picker opens', async (t) => {
    withNativeFileBridge(t);
    await withNavigatorClipboard(t, async () => true);
    const h = createHarness();
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: false, empty: true });
    assert.equal(h.calls.downloads.length, 0, 'no picker for an empty journal');
});

test('a cancelled native export reports cancelled instead of a fake success', async (t) => {
    withNativeFileBridge(t);
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness({
        cardUtils: { downloadBlob: async () => ({ saved: false, cancelled: true, target: 'document' }) }
    });
    const result = await h.composable.exportRequestDiagnostics('copy');
    assert.deepEqual(result, { ok: false, mode: 'file', cancelled: true });
    assert.deepEqual(h.calls.toasts, [{ message: '已取消导出', type: 'info' }],
        'a picker dismissal is user intent, not a failure toast');
});

test('the short summary stays on the clipboard even when the file channel exists', async (t) => {
    withNativeFileBridge(t);
    const nativeWrites = [];
    withWindow(t, {
        Capacitor: {
            Plugins: {
                NativeStorage: {
                    clipboardWrite: async ({ text }) => { nativeWrites.push(text); },
                    exportFileStart: async () => ({ ready: true }),
                    exportFileEnd: async () => ({ saved: true })
                }
            }
        }
    });
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness();
    await h.composable.copyDiagnosticsSummary();
    assert.equal(nativeWrites.length, 1, 'the summary went to the clipboard');
    assert.equal(h.calls.downloads.length, 0, 'the summary never opens the file picker');
});

test('downloadBlob is asked to stay quiet and a targetless success still saves', async (t) => {
    withWindow(t, {});
    const optionsSeen = [];
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness({ cardUtils: { downloadBlob: async (blob, fileName, options) => { optionsSeen.push(options); return { saved: true }; } } });
    const result = await h.composable.exportRequestDiagnostics('file');
    assert.deepEqual(optionsSeen, [{ quiet: true }]);
    assert.equal(result.ok, true, 'saved:true alone counts as saved');
    assert.deepEqual(h.calls.toasts, [{ message: `已导出 1 条诊断日志为 ${result.fileName}`, type: 'success' }]);
});

test('a throwing downloadBlob falls through to the failure toast', async (t) => {
    withWindow(t, {});
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness({ cardUtils: { downloadBlob: async () => { throw new Error('nope'); } } });
    const result = await h.composable.exportRequestDiagnostics('file');
    assert.deepEqual(result, { ok: false, mode: 'file' });
    assert.deepEqual(h.calls.toasts, [{ message: '导出诊断日志失败，请稍后重试', type: 'error' }]);
});

test('without cardUtils the <a download> fallback saves in the browser DOM', async (t) => {
    // Fake a minimal DOM + object URL layer so the legacy fallback runs.
    const created = [];
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const urlDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    Object.defineProperty(globalThis, 'document', {
        value: {
            createElement: (tag) => { const el = { tag, href: '', download: '', click: () => { created.push(el); } }; return el; },
            body: { appendChild: () => { } }
        },
        configurable: true, writable: true
    });
    Object.defineProperty(globalThis, 'URL', {
        value: { createObjectURL: () => 'blob:fake', revokeObjectURL: () => { } },
        configurable: true, writable: true
    });
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
        if (urlDescriptor) Object.defineProperty(globalThis, 'URL', urlDescriptor);
    });
    withWindow(t, {});
    seedRecord({ category: 'chat', outcome: 'ok' });
    const h = createHarness({ cardUtils: undefined });
    const result = await h.composable.exportRequestDiagnostics('file');
    assert.equal(result.ok, true, 'the fallback saved the file');
    assert.equal(result.target, 'unknown', 'the pre-initialized target rides through (documented quirk)');
    assert.equal(created.length, 1);
    assert.equal(created[0].tag, 'a');
    assert.match(result.fileName, /^rph-diagnostics-\d{8}-\d{6}\.json$/);
    assert.deepEqual(h.calls.toasts, [{ message: `已导出 1 条诊断日志为 ${result.fileName}`, type: 'success' }]);
});

// --- reactive projections ----------------------------------------------------

test('the failure list sorts by severity and hides ok/pending records', async () => {
    seedRecord({ category: 'memory', severity: 'info', outcome: 'ok' });      // hidden: ok
    seedRecord({ category: 'chat', outcome: 'ok' });                          // hidden: ok
    seedRecord({ category: 'memory', severity: 'warn', outcome: 'failed' });
    seedRecord({ category: 'chat', severity: 'error', outcome: 'failed' });
    seedRecord({ category: 'chat', severity: 'fatal', outcome: 'failed' });
    seedRecord({ category: 'memory', severity: 'info', outcome: 'failed' });
    const h = createHarness();
    const list = h.composable.diagnosticsFailureRecords.value;
    // The journal escalates a failed info record to warn on fail(); the
    // projection itself only sorts by whatever severity is on the record.
    assert.deepEqual(list.map((r) => r.severity), ['fatal', 'error', 'warn', 'warn']);
    for (const record of list) {
        assert.ok(record.result !== 'ok' && record.result !== 'pending', record.result);
    }
});

test('chatDiagnosticsCount only counts chat-category records and follows the journal', async (t) => {
    withWindow(t, {});
    const h = createHarness();
    const initial = h.composable.chatDiagnosticsCount.value;
    assert.equal(h.composable.requestDiagnosticsCount.value, initial, 'no records seeded yet');
    let rev = RPHRequestDiagnostics.getRevision();
    seedRecord({ category: 'memory', outcome: 'ok' });
    seedRecord({ category: 'chat', outcome: 'ok' });
    await drainUntilBumped(rev);
    assert.equal(h.composable.chatDiagnosticsCount.value, initial + 1);
    assert.equal(h.composable.requestDiagnosticsCount.value, initial + 2);
    // A chat generation still running (pending) also counts — it is a chat
    // record; the all-activities tally moves with every published write.
    rev = RPHRequestDiagnostics.getRevision();
    const handle = RPHRequestDiagnostics.begin({ category: 'chat', action: 'generate' });
    await drainUntilBumped(rev);
    assert.equal(h.composable.requestDiagnosticsCount.value, initial + 3);
    assert.equal(h.composable.chatDiagnosticsCount.value, initial + 2);
    rev = RPHRequestDiagnostics.getRevision();
    handle.complete({ result: 'ok' });
    await drainUntilBumped(rev);
    // Completing does not add a record: there are two chat records in total.
    assert.equal(h.composable.chatDiagnosticsCount.value, initial + 2);
});
