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
