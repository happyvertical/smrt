# Hosted Android app

Build a single-site HTTPS app using the Android system WebView and a browser
sign-in. This build requires Node 26 on the build machine, JDK 21, and
Android SDK 36 with `ANDROID_HOME` set. It runs on Android 10 or later.
The hosted-only APK contains neither an embedded server nor a native device bridge.
It needs no NDK, staged server bundle, or Android Node archive.

## Build

Create `android/smrt-android.json` and place the PNG icon beside it.
The `app` directory supplies a `package.json` with a three-part `version`
and a `displayName` or `name`. No application source is copied.

```json
{
  "version": 1,
  "app": "../field-notes",
  "applicationId": "com.example.fieldnotes",
  "icon": "icon.png",
  "iconBackground": "#334455",
  "cloud": {
    "home": "https://cloud.example.com/",
    "signIn": "https://cloud.example.com/auth/provider",
    "authorization": "https://accounts.example.com/oidc/authorize",
    "callback": "https://cloud.example.com/auth/provider/callback",
    "lifetimeSeconds": 300
  }
}
```

```sh
smrt-android build --config android --out android/dist
```

The command runs the shell's JVM tests and builds a debug APK with a
`.dev` application ID suffix. Add `--release` for an
[unsigned release APK](NATIVE-SESSION-RELEASE.md#release-artifacts) with the
configured application ID. Both builds use the same isolated cloud template
and App Link. Omit `--bundle` and `--node` for a hosted-only build.
A hosted-only APK rejects native capabilities.

## Combine with offline capture

Add a [packaged client](README.md#build-a-packaged-client) to the same
configuration to enable local device capabilities. The trusted client's
native **Cloud** button opens the same hosted
browser in the `:cloud` process with WebView storage scoped to the four
configured cloud endpoints. An unchanged configuration retains its storage
across upgrades. Changing an endpoint or moving from a hosted-only build
starts a separate browser profile and may require signing in again.
An App Link goes straight to that browser even on a cold start. **Offline**
opens the packaged client through a private activity without forwarding
callback data or extras. It bypasses the placement chooser and any saved
desktop selection without changing the launch preference. Neither action
starts Node. A cloud browser return cannot authorize uploads or transfer
a session to the client.

For native authorization, configure a separate `auth.redirectUrl` with a
different host or path from every cloud route. Keep the cloud callback
separate from native authorization and token endpoints too. Verify both
associations. Hosted sign-out affects the site session. Apps that offer
native sign-in use `auth.signOut` separately when ending the native session.

## Configure browser sign-in

Supply four distinct HTTPS URLs with canonical lower-case hosts and explicit,
fixed paths. Home, sign-in and callback share one origin. Omit user info,
query strings, fragments, escapes and dot segments. Use the exact callback
as the OIDC `redirect_uri` with query response mode. The optional
`lifetimeSeconds` is an integer from 1 to 900, defaults to 300 and should
be no longer than the server's transaction lifetime.

The shell registers an auto-verified App Link for the callback host and path.
The site owner must serve `/.well-known/assetlinks.json` on that host,
associating the installed application ID with its signing certificate's
SHA-256 fingerprint. The debug ID ends in `.dev`. Verify link delivery for
each signed app identity before distribution. A successful build alone
cannot verify the website association.

The native **Sign in** button starts the first-party route inside a
script-disabled WebView sharing the hosted cookie store. The server should
set a finite Secure, HttpOnly OIDC transaction cookie and redirect directly
to the configured authorization endpoint with a unique state and exact
redirect URI. Android opens the authorization request in the browser.
The hosted page has no JavaScript interface to initiate this handoff.

A matching, unexpired return can resume through the App Link even after a
restart. The shell consumes the pending return before loading the callback.
Cancellation or an interrupted return requires another explicit sign-in.
The server still validates state, cookie, PKCE and provider metadata,
exchanges the code, and establishes the authenticated cookie session.
Keep callback parameters out of logs, respond with `Cache-Control: no-store`,
and redirect to a clean same-origin page.
