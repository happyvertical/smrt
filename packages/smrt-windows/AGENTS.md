# @happyvertical/smrt-windows

Owns installer policy and available native features for Windows. Add platform
choices in `src/installers.ts`. Shared build, supervision and lifecycle code
live in [smrt-desktop](../smrt-desktop/AGENTS.md). Keep app identity, policy and
routes in the product. The `./host` entry uses the shared private sidecar
channel for native folder picker and idle sleep leases. Run `pnpm build`, `pnpm typecheck`, `pnpm test` and
`pnpm verify:pack`. The shared desktop conformance suite exercises the target
plan and installer behavior with an offline app fixture.

Keep `./local-inference` browser-safe. Only the trusted Node sidecar uses
`./managed-inference`. Keep both out of the default build entry. See the
[managed inference migration](../smrt-desktop/README.md#managed-inference-migration).
