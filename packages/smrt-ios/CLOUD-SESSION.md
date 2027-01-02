# smrt Cloud Browser for iOS

`SmrtIos` is the SwiftPM product for an iOS 17+ app that displays a cloud site in a persistent WKWebView and signs in through the system browser. The root package manifest lets Xcode resolve [the smrt Git repository](https://github.com/happyvertical/smrt) directly. Select the `SmrtIos` product at a released revision containing this package. An immutable Git revision works for pre-release integration. The product has no KMP, npm, or external SwiftPM dependency.

Update the SwiftPM product selection and imports from the previous cloud-browser package to `SmrtIos`. Existing apps should keep the original bundle identifier, entitlements, and their app-owned shell UUID. That preserves access to the named WebKit store, device-only permit, and pending-return file.

## Host integration

Build one `CloudBrowserSession` on the main actor for each logical native shell. Pass a stable, nonzero UUID assigned to that shell and reuse it after restart. Independently routed scenes need different UUIDs and always deliver activities to their intended shell. A single-window app can use one fixed app-owned UUID. The package uses that UUID for a named persistent WebKit store and for the app-private transaction file, and refuses a second live controller using the same UUID. Keep the controller alive for the scene's lifetime.

```swift
import SmrtIos

let configuration = try CloudBrowserConfiguration(
    home: URL(string: "https://cloud.example.com/")!,
    signIn: URL(string: "https://cloud.example.com/auth/provider")!,
    authorization: URL(string: "https://accounts.example.com/oidc/authorize")!,
    callback: URL(string: "https://cloud.example.com/auth/provider/callback")!
)
let session = try CloudBrowserSession(
    configuration: configuration,
    shellIdentifier: appOwnedShellIdentifier
)
```

Embed `session.webView` directly in a view controller or SwiftUI `UIViewRepresentable`. Keep the package's WebView delegate, data store and bridge-free configuration. Call `loadHome()` for an ordinary launch. Wire a **native** sign-in button to `startSignIn()` and the native cancel button to `cancelSignIn()`. Observe `status`. Use `.restartRequired` to show a fresh sign-in action, and `.storageUnavailable` to report that the device could not commit the operation. `.idle` means the native transaction is over. The cloud page and server own the authenticated-session status.

A recovered return requires its pending record and a matching device-only Keychain permit for that shell and configuration. The permit contains no callback or browser credential. Cancellation, a detected rollback, and a failed consume try to invalidate both. Either durable invalidation prevents cold recovery. The browser handoff time remains a persisted lower bound. If a matching return cannot be durably consumed, the shell rejects it and reports `.storageUnavailable`.

If the device refuses file replacement, file removal, and Keychain revocation, cancellation cannot be confirmed. Keep the shell open and start a fresh sign-in after storage recovers. If the process is already gone, let the prior browser transaction expire before relaunching or opening its return. The previous record and permit may still be present until storage recovers.

Forward the actual HTTPS browsing `NSUserActivity` to `handle(_:)` in the warm scene callback and at cold scene connection. Build the originating controller before delivery. A Boolean success means that the return was admitted and submitted to its WebView. Call `refresh()` on scene activation to recheck elapsed time without canceling a valid browser transaction.

The first-party kickoff, authorization and callback endpoints are absolute HTTPS URLs with explicit, fixed paths. Register the configured callback URL as the exact OIDC `redirect_uri` using query response mode. Use the cloud host in the app's `WKAppBoundDomains` array. For Universal Links, the app owner must configure the Associated Domains entitlement, provision the signed app identity, and serve an AASA file containing the real Team ID, bundle identifier and only the allowed callback path. The IdP must support opening its authorization page in the system browser. Signed-device delivery is a host release check.

## Trust boundary

The native start opens the first-party route in a short-lived, script-disabled WKWebView using the same named data store. Only its configured request and an exact authorization destination carrying one state and the exact `redirect_uri` can cause a browser handoff. Home-page scripts, frames and popups have no native auth API. The browser opener runs after the package writes the state digest and deadline atomically. The package keeps the raw authorization and return URLs in memory and exposes no native JavaScript interface.

Use the existing smrt users OIDC helpers for the kickoff and callback. The kickoff should send the authorization redirect directly and set the canonical Secure, HttpOnly OIDC transaction cookie with a finite lifetime. Configure the native lifetime at or below the server lifetime. The callback must validate and consume the server cookie, state and PKCE transaction itself, and should return `Cache-Control: no-store` and redirect to a clean cloud URL after authentication. Keep callback query material out of server logs. The native return guard admits only the intended WebView navigation. The server remains responsible for verifying provider metadata, exchanging the code, and creating the authenticated session.

The original WKWebView handles the return with the recorded persistent store. Consumption is persisted before navigation. An interrupted kickoff or return requires a new explicit sign-in. A live browser transaction survives backgrounding and restart. Cancellation, expiration, storage errors and server rejection prevent an automatic retry. Applications should render a fresh sign-in action for these cases. Opening the browser or admitting a return does not establish an account session.

## Verify

Run the native policy/storage tests on macOS from the repository root.

```sh
swift test
```

The independent [simulator fixture](CloudFixture/README.md) exercises a real WKWebView and a loopback HTTPS browser kickoff, then injects native activities for warm and cold returns. The existing smrt OIDC suite covers the canonical server protocol and session logic.
