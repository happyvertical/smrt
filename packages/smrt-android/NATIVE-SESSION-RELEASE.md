# Android session and APK release

The standalone app can opt into native authorization and APK updates. Its build configuration owns the explicit endpoints and feature grants. The Android bridge exposes session or update status to the bundled app. It keeps bearer credentials, PKCE state, code exchange and APK download outside the WebView.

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

The bundled app may call `auth.start`, `auth.status`, `auth.cancel` and `auth.signOut` with empty parameters. Start opens the browser. Status reports `status` and `signedIn`. The callback verifies the exact route and one pending state, consumes the attempt before exchanging the code, and returns to the app with no callback parameters. An attempt expires after ten minutes. The app can cancel a pending attempt or sign out locally. A new authorization is needed when a bearer expires. Keystore-protected storage survives ordinary process death and records are scoped to the installed configuration.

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

The bundled app may call `updates.check` and `updates.install` with empty parameters. The updater fetches only its configured HTTPS manifest and a same-origin APK under the configured path. It refuses redirects, enforces size and digest, and checks the downloaded package, newer version code and installed signing certificate. Installation uses Android's system installer and requires the user's per-app installation permission. After granting permission, retry the operation in the app. User confirmation remains with Android.

## Release artifacts

Run release tooling with an already-built, zip-aligned unsigned APK and the issuer's configured Android build tools. The current standalone packaging command produces development APKs. Release tooling remains a separate command.

```sh
smrt-android-release sign aligned-unsigned.apk signed.apk
smrt-android-release manifest signed.apk latest.json \
  --app-id interactive.example --version-name 1.2.3 --build 1002003 \
  --url https://release.example/android/signed/signed.apk \
  --checksum signed.apk.sha256
```

Set `APKSIGNER` if it is outside `PATH`. Signing also requires `keytool`, `SMRT_APK_KEYSTORE`, `SMRT_APK_KEY_ALIAS`, and `SMRT_APK_KEYSTORE_PASSWORD_FILE` or `SMRT_APK_KEYSTORE_PASSWORD`. A different key password can be provided via `SMRT_APK_KEY_PASSWORD_FILE` or `SMRT_APK_KEY_PASSWORD`. Password values stay in the environment or supplied files. The command emits the signer fingerprint after verifying v2 and v3 signatures and the keystore certificate. Publish the verified APK before its manifest. The manifest's configured app ID and build must match the APK.
