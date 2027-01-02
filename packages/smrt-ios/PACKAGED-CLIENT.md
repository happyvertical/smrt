# Installed offline client

Add a **folder reference** named `smrt-client` to Copy Bundle Resources. Its
`index.html` loads scripts from the same folder, with hash navigation and
relative asset URLs. Use simple ASCII path components. WebKit serves the
installed files at `smrt-client://bundle/index.html`. The app needs no
embedded server or Node library for this client.

Create a [hosted session](CLOUD-SESSION.md) independently. Keep its existing
store identifier and browser return handler. A hosted login can finish when
the local server is stopped or the packaged UI is unavailable. The hosted
WebView has no device port, and its cookies never authorize a submission.
Keep [standalone](LOCAL-HOST.md) and [paired](PAIRING.md) optional. Each has
its own WebView. Only native controls select which session to display.

## Connect the installed UI

Supply opaque identifiers from trusted native state. For a single-user app,
use the automatic local installation owner and real default tenant. For a
cloud-connected app, use the stable authorized user and tenant. Keep a
known offline owner separate from a live grant to send. Use a new destination
identifier when the approved service or publication changes.

```swift
guard let scope = PackagedClientScope(
    connection: connection.id, target: .cloud, installation: installationID,
    principal: accountID, tenant: tenantID, destination: serviceID, contract: "v1"
) else { return }
let client = try PackagedBrowserSession(
    scope: scope, activeScope: { host.activeScope },
    cloudBrowser: cloudConfiguration,
    presenter: { scene.presenter },
    submit: { item in try await service.submit(item) },
    uploadGrant: { host.currentUploadGrant() }
)
```

The example uses app-provided identities, grant checks, scene and service.
Retain the session and present `client.webView`. Return nil from `activeScope`
when the owner loses local access. On a switch, sign-out or revocation,
unmount the UI, call `client.close()` and release it. Create a fresh session
after readmission. Use a stable submission contract version across ordinary
app upgrades. A new contract opens a separate store, so migrate or drain the
previous version before retiring it. Never derive identity from a loopback
port, sandbox path or credential.

`client.capabilities` and `/smrt-shell.json` expose the same six flags as
`resolveShellCapabilities`. The packaged session supplies `packagedUI` and
`offline`. Passing the configured cloud browser offers `hostedUI` and
`cloud`. The active target plus `otherTargets` declare available backends
(`local`, `cloud`, `paired`). Only declare the services this app actually
ships. Capability flags do not grant permissions.

## Device and delivery contracts

Only the installed main frame receives `window.smrtNative`. The content
policy blocks remote scripts, frames, forms and connections. The host
checks its active scope on each operation.

- Supply a scene presenter and camera usage description for
  `media.capturePhoto` or `media.pickPhotos` (one image). Omit the presenter
  to disable both. The reply contains `files` with opaque UUIDs. Only the
  native host can obtain scoped URLs through `scope.photos()`.
- `auth.status` reports local sign-in and an `uploadBinding` with opaque
  `owner` and `destination` hashes and live `authorized` status. Use these
  partitions for drafts. Local capture can continue when an upload grant
  expires. Neither a cookie nor the hashes authorize delivery.
- Use [the browser consumer](Tests/packaged-client.mjs) as a working
  `createShellOutbox` example. `outbox.submit` takes the original owner and
  destination hashes plus the queued command. The host validates both,
  checks fresh authority and resolves attachment IDs only within that scope.
  The envelope is limited to 16 KiB. Keep media bytes native.
- Implement the Swift submission callback with the application's service
  operation. Its `PackagedSubmission` carries a stable idempotency key, JSON
  payload, scoped attachment URLs and the native scope. Check authorization at
  the service, deduplicate the key and return the committed key in
  `.applied(idempotencyKey:)`. Throw on an ambiguous network failure. A missing
  or mismatched receipt keeps work pending. Handle conflicts and permanent
  rejections through the corresponding result cases.
- If an app already has a native upload queue, supplying `resumeUploads` also
  enables explicit `uploads.resume` after the same grant check. iOS does not
  supply Android's native multipart transfer engine. No hosted callback,
  foreground transition or passive status request resumes that queue.

## WebKit consumer check

Build `@happyvertical/smrt-web` first. On macOS 14 or later, from the repository
root, bundle the public export and run it inside the same WebKit host that
the iOS entry point uses.

```sh
(cd packages/smrt-web && ../../node_modules/.bin/esbuild --bundle \
  --outfile="$TMPDIR/ios-web-client.js" < ../smrt-ios/Tests/packaged-client.mjs)
SMRT_IOS_CLIENT_JS="$TMPDIR/ios-web-client.js" swift test
```

The test writes offline, opens another tenant, returns to the original store,
renews the native grant and verifies one submission. It uses a test service.
Simulator compilation also checks the public iOS initializer in
`Tests/ModeConsumer.swift`. Real camera permissions and service integration
require a separate app test.
