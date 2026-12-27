package com.roleplayhub.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteBlobTooBigException;
import android.database.sqlite.SQLiteDoneException;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

final class RoleplayDatabase extends SQLiteOpenHelper {
    static final String DATABASE_NAME = "roleplay_hub.db";
    // v3 (data-safety P2-C): the memory_fragments table is retired — its only
    // remaining call chain was the scope-deletion path; the read/apply side
    // has been dead code since the fact layer was removed. Old databases are
    // dropped in onUpgrade, fresh installs never create it.
    static final int DATABASE_VERSION = 3;

    RoleplayDatabase(Context context) {
        super(context, DATABASE_NAME, null, DATABASE_VERSION);
        setWriteAheadLoggingEnabled(true);
    }

    @Override
    public void onConfigure(SQLiteDatabase database) {
        super.onConfigure(database);
        database.setForeignKeyConstraintsEnabled(true);
        database.rawQuery("PRAGMA synchronous=NORMAL", null).close();
    }

    @Override
    public void onCreate(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE kv_store (key TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
        database.execSQL("CREATE TABLE chat_messages (character_id TEXT NOT NULL, message_id TEXT NOT NULL, position INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'final', message_json TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(character_id, message_id))");
        database.execSQL("CREATE INDEX idx_chat_character_position ON chat_messages(character_id, position)");
        database.execSQL("CREATE TABLE media (id TEXT PRIMARY KEY NOT NULL, relative_path TEXT NOT NULL UNIQUE, mime_type TEXT, byte_size INTEGER NOT NULL DEFAULT 0, sha256 TEXT, created_at INTEGER NOT NULL)");
        // app_meta is kept (C2: future schema metadata may live here); the
        // schema_version row it used to seed had zero readers and drifted from
        // DATABASE_VERSION, so it is no longer written.
        database.execSQL("CREATE TABLE app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase database, int oldVersion, int newVersion) {
        // v2's only change was creating the memory_fragments table, which v3
        // retires — so the whole v1 → v3 path just drops it (IF EXISTS covers
        // the fresh-table-was-never-created edge).
        if (oldVersion < 3) {
            database.execSQL("DROP TABLE IF EXISTS memory_fragments");
            database.execSQL("DROP INDEX IF EXISTS idx_memory_fragments_character");
        }
    }

    void putValue(String key, String json) {
        ContentValues values = new ContentValues();
        values.put("key", key);
        values.put("json", json);
        values.put("updated_at", System.currentTimeMillis());
        getWritableDatabase().insertWithOnConflict("kv_store", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    /**
     * Batched kv write inside a single transaction: a process kill mid-save
     * can no longer leave a partially updated generation of keys (each key
     * individually consistent but mutually stale). Either every entry lands
     * or none does.
     */
    void putValues(JSONArray items) throws JSONException {
        SQLiteDatabase database = getWritableDatabase();
        database.beginTransaction();
        try {
            for (int index = 0; index < items.length(); index++) {
                JSONObject item = items.getJSONObject(index);
                ContentValues values = new ContentValues();
                values.put("key", item.getString("key"));
                values.put("json", item.getString("json"));
                values.put("updated_at", System.currentTimeMillis());
                database.insertWithOnConflict("kv_store", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            }
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    String getValue(String key) {
        // 用 SQLiteStatement.simpleQueryForString() 直接读取值，绕过 CursorWindow 的单行大小限制。
        // 角色等大 JSON（可达 1MB+）通过 Cursor 读取时会抛 SQLiteBlobTooBigException
        // （"Row too big to fit into CursorWindow"），导致 JS 侧 loadData 失败、
        // 随后 saveData 用默认空值覆盖恢复的数据。
        SQLiteStatement statement = getReadableDatabase().compileStatement("SELECT json FROM kv_store WHERE key = ?");
        try {
            statement.bindString(1, key);
            return statement.simpleQueryForString();
        } catch (SQLiteDoneException noRow) {
            return null;
        } finally {
            statement.close();
        }
    }

    /**
     * Batched kv read: one bridge round-trip for N keys, preserving the
     * caller's key order. Data-safety P2-B (plan §5.2): per-character card
     * keys are read in a single call during startup, so the load path must
     * keep the same guarantees as getValue — every key goes through its own
     * SQLiteStatement (simpleQueryForString), never a Cursor query, because a
     * single kv row can exceed the 2MB CursorWindow (the >1MB character JSON
     * incident). A missing key yields json = null rather than failing the
     * batch: the caller decides per key whether that is fatal.
     */
    JSONArray getValues(List<String> keys) throws JSONException {
        JSONArray result = new JSONArray();
        SQLiteStatement statement = getReadableDatabase().compileStatement("SELECT json FROM kv_store WHERE key = ?");
        try {
            for (int index = 0; index < keys.size(); index++) {
                String key = keys.get(index);
                String json = null;
                try {
                    statement.bindString(1, key);
                    json = statement.simpleQueryForString();
                } catch (SQLiteDoneException noRow) {
                    json = null;
                }
                JSONObject item = new JSONObject();
                item.put("key", key);
                item.put("json", json == null ? JSONObject.NULL : json);
                result.put(item);
            }
        } finally {
            statement.close();
        }
        return result;
    }

    void removeValue(String key) {
        getWritableDatabase().delete("kv_store", "key = ?", new String[]{key});
    }

    JSONArray getChat(String characterId) throws JSONException {
        try {
            return getChatWithCursor(characterId);
        } catch (SQLiteBlobTooBigException tooBig) {
            // A single message row exceeded the 2MB CursorWindow limit —
            // realistic for image-bearing messages. Re-read row by row through
            // SQLiteStatement, which bypasses the window entirely (the same
            // bypass getValue uses since the >1MB character JSON incident).
            return getChatRowByRow(characterId);
        }
    }

    private JSONArray getChatWithCursor(String characterId) throws JSONException {
        JSONArray result = new JSONArray();
        // Data-safety P1 (plan §5.3): message_id is the tiebreaker for the
        // collapsed-position legacy data (the 10-19 incident squeezed 94
        // messages into 60 positions). message_id — not updated_at — keeps
        // the order deterministic and prevents a per-row random Frankenstein
        // list; the audit report and the UI then agree on one order.
        try (Cursor cursor = getReadableDatabase().query(
                "chat_messages", new String[]{"message_json", "status"}, "character_id = ?",
                new String[]{characterId}, null, null, "position ASC, message_id ASC")) {
            while (cursor.moveToNext()) {
                JSONObject message = new JSONObject(cursor.getString(0));
                message.put("storageStatus", cursor.getString(1));
                result.put(message);
            }
        }
        return result;
    }

    private JSONArray getChatRowByRow(String characterId) throws JSONException {
        List<String> messageIds = new ArrayList<>();
        List<String> statuses = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query(
                "chat_messages", new String[]{"message_id", "status"}, "character_id = ?",
                new String[]{characterId}, null, null, "position ASC, message_id ASC")) {
            while (cursor.moveToNext()) {
                messageIds.add(cursor.getString(0));
                statuses.add(cursor.getString(1));
            }
        }
        JSONArray result = new JSONArray();
        SQLiteStatement statement = getReadableDatabase().compileStatement(
                "SELECT message_json FROM chat_messages WHERE character_id = ? AND message_id = ?");
        try {
            for (int index = 0; index < messageIds.size(); index++) {
                statement.bindString(1, characterId);
                statement.bindString(2, messageIds.get(index));
                JSONObject message = new JSONObject(statement.simpleQueryForString());
                message.put("storageStatus", statuses.get(index));
                result.put(message);
            }
        } finally {
            statement.close();
        }
        return result;
    }

    void applyChatChanges(String characterId, JSONObject changes) throws JSONException {
        SQLiteDatabase database = getWritableDatabase();
        database.beginTransaction();
        try {
            JSONArray deletes = changes.optJSONArray("deletes");
            if (deletes != null) {
                for (int index = 0; index < deletes.length(); index++) {
                    database.delete("chat_messages", "character_id = ? AND message_id = ?", new String[]{characterId, deletes.getString(index)});
                }
            }
            JSONArray upserts = changes.optJSONArray("upserts");
            if (upserts != null) {
                for (int index = 0; index < upserts.length(); index++) {
                    JSONObject item = upserts.getJSONObject(index);
                    putMessage(database, characterId, item.getInt("position"), item.getJSONObject("message"));
                }
            }
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    void replaceChat(String characterId, JSONArray messages) throws JSONException {
        SQLiteDatabase database = getWritableDatabase();
        database.beginTransaction();
        try {
            database.delete("chat_messages", "character_id = ?", new String[]{characterId});
            for (int position = 0; position < messages.length(); position++) {
                putMessage(database, characterId, position, messages.getJSONObject(position));
            }
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    void deleteChat(String characterId) {
        getWritableDatabase().delete("chat_messages", "character_id = ?", new String[]{characterId});
    }

    /** Streamed reader for one scope's stored rows (recycle-bin snapshots). */
    interface RawRowConsumer {
        void accept(String raw);
    }

    /**
     * Storage-management B3: stream one chat scope's message_json payloads to
     * the consumer one row at a time. Same CursorWindow discipline as
     * getChatRowByRow — the cursor carries only ids, payloads travel through
     * simpleQueryForString, nothing concatenates.
     */
    void forEachChatRow(String characterId, RawRowConsumer consumer) {
        List<String[]> rowIds = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query(
                "chat_messages", new String[]{"message_id"}, "character_id = ?",
                new String[]{characterId}, null, null, "position ASC, message_id ASC")) {
            while (cursor.moveToNext()) {
                rowIds.add(new String[]{cursor.getString(0)});
            }
        }
        SQLiteStatement statement = getReadableDatabase().compileStatement(
                "SELECT message_json FROM chat_messages WHERE character_id = ? AND message_id = ?");
        try {
            for (int index = 0; index < rowIds.size(); index++) {
                String json;
                try {
                    statement.bindString(1, characterId);
                    statement.bindString(2, rowIds.get(index)[0]);
                    json = statement.simpleQueryForString();
                } catch (SQLiteDoneException deletedMidScan) {
                    continue;
                }
                if (json != null) consumer.accept(json);
            }
        } finally {
            statement.close();
        }
    }

    /**
     * Storage-management B3: snapshot write-back. The three calls bracket one
     * explicit transaction (begin → row-by-row inserts → end) so a whole
     * entry lands or nothing does; rows stream in from the payload file, so
     * peak memory stays at one row. Rows insert with CONFLICT_IGNORE — a
     * live row that already owns the primary key wins, and the caller learns
     * about the skip through the false return.
     */
    void beginSnapshotRestore() {
        getWritableDatabase().beginTransaction();
    }

    boolean restoreChatRow(String characterId, String messageJson, int position) throws JSONException {
        JSONObject message = new JSONObject(messageJson);
        String messageId = message.optString("id", "");
        if (messageId.isEmpty()) return false;
        ContentValues values = new ContentValues();
        values.put("character_id", characterId);
        values.put("message_id", messageId);
        values.put("position", position);
        values.put("status", message.optString("storageStatus", "final"));
        values.put("message_json", message.toString());
        values.put("updated_at", System.currentTimeMillis());
        return getWritableDatabase().insertWithOnConflict("chat_messages", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
    }

    boolean restoreKvRaw(String key, String json) {
        if (key == null || key.isEmpty() || json == null) return false;
        ContentValues values = new ContentValues();
        values.put("key", key);
        values.put("json", json);
        values.put("updated_at", System.currentTimeMillis());
        return getWritableDatabase().insertWithOnConflict("kv_store", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1;
    }

    void endSnapshotRestore(boolean success) {
        SQLiteDatabase database = getWritableDatabase();
        if (success) database.setTransactionSuccessful();
        database.endTransaction();
    }

    /**
     * Data-safety P1 (plan §5.4): read-only integrity audit for the
     * diagnostics export. One aggregate row per chat scope — total rows vs
     * distinct positions (rows &gt; positions means legacy collapsed data),
     * with character_id as the storage scope id the JS side joins against
     * the character/branch registry. Strictly a report: nothing mutates.
     */
    JSONArray chatAudit() throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT character_id, COUNT(*) AS messages, COUNT(DISTINCT position) AS positions, MAX(updated_at) AS latest_saved FROM chat_messages GROUP BY character_id", null)) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                row.put("characterId", cursor.getString(0));
                row.put("messages", cursor.getInt(1));
                row.put("positions", cursor.getInt(2));
                row.put("latestSaved", cursor.getLong(3));
                result.put(row);
            }
        }
        return result;
    }

    /**
     * Storage-management ledger (B1): one aggregate row per chat scope —
     * message count, payload bytes and last-write time. Bytes use
     * LENGTH(CAST(message_json AS BLOB)) because LENGTH on TEXT counts
     * characters, not bytes. Small columns only: this Cursor never carries a
     * payload column, so it cannot hit the CursorWindow limit (the red line
     * shared with chatAudit and forEachStoredValue).
     */
    JSONArray chatScopeStats() throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT character_id, COUNT(*) AS messages, SUM(LENGTH(CAST(message_json AS BLOB))) AS bytes, MAX(updated_at) AS latest_saved FROM chat_messages GROUP BY character_id", null)) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                row.put("scopeId", cursor.getString(0));
                row.put("messages", cursor.getInt(1));
                row.put("bytes", cursor.getLong(2));
                row.put("latestSaved", cursor.getLong(3));
                result.put(row);
            }
        }
        return result;
    }

    /**
     * Storage-management ledger (B1): one row per kv_store entry with its
     * payload byte size — the key and a length, never the json column itself,
     * so the Cursor carries no payload (CursorWindow red line).
     */
    JSONArray kvEntrySizes() throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT key, LENGTH(CAST(json AS BLOB)) AS bytes FROM kv_store ORDER BY key", null)) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                row.put("key", cursor.getString(0));
                row.put("bytes", cursor.getLong(1));
                result.put(row);
            }
        }
        return result;
    }

    /**
     * Storage-management ledger (B1): registered media totals as one
     * aggregate row (count + byte sum). Aggregate columns only.
     */
    JSONObject mediaTotals() throws JSONException {
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT COUNT(*) AS media_count, COALESCE(SUM(byte_size), 0) AS media_bytes FROM media", null)) {
            JSONObject row = new JSONObject();
            if (cursor.moveToFirst()) {
                row.put("count", cursor.getLong(0));
                row.put("bytes", cursor.getLong(1));
            } else {
                row.put("count", 0L);
                row.put("bytes", 0L);
            }
            return row;
        }
    }

    /**
     * Storage-management ledger (B1): bytes currently sitting on the SQLite
     * freelist (deleted pages waiting for reuse) — the database
     * fragmentation figure the cleanup card shows. PRAGMA reads only.
     */
    long freelistBytes() {
        long pageSize = pragmaLong("PRAGMA page_size");
        long freelistPages = pragmaLong("PRAGMA freelist_count");
        return pageSize * freelistPages;
    }

    private long pragmaLong(String pragma) {
        try (Cursor cursor = getReadableDatabase().rawQuery(pragma, null)) {
            return cursor.moveToFirst() ? cursor.getLong(0) : 0L;
        }
    }

    JSONArray getMemoryFragments(String characterId) throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().query(
                "memory_fragments", new String[]{"kind", "fragment_id", "fragment_json"},
                "character_id = ?", new String[]{characterId}, null, null, "kind ASC, fragment_id ASC")) {
            while (cursor.moveToNext()) {
                JSONObject fragment = new JSONObject(cursor.getString(2));
                fragment.put("_kind", cursor.getString(0));
                fragment.put("_fragmentId", cursor.getString(1));
                result.put(fragment);
            }
        }
        return result;
    }

    void applyMemoryFragments(String characterId, JSONObject changes) throws JSONException {
        SQLiteDatabase database = getWritableDatabase();
        database.beginTransaction();
        try {
            JSONArray deletes = changes.optJSONArray("deletes");
            if (deletes != null) {
                for (int index = 0; index < deletes.length(); index++) {
                    JSONObject item = deletes.getJSONObject(index);
                    database.delete(
                            "memory_fragments",
                            "character_id = ? AND kind = ? AND fragment_id = ?",
                            new String[]{characterId, item.getString("kind"), item.getString("id")}
                    );
                }
            }
            JSONArray upserts = changes.optJSONArray("upserts");
            if (upserts != null) {
                for (int index = 0; index < upserts.length(); index++) {
                    JSONObject item = upserts.getJSONObject(index);
                    String kind = item.getString("kind");
                    String fragmentId = item.getString("id");
                    JSONObject payload = item.optJSONObject("data");
                    if (payload == null) payload = item;
                    payload.put("_kind", kind);
                    payload.put("_fragmentId", fragmentId);
                    ContentValues values = new ContentValues();
                    values.put("character_id", characterId);
                    values.put("kind", kind);
                    values.put("fragment_id", fragmentId);
                    values.put("fragment_json", payload.toString());
                    values.put("updated_at", System.currentTimeMillis());
                    database.insertWithOnConflict("memory_fragments", null, values, SQLiteDatabase.CONFLICT_REPLACE);
                }
            }
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    void putMedia(String id, String relativePath, String mimeType, long byteSize, String sha256) {
        ContentValues values = new ContentValues();
        values.put("id", id);
        values.put("relative_path", relativePath);
        values.put("mime_type", mimeType);
        values.put("byte_size", byteSize);
        values.put("sha256", sha256);
        values.put("created_at", System.currentTimeMillis());
        getWritableDatabase().insertWithOnConflict("media", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    /**
     * Streams every stored payload — each kv_store json, then each
     * chat_messages message_json — to the predicate one row at a time.
     * The predicate returns true to keep scanning, false to stop early.
     *
     * Red line (P2-B): a single kv row or message row can exceed the 2MB
     * CursorWindow (the >1MB character JSON incident; image-bearing
     * messages), so the payload travels strictly through
     * SQLiteStatement.simpleQueryForString — the Cursors here carry only the
     * key/id columns, never a payload column, and group_concat is not used
     * anywhere (a concatenation of small rows is still one big cell).
     * Deliberately never concatenates across rows either: peak memory is
     * one row, not the whole store — the old full-store text build pushed
     * long-chat libraries past the 256MB app heap limit and crashed the
     * process (OutOfMemoryError escapes catch(Exception)) mid delete/clear
     * on the v3.5.0 crash reports.
     */
    void forEachStoredValue(java.util.function.Predicate<String> onValue) {
        List<String> keys = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query("kv_store", new String[]{"key"}, null, null, null, null, null)) {
            while (cursor.moveToNext()) keys.add(cursor.getString(0));
        }
        SQLiteStatement kvStatement = getReadableDatabase().compileStatement("SELECT json FROM kv_store WHERE key = ?");
        try {
            for (int index = 0; index < keys.size(); index++) {
                String json;
                try {
                    kvStatement.bindString(1, keys.get(index));
                    json = kvStatement.simpleQueryForString();
                } catch (SQLiteDoneException deletedMidScan) {
                    // The store changed while we scanned; a vanished key has
                    // no text to contribute.
                    continue;
                }
                if (json != null && !onValue.test(json)) return;
            }
        } finally {
            kvStatement.close();
        }
        List<String[]> messageIds = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query(
                "chat_messages", new String[]{"character_id", "message_id"}, null, null, null, null, null)) {
            while (cursor.moveToNext()) messageIds.add(new String[]{cursor.getString(0), cursor.getString(1)});
        }
        SQLiteStatement messageStatement = getReadableDatabase().compileStatement(
                "SELECT message_json FROM chat_messages WHERE character_id = ? AND message_id = ?");
        try {
            for (int index = 0; index < messageIds.size(); index++) {
                String json;
                try {
                    messageStatement.bindString(1, messageIds.get(index)[0]);
                    messageStatement.bindString(2, messageIds.get(index)[1]);
                    json = messageStatement.simpleQueryForString();
                } catch (SQLiteDoneException deletedMidScan) {
                    // Same as above: nothing to contribute.
                    continue;
                }
                if (json != null && !onValue.test(json)) return;
            }
        } finally {
            messageStatement.close();
        }
    }

    /**
     * Data-safety P2-D: every media registration with the columns the sweep
     * needs. Small scalar columns only — this Cursor never carries payload
     * rows, so it cannot hit the CursorWindow limit.
     */
    JSONArray listMediaRows() throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().query(
                "media", new String[]{"relative_path", "byte_size", "created_at"}, null, null, null, null, null)) {
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                row.put("relativePath", cursor.getString(0));
                row.put("byteSize", cursor.getLong(1));
                row.put("createdAt", cursor.getLong(2));
                result.put(row);
            }
        }
        return result;
    }

    /**
     * Data-safety P2-D: one transaction for the whole batch of sweep row
     * deletions (red line: the DB lands first, files are deleted only after
     * the commit — a crash in between leaves a rowless file that the next
     * sweep's disk branch idempotently reclaims).
     */
    void deleteMediaRows(List<String> relativePaths) {
        SQLiteDatabase database = getWritableDatabase();
        database.beginTransaction();
        try {
            for (int index = 0; index < relativePaths.size(); index++) {
                database.delete("media", "relative_path = ?", new String[]{relativePaths.get(index)});
            }
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    private void putMessage(SQLiteDatabase database, String characterId, int position, JSONObject message) throws JSONException {
        String messageId = message.optString("id", "");
        if (messageId.isEmpty()) throw new JSONException("Message id is required");
        ContentValues values = new ContentValues();
        values.put("character_id", characterId);
        values.put("message_id", messageId);
        values.put("position", position);
        values.put("status", message.optString("storageStatus", "final"));
        values.put("message_json", message.toString());
        values.put("updated_at", System.currentTimeMillis());
        database.insertWithOnConflict("chat_messages", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    void checkpoint() {
        getWritableDatabase().rawQuery("PRAGMA wal_checkpoint(FULL)", null).close();
    }

    boolean integrityCheck() {
        try (Cursor cursor = getReadableDatabase().rawQuery("PRAGMA quick_check", null)) {
            return cursor.moveToFirst() && "ok".equalsIgnoreCase(cursor.getString(0));
        }
    }
}
