package com.roleplayhub.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/**
 * The recycle bin (storage-management line, B3): deleted content is
 * snapshotted here BEFORE the authoritative delete flows run, so no live
 * table ever carries a "deleted" flag (no soft-delete filters anywhere) and
 * expiry is just file removal.
 *
 * Layout: files/recycle_bin/index.json (small metadata, rewritten through a
 * temp file + rename) plus one <id>.payload per entry. The payload is a
 * line-oriented JSON log: line 1 is the header (version, kind, optional head
 * record), every following line is one stored row
 * ({"t":"chat","scope":...,"raw":"<message_json>"} or
 * {"t":"kv","key":...,"raw":"<kv json>"}). Rows stream one line at a time —
 * peak memory is one row, never the whole snapshot (the CursorWindow / OOM
 * red lines).
 *
 * The directory deliberately sits beside media/ OUTSIDE the backup zip (the
 * backup packs only the database and media/), so deleted content never
 * travels in backups; restoreBackup clears it.
 *
 * Zero-plaintext rule: nothing here logs or returns payload text; titles
 * live only in the index for the UI.
 */
final class RecycleBin {
    static final int RETENTION_DAYS = 30;
    static final long PENDING_MAX_AGE_MS = 60 * 60 * 1000;
    private static final String INDEX_FILE = "index.json";
    private static final int INDEX_VERSION = 1;
    private static final int PAYLOAD_VERSION = 1;

    private final File directory;
    private final RoleplayDatabase database;

    RecycleBin(File filesDir, RoleplayDatabase database) {
        this.directory = new File(filesDir, NativeStoragePlugin.RECYCLE_BIN_DIRECTORY);
        this.database = database;
    }

    /** One put() outcome — counters only. */
    static final class PutResult {
        long payloadBytes;
        int heldMediaCount;
        int copiedRows;
        int copiedKeys;
    }

    /** One restore() outcome — the head record plus write-back counters. */
    static final class RestoreResult {
        String kind;
        String headRaw;
        int restoredRows;
        int skippedRows;
    }

    /**
     * Snapshot the named chat scopes and kv keys into a new entry. Chat rows
     * and kv payloads are read through the database's streamed readers (one
     * row at a time, never a payload Cursor) and written straight to the
     * temp file; media file names mentioned in any captured row are claimed
     * into heldMedia so the sweep treats them as referenced.
     */
    PutResult put(String id, String kind, String title, String locator, String headRaw,
                  List<String> scopes, List<String> keys) throws Exception {
        File payload = payloadFile(id);
        File temp = new File(directory, id + ".payload.tmp");
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("Unable to create the recycle bin directory");
        PutResult result = new PutResult();

        // Candidate media names this entry may claim (base names of every
        // registered media row). Claimed names leave the pending set early —
        // once it is empty the per-row scans stop.
        List<String> pendingMedia = new ArrayList<>();
        JSONArray mediaRows = database.listMediaRows();
        for (int index = 0; index < mediaRows.length(); index++) {
            pendingMedia.add(mediaBaseName(mediaRows.getJSONObject(index).getString("relativePath")));
        }
        Set<String> heldMedia = new HashSet<>();

        try {
            FileOutputStream fileOutput = new FileOutputStream(temp);
            BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(fileOutput, StandardCharsets.UTF_8));
            try {
                JSONObject header = new JSONObject();
                header.put("v", PAYLOAD_VERSION);
                header.put("kind", kind);
                header.put("head", headRaw == null ? JSONObject.NULL : headRaw);
                writer.write(header.toString());
                writer.write("\n");

                for (String scopeId : scopes) {
                    database.forEachChatRow(scopeId, (raw) -> {
                        try {
                            JSONObject line = new JSONObject();
                            line.put("t", "chat");
                            line.put("scope", scopeId);
                            line.put("raw", raw);
                            writer.write(line.toString());
                            writer.write("\n");
                            result.copiedRows++;
                            claimMediaNames(raw, pendingMedia, heldMedia);
                        } catch (Exception error) {
                            throw new IllegalStateException(error);
                        }
                    });
                }
                for (String key : keys) {
                    String raw = database.getValue(key);
                    if (raw == null) continue; // the family key simply does not exist for this scope
                    JSONObject line = new JSONObject();
                    line.put("t", "kv");
                    line.put("key", key);
                    line.put("raw", raw);
                    writer.write(line.toString());
                    writer.write("\n");
                    result.copiedKeys++;
                    claimMediaNames(raw, pendingMedia, heldMedia);
                }
                writer.flush();
                fileOutput.getFD().sync();
            } finally {
                writer.close();
            }
            if (!temp.renameTo(payload)) {
                temp.delete();
                throw new IOException("Unable to finalize the snapshot file");
            }
        } catch (Exception error) {
            temp.delete();
            payload.delete();
            throw error;
        }
        result.payloadBytes = payload.length();
        result.heldMediaCount = heldMedia.size();

