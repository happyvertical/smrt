# @happyvertical/smrt-android

Package one SMRT application for Android. The test APK runs the app's own
Node server in a dedicated Android process and opens its pages in a WebView.
The app chooses its UI, server routes and permissions. Its local SMRT runtime
owns its data and operations.

## Build a test APK

Use Node 26, JDK 21, Android SDK 36 and an Android NDK. Set `ANDROID_HOME` and
`ANDROID_NDK_HOME` to your installed toolchain. Android 10 or later and ARM64
are required. The build downloads a digest-verified community Node 26.12.1
archive from the [fogtape release](https://github.com/fogtape/nodejs-mobile/releases/tag/v26.12.1-0).
The full archive supplies `node:sqlite`. The package produces debug builds.

Create a `smrt-android.json` alongside the PNG icon:

```json
{
  "version": 1,
  "app": "../field-notes",
  "applicationId": "com.example.fieldnotes",
  "icon": "icon.png",
  "iconBackground": "#334455"
}
```

The `app` path supplies the version from `package.json`. Stage the app's
built server and its JavaScript dependencies in the bundle.

- `resources/app/` contains application files ready to run with Node.
- `resources/licenses/` contains the notices for the bundled code.
- `resources/sidecar-manifest.json` declares the launch entry and routes.
  `args` contains one relative JavaScript path inside `resources/app/`.
  Paths are relative to `resources/` by default. Set
  `"workingDirectory": "app"` for an app-relative entry.

```json
{
  "version": 1,
  "args": ["app/build/index.js"],
  "healthRoute": "/api/health",
  "ownerClaimRoute": "/api/claim",
  "dataDirectory": "runtime",
  "env": {
    "SMRT_APP_SHELL_NAME": "Field Notes"
  }
}
```

Use the supplied loopback `HOST` and `PORT` and app-private `SMRT_DATA_DIR`.
Authorize the initial WebView session through the application's
`ownerClaimRoute`, using its short-lived launch secret. Store app files in
the app-private root. Android stages server updates separately from local
data. Native addons are unsupported. The stager can exclude foreign native
packages that declare Android unsupported.

```sh
smrt-android build --config android --bundle path/to/bundle --out android/dist
adb install -r android/dist/com.example.fieldnotes.dev-0.1.0.apk
```

The app opens in standalone mode by default. Set `"computer": true` to offer
the user a choice between this phone and their paired computer. Each mode
keeps separate WebView storage and data.

## Photos and location

Use a file input with `accept="image/*"` to open Android's photo picker when
available. On older devices the system document picker provides image selection.
A single-image input with `capture` can open Android's camera. Capture prompts
for the camera permission and uses a private temporary file for the
full-resolution result. The application handles selected files and decides
how to validate or persist them.

Location is off by default. Set `"location": true` if the app needs standard
WebView geolocation. Android still asks the user for a location permission
when the ready app origin requests it. The shell does not attach location to
the photo result.

## Migration

Replace `@happyvertical/smrt-android-host` with `@happyvertical/smrt-android`.
Keep the existing test application ID and signing key to update an installed
debug build in place. Set `"computer": true` to retain existing pairing access. Build the app's JavaScript server before running the
Android command, then pass the staged bundle with `--bundle`. An existing
desktop bundle supplies that same resource layout. The Android command does
not build a desktop project.

The earlier Compose library and sample live in `library/` and `sample/`
during the KMP migration. The Android app build uses `project/`.
