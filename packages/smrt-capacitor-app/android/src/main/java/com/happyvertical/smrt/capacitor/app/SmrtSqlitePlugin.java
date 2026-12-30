package com.happyvertical.smrt.capacitor.app;

import android.database.Cursor;
import android.database.sqlite.SQLiteConstraintException;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteDatabaseCorruptException;
import android.database.sqlite.SQLiteDatabaseLockedException;
import android.database.sqlite.SQLiteDiskIOException;
import android.database.sqlite.SQLiteFullException;
import android.database.sqlite.SQLiteProgram;
import android.util.Base64;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "SmrtSqlite")
public final class SmrtSqlitePlugin extends Plugin {
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    // Android pins a transaction to the thread that starts it. Capacitor calls
    // can arrive on any thread; every database operation stays on this worker.
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, Connection> connections = new HashMap<>();

    private static final class Connection {
        final String profileId;
        final SQLiteDatabase database;
        String transactionId;
        boolean failed;

        Connection(String profileId, SQLiteDatabase database) {
            this.profileId = profileId;
            this.database = database;
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        submit(call, () -> {
            String profileId = call.getString("profileId");
            if (!SqlitePolicy.isValidProfileId(profileId)) throw new IllegalArgumentException();
            for (Connection connection : connections.values()) {
                if (connection.profileId.equals(profileId)) throw new IllegalStateException();
            }
            // This directory is private to the app and excluded from OS backup.
            File directory = new File(getContext().getNoBackupFilesDir(), "smrt-sqlite");
            if (!directory.isDirectory() && !directory.mkdir()) throw new IOException();
            File file = new File(directory, profileId + ".sqlite3");
            // Preserve corrupt files for recovery; Android's default handler deletes them.
            SQLiteDatabase database = SQLiteDatabase.openDatabase(
                file.getPath(), null, SQLiteDatabase.CREATE_IF_NECESSARY, corrupt -> {});
            try {
                database.setForeignKeyConstraintsEnabled(true);
                database.execSQL("PRAGMA synchronous = FULL");
            } catch (RuntimeException error) {
                database.close();
                throw error;
            }
            String connectionId = UUID.randomUUID().toString();
            connections.put(connectionId, new Connection(profileId, database));
            return new JSObject().put("connectionId", connectionId);
        });
    }

    @PluginMethod
    public void query(PluginCall call) {
        submit(call, () -> {
            Connection connection = connection(call);
            String transactionId = call.getString("transactionId");
            if (!java.util.Objects.equals(connection.transactionId, transactionId) || connection.failed) {
                throw new IllegalStateException();
            }
            try {
                String sql = call.getString("sql");
                JSONArray params = call.getArray("params");
                if (params == null) throw new IllegalArgumentException();
                return run(connection.database, sql, params, transactionId != null);
            } catch (Exception error) {
                if (transactionId != null) connection.failed = true;
                throw error;
            }
        });
    }

    @PluginMethod
    public void begin(PluginCall call) {
        submit(call, () -> {
            Connection connection = connection(call);
            if (connection.transactionId != null) throw new IllegalStateException();
            String transactionId = call.getString("transactionId");
            if (transactionId == null || transactionId.isEmpty()) throw new IllegalArgumentException();
            connection.database.beginTransactionNonExclusive();
            connection.transactionId = transactionId;
            return null;
        });
    }

