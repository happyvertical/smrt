import Foundation
@testable import SmrtCloudBrowser
import XCTest

final class BrowserReturnTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 10_000)
    let home = URL(string: "https://work.example:8443/")!
    let kickoff = URL(string: "https://work.example:8443/auth/start")!
    let idp = URL(string: "https://accounts.example:9443/oidc/authorize")!
    let callback = URL(string: "https://work.example:8443/auth/callback")!

    func configuration(lifetime: TimeInterval = 30) throws -> CloudBrowserConfiguration {
        try CloudBrowserConfiguration(home: home, signIn: kickoff, authorization: idp, callback: callback, lifetime: lifetime)
    }

    func authorization(state: String = "valid-state") -> URL {
        var parts = URLComponents(url: idp, resolvingAgainstBaseURL: false)!
        parts.queryItems = [
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "redirect_uri", value: callback.absoluteString),
        ]
        return parts.url!
    }

    func returned(_ query: String = "state=valid-state&code=returned-proof") -> URL {
        URL(string: "\(callback.absoluteString)?\(query)")!
    }

    func testExactConfiguredAuthorityAndUnambiguousQuery() throws {
        let config = try configuration()
        XCTAssertEqual(config.authorizationState(authorization()), "valid-state")
        let auth = authorization().absoluteString
        for value in [
            "\(auth)&st%61te=other",
            "\(auth)&redirect_uri=other",
            auth.replacingOccurrences(of: "/oidc/authorize?", with: "/oidc/authorize/extra?"),
            auth.replacingOccurrences(of: "accounts.example:9443", with: "accounts.example:9444"),
            auth.replacingOccurrences(of: "accounts.example:9443", with: "accounts.example.:9443"),
            auth.replacingOccurrences(of: "accounts.example:9443", with: "x@accounts.example:9443"),
            auth.replacingOccurrences(of: "https://", with: "http://"),
            auth.replacingOccurrences(of: "/auth/callback", with: "/auth/foreign"),
            "\(auth)#fragment",
        ] {
            XCTAssertNil(config.authorizationState(URL(string: value)!), value)
        }
        XCTAssertTrue(config.isReserved(kickoff))
        XCTAssertTrue(config.isReserved(returned()))
        XCTAssertTrue(config.isReserved(URL(string: "https://work.example:8443/auth/%63allback")!))
        XCTAssertFalse(config.isReserved(home))
        XCTAssertNotNil(config.callbackPayload(returned()))
        for value in [
            returned("state=valid-state&code=x&code=y").absoluteString,
            returned("state=x&st%61te=y&code=x").absoluteString,
            returned("code=x").absoluteString,
            returned("state=x&code=x&error=access_denied").absoluteString,
            returned("state=x&code=%0A").absoluteString,
            returned().absoluteString.replacingOccurrences(of: "/auth/callback?", with: "/auth/%63allback?"),
            returned().absoluteString.replacingOccurrences(of: "/auth/callback?", with: "/auth/callback/?"),
            returned().absoluteString.replacingOccurrences(of: "work.example:8443", with: "other.example:8443"),
            returned().absoluteString.replacingOccurrences(of: "work.example:8443", with: "work.example:8444"),
            returned().absoluteString.replacingOccurrences(of: "work.example:8443", with: "x@work.example:8443"),
            "\(returned().absoluteString)#",
        ] {
            XCTAssertNil(config.callbackPayload(URL(string: value)!), value)
        }
        XCTAssertThrowsError(try configuration(lifetime: .infinity))
        XCTAssertThrowsError(try CloudBrowserConfiguration(
            home: home, signIn: kickoff, authorization: idp,
            callback: URL(string: "https://work.example:8444/auth/callback")!
        ))
    }

    func testWarmColdWrongStateAndOneUseBeforeWebViewLoad() throws {
        let config = try configuration()
        let store = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertNil(flow.prepareHandoff(authorization(), now: now))
        XCTAssertEqual(flow.accept(returned(), now: now), .ignored)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))
        XCTAssertNil(flow.prepareHandoff(authorization(), now: now))
        XCTAssertFalse(flow.start(now: now))
        XCTAssertEqual(store.value?.stateDigest, digest("valid-state"))
        let encoded = try JSONEncoder().encode(XCTUnwrap(store.value))
        let content = String(decoding: encoded, as: UTF8.self)
        XCTAssertFalse(content.contains("valid-state"))
        XCTAssertFalse(content.contains("returned-proof"))

        var cold = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(cold.status, .awaitingReturn)
        XCTAssertEqual(cold.accept(returned("state=wrong&code=x"), now: now), .ignored)
        XCTAssertEqual(cold.accept(returned(), now: now), .load(returned()))
        XCTAssertEqual(store.value?.phase, .returning)
        XCTAssertNil(store.value?.stateDigest)
        XCTAssertEqual(cold.accept(returned(), now: now), .ignored)
        var killed = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(killed.status, .restartRequired)
        XCTAssertEqual(killed.accept(returned(), now: now), .restartRequired)

        cold.completed()
        XCTAssertEqual(cold.status, .idle)
        XCTAssertNil(store.value)
        XCTAssertEqual(cold.accept(returned(), now: now), .ignored)
    }

    func testExpiryCancellationIdentityAndLateBrowserFailure() throws {
        let config = try configuration()
        let store = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))
        var other = BrowserReturnFlow(configuration: config, store: MemoryStore(), now: now)
        XCTAssertEqual(other.accept(returned(), now: now), .ignored)

        let shortened = try configuration(lifetime: 15)
        let differentConfiguration = BrowserReturnFlow(configuration: shortened, store: MemoryStore(value: store.value), now: now)
        XCTAssertEqual(differentConfiguration.status, .restartRequired)
        flow.expire(now: now.addingTimeInterval(30))
        XCTAssertEqual(flow.status, .restartRequired)
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)
        XCTAssertNil(store.value?.stateDigest)

        XCTAssertTrue(flow.start(now: now))
        let attempt = try XCTUnwrap(flow.prepareHandoff(authorization(), now: now))
        XCTAssertEqual(flow.accept(returned("state=valid-state&error=access_denied"), now: now), .restartRequired)
        XCTAssertNil(store.value?.stateDigest)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(state: "different"), now: now))
        flow.browserFailed(attempt: attempt)
        XCTAssertEqual(flow.status, .awaitingReturn)
        flow.fail()
        XCTAssertEqual(flow.status, .restartRequired)
        XCTAssertNotEqual(flow.accept(returned("state=different&code=x"), now: now), .load(returned()))
    }

    func testColdCancellationWithDeletionDenied() throws {
        let config = try configuration()
        let store = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))

        store.deniedDeletes = true
        flow.fail()
        XCTAssertEqual(flow.status, .restartRequired)
        XCTAssertNil(store.value?.stateDigest)

        var cold = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(cold.status, .restartRequired)
        XCTAssertEqual(cold.accept(returned(), now: now), .restartRequired)
    }

    func testColdClockRollbackRemainsDisarmedAfterClockRestoration() throws {
        let config = try configuration()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("pending.json")
        var flow = BrowserReturnFlow(configuration: config, store: FileBrowserReturnStore(file: file), now: now)
        XCTAssertTrue(flow.start(now: now))
        let handoff = now.addingTimeInterval(4)
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: handoff))

        let rolledBack = BrowserReturnFlow(
            configuration: config, store: FileBrowserReturnStore(file: file), now: handoff.addingTimeInterval(-1)
        )
        XCTAssertEqual(rolledBack.status, .restartRequired)
        XCTAssertNil(try FileBrowserReturnStore(file: file).read()?.stateDigest)

        var restored = BrowserReturnFlow(
            configuration: config, store: FileBrowserReturnStore(file: file), now: handoff
        )
        XCTAssertEqual(restored.status, .restartRequired)
        XCTAssertEqual(restored.accept(returned(), now: handoff), .restartRequired)
    }

    func testCancellationRequiresAtLeastOneDurableMutation() throws {
        let config = try configuration()
        let store = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))

        store.denied = true
        store.deniedDeletes = true
        flow.fail()
        XCTAssertEqual(flow.status, .storageUnavailable)
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)
        XCTAssertEqual(store.value?.phase, .awaitingReturn)

        store.denied = false
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))
        store.denied = true
        store.deniedDeletes = false
        flow.fail()
        XCTAssertEqual(flow.status, .restartRequired)
        XCTAssertNil(store.value)
        var recovered = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(recovered.accept(returned(), now: now), .ignored)
    }

    func testConsumeAndRemovalFailureKeepCurrentFlowBlocked() throws {
        let config = try configuration()
        let store = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))

        store.denied = true
        store.deniedDeletes = true
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)
        XCTAssertEqual(flow.status, .storageUnavailable)
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)
        XCTAssertEqual(store.value?.phase, .awaitingReturn)
    }

    func testColdReturnRequiresItsExactReadablePermit() throws {
        let config = try configuration()
        let record = MemoryStore()
        let permit = MemoryPermitStore()
        let store = AuthorizedBrowserReturnStore(records: record, permits: permit)
        var issued = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(issued.start(now: now))
        XCTAssertNotNil(issued.prepareHandoff(authorization(), now: now))
        let armed = try XCTUnwrap(permit.value)

        permit.value = nil
        var missing = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(missing.accept(returned(), now: now), .restartRequired)
        permit.value = Data([1])
        var mismatched = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(mismatched.accept(returned(), now: now), .restartRequired)
        permit.value = armed
        permit.deniedReads = true
        var unreadable = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(unreadable.status, .storageUnavailable)
        XCTAssertEqual(unreadable.accept(returned(), now: now), .restartRequired)

        permit.deniedReads = false
        var legitimate = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(legitimate.accept(returned(), now: now), .load(returned()))
        XCTAssertNil(permit.value)
    }

    func testColdCancellationAndClockRollbackDisarmWithUnreadablePermit() throws {
        let config = try configuration()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }

        for rollback in [false, true] {
            let record = FileBrowserReturnStore(
                file: directory.appendingPathComponent(rollback ? "rollback.json" : "cancel.json")
            )
            let permit = MemoryPermitStore()
            let store = AuthorizedBrowserReturnStore(records: record, permits: permit)
            var issued = BrowserReturnFlow(configuration: config, store: store, now: now)
            XCTAssertTrue(issued.start(now: now))
            let handoff = now.addingTimeInterval(5)
            XCTAssertNotNil(issued.prepareHandoff(authorization(), now: handoff))
            permit.deniedReads = true
            permit.deniedWrites = true

            var cold = BrowserReturnFlow(
                configuration: config, store: store,
                now: rollback ? handoff.addingTimeInterval(-1) : handoff
            )
            if !rollback {
                XCTAssertEqual(cold.status, .storageUnavailable)
                XCTAssertNil(cold.record?.stateDigest)
                XCTAssertEqual(cold.accept(returned(), now: handoff), .restartRequired)
                XCTAssertTrue(cold.cancel())
            }
            XCTAssertEqual(cold.status, .restartRequired)
            XCTAssertEqual(try record.read()?.phase, .restartRequired)
            XCTAssertNotNil(permit.value, "Only the file was writable.")

            permit.deniedReads = false
            permit.deniedWrites = false
            var recovered = BrowserReturnFlow(configuration: config, store: store, now: handoff)
            XCTAssertEqual(recovered.accept(returned(), now: handoff), .restartRequired)
        }
    }

    func testBlockedCallbackDisarmsAfterClockRollback() throws {
        let config = try configuration()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let record = FileBrowserReturnStore(file: directory.appendingPathComponent("pending.json"))
        let permit = MemoryPermitStore()
        let store = AuthorizedBrowserReturnStore(records: record, permits: permit)
        var issued = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(issued.start(now: now))
        let handoff = now.addingTimeInterval(5)
        XCTAssertNotNil(issued.prepareHandoff(authorization(), now: handoff))
        permit.deniedReads = true
        permit.deniedWrites = true

        var blocked = BrowserReturnFlow(configuration: config, store: store, now: handoff)
        XCTAssertEqual(blocked.status, .storageUnavailable)
        let rolledBack = handoff.addingTimeInterval(-1)
        XCTAssertEqual(blocked.accept(returned(), now: rolledBack), .restartRequired)
        XCTAssertEqual(try record.read()?.phase, .restartRequired)
        XCTAssertNotNil(permit.value, "Only the file was writable.")

        permit.deniedReads = false
        permit.deniedWrites = false
        var recovered = BrowserReturnFlow(configuration: config, store: store, now: handoff)
        XCTAssertEqual(recovered.status, .restartRequired)
        XCTAssertTrue(recovered.accept(returned(), now: handoff) == .restartRequired)
    }

    func testIndependentPermitRevocationDisarmsColdReturnAfterBothFileMutationsFail() throws {
        let config = try configuration()
        for ending in ["cancel", "denial", "consume", "rollback"] {
            let record = MemoryStore()
            let permit = MemoryPermitStore()
            let store = AuthorizedBrowserReturnStore(records: record, permits: permit)
            var issued = BrowserReturnFlow(configuration: config, store: store, now: now)
            XCTAssertTrue(issued.start(now: now))
            let handoff = now.addingTimeInterval(5)
            XCTAssertNotNil(issued.prepareHandoff(authorization(), now: handoff))
            record.denied = true
            record.deniedDeletes = true

            switch ending {
            case "cancel":
                issued.fail()
            case "denial":
                XCTAssertEqual(
                    issued.accept(returned("state=valid-state&error=access_denied"), now: handoff),
                    .restartRequired
                )
            case "consume":
                XCTAssertEqual(issued.accept(returned(), now: handoff), .restartRequired)
            default:
                issued = BrowserReturnFlow(configuration: config, store: store, now: now)
            }
            XCTAssertEqual(issued.status, .storageUnavailable, ending)
            XCTAssertEqual(record.value?.phase, .awaitingReturn, ending)
            XCTAssertNil(permit.value, ending)

            var cold = BrowserReturnFlow(configuration: config, store: store, now: handoff)
            XCTAssertEqual(cold.status, .restartRequired, ending)
            XCTAssertEqual(cold.accept(returned(), now: handoff), .restartRequired, ending)
        }
    }

    func testFileCanDisarmWhenPermitWritesAreUnavailable() throws {
        let config = try configuration()
        let record = MemoryStore()
        let permit = MemoryPermitStore()
        let store = AuthorizedBrowserReturnStore(records: record, permits: permit)
        var issued = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertTrue(issued.start(now: now))
        XCTAssertNotNil(issued.prepareHandoff(authorization(), now: now))

        permit.deniedWrites = true
        record.denied = true
        record.deniedDeletes = true
        issued.fail()
        XCTAssertEqual(issued.status, .storageUnavailable)
        XCTAssertEqual(issued.accept(returned(), now: now), .restartRequired)
        XCTAssertEqual(record.value?.phase, .awaitingReturn)
        XCTAssertNotNil(permit.value)

        record.denied = false
        var recovered = BrowserReturnFlow(configuration: config, store: store, now: now)
        recovered.fail()
        XCTAssertEqual(recovered.status, .restartRequired)
        XCTAssertNotNil(permit.value)
        var cold = BrowserReturnFlow(configuration: config, store: store, now: now)
        XCTAssertEqual(cold.accept(returned(), now: now), .restartRequired)
    }

    func testAtomicFileAndStorageFailureGateSideEffects() throws {
        let config = try configuration()
        let memory = MemoryStore()
        var flow = BrowserReturnFlow(configuration: config, store: memory, now: now)
        XCTAssertTrue(flow.start(now: now))
        memory.denied = true
        XCTAssertNil(flow.prepareHandoff(authorization(), now: now))
        XCTAssertEqual(flow.status, .storageUnavailable)

        memory.denied = false
        XCTAssertTrue(flow.start(now: now))
        XCTAssertNotNil(flow.prepareHandoff(authorization(), now: now))
        let pending = try XCTUnwrap(memory.value)
        memory.denied = true
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)
        XCTAssertEqual(flow.status, .storageUnavailable)
        XCTAssertNil(memory.value)
        XCTAssertEqual(flow.accept(returned(), now: now), .restartRequired)

        memory.denied = false
        var cold = BrowserReturnFlow(configuration: config, store: memory, now: now)
        XCTAssertEqual(cold.status, .idle)
        XCTAssertEqual(cold.accept(returned(), now: now), .ignored)

        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let disk = FileBrowserReturnStore(file: directory.appendingPathComponent("pending.json"))
        XCTAssertNil(try disk.read())
        try disk.write(pending)
        XCTAssertEqual(try disk.read()?.stateDigest, digest("valid-state"))
        try disk.write(nil)
        XCTAssertNil(try disk.read())
    }
}

private final class MemoryStore: BrowserReturnStore {
    var value: PendingBrowserReturn?
    var denied = false
    var deniedDeletes = false

    init(value: PendingBrowserReturn? = nil) {
        self.value = value
    }

    func read() throws -> PendingBrowserReturn? { value }
    func authorizesRecovery(of record: PendingBrowserReturn) throws -> Bool { true }
    func write(_ record: PendingBrowserReturn?) throws {
        if record == nil ? deniedDeletes : denied { throw CocoaError(.fileWriteNoPermission) }
        value = record
    }
}

private final class MemoryPermitStore: BrowserReturnPermitStore {
    var value: Data?
    var deniedReads = false
    var deniedWrites = false

    func read() throws -> Data? {
        if deniedReads { throw CocoaError(.fileReadNoPermission) }
        return value
    }

    func write(_ permit: Data?) throws {
        if deniedWrites { throw CocoaError(.fileWriteNoPermission) }
        value = permit
    }
}
