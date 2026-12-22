// Contract tests for the media Content-Type sniff on the native side.
//
// NativeStoragePlugin.mediaWriteDataUrl names media files by the data URL's
// MIME type and falls back to ".bin" for unknown ones, "image/svg+xml" among
// them — the built-in default avatar is an inline SVG. Capacitor derives the
// Content-Type of a local file from its extension alone, and Chromium refuses
// to sniff SVG, so those files never decoded as images. The app's own
// WebViewClient now reads the head of octet-stream media and answers with the
// real image type.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = async (relativePath) => (
    await readFile(new URL(relativePath, import.meta.url), 'utf8')
);

const NATIVE = '../android/app/src/main/java/com/roleplayhub/app/';

test('MediaTypeSniff recognizes the image formats the app writes and stays pure Java', async () => {
    const sniff = await readSource(`${NATIVE}MediaTypeSniff.java`);
    assert.ok(!sniff.includes('import android.'), 'no Android types: the rules run on a plain JVM');

    // Binary signatures are read from the leading bytes.
    assert.match(sniff, /0x89 && head\[1\] == 'P' && head\[2\] == 'N' && head\[3\] == 'G'\) return "image\/png"/, 'PNG signature');
    assert.match(sniff, /0xFF && u\(head\[1\]\) == 0xD8 && u\(head\[2\]\) == 0xFF\) return "image\/jpeg"/, 'JPEG signature');
    assert.match(sniff, /startsWith\(head, length, "GIF8"\)\) return "image\/gif"/, 'GIF signature');
    assert.match(sniff, /startsWith\(head, length, "RIFF"\) && length >= 12[\s\S]*?'W' && head\[9\] == 'E' && head\[10\] == 'B' && head\[11\] == 'P'\) return "image\/webp"/, 'WebP signature (RIFF container + WEBP fourcc)');
    assert.match(sniff, /head\[0\] == 'B' && head\[1\] == 'M'\) return "image\/bmp"/, 'BMP signature');

    // SVG is text: the document must START with the svg element, behind at
    // most a BOM, whitespace and a bounded number of prolog parts. An HTML
    // page that merely contains an svg tag is not an image.
    assert.match(sniff, /startsWithSvg\(head, length\) \? "image\/svg\+xml" : null;/, 'SVG is the only text format');
    assert.match(sniff, /text\.charAt\(0\) == '\\uFEFF'\) text = text\.substring\(1\)/, 'byte order mark is skipped');
    assert.match(sniff, /for \(int skipped = 0; skipped < 8; skipped\+\+\)/, 'prolog skipping is bounded');
    assert.match(sniff, /text\.startsWith\("<\?"\)[\s\S]*?text\.startsWith\("<!--"\)[\s\S]*?text\.startsWith\("<!"\)/, 'XML declaration, comments and doctype are skipped');
    assert.match(sniff, /if \(!text\.startsWith\("<svg"\)\) return false;/, 'document must start with the svg element');
    assert.match(sniff, /return next == '>' \|\| next == '\/' \|\| Character\.isWhitespace\(next\);/, 'a longer tag name is not an svg element');

    // Unreadable or unrecognized input answers null, never a guess.
    assert.match(sniff, /catch \(IOException \| SecurityException ignored\) \{\s*return null;\s*\}/, 'read errors answer null');
    assert.match(sniff, /if \(head == null \|\| length < 4 \|\| head\.length < length\) return null;/, 'too-short input answers null');
    assert.match(sniff, /static final int HEAD_BYTES = 2048;/, 'only the head of the file is read');
});

