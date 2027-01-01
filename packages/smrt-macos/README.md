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

For a worker that needs only Node and its license, use this package's
[`acquireNodeRuntime`](../smrt-desktop/README.md#standalone-node-for-a-worker)
with a supported target, exact version and output directory. Save the returned
`provenance` with the target and version to record the verified release pin,
distribution, pre-signing executable digest and license source.

The Node-only `@happyvertical/smrt-macos/host` entry provides the native folder
picker and idle sleep leases over the private sidecar channel. The
`capabilities(triple)` function lists target support. Camera is unsupported.
Apple Silicon can opt into the Apple Foundation Models bridge, the cloud
companion window or the private documents interface under their existing
platform requirements and app permission checks.

For tenant-aware local launch, use `capabilities(triple).shell` and the
server-only `readDesktopConnection` from this package's `./host` entry.
See [shell capabilities and local connections](../smrt-desktop/README.md#shell-capabilities-and-local-connections)
for hosted window limits, admission and the packed desktop proof.

## Optional local inference

Use `@happyvertical/smrt-macos/local-inference` in browser code for
`LocalInferenceReadiness`, request and reply types, and local errors.
In the trusted Node sidecar, import `createModelBank`, `ModelPackManifest`,
`LLAMA_MODEL_CATALOG`, `checkManagedLlamaRuntime` and
`createOnDemandLlamaProvider` from `@happyvertical/smrt-macos/managed-inference`.
The packaged downloader pins the Darwin arm64 release. Hardware, memory
and file verification still determine readiness.

[Upgrade existing installations](../smrt-desktop/README.md#managed-inference-migration)
without moving the app's model bank. The app owns model choice, consent,
license acceptance and routing. A failed local request stays local.
