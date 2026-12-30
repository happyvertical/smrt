# Native SQLite for standalone Android profiles

The bundled Android application can open its app-private SQLite database with
`@happyvertical/smrt-capacitor-app/sqlite`. Capacitor discovers the included
`SmrtSqlite` plugin when syncing the Android shell. Use the bridge only from
trusted bundled application code. Keep the executor inside application-owned
operations that enforce the local actor and tenant scope.

```ts
import { openCapacitorSqlite } from '@happyvertical/smrt-capacitor-app/sqlite';

const db = await openCapacitorSqlite({ profileId: 'household' });
try {
  await db.transaction(async (tx) => {
    await tx.query('CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, body TEXT NOT NULL)');
    await tx.query(
      'INSERT INTO notes (id, body) VALUES (?, ?)',
      crypto.randomUUID(),
      'A note created offline',
    );
  });
} finally {
  await db.close();
}
```

The example illustrates the executor. In an application, put DDL in bundled
versioned migrations and reserve the runtime for operations on the migrated
schema. Execute each migration's DDL, data changes and version record with the
same transaction handle. The SDK CRUD, tagged SQL and transaction contracts are
available through the returned `DatabaseInterface`. Use `query` for raw
statements. It accepts positional bindings as individual arguments or one array.
Pass binary values as `Uint8Array`. Use explicit column lists and small rows for
attachments so individual results fit in Android cursor windows.

Use the callback's executor throughout a transaction. Root calls wait until the
active transaction finishes. Statements that fail abort the unit even when the
callback catches the statement error. Manual transactions require `commit()` or
`rollback()` before accessing the root or closing it. Transaction handles expire
after the unit finishes. A nested request rejects with the SDK's
`NestedTransactionError` before it runs the callback or changes the active
transaction. The bridge owns transaction control and confines operations to its
private database files.
`RETURNING` requires SQLite 3.35 or later and its full result must fit one
Android cursor window.

IDs use lowercase ASCII letters, digits, underscores and hyphens. The first
character must be a letter or digit, and the maximum length is 64 characters.
Keep the ID stable across restarts and distinct for each standalone profile.
SQLite files live under Android's internal no-backup directory. The operating
system's app sandbox provides file isolation. Use the app's portable recovery
flow for backup and transfer. Clearing app data or uninstalling removes the
profile files. The native bridge fails if unavailable and preserves existing
database files on SQLite corruption or I/O errors. An ambiguous commit error
closes the connection. Reopen and inspect the durable state before retrying the
operation. If SQLite has already rolled back after a disk-full failure, cleanup
closes the connection and the initiating `SQLITE_FULL` error is returned.

The adapter uses Android's platform SQLite, so SQL features depend on the
device's SQLite version. The browser can import its code for shared typing and
tests. Production storage uses a native plugin and currently targets Android.

## Checks

The JVM policy test covers profile names, statement boundaries, positional
binding and bridge-owned SQL. The TypeScript contract test uses disk-backed
SQLite to verify reopening, profile isolation, SDK CRUD, rollback after a failed
statement or migration, and recovery after an interrupted transaction. These
checks exercise a desktop test bridge. Device-specific storage and lifecycle
behavior requires running the Android shell on hardware.
