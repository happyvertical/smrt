#if os(iOS)
import Combine
import Foundation
import Network
import UIKit
import WebKit

/// One computer, a private native control channel and a bridge-free WebView.
/// Retain this session for the life of the app's embedded runtime.
@MainActor
public final class PairedBrowserSession: NSObject, ObservableObject, WKNavigationDelegate {
    public enum Status { case idle, starting, unpaired, pairing, connecting, offline, connected, pageUnavailable, removed, forgetting, failed }
    public enum Problem { case unreadable, expired, used, offline, failed }

    @Published public private(set) var status: Status = .idle
    @Published public private(set) var problem: Problem?
    @Published public private(set) var webView: WKWebView?

    private let nodeStart: LocalBrowserSession.NodeStart
    private let transport = PairedTransport.session()
    private let network = NWPathMonitor()
    private var launch: PairedLaunch?
    private var snapshot = PairedState(state: .none, revision: 0)
    private var watch: Task<Void, Never>?
    private var opening: Task<Void, Never>?
    private var visibility: Task<Void, Never>?
    private var busy = false
    private var pageRecovery = PairedPageRecovery()

    public init(nodeStart: @escaping LocalBrowserSession.NodeStart) {
        self.nodeStart = nodeStart
        super.init()
    }

    deinit {
        watch?.cancel()
        opening?.cancel()
        visibility?.cancel()
        network.cancel()
        transport.invalidateAndCancel()
    }

    /// Requires the generated computer.mjs resource in the app's main bundle.
    public func start() {
        guard status == .idle else { return }
        status = .starting
        guard let script = Bundle.main.url(forResource: "computer", withExtension: "mjs"),
              let storage = try? LocalRuntimeStorage.prepare(for: .paired),
              EmbeddedNode.shared.start(
                nodeStart, arguments: [script.path, storage.root.path],
                ready: { [weak self] data in self?.begin(data) },
                exited: { [weak self] in self?.fail() }
              ) else { fail(); return }
        watch = Task { [weak self] in
            try? await Task.sleep(for: .seconds(45))
            if !Task.isCancelled { self?.fail() }
        }
    }

