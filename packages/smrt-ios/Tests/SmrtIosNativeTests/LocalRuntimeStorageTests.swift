import Foundation
@testable import SmrtIos
import XCTest

final class LocalRuntimeStorageTests: XCTestCase {
    private let fm = FileManager.default
    private var home: URL!
    private var support: URL { home.appendingPathComponent("Library/Application Support") }

    override func setUpWithError() throws {
        home = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: home, withIntermediateDirectories: false)
    }

    override func tearDownWithError() throws { try fm.removeItem(at: home) }

    func testRestartPreservesStateInPrivateDirectories() throws {
        let first = try LocalRuntimeStorage.prepare(home: home, support: support)
        for directory in [first.root, first.root.appendingPathComponent("state"), first.root.appendingPathComponent("data")] {
            let attributes = try fm.attributesOfItem(atPath: directory.path)
            XCTAssertEqual(attributes[.posixPermissions] as? Int, 0o700)
        }
        let marker = first.root.appendingPathComponent("data/marker")
        try Data("saved".utf8).write(to: marker)
        let next = try LocalRuntimeStorage.prepare(home: home, support: support)
        XCTAssertEqual(first.root, next.root)
        XCTAssertEqual(try Data(contentsOf: marker), Data("saved".utf8))
    }

    func testPairingIsExcludedFromBackupAndSeparateFromLocalData() throws {
        let paired = try LocalRuntimeStorage.prepare(home: home, support: support, for: .paired)
        XCTAssertEqual(paired.root.lastPathComponent, "SmrtPairedComputer")
        XCTAssertEqual(try paired.root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(try fm.attributesOfItem(atPath: paired.root.path)[.posixPermissions] as? Int, 0o700)
        XCTAssertTrue(try fm.contentsOfDirectory(atPath: paired.root.path).isEmpty)
        XCTAssertFalse(fm.fileExists(atPath: support.appendingPathComponent("SmrtLocalRuntime").path))
        let local = try LocalRuntimeStorage.prepare(home: home, support: support)
        try fm.removeItem(at: paired.root)
        try fm.createSymbolicLink(at: paired.root, withDestinationURL: local.root)
        XCTAssertThrowsError(try LocalRuntimeStorage.prepare(home: home, support: support, for: .paired))
    }

    func testWrongSupportLocationIsRejectedBeforeCreatingState() {
        XCTAssertThrowsError(try LocalRuntimeStorage.prepare(home: home, support: home))
        XCTAssertFalse(fm.fileExists(atPath: support.path))
    }

    func testRefusesRedirectedLibrary() throws {
        let redirected = home.appendingPathComponent("elsewhere")
        try fm.createDirectory(at: redirected, withIntermediateDirectories: false)
        try fm.createSymbolicLink(at: home.appendingPathComponent("Library"), withDestinationURL: redirected)
        XCTAssertThrowsError(try LocalRuntimeStorage.prepare(home: home, support: support))
        XCTAssertTrue(try fm.contentsOfDirectory(atPath: redirected.path).isEmpty)
    }

    func testRefusesExistingBroadPermissionsWithoutRepair() throws {
        let prepared = try LocalRuntimeStorage.prepare(home: home, support: support)
        try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: prepared.root.path)
        XCTAssertThrowsError(try LocalRuntimeStorage.prepare(home: home, support: support))
        XCTAssertEqual(try fm.attributesOfItem(atPath: prepared.root.path)[.posixPermissions] as? Int, 0o755)
    }

    func testRefusesDataSymlinkEvenWithinPrivateRoot() throws {
        let prepared = try LocalRuntimeStorage.prepare(home: home, support: support)
        let data = prepared.root.appendingPathComponent("data")
        try fm.removeItem(at: data)
        try fm.createSymbolicLink(at: data, withDestinationURL: prepared.root.appendingPathComponent("state"))
        XCTAssertThrowsError(try LocalRuntimeStorage.prepare(home: home, support: support))
    }
}
