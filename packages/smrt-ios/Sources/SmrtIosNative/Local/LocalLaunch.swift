import Foundation

/// A single-use handoff from this process's embedded server. No credential is
/// part of the executable arguments, a readiness file, or a diagnostic.
struct LocalLaunch {
    let port: Int
    private let ownerRoute: String
    private var bootstrap: URL?

    init?(data: Data) {
        guard data.count <= 512,
              let message = try? JSONDecoder().decode(Message.self, from: data),
              (1...65535).contains(message.port),
              message.launch.utf8.count == 64,
              message.launch.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              message.ownerClaimRoute.utf8.count <= 200,
              message.ownerClaimRoute.range(of: #"^/[A-Za-z0-9_~-][A-Za-z0-9_.~-]*(?:/[A-Za-z0-9_~-][A-Za-z0-9_.~-]*)*$"#,
                                            options: .regularExpression) != nil,
              let url = URL(string: "http://127.0.0.1:\(message.port)\(message.ownerClaimRoute)?launch=\(message.launch)") else {
            return nil
        }
        port = message.port
        ownerRoute = message.ownerClaimRoute
        bootstrap = url
    }

    private struct Message: Decodable {
        let port: Int
        let ownerClaimRoute: String
        let launch: String
    }

    func includes(_ url: URL) -> Bool { LoopbackOrigin(port: port).includes(url) }

    mutating func admit(_ url: URL, mainFrame: Bool, method: String?) -> Bool {
        guard mainFrame, includes(url) else { return false }
        if let bootstrap {
            guard method == "GET", url == bootstrap else { return false }
            self.bootstrap = nil
            return true
        }
        // Only the initial native request may carry the owner link.
        return url.standardized.path != ownerRoute
    }

    var rules: String { LoopbackOrigin(port: port).rules }

    func request() -> URLRequest? {
        guard let bootstrap else { return nil }
        var request = URLRequest(url: bootstrap, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        return request
    }
}

/// Both local backends admit only their own listener.
struct LoopbackOrigin {
    let port: Int

    func includes(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == "127.0.0.1" && url.port == port &&
            url.user == nil && url.password == nil
    }

    /// Limit subresource loads as well as main-frame and redirect navigation.
    var rules: String {
        #"""
        [
          {"trigger":{"url-filter":".*"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^http://127[.]0[.]0[.]1:\#(port)/"},"action":{"type":"ignore-previous-rules"}}
        ]
        """#
    }
}
