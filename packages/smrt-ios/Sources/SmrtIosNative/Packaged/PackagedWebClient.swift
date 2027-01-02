import Foundation
import UniformTypeIdentifiers
import WebKit

// Keep the actual WebKit policy executable in the macOS SwiftPM suite.
// Only the iOS entry point selects the bundle and native camera presenter.
@available(macOS 14.0, *)
@MainActor
final class PackagedWebClient: NSObject, WKNavigationDelegate {
    typealias Capture = @MainActor (Bool) async throws -> [[String: Any]]
    typealias Submit = @MainActor (PackagedSubmission) async throws -> PackagedSubmission.Result
    let webView: WKWebView
    private let scope: PackagedClientScope
    private let activeScope: @MainActor () -> PackagedClientScope?
    private let capture: Capture?
    private let submit: Submit?
    private let uploadGrant: @MainActor () -> PackagedClientScope?
    private let resumeUploads: (@MainActor (PackagedClientScope) -> Void)?
    private var closed = false
    private var generation = 0
    private var pending: Task<Void, Never>?
    private var sending: Task<Void, Never>?

    init(
        resources: URL, capabilities: [String: Bool], scope: PackagedClientScope,
        activeScope: @escaping @MainActor () -> PackagedClientScope?,
        capture: Capture?, submit: Submit?,
        uploadGrant: @escaping @MainActor () -> PackagedClientScope?,
        resumeUploads: (@MainActor (PackagedClientScope) -> Void)?
    ) throws {
        let assets = try PackagedClientAssets(resources: resources)
        self.scope = scope
        self.activeScope = activeScope
        self.capture = capture
        self.submit = submit
        self.uploadGrant = uploadGrant
        self.resumeUploads = resumeUploads
        let configuration = WKWebViewConfiguration()
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: scope.storeID)
        configuration.setURLSchemeHandler(try ClientResources(assets, capabilities), forURLScheme: PackagedClientAssets.scheme)
        let bridge = ClientMessages()
        configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "smrtNative")
        configuration.userContentController.addUserScript(WKUserScript(
            source: ClientMessages.port, injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        bridge.session = self
        webView.navigationDelegate = self
        webView.load(URLRequest(url: PackagedClientAssets.entry))
    }

    func close() {
        guard !closed else { return }
        closed = true
        invalidate()
        webView.stopLoading()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "smrtNative", contentWorld: .page)
    }

    private func invalidate() {
        generation += 1
        sending?.cancel()
        sending = nil
        pending?.cancel()
        pending = nil
    }

    private var active: Bool { !closed && activeScope() == scope }

    func webView(
        _ sender: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let allow = sender === webView && active && action.request.httpMethod == "GET" &&
            action.sourceFrame.isMainFrame &&
            PackagedClientAssets.admits(action.request.url, mainFrame: action.targetFrame?.isMainFrame == true)
        decisionHandler(allow ? .allow : .cancel)
    }

    func webView(
        _ sender: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        let allow = sender === webView && active && response.canShowMIMEType &&
            PackagedClientAssets.admits(response.response.url, mainFrame: response.isForMainFrame)
        decisionHandler(allow ? .allow : .cancel)
    }

    func webView(_ sender: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if sender === webView { invalidate() }
    }

    func webViewWebContentProcessDidTerminate(_ sender: WKWebView) {
        if sender === webView { close() }
    }

    fileprivate func receive(_ message: WKScriptMessage, reply: @escaping (Any?, String?) -> Void) {
        let frame = message.frameInfo
        let trusted = message.webView === webView && frame.securityOrigin.protocol == PackagedClientAssets.scheme &&
            frame.securityOrigin.host == "bundle" && PackagedClientAssets.admits(frame.request.url, mainFrame: frame.isMainFrame) &&
            PackagedClientAssets.admits(webView.url, mainFrame: true)
        guard trusted, active, let wire = message.body as? String, let call = PackagedCall(wire) else {
            reply(nil, "Invalid device request")
            return
        }
        func fail(_ code: String) { reply(["id": call.id, "error": ["code": code, "message": code]], nil) }
        switch call.method {
        case "auth.status":
            let authorized = (submit != nil || resumeUploads != nil) && uploadGrant() == scope
            reply(["id": call.id, "result": scope.status(authorized: authorized)], nil)
        case "outbox.submit":
            guard let submit else { return fail("unsupported") }
            guard sending == nil else { return fail("busy") }
            let issued = generation
            sending = Task { [weak self] in
                guard let self else { return fail("closed") }
                defer { if self.generation == issued { self.sending = nil } }
                guard self.generation == issued, self.active, self.uploadGrant() == self.scope else {
                    return fail("sign-in-required")
                }
                do {
                    let item = try PackagedSubmission(call.parameters, scope: self.scope, photos: self.scope.photos)
                    let receipt = try await submit(item)
                    guard self.generation == issued, self.active, self.uploadGrant() == self.scope else {
                        return fail("closed")
                    }
                    reply(["id": call.id, "result": try receipt.receipt(for: item.idempotencyKey)], nil)
                } catch {
                    fail("unconfirmed")
                }
            }
        case "uploads.resume":
            guard let resumeUploads else { return fail("unsupported") }
            guard scope.admitsResume(packagedRequest: trusted, active: activeScope(), uploadGrant: uploadGrant()) else {
                return fail("sign-in-required")
            }
            resumeUploads(scope)
            reply(["id": call.id, "result": NSNull()], nil)
        case "media.capturePhoto", "media.pickPhotos":
            guard let capture else { return fail("unsupported") }
            guard pending == nil else { return fail("busy") }
            let issued = generation
            pending = Task { [weak self] in
                defer { if self?.generation == issued { self?.pending = nil } }
                do {
                    guard self?.generation == issued, self?.active == true else { return fail("closed") }
                    let files = try await capture(call.method == "media.capturePhoto")
                    guard self?.generation == issued, self?.active == true else { return fail("closed") }
                    reply(["id": call.id, "result": ["files": files]], nil)
                } catch {
                    fail("capture-unavailable")
                }
            }
        default: fail("unsupported")
        }
    }

}

