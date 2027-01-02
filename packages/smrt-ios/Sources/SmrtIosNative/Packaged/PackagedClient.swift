import Foundation

/// Stable identifiers supplied by the native host. Never derive these from
/// WebView input, a transient port, a cookie or the current sandbox path.
public struct PackagedClientScope: Equatable, Sendable {
    public enum Target: String, Sendable { case cloud, local, paired }

    public let connection: String
    public let target: Target
    public let installation: String
    public let principal: String
    public let tenant: String
    public let learner: String?
    public let destination: String
    public let contract: String
    let storeID: UUID

    public init?(
        connection: String, target: Target, installation: String,
        principal: String, tenant: String, learner: String? = nil,
        destination: String, contract: String
    ) {
        var fields = [connection, target.rawValue, installation, principal, tenant, destination, contract]
        if let learner { fields.append(learner) }
        guard fields.allSatisfy({ (1...512).contains($0.utf8.count) &&
            $0.utf8.allSatisfy { (33...126).contains($0) }
        }) else { return nil }
        self.connection = connection
        self.target = target
        self.learner = learner
        self.contract = contract
        self.installation = installation
        self.principal = principal
        self.tenant = tenant
        self.destination = destination
        let key = digest((["smrt-packaged-v1"] + fields).joined(separator: "\n"))
        storeID = key.withUnsafeBytes { UUID(uuid: $0.loadUnaligned(as: uuid_t.self)) }
    }

    // Only inert hashes leave the host. Keep signed-in local context
    // separate from authority to send, which can expire while offline.
    private func fingerprint(_ fields: [String]) -> String {
        digest(fields.joined(separator: "\n")).map { String(format: "%02x", $0) }.joined()
    }

    var ownerKey: String { fingerprint(["owner", installation, principal, tenant, learner ?? ""]) }
    var destinationKey: String {
        fingerprint(["destination", connection, target.rawValue, installation, destination, contract])
    }

    func status(authorized: Bool) -> [String: Any] {
        let binding: [String: Any] = ["owner": ownerKey, "destination": destinationKey, "authorized": authorized]
        return ["status": "signedIn", "signedIn": true, "uploadBinding": binding]
    }

    func capabilities(cloudBrowser: Bool, otherTargets: Set<Target>) -> [String: Bool] {
        let targets = otherTargets.union([target])
        return ["packagedUI": true, "offline": true, "hostedUI": cloudBrowser,
                "cloud": cloudBrowser || targets.contains(.cloud), "local": targets.contains(.local),
                "paired": targets.contains(.paired)]
    }

    /// Only an explicit request from the current packaged page may kick an
    /// uploader. Reauthentication can renew the grant, never change the owner.
    func admitsResume(packagedRequest: Bool, active: Self?, uploadGrant: Self?) -> Bool {
        packagedRequest && active == self && uploadGrant == self
    }
}

/// The only navigable document is the installed entry point. Its assets
/// come from an immutable bundle folder, never the writable photo store.
struct PackagedClientAssets {
    enum Failure: Error { case invalidBundle, invalidAsset }
    static let scheme = "smrt-client"
    static let origin = "smrt-client://bundle"
    static let entry = URL(string: origin + "/index.html")!
    private let directory: URL

    init(resources: URL) throws {
        let root = resources.resolvingSymlinksInPath()
        let folder = root.appendingPathComponent("smrt-client", isDirectory: true)
        guard folder.resolvingSymlinksInPath().path == folder.path else { throw Failure.invalidBundle }
        directory = folder
        _ = try asset(Self.entry)
    }

    static func admits(_ page: URL?, mainFrame: Bool) -> Bool {
        guard mainFrame, let page else { return false }
        return page == entry || page.absoluteString.hasPrefix(entry.absoluteString + "#")
    }

    func asset(_ request: URL) throws -> URL {
        guard request.absoluteString.hasPrefix(Self.origin + "/"),
              let path = URLComponents(url: request, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              path.range(of: #"^(/[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*)+$"#, options: .regularExpression) != nil
        else { throw Failure.invalidAsset }
        let file = directory.appendingPathComponent(String(path.dropFirst()))
        guard file.resolvingSymlinksInPath().path == file.path,
              try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
        else { throw Failure.invalidAsset }
        return file
    }
}

extension PackagedClientScope {
    static func photoID(_ url: URL) -> UUID? {
        let name = url.deletingPathExtension().lastPathComponent
        guard name.hasPrefix("photo-") else { return nil }
        return UUID(uuidString: String(name.dropFirst("photo-".count)))
    }

    /// Native access to captured files after a restart. Only Swift gets URLs.
    /// Resolve on the currently authorized scope before queuing a transfer.
    public func photos() throws -> [UUID: URL] {
        try photos(in: LocalRuntimeStorage.prepare(for: .packaged))
    }

    func photos(in storage: LocalRuntimeStorage) throws -> [UUID: URL] {
        let directory = try storage.photoDirectory(for: self)
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
        var photos: [UUID: URL] = [:]
        for file in files {
            guard let id = Self.photoID(file) else { continue }
            let info = try file.resourceValues(forKeys: keys)
            guard info.isRegularFile == true, info.isSymbolicLink != true, photos[id] == nil else {
                throw LocalRuntimeStorage.Failure.unsafeDirectory
            }
            photos[id] = file
        }
        return photos
    }
}

struct PackagedCall {
    let id: String
    let method: String
    let parameters: [String: Any]

    init?(_ wire: String) {
        guard wire.utf8.count <= 16_384,
              let request = try? JSONSerialization.jsonObject(with: Data(wire.utf8)) as? [String: Any],
              let id = request["id"] as? String, (1...128).contains(id.utf8.count),
              let method = request["method"] as? String, (1...100).contains(method.utf8.count),
              request.keys.allSatisfy({ ["id", "method", "params"].contains($0) }) else { return nil }
        guard let parameters = (request["params"] ?? [:]) as? [String: Any],
              parameters.isEmpty || method == "outbox.submit" else { return nil }
        self.parameters = parameters
        self.id = id
        self.method = method
    }
}
