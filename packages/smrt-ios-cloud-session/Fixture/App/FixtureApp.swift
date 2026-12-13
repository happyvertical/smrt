import Combine
import CryptoKit
import Security
@testable import SmrtCloudBrowser
import SwiftUI
import WebKit

@main
@MainActor
final class FixtureApp: UIResponder, UIApplicationDelegate {}

@MainActor
final class FixtureScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let model = FixtureModel()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = UIHostingController(rootView: FixtureView(shell: model.shell))
        self.window = window
        window.makeKeyAndVisible()
        model.launch()
        for activity in options.userActivities { _ = model.shell.handle(activity) }
    }

    func scene(_ scene: UIScene, continue activity: NSUserActivity) {
        _ = model.shell.handle(activity)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        model.shell.refresh()
    }
}

@MainActor
private final class FixtureModel: ObservableObject {
    let shell: CloudBrowserSession
    let alternate: CloudBrowserSession
    private var started = false
    private var subscriptions = Set<AnyCancellable>()
    private var controlTask: Task<Void, Never>?
    private let control: URLSession
    private let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

    init() {
        let configuration = try! CloudBrowserConfiguration(
            home: URL(string: "https://localhost:28443/")!,
            signIn: URL(string: "https://localhost:28443/auth/start")!,
            authorization: URL(string: "https://localhost:29443/authorize")!,
            callback: URL(string: "https://localhost:28443/auth/callback")!,
            lifetime: 180
        )

        let pin = ProcessInfo.processInfo.environment["FIXTURE_CERT_SHA256"]
        let challengeResponse: CloudBrowserSession.ChallengeResponse = { challenge in
            ControlTrust.credential(for: challenge, pin: pin)
        }
        let realBrowser = ProcessInfo.processInfo.environment["FIXTURE_REAL_BROWSER"] == "1"
        let browserCount = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("browserCount")
        let open: CloudBrowserSession.BrowserOpener = { url, completion in
            // Isolate browser delivery from this simulator fixture. The public
            // initializer uses UIApplication; this probe records its requested destination.
            guard url.scheme == "https", url.host == "localhost",
                  url.port == 29443, url.path == "/authorize" else {
                completion(false)
                return
            }
            let record: @MainActor @Sendable (Bool) -> Void = { success in
                if success {
                    let previous = (try? String(contentsOf: browserCount, encoding: .utf8)).flatMap(Int.init) ?? 0
                    try? String(previous + 1).write(to: browserCount, atomically: true, encoding: .utf8)
                }
                completion(success)
            }
            if realBrowser {
                UIApplication.shared.open(url, options: [:], completionHandler: record)
            } else {
                record(true)
            }
        }
        control = URLSession(configuration: .ephemeral, delegate: ControlTrust(pin: pin), delegateQueue: nil)
        shell = try! CloudBrowserSession(
            configuration: configuration, shellIdentifier: UUID(uuidString: "DAB26B99-EBAC-4091-8C31-22CB0C61171F")!,
            fixtureChallengeResponse: challengeResponse, openInBrowser: open
        )
        alternate = try! CloudBrowserSession(
            configuration: configuration, shellIdentifier: UUID(uuidString: "6FA343D4-87BD-4141-9EED-907DD7204DB4")!,
            fixtureChallengeResponse: challengeResponse, openInBrowser: open
        )
        shell.$status.sink { [weak self] in self?.write("status", value: String(describing: $0)) }
            .store(in: &subscriptions)
        alternate.$status.sink { [weak self] in self?.write("alternateStatus", value: String(describing: $0)) }
            .store(in: &subscriptions)
    }

    func launch() {
        guard !started else { return }
        started = true
        if let text = ProcessInfo.processInfo.environment["FIXTURE_INITIAL_ACTIVITY"], let url = URL(string: text) {
            deliver(url, target: shell)
        } else {
            shell.loadHome()
        }
        pollControl()
    }

    private func command(_ kind: String, target: String?) {
        switch kind {
        case "start":
            _ = shell.startSignIn()
        case "cancel":
            shell.cancelSignIn()
        case "return", "alternate":
            guard let target, let callback = URL(string: target) else { return }
            deliver(callback, target: kind == "alternate" ? alternate : shell)
        default:
            break
        }
    }

    private func pollControl() {
        let control = self.control
        controlTask = Task { [weak self] in
            let endpoint = URL(string: "https://localhost:28443/next-command")!
            while !Task.isCancelled {
                if let (data, _) = try? await control.data(from: endpoint),
                   let values = try? JSONDecoder().decode([String: String].self, from: data),
                   let kind = values["kind"] {
                    self?.command(kind, target: values["target"])
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    func write(_ label: String, value: some CustomStringConvertible) {
        try? Data(value.description.utf8).write(to: directory.appendingPathComponent(label), options: .atomic)
    }

    private func deliver(_ url: URL, target: CloudBrowserSession) {
        let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
        activity.webpageURL = url
        write(target === shell ? "return" : "alternateReturn", value: target.handle(activity))
    }
}

private struct FixtureView: View {
    @ObservedObject var shell: CloudBrowserSession

    var body: some View {
        VStack {
            Text("Browser sign-in \(String(describing: shell.status))")
            Button("Sign in") { _ = shell.startSignIn() }
            Button("Cancel") { shell.cancelSignIn() }
            CloudWebView(view: shell.webView)
        }
    }
}

private struct CloudWebView: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

private final class ControlTrust: NSObject, URLSessionDelegate, @unchecked Sendable {
    let pin: String?

    init(pin: String?) {
        self.pin = pin
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        if let credential = Self.credential(for: challenge, pin: pin) {
            completionHandler(.useCredential, credential)
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }

    static func credential(for challenge: URLAuthenticationChallenge, pin: String?) -> URLCredential? {
        guard challenge.protectionSpace.host == "localhost",
              challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf = chain.first else { return nil }
        let certificate = SecCertificateCopyData(leaf) as Data
        let present = SHA256.hash(data: certificate).map { String(format: "%02x", $0) }.joined()
        return present == pin ? URLCredential(trust: trust) : nil
    }
}
