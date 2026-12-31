# smrt for macOS

`@happyvertical/smrt-macos` packages a standalone smrt app and its Node 26
backend as a macOS `.app` for Apple Silicon (`aarch64-apple-darwin`) or Intel
(`x86_64-apple-darwin`). Build and smoke on a matching macOS host. The
[consumer release workflow](../smrt-desktop/README.md#reusable-workflow)
handles signing, notarization and the updater payload with owner inputs.

Build the app, then run `smrt desktop bundle --target <triple>` and
`smrt desktop build --target <triple>` using the
[installer guide](../smrt-desktop/README.md#building-an-installer).
Programmatic builds use this package's `createBundlePlan`, `runBundle`,
`createBuildPlan` and `runBuild`. Migrate direct build and bundle imports from
the shared desktop implementation to this package.

The Node-only `@happyvertical/smrt-macos/host` entry provides the native folder
picker and idle sleep leases over the private sidecar channel. The
`capabilities(triple)` function lists target support. Camera is unsupported.
Apple Silicon can opt into the Apple Foundation Models bridge, the cloud
companion window or the private documents interface under their existing
platform requirements and app permission checks.
