import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { compareVersions } from "../src/modules/update-checker.mjs";

const [html, aboutPanelHtml, app, checker, java, uiState, appUpdate] = await Promise.all([
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    // The settings-footer UpdateChecker card retired (2026-12-02): the
    // inline announcement now lives on the About page.
    readFile(new URL("../src/components/views/AboutPanel.vue", import.meta.url), "utf8"),
    readFile(new URL("../src/modules/app.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/modules/update-checker.mjs", import.meta.url), "utf8"),
    readFile(new URL("../android/app/src/main/java/com/roleplayhub/app/NativeStoragePlugin.java", import.meta.url), "utf8"),
    readFile(new URL("../src/composables/useUiState.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/composables/useAppUpdate.mjs", import.meta.url), "utf8")
]);

const [buildInfoJava, mainActivityJava] = await Promise.all([
    readFile(new URL("../android/app/src/main/java/com/roleplayhub/app/BuildInfoPlugin.java", import.meta.url), "utf8"),
    readFile(new URL("../android/app/src/main/java/com/roleplayhub/app/MainActivity.java", import.meta.url), "utf8"),
]);

// RoleplayDatabase.java holds the SQLite upgrade handler used to verify that an
// in-app APK upgrade never wipes persisted user data.
const databaseJava = await readFile(
    new URL("../android/app/src/main/java/com/roleplayhub/app/RoleplayDatabase.java", import.meta.url),
    "utf8"
);

// Batch D (2026-12-05): the manifest must carry the install permission and
// the package-archive <queries> entry for the system installer.
const manifestXml = await readFile(
    new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
    "utf8"
);

test("index.html uses Vite module entry point", () => {
    assert.ok(html.includes('<script type="module" src="/src/main.js">'), "Vite module entry should be present");
});

test("update-checker fetches release body for display", () => {
    assert.match(checker, /export { compareVersions, checkForUpdate, fetchLatestRelease, fetchReleases, downloadApk, saveAndInstallApk, GITHUB_REPO, RELEASES_PAGE_URL }/);
    assert.match(checker, /checkForUpdate/);
    assert.match(checker, /Litishs\/Roleplay-Hub/);
    // Latest release body (GitHub release notes) must be surfaced for display
    assert.match(checker, /body:\s*data\.body\s*\|\|\s*""/);
});

