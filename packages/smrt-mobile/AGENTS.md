# @happyvertical/smrt-mobile

Keep this package private. Share the [desktop proxy](README.md#paired-desktop),
media and upload contracts, Swift support and conformance fixtures here.
Android owns Kotlin, and iOS owns the Swift host. Keep app policy, native
permissions, credentials and WebView lifecycle in their owners. See
[ADR 0007](../../docs/adr/0007-framework-and-application-boundaries.md).

Run `pnpm build` for [mode parity](README.md#mobile-mode-parity) and
`pnpm test` for media and offline pack vectors. Exercise both generated
Node bundles with `pnpm --filter @happyvertical/smrt-android test:connected`.
Keep the parity fixture and both native suites in sync. Changes to the
public DTO generators belong in [smrt-mobile-contract](../smrt-mobile-contract/AGENTS.md).
