# Embedded Node simulator diagnostic

This opt-in fixture starts a bundled Node process in a Swift app and renders a loopback diagnostic in WKWebView. It uses the public `@happyvertical/sql` API to check both secure SQLite custody options on iOS. The expected result is two explicit refusals and zero database files. The fixture has no sign-in, native WebView bridge, or app installation path.

Use an Apple Silicon Mac, Xcode, Node 26, `jq`, an installed monorepo workspace, and a dedicated, booted arm64 iOS simulator. From the repository root, run:

```sh
bash packages/smrt-ios/LocalRuntimeFixture/run.sh <dedicated-simulator-uuid>
```

The fixture uses the full community [NodeMobile 26.12.1-0 prerelease](https://github.com/fogtape/nodejs-mobile/releases/tag/v26.12.1-0) for simulator diagnosis. The script checks the archive against the published SHA-256 pin and stages only its arm64 simulator slice. Set `SMRT_IOS_FIXTURE_ARCHIVE` to use a cached archive, which must match the same pin. No device slice, signing identity, or change to system trust is required.

Standalone iOS remains blocked on a supported public iOS private-root contract in `@happyvertical/sql` and `smrt-app-runtime`. Secure SQLite must verify ownership and containment at the actual canonical app-private directory. Qualify that contract and storage protection on an iPhone before adding standalone deployment. [SQL custody gate](https://github.com/happyvertical/sdk/blob/05f2e06eec271479e7cdaa4fa899d0199308adde/packages/sql/src/secure-sqlite-client.ts#L1282-L1337)
