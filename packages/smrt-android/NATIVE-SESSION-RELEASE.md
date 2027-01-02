# Android session and APK release

The standalone app or [packaged client](README.md#build-a-packaged-client) can opt into native authorization and APK updates. Its build configuration owns the explicit endpoints and feature grants. The Android bridge exposes session or update status to the bundled app. It keeps bearer credentials, PKCE state, code exchange and APK download outside the WebView.

## Authorization

Add an `auth` object to `smrt-android.json` to opt in.

```json
{
  "auth": {
    "authorizeUrl": "https://login.example/authorize",
    "tokenUrl": "https://login.example/token",
    "redirectUrl": "https://app.example/oauth/android",
    "clientId": "public-android-client",
    "scope": "profile files:upload",
    "upload": {
      "scope": "files:upload",
      "origin": "https://files.example"
    }
  }
}
```

Register the exact HTTPS redirect URI with the authorization provider. The redirect host must serve Android Digital Asset Links for the exact package and certificate, including the build's package ID suffix where applicable. The provider must support authorization code with S256 PKCE for a public client. The token endpoint must return a bearer access token and its lifetime in seconds, up to one day. To opt into native upload authorization, also set `auth.upload` and have the token endpoint explicitly return the upload `scope`, an `audience` equal to the configured HTTPS origin, and an opaque `upload_owner` stable for the authorized account and any active tenant. Use 1–256 characters from `A–Z`, `a–z`, `0–9`, `_`, `:`, `.`, `~` or `-`. Only the trusted token endpoint supplies this value. The upload grant and queue remain native-only.

The bundled app may call `auth.start`, `auth.status`, `auth.cancel` and `auth.signOut` with empty parameters. Start opens the browser. Status reports `status`, `signedIn`, and — whenever `signedIn` is `true` — an opaque per-session `owner` string (matching `uploadBinding.owner` when the token endpoint supplied `upload_owner`, otherwise a stable random opaque identifier persisted for that grant). The callback verifies the exact route and one pending state, consumes the attempt before exchanging the code, and returns to the app with no callback parameters. An attempt expires after ten minutes. The app can cancel a pending attempt or sign out locally. A new authorization is needed when a bearer expires. Keystore-protected storage survives ordinary process death and records are scoped to the installed configuration.

Packaged clients configured with `auth` and an HTTPS `clientOrigin` (or `cloud.home`) may also call `auth.request` asynchronously from the trusted main frame to send bearer-authenticated API requests without exposing the token to WebView JavaScript:

- Allowed methods: `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` (default `GET`). Request bodies are rejected on `GET` and `HEAD`.
  Note: the platform `HttpsURLConnection` rejects `PATCH` on Android/JDK builds that omit it from the standard method allowlist and fails closed with `unsupported`.
- Allowed URLs: an absolute `https://` URL matching the exact configured `clientOrigin` / `cloud.home` origin (`scheme + host + effective port`), or a root-relative path starting with `/` (not `//`). Credentials/userinfo, fragments (`#`), backslashes, control characters, cross-origin URLs, and dot-segment escapes are rejected with `invalid_params`.
- Headers: flat string map (max 64 headers, 128-character names, 4,096-character values, 32 KiB total). Duplicate names (case-insensitive), CR/LF/NUL injection, and caller-supplied `Authorization`, `Cookie`, `Cookie2`, `Host`, `Origin`, `Proxy-Authorization`, `Connection`, `Transfer-Encoding`, and `Content-Length` are rejected with `invalid_params`.
- Bodies: optional UTF-8 `body` or standard base64 `bodyBase64` (mutually exclusive), capped at 4 MiB decoded for both requests and responses. Larger media transfers use `uploads.*`.
- Optional `expectedOwner`: verified before opening any socket against the active session's `owner`. Missing or expired sessions fail with `unauthorized` (marking expired sessions accordingly); a mismatched owner fails with `owner_mismatch` so queued offline work never transmits under another account.
- Transport: executes on a bounded background thread pool via `connectNativeHttps` with `instanceFollowRedirects = false`, attaches `Authorization: Bearer <token>` and `Origin: https://appassets.androidplatform.net`, rejects `3xx` responses with `redirect_blocked`, strips `Set-Cookie` and `Set-Cookie2` response headers, and returns `{ status, statusText, headers, body, bodyBase64 }` without returning or logging the bearer token.

Use `@happyvertical/smrt-android/auth` (`createNativeAuth(request?)`) for typed access to `start()`, `status()`, `cancel()`, `signOut()`, `request()`, and a `fetch`-compatible `createFetch({ baseOrigin?, expectedOwner? })` wrapper.

In a packaged client with upload authorization, a trusted document calls
`auth.status` before requesting native uploads. Its optional
`uploadBinding` contains opaque `owner` (account and tenant),
`destination` (including the upload protocol), and `authorized` (live
grant). Compare both identifiers to the draft’s saved binding. The host
rechecks the grant on each operation. Signed-out sessions have no binding.
After navigation or a grant change, obtain fresh status before retrying
the original scope. A hosted browser login provides no native credentials.

## APK updates

Add an `updates` object to `smrt-android.json` to opt in. Both paths are app-specific.

```json
{
  "updates": {
    "manifestUrl": "https://release.example/android/latest.json",
    "apkPathPrefix": "/android/signed/"
  }
}
```

The bundled app may call `updates.check` and `updates.install` with empty parameters (or via `createNativeUpdates(request?)` from `@happyvertical/smrt-android/updates`). The updater fetches only its configured HTTPS manifest and a same-origin APK under the configured path. It refuses redirects, enforces size and digest, and checks the downloaded package, newer version code and installed signing certificate. Installation uses Android's system installer and requires the user's per-app installation permission. After granting permission, retry the operation in the app. User confirmation remains with Android.

## Release artifacts

Use the same validated `smrt-android.json` as the debug build. Install
Android SDK Build Tools 36.0.0 under `ANDROID_HOME`, or set `ZIPALIGN`
and `AAPT2` to the corresponding tool paths. The build also accepts those
tools on `PATH`. It runs the shared JVM tests, assembles the release
variant, checks zip alignment including 16 KB native pages, and checks
the package name, version and debug flag in the resulting APK.

For an app with `applicationId` set to `com.example.fieldnotes` and version
`1.2.3`, use the following commands. Omit `--bundle path/to/bundle` for a [hosted-only build](CLOUD-SESSION.md)
or a packaged client without a server.

```sh
smrt-android build --release --config android --bundle path/to/bundle --out android/dist
unsigned=android/dist/com.example.fieldnotes-1.2.3-unsigned.apk
tools="$ANDROID_HOME/build-tools/36.0.0"
"$tools/zipalign" -c -P 16 4 "$unsigned"
"$tools/aapt2" dump badging "$unsigned"
"$tools/aapt2" dump xmltree --file AndroidManifest.xml "$unsigned"
```

Review the merged manifest before signing. The bundled app's generated
permissions, verified callback URLs, providers and upload services follow
the same capability choices in both variants. The release ID is exactly
`com.example.fieldnotes`. The default debug build uses
`com.example.fieldnotes.dev` and a separate data directory. The version
code for `1.2.3` is `1002003`, computed as major times a million plus minor
times a thousand plus patch, with a minimum of 1.

You can reuse the same output directory for upgrades. The builder recreates
the staged Android module and Gradle project state under `work/` so an
earlier server cannot be reused with a new version code. Keep source files
and signing material outside that generated staging area.

### Sign and verify

The builder needs no signing key. Pass its aligned, unsigned APK directly
to the separate signing command with the app owner's configured credentials.

```sh
export APKSIGNER="$tools/apksigner"
signed=android/dist/com.example.fieldnotes-1.2.3.apk
smrt-android-release sign "$unsigned" "$signed"
"$APKSIGNER" verify --verbose --print-certs "$signed"
"$APKSIGNER" verify --verbose --print-certs --min-sdk-version 24 --max-sdk-version 27 "$signed"
smrt-android-release manifest "$signed" android/dist/latest.json \
  --app-id com.example.fieldnotes --version-name 1.2.3 --build 1002003 \
  --url https://release.example/android/signed/com.example.fieldnotes-1.2.3.apk \
  --checksum "$signed.sha256"
```

For this APK, [apksigner](https://developer.android.com/tools/apksigner) checks
v3 over the manifest’s supported Android versions. The second invocation
checks v2 separately for API levels 24–27. Both must identify the same
single certificate. These checks leave the app’s minimum SDK unchanged.

Set `APKSIGNER` if it is outside `PATH`. Signing also requires `keytool`, `SMRT_APK_KEYSTORE`, `SMRT_APK_KEY_ALIAS`, and `SMRT_APK_KEYSTORE_PASSWORD_FILE` or `SMRT_APK_KEYSTORE_PASSWORD`. A different key password can be provided via `SMRT_APK_KEY_PASSWORD_FILE` or `SMRT_APK_KEY_PASSWORD`. Password values stay in the environment or supplied files. The command emits the signer fingerprint after verifying v2 and v3 signatures and the keystore certificate. Publish the verified APK before its manifest. The manifest's configured app ID and build must match the APK.

### Test an upgrade

Use a disposable test key and an isolated emulator. Prepare two release
APKs with the same application ID, the same test signer, and increasing
version codes. Also prepare a default debug build. Set `emulator` to
the emulator serial and the APK variables to the corresponding files.

1. Run `adb -s "$emulator" install "$first_signed"`. Save a local record
   in the release app and note its ID and value.
2. Run `adb -s "$emulator" install "$debug_apk"`. Open the separate
   `.dev` app and confirm it cannot see the release record.
3. Run `adb -s "$emulator" install -r "$next_signed"` without uninstalling
   or clearing storage. Open the upgraded release app, confirm the new
   build number and check that the record ID and value are unchanged.

Keep the test key and test builds out of distribution.