    @PluginMethod
    public void finish(PluginCall call) {
        submit(call, () -> {
            Connection connection = connection(call);
            Boolean commit = call.getBoolean("commit");
            if (commit == null || connection.transactionId == null
                || !connection.transactionId.equals(call.getString("transactionId"))) throw new IllegalStateException();
            boolean failed = connection.failed;
            try {
                if (commit && !failed) connection.database.setTransactionSuccessful();
            } finally {
                try {
                    connection.database.endTransaction();
                } catch (RuntimeException error) {
                    // Reopen to recover from any ambiguous native transaction failure.
                    connections.remove(call.getString("connectionId"));
                    connection.database.close();
                    throw error;
                } finally {
                    connection.transactionId = null;
                    connection.failed = false;
                }
            }
            if (commit && failed) throw new IllegalStateException();
            return null;
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        submit(call, () -> {
            Connection connection = connections.remove(call.getString("connectionId"));
            if (connection != null) close(connection);
            return null;
        });
    }

    private final WebViewListener pageListener = new WebViewListener() {
        @Override
        public void onPageStarted(WebView view) {
            // The new document cannot own the previous JS realm's handles.
            // Queue rollback before it can open the same profile again.
            worker.execute(SmrtSqlitePlugin.this::closeAll);
        }
    };
    private boolean listening;

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        // Bridge.Builder installs its listener list after Plugin.load().
        if (!listening) {
            getBridge().addWebViewListener(pageListener);
            listening = true;
        }
    }

    private void closeAll() {
        for (Connection connection : connections.values()) {
            try {
                close(connection);
            } catch (RuntimeException ignored) {
                // Other profiles still need their connections closed.
            }
        }
        connections.clear();
    }

    @Override
    protected void handleOnDestroy() {
        if (listening) getBridge().removeWebViewListener(pageListener);
        worker.execute(this::closeAll);
        worker.shutdown();
        super.handleOnDestroy();
    }

    private static void close(Connection connection) {
        try {
            if (connection.transactionId != null) connection.database.endTransaction();
        } finally {
            connection.database.close();
        }
    }

    private Connection connection(PluginCall call) {
        Connection connection = connections.get(call.getString("connectionId"));
        if (connection == null) throw new IllegalStateException();
        return connection;
    }

    private static JSObject run(SQLiteDatabase database, String sql, JSONArray params, boolean inTransaction)
        throws Exception {
        SqlitePolicy.Statement prepared = SqlitePolicy.inspect(sql, params.length());
        SqlitePolicy.Kind kind = prepared.kind();
        Object[] bindings = new Object[params.length()];
        for (int i = 0; i < bindings.length; i++) {
            Object value = params.get(i);
            bindings[i] = value instanceof JSONObject blob
                ? Base64.decode(blob.getString("blob"), Base64.NO_WRAP) : value;
        }
        if (kind == SqlitePolicy.Kind.SCHEMA || kind == SqlitePolicy.Kind.WRITE) {
            try (var statement = database.compileStatement(prepared.sql())) {
                bind(statement, bindings);
                if (kind == SqlitePolicy.Kind.WRITE) {
                    return result(new JSONArray(), new JSONArray(), statement.executeUpdateDelete());
                }
                statement.execute();
                return result(new JSONArray(), new JSONArray(), 0);
            }
        }
        // Cursor windows can replay a statement as they advance. For RETURNING
        // require one window and roll back if the complete result does not fit.
        boolean ownTransaction = kind == SqlitePolicy.Kind.RETURNING && !inTransaction;
        if (ownTransaction) database.beginTransactionNonExclusive();
        try (Cursor cursor = database.rawQueryWithFactory((db, driver, table, query) -> {
            bind(query, bindings);
            return new SQLiteCursor(driver, table, query);
        }, prepared.sql(), null, null)) {
            int count = cursor.getCount();
            if (kind == SqlitePolicy.Kind.RETURNING && count > 0
                && ((SQLiteCursor) cursor).getWindow().getNumRows() != count) throw new IllegalArgumentException();
            JSONArray columns = new JSONArray();
            for (String name : cursor.getColumnNames()) columns.put(name);
            JSONArray rows = new JSONArray();
            while (cursor.moveToNext()) {
                JSONArray row = new JSONArray();
                for (int i = 0; i < columns.length(); i++) row.put(read(cursor, i));
                rows.put(row);
            }
            if (ownTransaction) database.setTransactionSuccessful();
            return result(columns, rows, count);
        } finally {
            if (ownTransaction) database.endTransaction();
        }
    }

    private static void bind(SQLiteProgram statement, Object[] bindings) {
        for (int i = 0; i < bindings.length; i++) {
            int slot = i + 1;
            Object value = bindings[i];
            if (value == JSONObject.NULL) statement.bindNull(slot);
            else if (value instanceof String string) statement.bindString(slot, string);
            else if (value instanceof byte[] blob) statement.bindBlob(slot, blob);
            else if (value instanceof Integer || value instanceof Long) statement.bindLong(slot, ((Number) value).longValue());
            else if (value instanceof Number number && Double.isFinite(number.doubleValue())) {
                statement.bindDouble(slot, number.doubleValue());
            } else throw new IllegalArgumentException();
        }
    }

    private static Object read(Cursor cursor, int column) throws Exception {
        return switch (cursor.getType(column)) {
            case Cursor.FIELD_TYPE_NULL -> JSONObject.NULL;
            case Cursor.FIELD_TYPE_INTEGER -> {
                long value = cursor.getLong(column);
                if (value < -MAX_SAFE_INTEGER || value > MAX_SAFE_INTEGER) throw new ArithmeticException();
                yield value;
            }
            case Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(column);
            case Cursor.FIELD_TYPE_BLOB -> new JSObject().put(
                "blob", Base64.encodeToString(cursor.getBlob(column), Base64.NO_WRAP));
            default -> cursor.getString(column);
        };
    }

    private static JSObject result(JSONArray columns, JSONArray rows, int rowCount) {
        return new JSObject().put("columns", columns).put("rows", rows).put("rowCount", rowCount);
    }

    private interface Operation {
        JSObject run() throws Exception;
    }

    private void submit(PluginCall call, Operation operation) {
        try {
            worker.execute(() -> {
                try {
                    JSObject result = operation.run();
                    if (result == null) call.resolve();
                    else call.resolve(result);
                } catch (Exception error) {
                    String code = "SQLITE_ERROR";
                    if (error instanceof SQLiteFullException) code = "SQLITE_FULL";
                    else if (error instanceof SQLiteDatabaseCorruptException) code = "SQLITE_CORRUPT";
                    else if (error instanceof SQLiteConstraintException) code = "SQLITE_CONSTRAINT";
                    else if (error instanceof SQLiteDatabaseLockedException) code = "SQLITE_BUSY";
                    else if (error instanceof SQLiteDiskIOException || error instanceof IOException) code = "SQLITE_IOERR";
                    else if (error instanceof IllegalArgumentException) code = "SQLITE_INVALID_ARGUMENT";
                    else if (error instanceof ArithmeticException) code = "SQLITE_RANGE";
                    else if (error instanceof IllegalStateException) code = "SQLITE_INVALID_STATE";
                    call.reject("Local SQLite operation failed (" + code + ").", code);
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("Local SQLite bridge is closed.", "SQLITE_INVALID_STATE");
        }
    }
}
