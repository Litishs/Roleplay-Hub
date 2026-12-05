
    "use strict";

    var GITHUB_REPO = "Litishs/Roleplay-Hub";
    var API_URL = "https://api.github.com/repos/" + GITHUB_REPO + "/releases/latest";
    var RELEASES_API_URL = "https://api.github.com/repos/" + GITHUB_REPO + "/releases";
    var RELEASES_PAGE_URL = "https://github.com/" + GITHUB_REPO + "/releases/latest";

    // The in-app APK download/install path was retired on 2026-11-12 (WebView
    // fetch blocked by CORS, file:// URI the installer cannot open, missing
    // install permission). Batch D (2026-12-05) rebuilds it natively: the
    // download rides the @capacitor/filesystem plugin (native HTTP, no CORS,
    // no base64 peak), the returned absolute path goes straight into
    // NativeStorage.installApk, the manifest declares the install permission,
    // and the cache APK is cleaned up on the next startup. The release-page
    // handoff remains the browser fallback.

    // Activity Journal integration: wrap check in lightweight records.
    // Imported lazily with a safety fallback so the module still loads when
    // request-diagnostics isn't available (e.g. character/index.html UMD scope).
    function activityBegin(category, action) {
        try {
            var D = (typeof globalThis !== "undefined" && globalThis.RPHRequestDiagnostics)
                || (typeof window !== "undefined" && window.RPHRequestDiagnostics);
            if (D && typeof D.begin === "function") {
                return D.begin({ category: category, action: action });
            }
        } catch (_) { /* no-op */ }
        return {
            input: function () { }, behavior: function () { }, output: function () { },
            stage: function () { }, complete: function () { }, fail: function () { }
        };
    }
    function behaviorChars(text) { return String(text || "").length; }

    function compareVersions(a, b) {
        var partsA = String(a).split(".").map(Number);
        var partsB = String(b).split(".").map(Number);
        var len = Math.max(partsA.length, partsB.length);
        for (var i = 0; i < len; i++) {
            var numA = partsA[i] || 0;
            var numB = partsB[i] || 0;
            if (numA > numB) return 1;
            if (numA < numB) return -1;
        }
        return 0;
    }

    async function fetchLatestRelease() {
        try {
            var response = await fetch(API_URL, {
                headers: { "Accept": "application/vnd.github.v3+json" },
                signal: AbortSignal.timeout(8000)
            });
            if (!response.ok) return null;
            var data = await response.json();
            var assets = Array.isArray(data.assets) ? data.assets : [];
            var apkAsset = null;
            for (var i = 0; i < assets.length; i++) {
                if (/\.apk$/i.test(String(assets[i].name || ""))) { apkAsset = assets[i]; break; }
            }
            return {
                tag_name: data.tag_name || "",
                html_url: data.html_url || RELEASES_PAGE_URL,
                body: data.body || "",
                browser_download_url: (apkAsset && apkAsset.browser_download_url) || ""
            };
        } catch (e) {
            return null;
        }
    }

    // Full releases list for the About page's in-app changelog (2026-12-02).
    // Same unauthenticated API as fetchLatestRelease; null on any failure so
    // the caller can show a retry instead of throwing during render.
    async function fetchReleases(limit) {
        try {
            var response = await fetch(RELEASES_API_URL + "?per_page=" + String(limit || 5), {
                headers: { "Accept": "application/vnd.github.v3+json" },
                signal: AbortSignal.timeout(8000)
            });
            if (!response.ok) return null;
            var data = await response.json();
            return (Array.isArray(data) ? data : []).map(function (item) {
                return {
                    tag_name: item.tag_name || "",
                    name: item.name || "",
                    published_at: item.published_at || "",
                    html_url: item.html_url || RELEASES_PAGE_URL,
                    body: item.body || ""
                };
            });
        } catch (e) {
            return null;
        }
    }

    async function checkForUpdate(currentVersion) {
        var journal = activityBegin("update", "check");
        journal.input({
            kind: "current_version",
            chars: String(currentVersion || "").length,
            summary: "current v" + String(currentVersion || "")
        });
        try {
            var release = await fetchLatestRelease();
            if (!release || !release.tag_name) {
                journal.behavior({
                    name: "fetch_latest_release",
                    result: "failed",
                    summary: "Unable to fetch release info"
                });
                var errRes = { hasUpdate: false, release: null, error: "Unable to fetch release info" };
                journal.fail(new Error(errRes.error));
                return errRes;
            }
            var latestVersion = release.tag_name.replace(/^v/i, "");
            var hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
            journal.behavior({
                name: "compare_versions",
                result: hasUpdate ? "ok" : "skipped",
                meta: {
                    currentVersion: String(currentVersion || ""),
                    latestVersion: latestVersion,
                    hasUpdate: hasUpdate
                }
            });
            journal.output({ contentChars: behaviorChars(release.body) });
            journal.complete();
            return { hasUpdate: hasUpdate, release: release, error: null };
        } catch (err) {
            journal.fail(err);
            throw err;
        }
    }

    // ---- Batch D (2026-12-05): native in-app download + install chain ----

    // Directory.Cache, pinned as the raw string the Capacitor JS bridge
    // expects. The FileProvider (res/xml/file_paths.xml) only declares
    // external-path and cache-path, so a Data-directory APK would make
    // getUriForFile throw — Cache is the only safe home.
    var UPDATE_APK_DIRECTORY = "CACHE";

    function capacitorPlugin(name) {
        return (typeof window !== "undefined" && window.Capacitor
            && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
    }

    async function downloadApk(release, onProgress) {
        var Filesystem = capacitorPlugin("Filesystem");
        if (!Filesystem || typeof Filesystem.downloadFile !== "function") {
            throw new Error("当前环境不支持应用内下载");
        }
        var url = release && release.browser_download_url;
        if (!url) throw new Error("发布信息缺少安装包地址");
        var version = String((release && release.tag_name) || "update").replace(/^v/i, "");
        var fileName = "rphub-update-" + version + ".apk";
        var listenerHandle = null;
        var lastEmit = 0;
        // Progress is a flag + a plugin-level listener (not a callback
        // parameter). Throttled to 100ms — the WebView only needs it for a
        // percentage bar.
        if (typeof onProgress === "function" && typeof Filesystem.addListener === "function") {
            try {
                listenerHandle = await Filesystem.addListener("progress", function (event) {
                    var now = Date.now();
                    if (now - lastEmit < 100) return;
                    lastEmit = now;
                    var total = Number(event && event.contentLength) || 0;
                    var bytes = Number(event && event.bytes) || 0;
                    onProgress(total > 0 ? Math.min(100, Math.round((bytes / total) * 100)) : 0);
                });
            } catch (_) { /* progress is optional */ }
        }
        try {
            // NOTE: downloadFile is deprecated upstream since
            // @capacitor/filesystem 7.1.0 (suggested migration:
            // @capacitor/file-transfer). Accepted here on purpose — single
            // call site, dependency version pinned; revisit only if the
            // plugin is ever upgraded.
            var result = await Filesystem.downloadFile({
                url: url,
                path: fileName,
                directory: UPDATE_APK_DIRECTORY,
                progress: typeof onProgress === "function"
            });
            if (!result || !result.path) throw new Error("下载完成但未返回文件路径");
            // On Android the returned path is the absolute file path
            // (LegacyFilesystemImplementation returns file.absolutePath) —
            // exactly what NativeStorage.installApk expects.
            return { filePath: result.path, fileName: fileName };
        } finally {
            if (listenerHandle && typeof listenerHandle.remove === "function") {
                try { listenerHandle.remove(); } catch (_) { /* no-op */ }
            }
        }
    }

    async function readBuildType() {
        try {
            var buildInfo = capacitorPlugin("BuildInfo");
            if (!buildInfo || typeof buildInfo.getBuildType !== "function") return "";
            var result = await buildInfo.getBuildType();
            return String((result && result.buildType) || "");
        } catch (_) {
            return "";
        }
    }

    async function canInstallPackages() {
        var nativeStorage = capacitorPlugin("NativeStorage");
        if (!nativeStorage || typeof nativeStorage.canInstallPackages !== "function") return true;
        try {
            var result = await nativeStorage.canInstallPackages();
            return Boolean(result && result.granted);
        } catch (_) {
            return true;
        }
    }

    async function openInstallPermissionSettings() {
        var nativeStorage = capacitorPlugin("NativeStorage");
        if (!nativeStorage || typeof nativeStorage.openInstallPermissionSettings !== "function") {
            throw new Error("无法打开安装权限设置页");
        }
        await nativeStorage.openInstallPermissionSettings();
    }

    // Orchestrates permission gate -> native download -> debug gate ->
    // install handoff. The debug gate deliberately sits at the LAST step
    // (batch D item 5): download, progress and the permission guidance stay
    // fully testable on debug builds; only the install is blocked because a
    // debug APK can never update a release-signed installation.
    async function saveAndInstallApk(release, onProgress) {
        if (!(await canInstallPackages())) {
            // Guides the user to the system page for "install unknown apps";
            // they come back and tap the button again.
            await openInstallPermissionSettings();
            throw new Error("需要「安装未知应用」权限，请在设置中允许本应用后重试");
        }
        var downloaded = await downloadApk(release, onProgress);
        var buildType = await readBuildType();
        if (buildType === "debug") {
            throw new Error("调试包与正式签名不匹配，请前往发布页下载正式版");
        }
        var nativeStorage = capacitorPlugin("NativeStorage");
        if (!nativeStorage || typeof nativeStorage.installApk !== "function") {
            throw new Error("当前环境不支持应用内安装");
        }
        await nativeStorage.installApk({ filePath: downloaded.filePath });
        return downloaded; // the caller registers the next-startup cache cleanup
    }

export { compareVersions, checkForUpdate, fetchLatestRelease, fetchReleases, downloadApk, saveAndInstallApk, GITHUB_REPO, RELEASES_PAGE_URL };

