#if os(iOS)
import Combine
import Foundation
import UIKit
import WebKit

/// Native owner of a cloud WKWebView and its browser-return transaction.
@MainActor
public final class CloudBrowserSession: NSObject, ObservableObject, WKNavigationDelegate {
    public let webView: WKWebView
    @Published public private(set) var status: CloudBrowserSignInStatus

    private final class ShellOwner {
        weak var session: CloudBrowserSession?
        init(_ session: CloudBrowserSession) { self.session = session }
    }

    private static var owners: [UUID: ShellOwner] = [:]
    private let dataStore: WKWebsiteDataStore
    private var flow: BrowserReturnFlow
    private var kickoffView: WKWebView?
    private var kickoffRequestAdmitted = false
    private var callbackRequest: URL?
    private var returnNavigation: WKNavigation?
    private var expiryTask: Task<Void, Never>?
    typealias BrowserOpener = @MainActor (URL, @escaping @MainActor @Sendable (Bool) -> Void) -> Void
    private let openInBrowser: BrowserOpener

    // This package-internal hook lets the simulator fixture pin its generated
    // test certificate without modifying simulator trust or shipping a bypass.
    typealias ChallengeResponse = (URLAuthenticationChallenge) -> URLCredential?
    private let fixtureChallengeResponse: ChallengeResponse?

    public convenience init(configuration: CloudBrowserConfiguration, shellIdentifier: UUID) throws {
        try self.init(configuration: configuration, shellIdentifier: shellIdentifier, fixtureChallengeResponse: nil) {
            url, completion in UIApplication.shared.open(url, options: [:], completionHandler: completion)
        }
    }

    init(
        configuration: CloudBrowserConfiguration,
        shellIdentifier: UUID,
        fixtureChallengeResponse: ChallengeResponse?,
        openInBrowser: @escaping BrowserOpener
    ) throws {
        guard shellIdentifier.uuidString != "00000000-0000-0000-0000-000000000000" else {
            throw CloudBrowserConfigurationError.invalidShellIdentifier
        }
        guard Self.owners[shellIdentifier]?.session == nil else {
            throw CloudBrowserConfigurationError.duplicateShell
        }
        let store = try AuthorizedBrowserReturnStore(
            records: FileBrowserReturnStore(shellIdentifier: shellIdentifier),
            permits: KeychainBrowserReturnPermitStore(shellIdentifier: shellIdentifier)
        )
        let initialFlow = BrowserReturnFlow(configuration: configuration, store: store, now: Date())
        let dataStore = WKWebsiteDataStore(forIdentifier: shellIdentifier)
        self.dataStore = dataStore
        self.webView = Self.makeWebView(dataStore: dataStore, executesScripts: true)
        self.flow = initialFlow
        self.status = initialFlow.status
        self.openInBrowser = openInBrowser
        self.fixtureChallengeResponse = fixtureChallengeResponse
        super.init()
        Self.owners = Self.owners.filter { $0.value.session != nil }
        Self.owners[shellIdentifier] = ShellOwner(self)
        webView.navigationDelegate = self
        scheduleExpiry()
    }

    /// Loads the configured cloud home without interfering with an accepted return.
    public func loadHome() {
        guard flow.status != .finishing, webView.url == nil else { return }
        webView.load(URLRequest(url: flow.configuration.home))
    }

    /// Call only from a native user action to start a fresh sign-in.
    @discardableResult
    public func startSignIn() -> Bool {
        refresh()
        guard flow.start(now: Date()) else {
            publish()
            return false
        }
        let bootstrap = Self.makeWebView(dataStore: dataStore, executesScripts: false)
        bootstrap.navigationDelegate = self
        kickoffView = bootstrap
        kickoffRequestAdmitted = false
        publish()
        if bootstrap.load(authRequest(flow.configuration.signIn)) == nil {
            stopWithRestart()
            return false
        }
        return true
    }

    /// Explicit native cancellation. The shell must surface storageUnavailable
    /// if cancellation could not commit.
    public func cancelSignIn() {
        switch flow.status {
        case .starting, .awaitingReturn:
            flow.fail()
            resetNavigation()
            publish()
        default:
            break
        }
    }

    /// Rechecks elapsed time after foregrounding without canceling a live flow.
    public func refresh() {
        flow.expire(now: Date())
        if flow.status != status {
            resetNavigation()
            publish()
        }
    }

    /// Forward the native scene's browsing activity, on both warm and cold delivery.
    @discardableResult
    public func handle(_ activity: NSUserActivity) -> Bool {
        guard activity.activityType == NSUserActivityTypeBrowsingWeb,
              let url = activity.webpageURL else { return false }

        switch flow.accept(url, now: Date()) {
        case .ignored:
            return false
        case .restartRequired:
            resetNavigation()
            publish()
            return false
        case let .load(url):
            webView.stopLoading()
            callbackRequest = url
            publish()
            returnNavigation = webView.load(authRequest(url))
            guard returnNavigation != nil else {
                stopWithRestart()
                return false
            }
            return true
        }
    }