test("fetchReleases feeds the About page's in-app changelog", () => {
    assert.match(checker, /async function fetchReleases\(/, 'list fetch lives beside the latest-release fetch');
    assert.match(checker, /per_page=/, 'the list request caps how many releases come back');
    // Same failure shape as fetchLatestRelease: null, so the caller can show
    // a retry instead of throwing during render.
    assert.match(checker, /catch \(e\) \{\s*return null;\s*\}/);
});

test("the in-app APK download chain is native (batch D, 2026-12-05)", () => {
    // Flipped from doesNotMatch (batch D): the 2026-11-12 WebView-fetch
    // flow is replaced by @capacitor/filesystem's downloadFile into
    // Directory.Cache — no CORS (native HTTP), no base64 peak, and the
    // returned absolute path goes straight into NativeStorage.installApk.
    assert.match(checker, /downloadApk/);
    assert.match(checker, /saveAndInstallApk/);
    assert.match(app, /downloadAndInstallUpdate/);
    assert.match(app, /saveAndInstallApk/);
    // The native plugin chain, not the retired WebView fetch:
    assert.match(checker, /downloadFile\(/, 'download rides the Filesystem plugin');
    assert.match(checker, /"CACHE"/, 'the APK lands in Directory.Cache (FileProvider only declares cache-path)');
    assert.match(checker, /progress: typeof onProgress === "function"/, 'progress flag drives the listener');
    assert.doesNotMatch(checker, /readAsDataURL/, 'no base64 accumulation on the download path');
    // The debug gate sits at the LAST step only (item 5): download,
    // progress and permission guidance stay testable on debug builds.
    assert.match(checker, /buildType === "debug"/);
    // Browser builds never enter the download chain — release page instead.
    // (arch slimming C1: the chain lives in useAppUpdate)
    assert.match(appUpdate, /!Filesystem\?\.downloadFile/);
    // The install intent must not race the installer with an instant
    // cache deletion (2026-11-12 root cause list): register + next-startup
    // cleanup instead.
    assert.match(appUpdate, /update_apk_pending_cleanup/);
    assert.match(app, /cleanupPendingUpdateApk/);
});

test("the update badge only advertises an upgrade when one exists", () => {
    // Regression: the retired footer arrow rendered whenever the release list
    // had a name, so an up-to-date install read "v2.70 -> v2.70" as an
    // update. The About-page badge (its successor, 2026-12-02) must gate the
    // same way on the shared update state, checking state included.
    assert.match(aboutPanelHtml, /readCtx\(ctx\?\.updateAvailable\) && readCtx\(ctx\?\.latestVersionName\)/);
    assert.match(aboutPanelHtml, /if \(readCtx\(ctx\?\.checkingUpdate\)\)/);
});

test("the author notice reappears once per installed version", () => {
    // 2026-12-03: installs and updates re-show the authorship declaration
    // (original author STA1N, secondary development Litishs) once per new
    // version; the stored marker is the version string, not a boolean.
    assert.match(app, /setStoredValue\('author_notice_seen', seenVersion\)/, 'closing marks the current version');
    assert.match(app, /authorNoticeSeenVersion !== authorNoticeCurrentVersion/, 'a new version re-triggers the notice');
    assert.match(app, /'web-once'/, 'web builds keep the once-ever behavior');
});

test("compareVersions orders SemVer three-segment releases", () => {
    // 2026-11-10: releases switched to three-segment tags (vX.Y.Z).  The app
    // compares its installed version against the latest release, so a patch
    // bump must register as an update and two-segment vs three-segment forms
    // of the same release must compare equal.
    assert.equal(compareVersions("2.70.1", "2.70"), 1, "patch bump over two-segment current version");
    assert.equal(compareVersions("2.70", "2.70.0"), 0, "two-segment equals its .0 three-segment form");
    assert.equal(compareVersions("2.70", "2.71"), -1);
    assert.equal(compareVersions("2.71.1", "2.71.0"), 1);
    assert.equal(compareVersions("3.0.0", "2.99.99"), 1);
});

test("app.js renders release notes inline for the settings-footer card", () => {
    // (arch slimming C1: the check/install glue lives in useAppUpdate)
    assert.match(appUpdate, /const checkForUpdates = async/);
    assert.match(app, /RPHUpdateChecker/);
    // The update action opens the browser release page instead of downloading
    // the APK inside the WebView (see the removed-download regression test).
    assert.match(appUpdate, /const openReleasePage = async/);
    assert.match(appUpdate, /updateInfo\.value\.html_url\) \|\| RELEASES_PAGE_URL/);
    assert.match(appUpdate, /browser\.open\(\{ url: url \}\)/);
    assert.match(appUpdate, /window\.open\(url, '_blank', 'noopener,noreferrer'\)/);
    // Release body is converted to sanitized HTML for the inline update card
    assert.match(appUpdate, /const renderReleaseNotesHtml/);
    assert.match(appUpdate, /DOMPurify\.sanitize/);
    assert.match(appUpdate, /updateInfo\.value = result\.release/);
    // The modal no longer exists: release notes render inline, not via a modal
    assert.ok(!/showReleaseNotesModal/.test(app), "release-notes modal helper removed");
    assert.ok(!/releaseNotesModal/.test(app), "release-notes modal state removed");
    // Update display state lives in useUiState (Phase 2); app.mjs keeps the logic
    assert.match(uiState, /const latestVersionName = ref/);
    // Flipped from doesNotMatch (batch D): the native chain restored both
    // states, now next to the check state they serve.
    assert.match(uiState, /const downloadingUpdate = ref/);
    assert.match(uiState, /const downloadProgress = ref/);
    assert.match(app, /const uiState = useUiState\(\);/);
    assert.match(app, /checkForUpdates, checkingUpdate, updateCheckError, updateAvailable, updateInfo, latestVersionName, openReleasePage,/);
    assert.match(app, /updateNoticeDismissedToday, dismissUpdateNoticeToday, renderReleaseNotesHtml,/);
});

test("app.js startup auto-check is silent (no modal) and restores today's dismiss flag", () => {
    // (arch slimming C1: the shell keeps the guard, the body moved to
    // useAppUpdate.runStartupUpdateCheck)
    assert.match(app, /setTimeout\(\(\) => \{ if \(RPHUpdateChecker\) runStartupUpdateCheck\(\); \}, 5000\)/);
    assert.match(appUpdate, /runStartupUpdateCheck = async/);
    assert.match(appUpdate, /checkForUpdates\(false\)/);
    assert.match(appUpdate, /update_notice_dismiss_date/);
    assert.match(app, /5000\)/);
});

