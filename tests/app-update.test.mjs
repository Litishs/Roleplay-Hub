// Runtime tests for src/composables/useAppUpdate.mjs (arch slimming C1).
// The composable wires the real update-checker module, so GitHub traffic is
// intercepted at globalThis.fetch and the native bridge (window.Capacitor
// plugins) is faked per test and restored in t.after. Sanitizing behaviour of
// renderReleaseNotesHtml is covered by lib-esm-smoke output comparison; here
// only the two branches that skip sanitization are exercised.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useAppUpdate } from '../src/composables/useAppUpdate.mjs';
import { RELEASES_PAGE_URL } from '../src/modules/update-checker.mjs';

// --- environment shims -------------------------------------------------------

const withFetch = (t, impl) => {
    const original = globalThis.fetch;
    globalThis.fetch = impl;
    t.after(() => { globalThis.fetch = original; });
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

const releasePayload = (tag = 'v9.9.9') => ({
    // The shape fetchLatestRelease returns: the apk url is hoisted to the
    // top level from the first *.apk asset.
    tag_name: tag,
    html_url: `https://example.invalid/releases/tag/${tag}`,
    body: '# release notes',
    browser_download_url: 'https://example.invalid/rphub-update.apk',
    assets: [{ name: 'rphub-update.apk', browser_download_url: 'https://example.invalid/rphub-update.apk' }]
});

// --- harness -----------------------------------------------------------------

const createHarness = (overrides = {}) => {
    const calls = {
        toasts: [],
        windowOpens: [],
        browserOpens: [],
        installs: [],
        downloadFiles: [],
        fileDeletes: [],
        stored: new Map(),
        fetches: 0,
        checkingDuringFetch: null
    };
    const uiState = {
        updateAvailable: ref(false),
        updateInfo: ref(null),
        checkingUpdate: ref(false),
        updateCheckError: ref(false),
        downloadingUpdate: ref(false),
        downloadProgress: ref(0),
        lastUpdateCheck: ref(0),
        latestVersionName: ref(''),
        updateNoticeDismissedToday: ref(false)
    };
    const deps = {
        uiState,
        appVersionName: ref(overrides.currentVersion ?? '3.5.0'),
        showToast: (message, type = 'info') => { calls.toasts.push({ message, type }); },
        getStoredValue: async (key) => (calls.stored.has(key) ? calls.stored.get(key) : ''),
        setStoredValue: async (key, value) => { calls.stored.set(key, value); }
    };
    const harness = { uiState, calls, deps, composable: useAppUpdate(deps) };
    // fetchRelease(t, tag): stub globalThis.fetch to serve a release payload.
    harness.fetchRelease = async (testCtx, tag) => {
        withFetch(testCtx, async () => {
            calls.fetches += 1;
            calls.checkingDuringFetch = uiState.checkingUpdate.value;
            return { ok: true, json: async () => releasePayload(tag) };
        });
    };
    return harness;
};

// --- checkForUpdates ---------------------------------------------------------

test('a check flags checkingUpdate while running and stamps lastUpdateCheck', async (t) => {
    const h = createHarness();
    await h.fetchRelease(t, 'v9.9.9');
    await h.composable.checkForUpdates(false);
    assert.equal(h.calls.fetches, 1);
    assert.equal(h.calls.checkingDuringFetch, true, 'the flag was set during the check');
    assert.equal(h.uiState.checkingUpdate.value, false, 'the flag resets afterwards');
    assert.ok(h.uiState.lastUpdateCheck.value > 0);
    assert.deepEqual(h.calls.toasts, [], 'a silent check never toasts');
});

test('a newer release fills updateAvailable, updateInfo and latestVersionName', async (t) => {
    const h = createHarness({ currentVersion: '3.5.0' });
    await h.fetchRelease(t, 'v9.9.9');
    await h.composable.checkForUpdates(false);
    assert.equal(h.uiState.updateAvailable.value, true);
    assert.equal(h.uiState.updateInfo.value.tag_name, 'v9.9.9');
    assert.equal(h.uiState.latestVersionName.value, '9.9.9');
    assert.equal(h.uiState.updateCheckError.value, false);
});

test('an equal or older release only toasts the up-to-date line when showResult is set', async (t) => {
    const h = createHarness({ currentVersion: '3.5.0' });
    await h.fetchRelease(t, 'v1.0.0');
    await h.composable.checkForUpdates(true);
    assert.equal(h.uiState.updateAvailable.value, false);
    assert.deepEqual(h.calls.toasts, [{ message: '当前已是最新版本', type: 'success' }]);
    const silent = createHarness({ currentVersion: '3.5.0' });
    await silent.fetchRelease(t, 'v1.0.0');
    await silent.composable.checkForUpdates(false);
    assert.deepEqual(silent.calls.toasts, [], 'no toast without showResult');
});

test('a failed fetch sets updateCheckError and never reads as already latest', async (t) => {
    const h = createHarness({ currentVersion: '3.5.0' });
    withFetch(t, async () => { throw new Error('offline'); });
    await h.composable.checkForUpdates(true);
    assert.equal(h.uiState.updateCheckError.value, true);
    assert.equal(h.uiState.updateAvailable.value, false);
    assert.deepEqual(h.calls.toasts, [], 'the error surfaces inline on the card, not as a toast');
});

test('a check while one is already running re-enters nothing', async (t) => {
    const h = createHarness();
    h.uiState.checkingUpdate.value = true;
    await h.composable.checkForUpdates(true);
    assert.equal(h.calls.fetches, 0);
    assert.deepEqual(h.calls.toasts, []);
});

test('checkForUpdates defaults to the silent mode when called without arguments', async (t) => {
    const h = createHarness({ currentVersion: '3.5.0' });
    await h.fetchRelease(t, 'v1.0.0');
    await h.composable.checkForUpdates();
    assert.deepEqual(h.calls.toasts, [], 'the default is showResult = false');
});

// --- dismiss marker ----------------------------------------------------------

test('dismissUpdateNoticeToday persists today\'s local date', async (t) => {
    const h = createHarness();
    h.composable.dismissUpdateNoticeToday();
    await new Promise((resolve) => setImmediate(resolve));
    const now = new Date();
    const expected = now.getFullYear() + '-'
        + String(now.getMonth() + 1).padStart(2, '0') + '-'
        + String(now.getDate()).padStart(2, '0');
    assert.equal(h.calls.stored.get('update_notice_dismiss_date'), expected);
    assert.equal(h.uiState.updateNoticeDismissedToday.value, true);
});

// --- startup self-check ------------------------------------------------------

test('runStartupUpdateCheck restores the dismiss marker and checks silently', async (t) => {
    const now = new Date();
    const today = now.getFullYear() + '-'
        + String(now.getMonth() + 1).padStart(2, '0') + '-'
        + String(now.getDate()).padStart(2, '0');
    const h = createHarness({ currentVersion: '3.5.0' });
    h.calls.stored.set('update_notice_dismiss_date', today);
    // An older release keeps the check result on the "no update" path, where
    // showResult=true (the non-silent mode) would toast — the empty-toasts
    // assertion below therefore pins the silent flag, not just luck.
    await h.fetchRelease(t, 'v1.0.0');
    await h.composable.runStartupUpdateCheck();
    // runStartupUpdateCheck does not await the check it kicks off; let the
    // fetch stub settle before asserting on toasts.
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.uiState.updateNoticeDismissedToday.value, true, 'today\'s marker restored');
    assert.equal(h.calls.fetches, 1, 'the silent check ran');
    assert.deepEqual(h.calls.toasts, []);
    const stale = createHarness({ currentVersion: '3.5.0' });
    stale.calls.stored.set('update_notice_dismiss_date', '2000-01-01');
    await stale.fetchRelease(t, 'v1.0.0');
    await stale.composable.runStartupUpdateCheck();
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(stale.uiState.updateNoticeDismissedToday.value, false, 'a stale marker does not suppress the card');
    assert.deepEqual(stale.calls.toasts, []);
});

