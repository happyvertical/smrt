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

## Native validation

Run `pnpm validate:ios` for SDK-free structural and launch checks. On macOS,
run `swift test` at the repository root and follow the
[mobile workflow](../../.github/workflows/mobile.yml) for the unsigned simulator
build and public consumer typecheck. Keep the mobile parity fixture shared
with the Android tests. SwiftPM resolves the shared location type from
`packages/smrt-mobile/src/ios`.
