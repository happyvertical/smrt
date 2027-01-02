# @happyvertical/smrt-mobile

This internal package shares mobile implementation across [Android](../smrt-android/README.md)
and [iOS](../smrt-ios/README.md). Apps select their platform package.

## Mobile mode parity

| Execution | Android | iOS |
| --- | --- | --- |
| Standalone | [Server bundle](../smrt-android/README.md) | [LocalBrowserSession](../smrt-ios/LOCAL-HOST.md) |
| Hosted | [Cloud build](../smrt-android/CLOUD-SESSION.md) | [CloudBrowserSession](../smrt-ios/CLOUD-SESSION.md) |
| Paired desktop | [Computer option](../smrt-android/README.md) | [PairedBrowserView](../smrt-ios/PAIRING.md) |

Each app chooses the modes it exposes. Offline capture is independent of
backend execution. A trusted client bundled with the app can request opted-in
device operations even when the app has no Node runtime. Only the packaged
main frame can use that client's bridge. Hosted and paired pages have separate
browser state and receive no device bridge. A phone losing connectivity
retains its pairing. Forgetting the computer or revoking access ends it.

Both native suites run [the same cases](test/parity/fixtures/mobile-modes.json)
for page isolation, pairing state, one-use browser returns and permission to
resume pending work. The hosted callback must work after a cold start without
a local server. It cannot satisfy a native grant or resume a transfer.

- `packagedPages` substitutes the platform's trusted origin for `{client}`.
  A sender from another origin or a nested frame cannot use the bridge.
- `queued` records the original account, tenant and destination. Each `resume`
  case varies one condition. A packaged client must explicitly request
  resumption with a live grant matching all three. A foreground transition
  alone is insufficient. The platform keeps file bytes private.

When adding a capability, extend this fixture and both native suites.
Run `pnpm --filter @happyvertical/smrt-mobile build` to check coverage
of the shared cases. The [mobile workflow](../../.github/workflows/mobile.yml)
also compiles a Swift consumer, checks the contents of the Android APKs
built from the packed CLI and runs both generated pairing clients against
a desktop listener.

## Paired desktop

The two shells bundle the same [loopback proxy](src/computer/proxy.mjs).
It trades an explicit pairing ticket for a private credential, verifies the
desktop's pinned key on direct and relay connections and restricts page
requests to that computer. Only native code can control pairing. Each
successful pairing replaces the prior browser session.

From a workspace with dependencies installed, build the relay and ticket
packages and test both generated bundles against the desktop listener.

```sh
pnpm turbo run build --filter=@happyvertical/smrt-access-relay --filter=@happyvertical/smrt-connection-ticket
pnpm --filter @happyvertical/smrt-android test:connected
```

Android includes the proxy and third-party notices in its npm package. For
iOS, run `node packages/smrt-ios/scripts/bundle-computer.mjs <output-directory>`
and include both generated files in the app resources.

## Layout

- [Media](src/media/index.ts) and [upload](src/uploads/index.ts) contracts
  are bundled by the native platforms. Keep permissions and credential
  handling in each platform host.
- [Swift support](src/ios/LocationOutcome.swift) is compiled directly by the
  [Swift package](../../Package.swift).
- [Offline pack vectors](test/offline/offline-pack.json) specify the exact
  manifest bytes, localized text and review provenance for an application
  that loads packs. The fixture ships no database or pack loader.
- [smrt-mobile-contract](../smrt-mobile-contract/README.md) owns the public
  server types and Kotlin and Swift generators. Apps generate and verify
  their own DTOs.

Run `pnpm --filter @happyvertical/smrt-mobile test` for media and offline
vectors. See [AGENTS.md](AGENTS.md) for the shared package boundaries.
