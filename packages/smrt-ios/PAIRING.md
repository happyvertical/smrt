# Pair an iPhone with a desktop

Use the root SwiftPM product `SmrtIos` on iOS 17 or later. The desktop runs
the application and owns its data. The phone runs a small loopback proxy in
the app's embedded Node runtime. It uses the same ticket exchange, pinned
connection, relay support and revocation checks as Android.

## Build the proxy

From the smrt checkout matching the Swift package version, install the
workspace dependencies and build the proxy with Node 26.

```sh
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@happyvertical/smrt-access-relay --filter=@happyvertical/smrt-connection-ticket
node packages/smrt-ios/scripts/bundle-computer.mjs /tmp/smrt-paired-resources
```

Add `computer.mjs` and `computer.mjs.licenses.txt` from that output directory
to the app's Copy Bundle Resources phase. Put the files at the root of the
app bundle. Link a compatible NodeMobile runtime in the app target as for
the [local host](LOCAL-HOST.md). The Swift package ships no binary runtime.
A paired app does not require a standalone server bundle.

Set `NSLocalNetworkUsageDescription` in the app's Info.plist for access to a
computer on the local network. Include `NSCameraUsageDescription` to offer
QR scanning on supported devices. Pasting a code works without camera access.

## Present the pairing view

Keep one session for the process lifetime. Choose paired or standalone
execution before starting Node. Starting either a second time in the same
process fails closed. Changing between these modes requires an app restart.

```swift
import NodeMobile
import SmrtIos
import SwiftUI

struct ComputerScreen: View {
    @StateObject private var session = PairedBrowserSession(nodeStart: { node_start($0, $1) })

    var body: some View {
        PairedBrowserView(session: session)
    }
}
```

Open phone access in the desktop app and generate a ticket. Scan or paste
that ticket and choose Connect. The native view supports retrying an offline
connection and forgetting a computer. A new pairing requires a fresh ticket.
A product can supply its own controls with `start()`, `pair(_:)`, `retry()`
and `forget()`. Confirm the user's intent before calling `forget()`. Observe
`status` and `problem`. Show `webView` only while connected and leave its
navigation delegate and content rules intact. If a page load fails while the
computer is still connected, show a retry action for `.pageUnavailable`.
Retry opens the home page without repeating the failed request or asking
for another pairing code.

The proxy keeps its private pairing under Application Support in
`SmrtPairedComputer`, excluded from backup and separate from the local
database. The embedded runtime delivers its bound loopback port and two
separate credentials over an anonymous pipe. Native control requests reject
redirects. WebKit gets an ephemeral HttpOnly page cookie for one pairing,
with no launch URL or native bridge. A forgotten or revoked pairing discards
the WebView and the stored credential. An offline computer retains its pairing.

Run `swift test` from the root for handoff, control, storage and origin tests.
Verify LAN permissions and QR capture on hardware before distribution.
