// media-sweep — unreferenced-media GC helpers (data-safety P2-D)
//
// The sweep itself runs natively (NativeStoragePlugin.mediaSweep): it reads
// the FULL storage text — every kv_store json and every chat_messages
// message_json, each row through its own SQLiteStatement (simpleQueryForString,
// the P2-B red line: a single row can exceed the 2MB CursorWindow) — and a
// media file only dies when its file name appears NOWHERE in that text.
// Brute-force containment instead of a hand-maintained reference list: any
// future reference surface (new card field, new setting) is automatically
// covered because its reference must land in the storage text.
//
// This module is the JS-side spec + presentation layer for that decision:
// the same zero-hit / whitelist rules in testable pure form (mirrored by the
// Java implementation and pinned from both sides by contract tests), the
// result-shape normalization, and the user-facing copy. Zero plaintext: file
// names never leave the native side, only counts.

// The one file that lives in media/ without a media-table row (written via
// the Filesystem plugin, page-background.mjs) and whose *choice marker* — not
// its name — is what settings persists. Everything else in media/ must be
// referenced by some JSON text or registered by a media row.
export const MEDIA_SWEEP_WHITELIST = Object.freeze(['page-background.jpg']);

// relativePath is the media-table shape: "media/<name>" (possibly nested).
export const mediaFileName = (relativePath) => String(relativePath || '').split('/').pop();

export const isWhitelistedMediaPath = (relativePath, whitelist = MEDIA_SWEEP_WHITELIST) =>
    whitelist.includes(mediaFileName(relativePath));

// The orphan rule: a file dies only when its NAME is nowhere in the storage
// text. Matching the bare name on purpose — references may carry it as a
// full URI, a relative path, or with query parameters; any of those contains
// the name, so the check stays parsing-free and cannot miss a reference form.
// A coincidental name hit elsewhere only keeps a file alive (false-alive is
// acceptable; false-dead is the broken-image incident this batch avoids).
export const isOrphanMediaFile = (relativePath, storageText, options = {}) => {
    if (isWhitelistedMediaPath(relativePath, options.whitelist)) return false;
    return !String(storageText || '').includes(mediaFileName(relativePath));
};

// Shape-normalize the bridge result. The native side returns counters only —
// never file names (zero-plaintext red line) — so this is all the JS layer
// ever sees.
export const normalizeSweepResult = (raw) => {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        scanned: Math.max(0, Math.floor(Number(source.scanned) || 0)),
        orphanCount: Math.max(0, Math.floor(Number(source.orphanCount) || 0)),
        freedBytes: Math.max(0, Math.floor(Number(source.freedBytes) || 0)),
        dryRun: !!source.dryRun
    };
};

// Dry-run confirmation line for the settings entry.
export const formatSweepPreview = (result) => {
    const normalized = normalizeSweepResult(result);
    if (normalized.orphanCount === 0) return '未发现可清理的未使用媒体';
    const mb = normalized.freedBytes / (1024 * 1024);
    const sizeText = mb >= 0.1 ? `约 ${mb.toFixed(1)} MB` : `${normalized.freedBytes} KB`;
    return `将释放 ${sizeText} / ${normalized.orphanCount} 个文件`;
};

// Post-run toast line.
export const formatSweepResult = (result) => {
    const normalized = normalizeSweepResult(result);
    if (normalized.orphanCount === 0) return '未发现可清理的未使用媒体';
    const mb = normalized.freedBytes / (1024 * 1024);
    const sizeText = mb >= 0.1 ? `约 ${mb.toFixed(1)} MB` : `${normalized.freedBytes} KB`;
    return `已清理 ${normalized.orphanCount} 个未使用文件，释放 ${sizeText}`;
};
