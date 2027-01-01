import Foundation

/// The shared outbox owns draft persistence and retries. Only the authorized
/// native service receives private URLs. It must deduplicate the key and
/// return its committed receipt before the outbox removes a draft.
public struct PackagedSubmission: Sendable {
    public let scope: PackagedClientScope
    public let idempotencyKey: String
    public let payload: Data
    public let attachments: [URL]

    public enum Result: Sendable {
        case applied(idempotencyKey: String)
        case conflict
        case rejected(reason: String)

        func receipt(for key: String) throws -> [String: String] {
            switch self {
            case .applied(let receipt):
                guard receipt == key else { throw Failure.unconfirmed }
                return ["status": "applied", "idempotencyKey": key]
            case .conflict: return ["status": "conflict"]
            case .rejected(let reason): return ["status": "rejected", "reason": reason]
            }
        }
    }

    enum Failure: Error { case invalidCommand, unconfirmed }

    init(_ parameters: [String: Any], scope: PackagedClientScope, photos: () throws -> [UUID: URL]) throws {
        guard parameters.count == 3, parameters["owner"] as? String == scope.ownerKey,
              parameters["destination"] as? String == scope.destinationKey,
              let command = parameters["command"] as? [String: Any],
              let key = command["idempotencyKey"] as? String, UUID(uuidString: key) != nil,
              let payload = command["payload"] as? [String: Any],
              let ids = command["attachments"] as? [String],
              command.keys.allSatisfy({ ["idempotencyKey", "payload", "attachments", "attempt"].contains($0) })
        else { throw Failure.invalidCommand }
        let files = ids.isEmpty ? [:] : try photos()
        self.attachments = try ids.map { id in
            guard let uuid = UUID(uuidString: id), let file = files[uuid] else { throw Failure.invalidCommand }
            return file
        }
        self.scope = scope
        self.idempotencyKey = key
        self.payload = try JSONSerialization.data(withJSONObject: payload)
    }
}
