# @happyvertical/smrt-ios-cloud-session

Standalone SwiftPM library (`SmrtCloudBrowser`, declared in root
[`Package.swift`](../../Package.swift)) for iOS 17+ apps displaying a cloud site
in a persistent `WKWebView` with system-browser OIDC return. Has no KMP, npm,
or external SwiftPM dependencies.

## Layout

- `Sources/SmrtCloudBrowser/` — `CloudBrowserConfiguration`, `CloudBrowserSession`,
  and `PendingBrowserReturn` (persistent named WebKit data store, Keychain
  permit, and file-backed pending return record).
- `Tests/SmrtCloudBrowserTests/` — policy/storage XCTests (`BrowserReturnTests`).
- `Fixture/` — iOS simulator fixture exercising real `WKWebView`, loopback HTTPS
  kickoff, and warm/cold `NSUserActivity` return delivery (`Fixture/README.md`).

## Trust boundary & contract

See [README.md](./README.md) for host integration requirements, Universal Links
/ `WKAppBoundDomains` configuration, and the OIDC kickoff/callback trust
boundary.

## Validation

Run from the repository root on macOS:

```bash
swift test
```
