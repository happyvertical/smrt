# Cloud Browser simulator fixture

Use Xcode 15 or later, a booted iOS 17+ test simulator dedicated to this fixture, and Python 3 with OpenSSL available. Run from the repository root.

```sh
xcodebuild -project packages/smrt-ios-cloud-session/Fixture/CloudBrowserFixture.xcodeproj \
  -scheme CloudBrowserFixture -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /tmp/smrt-cloud-browser-fixture CODE_SIGNING_ALLOWED=NO build
python3 packages/smrt-ios-cloud-session/Fixture/run.py <simulator-udid> \
  /tmp/smrt-cloud-browser-fixture/Build/Products/Debug-iphonesimulator/CloudBrowserFixture.app
```

The runner uses local ports 28443 and 29443. The app fixture pins the temporary loopback certificate with its test-only initializer. The packaged public initializer uses normal system trust. The test leaves device trust and Associated Domains unchanged. Use a fresh simulator for each run.

The fixture starts a real script-disabled WKWebView kickoff, records the native browser-open request, and injects an HTTPS `NSUserActivity` through an in-memory fixture-only control channel with the app warm or freshly launched. The loopback server checks a persistent Secure WebKit cookie, state, and a synthetic proof. It creates no user or authenticated session. An installed app with its real signed entitlement, hosted AASA and IdP configuration is needed to verify actual Universal Link delivery. The default run intercepts the browser opener. On a separate clean fixture launch, pass `--real-browser` to exercise the UIKit open call without injecting a return or changing Safari trust.