    private func begin(_ data: Data) {
        guard status == .starting else { return }
        guard let launch = PairedLaunch(data: data) else { fail(); return }
        self.launch = launch
        watch?.cancel()
        watch = nil
        let center = NotificationCenter.default
        for name in [UIApplication.didEnterBackgroundNotification, UIApplication.didBecomeActiveNotification] {
            center.addObserver(self, selector: #selector(updateVisibility), name: name, object: nil)
        }
        updateVisibility()
        network.pathUpdateHandler = { [weak self] _ in
            Task { @MainActor [weak self] in self?.retry() }
        }
        network.start(queue: .main)
    }

    private func observe(_ launch: PairedLaunch) {
        let transport = transport
        watch = Task { [weak self] in
            do {
                while !Task.isCancelled, let revision = self?.snapshot.revision {
                    let request = try launch.request(.state(after: revision))
                    let (data, response) = try await transport.data(for: request)
                    try Task.checkCancellation()
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                    try self?.receive(data)
                }
            } catch {
                if !Task.isCancelled { self?.fail() }
            }
        }
    }

    /// Supply a scanned or pasted ticket from a native action only.
    public func pair(_ code: String) {
        guard status == .unpaired || status == .removed else { return }
        let text = code.filter { !$0.isWhitespace }
        guard text.range(of: #"^[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}$"#,
                         options: .regularExpression) != nil else { problem = .unreadable; return }
        change(.pair(code: text, deviceName: UIDevice.current.model), to: .pairing)
    }

    /// The caller confirms this destructive action with the user.
    public func forget() {
        guard [.connected, .pageUnavailable, .offline, .connecting].contains(status) else { return }
        dropPage()
        change(.forget, to: .forgetting)
    }

    private func change(_ command: PairedLaunch.Command, to next: Status) {
        guard let launch, !busy else { return }
        busy = true
        problem = nil
        status = next
        Task {
            do {
                let (data, response) = try await transport.data(for: launch.request(command))
                guard self.launch != nil else { return }
                busy = false
                switch (response as? HTTPURLResponse)?.statusCode {
                case 200: try receive(data)
                case 409, 422:
                    guard next == .pairing else { fail(); return }
                    let answer = try JSONDecoder().decode([String: String].self, from: data)
                    switch answer["code"] {
                    case "code_invalid", "code_unreadable": problem = .unreadable
                    case "code_expired": problem = .expired
                    case "code_used": problem = .used
                    case "computer_offline": problem = .offline
                    default: problem = .failed
                    }
                    render()
                default: fail()
                }
            } catch { fail() }
        }
    }

    public func retry() {
        guard let launch, snapshot.state.paired else { return }
        if status == .pageUnavailable {
            // Reopen home with a fresh WebView. Never repeat a failed POST.
            pageRecovery.reset()
            render()
        }
        Task { _ = try? await transport.data(for: launch.request(.network)) }
    }

    @objc private func updateVisibility() {
        guard let launch else { return }
        // iOS can suspend both ends of a long poll. Restart it on foreground
        // instead of treating a timeout during suspension as a dead runtime.
        if UIApplication.shared.applicationState == .background {
            watch?.cancel()
            watch = nil
        } else if watch == nil {
            observe(launch)
        }
        let previous = visibility
        visibility = Task {
            await previous?.value
            guard !Task.isCancelled else { return }
            let active = UIApplication.shared.applicationState != .background
            _ = try? await transport.data(for: launch.request(active ? .active : .away))
        }
    }

    private func receive(_ data: Data) throws {
        guard launch != nil else { return }
        let next = try JSONDecoder().decode(PairedState.self, from: data)
        guard next.revision > 0 else { throw URLError(.badServerResponse) }
        snapshot.accept(next)
        if !busy { render() }
    }

    private func render() {
        if snapshot.state != .connected {
            pageRecovery.reset()
            dropPage()
        }
        switch snapshot.state {
        case .none: status = .unpaired
        case .removed: status = .removed
        case .offline: status = .offline
        case .connecting: status = .connecting
        case .connected:
            guard !pageRecovery.needsRetry else { status = .pageUnavailable; return }
            guard webView == nil, opening == nil, let launch else { return }
            status = .connecting
            opening = Task {
                do {
                    let (_, response) = try await transport.data(for: launch.bootstrap)
                    guard let http = response as? HTTPURLResponse,
                          let store = WKContentRuleListStore.default() else { throw URLError(.badServerResponse) }
                    let cookie = try launch.pageCookie(http)
                    guard let list = try await store.compileContentRuleList(
                        forIdentifier: "smrt-paired", encodedContentRuleList: launch.origin.rules) else { throw URLError(.cannotDecodeContentData) }
                    let config = WKWebViewConfiguration()
                    config.websiteDataStore = .nonPersistent()
                    config.userContentController.add(list)
                    await config.websiteDataStore.httpCookieStore.setCookie(cookie)
                    guard !Task.isCancelled else { return }
                    let view = WKWebView(frame: .zero, configuration: config)
                    view.navigationDelegate = self
                    webView = view
                    opening = nil
                    guard view.load(URLRequest(url: launch.home)) != nil else { pageFailed(view); return }
                    status = .connected
                } catch {
                    if !Task.isCancelled { fail() }
                }
            }
        }
    }

    private func dropPage() {
        opening?.cancel()
        opening = nil
        webView?.stopLoading()
        webView?.removeFromSuperview()
        webView = nil
    }

    private func fail() {
        launch = nil
        watch?.cancel()
        visibility?.cancel()
        network.cancel()
        transport.invalidateAndCancel()
        dropPage()
        status = .failed
    }

    public func webView(
        _ sender: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard sender === webView, let url = action.request.url, action.targetFrame?.isMainFrame == true,
              action.sourceFrame.isMainFrame, launch?.includes(url) == true else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    public func webView(
        _ sender: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        guard sender === webView, response.isForMainFrame,
              let url = response.response.url, launch?.includes(url) == true else {
            decisionHandler(.cancel)
            return
        }
        guard let http = response.response as? HTTPURLResponse,
              pageRecovery.admit(statusCode: http.statusCode), response.canShowMIMEType else {
            decisionHandler(.cancel)
            pageFailed(sender)
            return
        }
        decisionHandler(.allow)
    }

    private func pageFailed(_ sender: WKWebView, error: Error? = nil) {
        guard sender === webView, (error as? URLError)?.code != .cancelled else { return }
        pageRecovery.failed()
        dropPage()
        status = .pageUnavailable
    }

    public func webView(_ sender: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        pageFailed(sender, error: error)
    }

    public func webView(_ sender: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        pageFailed(sender, error: error)
    }

    public func webViewWebContentProcessDidTerminate(_ sender: WKWebView) {
        pageFailed(sender)
    }
}
#endif
