# @happyvertical/smrt-android

Package one smrt application for Android. Build a standalone app with an
optional paired desktop connection, or a [hosted HTTPS app](CLOUD-SESSION.md)
with browser sign-in. The hosted build needs only the app metadata, icon
and cloud endpoints. It has no server bundle or native device bridge.

## Build a standalone test APK

The standalone APK runs the app's own Node server in a dedicated Android
process and opens its pages in a WebView. The app chooses its UI, server
routes and permissions. Its local smrt runtime owns its data and operations.

Use Node 26, JDK 21, Android SDK 36 and an Android NDK. Set `ANDROID_HOME` and
`ANDROID_NDK_HOME` to your installed toolchain. Android 10 or later and ARM64
are required. The build downloads a digest-verified community Node 26.12.1
archive from the [fogtape release](https://github.com/fogtape/nodejs-mobile/releases/tag/v26.12.1-0).
The full archive supplies `node:sqlite`. The default build produces a debug
APK. Add `--release` for an [unsigned release APK](NATIVE-SESSION-RELEASE.md#release-artifacts).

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

## Build an unsigned release APK

```sh
smrt-android build --release --config android --bundle path/to/bundle --out android/dist
```

For the example above with version `0.1.0`, this produces
`android/dist/com.example.fieldnotes-0.1.0-unsigned.apk`. The hosted
build accepts the same flag without `--bundle`. The release APK uses the
configured application ID and leaves signing to the app owner. The default
debug build keeps its separate `.dev` identity and data. See the
[release steps](NATIVE-SESSION-RELEASE.md#release-artifacts) for toolchain,
alignment, signing and upgrade checks.

## Native capabilities

Each capability is opt-in in `smrt-android.json`. The exact bundled
application origin can call the native bridge from its main frame.
Paired-computer pages use the separate computer session.

| Option | Behavior |
| --- | --- |
| `"media": true` | Full-resolution photo capture, file-backed video capture, and photo selection. Camera use requires the user's permission. |
| `"files": true` | Pick files or import a folder through Android's document picker, including removable storage offered by the system. |
| `"location": true` | Query location explicitly, with separate precise, approximate, denied and unavailable results. |

The regular HTML file chooser remains available. A single-image input with
`capture` launches the camera when `media` is enabled. Ordinary image inputs
open the system photo picker when available.

A native import copies the selected file into private storage. The result
contains an opaque ID, a display name, media type, size and optional folder
relative path. Reopen or delete that ID after a restart. The bridge serves
bytes as a short-lived same-origin stream using a document-local URL.
Persist the ID and reacquire the URL when you need to read it. Apps can
stream directly to their own consumers and keep large files out of WebView
memory.

Import the packaged `@happyvertical/smrt-android/media` and
`@happyvertical/smrt-android/uploads` clients from the app. For example:

```ts
import { connectNativeDevice, createDeviceMedia, type NativeMessagePort } from '@happyvertical/smrt-android/media';
import { createNativeUploads } from '@happyvertical/smrt-android/uploads';

const host = window as Window & { smrtNative?: NativeMessagePort };
const device = connectNativeDevice(host.smrtNative);
const media = createDeviceMedia(device.request, { origin: location.origin });
const uploads = createNativeUploads(device.request);
```

The message port is `window.smrtNative`. It takes JSON messages containing
`id`, `method`, and optional `params`. Replies carry the same `id` with a
`result` or an `error` with `code` and `message`. The shared mobile client
maps `media.capturePhoto`, `media.captureVideo`, `media.pickPhotos`,
`files.pick`, `files.pickTree`, `files.metadata`, `files.open`,
`files.delete` and `location.get` to application-facing methods.
Pass `requestPermission: true` to allow Android to prompt for location.

See [native sign-in and verified updates](NATIVE-SESSION-RELEASE.md) and
[resumable uploads](UPLOADS.md) for the other opt-in capabilities. Uploads
require a matching auth grant and at least one native media or file input.

## Migration

Replace `@happyvertical/smrt-android-host` with `@happyvertical/smrt-android`.
Keep the existing test application ID and signing key to update an installed
debug build in place. Set `"computer": true` to retain existing pairing access and
`"media": true` to enable photo capture. Build the app's JavaScript server before running the
Android command, then pass the staged bundle with `--bundle`. An existing
desktop bundle supplies that same resource layout. The Android command does
not build a desktop project.

The earlier Compose library and sample live in `library/` and `sample/`
during the KMP migration. The Android app build uses `project/`.
