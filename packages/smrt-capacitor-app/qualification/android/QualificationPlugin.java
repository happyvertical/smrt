package com.happyvertical.smrt.qualification;

import android.content.pm.PackageManager;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteException;
import android.database.sqlite.SQLiteFullException;
import android.os.SystemClock;
import android.util.AtomicFile;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "Qualification")
public final class QualificationPlugin extends Plugin {
    private final long createdAt = SystemClock.elapsedRealtime();

    @PluginMethod
    public void launch(PluginCall call) {
        var intent = getActivity().getIntent();
        try {
            int version = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionCode;
            call.resolve(new JSObject()
                .put("mode", intent.getStringExtra("mode"))
                .put("phase", intent.getStringExtra("phase"))
                .put("version", version)
                .put("webReadyMs", SystemClock.elapsedRealtime() - createdAt)
                .put("internet", getContext().checkSelfPermission("android.permission.INTERNET")
                    == PackageManager.PERMISSION_GRANTED));
        } catch (PackageManager.NameNotFoundException error) {
            call.reject(error.toString());
        }
    }

    @PluginMethod
    public void report(PluginCall call) {
        var file = new AtomicFile(new File(getContext().getNoBackupFilesDir(), "report.json"));
        FileOutputStream output = null;
        try {
            output = file.startWrite();
            output.write(call.getString("json").getBytes(StandardCharsets.UTF_8));
            file.finishWrite(output);
            call.resolve();
        } catch (Exception error) {
            if (output != null) file.failWrite(output);
            call.reject(error.toString());
        }
    }

    @PluginMethod
    public void artifact(PluginCall call) {
        var file = new File(getContext().getNoBackupFilesDir(), "backup");
        try (var handle = new RandomAccessFile(file, "rw")) {
            int offset = call.getInt("offset", 0);
            if (offset < 0 || offset > 32 * 1024 * 1024) throw new IllegalArgumentException();
            String data = call.getString("data");
            if (data != null) {
                if (offset == 0) handle.setLength(0);
                handle.seek(offset);
                handle.write(Base64.decode(data, Base64.NO_WRAP));
                call.resolve();
            } else {
                handle.seek(offset);
                byte[] bytes = new byte[(int) Math.min(64 * 1024, Math.max(0, handle.length() - offset))];
                handle.readFully(bytes);
                call.resolve(new JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)));
            }
        } catch (Exception error) {
            call.reject(error.toString());
        }
    }

    @PluginMethod
    public void boundedFull(PluginCall call) {
        var file = new File(getContext().getNoBackupFilesDir(), "bounded-full.sqlite3");
        try {
            SQLiteDatabase.deleteDatabase(file);
            long maxBytes;
            boolean full = false;
            String endError = null;
            try (var database = SQLiteDatabase.openOrCreateDatabase(file, null)) {
                database.execSQL("CREATE TABLE fixture (id INTEGER PRIMARY KEY, attachment BLOB)");
                database.execSQL("INSERT INTO fixture VALUES (1, zeroblob(16))");
                maxBytes = database.setMaximumSize(32 * 1024);
                database.beginTransaction();
                try {
                    database.execSQL("UPDATE fixture SET attachment = zeroblob(32) WHERE id = 1");
                    database.execSQL("INSERT INTO fixture VALUES (2, zeroblob(128 * 1024))");
                    database.setTransactionSuccessful();
                } catch (SQLiteFullException expected) {
                    full = true;
                } finally {
                    try {
                        database.endTransaction();
                    } catch (SQLiteException error) {
                        if (!full) throw error;
                        // SQLite can roll back automatically on SQLITE_FULL.
                        endError = error.getMessage();
                    }
                }
            }
            try (var database = SQLiteDatabase.openDatabase(file.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                 var rows = database.rawQuery("SELECT count(*), length(attachment) FROM fixture", null)) {
                rows.moveToFirst();
                call.resolve(new JSObject().put("sqliteFull", full).put("maxBytes", maxBytes)
                    .put("endError", endError).put("rows", rows.getInt(0)).put("bytes", rows.getInt(1)));
            }
        } catch (Exception error) {
            call.reject(error.toString());
        }
    }
}
