import Foundation
@testable import SmrtIos
import XCTest

final class PackagedClientTests: XCTestCase {
    private let fm = FileManager.default
    private var home: URL!
    private var resources: URL { home.appendingPathComponent("Resources", isDirectory: true) }
    private var folder: URL { resources.appendingPathComponent("smrt-client", isDirectory: true) }
    private var support: URL { home.appendingPathComponent("Library/Application Support", isDirectory: true) }

    override func setUpWithError() throws {
        home = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true).resolvingSymlinksInPath()
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws { try fm.removeItem(at: home) }

    private func scope(_ principal: String = "owner", installation: String = "local",
                       tenant: String = "default", destination: String = "local",
                       target: PackagedClientScope.Target = .local, learner: String? = nil,
                       connection: String = "profile", contract: String = "v1") throws -> PackagedClientScope {
        try XCTUnwrap(PackagedClientScope(connection: connection, target: target, installation: installation,
                                          principal: principal, tenant: tenant, learner: learner,
                                          destination: destination, contract: contract))
    }

    func testOnlyBundledResourcesAndMainEntryAreTrusted() throws {
        XCTAssertThrowsError(try PackagedClientAssets(resources: resources))
        let entry = folder.appendingPathComponent("index.html")
        try Data("packaged".utf8).write(to: entry)
        let script = folder.appendingPathComponent("main.js")
        try Data().write(to: script)
        let assets = try PackagedClientAssets(resources: resources)
        let origin = PackagedClientAssets.origin
        XCTAssertEqual(try assets.asset(PackagedClientAssets.entry), entry)
        let js = try XCTUnwrap(URL(string: origin + "/main.js"))
        XCTAssertEqual(try assets.asset(js), script)
        XCTAssertFalse(PackagedClientAssets.admits(js, mainFrame: true))
        XCTAssertTrue(PackagedClientAssets.admits(URL(string: origin + "/index.html#notes"), mainFrame: true))
        let secret = resources.appendingPathComponent("secret.js")
        try Data().write(to: secret)
        try fm.createSymbolicLink(at: folder.appendingPathComponent("link.js"), withDestinationURL: secret)
        for attack in ["/../secret.js", "/%2e%2e/secret.js", "/link.js", "//index.html", "/%69ndex.html",
                       ":8000/index.html", "@external.invalid/index.html", "/%2fsecret.js"] {
            let url = try XCTUnwrap(URL(string: origin + attack))
            XCTAssertFalse(PackagedClientAssets.admits(url, mainFrame: true), attack)
            XCTAssertThrowsError(try assets.asset(url), attack)
        }
        try fm.removeItem(at: folder)
        try fm.createSymbolicLink(at: folder, withDestinationURL: resources)
        XCTAssertThrowsError(try PackagedClientAssets(resources: resources))
    }

    func testScopeComponentsAreDistinctAndNeverFallBackToAnAnonymousOwner() throws {
        let valid = try scope()
        XCTAssertNil(PackagedClientScope(connection: "id", target: .local, installation: "app", principal: "", tenant: "t", destination: "d", contract: "v1"))
        XCTAssertNil(PackagedClientScope(connection: "id", target: .local, installation: "app", principal: "x\ny", tenant: "t", destination: "d", contract: "v1"))
        XCTAssertFalse(valid.admitsResume(packagedRequest: true, active: nil, uploadGrant: valid))
        for other in try [scope("other"), scope(installation: "cloud"), scope(tenant: "elsewhere"),
                          scope(destination: "other"), scope(learner: "student"), scope(connection: "profile2"),
                          scope(target: .paired), scope(contract: "v2")] {
            XCTAssertNotEqual(valid.storeID, other.storeID)
            XCTAssertFalse(valid.admitsResume(packagedRequest: true, active: valid, uploadGrant: other))
            XCTAssertFalse(valid.admitsResume(packagedRequest: true, active: other, uploadGrant: valid))
        }
    }

