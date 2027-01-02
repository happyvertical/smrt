# Retiring the legacy mobile implementations

Migration from [v0.83.4](https://github.com/happyvertical/smrt/releases/tag/v0.83.4)
for [#6725](https://github.com/happyvertical/smrt/issues/6725). Follow
[ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md#removal-order).
Use the platform packages for new work. Keep `smrt-mobile` private and shared.
Removing Kotlin Multiplatform (KMP) leaves Kotlin in Android and Swift in iOS.

## Preserve the working paths

- Keep `smrt-mobile/src/computer`, `media`, `uploads`, `ios` and
  [the parity fixtures](../packages/smrt-mobile/test/parity/fixtures/mobile-modes.json).
  The [Swift package](../Package.swift) consumes the Swift support files
  directly. Android packages the media and upload clients. Both hosts use
  the paired desktop proxy.
- Keep [mobile wire types and application code generation](../packages/smrt-mobile-contract/README.md).
  Users consumes the auth types and Planner declares the package. The
  producer builds and packs without the KMP source tree. The private
  [mobile consumer](../packages/smrt-mobile/README.md) checks its own
  generated Kotlin against the public generator. Run
  `node scripts/verify-packed-mobile-contract.mjs` to check the installed
  wire types and generate app DTOs without the old source tree. Retire the
  consumer check, script and dev dependency with the KMP files.
- Use the [shared outbox](../packages/smrt-web/agents/offline-outbox.md#trusted-shell-drafts)
  for draft and command recovery, [native Android uploads](../packages/smrt-android/UPLOADS.md)
  for large files, and the [Swift delivery adapter](../packages/smrt-ios/PACKAGED-CLIENT.md)
  for an app-supplied upload service. Retain retry, lost acknowledgement,
  cancellation and account isolation tests. The server must deduplicate.
  The Swift adapter does not provide Android's background multipart uploader.

## Native replacements and remaining checks

| Capability | Current owner and cutover checks |
| --- | --- |
| Emailed sign-in links | The [Android cloud host](../packages/smrt-android/CLOUD-SESSION.md) offers a separate opt-in HTTPS route. Require user confirmation and server-side single use and expiry. Verify cold and warm delivery, retry after a connection failure and rejection during an active OIDC handoff. |
| Session cookies | The hosted WebView watches for cookie changes without a native page bridge. A process can die between checks. Exercise an asynchronous login and revocation across real process restarts. |
| Saved servers | [Web discovery](../packages/smrt-web/agents/application-data.md#saved-https-servers) checks product, version, capabilities and installation before authentication. The host confirms and saves the origin and installation, checks both on resume, and authenticates each account separately. A public installation ID alone cannot establish trust. |
| Local recovery | Use [explicit application transfer](../packages/cli/agents/app-commands.md#private-standalone-transfer) separately from switching servers. Private attachments require a sealed single-tenant SQLite transfer, trusted owner scope and a transactional byte driver. Check interrupted import and rollback. Retain the [legacy recovery fixtures](../packages/smrt-capacitor-app/local.md#recovery-and-transfer) until upgrade evidence covers old installations. |
| Android system sharing | The [Android device client](../packages/smrt-android/README.md) asks for consent before opening the system chooser. Check temporary file access on the receiving app and refusal after sign-out, account change or expiry. |
| Barcode, speech and local models | Use the [Android template](../packages/smrt-android/README.md) or [iOS Swift package](../packages/smrt-ios/README.md#native-barcode-speech-and-text-generation) without the KMP sample. Check device availability, refusal and cancellation. Keep optional dependencies out of unrelated builds and leave fallback policy to the application. |
| Offline packs | The legacy Swift sample and KMP storage adapters exercise the pack store. Neither native host requires it. Preserve [pack integrity, locale fallback and review provenance](../packages/smrt-mobile/test/offline/offline-pack.json) with a future loader. Do not distribute the sample database with every shell. |

## Removal checks

1. Compare cookie persistence, revoked sessions, APK signer and version checks,
   denied permissions, crash recovery and interrupted file operations against
   the native implementations. Exercise real Android camera, removable storage,
   background transfer and installer behavior. Verify iOS file protection
   across lock and unlock and the device runtime. The [emulator and WebKit
   evidence](https://github.com/happyvertical/smrt/pull/6780) covers only
   part of [device qualification](https://github.com/happyvertical/smrt/pull/6736).
2. Remove the old Compose and SwiftUI samples, presenter and tab scaffolds,
   Ktor and SQLDelight wiring, Gradle composite build and staged
   `SmrtMobile.framework` once their retained adapters stand alone. Preserve
   the actual Android APK templates, SwiftPM build and both native test
   suites in [mobile CI](../.github/workflows/mobile.yml).
3. Retire both Capacitor packages with their CLI inventory, release group,
   lockfile, source paths, package ledgers, discovery docs and validation
   entries. Keep the rule against reintroducing retired dependencies.
   Check installed exports and run the package and [workspace gates](validation.md).

Product teams own migration of their databases, credentials and pending work.
An upgrade between two native builds does not establish that an older
Capacitor install has been migrated. Product rollout is independent of the
framework removal decision.
