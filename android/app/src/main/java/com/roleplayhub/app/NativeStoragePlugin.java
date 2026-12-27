package com.roleplayhub.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import androidx.core.content.FileProvider;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.HashMap;
import java.util.Map;
import java.util.ArrayList;
import java.util.List;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NativeStorage")
public class NativeStoragePlugin extends Plugin {
    private static final String KEY_ALIAS = "roleplay_hub_secure_config";
    private static final String SECRET_PREFERENCES = "roleplay_hub_secrets";
    private static final String MEDIA_DIRECTORY = "media";
    // Storage-management line (B3): deleted-content snapshots live here, one
    // payload file per entry plus an index.json. Sits beside media/ on
    // purpose — the backup zip packs only the database and media/, so the
    // bin is never carried into backups, and restoreBackup clears it.
    static final String RECYCLE_BIN_DIRECTORY = "recycle_bin";
    // Data-safety P2-D: files younger than this are never swept. The media row
    // lands before the containing save embeds the reference into the JSON
    // text, so a sweep racing a save must give that window time to close.
    private static final long MEDIA_SWEEP_GRACE_MS = 5 * 60 * 1000;
    // Files that live in media/ without a media row and whose reference
    // marker (not the name) is what gets persisted — see page-background.mjs.
    private static final java.util.Set<String> MEDIA_SWEEP_WHITELIST =
            new java.util.HashSet<>(java.util.Collections.singletonList("page-background.jpg"));
    private RoleplayDatabase database;

    @Override
    public void load() {
        database = new RoleplayDatabase(getContext());
    }

    @PluginMethod
    public void init(PluginCall call) {
        try {
            database.getWritableDatabase();
            if (!database.integrityCheck()) throw new IllegalStateException("SQLite integrity check failed");
            JSObject result = new JSObject();
            result.put("schemaVersion", RoleplayDatabase.DATABASE_VERSION);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to initialize native storage", error);
        }
    }

    @PluginMethod
    public void kvSet(PluginCall call) {
        String key = call.getString("key");
        String json = call.getString("json");
        if (key == null || json == null) { call.reject("key and json are required"); return; }
        try {
            database.putValue(key, json);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to save value", error);
        }
    }

