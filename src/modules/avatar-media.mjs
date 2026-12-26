// avatar-media — keep the built-in placeholder avatar out of the media store.
//
// Native builds persist data-URL avatars as files (RPHStorage.writeMediaDataUrl)
// and replace the field with the file URL. The built-in placeholder went
// through the same path, so every saved card ended up with a 115-byte copy of
// the gray placeholder on disk whose URL no longer equals DEFAULT_AVATAR — and
// the "default avatars show the name's first letter" rule (isDefaultAvatar)
// only recognises the constant. Until the media Content-Type sniff landed
// (v3.5.1) those copies failed to decode and the letter circle showed up
// through the img onerror fallback by accident; once they decoded, the gray
// circle came back on every saved card (seen on the maintainer's phone,
// 2026-12-26).
//
// Two rules, both here so the app side stays a wiring call:
//   1. never write the placeholder to disk — the field keeps the constant,
//      which every avatar surface already renders as a letter circle;
//   2. a persisted avatar whose file IS the placeholder goes back to the
//      constant (at load, and again on every save as a safety net); the file
//      becomes unreferenced and the media sweep takes it after its grace
//      period.
// Only the app's own media URLs (`_capacitor_file_`) are inspected, and only
// as many bytes as the placeholder has; a remote avatar URL is never fetched.

import { DEFAULT_AVATAR, isDefaultAvatar } from './utils.mjs';

/**
 * The slice of the storage repository this module needs (RPHStorage satisfies
 * it; `isNative` is a getter, so it is read on every call).
 * @typedef {{
 *   isNative: boolean,
 *   writeMediaDataUrl: (dataUrl: string, preferredName: string) => Promise<string>
 * }} AvatarMediaStorage
 */

/**
 * True for a URL that points at the app's own media files (the form
 * RPHStorage.writeMediaDataUrl stores).
 * @param {unknown} value Avatar value from a character, user or profile.
 * @returns {boolean}
 */
export function isLocalMediaAvatarUrl(value) {
    return typeof value === 'string' && value.includes('_capacitor_file_/');
}

/**
 * The placeholder as the text a persisted copy of it holds.
 * @returns {string} The placeholder SVG source.
 */
export function decodeDefaultAvatarSvg() {
    return atob(DEFAULT_AVATAR.slice(DEFAULT_AVATAR.indexOf(',') + 1));
}

/**
 * Factory for the two rules above; every dependency is injected so the module
 * stays free of app state (type island).
 * @param {{
 *   storage: AvatarMediaStorage | null | undefined,
 *   fetchImpl?: typeof fetch,
 *   placeholderSvg?: string,
 *   timeoutMs?: number
 * }} deps
 */
export function createAvatarMediaPersister({
    storage,
    fetchImpl = fetch,
    placeholderSvg = decodeDefaultAvatarSvg(),
    timeoutMs = 4000
}) {
    /** @type {Map<string, Promise<boolean>>} */
    const checked = new Map();

    /** @returns {boolean} Whether the media store exists on this platform. */
    const isNative = () => storage?.isNative === true;

    /** @returns {AbortSignal | undefined} A timeout signal where the runtime has one. */
    const timeoutSignal = () => (
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(timeoutMs)
            : undefined
    );

    /**
     * Read a response up to the placeholder's length, so a multi-megabyte
     * avatar costs a few bytes of reading rather than a full download.
     * @param {Response} response
     * @returns {Promise<string>}
     */
    const readHead = async (response) => {
        if (!response.body || typeof response.body.getReader !== 'function') return response.text();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = '';
        while (text.length <= placeholderSvg.length) {
            const { done, value } = await reader.read();
            if (done) break;
            text += decoder.decode(value, { stream: true });
        }
        if (text.length > placeholderSvg.length) reader.cancel().catch(() => {});
        return text;
    };

    /**
     * Whether the file behind a media URL holds the placeholder. One check
     * per URL per session; an unreadable file counts as "not the placeholder"
     * so the value is left alone.
     * @param {string} url
     * @returns {Promise<boolean>}
     */
    const isPersistedDefaultAvatar = (url) => {
        let pending = checked.get(url);
        if (!pending) {
            pending = fetchImpl(url, { signal: timeoutSignal() })
                .then(async (response) => response.ok && (await readHead(response)) === placeholderSvg)
                .catch(() => false);
            checked.set(url, pending);
        }
        return pending;
    };

    /**
     * Persist one data-URL avatar as a media file, unless it is the
     * placeholder; a stored placeholder copy goes back to the constant.
     * @param {{ [field: string]: unknown } | null | undefined} target
     * @param {string} field
     * @param {string} preferredName
     * @returns {Promise<void>}
     */
    const persistAvatarMedia = async (target, field, preferredName) => {
        const value = target?.[field];
        if (!isNative() || typeof value !== 'string' || value === '') return;
        if (isDefaultAvatar(value)) return;
        if (value.startsWith('data:image/')) {
            target[field] = await storage.writeMediaDataUrl(value, preferredName);
            return;
        }
        if (isLocalMediaAvatarUrl(value) && await isPersistedDefaultAvatar(value)) target[field] = DEFAULT_AVATAR;
    };

    /**
     * At load: every holder (character, user, profile) whose persisted avatar
     * file is the placeholder goes back to the constant.
     * @param {Array<{ avatar?: unknown } | null | undefined>} holders
     * @returns {Promise<number>} How many avatars were rewritten.
     */
    const restorePersistedDefaultAvatars = async (holders) => {
        if (!isNative()) return 0;
        const results = await Promise.all(holders.map(async (holder) => {
            const value = holder?.avatar;
            if (typeof value !== 'string' || !isLocalMediaAvatarUrl(value) || !(await isPersistedDefaultAvatar(value))) return false;
            holder.avatar = DEFAULT_AVATAR;
            return true;
        }));
        return results.filter(Boolean).length;
    };

    return { persistAvatarMedia, restorePersistedDefaultAvatars, isPersistedDefaultAvatar };
}
