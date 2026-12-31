#if os(iOS)
import Darwin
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
    private static var started = false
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
        guard !Self.started, let resources = Bundle.main.resourceURL else { fail(); return }
        #if SWIFT_PACKAGE
        let scripts = Bundle.module
        #else
        let scripts = Bundle.main
        #endif
        guard let script = scripts.url(forResource: "launch", withExtension: "mjs"),
              let storage = try? LocalRuntimeStorage.prepare() else { fail(); return }
        Self.started = true
        status = .starting
        let server = resources.appendingPathComponent("server", isDirectory: true)
        let pipe = Pipe()
        let arguments = ["node", script.path, storage.root.path, server.path, String(pipe.fileHandleForWriting.fileDescriptor)]
        let run = nodeStart
        let thread = Thread { [weak self] in
            var argv = arguments.map { strdup($0) }
            defer {
                argv.forEach { free($0) }
                try? pipe.fileHandleForWriting.close()
                Task { @MainActor [weak self] in self?.fail() }
            }
            guard argv.allSatisfy({ $0 != nil }) else { return }
            argv.append(nil)
            _ = run(Int32(arguments.count), &argv)
        }
        thread.stackSize = 8 * 1024 * 1024
        thread.start()

        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(45))
            if !Task.isCancelled { self?.fail() }
        }
        // A single write smaller than PIPE_BUF. The native thread owns both
        // descriptors, so Node never closes a descriptor that might be reused.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = [UInt8](repeating: 0, count: 513)
            let count = Darwin.read(pipe.fileHandleForReading.fileDescriptor, &buffer, buffer.count)
            let handoff = count > 0 ? LocalLaunch(data: Data(buffer.prefix(count))) : nil
            Task { @MainActor [weak self] in
                guard let self, self.status == .starting else { return }
                guard let handoff else { self.fail(); return }
                self.open(handoff)
            }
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
