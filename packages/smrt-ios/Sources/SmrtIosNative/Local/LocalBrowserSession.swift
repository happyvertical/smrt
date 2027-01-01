#if os(iOS)
import Foundation
import WebKit

/// One embedded Node process and one local WebView for the lifetime of the app.
/// The app links its chosen runtime and supplies its native entry point.
@MainActor
public final class LocalBrowserSession: NSObject, WKNavigationDelegate {
    public typealias NodeStart = @Sendable (Int32, UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>) -> Int32
    public enum Status { case idle, starting, loading, ready, failed }

    public let webView: WKWebView
    public private(set) var status: Status = .idle
    private let nodeStart: NodeStart
    private var launch: LocalLaunch?
    private var timeout: Task<Void, Never>?

    public init(nodeStart: @escaping NodeStart) {
        self.nodeStart = nodeStart
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        webView.navigationDelegate = self
    }

    /// Start only once. An embedded runtime that exits requires an app restart.
    public func start() {
        guard status == .idle else { return }
        guard let resources = Bundle.main.resourceURL else { fail(); return }
        #if SWIFT_PACKAGE
        let scripts = Bundle.module
        #else
        let scripts = Bundle.main
        #endif
        guard let script = scripts.url(forResource: "launch", withExtension: "mjs"),
              let storage = try? LocalRuntimeStorage.prepare() else { fail(); return }
        status = .starting
        let server = resources.appendingPathComponent("server", isDirectory: true)
        guard EmbeddedNode.shared.start(
            nodeStart, arguments: [script.path, storage.root.path, server.path],
            ready: { [weak self] data in
                guard let self, self.status == .starting else { return }
                guard let handoff = LocalLaunch(data: data) else { self.fail(); return }
                self.open(handoff)
            },
            exited: { [weak self] in self?.fail() }
        ) else { fail(); return }

        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(45))
            if !Task.isCancelled { self?.fail() }
        }
    }

    private func open(_ handoff: LocalLaunch) {
        let store = WKContentRuleListStore.default()
        store?.compileContentRuleList(
            forIdentifier: "smrt-local-\(handoff.port)",
            encodedContentRuleList: handoff.rules
        ) { [weak self] list, _ in
            guard let self, self.status == .starting else { return }
            guard let list, let request = handoff.request() else { self.fail(); return }
            self.webView.configuration.userContentController.add(list)
            self.launch = handoff
            self.status = .loading
            if self.webView.load(request) == nil { self.fail() }
        }
        if store == nil { fail() }
    }

    private func fail() {
        status = .failed
        timeout?.cancel()
        launch = nil
        webView.stopLoading()
    }

    public func webView(
        _ sender: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard sender === webView, let url = action.request.url,
              action.targetFrame?.isMainFrame == true, action.sourceFrame.isMainFrame,
              launch?.admit(url, mainFrame: true, method: action.request.httpMethod) == true else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    public func webView(
        _ sender: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        guard sender === webView, response.isForMainFrame, response.canShowMIMEType,
              let url = response.response.url, launch?.includes(url) == true else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    public func webView(_ sender: WKWebView, didFinish navigation: WKNavigation!) {
        guard sender === webView, status == .loading, let url = sender.url,
              launch?.includes(url) == true else { return }
        timeout?.cancel()
        status = .ready
    }

    public func webViewWebContentProcessDidTerminate(_ sender: WKWebView) {
        if sender === webView { fail() }
    }
}
#endif
