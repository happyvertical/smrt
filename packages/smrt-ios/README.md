# @happyvertical/smrt-ios

Use the root `SmrtIos` SwiftPM product for the native Swift platform surface on iOS 17+. It includes the [cloud browser session](CLOUD-SESSION.md) and native camera, photo picker, and one-shot location. Cloud pages have no native JavaScript bridge. To use native capture, provide a presenter from the app's scene and a directory in its private container. Add the camera usage description when the app chooses camera access. The system photo picker supplies one selected image without broad library permissions. Location requires `NativePhotoLocation(enabled: true)`, a location usage description, and user permission. The app decides when to request it and where to put the sidecar. A reading exposes a portable state of `granted`, `approximate`, `denied` or `unavailable`. Picked files can retain metadata already present in the original image.

The [packaged client](PACKAGED-CLIENT.md) runs an installed frontend without
Node. Its trusted main frame can capture photos and submit queued work to an
authorized host service. Use it alongside a separate hosted session.

The opt-in [local iOS host](LOCAL-HOST.md) opens one bundled SvelteKit app
in WKWebView with protected storage and an embedded Node runtime supplied by
the app. It is verified on the simulator.

The [paired desktop host](PAIRING.md) connects to the same app on the
user's computer. Its native SwiftUI controls support scanning or pasting a
ticket, retrying a connection and forgetting the computer.

The standalone [embedded Node simulator diagnostic](LocalRuntimeFixture/README.md) checks the native app-private storage boundary. It verifies secure SQLite restart with a compatible SDK and explicit refusal with the earlier SDK. Standalone distribution still requires the matching app runtime and physical-device qualification.

## Native barcode, speech and text generation

Use these SwiftPM APIs from native controls. They expose no JavaScript bridge
to hosted or paired pages. The [consumer fixture](Tests/ModeConsumer.swift)
shows the public imports and calls.

- **Barcode** comes with `SmrtIos` and shares the VisionKit scanner used by
  pairing. Add `NSCameraUsageDescription`, check `NativeBarcodeScanner.isSupported`
  and present `NativeBarcodeScanner(formats: [.ean13, .code128])` from a user
  action. Dismiss after the first result or to cancel. Omitting the filter
  accepts all supported formats. An explicit empty set fails before camera
  access. Pairing accepts QR only.
- **Speech** requires the separate `SmrtIosSpeech` product and both
  `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription`.
  Retain a `NativeSpeechTranscriber` and call `try await transcriber.transcribe(locale:onPartial:)`.
  Use `finish()` to end microphone input and await the final text, or cancel
  the task to discard it. The adapter manages a recording audio session.
  Cancel when leaving the capture screen. Unsupported on-device locales
  fail without sending audio to a server.
- **Text generation** requires the separate `SmrtIosFoundationModels` product.
  Check `NativeLanguageModel.availability` and call
  `try await NativeLanguageModel.generate(prompt:)`. Each request uses a fresh
  local session on eligible devices with iOS 26+ and Apple Intelligence
  enabled. Earlier SDKs and OS versions report unavailable. The app owns
  prompts, output interpretation and any decision to offer a remote service.

The Swift tests exercise filtering, permission refusal, teardown, cancellation
and model outcomes. The simulator build checks public linkage. Test real
camera, microphone, supported locales and model readiness on eligible hardware
before relying on them in a release.

## Migration

Replace the former `SmrtCloudBrowser` SwiftPM product and module import with
`SmrtIos` from the repository root. Reuse your existing WebKit storage
namespace and browser-return configuration.

Applications that used the former SwiftUI sample should own their navigation,
screens and storage policy. Link the SwiftPM products above directly. Choose
the hosted, standalone or paired host for each connection and keep the same
private storage namespace when upgrading an existing installation.

## Validation

From the repository root, run `pnpm --filter @happyvertical/smrt-ios build`
for structural and launch tests. On macOS run `swift test` and use the
[mobile workflow](../../.github/workflows/mobile.yml) to compile the unsigned
simulator fixture and typecheck the public hosts and optional products.