    func testScopedPhotosSurviveRestartAndRefuseRedirects() throws {
        let owner = try scope()
        let storage = try LocalRuntimeStorage.prepare(home: home, support: support, for: .packaged)
        let directory = try storage.photoDirectory(for: owner)
        let id = UUID()
        let captured = directory.appendingPathComponent("photo-\(id.uuidString.lowercased()).jpg")
        try Data("held".utf8).write(to: captured)
        let restarted = try LocalRuntimeStorage.prepare(home: home, support: support, for: .packaged)
        let recovered = try XCTUnwrap(scope().photos(in: restarted)[id])
        XCTAssertEqual(try Data(contentsOf: recovered), Data("held".utf8))
        for other in try [scope("another"), scope(tenant: "other"), scope(destination: "cloud")] {
            XCTAssertTrue(try other.photos(in: restarted).isEmpty)
        }
        let link = directory.appendingPathComponent("photo-\(UUID().uuidString).jpg")
        try fm.createSymbolicLink(at: link, withDestinationURL: captured)
        XCTAssertThrowsError(try owner.photos(in: restarted))
        let foreign = try scope("foreign")
        let foreignDirectory = try storage.photoDirectory(for: foreign)
        try fm.removeItem(at: foreignDirectory)
        try fm.createSymbolicLink(at: foreignDirectory, withDestinationURL: directory)
        XCTAssertThrowsError(try foreign.photos(in: restarted))
        XCTAssertEqual(try Data(contentsOf: captured), Data("held".utf8))
    }

    func testCapabilitiesDescribeEnabledSurfacesAndTargets() throws {
        let cloud = try scope(target: .cloud)
        XCTAssertEqual(cloud.capabilities(cloudBrowser: true, otherTargets: []), [
            "packagedUI": true, "hostedUI": true, "offline": true, "cloud": true, "local": false, "paired": false
        ])
        XCTAssertEqual(cloud.capabilities(cloudBrowser: false, otherTargets: [.paired, .local]), [
            "packagedUI": true, "hostedUI": false, "offline": true, "cloud": true, "local": true, "paired": true
        ])
    }

    func testTransportResolvesOnlyScopedPhotosAndRequiresAMatchingReceipt() throws {
        let owner = try scope("owner", tenant: "north", destination: "records")
        let file = UUID()
        let upload = home.appendingPathComponent("photo.jpg")
        let key = UUID().uuidString
        let command: [String: Any] = ["idempotencyKey": key, "payload": ["note": "offline"],
                                      "attachments": [file.uuidString], "attempt": 1]
        var params: [String: Any] = ["command": command, "owner": owner.ownerKey,
                                     "destination": owner.destinationKey]
        let submission = try PackagedSubmission(params, scope: owner) { [file: upload] }
        XCTAssertEqual(submission.attachments, [upload])
        XCTAssertEqual(submission.idempotencyKey, key)
        XCTAssertEqual(submission.scope, owner)
        let applied = PackagedSubmission.Result.applied(idempotencyKey: key)
        XCTAssertEqual(try applied.receipt(for: key)["idempotencyKey"], key)
        XCTAssertThrowsError(try applied.receipt(for: "other"))
        XCTAssertThrowsError(try PackagedSubmission(params, scope: owner) { [:] })
        for other in try [scope(tenant: "south", destination: "records"), scope(tenant: "north", destination: "other")] {
            XCTAssertThrowsError(try PackagedSubmission(params, scope: other) { [file: upload] })
        }
        params["destination"] = "https://example.test"
        XCTAssertThrowsError(try PackagedSubmission(params, scope: owner) { [file: upload] })
        let status = try XCTUnwrap(owner.status(authorized: false)["uploadBinding"] as? [String: Any])
        XCTAssertEqual(status["authorized"] as? Bool, false)
        XCTAssertNotEqual(status["owner"] as? String, "owner")
        XCTAssertNotEqual(status["destination"] as? String, "records")
    }

    func testNativeMessageCannotSetOwnerEndpointOrUploadParameters() {
        let call = PackagedCall(#"{"id":"request:1","method":"media.capturePhoto","params":{}}"#)
        XCTAssertEqual(call?.method, "media.capturePhoto")
        XCTAssertEqual(PackagedCall(#"{"id":"request:2","method":"uploads.resume"}"#)?.id, "request:2")
        for wire in [
            #"{"id":"","method":"media.capturePhoto"}"#,
            #"{"id":"1","method":"uploads.resume","tenant":"elsewhere"}"#,
            #"{"id":"1","method":"uploads.resume","params":{"destination":"evil"}}"#,
            #"{"id":"1","method":"uploads.resume","params":null}"#,
            #"{"id":"1","method":"uploads.resume","params":[]}"#,
            String(repeating: "a", count: 16_385)
        ] { XCTAssertNil(PackagedCall(wire)) }
    }
}
