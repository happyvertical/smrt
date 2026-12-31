# smrt for Windows

`@happyvertical/smrt-windows` packages a standalone smrt app and its Node 26
backend as an NSIS installer. Supported targets are
`x86_64-pc-windows-gnu` (MinGW GCC) and `aarch64-pc-windows-gnullvm`
(MinGW LLVM). Build ARM64 on Linux and smoke it on Windows ARM64. The ARM64
installer explicitly stages the WebView2 loader. MSVC targets are unsupported.

Build the app, then run `smrt desktop bundle --target <triple>` and
`smrt desktop build --target <triple>` using the
[installer guide](../smrt-desktop/README.md#building-an-installer).
Programmatic builds use this package's `createBundlePlan`, `runBundle`,
`createBuildPlan` and `runBuild`. Migrate direct build and bundle imports from
the shared desktop implementation to this package.

The Node-only `@happyvertical/smrt-windows/host` entry provides the native
folder picker and idle sleep leases over the private sidecar channel.
`capabilities(triple)` reports camera and the native cloud companion window
as unsupported. The [consumer release workflow](../smrt-desktop/README.md#reusable-workflow)
uses the Windows sign relay and Authenticode when the owner configures
Artifact Signing.
