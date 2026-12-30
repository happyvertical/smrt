# Android offline database qualification

This is the device harness for [#6658](https://github.com/happyvertical/smrt/issues/6658) and the PGlite comparison requested in [#4664](https://github.com/happyvertical/smrt/issues/4664). It runs the production Java `SmrtSqlite` plugin through Capacitor 8.6.2 and PGlite WASM 0.5.16 in the same Capacitor WebView. PGlite runs in a dedicated worker, with default durability and either IndexedDB or the OPFS access-handle pool. Both use the same bundled HTTPS localhost origin. The app has no Internet permission or remote dependency at runtime. See the [physical-device results](RESULTS.md).

## Repeat the test

Use a physical Android test device with USB debugging, Node and npm, Python 3, JDK 21, Gradle 8.14.3, the Android SDK with platform 36 and the platform tools. Run from this directory with `JAVA_HOME` and `ANDROID_HOME` set and `adb` and `gradle` on your path. The host build can fetch pinned npm packages and standard Android dependencies. Use `GRADLE_OFFLINE=1` for an already populated Gradle cache and `GRADLE=/path/to/gradle` to select the executable.

```sh
workspace=$(mktemp -d "${TMPDIR:-/tmp}/smrt-storage.XXXXXXXX")
run_id=r$(openssl rand -hex 6)
hv-heavy --local -- ./build.sh "$workspace" "$run_id"
./run.py "$workspace" "$run_id" --serial DEVICE_SERIAL > "$workspace/results.jsonl"
```

The runner installs and removes only its randomly named debug test app. Use `--mode sqlite`, `--mode idb` or `--mode opfs-ahp` to run one engine, or `--pressure-only` for the bounded SQLite full case. Use `--push-install` if streamed APK installation times out. It copies a synthetic backup off and back onto the test app with `run-as` to simulate external custody. It makes no changes to radios, device settings, other apps, or free space outside its private data directory. It removes the test app between engine runs and on exit. Host build output, synthetic backup artifacts, and results stay in the workspace.

Each run measures a fresh database and three process-cold reopens after `am force-stop`. The fixture checks 256 rows of 2 KiB each, a tenant-filtered query, and SHA-256 of a 256 KiB private attachment stored under a foreign key. The host force-stops the app after a transaction changes a record and before it commits. The next launch checks the original record. The harness installs APK version 2 over version 1 and checks a schema migration adding a defaulted column. Finally it exports a backup, uninstalls the app, reinstalls version 2, imports into an empty destination, and repeats the fixture checks after another force-stop.

The SQLite full case limits a separate native test database to 32 KiB, attempts a larger write, and checks rollback preserved the previously committed data. The browser probe records origin quota and persistence status and exercises a synchronous OPFS access handle. A quota estimate does not prove eviction or durability under operating-system storage pressure.

`openMs` measures only the database open call. `workerReadyMs` includes starting the worker, importing PGlite and probing OPFS, and receiving the open result. `verifiedMs` covers queries, attachment decoding, and verification after open. The runner samples PSS after verification and a 750 ms wait. For PGlite it also reports the WASM linear-memory allocation, which can differ from resident memory. Process-cold launches can still benefit from OS file caching. The backup measurements compare engine-specific mechanisms. SQLite exports an application JSON projection and PGlite uses `dumpDataDir('gzip')` and `loadDataDir`. The PGlite restore runs inside its open call, with artifact readback included in `workerReadyMs`.

## Scope

This fixture exercises native and browser persistence, transactional rollback, schema upgrade, and backup recovery. Local profile ownership, Education service authorization, and portable-artifact validation are separate runtime acceptance cases. SQLite's app-private `no_backup` directory is excluded from automatic OS backup. Browser storage is scoped to the WebView origin and profile. The IndexedDB backend loads PostgreSQL files into memory and flushes changed files back to IndexedDB. See [Android app storage](https://developer.android.com/reference/android/content/Context#getNoBackupFilesDir()) and the [PGlite filesystem documentation](https://pglite.dev/docs/filesystems).

Qualify actual disk exhaustion, WebView eviction, sudden power loss, large production datasets, and iOS on dedicated test hardware before making any durability or platform guarantees for those cases.
