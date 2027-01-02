# @happyvertical/smrt-android

Android integration for one SMRT app under [ADR 0007](../../docs/adr/0007-framework-and-application-boundaries.md).
Apps provide static assets, a built server or cloud endpoints and decide product policy. Keep runtime
execution in SMRT and OS integration in this package.

- `bin/` and `lib/` hold the build command and its staging logic. `project/`
  is an APK template copied to the output folder. The published package only
  guarantees an executable bit on the command.
- Keep native manifest grants identical across debug and release. Build
  [unsigned release APKs](NATIVE-SESSION-RELEASE.md#release-artifacts) with
  `--release`. Run `pnpm test:packed:release` for packaged release checks.
  After building `smrt-web`, run `node test/packed-release.mjs --with-web` to
  check generated offers against its packed resolver. Signing stays separate.
- `cloud/app/` is the isolated [hosted shell](CLOUD-SESSION.md). Stage only
  the shared Gradle wrapper, icons and themes for hosted-only builds. A
  [packaged client](README.md#build-a-packaged-client) can also include this
  activity in its own process. Keep the bridge out of hosted pages and the
  packaged UI independent of server startup. Run `sh project/gradlew -p cloud :app:testDebugUnitTest :app:lintDebug`
  for repository checks and `pnpm test:packed` to exercise the staged template.
- `ServerService` owns the Node process for local mode. Keep the start timeout,
  bounded crash recovery, and readiness report from the process that actually
  opened the port. The launch secret must never reach another listener or logs.
- The canonical app-private root has mode 0700 under Android's data directory.
  Keep server versions apart from the existing data and state directories
  during updates. The separate computer mode may not read or write them.
- The local app WebView stays on its exact loopback origin. Open other navigation
  outside the WebView. Keep render process recovery and cookie flushing.
- Native capture uses a scoped temporary URI. Location is opt-in at build time
  and by user permission at runtime. Keep permission and device results
  independent of application models.
- Run `pnpm test` for platform tooling and phone pairing, and `pnpm test:packed`
  with the installed SDK and NDK for APK validation. The T2 coverage check
  measures the shipped JavaScript tools and platform entry points. Keep
  Gradle, JVM and packed installation checks alongside the line floor.

## Native validation

Run `pnpm validate:android` without a platform SDK. With JDK 21 and
Android SDK 36, use the wrapper under `project/` for both checkout targets.

```sh
for target in project cloud; do
  sh project/gradlew -p "$target" :app:testDebugUnitTest :app:lintDebug || exit 1
done
```

Both targets consume the [shared mode fixtures](../smrt-mobile/test/parity/fixtures/mobile-modes.json).
Keep all optional adapters under test in the checkout. A staged application
includes only the adapters requested by its owner. The Android Gradle plugin
in `project/build.gradle.kts` provides Kotlin for both templates.
