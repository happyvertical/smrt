# @happyvertical/smrt-android

Package one smrt application for Android. Choose how it runs in
`smrt-android.json` and pass a staged server with `--bundle` only when needed.

| Build | Inputs | Device access |
| --- | --- | --- |
| [Hosted](CLOUD-SESSION.md) | `cloud` | None |
| [Packaged client with native operations](#build-a-packaged-client) | `client` with `auth` or `updates` | Opt-in, works without a local server |
| Packaged client with API access | `client` and `clientOrigin` | Packaged pages only |
| [Packaged client with user-selected servers](SERVER-API.md) | `client` and `serverApi`, optional `cloud` and `pairedApi` | Native confirmation and approved API routes |
| Packaged client and hosted sign-in | `client` and `cloud` | Packaged pages only |
| Standalone | `--bundle` | Opt-in, local server pages |
| Packaged client with optional local server | `client`, `--bundle` and optional `cloud` | Packaged and trusted local server pages |

Add `"computer": true` to a server build for desktop pairing.
Hosted and paired pages always have separate browser storage and no device bridge.
To keep the installed UI and authenticate each person on the desktop, add
[`pairedApi.routes`](PAIRED-API.md) to a packaged client. The desktop checks
the paired device separately from the application session.

## Build a packaged client

Use this for offline capture and later delivery in one installation. Build
the app's static frontend into its own directory. The following example
includes the [hosted browser](CLOUD-SESSION.md) as a second, isolated surface.
For API access without a hosted browser, replace `cloud` with `clientOrigin` as described below.

```json
{
  "version": 1,
  "app": "../field-notes",
  "applicationId": "com.example.fieldnotes",
  "icon": "icon.png",
  "iconBackground": "#334455",
  "client": "../field-notes/site",
  "media": true,
  "files": true,
  "cloud": {
    "home": "https://cloud.example.com/",
    "signIn": "https://cloud.example.com/auth/provider",
    "authorization": "https://accounts.example.com/oidc/authorize",
    "callback": "https://cloud.example.com/auth/provider/callback"
  }
}
```

```sh
smrt-android build --release --config android --out android/dist
```

Use Node 26 **on the build machine**, JDK 21 and Android SDK 36. Set
`ANDROID_HOME` to the SDK root. This APK needs no NDK or server bundle
and contains no embedded Node. The `app` directory provides the version
and display name from `package.json`. Paths resolve from the config file.

- Put a regular `index.html` in `client` and include only public assets.
  Use letters, digits and `_@.+~-` in path segments. The builder rejects
  hidden files, symbolic links, `node_modules`, `package.json` and overlap
  with the build work directory. Keep data and credentials out of the APK.
- Use separate packaged scripts such as `<script type="module" src="/_app/main.js"></script>`.
  Inline and remote scripts, frames, workers and form submissions are blocked.
  The packaged page can fetch data from just the HTTPS origin of
  `cloud.home`. For API access without a hosted browser, replace the entire
  `cloud` object with `"clientOrigin": "https://api.example.com"`. The
  origin must be canonical, with no trailing slash, path or credentials.
  The builder requires `client` and rejects combining `clientOrigin` with
  `cloud`. Omitting both blocks direct remote requests from the WebView.
- For a choice of HTTPS installations in one build, add [`serverApi`](SERVER-API.md).
  Android checks the public descriptor before each request. The user confirms
  the origin and installation in a native prompt. This separate API leaves
  the WebView policy and the configured Cloud sign-in unchanged.
- Configure CORS on that API for `https://appassets.androidplatform.net`.
  Other apps can also use that origin. Authenticate every API request.
  Native upload, authorization and update endpoints operate separately and
  never grant the page direct network access.
- The packaged page runs without starting a server. **Cloud** opens the
  isolated site. **Offline** opens the packaged page directly, even after
  a cold App Link or when a paired desktop is the saved launch choice.
  It leaves that choice unchanged. Save drafts before leaving a page.
  Adding `--bundle path/to/bundle` also offers **On this device**, which
  starts the local server on demand.
- Enable [native authorization](NATIVE-SESSION-RELEASE.md#authorization) and
  [uploads](UPLOADS.md) for background delivery. The hosted login establishes
  a site cookie. Only trusted code can request a separate native grant or
  resume the upload queue. Register distinct verified App Links for
  `cloud.callback` and `auth.redirectUrl`. A port change alone is insufficient.

Keep one application ID, signing lineage and a higher version code for
[an in-place upgrade](NATIVE-SESSION-RELEASE.md#release-artifacts).
Preserve pending work with stable capture and file IDs, account, tenant and
destination. If the server is unavailable, return to the packaged page.
After a failed update, ship a corrected build with a higher version code
and the same signing lineage. Clearing storage or uninstalling destroys local work.

## Check the installed capabilities

Each build writes `<apk>.capabilities.json` next to the APK. In a packaged
client the same JSON is available at the reserved path `/smrt-shell.json`.
The six booleans describe available features. They carry no identifiers,
tokens, active session, server URLs or permissions.

```ts
import { resolveShellCapabilities } from '@happyvertical/smrt-web';

const offer = await (await fetch('/smrt-shell.json')).json();
const capabilities = resolveShellCapabilities({ preset: 'offline-capable' }, offer);
```

The example requires both packaged and hosted pages. For `clientOrigin`
builds, request `{ preset: 'offline-capable', hostedUI: false }`.
The `cloud` flag reports cloud service support via a local server, a
configured site, `clientOrigin`, `serverApi`, or a native authorization or update
operation. It grants no WebView access. A `computer` build enables
`paired` independently of the `hostedUI` cloud browser. That flag describes a
desktop page. Use `createPairedApi(request).available()` to check for the
separate API transport in a packaged client.

The builder rejects a static client with no execution target. Supply
`--bundle` for a fully local app, `cloud` or `clientOrigin` for HTTPS access,
or a native `auth` or `updates` operation. Media capture alone is not an
execution target. A configured service can be offline at launch. Native
permission checks still apply to every operation.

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

Each capability is opt-in in `smrt-android.json`. Only the trusted packaged
client or the app's local server can call the bridge from its main frame.
Paired-computer pages use the separate computer session.

| Option | Behavior |
| --- | --- |
| `"media": true` | Full-resolution photo capture, file-backed video capture, and photo selection. Camera use requires the user's permission. |
| `"files": true` | Pick files or import a folder through Android's document picker, including removable storage offered by the system. |
| `"share": true` | Confirm a share and open the Android system chooser. Sharing a private file also requires `media` or `files`. |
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

Import the packaged `@happyvertical/smrt-android/media`,
`@happyvertical/smrt-android/uploads`, `@happyvertical/smrt-android/auth`, and
`@happyvertical/smrt-android/updates` clients from the app. For example:

```ts
import { connectNativeDevice, createDeviceMedia, type NativeMessagePort } from '@happyvertical/smrt-android/media';
import { createNativeUploads } from '@happyvertical/smrt-android/uploads';
import { createNativeAuth } from '@happyvertical/smrt-android/auth';
import { createNativeUpdates } from '@happyvertical/smrt-android/updates';

const host = window as Window & { smrtNative?: NativeMessagePort };
const device = connectNativeDevice(host.smrtNative);
const media = createDeviceMedia(device.request, { origin: location.origin });
const uploads = createNativeUploads(device.request);
const auth = createNativeAuth(device.request);
const updates = createNativeUpdates(device.request);
```

The message port is `window.smrtNative`. It takes JSON messages containing
`id`, `method`, and optional `params`. Replies carry the same `id` with a
`result` or an `error` with `code` and `message`. The shared mobile client
maps `media.capturePhoto`, `media.captureVideo`, `media.pickPhotos`,
`files.pick`, `files.pickTree`, `files.metadata`, `files.open`,
`files.delete`, `share` and `location.get` to application-facing methods.
Pass `requestPermission: true` to allow Android to prompt for location.

Call `await media.share({ text, url, fileId })` from a user action. Supply
text, an HTTPS link or one native file ID. An optional `title` sets the
subject. Android asks for confirmation and lets the user choose the recipient.
The promise resolves when the chooser opens. Cancellation of the initial
confirmation rejects with `cancelled`. The host cannot confirm delivery.

The recipient gets a temporary read grant for that file. New opens stop
after two minutes, a new file share, navigation, sign-out or a change in
file ownership. An app that already opened the file can retain a copy.
Authenticated builds require the packaged client's owner-aware file store
for private sharing. Builds with no native authentication use local device
handles. Keep application account and tenant checks in the product.

See [native sign-in and verified updates](NATIVE-SESSION-RELEASE.md) and
[resumable uploads](UPLOADS.md) for the other opt-in capabilities. Uploads
require a matching auth grant and at least one native media or file input.

## Optional Kotlin adapters

For apps with native Android UI, list the adapters you use in
`smrt-android.json`, for example `"adapters": ["barcode", "speech", "nano"]`.
The default list is empty. Hosted-only builds reject the option. The adapters
have no WebView methods. Only pairing and
`barcode` pull in CameraX and ML Kit barcode scanning.

Use the Kotlin classes in `com.happyvertical.smrt.android` from your own
native code. The CLI stages the Gradle template at `<out>/work/project`.
Keep your source in your app and apply it to `app/src/main/kotlin` after
each staging pass. Rebuild that project with `sh gradlew :app:test :app:assembleRelease`
and validate its unsigned output separately. The CLI's initial APK contains
only the template and the selected adapters.

- **barcode** adds the camera permission. Check
  `MlKitBarcodeScanner.isAvailable(context)`, request camera access and bind
  your own CameraX preview. For EAN-13, create
  `val scanner = MlKitBarcodeScanner(setOf(MlKitBarcodeScanner.Format.EAN_13)) { result -> /* handle Result<Scan> */ }`
  and call `analysis.setAnalyzer(context.mainExecutor, scanner)`. An empty
  set accepts all supported formats. Call `analysis.clearAnalyzer()` and
  `scanner.close()` on the main thread when the screen stops.
- **speech** adds microphone access. Request permission, check
  `AndroidSpeechTranscriber(context).isAvailable()`, then call
  `transcriber.listen("en-CA") { partial -> display(partial) }` from a
  coroutine. It returns the final transcript. Cancel the job when leaving
  the screen. Requires Android 12 or newer and an on-device recognizer.
- **nano** adds the ML Kit GenAI Prompt dependency. Call
  `val model = GeminiNanoLanguageModel()` and use `model.generate(prompt)`
  only when `model.availability()` returns `GeminiNanoLanguageModel.Availability.AVAILABLE`.
  Downloadable and downloading models report `NOT_READY`. The adapter
  requests no download and has no cloud fallback.

## Migration

Replace `@happyvertical/smrt-android-host` with `@happyvertical/smrt-android`.
Keep the existing test application ID and signing key to update an installed
debug build in place. Set `"computer": true` to retain existing pairing access and
`"media": true` to enable photo capture. Build the app's JavaScript server before running the
Android command, then pass the staged bundle with `--bundle`. An existing
desktop bundle supplies that same resource layout. The Android command does
not build a desktop project.

Applications that used the former Compose sample should own their screens
and navigation. Use the Android build command to stage one application
and enable only the [native adapters](#optional-kotlin-adapters) it needs.
The hosted template uses the same Gradle wrapper as the local application.
