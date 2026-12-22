// useDiagnosticsExport — diagnostics journal bridging and export orchestration.
//
// Owns the Vue bridge over the plain-array diagnostics journal (a revision
// ref bumped by the journal's onChange), the two counters, the settings-page
// failure list, and the export / copy / clear flows. Arch slimming C1: the
// moved code is byte-identical to the app.mjs originals except for the deps
// destructuring at the top and the one-indent-level shift.

import { ref, computed, watch } from 'vue';
import { RPHRequestDiagnostics } from '../modules/request-diagnostics.mjs';
import { buildChatIntegrityReport } from '../modules/chat-integrity.mjs';
import { DIAGNOSTICS_SEVERITY_RANK } from '../modules/diagnostics-format.mjs';

export function useDiagnosticsExport({ currentView, settings, appVersionName, appVersionCode, appBuildType, characters, readStoryBranchesForCharacter, showToast, confirmAction, cardUtils }) {
    // --- Request diagnostics export (P3-11, upgraded to Activity Journal v1) ---
    // Plan B: expose two counters side by side so users can see "pure chat
    // requests" (original semantics from the chat-only era) alongside the
    // new "all activities" tally.  This eliminates any ambiguity about
    // what the number on the usage panel means.
    // The module's backing array is plain (non-reactive), so we bridge it
    // into Vue with a revision ref bumped on every persisted write.
    // Reading .value here makes the computed depend on it; otherwise a
    // clear() (or any record write) would never recompute the counters.
    const journalRevision = ref(RPHRequestDiagnostics?.getRevision?.() ?? 0);
    if (RPHRequestDiagnostics && typeof RPHRequestDiagnostics.onChange === 'function') {
        RPHRequestDiagnostics.onChange(() => { journalRevision.value += 1; });
    }
    const requestDiagnosticsAllRecords = computed(() => {
        journalRevision.value; // establish reactivity dependency
        const diagnostics = RPHRequestDiagnostics;
        return diagnostics ? diagnostics.getAll() : [];
    });
    // Total journal entries = chat generations + tool batches + update
    // checks/downloads + runtime errors (global error handler).  TTS and
    // image-gen writers are not wired yet (planned journal extension).
    const requestDiagnosticsCount = computed(() => requestDiagnosticsAllRecords.value.length);
    // Chat-only counter matches the pre-v1 semantics: one entry per LLM
    // HTTP generation flow (either `category === 'chat'` on the new API,
    // or a legacy `start()`-style record whose compat section indicates a
    // chat requestType).  Filter defensively because `getAll()` is
    // projected (records are plain objects, not ReactiveProxy).
    const chatDiagnosticsCount = computed(() => requestDiagnosticsAllRecords.value
        .filter(r => r && (
            r.category === 'chat'
            || (r.requestType && typeof r.requestType === 'string' && r.requestType.startsWith('chat'))
        )).length);
    // Journal breadcrumbs (schema v2): a tiny "what was the user doing"
    // trail that runtime error records attach automatically.  Meta values
    // are sanitized to identifier-safe strings inside the journal module.
    watch(() => currentView.value, (view) => {
        RPHRequestDiagnostics?.breadcrumb?.('view_change', { to: String(view || '') });
    });
    watch(() => settings.chatProviderId, (providerId) => {
        if (!providerId) return;
        RPHRequestDiagnostics?.breadcrumb?.('provider_switch', { providerId: String(providerId) });
    });
    // Settings-page failure list (4-layer plan L3-1): non-ok records only,
    // worst severity first.  Pure display — details live in the export.
    const diagnosticsFailureRecords = computed(() => requestDiagnosticsAllRecords.value
        .filter(r => r && r.result !== 'ok' && r.result !== 'pending')
        .sort((a, b) => (DIAGNOSTICS_SEVERITY_RANK[a.severity] ?? 9) - (DIAGNOSTICS_SEVERITY_RANK[b.severity] ?? 9)));
    const writeClipboardText = async (text) => {
        const native = window.Capacitor?.Plugins?.NativeStorage;
        if (native && typeof native.clipboardWrite === 'function') {
            await native.clipboardWrite({ text: String(text || '') });
            return true;
        }
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(String(text || ''));
            return true;
        }
        return false;
    };
    const buildDiagnosticsExportEnvelope = () => {
        const diagnostics = RPHRequestDiagnostics;
        const appVersion = (appVersionName.value ? String(appVersionName.value) : '')
            + (appVersionCode.value ? ` (${appVersionCode.value})` : '');
        const buildType = appBuildType.value
            ? String(appBuildType.value)
            : (window.Capacitor ? 'capacitor' : 'web');
        return diagnostics?.buildExportPayload
            ? diagnostics.buildExportPayload({ appVersion, buildType })
            : {
                schemaVersion: 1,
                exportedAt: new Date().toISOString(),
                appVersion,
                buildType,
                recordCount: (diagnostics?.getAll?.() || []).length,
                records: diagnostics?.getAll?.() || []
            };
    };
    // Data-safety P1 (plan §5.4): storage-integrity audit for the export.
    // Native-only — the aggregate SQL runs in SQLite. Strictly read-only:
    // collapsed/orphan scopes are surfaced for the maintainer (D2 ruled
    // report-first; there is no auto-repair). Desktop/web has no bridge
    // and exports null instead of a fake report.
    const buildChatIntegritySection = async () => {
        const nativeStorage = window.Capacitor?.Plugins?.NativeStorage;
        if (!nativeStorage?.chatAudit) return null;
        try {
            const result = await nativeStorage.chatAudit();
            const rows = JSON.parse(result?.json || '[]');
            const branchesByCharacterId = {};
            for (const character of characters.value) {
                if (!character?.uuid) continue;
                try {
                    branchesByCharacterId[character.uuid] = (await readStoryBranchesForCharacter(character)).branches || [];
                } catch (_) {
                    branchesByCharacterId[character.uuid] = [];
                }
            }
            return buildChatIntegrityReport(rows, characters.value, branchesByCharacterId);
        } catch (error) {
            console.warn('[Diagnostics] chatAudit failed:', error);
            return { error: String(error?.message || error?.name || 'chat audit failed').slice(0, 80) };
        }
    };
    // The native create-document channel streams files without a size cap;
    // the mobile clipboard does not survive paste targets with large JSON
    // (the v3.5.0 crash-report export was truncated). When the chunked
    // export bridge exists, "copy" affordances save a file instead.
    const hasNativeFileExport = () => {
        const native = window.Capacitor?.Plugins?.NativeStorage;
        return !!(native?.exportFileStart && native?.exportFileEnd);
    };
    const exportRequestDiagnostics = async (mode = 'copy') => {
        if (mode === 'copy' && hasNativeFileExport()) mode = 'file';
        const diagnostics = RPHRequestDiagnostics;
        if (!diagnostics) { showToast('请求诊断不可用', 'error'); return { ok: false }; }
        const envelope = buildDiagnosticsExportEnvelope();
        envelope.chatIntegrity = await buildChatIntegritySection();
        if (!envelope.records.length) {
            showToast('暂无诊断记录', 'info');
            return { ok: false, empty: true };
        }
        const json = JSON.stringify(envelope, null, 2);
        // UTF-8 BOM so Windows Notepad etc. open Chinese app/build metadata
        // without mojibake.  Safe to apply even to pure ASCII JSON.
        const jsonWithBom = '\ufeff' + json;
        try {
            if (mode === 'copy') {
                const written = await writeClipboardText(jsonWithBom);
                showToast(
                    written ? '诊断日志已复制到剪贴板' : '复制失败，请稍后重试',
                    written ? 'success' : 'error'
                );
                return { ok: written, mode: 'copy' };
            }
            // File export (prefer native document picker; browser fallback
            // keeps the settings-page button functional on desktop).
            const ts = new Date();
            const stamp = ts.getFullYear()
                + String(ts.getMonth() + 1).padStart(2, '0')
                + String(ts.getDate()).padStart(2, '0') + '-'
                + String(ts.getHours()).padStart(2, '0')
                + String(ts.getMinutes()).padStart(2, '0')
                + String(ts.getSeconds()).padStart(2, '0');
            const fileName = `rph-diagnostics-${stamp}.json`;
            const blob = new Blob([jsonWithBom], { type: 'application/json;charset=utf-8' });
            let saved = false;
            let target = 'unknown';
            if (cardUtils && typeof cardUtils.downloadBlob === 'function') {
                try {
                    const result = await cardUtils.downloadBlob(blob, fileName, { quiet: true });
                    // The user dismissed the system save picker — not a
                    // failure, and certainly not a success.
                    if (result?.cancelled) {
                        showToast('已取消导出', 'info');
                        return { ok: false, mode: 'file', cancelled: true };
                    }
                    saved = !!(result && (result.saved || result.target));
                    target = result?.target || target;
                } catch (downloadErr) {
                    console.warn('[Diagnostics] cardUtils downloadBlob failed:', downloadErr);
                    saved = false;
                }
            }
            // Non-Capacitor / legacy fallback: Blob + <a download> directly.
            if (!saved && typeof document !== 'undefined' && typeof URL !== 'undefined') {
                try {
                    const fallbackUrl = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = fallbackUrl;
                    a.download = fileName;
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => {
                        try { a.remove(); } catch (_) { /* no-op */ }
                        try { URL.revokeObjectURL(fallbackUrl); } catch (_) { /* no-op */ }
                    }, 0);
                    saved = true;
                    target = target || 'browser';
                } catch (fbErr) {
                    console.warn('[Diagnostics] fallback file download failed:', fbErr);
                }
            }
            if (saved) {
                const envelopeCount = Number.isFinite(Number(envelope?.recordCount))
                    ? envelope.recordCount
                    : (Array.isArray(envelope?.records) ? envelope.records.length : 0);
                showToast(`已导出 ${envelopeCount} 条诊断日志为 ${fileName}`, 'success');
                return { ok: true, mode: 'file', fileName, target };
            }
            showToast('导出诊断日志失败，请稍后重试', 'error');
            return { ok: false, mode: 'file' };
        } catch (error) {
            console.warn('[Diagnostics] export failed:', error);
            showToast('导出诊断失败: ' + String(error?.message || error), 'error');
            return { ok: false, error };
        }
    };

    const clearRequestDiagnostics = () => {
        confirmAction('确定要清空全部运行日志吗？此操作无法撤销。', async () => {
            const diagnostics = RPHRequestDiagnostics;
            if (!diagnostics || typeof diagnostics.clear !== 'function') {
                showToast('当前环境不支持清空运行日志', 'error');
                return;
            }
            diagnostics.clear();
            showToast('运行日志已清空', 'success');
        });
    };

    // Copy the diagnostics summary text (shareable short block, ~10 lines)
    // to the clipboard. Deliberately untouched by the copy→file promotion:
    // the whole point of the summary is pasting, and its size is bounded.
    const copyDiagnosticsSummary = async () => {
        try {
            const diagnostics = RPHRequestDiagnostics;
            if (!diagnostics || typeof diagnostics.buildShortSummary !== 'function') {
                showToast('运行日志不可用', 'error');
                return;
            }
            const text = diagnostics.buildShortSummary();
            const written = await writeClipboardText(text);
            showToast(written ? '摘要已复制，可直接粘贴分享' : '复制失败，请稍后重试',
                written ? 'success' : 'error');
        } catch (error) {
            console.warn('[Diagnostics] copy summary failed:', error);
            showToast('复制摘要失败', 'error');
        }
    };

    // Export entry point for failure toasts (4-layer plan L3-2): the error
    // moment is when users are most willing to report; the action exports
    // the diagnostics JSON (a file via the native picker, clipboard only
    // where no file channel exists — full JSON truncates on mobile paste
    // targets). The short summary copy below stays clipboard-only.
    const buildDiagnosticsToastAction = () => ({
        label: '导出诊断',
        run: () => { exportRequestDiagnostics('copy'); }
    });

    return {
        requestDiagnosticsAllRecords,
        requestDiagnosticsCount,
        chatDiagnosticsCount,
        diagnosticsFailureRecords,
        buildDiagnosticsExportEnvelope,
        exportRequestDiagnostics,
        clearRequestDiagnostics,
        copyDiagnosticsSummary,
        buildDiagnosticsToastAction,
        writeClipboardText
    };
}
