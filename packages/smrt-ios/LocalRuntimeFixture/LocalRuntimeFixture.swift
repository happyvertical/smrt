#if targetEnvironment(simulator)
import Foundation
import NodeMobile
import UIKit
import WebKit

@main
final class LocalRuntimeFixture: UIResponder, UIApplicationDelegate {}

@objc(LocalRuntimeSceneDelegate)
final class LocalRuntimeSceneDelegate: UIResponder, UIWindowSceneDelegate, WKNavigationDelegate {
    var window: UIWindow?
    private var webView: WKWebView?
    private var endpoint: URL?
    private var state: URL?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        let controller = UIViewController()
        controller.view = web
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        webView = web
        do {
            let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                appropriateFor: nil, create: true)
            let state = support.appendingPathComponent("SmrtLocalRuntimeFixture", isDirectory: true)
            try FileManager.default.createDirectory(at: state, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            for name in ["ready.json", "rendered.json", "failed"] {
                let file = state.appendingPathComponent(name)
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            }
            self.state = state
            let entry = Bundle.main.url(forResource: "start", withExtension: "cjs")!.path
            let statePath = state.path
            let run = Thread {
                var argv: [UnsafeMutablePointer<CChar>?] = [
                    strdup("node"), strdup(entry), strdup(statePath), nil,
                ]
                defer { argv.forEach { free($0) } }
                _ = node_start(Int32(argv.count - 1), &argv)
            }
            run.stackSize = 8 * 1024 * 1024
            run.start()
            waitForDiagnostic(attemptsLeft: 150)
        } catch {
            web.loadHTMLString("<h1>Unable to prepare simulator storage</h1>", baseURL: nil)
        }
    }

    private func waitForDiagnostic(attemptsLeft: Int) {
        guard let state else { return }
        if let data = try? Data(contentsOf: state.appendingPathComponent("ready.json")),
           let ready = try? JSONDecoder().decode(Ready.self, from: data), (1...65535).contains(ready.port),
           UUID(uuidString: ready.route) != nil,
           let url = URL(string: "http://127.0.0.1:\(ready.port)/\(ready.route)") {
            endpoint = url
            webView?.load(URLRequest(url: url))
        } else if attemptsLeft > 0 && !FileManager.default.fileExists(atPath: state.appendingPathComponent("failed").path) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                self?.waitForDiagnostic(attemptsLeft: attemptsLeft - 1)
            }
        } else {
            webView?.loadHTMLString("<h1>Embedded runtime diagnostic failed</h1>", baseURL: nil)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = action.targetFrame?.isMainFrame == true && action.request.url == endpoint
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url == endpoint, let state else { return }
        webView.evaluateJavaScript("document.querySelector('#result')?.textContent") { result, _ in
            guard let text = result as? String else { return }
            try? Data(text.utf8).write(to: state.appendingPathComponent("rendered.json"), options: .atomic)
        }
    }

    private struct Ready: Decodable {
        let port: Int
        let route: String
    }
}
#endif
