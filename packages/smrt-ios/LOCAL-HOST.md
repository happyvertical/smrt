# Local iOS host

`LocalBrowserSession` runs one app-owned server in the iOS app process and
loads the app in a WKWebView. This is an opt-in simulator integration. The
app supplies its embedded Node entry point and an immutable server bundle.
The Swift package ships the launch script and host, with no binary runtime.

## Bundle an app

Add a directory named `server` to the app's resources. Preserve the directory
structure. Use the same app build and dependency closure as the standalone
mobile host, including the app's generated manifest, registration and routes.
Bundle a compatible app-runtime with iOS custody and SQL 0.128.0 or later.
Use a Node build with `node:sqlite` and iOS private-root support. The tested
simulator build was NodeMobile 26.12.1-0. Keep the server and its dependencies
in the signed application bundle.

```text
server/
  sidecar-manifest.json
  app/
    package.json
    smrt.config.ts
    .smrt/
    build/index.js
    node_modules/
```

Supply the sidecar v1 launch description. The iOS host accepts an app working
directory, one relative JavaScript entry, distinct local health and owner
routes, a relative data directory and optional `SMRT_APP_SHELL_NAME`. The
executable name identifies the original sidecar. The host calls the native
entry directly.

```json
{
  "version": 1,
  "executable": "app-node",
  "args": ["build/index.js"],
  "workingDirectory": "app",
  "healthRoute": "/api/_runtime/health",
  "ownerClaimRoute": "/api/_runtime/owner-link",
  "dataDirectory": "runtime",
  "env": { "SMRT_APP_SHELL_NAME": "My App" }
}
```

The entry must export the actual listening Node HTTP server as `server` and
honor the host's `HOST`, `PORT` and `ORIGIN`. SvelteKit's adapter-node build
provides this. The app supplies its usual SMRT health and owner-link handlers.
Keep a stable package name and data directory across upgrades. Native storage
preparation and public app-runtime custody validation must succeed before
startup. The host refuses an unavailable protected database.

## Present the app

Link the runtime in the application target. Retain the session for the life
of the process and present its view in the app's scene.

```swift
import NodeMobile
import SmrtIos

let session = LocalBrowserSession(nodeStart: { node_start($0, $1) })
controller.view = session.webView
session.start()
```

Call `start()` on the main actor. Observe `status` for loading and failure.
One embedded process owns the launch. A process exit, startup timeout or
terminated WebKit process requires an app restart. Keep the session's
navigation delegate and content rules in place.

The server must bind the selected loopback address and answer its own health
request before sending a single readiness message through an anonymous pipe.
The per-launch owner credential stays in process memory. The native WebView
opens the owner route once, with no public credential API or credential file.
Only the exact loopback origin is admitted for navigation. WebKit content
rules also restrict subresource requests. The default app WebKit store keeps
the signed session across restarts. The bundled server is trusted application
code and owns its routes and authorization.

## Verification

```bash
swift test
node --test packages/smrt-ios/Tests/local-launch.test.mjs
node packages/smrt-ios/scripts/validate-ios.mjs
```

For an end-to-end simulator check, package the app, start the session, complete
owner setup in the WebView and save a record. Terminate the app, relaunch it
and verify the same record and ID. Check that anonymous reads and writes
fail and that the owner route refuses a request without the launch secret.
Also check that a different listener occupying the port cannot receive the
owner request. The separate [storage diagnostic](LocalRuntimeFixture/README.md)
exercises missing-root and out-of-scope refusals.

The simulator cannot establish physical iPhone data protection during lock
and unlock. Device qualification and distribution require a suitable device
runtime and the app's own signing and release process.