test('the WebView client rewrites octet-stream media responses with the sniffed image type', async () => {
    const [client, sniff, plugin, mainActivity] = await Promise.all([
        readSource(`${NATIVE}CrashReportingWebViewClient.java`),
        readSource(`${NATIVE}MediaTypeSniff.java`),
        readSource(`${NATIVE}NativeStoragePlugin.java`),
        readSource(`${NATIVE}MainActivity.java`)
    ]);
    assert.match(mainActivity, /new CrashReportingWebViewClient\(/, 'MainActivity still installs the client');

    const override = client.match(/@Override\s+public WebResourceResponse shouldInterceptRequest\(WebView view, WebResourceRequest request\) \{([\s\S]*?)\n {4}\}/);
    assert.ok(override, 'client overrides shouldInterceptRequest');
    const body = override[1];
    assert.match(body, /WebResourceResponse response = super\.shouldInterceptRequest\(view, request\);/, "Capacitor's response is the base");
    assert.match(body, /if \(response == null \|\| !OCTET_STREAM\.equals\(response\.getMimeType\(\)\)\) return response;/, 'anything Capacitor typed itself is returned untouched');
    assert.match(body, /File mediaFile = mediaFileBehind\(request\.getUrl\(\)\);\s*if \(mediaFile == null\) return response;/, 'only URLs backed by a media file are rewritten');
    assert.match(body, /String mimeType = MediaTypeSniff\.readImageType\(mediaFile\);\s*if \(mimeType == null\) return response;/, 'unrecognized content keeps the original response');
    assert.match(
        body,
        /return new WebResourceResponse\(mimeType, response\.getEncoding\(\), response\.getStatusCode\(\),\s*response\.getReasonPhrase\(\), response\.getResponseHeaders\(\), response\.getData\(\)\);/,
        'only the MIME type changes; status, reason, headers and the stream are passed through'
    );
    assert.match(client, /private static final String OCTET_STREAM = "application\/octet-stream";/, 'the one MIME type that triggers the sniff');

    // The lookup is restricted to the app's own media directory, compared on
    // canonical paths so "../" or symlink tricks cannot reach other files.
    const lookup = client.match(/private File mediaFileBehind\(Uri url\) \{([\s\S]*?)\n {4}\}/);
    assert.ok(lookup, 'mediaFileBehind exists');
    assert.match(lookup[1], /if \(filesDir == null \|\| url == null \|\| url\.getPath\(\) == null\) return null;/, 'missing parts answer null');
    assert.match(lookup[1], /if \(!path\.startsWith\(Bridge\.CAPACITOR_FILE_START\)\) return null;/, 'only Capacitor file URLs are resolved');
    assert.match(lookup[1], /new File\(filesDir, MEDIA_DIRECTORY\)\.getCanonicalFile\(\)/, 'media directory is canonicalized');
    assert.match(lookup[1], /new File\(path\.substring\(Bridge\.CAPACITOR_FILE_START\.length\(\)\)\)\.getCanonicalFile\(\)/, 'candidate is canonicalized');
    assert.match(lookup[1], /if \(!candidate\.getPath\(\)\.startsWith\(mediaDirectory\.getPath\(\) \+ File\.separator\)\) return null;/, 'candidate must sit inside the media directory');
    assert.match(lookup[1], /catch \(IOException \| SecurityException ignored\) \{\s*return null;/, 'resolution errors answer null');

    // The client mirrors the plugin's directory name; both must agree.
    assert.match(plugin, /private static final String MEDIA_DIRECTORY = "media";/, 'plugin media directory name');
    assert.match(client, /private static final String MEDIA_DIRECTORY = "media";/, 'client mirrors the media directory name');

    // The root cause stays as documented: unknown MIME types still land on
    // ".bin", the sniff happens at serve time and no file is renamed.
    assert.match(plugin, /"\.bin"/, 'extensionForMime still falls back to .bin');
    assert.ok(sniff.includes('static String readImageType(File file)'), 'sniff entry point exists');
});

test('the built-in default avatar is the inline SVG that lands in a .bin file', async () => {
    const [utils, operations] = await Promise.all([
        readSource('../src/modules/utils.mjs'),
        readSource('../src/composables/useCardOperations.mjs')
    ]);
    // 2026-12-22: the constant moved to utils.mjs (DEFAULT_AVATAR); app.mjs
    // re-exports it under the context key `defaultAvatar`.
    assert.match(utils, /export const DEFAULT_AVATAR = 'data:image\/svg\+xml;base64,/, 'default avatar is an inline SVG data URL');
    assert.match(operations, /avatar: defaultAvatar/, 'new characters start with the default avatar');
});
