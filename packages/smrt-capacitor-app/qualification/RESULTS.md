# Android qualification results

**Use native SQLite for the Android standalone dataset.** On this device its existing
database opened in a median 26 ms with 136.4 MiB app-plus-renderer PSS. Both PGlite
backends took about three seconds to reopen and used at least 383.9 MiB PSS. SQLite
also places the authoritative data in Android's app-private no-backup storage,
outside the WebView origin's quota and eviction lifecycle.

The run used a physical Samsung Galaxy S21 Ultra (SM-G998U1) on Android 15 with
Android System WebView 159.0.8154.107 on December 30, 2026. The Capacitor 8.6.2 APK
reported Internet permission denied and ran on the bundled HTTPS localhost origin.
Both PGlite backends used version 0.5.16. See the [harness](README.md).

| Measurement | Native SQLite | PGlite IndexedDB | PGlite OPFS AHP |
| --- | ---: | ---: | ---: |
| Fresh database open, ms | 56 | 13,535 | 15,612 |
| Existing database open median, ms | 26 | 3,233 | 2,871 |
| Existing database open range, ms | 26–32 | 3,152–3,302 | 2,782–3,091 |
| Worker ready median, ms | — | 3,507 | 3,169 |
| App-plus-renderer PSS median, MiB | 136.4 | 420.5 | 383.9 |
| Renderer PSS median, MiB | 50.6 | 319.6 | 278.8 |
| WASM linear memory, MiB | — | 188.6 | 188.6 |
| Post-open bulk fixture verification median, ms | 1,330 | 974 | 575 |

The medians are from three process-cold launches of the same dataset per engine.
PSS is the sum of the app process and its uniquely matched isolated WebView
renderer at the sample time. It does not measure peak memory. Linear-memory
allocation is separate from PSS. The post-open bulk check includes reading
all fixture rows, decoding the attachment, and verifying its SHA-256. These timings
do not describe the latency of individual app operations.

## Persistence and recovery

Each engine retained the 256 committed rows and 256 KiB private attachment after
force-stop, discarding the interrupted update. The fixture checks the full record
set, a tenant-scoped lookup of 255 records, and the attachment digest. The same
checks passed after updating the signed debug APK to version 2 and applying the
same transactional `ALTER TABLE` fixture migration.

The worker could create, write, and flush a synchronous OPFS access handle.
The tested WebView reported `persisted() === false` for the app origin
with either PGlite backend. The quota estimates in the raw output are browser
estimates. They neither establish device free space nor measure origin eviction.

All three engines restored the same rows and attachment digest into a fresh APK
install, then reopened the restored dataset after force-stop. SQLite restored
an 886,276-byte logical fixture export. PGlite restored 4,635,314 bytes from
IndexedDB and 4,640,027 bytes from OPFS using compressed `dumpDataDir` archives.
The SQLite fixture projection and the PGlite database archives contain different
metadata, so these are mechanism-specific artifact sizes.

The first OPFS attempt completed upgrade and export, then a streamed APK install
timed out. The recovery rerun used a push install and a fresh task for the same app
and completed the clean install, restore, and force-stop checks. The OPFS timing
and memory table uses the first three cold reopens, before the installer timeout.

## Bounded storage pressure

A separate native SQLite database was capped at 32,768 bytes. A transaction updated
the existing row and attempted a 128 KiB insert. Android raised
`SQLiteFullException` and had already rolled back when transaction cleanup ran.
The first probe surfaced the cleanup error. The corrected probe preserved the
full error and verified the original single row and its 16-byte attachment after
closing and reopening the database. This result exercises SQLite's own size
limit and rollback on the device.

Device-wide exhaustion, WebView quota exhaustion and eviction, sudden power loss,
large consumer datasets, and iOS remain unqualified. The selected engine was
tested through its production Capacitor Java bridge. The bounded full case uses
a separate test-only native database. Consumer services and transfer authorization
are covered separately from this fixture.

[Raw device observations](device-results.jsonl)

## SQLite document reload

A separate debug APK on the same Android device used the packaged mobile
bridge with Internet permission removed. It opened an isolated test profile,
confirmed that a second open in the same document failed, then committed one
row and inserted another inside an unfinished transaction. The harness called
`location.reload()` without closing the connection or restarting the Activity.
The new document opened the same profile and read just the committed row.
The harness closed that connection and removed the test APK.

Repeat this lifecycle check when changing the plugin. Exercise a full document
reload inside the existing Activity. A process restart alone closes the native
database and would miss orphaned handles.