// --- download / install chain ------------------------------------------------

const withFullBridge = (t, harness, { buildType = 'release', granted = true } = {}) => {
    withWindow(t, {
        Capacitor: {
            Plugins: {
                NativeStorage: {
                    canInstallPackages: async () => ({ granted }),
                    installApk: async (options) => { harness.calls.installs.push(options); }
                },
                Filesystem: {
                    downloadFile: async (options) => {
                        harness.calls.downloadFiles.push(options);
                        return { path: `/cache/${options.path}` };
                    },
                    deleteFile: async (options) => { harness.calls.fileDeletes.push(options); }
                },
                BuildInfo: { getBuildType: async () => ({ buildType }) }
            }
        },
        open: (url) => { harness.calls.windowOpens.push(url); }
    });
};

test('a successful download registers the apk for next-startup cleanup', async (t) => {
    const h = createHarness();
    h.uiState.updateInfo.value = releasePayload('v9.9.9');
    withFullBridge(t, h);
    await h.composable.downloadAndInstallUpdate();
    assert.equal(h.calls.downloadFiles.length, 1);
    assert.equal(h.calls.downloadFiles[0].path, 'rphub-update-9.9.9.apk');
    assert.equal(h.calls.installs.length, 1);
    assert.equal(h.calls.installs[0].filePath, '/cache/rphub-update-9.9.9.apk');
    assert.equal(h.calls.stored.get('update_apk_pending_cleanup'), 'rphub-update-9.9.9.apk');
    assert.deepEqual(h.calls.toasts, [{ message: '安装器已启动，安装包将在下次启动时清理', type: 'success' }]);
    assert.equal(h.uiState.downloadingUpdate.value, false, 'the flag resets');
    assert.equal(h.uiState.downloadProgress.value, 0);
});

