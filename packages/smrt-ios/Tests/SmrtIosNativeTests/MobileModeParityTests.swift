import Foundation
@testable import SmrtIos
import XCTest

private struct MobileModes: Decodable {
    struct Cloud: Decodable {
        let home, signIn, authorization, callback: URL
    }
    struct Return: Decodable {
        let callback: String?
        let query: String
        let cold, load: Bool
        let seconds: TimeInterval
    }
    struct Page: Decodable {
        let url: String
        let mainFrame, bridge: Bool
    }
    struct Owner: Decodable {
        let principal, tenant, destination: String
        let trigger, grant: String?
        let allow: Bool?

        var scope: PackagedClientScope? {
            PackagedClientScope(connection: "primary", target: .cloud, installation: "fixture",
                                principal: principal, tenant: tenant, destination: destination, contract: "v1")
        }
    }
    let packagedPages: [Page]
    let queued: Owner
    let resume: [Owner]
    let standalone, paired: Int
    let cloud: Cloud
    let pages: [String: String]
    let pairingStates: [String: Bool]
    let handoff: URL
    let returns: [Return]

    static func read() throws -> Self {
        let packages = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let file = packages.appendingPathComponent("smrt-mobile/test/parity/fixtures/mobile-modes.json")
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
    }

    func configuration() throws -> CloudBrowserConfiguration {
        try CloudBrowserConfiguration(home: cloud.home, signIn: cloud.signIn,
                                      authorization: cloud.authorization, callback: cloud.callback)
    }
}

private final class ReturnStore: BrowserReturnStore {
    var pending: PendingBrowserReturn?
    func read() -> PendingBrowserReturn? { pending }
    func authorizesRecovery(of record: PendingBrowserReturn) -> Bool { true }
    func write(_ record: PendingBrowserReturn?) { pending = record }
}

final class MobileModeParityTests: XCTestCase {
    func testIsolatedPages() throws {
        let fixture = try MobileModes.read()
        let secret = String(repeating: "a", count: 64)
        let local = try XCTUnwrap(LocalLaunch(data: JSONSerialization.data(withJSONObject: [
            "port": fixture.standalone, "launch": secret, "ownerClaimRoute": "/claim"
        ])))
        let paired = try XCTUnwrap(PairedLaunch(data: JSONSerialization.data(withJSONObject: [
            "port": fixture.paired, "launch": secret, "control": String(repeating: "b", count: 64)
        ])))
        let cloud = try fixture.configuration()
        XCTAssertEqual(Set(fixture.pages.values), ["standalone", "paired", "cloud", "none"])
        for (address, mode) in fixture.pages {
            let url = try XCTUnwrap(URL(string: address))
            XCTAssertEqual(local.includes(url), mode == "standalone", address)
            XCTAssertEqual(paired.includes(url), mode == "paired", address)
            XCTAssertEqual(cloud.isCloud(url) && !cloud.isReserved(url), mode == "cloud", address)
        }
    }

    func testPackagedPageAndResumeBoundaries() throws {
        let fixture = try MobileModes.read()
        XCTAssertFalse(fixture.packagedPages.isEmpty)
        for page in fixture.packagedPages {
            let address = page.url.replacingOccurrences(of: "{client}", with: PackagedClientAssets.origin)
            let url = try XCTUnwrap(URL(string: address))
            XCTAssertEqual(PackagedClientAssets.admits(url, mainFrame: page.mainFrame), page.bridge, address)
        }
        let queued = try XCTUnwrap(fixture.queued.scope)
        XCTAssertFalse(fixture.resume.isEmpty)
        for test in fixture.resume {
            let active = try XCTUnwrap(test.scope)
            let allow = try XCTUnwrap(test.allow)
            XCTAssertEqual(queued.admitsResume(
                packagedRequest: test.trigger == "packaged", active: active,
                uploadGrant: test.grant == "active" ? active : nil
            ), allow, String(describing: test))
        }
    }

    func testPairingSurvivesLossOfConnectivity() throws {
        let fixture = try MobileModes.read()
        for (wire, paired) in fixture.pairingStates {
            let state = try XCTUnwrap(PairedState.State(rawValue: wire))
            XCTAssertEqual(state.paired, paired, wire)
        }
    }

    func testSingleUseBrowserReturns() throws {
        let fixture = try MobileModes.read()
        let config = try fixture.configuration()
        let now = Date(timeIntervalSince1970: 100)
        XCTAssertFalse(fixture.returns.isEmpty)
        for test in fixture.returns {
            let store = ReturnStore()
            var flow = BrowserReturnFlow(configuration: config, store: store, now: now)
            XCTAssertTrue(flow.start(now: now))
            XCTAssertNotNil(flow.prepareHandoff(fixture.handoff, now: now))
            let returned = now.addingTimeInterval(test.seconds)
            if test.cold { flow = BrowserReturnFlow(configuration: config, store: store, now: returned) }
            let url = try XCTUnwrap(URL(string: (test.callback ?? config.callback.absoluteString) + "?" + test.query))
            XCTAssertEqual(flow.accept(url, now: returned) == .load(url), test.load, test.query)
            XCTAssertNotEqual(flow.accept(url, now: returned), .load(url), test.query)
        }
    }
}