@available(macOS 14.0, *)
@MainActor
private final class ClientMessages: NSObject, WKScriptMessageHandlerWithReply {
    weak var session: PackagedWebClient?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let session else { replyHandler(nil, "Client closed"); return }
        session.receive(message, reply: replyHandler)
    }

    // Match the shared mobile port. WebKit delivers replies to the calling
    // document, without injecting a callback into a replacement page.
    static let port = #"""
    (() => {
      const port = new EventTarget();
      port.postMessage = data => {
        const send = value => port.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(value)}));
        window.webkit.messageHandlers.smrtNative.postMessage(data).then(send, () =>
          send({id: JSON.parse(data).id, error:{code:'closed',message:'Client closed'}}));
      };
      Object.defineProperty(window, 'smrtNative', {value: port});
    })();
    """#
}

private final class ClientResources: NSObject, WKURLSchemeHandler {
    let assets: PackagedClientAssets
    let offer: Data
    init(_ assets: PackagedClientAssets, _ capabilities: [String: Bool]) throws {
        self.assets = assets
        self.offer = try JSONSerialization.data(withJSONObject: capabilities)
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        do {
            guard task.request.httpMethod == "GET", let url = task.request.url else {
                throw PackagedClientAssets.Failure.invalidAsset
            }
            let data: Data
            let mime: String
            if url.absoluteString == PackagedClientAssets.origin + "/smrt-shell.json" {
                data = offer
                mime = "application/json"
            } else {
                let file = try assets.asset(url)
                data = try Data(contentsOf: file, options: .mappedIfSafe)
                mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            }
            let policy = "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
                "img-src 'self' data: blob:; font-src 'self'; frame-src 'none'; base-uri 'none'; form-action 'none'"
            guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": mime, "Cache-Control": "no-store",
                               "X-Content-Type-Options": "nosniff", "Content-Security-Policy": policy])
            else { throw PackagedClientAssets.Failure.invalidAsset }
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        } catch {
            task.didFailWithError(URLError(.resourceUnavailable))
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
