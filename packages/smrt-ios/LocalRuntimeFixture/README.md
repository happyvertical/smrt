# Embedded Node simulator diagnostic

This opt-in fixture starts embedded Node in a Swift app and renders a loopback diagnostic in WKWebView. Swift discovers the system Application Support directory and verifies a canonical, owner-only `SmrtLocalRuntime` folder with separate `data` and `state` directories. Node receives this path from the native host before loading application code. The hosted WebView remains separate.

The fixture uses only the public `@happyvertical/sql` secure SQLite API. The pinned SDK may report `blocked` after refusing both opens. A supported SDK must refuse missing and out-of-bounds roots, write a SQLite marker inside the private directory and read it back in a new process after termination and relaunch. The diagnostic never falls back to ordinary SQLite.

Use an Apple Silicon Mac, Xcode, Node 26, `jq`, an installed monorepo workspace, and a dedicated, booted arm64 iOS simulator. From the repository root, run:

```sh
bash packages/smrt-ios/LocalRuntimeFixture/run.sh <dedicated-simulator-uuid>
```

The fixture uses the full community [NodeMobile 26.12.1-0 prerelease](https://github.com/fogtape/nodejs-mobile/releases/tag/v26.12.1-0) for simulator diagnosis. The script checks the archive against the published SHA-256 pin and stages only its arm64 simulator slice. Set `SMRT_IOS_FIXTURE_ARCHIVE` to use a cached archive, which must match the same pin. No device slice, signing identity, or change to system trust is required.

To test a candidate, set `SMRT_IOS_FIXTURE_SQL_DIR` to an absolute path to its trusted, unpacked `@happyvertical/sql` package with `dist/index.js`. This mode requires the positive restart result. The candidate uses dependencies from the installed workspace.

This tests storage in an unsigned simulator fixture. The simulator cannot verify the hardware data-protection class. Standalone distribution still requires a compatible released SDK, integration with the local app runtime and physical iPhone qualification. See [SDK #1696](https://github.com/happyvertical/sdk/issues/1696) and [SMRT #6743](https://github.com/happyvertical/smrt/issues/6743).
