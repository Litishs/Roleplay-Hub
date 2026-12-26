// Behavior tests for avatar-media: the built-in placeholder avatar must never
// reach the media store, and a stored copy of it goes back to the constant so
// the letter circle shows (2026-12-26 — on native builds every saved card
// carried a 115-byte placeholder file, which rendered as a gray circle).
// Fixtures: a storage double (native flag + media writer) and a fetch double
// serving file contents as Responses.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_AVATAR, isDefaultAvatar } from '../src/modules/utils.mjs';
import { createAvatarMediaPersister, decodeDefaultAvatarSvg, isLocalMediaAvatarUrl } from '../src/modules/avatar-media.mjs';

const MEDIA = 'https://localhost/_capacitor_file_/data/user/0/com.roleplayhub.app/files/media/';
const PLACEHOLDER_FILE = `${MEDIA}character-placeholder.bin`;
const REAL_FILE = `${MEDIA}character-real.bin`;
const MISSING_FILE = `${MEDIA}character-missing.bin`;
const REMOTE = 'https://example.com/avatar.png';
const REAL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#123456"/></svg>';
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const SVG = decodeDefaultAvatarSvg();

const makePersister = ({ native = true, files = {}, fetchImpl } = {}) => {
    const calls = { writes: [], fetches: [] };
    const storage = {
        get isNative() { return native; },
        writeMediaDataUrl: async (dataUrl, preferredName) => {
            calls.writes.push({ dataUrl, preferredName });
            return `${MEDIA}written-${preferredName}.bin`;
        }
    };
    const serve = fetchImpl || (async (url) => {
        calls.fetches.push(url);
        const text = files[url];
        return text === undefined ? new Response('not found', { status: 404 }) : new Response(text, { status: 200 });
    });
    return { ...createAvatarMediaPersister({ storage, fetchImpl: serve }), calls };
};