test('a debug build surfaces the signature-mismatch reason as an error toast', async (t) => {
    const h = createHarness();
    h.uiState.updateInfo.value = releasePayload('v9.9.9');
    withFullBridge(t, h, { buildType: 'debug' });
    await h.composable.downloadAndInstallUpdate();
    assert.deepEqual(h.calls.toasts, [{ message: '应用内更新失败：调试包与正式签名不匹配，请前往发布页下载正式版', type: 'error' }]);
    assert.equal(h.calls.stored.get('update_apk_pending_cleanup'), undefined, 'nothing registered on failure');
});

test('a download in progress blocks a second concurrent download', async (t) => {
    const h = createHarness();
    h.uiState.updateInfo.value = releasePayload('v9.9.9');
    let releaseDownload;
    const gate = new Promise((resolve) => { releaseDownload = resolve; });
    withWindow(t, {
        Capacitor: {
            Plugins: {
                NativeStorage: { canInstallPackages: async () => ({ granted: true }), installApk: async () => { } },
                Filesystem: {
                    downloadFile: async (options) => {
                        h.calls.downloadFiles.push(options);
                        await gate;
                        return { path: `/cache/${options.path}` };
                    },
                    deleteFile: async () => { }
                },
                BuildInfo: { getBuildType: async () => ({ buildType: 'release' }) }
            }
        },
        open: () => { }
    });
    const first = h.composable.downloadAndInstallUpdate();
    const second = h.composable.downloadAndInstallUpdate();
    releaseDownload();
    await first;
    await second;
    assert.equal(h.calls.downloadFiles.length, 1, 'the second call returned while the first was running');
    assert.deepEqual(h.calls.toasts, [{ message: '安装器已启动，安装包将在下次启动时清理', type: 'success' }]);
});

