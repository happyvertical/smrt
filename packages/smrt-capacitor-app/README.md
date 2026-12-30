# @happyvertical/smrt-capacitor-app

Kit for **bundled** Capacitor apps where a static web app ships inside the
installer, opens offline, and authenticates against an API with opaque bearer
sessions. Live-site WebView cookie shells continue to use
`@happyvertical/smrt-capacitor-session`.

## Shell kit (`./config`, `./bundle`, `./validate`)

```ts
import { defineBundledAppConfig } from '@happyvertical/smrt-capacitor-app/config';

export default defineBundledAppConfig({
  appId: 'com.example.fieldapp',
  appName: 'Field App',
  environment: 'production',
  apiBaseUrl: 'https://api.example.test',
  webDir: 'www',
  allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
  allowedPermissions: ['android.permission.INTERNET'],
});
```

Copy a built static web app into the Capacitor shell:

```bash
smrt-capacitor-app bundle --source ../web/build --target ./www
```

Validate the synced shell project in CI without the Android SDK or Gradle.
The validator checks the Gradle merged manifest when present (or unions the
host manifest with synced plugin manifests, including this package's own
`android/src/main/AndroidManifest.xml`), honoring host `tools:node="remove"`
entries. Strip unused `CAMERA`, `RECORD_AUDIO`, `ACCESS_COARSE_LOCATION`, or
`ACCESS_FINE_LOCATION` permissions if they are not in `allowedPermissions`:

```bash
smrt-capacitor-app validate \
  --project . \
  --app-id com.example.fieldapp \
  --env production \
  --allow-plugin SmrtSecureStorage \
  --allow-plugin SmrtDevice \
  --allow-permission android.permission.INTERNET
```

## Secure token storage (`./storage`)

Use `createSecureTokenStore()` in the web app. Inside a Capacitor Android shell
it delegates to `SmrtSecureStorage` (AES-256-GCM encrypted with an
Android Keystore key, persisted synchronously via `commit()` so tokens survive
app restart and clear immediately on sign-out). In a browser it falls back to
Web Storage (and memory if storage throws). Set `android:allowBackup="false"` on
the host `<application>` so Keystore-wrapped preferences are not copied across
devices where the key does not exist.

## Unified device bridge (`./device`)

Use `createDeviceBridge()` in the web app. It exposes camera photo-to-file,
video capture by file path (never bridging raw bytes), location with explicit
`granted` / `approximate` / `denied` permission states, file picking, SAF
folder/card-reader/USB import (`ACTION_OPEN_DOCUMENT_TREE`), durable readback
for offline replay queues, and share. Hosts not using camera, microphone, or
location may strip unused manifest permissions with `tools:node="remove"`.

## Media upload queue (`./upload`)

Use `createUploadQueue()` to send large files, such as recorded video, to your
own API. It takes a file reference from the device bridge, sends the file in
parts straight to storage through URLs your server signs, and picks up where it
stopped after a dropped connection: on every start it asks the server which
parts arrived and sends only the rest.

```ts
import { createDeviceBridge } from '@happyvertical/smrt-capacitor-app/device';
import { createSecureTokenStore } from '@happyvertical/smrt-capacitor-app/storage';
import { createUploadQueue } from '@happyvertical/smrt-capacitor-app/upload';

const device = createDeviceBridge();
const tokens = createSecureTokenStore();
const uploads = createUploadQueue({ device, tokens });

const api = 'https://api.example.test/media/uploads';
const protocol = {
  createUrl: api,
  statusUrl: `${api}/{uploadId}`,
  signPartsUrl: `${api}/{uploadId}/parts`,
  commitUrl: `${api}/{uploadId}/commit`,
  abortUrl: `${api}/{uploadId}/abort`,
};

// When the app opens, and again after sign-in.
await uploads.resume();

const stop = uploads.subscribe((upload) => {
  console.log(upload.fileName, upload.state, upload.partsDone, upload.partCount);
});

const video = await device.captureVideo();
const queued = await uploads.enqueue(video, protocol);
```

`enqueue` returns at once; the queue sends in the background and reports each
change to subscribers. `list()` returns every upload, `retry(id)` tries a
waiting or failed one again, `cancel(id)` stops one and tells the server, and
`remove(id)` forgets a finished one.

An upload is `queued`, `sending`, `verifying`, `waiting`, `needs-sign-in`,
`done`, `failed` or `cancelled`. `waiting` means a lost connection or server
trouble and is tried again on the next `resume()` or `retry(id)`.
`needs-sign-in` means the server refused the bearer: sign in, then call
`resume()`. `failed` means the server rejected the upload.

The bearer is read from secure storage (`protocol.tokenKey`, by default the
session token key) and sent to the API only. Every API URL must be `https`, on
the same origin as `createUrl`, without credentials, and all but `createUrl`
must carry `{uploadId}` in the path or query. Part URLs may be on any `https`
host; they never receive the bearer, and `authorization`, `cookie`,
`proxy-authorization`, `host`, `content-length` and `transfer-encoding` headers
the server lists for a part are dropped.

### What the server implements

Every API call carries `Authorization: Bearer <token>` and JSON.

| Call | Request | Response |
| --- | --- | --- |
| `POST createUrl` | `{ captureId, sha256, sizeBytes, contentType, fileName, capturedAt?, ...createFields }` | `{ upload: { uploadId, partSize, status } }` |
| `GET statusUrl` | | `{ upload: { status, message? }, receivedParts: number[] }` |
| `POST signPartsUrl` | `{ parts: [{ partNumber, sha256 }] }` | `{ expiresInSeconds?, parts: [{ partNumber, url, headers? }] }` |
| `PUT part url` | the part's bytes, with `headers`, no bearer | 2xx |
| `POST commitUrl` | `{}` | `{ upload: { status } }` |
| `POST abortUrl` | `{}` | any 2xx |

