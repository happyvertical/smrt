import CryptoKit
import Foundation

public enum CloudBrowserConfigurationError: Error {
    case invalidEndpoint
    case invalidLifetime
    case invalidShellIdentifier
    case duplicateShell
}

public struct CloudBrowserConfiguration {
    public let home: URL
    public let signIn: URL
    public let authorization: URL
    public let callback: URL
    public let lifetime: TimeInterval

    let homeEndpoint: Endpoint
    let signInEndpoint: Endpoint
    let authorizationEndpoint: Endpoint
    let callbackEndpoint: Endpoint
    let fingerprint: Data

    public init(
        home: URL,
        signIn: URL,
        authorization: URL,
        callback: URL,
        lifetime: TimeInterval = 300
    ) throws {
        guard let homeEndpoint = Endpoint(configured: home),
              let signInEndpoint = Endpoint(configured: signIn),
              let authorizationEndpoint = Endpoint(configured: authorization),
              let callbackEndpoint = Endpoint(configured: callback),
              homeEndpoint.origin == signInEndpoint.origin,
              homeEndpoint.origin == callbackEndpoint.origin,
              ![homeEndpoint, signInEndpoint, callbackEndpoint].contains(authorizationEndpoint),
              Set([homeEndpoint.path, signInEndpoint.path, callbackEndpoint.path]).count == 3 else {
            throw CloudBrowserConfigurationError.invalidEndpoint
        }
        guard lifetime.isFinite, (1...900).contains(lifetime) else {
            throw CloudBrowserConfigurationError.invalidLifetime
        }

        self.home = home
        self.signIn = signIn
        self.authorization = authorization
        self.callback = callback
        self.lifetime = lifetime
        self.homeEndpoint = homeEndpoint
        self.signInEndpoint = signInEndpoint
        self.authorizationEndpoint = authorizationEndpoint
        self.callbackEndpoint = callbackEndpoint
        self.fingerprint = digest(
            [home, signIn, authorization, callback].map(\.absoluteString).joined(separator: "\n")
        )
    }

    func authorizationState(_ url: URL) -> String? {
        guard let parts = HTTPSURL(url), parts.endpoint == authorizationEndpoint,
              let state = parts.state,
              parts.unique("redirect_uri") == callback.absoluteString else { return nil }
        return state
    }

    func callbackPayload(_ url: URL) -> CallbackPayload? {
        guard let parts = HTTPSURL(url), parts.endpoint == callbackEndpoint,
              let state = parts.state else { return nil }
        let codes = parts.items(named: "code")
        let errors = parts.items(named: "error")
        if errors.isEmpty, codes.count == 1, let code = codes[0].value,
           (1...4096).contains(code.utf8.count),
           code.utf8.allSatisfy({ (0x21...0x7e).contains($0) }) {
            return .code(state: state)
        }
        if codes.isEmpty, errors.count == 1, let error = errors[0].value,
           !error.isEmpty, error.utf8.count <= 128 {
            return .error(state: state)
        }
        return nil
    }

    func isCloud(_ url: URL) -> Bool {
        HTTPSURL(url, allowFragment: true)?.endpoint.origin == homeEndpoint.origin
    }

    func isReserved(_ url: URL) -> Bool {
        guard isCloud(url) else { return false }
        let paths = [signInEndpoint.path, callbackEndpoint.path]
        let normalized = "/" + url.standardized.path.split(separator: "/").joined(separator: "/")
        return paths.contains(url.standardized.path) || paths.contains(normalized)
    }
}

enum CallbackPayload {
    case code(state: String)
    case error(state: String)

    var state: String {
        switch self {
        case let .code(state), let .error(state): state
        }
    }
}

struct HTTPSOrigin: Equatable {
    let host: String
    let port: Int
}

struct Endpoint: Equatable {
    let origin: HTTPSOrigin
    let path: String

    init(origin: HTTPSOrigin, path: String) {
        self.origin = origin
        self.path = path
    }

    init?(configured url: URL) {
        guard let parsed = HTTPSURL(url), parsed.parts.percentEncodedQuery == nil,
              !parsed.endpoint.path.contains("%"),
              !parsed.endpoint.path.contains("//"),
              !parsed.endpoint.path.split(separator: "/").contains(where: { $0 == "." || $0 == ".." }) else {
            return nil
        }
        self = parsed.endpoint
    }
}

private struct HTTPSURL {
    let parts: URLComponents
    let endpoint: Endpoint

    init?(_ url: URL, allowFragment: Bool = false) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https",
              let host = parts.percentEncodedHost?.lowercased(),
              !host.isEmpty, !host.hasSuffix("."),
              host.utf8.allSatisfy({
                  (0x61...0x7a).contains($0) || (0x30...0x39).contains($0) || $0 == 0x2d || $0 == 0x2e
              }),
              parts.user == nil, parts.password == nil,
              allowFragment || parts.percentEncodedFragment == nil,
              let separator = url.absoluteString.range(of: "://") else { return nil }
        let authority = url.absoluteString[separator.upperBound...].prefix { !"/?#".contains($0) }.lowercased()
        let port = parts.port ?? 443
        guard (1...65535).contains(port),
              authority == (parts.port == nil ? host : "\(host):\(port)") else { return nil }

        self.parts = parts
        let path = parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath
        self.endpoint = Endpoint(origin: HTTPSOrigin(host: host, port: port), path: path)
    }

    func items(named name: String) -> [URLQueryItem] {
        (parts.queryItems ?? []).filter { $0.name == name }
    }

    func unique(_ name: String) -> String? {
        let matches = items(named: name)
        return matches.count == 1 ? matches[0].value : nil
    }

    var state: String? {
        guard let value = unique("state"), (1...512).contains(value.utf8.count),
              value.utf8.allSatisfy({ (0x21...0x7e).contains($0) }) else { return nil }
        return value
    }
}

func digest(_ value: String) -> Data {
    Data(SHA256.hash(data: Data(value.utf8)))
}
