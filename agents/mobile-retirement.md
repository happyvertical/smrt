# Retiring the legacy mobile implementations

Scope at [v0.83.4](https://github.com/happyvertical/smrt/releases/tag/v0.83.4)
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
  Users consumes the auth types and Planner declares the package. Remove
  the KMP-only generated-file verification and its
  [packed build dependency](../scripts/packed-consumer.mjs) together with
  the generated framework sources. Prove a clean build without `commonMain`.
- Use the [shared outbox](../packages/smrt-web/agents/offline-outbox.md#trusted-shell-drafts)
  for draft and command recovery, [native Android uploads](../packages/smrt-android/UPLOADS.md)
  for large files, and the [Swift delivery adapter](../packages/smrt-ios/PACKAGED-CLIENT.md)
  for an app-supplied upload service. Retain retry, lost acknowledgement,
  cancellation and account isolation tests. The server must deduplicate.
  The Swift adapter does not provide Android's background multipart uploader.

## Resolve before deleting the source

These are gaps to decide or test, not a requirement to reproduce every legacy API.

| Legacy behavior | Proposed disposition and check |
| --- | --- |
| [Emailed sign-in links](../packages/smrt-capacitor-session/README.md#emailed-sign-in-links-opt-in) | An emailed link can arrive with no pending browser login. Preserve one-use delivery to the intended hosted session, failed-load retry and cold-start handling. Reject a foreign origin, replay and privileged navigation. Keep this separate from the pending OIDC callback. |
| Cookie changes without a navigation | The Android cloud host flushes at browser handoff, page completion and stop. Test a cookie set by a background request followed by immediate process death. Preserve session continuity without granting a hosted page a native bridge. |
| [Saved server discovery](../packages/smrt-capacitor-app/connections.md) | Preserve product, version, capability and pinned installation checks before sending credentials to a user-selected server. Exercise restart and a different server at the same address. The shared connection selector accepts host-verified identities. It does not discover servers. |
| [Local recovery](../packages/smrt-capacitor-app/local.md#recovery-and-transfer) | Compare the standalone runtime's backup and restore with a portable profile including private attachments. Test wrong owner, occupied target, interrupted import and rollback. Keep explicit transfer separate from switching connections. Avoid a second database runtime or a generic SQL bridge. |
| Android system sharing | The old device plugin can share text, links and private files through the system chooser. A file picker covers import only. For export, test user consent, temporary read access and denial after an account change. |
| Native adapters in the old Android library and Swift sample | Extract useful barcode, speech and on-device model implementations from their KMP interfaces into the owning OS packages. Keep optional dependencies out of builds that do not request them. Pairing QR capture alone does not provide general barcode scanning. |
| KMP offline packs | In SMRT the legacy Swift sample and KMP storage adapters exercise the pack store. Neither released native host requires it. Keep integrity, locale fallback and review provenance with the owner that actually loads packs. Avoid carrying the sample database into every shell. |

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