    private static func makeWebView(dataStore: WKWebsiteDataStore, executesScripts: Bool) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.defaultWebpagePreferences.allowsContentJavaScript = executesScripts
        return WKWebView(frame: .zero, configuration: configuration)
    }

    private func authRequest(_ url: URL) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        return request
    }

    private func publish() {
        status = flow.status
        scheduleExpiry()
    }

    private func scheduleExpiry() {
        expiryTask?.cancel()
        guard let record = flow.record,
              [.starting, .awaitingReturn, .finishing].contains(flow.status) else {
            expiryTask = nil
            return
        }
        let seconds = max(0, record.expiresAt.timeIntervalSinceNow)
        expiryTask = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(seconds))
                self?.refresh()
            } catch {
                // Replaced by a newer transition.
            }
        }
    }

    private func resetNavigation() {
        let bootstrap = kickoffView
        kickoffView = nil
        bootstrap?.stopLoading()
        callbackRequest = nil
        if returnNavigation != nil {
            returnNavigation = nil
            webView.stopLoading()
        }
    }

    private func stopWithRestart() {
        flow.fail()
        resetNavigation()
        publish()
    }

    public func webView(
        _ sender: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let target = action.targetFrame, let url = action.request.url else {
            decisionHandler(.cancel)
            return
        }

        if sender === kickoffView {
            decideKickoff(action, url: url, mainFrame: target.isMainFrame, decisionHandler: decisionHandler)
            return
        }

        guard sender === webView, flow.configuration.isCloud(url) else {
            decisionHandler(.cancel)
            if sender === webView, target.isMainFrame, flow.status == .finishing { stopWithRestart() }
            return
        }
        if flow.configuration.isReserved(url) {
            guard flow.status == .finishing, callbackRequest == url,
                  target.isMainFrame, action.request.httpMethod == "GET" else {
                decisionHandler(.cancel)
                return
            }
            callbackRequest = nil
        }
        decisionHandler(.allow)
    }

    private func decideKickoff(
        _ action: WKNavigationAction,
        url: URL,
        mainFrame: Bool,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard flow.status == .starting, mainFrame, action.sourceFrame.isMainFrame,
              action.navigationType == .other, action.request.httpMethod == "GET" else {
            decisionHandler(.cancel)
            return
        }

        if !kickoffRequestAdmitted, url == flow.configuration.signIn {
            kickoffRequestAdmitted = true
            decisionHandler(.allow)
            return
        }

        // The hidden view has no script or rendered document. Its only
        // admitted request is the configured first-party kickoff.
        guard kickoffRequestAdmitted, let attempt = flow.prepareHandoff(url, now: Date()) else {
            decisionHandler(.cancel)
            if flow.status == .storageUnavailable {
                resetNavigation()
                publish()
            } else {
                stopWithRestart()
            }
            return
        }

        let bootstrap = kickoffView
        kickoffView = nil
        decisionHandler(.cancel)
        bootstrap?.stopLoading()
        publish()
        openInBrowser(url) { [weak self] success in
            guard let self, !success else { return }
            self.flow.browserFailed(attempt: attempt)
            self.publish()
        }
    }

    public func webView(
        _ sender: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if sender === kickoffView {
            // A first-party HTML response cannot complete an auth kickoff.
            decisionHandler(.cancel)
            stopWithRestart()
            return
        }

        let isCloud = response.response.url.map(flow.configuration.isCloud) == true
        let httpStatus = (response.response as? HTTPURLResponse)?.statusCode ?? 500
        if sender === webView, flow.status == .finishing, response.isForMainFrame,
           (!isCloud || httpStatus >= 400 || !response.canShowMIMEType) {
            decisionHandler(.cancel)
            stopWithRestart()
        } else {
            decisionHandler(sender === webView && isCloud ? .allow : .cancel)
        }
    }

    public func webView(_ sender: WKWebView, didFinish navigation: WKNavigation!) {
        guard sender === webView, navigation != nil, navigation === returnNavigation else { return }
        returnNavigation = nil
        flow.completed()
        publish()
    }

    public func webView(_ sender: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if sender === kickoffView || (sender === webView && navigation != nil && navigation === returnNavigation) {
            stopWithRestart()
        }
    }

    public func webView(_ sender: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        webView(sender, didFail: navigation, withError: error)
    }

    public func webViewWebContentProcessDidTerminate(_ sender: WKWebView) {
        if sender === kickoffView || (sender === webView && flow.status == .finishing) {
            stopWithRestart()
        }
    }

    public func webView(
        _ sender: WKWebView,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        if let credential = fixtureChallengeResponse?(challenge) {
            completionHandler(.useCredential, credential)
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }
}
#endif
