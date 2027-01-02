# Migrating to the native mobile hosts

This breaking change removes `@happyvertical/smrt-capacitor-app`,
`@happyvertical/smrt-capacitor-session` and the Kotlin Multiplatform (KMP)
application framework. It also removes the Compose and SwiftUI samples,
the Gradle composite build and the staged `SmrtMobile.framework`. The
[previous implementation](https://github.com/happyvertical/smrt/tree/v0.83.4/packages)
remains available as a reference for migrating existing installations.

## Choose the platform

Build one app per shell. Use the [Android APK tooling](../packages/smrt-android/README.md)
for Kotlin integration and the [SwiftPM products](../packages/smrt-ios/README.md)
for Swift. Choose standalone, hosted or paired desktop execution independently
of offline capture. Keep hosted and paired pages isolated from device grants.

- Remove Capacitor plugins and imports, KMP build includes and framework
  staging from your app. Replace sample screens, presenters and navigation
  with your app's UI. There are no compatibility wrappers.
- Keep [mobile wire types and application code generation](../packages/smrt-mobile-contract/README.md)
  if you generate Kotlin or Swift models. The generator runs without KMP.
  The private [mobile library](../packages/smrt-mobile/README.md) shares
  clients and conformance cases between hosts. Apps target the platform directly.
- Update [mobile CORS](../packages/users/agents/mobile-auth.md) on the server.
  The default origin is `https://localhost`. Remove `capacitor://localhost`
  from explicit `allowedOrigins` lists before starting the server. The auth
  and CORS handlers reject that scheme. Configure only the exact HTTPS or
  loopback HTTP origins your app uses.

## Replace the integrations you use

| Capability | Supported path |
| --- | --- |
| Browser sign-in | Use the [Android](../packages/smrt-android/CLOUD-SESSION.md) or [iOS](../packages/smrt-ios/CLOUD-SESSION.md) hosted session. Android can also opt into a separate confirmed email link. Enforce expiry and single use on the server. |
| Saved servers | [Discover the server](../packages/smrt-web/agents/application-data.md#saved-https-servers) before authentication. Confirm the origin and installation, check both on resume and authenticate each account separately. A public installation ID alone cannot establish trust. |
| Drafts and commands | Use the [shared outbox](../packages/smrt-web/agents/offline-outbox.md#trusted-shell-drafts). Bind pending work to the original account, installation, tenant and destination. Deduplicate retries on the server. |
| Media and uploads | Use [native Android uploads](../packages/smrt-android/UPLOADS.md) for background multipart transfer. The [Swift delivery adapter](../packages/smrt-ios/PACKAGED-CLIENT.md) calls an app-supplied upload service. |
| Local recovery | Use [explicit application transfer](../packages/cli/agents/app-commands.md#private-standalone-transfer) independently of switching servers. Private attachments require a sealed single-tenant SQLite transfer, a trusted owner and a transactional byte driver. |
| System sharing | The [Android device client](../packages/smrt-android/README.md) requests consent before opening the system chooser. Share private files only through temporary read grants. |
| Barcode, speech and local models | Opt into the adapters in the [Android template](../packages/smrt-android/README.md) or [iOS Swift package](../packages/smrt-ios/README.md#native-barcode-speech-and-text-generation). The application chooses fallback behavior. |
| Offline content packs | The app that loads packs owns storage. Use the [integrity, locale fallback and review provenance cases](../packages/smrt-mobile/test/offline/offline-pack.json) when replacing the sample database. |

## Protect existing installations

Product teams own migration of databases, credentials, original media and
pending work. Before changing an installed app, test recovery with a copy of
its old data. Check attachment bytes, reject a different owner or an occupied
destination, interrupt the import and verify rollback. Preserve the original
until the migration succeeds. An upgrade between native builds does not
exercise this migration.

## Framework removal and device qualification

[ADR 0007](../docs/adr/0007-framework-and-application-boundaries.md#removal-order)
requires independent builds, automated checks of retained behavior and
migration of in-repository consumers. Run the [workspace checks](validation.md),
[mobile CI](../.github/workflows/mobile.yml) and shared
[mode conformance cases](../packages/smrt-mobile/test/parity/fixtures/mobile-modes.json).
Verify the installed wire contract and native targets without legacy sources.

Track physical-device results separately in [#6725](https://github.com/happyvertical/smrt/issues/6725)
before claiming production support. The [emulator and WebKit results](https://github.com/happyvertical/smrt/pull/6780)
cover only part of this work.

- Verify browser returns, cookie updates and revocation across process death.
  Exercise permission refusal, interrupted transfers and retries after restart.
- On Android, exercise the camera, removable storage, background uploads,
  installer and signer checks. Test share access after sign-out and expiry.
- On iOS, check file protection across lock and unlock and the device runtime.
  Test camera, speech and model availability on supported hardware.