test('without the Filesystem plugin the flow hands off to the release page', async (t) => {
    const h = createHarness();
    h.uiState.updateInfo.value = releasePayload('v9.9.9');
    withWindow(t, { open: (url) => { h.calls.windowOpens.push(url); } });
    await h.composable.downloadAndInstallUpdate();
    assert.deepEqual(h.calls.toasts, [{ message: '当前环境不支持应用内更新，已打开发布页', type: 'info' }]);
    assert.deepEqual(h.calls.windowOpens, [h.uiState.updateInfo.value.html_url]);
    assert.equal(h.calls.downloadFiles.length, 0);
});

test('cleanupPendingUpdateApk deletes the cached apk and clears the key', async (t) => {
    const h = createHarness();
    withFullBridge(t, h);
    h.calls.stored.set('update_apk_pending_cleanup', '/cache/rphub-update-9.9.9.apk');
    await h.composable.cleanupPendingUpdateApk();
    assert.deepEqual(h.calls.fileDeletes, [{ path: '/cache/rphub-update-9.9.9.apk', directory: 'CACHE' }]);
    assert.equal(h.calls.stored.get('update_apk_pending_cleanup'), '');
});

test('cleanupPendingUpdateApk is a no-op without a pending entry', async (t) => {
    const h = createHarness();
    withFullBridge(t, h);
    await h.composable.cleanupPendingUpdateApk();
    assert.deepEqual(h.calls.fileDeletes, []);
});

// --- release page ------------------------------------------------------------

test('openReleasePage prefers the Browser plugin and falls back to window.open', async (t) => {
    const h = createHarness();
    h.uiState.updateInfo.value = releasePayload('v9.9.9');
    withWindow(t, {
        Capacitor: { Plugins: { Browser: { open: async (options) => { h.calls.browserOpens.push(options.url); } } } },
        open: (url) => { h.calls.windowOpens.push(url); }
    });
    await h.composable.openReleasePage();
    assert.deepEqual(h.calls.browserOpens, [h.uiState.updateInfo.value.html_url]);
    assert.deepEqual(h.calls.windowOpens, []);

    const fallback = createHarness();
    fallback.uiState.updateInfo.value = releasePayload('v9.9.9');
    const windowOpens = [];
    withWindow(t, { open: (url, target, features) => { windowOpens.push({ url, target, features }); } });
    await fallback.composable.openReleasePage();
    assert.deepEqual(windowOpens, [{
        url: fallback.uiState.updateInfo.value.html_url,
        target: '_blank',
        features: 'noopener,noreferrer'
    }]);
    assert.deepEqual(fallback.calls.windowOpens, []);
});

test('openReleasePage without update info still lands on the releases page', async (t) => {
    const h = createHarness();
    withWindow(t, { open: (url) => { h.calls.windowOpens.push(url); } });
    await h.composable.openReleasePage();
    assert.deepEqual(h.calls.windowOpens, [RELEASES_PAGE_URL]);
});

// --- renderReleaseNotesHtml (non-sanitizing branches only) --------------------

test('renderReleaseNotesHtml shows the placeholder for an empty body', () => {
    const h = createHarness();
    assert.equal(h.composable.renderReleaseNotesHtml(''), '<p class="text-gray-400 italic">本次发行版未附带说明。</p>');
    assert.equal(h.composable.renderReleaseNotesHtml(null), '<p class="text-gray-400 italic">本次发行版未附带说明。</p>');
});

test('the sanitize call keeps its FORBID contract (static pin)', () => {
    // DOMPurify's real behaviour is not observable in plain Node; the exact
    // forbid lists are pinned against the imported function itself (so a
    // mutated worker copy is what gets inspected), and the rendered output is
    // byte-compared by documents/架构瘦身/lib-esm-smoke.mjs --compare.
    const source = useAppUpdate.toString();
    assert.match(source, /FORBID_TAGS: \['iframe', 'script', 'style', 'form', 'input', 'button'\]/);
    assert.match(source, /FORBID_ATTR: \['onload', 'onerror', 'onclick', 'onmouseover', 'srcdoc', 'style'\]/);
});