test('the placeholder decodes to the gray-rect SVG a persisted copy holds', () => {
    assert.equal(SVG, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e5e7eb"/></svg>');
    assert.equal(SVG.length, 115, 'the byte count the media sweep reports for a retired copy');
});

test("only the app's own media URLs count as persisted avatars", () => {
    assert.equal(isLocalMediaAvatarUrl(PLACEHOLDER_FILE), true);
    assert.equal(isLocalMediaAvatarUrl('_capacitor_file_/files/media/x.bin'), true);
    assert.equal(isLocalMediaAvatarUrl(PNG_DATA_URL), false);
    assert.equal(isLocalMediaAvatarUrl(DEFAULT_AVATAR), false);
    assert.equal(isLocalMediaAvatarUrl(REMOTE), false);
    assert.equal(isLocalMediaAvatarUrl(''), false);
    assert.equal(isLocalMediaAvatarUrl(undefined), false);
    assert.equal(isLocalMediaAvatarUrl(null), false);
});

test('off native nothing is written, fetched or rewritten', async () => {
    const { persistAvatarMedia, restorePersistedDefaultAvatars, calls } = makePersister({ native: false, files: { [PLACEHOLDER_FILE]: SVG } });
    const data = { avatar: PNG_DATA_URL };
    await persistAvatarMedia(data, 'avatar', 'character-1');
    const legacy = { avatar: PLACEHOLDER_FILE };
    await persistAvatarMedia(legacy, 'avatar', 'character-2');
    assert.equal(data.avatar, PNG_DATA_URL);
    assert.equal(await restorePersistedDefaultAvatars([legacy]), 0);
    assert.equal(legacy.avatar, PLACEHOLDER_FILE);
    assert.deepEqual(calls, { writes: [], fetches: [] });
});

test('a real data-URL avatar is written to the media store and the field takes the file URL', async () => {
    const { persistAvatarMedia, calls } = makePersister();
    const card = { avatar: PNG_DATA_URL };
    await persistAvatarMedia(card, 'avatar', 'character-42');
    assert.equal(card.avatar, `${MEDIA}written-character-42.bin`);
    assert.deepEqual(calls.writes, [{ dataUrl: PNG_DATA_URL, preferredName: 'character-42' }]);
    assert.deepEqual(calls.fetches, []);
});

test('the placeholder is never written to disk (rule 1)', async () => {
    const { persistAvatarMedia, calls } = makePersister();
    const card = { avatar: DEFAULT_AVATAR };
    await persistAvatarMedia(card, 'avatar', 'character-7');
    assert.equal(card.avatar, DEFAULT_AVATAR);
    assert.deepEqual(calls, { writes: [], fetches: [] });
});

test('empty and missing avatars are left alone', async () => {
    const { persistAvatarMedia, calls } = makePersister();
    const empty = { avatar: '' };
    const missing = {};
    await persistAvatarMedia(empty, 'avatar', 'a');
    await persistAvatarMedia(missing, 'avatar', 'b');
    await persistAvatarMedia(null, 'avatar', 'c');
    assert.deepEqual([empty.avatar, missing.avatar], ['', undefined]);
    assert.deepEqual(calls, { writes: [], fetches: [] });
});

test('a stored copy of the placeholder goes back to the constant (rule 2, save-time net)', async () => {
    const { persistAvatarMedia, calls } = makePersister({ files: { [PLACEHOLDER_FILE]: SVG } });
    const card = { avatar: PLACEHOLDER_FILE };
    await persistAvatarMedia(card, 'avatar', 'character-legacy');
    assert.equal(card.avatar, DEFAULT_AVATAR);
    assert.equal(isDefaultAvatar(card.avatar), true);
    assert.deepEqual(calls.writes, [], 'nothing is written for a value that is being retired');
});

test('a stored real avatar and a missing file stay as they are', async () => {
    const { persistAvatarMedia } = makePersister({ files: { [REAL_FILE]: REAL_SVG } });
    const real = { avatar: REAL_FILE };
    const missing = { avatar: MISSING_FILE };
    await persistAvatarMedia(real, 'avatar', 'r');
    await persistAvatarMedia(missing, 'avatar', 'm');
    assert.equal(real.avatar, REAL_FILE);
    assert.equal(missing.avatar, MISSING_FILE);
});

test('an unreadable file is left alone; a remote URL is never fetched', async () => {
    const { persistAvatarMedia, calls } = makePersister({
        fetchImpl: async (url) => { calls.fetches.push(url); throw new TypeError('Failed to fetch'); }
    });
    const broken = { avatar: PLACEHOLDER_FILE };
    await persistAvatarMedia(broken, 'avatar', 'b');
    assert.equal(broken.avatar, PLACEHOLDER_FILE);
    assert.deepEqual(calls.fetches, [PLACEHOLDER_FILE]);

    const remote = makePersister();
    const card = { avatar: REMOTE };
    await remote.persistAvatarMedia(card, 'avatar', 'x');
    assert.equal(card.avatar, REMOTE);
    assert.deepEqual(remote.calls, { writes: [], fetches: [] });
});

test('each file is inspected once per session', async () => {
    const { persistAvatarMedia, restorePersistedDefaultAvatars, calls } = makePersister({ files: { [PLACEHOLDER_FILE]: SVG, [REAL_FILE]: REAL_SVG } });
    const a = { avatar: PLACEHOLDER_FILE };
    const b = { avatar: PLACEHOLDER_FILE };
    const c = { avatar: REAL_FILE };
    await persistAvatarMedia(a, 'avatar', 'a');
    await persistAvatarMedia(b, 'avatar', 'b');
    await persistAvatarMedia(c, 'avatar', 'c');
    const again = [{ avatar: PLACEHOLDER_FILE }, { avatar: REAL_FILE }];
    assert.equal(await restorePersistedDefaultAvatars(again), 1, 'the placeholder holder again, from the cache');
    assert.equal(again[0].avatar, DEFAULT_AVATAR);
    assert.equal(again[1].avatar, REAL_FILE);
    assert.deepEqual([a.avatar, b.avatar, c.avatar], [DEFAULT_AVATAR, DEFAULT_AVATAR, REAL_FILE]);
    assert.equal(calls.fetches.length, 2);
});

test('the placeholder is recognised by its full content only', async () => {
    const { persistAvatarMedia } = makePersister({ files: { [PLACEHOLDER_FILE]: SVG.slice(0, -1), [REAL_FILE]: `${SVG} ` } });
    const truncated = { avatar: PLACEHOLDER_FILE };
    const longer = { avatar: REAL_FILE };
    await persistAvatarMedia(truncated, 'avatar', 't');
    await persistAvatarMedia(longer, 'avatar', 'l');
    assert.equal(truncated.avatar, PLACEHOLDER_FILE);
    assert.equal(longer.avatar, REAL_FILE);
});

test('a placeholder delivered in several chunks still matches', async () => {
    const parts = [SVG.slice(0, 40), SVG.slice(40, 90), SVG.slice(90)];
    const body = new ReadableStream({
        start(controller) {
            parts.forEach((part) => controller.enqueue(new TextEncoder().encode(part)));
            controller.close();
        }
    });
    const { isPersistedDefaultAvatar } = makePersister({ fetchImpl: async () => new Response(body, { status: 200 }) });
    assert.equal(await isPersistedDefaultAvatar(PLACEHOLDER_FILE), true);
});

test('a big avatar file is not downloaded whole', async () => {
    let pulls = 0;
    let cancelled = false;
    const chunk = new TextEncoder().encode('x'.repeat(4096));
    const body = new ReadableStream({
        pull(controller) { pulls += 1; controller.enqueue(chunk); },
        cancel() { cancelled = true; }
    });
    const { isPersistedDefaultAvatar } = makePersister({ fetchImpl: async () => new Response(body, { status: 200 }) });
    assert.equal(await isPersistedDefaultAvatar(REAL_FILE), false);
    assert.ok(pulls <= 2, `read ${pulls} chunks`);
    assert.equal(cancelled, true);
});

test('the file request carries a timeout signal where the runtime has one', async () => {
    let seen = 'none';
    const { isPersistedDefaultAvatar } = makePersister({
        fetchImpl: async (url, init) => {
            seen = init && init.signal ? (init.signal.aborted ? 'aborted' : 'signal') : 'none';
            return new Response(SVG, { status: 200 });
        }
    });
    assert.equal(await isPersistedDefaultAvatar(PLACEHOLDER_FILE), true);
    const expected = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? 'signal' : 'none';
    assert.equal(seen, expected);
});

test('at load every holder with a stored placeholder goes back to the constant', async () => {
    const { restorePersistedDefaultAvatars, calls } = makePersister({ files: { [PLACEHOLDER_FILE]: SVG, [REAL_FILE]: REAL_SVG } });
    const characters = [
        { name: 'a', avatar: PLACEHOLDER_FILE }, { name: 'b', avatar: REAL_FILE }, { name: 'c', avatar: DEFAULT_AVATAR },
        { name: 'd', avatar: '' }, { name: 'e' }, { name: 'f', avatar: MISSING_FILE }
    ];
    const user = { avatar: PLACEHOLDER_FILE };
    const changed = await restorePersistedDefaultAvatars([...characters, user, null, undefined]);
    assert.equal(changed, 2);
    assert.deepEqual(characters.map((card) => card.avatar), [DEFAULT_AVATAR, REAL_FILE, DEFAULT_AVATAR, '', undefined, MISSING_FILE]);
    assert.equal(user.avatar, DEFAULT_AVATAR);
    assert.equal(calls.fetches.length, 3, 'the placeholder URL once, the real and the missing file once each');
});

test('bytes after an exact placeholder chunk still disqualify the file', async () => {
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(SVG));
            controller.enqueue(new TextEncoder().encode('\n'));
            controller.close();
        }
    });
    const { isPersistedDefaultAvatar } = makePersister({ fetchImpl: async () => new Response(body, { status: 200 }) });
    assert.equal(await isPersistedDefaultAvatar(PLACEHOLDER_FILE), false);
});

test('a response without a stream body is compared through text()', async () => {
    const { isPersistedDefaultAvatar } = makePersister({ fetchImpl: async () => ({ ok: true, text: async () => SVG }) });
    assert.equal(await isPersistedDefaultAvatar(PLACEHOLDER_FILE), true);
});

test('without AbortSignal.timeout the request carries no signal and still works', async () => {
    const real = globalThis.AbortSignal;
    for (const replacement of [undefined, {}]) {
        let seen = 'kept';
        try {
            globalThis.AbortSignal = replacement;
            const { isPersistedDefaultAvatar } = makePersister({
                fetchImpl: async (url, init) => {
                    seen = init && init.signal ? 'signal' : 'none';
                    return new Response(SVG, { status: 200 });
                }
            });
            assert.equal(await isPersistedDefaultAvatar(PLACEHOLDER_FILE), true, `AbortSignal replaced with ${String(replacement)}`);
        } finally {
            globalThis.AbortSignal = real;
        }
        assert.equal(seen, 'none');
    }
});
