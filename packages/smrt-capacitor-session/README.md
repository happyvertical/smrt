# @happyvertical/smrt-capacitor-session

Capacitor Android plugin for a shell that loads a smrt web app. It flushes the WebView
`CookieManager` to disk so a cookie session survives the app being killed right after sign-in
(happyvertical/smrt#5077), and, opt-in, routes [emailed sign-in links](#emailed-sign-in-links-opt-in)
and [exact sign-in callbacks](#exact-sign-in-callbacks-opt-in) into the app
and [listed paths](#paths-that-leave-the-app-opt-in) out to the browser.

## Use

```bash
pnpm add @happyvertical/smrt-capacitor-session   # in the Capacitor shell, not the web app
pnpm exec cap sync android
```

`cap sync` registers the plugin; no web or Java change is needed. The plugin flushes as soon
as a fetch, XHR or beacon that changed a watched cookie completes (a `use:enhance` sign-in),
otherwise within 500 ms of any cookie change, and on pause, stop and destroy. A page can
force one with `Capacitor.Plugins.SmrtSession.flush()`.

On every page load the plugin checks the jar and injects a small `PerformanceObserver`
(`android/src/main/res/raw/smrt_session_watch.js`) that calls
`Capacitor.Plugins.SmrtSession.checkCookies()` when a fetch, XHR or beacon completes; the
plugin flushes only if the watched cookies changed. It reads no cookie and adds no idle work
(#5160).

Android only (the plugin has no iOS code). Requires `@capacitor/core` >= 8.

## Which origins are covered

The cookies of these origins are watched and flushed within 500 ms of a change (deduplicated):

1. the origin of the page the WebView is showing;
2. the origin of Capacitor's `server.url`, so a shell that loads the app remotely is covered
   even while the page is on another origin;
3. extra origins listed in the plugin config:

```js
// capacitor.config.js
plugins: { SmrtSession: { origins: ['https://hearthed.org'] } }
```

A shell that serves the app from `https://localhost` and signs in against a remote origin must set
`server.url` or list that origin. Cookies of any other origin are flushed on pause, stop and destroy only.

## Paths that leave the app (opt-in)

Capacitor keeps every URL of `server.url`'s origin in the WebView, and the WebView cannot
download files, so a same-origin file link (a direct-APK update, say) does nothing. List the
paths that should open in the system browser instead (#5703):

```js
// capacitor.config.js
plugins: { SmrtSession: { external: ['/download'] } }
```

A navigation (a link tap, a redirect, a script setting `location`) leaves with `ACTION_VIEW`
when it is http(s) with no user info, its origin is `server.url`'s, and its path is a listed
prefix or lies under one at a segment boundary, with no `.`/`..` segments or encoded slashes
or dots. A URL covered by `links` or `exactLinks` stays in the WebView, since a verified App Link would
come straight back. Everything else follows Capacitor's own policy; without `external`,
nothing changes. No permission is added.

The browser has its own cookie jar: list only paths that work signed out (or where signing in
again in the browser is acceptable). The setting is read from the installed shell, so builds
already on devices need one update before it applies to them.

## In-app APK updates (opt-in)

A direct-APK app cannot use `external` for its own update: the browser downloads the file and
whichever app the phone associates with it opens it (a drone app, on one Samsung), not the
package installer (#5908). List the update paths instead:

```js
// capacitor.config.js
plugins: { SmrtSession: { updates: ['/download/android'] } }
```

```ts
const { status } = await Capacitor.Plugins.SmrtSession.installUpdate({
  url: 'https://app.example/download/android/app-7.apk',
  sha256: manifest.sha256, // 64 hex digits
  build: 7,
});
// 'installing': the system installer is open on the verified APK.
// 'needs-permission': "Install unknown apps" for the app opened; call again once allowed.
```

Types are in `types/index.d.ts`. The URL must be https, on `server.url`'s origin, with a path
under a listed prefix (same rules as `links`: no user info, no `.`/`..`, no encoded slashes);
otherwise the call rejects, and without `updates` nothing is allowed. The file is downloaded
into the app's cache (`smrt-updates/`, capped at 300 MB), its SHA-256 must equal `sha256`, and the
installer is started with an explicit `ACTION_VIEW` on a `content://` URI of the plugin's own
`SmrtSessionFileProvider`, the APK MIME type, a read grant, pinned to a system package handler.
An `external` entry for the same path stays useful as the link fallback.

The plugin manifest adds `REQUEST_INSTALL_PACKAGES`, a `<queries>` entry for the installer and
the FileProvider (authority `${applicationId}.smrt.session.fileprovider`); hosts merge them. The
permission merges into every host manifest, including hosts that never set `updates`; those can
strip it with `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" tools:node="remove" />`.
Apps already on devices need one reinstall of a build that includes this before it applies.

Safeguards beyond the checksum:

- `installUpdate` rejects unless the WebView's current top-level page is on `server.url`'s origin
  (it does not see frames); the URL/path allow-list is the load-bearing control.
- For bundled bearer-session shells where `server.url` is unset, configure
  `plugins.SmrtSession.updateOrigin` (an `https://` origin) and optionally
  `plugins.SmrtSession.appOrigins` (defaults to `['https://localhost', 'capacitor://localhost']`).
  The same path allow-list, SHA-256, package, version, and signer checks apply.
- A `/` entry in `updates` is ignored; list real prefixes. Redirects are not followed (any 3xx
  fails), the download is capped at 300 MB (also by `Content-Length`) and 10 minutes, and only
  one install runs at a time.
- After the checksum, the archive must be this app's package, versionCode equal to `build` and
  newer than the installed version, signed by the same certificates as the installed app. The
  signer comparison is strict, so a key-rotation release is refused and needs a manual reinstall.
- The intent is pinned to the system package installer (Google or AOSP, else the system default);
  with none, the call rejects instead of sending an
  implicit intent. Rejections carry fixed messages; detail goes to logcat.

## Emailed sign-in links (opt-in)

A one-time sign-in link sent by email (for example `/sign-in/email/complete#proof=…`) has to
finish in the app's own WebView. If it finishes in a browser, the browser gets the session and
the app stays signed out. Capacitor does not load an incoming link into the WebView, so the
plugin does it for the paths a shell lists (#5361):

```js
// capacitor.config.js
plugins: { SmrtSession: { links: ['/sign-in/email/complete'] } }
```

A VIEW intent that reaches the activity, on launch or while running, is loaded into the WebView
only when all of these hold:

- the link is http(s) with no user info;
- its origin equals the origin of `server.url` (host case and default port ignored);
- its path is a listed prefix or lies under one at a segment boundary, with no `.`/`..`
  segments or encoded slashes or dots.

Query and fragment are kept. Anything else is ignored.

Each link opens once. When its page has loaded, the plugin remembers the link's SHA-256 (never
the link itself, at most 16, in the app's private preferences) and never loads that link again.
That covers Android rebuilding an activity killed in the background from the intent that first
started it, which Capacitor hands to plugins again. A link that failed to load, for example
offline, can be tapped again. A launch replayed from Recents is ignored too.

The plugin only routes the link. The shell still declares the Android App Link: an
`autoVerify` intent filter for those paths in its `AndroidManifest.xml`, and
`/.well-known/assetlinks.json` served by the web app for its signing certificate.

## Exact sign-in callbacks (opt-in)

Use `exactLinks` when a browser callback has one fixed path.

```js
// capacitor.config.js
plugins: { SmrtSession: { exactLinks: ['/auth/provider/callback'] } }
```

On launch or while the app is running, a VIEW intent must carry an HTTP(S) URL on the
configured `server.url` origin, with no credentials. Its raw path must equal a listed
literal, unescaped ASCII path, including case and any trailing slash. Descendants,
encoded paths, and traversal are rejected. Invalid entries are ignored. A value that
isn't an array of strings disables the exact list. The plugin loads the original URL,
including its query and fragment.

The two settings add routes independently. To allow only fixed paths, configure
`exactLinks` alone. An accepted callback stays in the WebView when it also matches
`external`.

The activity applies these checks to direct intents as well as Android App Links.
For OS-verified HTTPS delivery, declare the exact paths in an `autoVerify` manifest
filter and publish the domain association for the installed app's signing certificate.
The web application verifies the sign-in transaction.
