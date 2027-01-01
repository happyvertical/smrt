import Foundation

/// Only native code talks to the proxy's administrative routes. The WebView
/// receives a short-lived, HttpOnly page cookie and an unadorned root URL.
struct PairedLaunch {
    let origin: LoopbackOrigin
    let home: URL
    private let launch: String
    private let control: String

    init?(data: Data) {
        struct Message: Decodable {
            let port: Int
            let launch: String
            let control: String
        }
        func valid(_ secret: String) -> Bool {
            secret.utf8.count == 64 && secret.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
        }
        guard data.count <= 512, let message = try? JSONDecoder().decode(Message.self, from: data),
              (1...65535).contains(message.port), valid(message.launch), valid(message.control),
              message.launch != message.control,
              let url = URL(string: "http://127.0.0.1:\(message.port)/") else { return nil }
        origin = LoopbackOrigin(port: message.port)
        home = url
        launch = message.launch
        control = message.control
    }

    func includes(_ url: URL) -> Bool {
        origin.includes(url) && !url.standardized.path.hasPrefix("/__smrt/")
    }

    enum Command {
        case state(after: Int)
        case pair(code: String, deviceName: String)
        case forget, network, active, away

        var path: String {
            switch self {
            case let .state(after): return "state?after=\(after)"
            case .pair: return "pair"
            case .forget: return "forget"
            case .network: return "network"
            case .active: return "active"
            case .away: return "away"
            }
        }
    }

    func request(_ command: Command) throws -> URLRequest {
        let url = home.appendingPathComponent("__smrt/control").absoluteString + "/" + command.path
        guard let endpoint = URL(string: url) else { throw URLError(.badURL) }
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 100)
        request.setValue(control, forHTTPHeaderField: "X-Smrt-Control")
        if case .state = command { return request }
        request.httpMethod = "POST"
        if case let .pair(code, deviceName) = command {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(["text": code, "deviceName": deviceName])
        }
        return request
    }

    var bootstrap: URLRequest {
        let url = home.appendingPathComponent("__smrt/open").appending(queryItems: [URLQueryItem(name: "launch", value: launch)])
        return URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
    }

    func pageCookie(_ response: HTTPURLResponse) throws -> HTTPCookie {
        guard response.url == bootstrap.url, response.statusCode == 303,
              response.value(forHTTPHeaderField: "Location") == "/",
              let header = response.value(forHTTPHeaderField: "Set-Cookie"),
              let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: home).first,
              cookie.name == "smrt_computer", cookie.domain == home.host, cookie.path == "/",
              cookie.isHTTPOnly, cookie.isSessionOnly, !cookie.value.isEmpty
        else { throw URLError(.badServerResponse) }
        return cookie
    }
}

/// A slow reply to a native command must never resurrect a forgotten computer.
struct PairedState: Decodable {
    enum State: String, Decodable {
        case none, connecting, connected, offline, removed
        var paired: Bool { self != .none && self != .removed }
    }
    let state: State
    let revision: Int

    mutating func accept(_ next: Self) {
        if next.revision > revision { self = next }
    }
}

/// Page availability and the desktop pairing are independent. A healthy
/// heartbeat must not automatically replay a failed form submission.
struct PairedPageRecovery {
    private(set) var needsRetry = false

    mutating func failed() { needsRetry = true }

    mutating func admit(statusCode: Int) -> Bool {
        if (500...599).contains(statusCode) { failed() }
        return !needsRetry
    }

    mutating func reset() { needsRetry = false }
}

final class PairedTransport: NSObject, URLSessionTaskDelegate {
    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.connectionProxyDictionary = [:]
        return URLSession(configuration: config, delegate: PairedTransport(), delegateQueue: nil)
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        // Never forward a control secret, pairing ticket, or launch request.
        completionHandler(nil)
    }
}
