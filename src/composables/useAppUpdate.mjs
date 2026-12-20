// useAppUpdate — glue between app.mjs and the update-checker module.
//
// Owns the release-notes renderer, the update check / download / install
// flows, the "今日不再提示" marker and the startup self-check. The update
// state itself lives in useUiState; this composable receives it as `uiState`
// and destructures the nine update refs locally, exactly like app.mjs does
// on its side. Arch slimming C1: the moved code is byte-identical to the
// app.mjs originals except for the deps destructuring at the top and the
// one-indent-level shift; runStartupUpdateCheck is newly split out of the
// app.mjs setTimeout shell (which keeps the RPHUpdateChecker guard).

import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { compareVersions, checkForUpdate, fetchLatestRelease, downloadApk, saveAndInstallApk, GITHUB_REPO, RELEASES_PAGE_URL } from '../modules/update-checker.mjs';

// Same composition as the app.mjs module-level object of the same name (the
// composable cannot import app.mjs). app.mjs keeps its own copy for the
// startup shell guard.
const RPHUpdateChecker = { compareVersions, checkForUpdate, fetchLatestRelease, downloadApk, saveAndInstallApk, GITHUB_REPO, RELEASES_PAGE_URL };

export function useAppUpdate({ uiState, appVersionName, showToast, getStoredValue, setStoredValue }) {
    const {
        updateAvailable,
        updateInfo,
        checkingUpdate,
        updateCheckError,
        downloadingUpdate,
        downloadProgress,
        lastUpdateCheck,
        latestVersionName,
        updateNoticeDismissedToday
    } = uiState;

    // Render the GitHub release body (markdown) into sanitized HTML for the
    // settings-footer update card. We sanitize centrally here so the card
    // can render the result via v-html.
    const renderReleaseNotesHtml = (rawBody) => {
        try {
            if (!rawBody) return '<p class="text-gray-400 italic">本次发行版未附带说明。</p>';
            return DOMPurify.sanitize(marked.parse(String(rawBody)), {
                FORBID_TAGS: ['iframe', 'script', 'style', 'form', 'input', 'button'],
                FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'srcdoc', 'style']
            });
        } catch (e) {
            return '<p class="text-gray-400 italic">' + String(rawBody || '') + '</p>';
        }
    };

    const checkForUpdates = async (showResult = false) => {
        if (checkingUpdate.value) return;
        checkingUpdate.value = true;
        try {
            const checker = RPHUpdateChecker;
            if (!checker) {
                if (showResult) showToast('\u66f4\u65b0\u68c0\u67e5\u6a21\u5757\u672a\u52a0\u8f7d', 'error');
                return;
            }
            const currentVer = appVersionName.value || '0.0';
            const result = await checker.checkForUpdate(currentVer);
            lastUpdateCheck.value = Date.now();
            if (result.release) {
                latestVersionName.value = result.release.tag_name.replace(/^v/i, '');
            }
            // Batch C2: a fetch failure comes back as
            // { hasUpdate: false, error } instead of a throw —
            // surface it instead of reading it as "already latest".
            updateCheckError.value = Boolean(result.error);
            if (result.hasUpdate && result.release) {
                updateAvailable.value = true;
                updateInfo.value = result.release;
            } else if (showResult && !result.error) {
                showToast('\u5f53\u524d\u5df2\u662f\u6700\u65b0\u7248\u672c', 'success');
            }
        } catch (error) {
            updateCheckError.value = true;
            if (showResult) showToast('\u68c0\u67e5\u66f4\u65b0\u5931\u8d25', 'error');
        } finally {
            checkingUpdate.value = false;
        }
    };

    // "今日不再提示": persist the current local date; the settings-footer
    // update card hides until the stored date differs from today.
    const dismissUpdateNoticeToday = () => {
        updateNoticeDismissedToday.value = true;
        const now = new Date();
        const dateKey = now.getFullYear() + '-' +
            String(now.getMonth() + 1).padStart(2, '0') + '-' +
            String(now.getDate()).padStart(2, '0');
        setStoredValue('update_notice_dismiss_date', dateKey)
            .catch(error => console.error('Update notice dismiss save failed:', error));
    };

    // Batch D (2026-12-05): native in-app update chain. The download
    // rides @capacitor/filesystem (native HTTP, no CORS), the returned
    // absolute path goes into NativeStorage.installApk, and the cache
    // APK is cleaned up on the next startup. Browser builds have no
    // native bridge and stay on the release-page handoff
    // (contract-locked behavior).
    const UPDATE_APK_CLEANUP_KEY = 'update_apk_pending_cleanup';
    const downloadAndInstallUpdate = async () => {
        if (downloadingUpdate.value) return;
        const Filesystem = window.Capacitor?.Plugins?.Filesystem;
        if (!Filesystem?.downloadFile) {
            showToast('当前环境不支持应用内更新，已打开发布页', 'info');
            openReleasePage();
            return;
        }
        if (!updateInfo.value) return;
        downloadingUpdate.value = true;
        downloadProgress.value = 0;
        try {
            const downloaded = await saveAndInstallApk(updateInfo.value, (percent) => {
                downloadProgress.value = percent;
            });
            // The installer reads the file asynchronously — deleting
            // the cache APK now races the install (2026-11-12 root
            // cause list). Register it for the next startup instead;
            // the cleanup tolerates a missing file (the system may
            // have reclaimed the cache directory in between).
            await setStoredValue(UPDATE_APK_CLEANUP_KEY, downloaded.fileName);
            showToast('安装器已启动，安装包将在下次启动时清理', 'success');
        } catch (error) {
            console.error('In-app update failed:', error);
            showToast('应用内更新失败：' + (error?.message || error), 'error');
        } finally {
            downloadingUpdate.value = false;
            downloadProgress.value = 0;
        }
    };
    const cleanupPendingUpdateApk = async () => {
        try {
            const pending = await getStoredValue(UPDATE_APK_CLEANUP_KEY);
            if (!pending) return;
            const Filesystem = window.Capacitor?.Plugins?.Filesystem;
            if (Filesystem?.deleteFile) {
                try {
                    await Filesystem.deleteFile({ path: pending, directory: 'CACHE' });
                } catch (_) { /* cache may have been reclaimed by the system */ }
            }
            await setStoredValue(UPDATE_APK_CLEANUP_KEY, '');
        } catch (_) { /* best-effort */ }
    };
    const openReleasePage = async () => {
        const url = (updateInfo.value && updateInfo.value.html_url) || RELEASES_PAGE_URL;
        try {
            const browser = window.Capacitor?.Plugins?.Browser;
            if (browser) {
                await browser.open({ url: url });
                return;
            }
        } catch (error) {
            console.error('Release page open failed:', error);
        }
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    // Startup self-check body (split from the app.mjs setTimeout shell in C1):
    // restore the "今日不再提示" marker, then check silently so the
    // settings-footer update card is ready without interrupting the user.
    const runStartupUpdateCheck = async () => {
        try {
            const savedDate = await getStoredValue('update_notice_dismiss_date');
            const now = new Date();
            const dateKey = now.getFullYear() + '-' +
                String(now.getMonth() + 1).padStart(2, '0') + '-' +
                String(now.getDate()).padStart(2, '0');
            updateNoticeDismissedToday.value = savedDate === dateKey;
        } catch (e) { /* marker restore is best-effort */ }
        checkForUpdates(false);
    };

    return {
        renderReleaseNotesHtml,
        checkForUpdates,
        dismissUpdateNoticeToday,
        downloadAndInstallUpdate,
        cleanupPendingUpdateApk,
        openReleasePage,
        runStartupUpdateCheck
    };
}
