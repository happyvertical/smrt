# @happyvertical/smrt-ios

The root SwiftPM `SmrtIos` product owns the native iOS integration. See
[CLOUD-SESSION.md](CLOUD-SESSION.md) for exact hosted routes, named WebKit store,
one-shot Keychain-backed browser return, and configuration. Preserve its
persisted storage namespace. Cloud WKWebView stays bridge-free.

- `Sources/SmrtIosNative/Cloud` and `Tests/SmrtIosNativeTests` ship the cloud
  session and policy/storage tests. Run `swift test` from the repository root.
- `Sources/SmrtIosNative/Media` owns native photo capture and opt-in one-shot
  location. Capture uses a scene-owned presenter and copies selected bytes
  into the app's private directory before the picker releases them. Keep
  location separate from the photo bytes.
- [Native barcode, speech and text generation](README.md#native-barcode-speech-and-text-generation)
  stay native-only. Preserve pairing’s QR filter and the separate opt-in
  `SmrtIosSpeech` and `SmrtIosFoundationModels` products. Check their public
  surface through `Tests/ModeConsumer.swift` against the simulator fixture.
- [Packaged client](PACKAGED-CLIENT.md) runs trusted installed assets without
  Node. Keep its store and device port separate from hosted and paired pages.
  Exercise the WebKit outbox consumer when changing this boundary.
- [Local host](LOCAL-HOST.md) describes the one-app server bundle, native
  entry and loopback owner handoff. Run `node --test packages/smrt-ios/Tests/local-launch.test.mjs`.
- [Desktop pairing](PAIRING.md) uses the same process reservation as standalone.
  Keep the native control channel separate from the ephemeral WebView. Run
  `swift test` for handoff and storage checks.
- `CloudFixture/` preserves the warm/cold WebKit test. The opt-in
  [LocalRuntimeFixture](LocalRuntimeFixture/README.md) checks protected SQLite
  restart and custody refusals. Swift owns the private root in `Sources/SmrtIosNative/Local`.
  Do not add a fallback database opener.

## Legacy KMP sample


SwiftUI design system + native platform adapters for SMRT mobile apps — the iOS
UI/platform half of the KMP mobile foundation. Design: **ADR 0001**
(`docs/content/adr/0001-kmp-mobile-foundation.md`) + extraction plan; epic #1745,
Phase 6 issue #1743 (the locked design record lives as a comment on the issue).

It **consumes the exported `SmrtMobile` KMP framework** (from
`packages/smrt-mobile`) — the piece amaru's iOS never wired up, and the ADR's
riskiest single item. It ships the SwiftUI `MobileTheme` design tokens, the tab
shell scaffold bound to smrt-mobile's `MobileShellState`, and the native adapters
(VisionKit barcode, Speech transcription, Foundation Models on-device LLM, device
capabilities, SQLDelight native driver, Keychain auth storage, ASWebAuthenticationSession
auth launcher). Seed provenance: amaru's SwiftUI shell + `FieldOpsStyle` +
`FieldOpsTalkBridge`, hardened per **productionize, don't lift**.

## Layout

XcodeGen two-target project orchestrated by turbo through `package.json` — no
Gradle (the divergence from `smrt-android`, which is a Compose/Gradle module). The
reusable foundation is a static Swift library; the sample app is the single link
point for the KMP framework, so there are no duplicate static symbols.

- `Sources/SmrtIos/Theme/MobileTheme.swift` — design tokens (`MobileColors`,
  `MobileStatusColors`, `MobileSpacing`, `MobileTypography`, `MobileShapes`),
  delivered via SwiftUI `@Environment` (the analog of Compose CompositionLocals),
  plus `MobileTheme`/`MobileSectionLabel`/`MobileResultCard`/`MobileStatusPill`.
  Values are **identical to smrt-android's `MobileTheme.kt`** — one design system.
- `Sources/SmrtIos/Shell/MobileShellScaffold.swift` — the tab shell bound to
  smrt-mobile's shared `MobileShellState` (not an unbound `TabView`), + `MobileTabHeader`.
- `Sources/SmrtIos/State/MobileObservableState.swift` — the `ObservableObject`
  bridge for exported `MobileStateHolder` instances. It owns and closes the
  Kotlin observation subscription and publishes updates on the main actor.
- `Sources/SmrtIos/Platform/` — the adapters, each conforming to a smrt-mobile
  exported seam: `CryptoKitSha256Hasher` (`Sha256Hasher`), `KeychainAuthStorage`
  (`AuthStorage`), `WebAuthSessionLauncher` (`ExternalAuthLauncher`),
  `NativeSqlDriverFactory` (over the framework's `SmrtMobileIos`),
  `IOSDeviceCapabilityAdapter` (`DeviceCapabilityAdapter`),
  `DataScannerBarcodeScanner` (`BarcodeScanner`, **net-new** + `BarcodeScannerPreview`),
  `FoundationModelsLanguageModel` (`OnDeviceLanguageModel`), `IOSSpeechTranscriber`
  (`SpeechTranscriber`), and `IOSEvidenceCaptureAdapter`
  (`EvidenceCapturePlatformAdapter`; drive-to-completion `captureOrPickPhoto` —
  delegates to native photo capture, stores the photo in `Documents/Evidence/`,
  and maps its SHA-256 pin and optional location sidecar to the KMP contract), plus
  `FoundationEvidenceByteSource`, which loads those app-private files at queue
  flush time and uses `SmrtMobileIos.byteArray(NSData)` for one native bulk copy
  into Kotlin memory (#1896).
- `Sample/SmrtIosSample/` — the demo app proving real shared logic (durable pack
  store + write-queue, adapters, evidence capture, theme/shell). Never published.
- `Tests/SmrtIosTests/` — XCTest over the pure seam-vocabulary mappings.
- `project.yml` — XcodeGen spec. `Frameworks/SmrtMobile.framework` is staged by
  the validator; both are git-ignored.

## Commands

```bash
pnpm build                 # = validate:ios — structural, SDK-free (CI lane a, every PR)
pnpm validate:ios
pnpm validate:ios:native   # real build: Gradle framework → XcodeGen → xcodebuild + tests (macOS)
```

`validate:ios:native` needs macOS + Xcode + XcodeGen, and `JAVA_HOME` (JDK 21) +
`ANDROID_HOME` for the smrt-mobile Gradle framework build. CI: `validate:ios`
(structural) runs on every PR via turbo build; `.github/workflows/mobile.yml` runs
the native lane on `macos-latest`, path-filtered to `packages/smrt-ios/**`.

## Conventions

- Swift 5 language mode; iOS deployment target 17.0 (Foundation Models is
  weak-linked, `@available(iOS 26)`).
- Adapters conform to smrt-mobile's **exported Obj-C protocols** — Kotlin/Native's
  `swift_name` gives clean Swift names (`Sha256Hasher`, not `SmrtMobileSha256Hasher`).
  `suspend` → Swift `async throws`; `fun interface` → a protocol (implement as a
  class, not a closure); Kotlin listener defaults do not carry over.
- Availability adapters report **on-device truth only** — the Foundation Models
  bridge emits `available` / `model_not_ready` / `hidden_unavailable` and **never**
  `api_fallback_available` (that is app policy; mirrors `GeminiNanoLanguageModel`).
- Design tokens are byte-identical to smrt-android; keep the two in sync.
- The Keychain auth storage matches Android's durability: writes committed before
  return, `kSecAttrAccessibleAfterFirstUnlock` so pending-auth survives process death.

## Gotchas

- **SQLite extension symbols.** SQLDelight's native-driver (SQLiter) references
  `sqlite3_load_extension` / `sqlite3_enable_load_extension`, which Apple's iOS
  `libsqlite3` stub omits. `project.yml`'s `OTHER_LDFLAGS` resolves them at runtime
  with `-Wl,-U,_sqlite3_load_extension -Wl,-U,_sqlite3_enable_load_extension`
  (plus `-lsqlite3`). Without it the app fails to link.
- **`SmrtMobileIos` factories.** Swift cannot instantiate Kotlin/Native types
  (`NativeSqliteDriver`, the Ktor `Darwin` engine), so smrt-mobile's `iosMain`
  hands Swift a wired `SmrtMobileDatabase`/`MobileApiClient`/pack-store/queue via
  the exported `SmrtMobileIos` object. Construct shared services through it.
- **Framework arch.** The validator builds the **simulator** framework
  (`iosSimulatorArm64`); device builds / an XCFramework are distribution follow-ups.

## Standards exemptions (documented per scripts/check-standards.mjs)

This package is in the `NON_TYPESCRIPT_PACKAGES` set (see
`docs/content/standards.md` §1), which exempts it from the TypeScript-shape
requirements: no `vitest.config.ts` and no vitest `test` scripts (tests are Swift
XCTest, run by the `mobile.yml` macOS lane), no `typecheck` script (the Swift
compiler typechecks), and no `dist` in `files` (nothing publishes to npm:
`private: true`; SPM/Maven distribution deferred per the ADR 0001 Phase 0 record).
It stays in the changesets fixed group so its version rides the release train. A
package-level `turbo.json` widens the `build` (= `validate:ios`) inputs.