test("app.js offers a per-day dismiss that persists the date", () => {
    assert.match(appUpdate, /const dismissUpdateNoticeToday =/);
    assert.match(appUpdate, /setStoredValue\('update_notice_dismiss_date'/);
    assert.match(uiState, /const updateNoticeDismissedToday = ref/);
});

test("build type (release/debug) is bridged from native to the version footer", () => {
    // Native side exposes the build type
    assert.match(buildInfoJava, /@CapacitorPlugin\(name = "BuildInfo"\)/);
    assert.match(buildInfoJava, /public void getBuildType\(PluginCall call\)/);
    assert.match(buildInfoJava, /ApplicationInfo\.FLAG_DEBUGGABLE/);
    // Plugin is registered in MainActivity
    assert.match(mainActivityJava, /registerPlugin\(BuildInfoPlugin\.class\)/);
    // JS reads it into useUiState and exposes it to the template
    assert.match(uiState, /const appBuildType = ref/);
    assert.match(app, /appBuildType\.value = String\(typeResult\?\.buildType/);
    assert.match(app, /appVersionName, appVersionCode, appBuildType, checkForUpdates/);
});

test("AboutPanel folds the update announcement into the 检查更新 section", () => {
    // The standalone card folded into the row (2026-12-02): the expansion
    // shows the sanitized notes and the browser handoff, auto-expands when
    // the shared startup check finds an update, and dismissal collapses it
    // for the day.
    assert.match(aboutPanelHtml, /v-html="renderReleaseNotesHtml\(updateInfo\.body\)"/);
    assert.match(aboutPanelHtml, /@click="downloadAndInstallUpdate\(\)"/, 'primary button drives the native chain');
    assert.match(aboutPanelHtml, /下载并安装/, 'primary label');
    assert.match(aboutPanelHtml, /downloadProgress/, 'progress-driven bar in the card');
    assert.match(aboutPanelHtml, /@click="openReleasePage\(\)"/);
    assert.match(aboutPanelHtml, /前往发布页更新/, 'browser handoff stays as the secondary exit');
    // Auto-expand rides the shared state; dismissal collapses for today and
    // resolves the shared helper off the injected context (bare identifiers
    // are not in the setup closure — found by the 2026-12-02 device check).
    assert.match(aboutPanelHtml, /watch\(\(\) => readCtx\(ctx\?\.updateAvailable\)/);
    assert.match(aboutPanelHtml, /const dismiss = readCtx\(ctx\?\.dismissUpdateNoticeToday\);/);
    assert.match(aboutPanelHtml, /updateExpanded\.value = false;/);
    // The old component is gone for good: no import, no footer usage.
    assert.doesNotMatch(app, /UpdateChecker\.vue/);
});

test("release notes modal component is fully removed from the app", () => {
    assert.ok(!/ReleaseNotesModal/.test(app), "no ReleaseNotesModal import in app.mjs");
    assert.ok(!/release-notes-modal/.test(app), "no release-notes-modal registration in app.mjs");
    assert.ok(!html.includes('<release-notes-modal>'), "index.html no longer mounts release-notes-modal");
});

test("installApk is the live install handoff with a permission gate", () => {
    // Batch D (2026-12-05): the native update path is rebuilt. installApk
    // launches the system package installer via ACTION_VIEW over a
    // FileProvider content:// URI — it never touches app storage, so a
    // same-package APK upgrade preserves user data. The JS side runs the
    // canInstallPackages gate first and, when the permission is missing,
    // guides the user to ACTION_MANAGE_UNKNOWN_APP_SOURCES.
    assert.match(java, /canRequestPackageInstalls\(\)/, 'permission check method exists');
    assert.match(java, /ACTION_MANAGE_UNKNOWN_APP_SOURCES/, 'settings-page guidance method exists');
    assert.match(java, /public void canInstallPackages/);
    assert.match(java, /public void openInstallPermissionSettings/);
    assert.match(java, /public void installApk/);
    assert.match(java, /FileProvider\.getUriForFile/);
    assert.match(java, /Intent\.ACTION_VIEW/);
    assert.match(java, /application\/vnd\.android\.package-archive/);
    // The SQLite upgrade handler never touches user data. Since data-safety
    // P2-C it may drop exactly one table — the retired memory_fragments
    // fragments channel (zero readers, maintainer-approved retirement with
    // the whole-db backup as the safety net) — and nothing else: no
    // kv_store/chat_messages/media/app_meta drops, no DELETE FROM.
    assert.match(databaseJava, /void onUpgrade\(SQLiteDatabase/);
    const drops = databaseJava.match(/DROP TABLE IF EXISTS \w+/g) || [];
    assert.deepEqual(drops, ['DROP TABLE IF EXISTS memory_fragments'],
        'onUpgrade may only drop the retired fragments table');
    assert.ok(!/DROP TABLE (?!IF EXISTS)/.test(databaseJava), 'every drop is guarded by IF EXISTS');
    assert.ok(!/DELETE FROM/.test(databaseJava), 'database must not delete rows on upgrade');
});


test("the manifest declares the install permission and package-archive queries", () => {
    // Batch D (2026-12-05), root cause 3 of the 2026-11-12 list: without
    // REQUEST_INSTALL_PACKAGES the system ignores the install intent, and
    // without a <queries> entry Android 11+ package visibility filters the
    // installer out so startActivity cannot resolve it.
    assert.match(manifestXml, /android\.permission\.REQUEST_INSTALL_PACKAGES/);
    assert.match(manifestXml, /<queries>/);
    assert.match(manifestXml, /android\.intent\.action\.VIEW/);
    assert.match(manifestXml, /application\/vnd\.android\.package-archive/);
});