`create` is idempotent on `captureId`: the same capture and file returns the
same upload. `sha256` values are lower-case hex. Part numbers start at 1 and
every part but the last is `partSize` bytes. Parts are signed four at a time,
and a URL within 30 seconds of `expiresInSeconds` (300 when omitted) is signed
again instead of used. After `commit` the queue polls `statusUrl` until the
status is one of `statuses.complete` or `statuses.failed`. The default status
words are `uploading`, `verifying`, `complete`, and `failed` or `aborted`; set
`protocol.statuses` where your server's differ.

### On Android

The native plugin is named `SmrtUpload`; add it to `allowedPlugins` (and to
`--allow-plugin` when validating). It reads the file from its path on the
device, so no file bytes cross the Capacitor bridge, and it keeps sending with
the app in the background or the screen off.

On Android 14 and later the native side runs the queue as a user-initiated
data transfer job, which Android restarts after a failed attempt or a killed
process. Android does not reliably restart that job after a reboot, so call
`resume()` every time the app opens. On Android 13 and earlier a
`dataSync` foreground service sends the queue; if Android kills the process the
upload continues when the app is next opened.

On some devices (seen on a Samsung phone running Android 15) a user-initiated
transfer that Android stops for lost connectivity while the app is hidden and
the screen is off can stay stopped after the network returns, until the app is
next opened. The queue keeps the upload resumable and, when the app comes to
the front, resumes it from the parts the server holds. Tell people to open the
app to continue an upload that has stopped.

The native code is covered by plain-Java tests against a local HTTP server and
compiles and lints under Gradle. The job path has been run on one Android 15
phone: uploads of up to 1 GiB survived a server outage and a killed process
with no part sent twice. The foreground-service path has not been run on a
device.

The package manifest now also declares `INTERNET`, `ACCESS_NETWORK_STATE`,
`RUN_USER_INITIATED_JOBS`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_DATA_SYNC` and `WAKE_LOCK`. A host that uses the queue adds them to
`allowedPermissions`; a host that does not strips them with
`tools:node="remove"`, or `validate` reports them. A host whose `minSdk` is 34
or higher can strip the two foreground-service permissions and `WAKE_LOCK`. The queue does not
ask for the notification permission: without it the upload still runs, and
Android lists it in its own task manager instead of showing progress.

The notification text comes from the string resources
`smrt_upload_channel_name`, `smrt_upload_notification_title` and
`smrt_upload_notification_waiting`; declare strings with the same names in the
host app to translate or reword them.

Plain `http:` API and part URLs are accepted only in a debuggable build. Such
a build also needs the host app's network security config to permit cleartext
traffic for that host.

Retrying a failed upload calls `create` again for the same capture, so the
server must start a new attempt there (see the contract above).

### In a browser

The fallback sends only while the page is open, one upload at a time. The
bucket needs a CORS rule that allows `PUT` from the page's origin. The queue is
kept in memory unless you pass a `store`
(`createWebStorageUploadRecordStore(localStorage)` keeps it between page
loads). A file reference without a SHA-256 is hashed in the page, up to 512 MiB;
larger files fail there.

## Signed APK releases (`./release`)

Sign a release APK using credentials supplied via environment variables or
secret files (`SMRT_APK_KEYSTORE`, `SMRT_APK_KEY_ALIAS`, and
`SMRT_APK_KEYSTORE_PASSWORD_FILE` or `SMRT_APK_KEYSTORE_PASSWORD`) without
printing secret values, then emit a checksum sidecar and version manifest JSON
compatible with `@happyvertical/smrt-capacitor-session`'s `installUpdate`:

```bash
smrt-capacitor-app sign-apk --in app-release-unsigned.apk --out app-release.apk --checksum-out app-release.apk.sha256
smrt-capacitor-app manifest \
  --apk app-release.apk \
  --app-id com.example.fieldapp \
  --version 1.0.0 \
  --build 1 \
  --url https://api.example.test/download/android/app-release.apk \
  --out manifest.json \
  --checksum-out app-release.apk.sha256
```

## Choosing where data lives

The bundled UI can open an [on-device profile](local.md) or use a
[saved server connection](connections.md). Keep the choice separate from the
data. Changing connections never copies local records, changes the recipient of
a queued upload or transfers a signed-in session. If a selected server goes
offline, show its connection status and let the user reconnect.

Use `createAndroidDesktopTransport()` from `@happyvertical/smrt-capacitor-app/desktop`
to connect an installed Android app to the desktop's approved bundled mobile
routes. Add `SmrtDesktop` to the shell's release plugin allowlist. Pair with the
existing desktop connection ticket while on a network that can reach one of its
direct HTTPS addresses. The bridge keeps the device credential in Android
Keystore-backed storage. The app signs in separately using the desktop's app
session endpoint. Use `MAX_ANDROID_DESKTOP_BODY_BYTES` for the bridge's 16 MiB
request and response limits. The relay path is currently available to the
standalone Android host's page mode.

The [Android SQLite driver](sqlite.md) owns the local database. Use the local
transaction executor for each authorized application operation and its private
files. Keep backups separate from connection settings and device credentials.
Use the desktop transport only for paired, explicitly supported operations.