    /**
     * Batched kv write inside one SQLite transaction: a multi-key save
     * (saveData persists ~14 keys at once) either lands completely or not at
     * all, instead of leaving a partially updated generation of keys when the
     * process dies mid-save. items = [{ key, json }, ...]
     */
    @PluginMethod
    public void kvSetMany(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items == null || items.length() == 0) { call.reject("items are required"); return; }
        try {
            database.putValues(items);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to save values", error);
        }
    }

    @PluginMethod
    public void kvGet(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        try {
            JSObject result = new JSObject();
            result.put("json", database.getValue(key));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read value", error);
        }
    }

    /**
     * Batched kv read in one bridge round-trip (data-safety P2-B): the
     * per-character load path reads the index and every card key with a
     * single call. keys = ["key", ...]; resolves { items: [{ key, json|null
     * }, ...] } in the caller's key order. Each key is read through its own
     * SQLiteStatement (simpleQueryForString) — the same CursorWindow bypass
     * as kvGet — so a missing key resolves as json=null instead of failing
     * the whole batch.
     */
    @PluginMethod
    public void kvGetMany(PluginCall call) {
        JSArray keys = call.getArray("keys");
        if (keys == null || keys.length() == 0) { call.reject("keys are required"); return; }
        try {
            List<String> keyList = new ArrayList<>();
            for (int index = 0; index < keys.length(); index++) {
                keyList.add(keys.getString(index));
            }
            JSObject result = new JSObject();
            result.put("items", database.getValues(keyList));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read values", error);
        }
    }

    @PluginMethod
    public void kvRemove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        try {
            database.removeValue(key);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to remove value", error);
        }
    }

    @PluginMethod
    public void readLastCrash(PluginCall call) {
        try {
            File file = new File(getContext().getFilesDir(), CrashFileWriter.FILE_NAME);
            if (!file.exists()) {
                call.resolve();
                return;
            }
            String content = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            JSObject result = new JSObject();
            result.put("crash", new JSObject(content));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read last crash", error);
        }
    }

    @PluginMethod
    public void clearLastCrash(PluginCall call) {
        try {
            File file = new File(getContext().getFilesDir(), CrashFileWriter.FILE_NAME);
            if (file.exists()) {
                file.delete();
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to clear last crash", error);
        }
    }

    /**
     * Reads the current plain-text clipboard contents.
     * Reading the clipboard requires no runtime permission on Android;
     * on Android 13+ the system shows a standard "pasted from clipboard" toast.
     */
    @PluginMethod
    public void clipboardRead(PluginCall call) {
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null || !clipboard.hasPrimaryClip() || clipboard.getPrimaryClipDescription() == null
                    || !clipboard.getPrimaryClipDescription().hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN)) {
                JSObject empty = new JSObject();
                empty.put("text", "");
                call.resolve(empty);
                return;
            }
            ClipData.Item item = clipboard.getPrimaryClip().getItemAt(0);
            CharSequence text = item != null ? item.coerceToText(getContext()) : null;
            JSObject result = new JSObject();
            result.put("text", text != null ? text.toString() : "");
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read clipboard", error);
        }
    }

    /**
     * Writes plain text to the system clipboard.
     * Writing the clipboard requires no runtime permission on Android.
     */
    @PluginMethod
    public void clipboardWrite(PluginCall call) {
        String text = call.getString("text");
        if (text == null) { call.reject("text is required"); return; }
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) throw new IOException("Clipboard unavailable");
            clipboard.setPrimaryClip(ClipData.newPlainText("RoleplayHub", text));
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to write clipboard", error);
        }
    }
    @PluginMethod
    public void chatGet(PluginCall call) {
        String characterId = call.getString("characterId");
        if (characterId == null) { call.reject("characterId is required"); return; }
        try {
            JSObject result = new JSObject();
            result.put("json", database.getChat(characterId).toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to load chat", error);
        }
    }

    @PluginMethod
    public void chatApply(PluginCall call) {
        String characterId = call.getString("characterId");
        String changesJson = call.getString("changesJson");
        if (characterId == null || changesJson == null) { call.reject("characterId and changesJson are required"); return; }
        try {
            database.applyChatChanges(characterId, new JSONObject(changesJson));
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to update chat", error);
        }
    }

    @PluginMethod
    public void chatReplace(PluginCall call) {
        String characterId = call.getString("characterId");
        String messagesJson = call.getString("messagesJson");
        if (characterId == null || messagesJson == null) { call.reject("characterId and messagesJson are required"); return; }
        try {
            database.replaceChat(characterId, new JSONArray(messagesJson));
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to replace chat", error);
        }
    }

    @PluginMethod
    public void chatDelete(PluginCall call) {
        String characterId = call.getString("characterId");
        if (characterId == null) { call.reject("characterId is required"); return; }
        try {
            database.deleteChat(characterId);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to delete chat", error);
        }
    }

    @PluginMethod
    public void chatAudit(PluginCall call) {
        // Read-only integrity report for the diagnostics export (no args, no
        // mutation) — see RoleplayDatabase.chatAudit.
        try {
            JSObject result = new JSObject();
            result.put("json", database.chatAudit().toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to audit chat", error);
        }
    }

    @PluginMethod
    public void memoryList(PluginCall call) {
        String characterId = call.getString("characterId");
        if (characterId == null) { call.reject("characterId is required"); return; }
        try {
            JSObject result = new JSObject();
            result.put("json", database.getMemoryFragments(characterId).toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to load memory fragments", error);
        }
    }

    @PluginMethod
    public void memoryApply(PluginCall call) {
        String characterId = call.getString("characterId");
        String changesJson = call.getString("changesJson");
        if (characterId == null || changesJson == null) {
            call.reject("characterId and changesJson are required");
            return;
        }
        try {
            database.applyMemoryFragments(characterId, new JSONObject(changesJson));
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to update memory fragments", error);
        }
    }

    @PluginMethod
    public void secretSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) { call.reject("key and value are required"); return; }
        try {
            // commit() (not apply()): secrets are tiny and plugin calls run off
            // the UI thread, so a synchronous write guarantees the value is on
            // disk even if the process dies right after the call resolves.
            getSecretPreferences().edit().putString(key, encrypt(value)).commit();
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to save secret", error);
        }
    }

    @PluginMethod
    public void secretGet(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        try {
            String encrypted = getSecretPreferences().getString(key, null);
            JSObject result = new JSObject();
            result.put("value", encrypted == null ? null : decrypt(encrypted));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to read secret", error);
        }
    }

    @PluginMethod
    public void secretRemove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("key is required"); return; }
        getSecretPreferences().edit().remove(key).commit();
        call.resolve();
    }

    @PluginMethod
    public void mediaWriteDataUrl(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String preferredName = call.getString("preferredName", "");
        if (preferredName == null || preferredName.trim().isEmpty()) {
            preferredName = call.getString("fileName", "");
        }
        if (dataUrl == null || !dataUrl.startsWith("data:")) { call.reject("A data URL is required"); return; }
        try {
            int comma = dataUrl.indexOf(',');
            if (comma < 0) throw new IllegalArgumentException("Invalid data URL");
            String header = dataUrl.substring(5, comma);
            String mimeType = header.split(";")[0];
            byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            String extension = extensionForMime(mimeType);
            String safeName = sanitizeFileName(preferredName);
            if (safeName.isEmpty()) safeName = UUID.randomUUID().toString();
            if (!safeName.toLowerCase(Locale.ROOT).endsWith(extension)) safeName += extension;
            File mediaDirectory = getMediaDirectory();
            File target = uniqueFile(mediaDirectory, safeName);
            // Atomic write (temp file + fsync + rename): a process kill mid-write
            // can no longer leave a half-written file at the final name. The DB
            // row is only inserted afterwards, so it never references a torn file.
            File temp = new File(mediaDirectory, target.getName() + ".tmp");
            try (FileOutputStream fileOutput = new FileOutputStream(temp);
                 OutputStream output = new BufferedOutputStream(fileOutput)) {
                output.write(bytes);
                output.flush();
                fileOutput.getFD().sync();
            }
            if (!temp.renameTo(target)) {
                // Rename across the same directory should not fail, but fall
                // back to a direct write so the operation still completes.
                try (OutputStream output = new BufferedOutputStream(new FileOutputStream(target))) {
                    output.write(bytes);
                }
                temp.delete();
            }
            String checksum = sha256(target);
            database.putMedia(
                    UUID.randomUUID().toString(),
                    MEDIA_DIRECTORY + "/" + target.getName(),
                    mimeType,
                    bytes.length,
                    checksum
            );
            JSObject result = new JSObject();
            result.put("uri", Uri.fromFile(target).toString());
            result.put("size", bytes.length);
            result.put("sha256", checksum);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to save media", error);
        }
    }

    /**
     * Data-safety P2-D: mark-and-sweep for unreferenced media. A file dies
     * only when its NAME appears NOWHERE in the full storage text (every
     * kv_store json + every chat_messages message_json — built per row through
     * simpleQueryForString, never a payload Cursor) and it is not the
     * whitelisted page-background.jpg, which lives in media/ without a media
     * row by design. Files written moments ago are skipped (grace window):
     * mediaWriteDataUrl registers the row before the containing save embeds
     * the reference into the JSON text, so a snapshot in between must not read
     * as "unreferenced". dryRun returns counters only — file names never
     * cross the bridge (zero-plaintext red line).
     */
    @PluginMethod
    public void mediaSweep(PluginCall call) {
        boolean dryRun = call.getBoolean("dryRun", false);
        // Throwable, not Exception: an escaping Error (the full-store OOM
        // class behind the v3.5.0 delete/clear crash reports) must reject
        // the promise, never reach the default uncaught handler — that
        // handler writes a fatal crash record and the process exits to the
        // launcher mid operation.
        try {
            JSONArray rows = database.listMediaRows();
            long graceCutoff = System.currentTimeMillis() - MEDIA_SWEEP_GRACE_MS;
            File mediaDirectory = getMediaDirectory();

            // Phase 1 — collect candidate names that pass the grace window
            // and the whitelist. Row paths and disk files go into one
            // pending-name set (the reference check is per bare name, same
            // as the previous storage-text indexOf semantics).
            java.util.Set<String> registeredPaths = new java.util.HashSet<>();
            java.util.Set<String> pendingNames = new java.util.HashSet<>();
            List<String> rowCandidatePaths = new ArrayList<>();
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.getJSONObject(index);
                String relativePath = row.getString("relativePath");
                registeredPaths.add(relativePath);
                if (row.getLong("createdAt") > graceCutoff) continue;
                if (MEDIA_SWEEP_WHITELIST.contains(mediaBaseName(relativePath))) continue;
                pendingNames.add(mediaBaseName(relativePath));
                rowCandidatePaths.add(relativePath);
            }

            List<File> diskFiles = new ArrayList<>();
            collectMediaFiles(mediaDirectory, diskFiles);
            int unregisteredCount = 0;
            List<File> fileCandidates = new ArrayList<>();
            for (File file : diskFiles) {
                String relativePath = MEDIA_DIRECTORY + "/" + relativeMediaPath(mediaDirectory, file);
                if (registeredPaths.contains(relativePath)) continue;
                unregisteredCount++;
                if (MEDIA_SWEEP_WHITELIST.contains(file.getName())) continue;
                if (file.lastModified() > graceCutoff) continue;
                pendingNames.add(file.getName());
                fileCandidates.add(file);
            }

            // Phase 2 — one streamed pass over every stored value; a stored
            // mention claims the candidate name (referenced ⇒ never
            // deleted). Values stream one row at a time (forEachStoredValue)
            // — the old full-store text concatenation OOMed the 256MB app
            // heap on long-chat libraries and killed the process mid
            // delete/clear (the v3.5.0 crash reports).
            // Storage-management B3: entries in the recycle bin keep their
            // media alive — held names are treated as referenced before the
            // streamed pass so a swept-but-binned character's avatar
            // survives until the entry is purged or expires.
            try {
                pendingNames.removeAll(recycleBin().heldMediaNames());
            } catch (Exception error) {
                // A torn index must never turn the sweep more aggressive.
            }
            if (!pendingNames.isEmpty()) {
                database.forEachStoredValue(value -> {
                    java.util.Iterator<String> names = pendingNames.iterator();
                    while (names.hasNext()) {
                        if (value.contains(names.next())) names.remove();
                    }
                    return !pendingNames.isEmpty(); // stop early once all names are referenced
                });
            }

            // Phase 3 — whatever stayed unclaimed is an orphan.
            List<String> orphanRowPaths = new ArrayList<>();
            for (String relativePath : rowCandidatePaths) {
                if (pendingNames.contains(mediaBaseName(relativePath))) orphanRowPaths.add(relativePath);
            }
            List<File> orphanFiles = new ArrayList<>();
            for (File file : fileCandidates) {
                if (pendingNames.contains(file.getName())) orphanFiles.add(file);
            }

            int orphanCount = orphanRowPaths.size() + orphanFiles.size();
            long freedBytes = 0;
            if (!dryRun) {
                // Red line: the DB transaction commits FIRST, files go after —
                // a crash in between leaves a rowless file that the next
                // sweep idempotently reclaims through the disk branch.
                if (!orphanRowPaths.isEmpty()) database.deleteMediaRows(orphanRowPaths);
                for (String relativePath : orphanRowPaths) {
                    freedBytes += deleteMediaFileByRelativePath(mediaDirectory, relativePath);
                }
                for (File file : orphanFiles) {
                    long length = file.length();
                    if (file.delete()) freedBytes += length;
                }
            } else {
                for (String relativePath : orphanRowPaths) {
                    freedBytes += mediaFileSizeByRelativePath(mediaDirectory, relativePath);
                }
                for (File file : orphanFiles) {
                    freedBytes += file.length();
                }
            }

            JSObject result = new JSObject();
            result.put("scanned", rows.length() + unregisteredCount);
            result.put("orphanCount", orphanCount);
            result.put("freedBytes", freedBytes);
            result.put("dryRun", dryRun);
            call.resolve(result);
        } catch (Throwable error) {
            // reject(String, Throwable) does not exist — wrap non-Exception
            // errors so the message still reaches the JS side.
            Exception exception = error instanceof Exception ? (Exception) error : new Exception(error);
            call.reject("Unable to sweep media", exception);
        }
    }

    /**
     * Storage-management ledger (B1): one read-only aggregate for the storage
     * page — chat scope sizes, kv entry sizes, media / database / cache /
     * recycle-bin footprints. Numbers and ids only, zero payload text crosses
     * the bridge (the same zero-plaintext rule as mediaSweep). The heavy SQL
     * lives in RoleplayDatabase under the CursorWindow red line (aggregate
     * columns only, LENGTH(CAST(... AS BLOB)) for byte sizes).
     */
    @PluginMethod
    public void storageStats(PluginCall call) {
        // Throwable, not Exception — an escaping Error must reject the
        // promise, never reach the uncaught handler (mediaSweep's lesson).
        try {
            org.json.JSONObject result = new org.json.JSONObject();
            result.put("chatScopes", database.chatScopeStats());
            result.put("kvEntries", database.kvEntrySizes());

            org.json.JSONObject totals = database.mediaTotals();
            org.json.JSONObject media = new org.json.JSONObject();
            media.put("registeredCount", totals.getLong("count"));
            media.put("registeredBytes", totals.getLong("bytes"));
            media.put("fileBytes", directoryBytes(getMediaDirectory()));
            result.put("media", media);

            File databaseFile = getContext().getDatabasePath(RoleplayDatabase.DATABASE_NAME);
            org.json.JSONObject databaseInfo = new org.json.JSONObject();
            databaseInfo.put("dbBytes", databaseFile.isFile() ? databaseFile.length() : 0L);
            databaseInfo.put("walBytes", fileBytes(new File(databaseFile.getPath() + "-wal")));
            databaseInfo.put("freelistBytes", database.freelistBytes());
            result.put("database", databaseInfo);

            result.put("cache", directoryFootprint(getContext().getCacheDir()));
            result.put("recycle", recycleFootprint());

            JSObject jsResult = new JSObject();
            jsResult.put("json", result.toString());
            call.resolve(jsResult);
        } catch (Throwable error) {
            Exception exception = error instanceof Exception ? (Exception) error : new Exception(error);
            call.reject("Unable to compute storage stats", exception);
        }
    }

    /**
     * Storage-management ledger (B1): free and total bytes of the volume
     * holding the app's private storage, for the page's device bar.
     */
    @PluginMethod
    public void deviceStorage(PluginCall call) {
        try {
            android.os.StatFs stat = new android.os.StatFs(getContext().getFilesDir().getPath());
            JSObject result = new JSObject();
            result.put("availableBytes", stat.getAvailableBytes());
            result.put("totalBytes", stat.getTotalBytes());
            call.resolve(result);
        } catch (Throwable error) {
            Exception exception = error instanceof Exception ? (Exception) error : new Exception(error);
            call.reject("Unable to read device storage", exception);
        }
    }

    /**
     * Recycle-bin footprint for the ledger: the index's entry count and the
     * byte figure the page shows in the bin category (payload files + the
     * media the held entries claim — those bytes leave the media category so
     * nothing is counted twice).
     */
    private org.json.JSONObject recycleFootprint() throws org.json.JSONException {
        File directory = new File(getContext().getFilesDir(), RECYCLE_BIN_DIRECTORY);
        org.json.JSONObject recycle = new org.json.JSONObject();
        long payloadBytes = 0;
        long heldBytes = 0;
        int entries = 0;
        try {
            RecycleBin bin = recycleBin();
            org.json.JSONArray items = bin.list();
            entries = items.length();
            for (int index = 0; index < entries; index++) {
                org.json.JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                payloadBytes += item.optLong("payloadBytes");
                heldBytes += item.optLong("heldBytes");
            }
        } catch (Exception error) {
            // A torn index must not break the whole ledger: fall back to the
            // raw directory walk (B1 behaviour) so the page still shows a size.
            payloadBytes = directoryBytes(directory);
        }
        recycle.put("entries", entries);
        recycle.put("bytes", payloadBytes + heldBytes);
        recycle.put("heldBytes", heldBytes);
        return recycle;
    }

    /** A bin bound to the CURRENT database (restore swaps the instance). */
    private RecycleBin recycleBin() {
        return new RecycleBin(getContext().getFilesDir(), database);
    }

    // ---- recycle bin bridge (storage-management B3) ----
    // The delete-then-restore contract: recyclePut snapshots BEFORE the
    // authoritative delete flow runs; confirm/discard resolve the pending
    // state; restore writes back insert-or-ignore in one transaction. Titles
    // are user data for the UI and never logged.

    @PluginMethod
    public void recycleList(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("json", recycleBin().list().toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to list the recycle bin", error);
        }
    }

    @PluginMethod
    public void recyclePut(PluginCall call) {
        String id = call.getString("id");
        String kind = call.getString("kind");
        if (id == null || kind == null) { call.reject("id and kind are required"); return; }
        try {
            List<String> scopes = stringList(call.getArray("scopes"));
            List<String> keys = stringList(call.getArray("keys"));
            RecycleBin.PutResult put = recycleBin().put(
                    id, kind,
                    call.getString("title"),
                    call.getString("locator"),
                    call.getString("head"),
                    scopes, keys
            );
            JSObject result = new JSObject();
            result.put("payloadBytes", put.payloadBytes);
            result.put("heldMediaCount", put.heldMediaCount);
            result.put("copiedRows", put.copiedRows);
            result.put("copiedKeys", put.copiedKeys);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to snapshot into the recycle bin", error);
        }
    }

    @PluginMethod
    public void recycleConfirm(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id is required"); return; }
        try {
            recycleBin().confirm(id);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to confirm the recycle entry", error);
        }
    }

    @PluginMethod
    public void recycleDiscard(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id is required"); return; }
        try {
            recycleBin().discard(id);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to discard the recycle entry", error);
        }
    }

    @PluginMethod
    public void recycleRestore(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id is required"); return; }
        try {
            RecycleBin.RestoreResult restore = recycleBin().restore(id);
            JSObject result = new JSObject();
            result.put("kind", restore.kind);
            result.put("restoredRows", restore.restoredRows);
            result.put("skippedRows", restore.skippedRows);
            if (restore.headRaw != null) result.put("head", restore.headRaw);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to restore the recycle entry", error);
        }
    }

    @PluginMethod
    public void recyclePurge(PluginCall call) {
        try {
            boolean all = call.getBoolean("all", false);
            java.util.Set<String> ids = new java.util.HashSet<>(stringList(call.getArray("ids")));
            long[] purged = recycleBin().purge(ids, all);
            JSObject result = new JSObject();
            result.put("count", purged[0]);
            result.put("freedBytes", purged[1]);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to purge the recycle entries", error);
        }
    }

    @PluginMethod
    public void recycleExpire(PluginCall call) {
        try {
            long[] expired = recycleBin().expire();
            JSObject result = new JSObject();
            result.put("expired", expired[0]);
            result.put("discardedPending", expired[1]);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to expire the recycle entries", error);
        }
    }

    private static List<String> stringList(org.json.JSONArray array) {
        List<String> out = new ArrayList<>();
        if (array == null) return out;
        for (int index = 0; index < array.length(); index++) {
            String value = array.optString(index, null);
            if (value != null) out.add(value);
        }
        return out;
    }

    /** { bytes, files } for a directory tree; missing directory = zeros. */
    private org.json.JSONObject directoryFootprint(File directory) throws org.json.JSONException {
        org.json.JSONObject footprint = new org.json.JSONObject();
        footprint.put("bytes", directoryBytes(directory));
        footprint.put("files", fileCount(directory));
        return footprint;
    }

    private static long directoryBytes(File directory) {
        List<File> files = new ArrayList<>();
        collectMediaFiles(directory, files);
        long total = 0;
        for (File file : files) total += file.length();
        return total;
    }

    private static int fileCount(File directory) {
        List<File> files = new ArrayList<>();
        collectMediaFiles(directory, files);
        return files.size();
    }

    private static long fileBytes(File file) {
        return file.isFile() ? file.length() : 0L;
    }

    private static String mediaBaseName(String relativePath) {
        String path = relativePath == null ? "" : relativePath;
        int slash = path.lastIndexOf('/');
        return slash >= 0 ? path.substring(slash + 1) : path;
    }

    private static void collectMediaFiles(File directory, List<File> output) {
        File[] children = directory.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.isDirectory()) collectMediaFiles(child, output);
            else output.add(child);
        }
    }

    private static String relativeMediaPath(File mediaDirectory, File file) {
        String directoryPath = mediaDirectory.getPath().replace('\\', '/');
        String filePath = file.getPath().replace('\\', '/');
        if (!filePath.startsWith(directoryPath + "/")) return file.getName();
        return filePath.substring(directoryPath.length() + 1);
    }

    private long mediaFileSizeByRelativePath(File mediaDirectory, String relativePath) {
        File file = mediaFileForRelativePath(mediaDirectory, relativePath);
        return file.isFile() ? file.length() : 0;
    }

    private long deleteMediaFileByRelativePath(File mediaDirectory, String relativePath) {
        File file = mediaFileForRelativePath(mediaDirectory, relativePath);
        long length = file.isFile() ? file.length() : 0;
        return file.delete() ? length : 0;
    }

    private static File mediaFileForRelativePath(File mediaDirectory, String relativePath) {
        // relative_path values are produced by mediaWriteDataUrl ("media/" +
        // sanitized single-segment name); only the suffix after "media/" is
        // user-controlled, and sanitizeFileName already strips separators —
        // but resolve defensively: refuse to walk outside the media directory.
        String suffix = relativePath.startsWith(MEDIA_DIRECTORY + "/")
                ? relativePath.substring(MEDIA_DIRECTORY.length() + 1)
                : mediaBaseName(relativePath);
        File file = new File(mediaDirectory, suffix);
        try {
            if (!file.getCanonicalPath().startsWith(mediaDirectory.getCanonicalPath() + File.separator)
                    && !file.getCanonicalPath().equals(mediaDirectory.getCanonicalPath())) {
                return new File(mediaDirectory, mediaBaseName(relativePath));
            }
        } catch (IOException ignored) {
            return new File(mediaDirectory, mediaBaseName(relativePath));
        }
        return file;
    }

    @PluginMethod
    public void exportFile(PluginCall call) {
        String fileName = sanitizeExportFileName(call.getString("fileName", "roleplay-hub-export"));
        String mimeType = normalizeExportMimeType(call.getString("mimeType", "application/octet-stream"));
        String data = call.getString("data");
        if (data == null) { call.reject("data is required"); return; }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, fileName);
        startActivityForResult(call, intent, "exportFileResult");
    }

    @ActivityCallback
    private void exportFileResult(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        JSObject result = new JSObject();
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null || activityResult.getData().getData() == null) {
            result.put("saved", false);
            call.resolve(result);
            return;
        }

        Uri uri = activityResult.getData().getData();
        try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (output == null) throw new IOException("Unable to open export destination");
            output.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
            output.flush();
            result.put("saved", true);
            result.put("uri", uri.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to export file", error);
        }
    }

    private final Map<String, PendingExport> pendingExports = new HashMap<>();

    private static class PendingExport {
        final OutputStream output;
        final Uri uri;
        PendingExport(OutputStream output, Uri uri) {
            this.output = output;
            this.uri = uri;
        }
    }

    // Chunked export: keeps the system create-document picker open across multiple
    // bridge calls so large files are streamed in bounded chunks instead of being
    // base64-encoded in full. This avoids extra memory spikes for very large
    // avatars or chat exports.
    @PluginMethod
    public void exportFileStart(PluginCall call) {
        String fileName = sanitizeExportFileName(call.getString("fileName", "roleplay-hub-export"));
        String mimeType = normalizeExportMimeType(call.getString("mimeType", "application/octet-stream"));
        String sessionId = call.getString("sessionId");
        if (sessionId == null || sessionId.isEmpty()) { call.reject("sessionId is required"); return; }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, fileName);
        startActivityForResult(call, intent, "exportFileStartResult");
    }

    @ActivityCallback
    private void exportFileStartResult(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        JSObject result = new JSObject();
        String sessionId = call.getString("sessionId");
        if (sessionId == null || sessionId.isEmpty()) { call.reject("sessionId is required"); return; }
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null || activityResult.getData().getData() == null) {
            result.put("ready", false);
            call.resolve(result);
            return;
        }
        Uri uri = activityResult.getData().getData();
        try {
            OutputStream output = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (output == null) throw new IOException("Unable to open export destination");
            pendingExports.put(sessionId, new PendingExport(output, uri));
            result.put("ready", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to export file", error);
        }
    }

    @PluginMethod
    public void exportFileWrite(PluginCall call) {
        String sessionId = call.getString("sessionId");
        PendingExport pending = sessionId == null ? null : pendingExports.get(sessionId);
        if (pending == null) { call.reject("No active export session"); return; }
        String chunk = call.getString("chunk");
        if (chunk == null) { call.reject("chunk is required"); return; }
        try {
            pending.output.write(Base64.decode(chunk, Base64.DEFAULT));
            pending.output.flush();
            call.resolve();
        } catch (Exception error) {
            abortPendingExport(sessionId);
            call.reject("Unable to write export chunk", error);
        }
    }

    @PluginMethod
    public void exportFileEnd(PluginCall call) {
        String sessionId = call.getString("sessionId");
        PendingExport pending = sessionId == null ? null : pendingExports.remove(sessionId);
        if (pending == null) { call.reject("No active export session"); return; }
        try {
            pending.output.flush();
            pending.output.close();
            JSObject result = new JSObject();
            result.put("saved", true);
            result.put("uri", pending.uri.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to finish export", error);
        }
    }

    private void abortPendingExport(String sessionId) {
        PendingExport pending = sessionId == null ? null : pendingExports.remove(sessionId);
        if (pending == null) return;
        try {
            pending.output.flush();
            pending.output.close();
        } catch (IOException ignored) {
        }
    }

    @PluginMethod
    public void exportBackup(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/zip");
        String timestamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
        intent.putExtra(Intent.EXTRA_TITLE, "roleplay-hub-" + timestamp + ".rphub-backup.zip");
        startActivityForResult(call, intent, "exportBackupResult");
    }

    @ActivityCallback
    private void exportBackupResult(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null || activityResult.getData().getData() == null) {
            call.reject("Backup cancelled");
            return;
        }
        Uri uri = activityResult.getData().getData();
        try (OutputStream output = getContext().getContentResolver().openOutputStream(uri)) {
            if (output == null) throw new IOException("Unable to open backup destination");
            createBackup(output);
            JSObject result = new JSObject();
            result.put("uri", uri.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to create backup", error);
        }
    }

    @PluginMethod
    public void restoreBackup(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "restoreBackupResult");
    }

    @ActivityCallback
    private void restoreBackupResult(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null || activityResult.getData().getData() == null) {
            call.reject("Restore cancelled");
            return;
        }
        try (InputStream input = getContext().getContentResolver().openInputStream(activityResult.getData().getData())) {
            if (input == null) throw new IOException("Unable to open backup");
            restoreFromBackup(input);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to restore backup", error);
        }
    }

    private SharedPreferences getSecretPreferences() {
        return getContext().getSharedPreferences(SECRET_PREFERENCES, Context.MODE_PRIVATE);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        KeyStore.Entry existing = keyStore.getEntry(KEY_ALIAS, null);
        if (existing instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) existing).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }

    private String encrypt(String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
    }

    private String decrypt(String value) throws Exception {
        String[] parts = value.split(":", 2);
        if (parts.length != 2) throw new IllegalArgumentException("Invalid encrypted secret");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    private File getMediaDirectory() throws IOException {
        File directory = new File(getContext().getFilesDir(), MEDIA_DIRECTORY);
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("Unable to create media directory");
        return directory;
    }

    private void createBackup(OutputStream destination) throws Exception {
        database.checkpoint();
        File databaseFile = getContext().getDatabasePath(RoleplayDatabase.DATABASE_NAME);
        JSONObject hashes = new JSONObject();
        try (ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(destination))) {
            hashes.put("database/" + RoleplayDatabase.DATABASE_NAME, addFileToZip(zip, databaseFile, "database/" + RoleplayDatabase.DATABASE_NAME));
            File mediaDirectory = getMediaDirectory();
            addDirectoryToZip(zip, mediaDirectory, "media", hashes);
            JSONObject manifest = new JSONObject();
            manifest.put("format", "roleplay-hub-backup");
            manifest.put("formatVersion", 1);
            manifest.put("databaseVersion", RoleplayDatabase.DATABASE_VERSION);
            manifest.put("createdAt", System.currentTimeMillis());
            manifest.put("device", Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME));
            manifest.put("hashes", hashes);
            byte[] manifestBytes = manifest.toString(2).getBytes(StandardCharsets.UTF_8);
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write(manifestBytes);
            zip.closeEntry();
        }
    }

    private String addFileToZip(ZipOutputStream zip, File source, String entryName) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        zip.putNextEntry(new ZipEntry(entryName));
        try (InputStream input = new BufferedInputStream(new FileInputStream(source))) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) >= 0) {
                if (count == 0) continue;
                zip.write(buffer, 0, count);
                digest.update(buffer, 0, count);
            }
        }
        zip.closeEntry();
        return toHex(digest.digest());
    }

    private void addDirectoryToZip(ZipOutputStream zip, File directory, String prefix, JSONObject hashes) throws Exception {
        File[] children = directory.listFiles();
        if (children == null) return;
        for (File child : children) {
            String name = prefix + "/" + child.getName();
            if (child.isDirectory()) addDirectoryToZip(zip, child, name, hashes);
            else hashes.put(name, addFileToZip(zip, child, name));
        }
    }

    private void restoreFromBackup(InputStream source) throws Exception {
        File restoreRoot = new File(getContext().getCacheDir(), "restore-" + UUID.randomUUID());
        if (!restoreRoot.mkdirs()) throw new IOException("Unable to create restore directory");
        try {
            extractBackup(source, restoreRoot);
            File manifestFile = new File(restoreRoot, "manifest.json");
            File restoredDatabase = new File(restoreRoot, "database/" + RoleplayDatabase.DATABASE_NAME);
            if (!manifestFile.isFile() || !restoredDatabase.isFile()) throw new IOException("Backup is incomplete");
            JSONObject manifest = new JSONObject(new String(Files.readAllBytes(manifestFile.toPath()), StandardCharsets.UTF_8));
            if (!"roleplay-hub-backup".equals(manifest.optString("format"))) throw new IOException("Unsupported backup format");
            if (manifest.optInt("databaseVersion", 0) > RoleplayDatabase.DATABASE_VERSION) throw new IOException("Backup requires a newer app version");
            verifyHashes(restoreRoot, manifest.getJSONObject("hashes"));
            SQLiteDatabase checkDatabase = SQLiteDatabase.openDatabase(restoredDatabase.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
            try (Cursor cursor = checkDatabase.rawQuery("PRAGMA quick_check", null)) {
                if (!cursor.moveToFirst() || !"ok".equalsIgnoreCase(cursor.getString(0))) throw new IOException("Backup database failed integrity check");
            } finally {
                checkDatabase.close();
            }
            installRestoredData(restoreRoot, restoredDatabase);
        } finally {
            deleteRecursively(restoreRoot);
        }
    }

    private void extractBackup(InputStream source, File root) throws IOException {
        String rootPath = root.getCanonicalPath() + File.separator;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(source))) {
            ZipEntry entry;
            byte[] buffer = new byte[64 * 1024];
            while ((entry = zip.getNextEntry()) != null) {
                File target = new File(root, entry.getName());
                if (!target.getCanonicalPath().startsWith(rootPath)) throw new IOException("Unsafe backup path");
                if (entry.isDirectory()) {
                    if (!target.exists() && !target.mkdirs()) throw new IOException("Unable to create restore directory");
                } else {
                    File parent = target.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("Unable to create restore directory");
                    try (OutputStream output = new BufferedOutputStream(new FileOutputStream(target))) {
                        int count;
                        while ((count = zip.read(buffer)) >= 0) {
                            if (count > 0) output.write(buffer, 0, count);
                        }
                    }
                }
                zip.closeEntry();
            }
        }
    }

    private void verifyHashes(File root, JSONObject hashes) throws Exception {
        Iterator<String> keys = hashes.keys();
        while (keys.hasNext()) {
            String entry = keys.next();
            File file = new File(root, entry);
            if (!file.isFile() || !hashes.getString(entry).equals(sha256(file))) throw new IOException("Backup checksum failed: " + entry);
        }
    }

    private void installRestoredData(File restoreRoot, File restoredDatabase) throws Exception {
        File liveDatabase = getContext().getDatabasePath(RoleplayDatabase.DATABASE_NAME);
        File liveMedia = new File(getContext().getFilesDir(), MEDIA_DIRECTORY);
        File restoredMedia = new File(restoreRoot, MEDIA_DIRECTORY);
        File stagedDatabase = new File(liveDatabase.getParentFile(), RoleplayDatabase.DATABASE_NAME + ".restore");
        File stagedMedia = new File(getContext().getFilesDir(), MEDIA_DIRECTORY + ".restore");
        File previousMedia = new File(getContext().getFilesDir(), MEDIA_DIRECTORY + ".previous");
        File rollbackRoot = new File(getContext().getCacheDir(), "rollback-" + UUID.randomUUID());
        deleteRecursively(stagedDatabase);
        deleteRecursively(stagedMedia);
        deleteRecursively(previousMedia);
        copyFile(restoredDatabase, stagedDatabase);
        if (restoredMedia.exists()) copyDirectory(restoredMedia, stagedMedia);
        else if (!stagedMedia.mkdirs()) throw new IOException("Unable to stage restored media");
        if (!rollbackRoot.mkdirs()) throw new IOException("Unable to create rollback directory");
        database.close();
        try {
            if (liveDatabase.exists()) copyFile(liveDatabase, new File(rollbackRoot, RoleplayDatabase.DATABASE_NAME));
            if (liveMedia.exists()) copyDirectory(liveMedia, new File(rollbackRoot, MEDIA_DIRECTORY));
            removeDatabaseSidecars(liveDatabase);
            moveReplacing(stagedDatabase, liveDatabase);
            if (liveMedia.exists()) moveReplacing(liveMedia, previousMedia);
            moveReplacing(stagedMedia, liveMedia);
            database = new RoleplayDatabase(getContext());
            if (!database.integrityCheck()) throw new IOException("Restored database failed integrity check");
            clearSecretsAfterRestore();
            // Storage-management B3: restored backups never carry the bin
            // (the zip packs database + media only) and the pre-restore bin
            // describes pre-restore content — drop it wholesale.
            recycleBin().clearAll();
            deleteRecursively(previousMedia);
            deleteRecursively(rollbackRoot);
        } catch (Exception error) {
            database.close();
            File rollbackDatabase = new File(rollbackRoot, RoleplayDatabase.DATABASE_NAME);
            if (rollbackDatabase.exists()) copyFile(rollbackDatabase, liveDatabase);
            deleteRecursively(liveMedia);
            File rollbackMedia = new File(rollbackRoot, MEDIA_DIRECTORY);
            if (rollbackMedia.exists()) copyDirectory(rollbackMedia, liveMedia);
            database = new RoleplayDatabase(getContext());
            deleteRecursively(previousMedia);
            deleteRecursively(rollbackRoot);
            throw error;
        } finally {
            deleteRecursively(stagedDatabase);
            deleteRecursively(stagedMedia);
        }
    }

    private void clearSecretsAfterRestore() throws Exception {
        if (!getSecretPreferences().edit().clear().commit()) {
            throw new IOException("Unable to clear secrets after restore");
        }
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
            // Clearing the encrypted values is sufficient; the empty alias can be reused.
        }
    }

    private static void copyFile(File source, File target) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("Unable to create directory");
        Files.copy(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
    }

    private static void copyDirectory(File source, File target) throws IOException {
        if (!target.exists() && !target.mkdirs()) throw new IOException("Unable to create directory");
        File[] children = source.listFiles();
        if (children == null) return;
        for (File child : children) {
            File destination = new File(target, child.getName());
            if (child.isDirectory()) copyDirectory(child, destination);
            else copyFile(child, destination);
        }
    }

    private static void moveReplacing(File source, File target) throws IOException {
        try {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException ignored) {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static void removeDatabaseSidecars(File databaseFile) {
        new File(databaseFile.getAbsolutePath() + "-wal").delete();
        new File(databaseFile.getAbsolutePath() + "-shm").delete();
    }

    private static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursively(child);
        file.delete();
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) >= 0) if (count > 0) digest.update(buffer, 0, count);
        }
        return toHex(digest.digest());
    }

    private static String toHex(byte[] bytes) {
        StringBuilder output = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) output.append(String.format(Locale.US, "%02x", value));
        return output.toString();
    }

    private static String extensionForMime(String mimeType) {
        if ("image/png".equalsIgnoreCase(mimeType)) return ".png";
        if ("image/webp".equalsIgnoreCase(mimeType)) return ".webp";
        if ("image/gif".equalsIgnoreCase(mimeType)) return ".gif";
        if ("image/jpeg".equalsIgnoreCase(mimeType)) return ".jpg";
        // Audio extensions keep TTS reference clips recognizable for the native decoder
        if ("audio/wav".equalsIgnoreCase(mimeType) || "audio/x-wav".equalsIgnoreCase(mimeType)
                || "audio/wave".equalsIgnoreCase(mimeType)) return ".wav";
        if ("audio/mp4".equalsIgnoreCase(mimeType) || "audio/m4a".equalsIgnoreCase(mimeType)
                || "audio/x-m4a".equalsIgnoreCase(mimeType) || "audio/aac".equalsIgnoreCase(mimeType)
                || "audio/x-aac".equalsIgnoreCase(mimeType) || "audio/3gpp".equalsIgnoreCase(mimeType)) return ".m4a";
        if ("audio/webm".equalsIgnoreCase(mimeType)) return ".webm";
        if ("audio/ogg".equalsIgnoreCase(mimeType) || "application/ogg".equalsIgnoreCase(mimeType)) return ".ogg";
        if ("audio/mpeg".equalsIgnoreCase(mimeType) || "audio/mp3".equalsIgnoreCase(mimeType)) return ".mp3";
        if ("audio/flac".equalsIgnoreCase(mimeType) || "audio/x-flac".equalsIgnoreCase(mimeType)) return ".flac";
        if ("audio/amr".equalsIgnoreCase(mimeType) || "audio/amr-wb".equalsIgnoreCase(mimeType)) return ".amr";
        return ".bin";
    }

    private static String normalizeExportMimeType(String value) {
        if (value == null) return "application/octet-stream";
        String normalized = value.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return normalized.matches("^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$")
                ? normalized
                : "application/octet-stream";
    }

    private static String sanitizeExportFileName(String value) {
        String sanitized = value == null ? "" : value
                .replaceAll("[\\x00-\\x1f\\x7f\\\\/:*?\"<>|]", "_")
                .replaceAll("^\\.+", "")
                .trim();
        if (sanitized.isEmpty()) sanitized = "roleplay-hub-export";
        return sanitized.length() > 160 ? sanitized.substring(0, 160) : sanitized;
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        // Batch D (2026-12-05): the in-app update chain is live again. The JS
        // side downloads the APK into Directory.Cache via the Filesystem
        // plugin's downloadFile and passes the returned ABSOLUTE path here —
        // no file:// URI assembly this time (the 2026-11-12 failure root).
        // The FileProvider turns it into a content:// URI for the system
        // installer. The manifest declares REQUEST_INSTALL_PACKAGES plus the
        // package-archive <queries> entry; the JS side runs the
        // canInstallPackages gate (and, when missing, the settings-page
        // guidance) before ever calling this. (The old note pointed at the
        // retired UpdateChecker.vue — that component no longer exists.)
        String filePath = call.getString("filePath");
        if (filePath == null) { call.reject("filePath is required"); return; }
        try {
            File file = new File(filePath);
            if (!file.exists()) { call.reject("APK file not found: " + filePath); return; }
            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to install APK", error);
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        // Batch D (2026-12-05): install-permission gate for the in-app update
        // chain. The JS side calls this before downloading; when false it
        // guides the user through openInstallPermissionSettings instead.
        boolean granted;
        try {
            granted = getContext().getPackageManager().canRequestPackageInstalls();
        } catch (Exception error) {
            granted = false;
        }
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        // Batch D (2026-12-05): jump to the system "install unknown apps"
        // page for this package so the user can grant the permission.
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to open install permission settings", error);
        }
    }

    private static String sanitizeFileName(String value) {
        return value == null ? "" : value.replaceAll("[^a-zA-Z0-9._-]", "_").replaceAll("^\\.+", "");
    }

    private static File uniqueFile(File directory, String name) {
        File candidate = new File(directory, name);
        if (!candidate.exists()) return candidate;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        return new File(directory, base + "-" + UUID.randomUUID().toString().substring(0, 8) + extension);
    }
}

