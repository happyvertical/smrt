# SMRT for Linux

`@happyvertical/smrt-linux` packages a standalone SMRT app and its Node 26
backend as a DEB for x64 (`x86_64-unknown-linux-gnu`) or ARM64
(`aarch64-unknown-linux-gnu`) on glibc. An app can enable its configured
updater endpoint with `linuxUpdater: true`.

Build the app, then run `smrt desktop bundle --target <triple>` and
`smrt desktop build --target <triple>` using the
[installer guide](../smrt-desktop/README.md#building-an-installer).
Programmatic builds use this package's `createBundlePlan`, `runBundle`,
`createBuildPlan` and `runBuild`. Migrate direct build and bundle imports from
the shared desktop implementation to this package.

The Node-only `@happyvertical/smrt-linux/host` entry provides the native folder
picker and idle sleep leases over the private sidecar channel. Idle sleep
inhibition depends on the desktop session's D-Bus support.
`capabilities(triple)` reports camera and the native cloud companion window
as unsupported.
