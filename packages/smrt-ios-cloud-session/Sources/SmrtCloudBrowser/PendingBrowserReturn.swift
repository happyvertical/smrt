import Foundation

public enum CloudBrowserSignInStatus: Equatable {
    case idle
    case starting
    case awaitingReturn
    case finishing
    case restartRequired
    case storageUnavailable
}

struct PendingBrowserReturn: Codable {
    enum Phase: String, Codable {
        case starting
        case awaitingReturn
        case returning
        case restartRequired
    }

    let attempt: UUID
    let configuration: Data
    let issuedAt: Date
    let expiresAt: Date
    var phase: Phase
    var handoffAt: Date?
    var stateDigest: Data?

    func isLive(configuration: CloudBrowserConfiguration, now: Date) -> Bool {
        let earliest = handoffAt ?? issuedAt
        return self.configuration == configuration.fingerprint
            && issuedAt <= earliest && earliest <= now && now < expiresAt
            && expiresAt.timeIntervalSince(issuedAt) <= configuration.lifetime
    }
}

protocol BrowserReturnStore {
    func read() throws -> PendingBrowserReturn?
    func authorizesRecovery(of record: PendingBrowserReturn) throws -> Bool
    func write(_ record: PendingBrowserReturn?) throws
}

extension BrowserReturnStore {
    func authorizesRecovery(of record: PendingBrowserReturn) throws -> Bool { false }
}

struct FileBrowserReturnStore: BrowserReturnStore {
    let file: URL

    init(file: URL) {
        self.file = file
    }

    init(shellIdentifier: UUID) throws {
        var directory = try FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        ).appendingPathComponent("SmrtCloudBrowser", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        file = directory.appendingPathComponent(shellIdentifier.uuidString).appendingPathExtension("json")
    }

    func read() throws -> PendingBrowserReturn? {
        do {
            let data = try Data(contentsOf: file)
            return try JSONDecoder().decode(PendingBrowserReturn.self, from: data)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        }
    }

    func write(_ record: PendingBrowserReturn?) throws {
        if let record {
            let data = try JSONEncoder().encode(record)
            #if os(iOS)
            try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try data.write(to: file, options: .atomic)
            #endif
        } else {
            do {
                try FileManager.default.removeItem(at: file)
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                return
            }
        }
    }
}

struct BrowserReturnFlow {
    enum ReturnDecision: Equatable {
        case ignored
        case load(URL)
        case restartRequired
    }

    let configuration: CloudBrowserConfiguration
    let store: any BrowserReturnStore
    private(set) var record: PendingBrowserReturn?
    private(set) var status: CloudBrowserSignInStatus

    init(configuration: CloudBrowserConfiguration, store: any BrowserReturnStore, now: Date) {
        self.configuration = configuration
        self.store = store
        do {
            guard let saved = try store.read() else {
                status = .idle
                return
            }
            record = saved
            status = .restartRequired
            guard saved.phase == .awaitingReturn else { return }

            // A readable file can expose expiry or clock rollback even when
            // the independent permit cannot be read. Disarm before consulting it.
            guard saved.handoffAt != nil, saved.stateDigest?.count == 32,
                  saved.isLive(configuration: configuration, now: now) else {
                fail()
                return
            }
            if try store.authorizesRecovery(of: saved) {
                status = .awaitingReturn
            } else {
                record?.stateDigest = nil
            }
        } catch {
            status = .storageUnavailable
            // Preserve only the pending metadata needed to disarm the file.
            record?.stateDigest = nil
        }
    }

    private var hasUnreadablePermit: Bool {
        status == .storageUnavailable && record?.phase == .awaitingReturn
    }

    var tracksExpiry: Bool {
        [.starting, .awaitingReturn, .finishing].contains(status) || hasUnreadablePermit
    }

    mutating func start(now: Date) -> Bool {
        guard status != .starting, status != .awaitingReturn, status != .finishing else { return false }
        let next = PendingBrowserReturn(
            attempt: UUID(), configuration: configuration.fingerprint, issuedAt: now,
            expiresAt: now.addingTimeInterval(configuration.lifetime), phase: .starting
        )
        return persist(next, then: .starting)
    }

    mutating func prepareHandoff(_ url: URL, now: Date) -> UUID? {
        guard status == .starting, var current = record,
              current.isLive(configuration: configuration, now: now),
              let state = configuration.authorizationState(url) else { return nil }
        current.phase = .awaitingReturn
        current.handoffAt = now
        current.stateDigest = digest(state)
        return persist(current, then: .awaitingReturn) ? current.attempt : nil
    }

    mutating func accept(_ url: URL, now: Date) -> ReturnDecision {
        guard let payload = configuration.callbackPayload(url) else { return .ignored }
        switch status {
        case .idle, .starting, .finishing:
            return .ignored
        case .restartRequired:
            return .restartRequired
        case .storageUnavailable:
            expire(now: now)
            return .restartRequired
        case .awaitingReturn:
            break
        }
        guard var current = record, current.isLive(configuration: configuration, now: now) else {
            fail()
            return .restartRequired
        }
        guard current.stateDigest == digest(payload.state) else { return .ignored }
        if case .error = payload {
            fail()
            return .restartRequired
        }

        current.phase = .returning
        current.stateDigest = nil
        guard persist(current, then: .finishing) else {
            // A failed consume must not leave a return armed for a cold launch.
            _ = persist(nil, then: .storageUnavailable)
            return .restartRequired
        }
        return .load(url)
    }

    mutating func expire(now: Date) {
        guard tracksExpiry, let record, !record.isLive(configuration: configuration, now: now) else { return }
        fail()
    }

    mutating func browserFailed(attempt: UUID) {
        if status == .awaitingReturn && record?.attempt == attempt {
            fail()
        }
    }

    mutating func completed() {
        guard status == .finishing else { return }
        _ = persist(nil, then: .idle)
    }

    mutating func cancel() -> Bool {
        guard status == .starting || status == .awaitingReturn || hasUnreadablePermit else { return false }
        fail()
        return true
    }

    mutating func fail() {
        // Commit a non-admissible record before reporting cancellation or
        // expiry. Its protection survives process death and clock restoration.
        if var invalidated = record {
            invalidated.phase = .restartRequired
            invalidated.stateDigest = nil
            if persist(invalidated, then: .restartRequired) { return }
        }
        _ = persist(nil, then: .restartRequired)
    }

    private mutating func persist(_ next: PendingBrowserReturn?, then status: CloudBrowserSignInStatus) -> Bool {
        do {
            try store.write(next)
            record = next
            self.status = status
            return true
        } catch {
            record = nil
            self.status = .storageUnavailable
            return false
        }
    }
}
