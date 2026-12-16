# @happyvertical/smrt-capacitor-session

Capacitor Android plugin that keeps a WebView cookie session durable (#5077).
Android's WebView writes new cookies to disk lazily (about every 30 s), so a shell
killed soon after a cookie-session sign-in comes back signed out. This plugin is the
framework's answer for Capacitor shells that load a smrt web app and use its cookie
session (Hearth, #254); it is not part of the KMP `smrt-mobile` / `smrt-android`
native-bearer stack, which has no WebView.

## Layout

- `android/src/main/java/.../SmrtSessionPlugin.java`: `@CapacitorPlugin(name = "SmrtSession")`.
  While the app is resumed it polls the cookie jars of the current page, `server.url` and `plugins.SmrtSession.origins` origins every `POLL_MS` (500 ms)
  and calls `CookieManager.flush()` when it changed; it also flushes on pause, stop and
  destroy. Polling is required: a fetch-set cookie raises no page load or lifecycle event,
  and `am force-stop` of a foreground app runs no callback. On each page load it also checks
  the jar and injects `res/raw/smrt_session_watch.js`, a `PerformanceObserver` that calls
  `checkCookies()` when a fetch, XHR or beacon completes, so a fetch-set sign-in cookie is
  flushed within one bridge hop instead of up to `POLL_MS` later (#5160).
- `.../CookieFlushPolicy.java`: the pure change detector, tested without Android.
- `.../AppLinkPolicy.java`: the pure allow check for opt-in VIEW link routing
  (`plugins.SmrtSession.links` prefixes, #5361, or `exactLinks` literal paths, #5978).
  Only a `server.url`-origin http(s) link whose path is
  listed is loaded into the WebView (`handleOnNewIntent`); `test/AppLinkPolicyTest.java` covers it.
- `.../SpentLinks.java`: SHA-256 digests of links whose page loaded, so a one-time link opens once
  even when Android rebuilds a killed activity from its original intent; `test/SpentLinksTest.java`.
- `.../ExternalPathPolicy.java`: the pure decision for opt-in paths that leave the WebView
  (`plugins.SmrtSession.external`, #5703; used by `shouldOverrideLoad`); `test/ExternalPathPolicyTest.java`.
- `.../UpdatePolicy.java`, `.../UpdateInstaller.java`, `.../SmrtSessionFileProvider.java`: opt-in in-app APK install
  (`plugins.SmrtSession.updates`, `installUpdate`, #5908). `UpdatePolicy` is the pure rule (https, `server.url` origin,
  listed path via `AppLinkPolicy`, 64-hex SHA-256 match; `test/UpdatePolicyTest.java`); `UpdateIdentity` is the pure package/version/signer check on the downloaded archive (`test/UpdateIdentityTest.java`). `UpdateInstaller` asks for
  "Install unknown apps", downloads into `cache/smrt-updates/`, verifies, and opens the installer with an explicit
  `ACTION_VIEW` on a FileProvider URI. The provider is a subclass because a host's own `FileProvider` would collide;
  `res/xml/smrt_session_update_paths.xml` shares only that folder. The library manifest carries `REQUEST_INSTALL_PACKAGES`,
  `<queries>` and the provider. `types/index.d.ts` declares the JS API.
- `test/CookieFlushPolicyTest.java`, `test/AppLinkPolicyTest.java`: plain-Java tests run by `pnpm test` (needs a JDK;
  skipped locally without one, a failure under `CI`). `pnpm test` also runs the watch
  script against fakes in a Node vm.
- `scripts/validate-plugin.mjs`: structural validation, also the `build` and `typecheck` step.

## Invariants

- `shouldOverrideLoad` answers `true` or `null`, never `false`: the first non-null plugin
  answer replaces Capacitor's navigation policy.
- Android only, no JS entry (`types/` is declarations only). The plugin loads on `cap sync` plugin registration; the web app
  adds no code. `Capacitor.Plugins.SmrtSession.flush()` exists for an explicit flush.
- The loss window is one bridge hop after a fetch/XHR/beacon that set a watched cookie, and at
  most `POLL_MS` after any other cookie change. Cookies of other origins
  are flushed on pause/stop, not polled.
- No credential, token or cookie value is read, stored or logged; the snapshot string stays in memory.
  The only thing stored is the SHA-256 of an already-opened (spent) link, in private preferences.
- Link routing is off unless the shell lists path prefixes or literal paths. The activity is exported, so the
  allow check is the security boundary: same origin as `server.url`, listed path only, no
  traversal. A link opens once (its digest is remembered when its page loads), and a launch
  from Recents is ignored.
- Updates are off unless the shell lists `updates`; the URL allow check and the SHA-256 match are the boundary
  (never skip either), and only `smrt-updates/` of the cache is ever shared through the provider.
- The Gradle compile happens in the consuming app (`cap sync`, assemble), against its Capacitor.
