package com.roleplayhub.app;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Content sniffing for media files Capacitor serves as
 * "application/octet-stream".
 *
 * {@code NativeStoragePlugin.mediaWriteDataUrl} picks the file extension from
 * the data URL's MIME type and falls back to ".bin" for anything it does not
 * know, "image/svg+xml" among them. The app's built-in default avatar is an
 * inline SVG, so every character created with it ended up as a 115-byte
 * ".bin" file. Capacitor derives the Content-Type of a local file from its
 * extension alone, and Chromium refuses to sniff SVG: served as octet-stream
 * the image never decodes, which left a broken-image glyph where the avatar
 * should be and one "resource failed" journal entry per img element on every
 * launch.
 *
 * This class answers one question from the first bytes of a file: which image
 * type is this, or nothing. Pure Java on purpose (no Android types), so the
 * rules stay readable and can be exercised with a plain JVM.
 */
final class MediaTypeSniff {

    /** How many leading bytes the sniff looks at. */
    static final int HEAD_BYTES = 2048;

    private MediaTypeSniff() { }

    /**
     * Reads the head of a file and returns its image type.
     *
     * @param file a readable file
     * @return a MIME type for a recognized image format, or null when the file
     *         cannot be read or is not a recognized image
     */
    static String readImageType(File file) {
        byte[] head = new byte[HEAD_BYTES];
        int length = 0;
        try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
            int read;
            while (length < head.length && (read = input.read(head, length, head.length - length)) > 0) {
                length += read;
            }
        } catch (IOException | SecurityException ignored) {
            return null;
        }
        return sniffImage(head, length);
    }

    /**
     * @param head the first bytes of the file
     * @param length how many of them were read
     * @return a MIME type for a recognized image format, or null
     */
    static String sniffImage(byte[] head, int length) {
        if (head == null || length < 4 || head.length < length) return null;
        if (u(head[0]) == 0x89 && head[1] == 'P' && head[2] == 'N' && head[3] == 'G') return "image/png";
        if (u(head[0]) == 0xFF && u(head[1]) == 0xD8 && u(head[2]) == 0xFF) return "image/jpeg";
        if (startsWith(head, length, "GIF8")) return "image/gif";
        if (startsWith(head, length, "RIFF") && length >= 12
                && head[8] == 'W' && head[9] == 'E' && head[10] == 'B' && head[11] == 'P') return "image/webp";
        if (head[0] == 'B' && head[1] == 'M') return "image/bmp";
        return startsWithSvg(head, length) ? "image/svg+xml" : null;
    }

    private static int u(byte value) {
        return value & 0xFF;
    }

    private static boolean startsWith(byte[] head, int length, String text) {
        if (length < text.length()) return false;
        for (int i = 0; i < text.length(); i++) {
            if (head[i] != text.charAt(i)) return false;
        }
        return true;
    }

    /**
     * An SVG document begins with the svg element, optionally behind a byte
     * order mark, an XML declaration, comments and a doctype. Anything else
     * that merely contains an svg tag somewhere (an HTML page, for instance)
     * is not an image.
     */
    private static boolean startsWithSvg(byte[] head, int length) {
        String text = new String(head, 0, length, StandardCharsets.UTF_8);
        if (!text.isEmpty() && text.charAt(0) == '\uFEFF') text = text.substring(1);
        text = text.trim();
        for (int skipped = 0; skipped < 8; skipped++) {
            if (text.startsWith("<?")) {
                int end = text.indexOf("?>");
                if (end < 0) return false;
                text = text.substring(end + 2).trim();
            } else if (text.startsWith("<!--")) {
                int end = text.indexOf("-->");
                if (end < 0) return false;
                text = text.substring(end + 3).trim();
            } else if (text.startsWith("<!")) {
                int end = text.indexOf('>');
                if (end < 0) return false;
                text = text.substring(end + 1).trim();
            } else {
                break;
            }
        }
        if (!text.startsWith("<svg")) return false;
        if (text.length() == 4) return true;
        char next = text.charAt(4);
        return next == '>' || next == '/' || Character.isWhitespace(next);
    }
}
