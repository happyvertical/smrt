# smrt for Linux

`@happyvertical/smrt-linux` packages a standalone smrt app and its Node 26
backend as a DEB for x64 (`x86_64-unknown-linux-gnu`) or ARM64
(`aarch64-unknown-linux-gnu`) on glibc. An app can enable its configured
updater endpoint with `linuxUpdater: true`.

Build the app, then run `smrt desktop bundle --target <triple>` and
`smrt desktop build --target <triple>` using the
[installer guide](../smrt-desktop/README.md#building-an-installer).
Programmatic builds use this package's `createBundlePlan`, `runBundle`,
`createBuildPlan` and `runBuild`. Migrate direct build and bundle imports from
the shared desktop implementation to this package.

For a worker that needs only Node and its license, use this package's
[`acquireNodeRuntime`](../smrt-desktop/README.md#standalone-node-for-a-worker)
with a supported target, exact version and output directory. Save the returned
`provenance` with the target and version to record the verified release pin,
distribution, pre-signing executable digest and license source.

The Node-only `@happyvertical/smrt-linux/host` entry provides the native folder
picker and idle sleep leases over the private sidecar channel. Idle sleep
inhibition depends on the desktop session's D-Bus support.
`capabilities(triple)` reports camera and the native cloud companion window
as unsupported.

For tenant-aware local launch, use `capabilities(triple).shell` and the
server-only `readDesktopConnection` from this package's `./host` entry.
See [shell capabilities and local connections](../smrt-desktop/README.md#shell-capabilities-and-local-connections)
for hosted window limits, admission and the packed desktop proof.

## Optional local inference

Use `@happyvertical/smrt-linux/local-inference` in browser code for
`LocalInferenceReadiness`, request and reply types, and local errors.
In the trusted Node sidecar, import `createModelBank`, `ModelPackManifest`,
`LLAMA_MODEL_CATALOG`, `checkManagedLlamaRuntime` and
`createOnDemandLlamaProvider` from `@happyvertical/smrt-linux/managed-inference`.
Linux still requires measured GPU, driver and memory qualification.
An archive that verifies alone cannot start inference.

[Upgrade existing installations](../smrt-desktop/README.md#managed-inference-migration)
without moving the app's model bank. The app owns model choice, consent,
license acceptance and routing. A failed local request stays local.