        JSONObject entry = new JSONObject();
        entry.put("id", id);
        entry.put("kind", kind);
        entry.put("title", title == null ? JSONObject.NULL : title);
        entry.put("locator", locator == null ? JSONObject.NULL : locator);
        entry.put("state", "pending");
        entry.put("deletedAt", System.currentTimeMillis());
        entry.put("expiresAt", System.currentTimeMillis() + RETENTION_DAYS * 86400000L);
        entry.put("payloadBytes", result.payloadBytes);
        entry.put("heldMedia", new JSONArray(new ArrayList<>(heldMedia)));
        upsertIndexEntry(entry);
        return result;
    }

    void confirm(String id) throws Exception {
        mutateEntry(id, entry -> entry.put("state", "held"));
    }

    void discard(String id) throws Exception {
        removeIndexEntry(id);
        File payload = payloadFile(id);
        if (payload.isFile() && !payload.delete()) throw new IOException("Unable to delete the snapshot file");
    }

    /** Everything in the bin goes (backup restore wipes the bin). */
    void clearAll() {
        deleteRecursively(directory);
    }

    /** Names this bin still protects; the sweep treats them as referenced. */
    Set<String> heldMediaNames() throws Exception {
        Set<String> names = new HashSet<>();
        JSONArray entries = readIndex().optJSONArray("entries");
        for (int position = 0; position < entries.length(); position++) {
            JSONObject entry = entries.optJSONObject(position);
            if (entry == null || !"held".equals(entry.optString("state"))) continue;
            JSONArray held = entry.optJSONArray("heldMedia");
            for (int index = 0; index < (held == null ? 0 : held.length()); index++) {
                names.add(held.optString(index));
            }
        }
        return names;
    }

    /**
     * Entry metadata for the page: id/kind/title/state/timestamps, the
     * payload byte size and the byte size of the media this entry holds
     * (joined against the media table so the page can count those bytes in
     * the bin category instead of the media category).
     */
    JSONArray list() throws Exception {
        JSONArray mediaRows = database.listMediaRows();
        JSONArray out = new JSONArray();
        JSONArray entries = readIndex().optJSONArray("entries");
        for (int position = 0; position < entries.length(); position++) {
            JSONObject entry = entries.optJSONObject(position);
            if (entry == null) continue;
            JSONObject item = new JSONObject();
            item.put("id", entry.optString("id"));
            item.put("kind", entry.optString("kind"));
            item.put("title", entry.opt("title"));
            item.put("state", entry.optString("state"));
            item.put("deletedAt", entry.optLong("deletedAt"));
            item.put("expiresAt", entry.optLong("expiresAt"));
            long payloadBytes = entry.optLong("payloadBytes");
            long heldBytes = 0;
            JSONArray held = entry.optJSONArray("heldMedia");
            int heldCount = held == null ? 0 : held.length();
            for (int index = 0; index < heldCount; index++) {
                heldBytes += mediaBytesForName(held.optString(index), mediaRows);
            }
            item.put("payloadBytes", payloadBytes);
            item.put("heldBytes", heldBytes);
            item.put("heldMediaCount", heldCount);
            out.put(item);
        }
        return out;
    }

    /**
     * Write one entry back: chat rows insert-or-ignore in their original
     * order (a live row with the same primary key wins and counts as
     * skipped), kv payloads likewise. The whole batch runs in one database
     * transaction; rows stream from the payload file one line at a time.
     */
    RestoreResult restore(String id) throws Exception {
        JSONObject entry = findEntry(id);
        if (entry == null) throw new IOException("Recycle entry not found");
        File payload = payloadFile(id);
        if (!payload.isFile()) throw new IOException("Snapshot file is missing");
        RestoreResult result = new RestoreResult();
        result.kind = entry.optString("kind");

        database.beginSnapshotRestore();
        boolean success = false;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(payload), StandardCharsets.UTF_8))) {
            boolean first = true;
            int position = 0;
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isEmpty()) continue;
                JSONObject record = new JSONObject(line);
                if (first) {
                    if (record.optInt("v") != PAYLOAD_VERSION) throw new IOException("Unsupported snapshot version");
                    result.headRaw = record.optString("head", null);
                    if ("null".equals(result.headRaw)) result.headRaw = null;
                    first = false;
                    continue;
                }
                String type = record.optString("t");
                String raw = record.optString("raw", null);
                if (raw == null) continue;
                boolean written;
                if ("chat".equals(type)) {
                    written = database.restoreChatRow(record.optString("scope"), raw, position);
                    position++;
                } else if ("kv".equals(type)) {
                    written = database.restoreKvRaw(record.optString("key"), raw);
                } else {
                    continue;
                }
                if (written) result.restoredRows++;
                else result.skippedRows++;
            }
            success = true;
        } finally {
            database.endSnapshotRestore(success);
        }
        if (success) {
            removeIndexEntry(id);
            if (!payload.delete()) throw new IOException("Unable to delete the restored snapshot file");
        }
        return result;
    }

    /** Purge the named entries (or everything with all=true). */
    long[] purge(Set<String> ids, boolean all) throws Exception {
        long freedBytes = 0;
        int count = 0;
        JSONArray kept = new JSONArray();
        JSONArray mediaRows = database.listMediaRows();
        JSONArray entries = readIndex().optJSONArray("entries");
        for (int position = 0; position < entries.length(); position++) {
            JSONObject entry = entries.optJSONObject(position);
            if (entry == null) continue;
            String id = entry.optString("id");
            if (!all && !ids.contains(id)) {
                kept.put(entry);
                continue;
            }
            freedBytes += heldByteSum(entry, mediaRows);
            File payload = payloadFile(id);
            if (payload.isFile()) {
                freedBytes += payload.length();
                if (!payload.delete()) throw new IOException("Unable to delete the snapshot file");
            }
            count++;
        }
        writeIndex(kept);
        return new long[]{count, freedBytes};
    }

    /** Expired entries are purged; stale pending captures are discarded. */
    long[] expire() throws Exception {
        long now = System.currentTimeMillis();
        List<String> doomed = new ArrayList<>();
        List<String> stale = new ArrayList<>();
        JSONArray entries = readIndex().optJSONArray("entries");
        for (int position = 0; position < entries.length(); position++) {
            JSONObject entry = entries.optJSONObject(position);
            if (entry == null) continue;
            if ("pending".equals(entry.optString("state"))) {
                if (now - entry.optLong("deletedAt") > PENDING_MAX_AGE_MS) stale.add(entry.optString("id"));
            } else if (entry.optLong("expiresAt") <= now) {
                doomed.add(entry.optString("id"));
            }
        }
        long[] purged = purge(new HashSet<>(doomed), false);
        for (String id : stale) discard(id);
        return new long[]{purged[0], stale.size()};
    }

    // ---- internals ----

    /** Claim every candidate media name this raw stored text mentions. */
    private static void claimMediaNames(String raw, List<String> pendingMedia, Set<String> heldMedia) {
        if (pendingMedia.isEmpty()) return;
        Iterator<String> iterator = pendingMedia.iterator();
        while (iterator.hasNext()) {
            String name = iterator.next();
            if (raw.contains(name)) {
                heldMedia.add(name);
                iterator.remove();
            }
        }
    }

    private static long mediaBytesForName(String name, JSONArray mediaRows) throws JSONException {
        for (int index = 0; index < mediaRows.length(); index++) {
            JSONObject media = mediaRows.getJSONObject(index);
            if (name.equals(mediaBaseName(media.optString("relativePath")))) {
                return media.optLong("byteSize");
            }
        }
        return 0;
    }

    private long heldByteSum(JSONObject entry, JSONArray mediaRows) throws JSONException {
        long heldBytes = 0;
        JSONArray held = entry.optJSONArray("heldMedia");
        int heldCount = held == null ? 0 : held.length();
        for (int index = 0; index < heldCount; index++) {
            heldBytes += mediaBytesForName(held.optString(index), mediaRows);
        }
        return heldBytes;
    }

    private File payloadFile(String id) {
        // The id is produced by the JS side; keep it to safe characters so it
        // cannot traverse out of the directory.
        String safe = id == null ? "" : id.replaceAll("[^A-Za-z0-9_-]", "");
        if (safe.isEmpty()) throw new IllegalArgumentException("Recycle entry id is required");
        return new File(directory, safe + ".payload");
    }

    private JSONObject readIndex() throws Exception {
        File index = new File(directory, INDEX_FILE);
        if (!index.isFile()) {
            JSONObject fresh = new JSONObject();
            fresh.put("v", INDEX_VERSION);
            fresh.put("entries", new JSONArray());
            return fresh;
        }
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(index), StandardCharsets.UTF_8))) {
            StringBuilder builder = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) builder.append(line);
            JSONObject parsed = new JSONObject(builder.toString());
            if (!parsed.has("entries")) parsed.put("entries", new JSONArray());
            return parsed;
        }
    }

    private void writeIndex(JSONArray entries) throws Exception {
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("Unable to create the recycle bin directory");
        JSONObject index = new JSONObject();
        index.put("v", INDEX_VERSION);
        index.put("entries", entries);
        File target = new File(directory, INDEX_FILE);
        File temp = new File(directory, INDEX_FILE + ".tmp");
        FileOutputStream fileOutput = new FileOutputStream(temp);
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(fileOutput, StandardCharsets.UTF_8));
        try {
            writer.write(index.toString());
            writer.flush();
            fileOutput.getFD().sync();
        } finally {
            writer.close();
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IOException("Unable to finalize the recycle bin index");
        }
    }

    private void upsertIndexEntry(JSONObject entry) throws Exception {
        JSONObject index = readIndex();
        JSONArray updated = new JSONArray();
        String id = entry.optString("id");
        for (int position = 0; position < index.optJSONArray("entries").length(); position++) {
            JSONObject existing = index.optJSONArray("entries").optJSONObject(position);
            if (existing != null && !id.equals(existing.optString("id"))) updated.put(existing);
        }
        updated.put(entry);
        writeIndex(updated);
    }

    private void removeIndexEntry(String id) throws Exception {
        JSONObject index = readIndex();
        JSONArray updated = new JSONArray();
        for (int position = 0; position < index.optJSONArray("entries").length(); position++) {
            JSONObject existing = index.optJSONArray("entries").optJSONObject(position);
            if (existing != null && !id.equals(existing.optString("id"))) updated.put(existing);
        }
        writeIndex(updated);
    }

    private interface EntryMutation {
        void apply(JSONObject entry) throws JSONException;
    }

    private void mutateEntry(String id, EntryMutation mutation) throws Exception {
        JSONObject index = readIndex();
        JSONArray updated = new JSONArray();
        boolean found = false;
        for (int position = 0; position < index.optJSONArray("entries").length(); position++) {
            JSONObject existing = index.optJSONArray("entries").optJSONObject(position);
            if (existing != null && id.equals(existing.optString("id"))) {
                mutation.apply(existing);
                found = true;
            }
            if (existing != null) updated.put(existing);
        }
        if (!found) throw new IOException("Recycle entry not found");
        writeIndex(updated);
    }

    private JSONObject findEntry(String id) throws Exception {
        JSONArray entries = readIndex().optJSONArray("entries");
        for (int position = 0; position < entries.length(); position++) {
            JSONObject entry = entries.optJSONObject(position);
            if (entry != null && id.equals(entry.optString("id"))) return entry;
        }
        return null;
    }

    private static String mediaBaseName(String relativePath) {
        String path = relativePath == null ? "" : relativePath;
        int slash = path.lastIndexOf('/');
        return slash >= 0 ? path.substring(slash + 1) : path;
    }

    private static void deleteRecursively(File root) {
        File[] children = root.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        root.delete();
    }
}
