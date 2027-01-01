import Foundation
@testable import SmrtIos
import XCTest

final class PairedLaunchTests: XCTestCase {
    private let launch = String(repeating: "a", count: 64)
    private let control = String(repeating: "b", count: 64)

    private func message(port: Int = 4123, secret: String? = nil) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["port": port, "launch": launch, "control": secret ?? control])
    }

    func testPageFailureNeedsExplicitRetryEvenWhenThePairingStaysConnected() {
        var recovery = PairedPageRecovery()
        XCTAssertTrue(recovery.admit(statusCode: 200))
        XCTAssertTrue(recovery.admit(statusCode: 404))
        XCTAssertFalse(recovery.admit(statusCode: 503))
        XCTAssertTrue(recovery.needsRetry)
        XCTAssertFalse(recovery.admit(statusCode: 200))
        recovery.reset()
        XCTAssertTrue(recovery.admit(statusCode: 200))
        recovery.failed()
        XCTAssertTrue(recovery.needsRetry)
        recovery.reset()
        XCTAssertFalse(recovery.needsRetry)
    }

    func testRejectsMalformedHandoffAndReusedSecrets() throws {
        XCTAssertNil(PairedLaunch(data: Data("{}".utf8)))
        XCTAssertNil(PairedLaunch(data: try message() + Data(repeating: 32, count: 513)))
        for port in [0, -1, 65536] { XCTAssertNil(PairedLaunch(data: try message(port: port))) }
        for secret in [launch, "", String(repeating: "z", count: 64), String(control.dropLast())] {
            XCTAssertNil(PairedLaunch(data: try message(secret: secret)))
        }
    }

    func testOnlyPagesOnExactListenerAreAdmitted() throws {
        let host = try XCTUnwrap(PairedLaunch(data: message()))
        XCTAssertEqual(host.home.absoluteString, "http://127.0.0.1:4123/")
        XCTAssertTrue(host.includes(host.home.appendingPathComponent("notes")))
        XCTAssertFalse(host.includes(try XCTUnwrap(host.bootstrap.url)))
        XCTAssertFalse(host.includes(try XCTUnwrap(host.request(.forget).url)))
        for address in [
            "https://127.0.0.1:4123/", "http://127.0.0.1:4124/", "http://localhost:4123/",
            "http://127.0.0.1.example.org:4123/", "http://user@127.0.0.1:4123/", "file:///local",
            "http://127.0.0.1:4123/a/../__smrt/control/pair"
        ] { XCTAssertFalse(host.includes(try XCTUnwrap(URL(string: address)))) }
    }

    func testControlRequestsKeepTicketAndSecretsSeparate() throws {
        let host = try XCTUnwrap(PairedLaunch(data: message()))
        let state = try host.request(.state(after: 9))
        XCTAssertEqual(state.httpMethod, "GET")
        XCTAssertEqual(state.url?.absoluteString, "http://127.0.0.1:4123/__smrt/control/state?after=9")
        XCTAssertEqual(state.value(forHTTPHeaderField: "X-Smrt-Control"), control)
        let request = try host.request(.pair(code: "private", deviceName: "Phone"))
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "http://127.0.0.1:4123/__smrt/control/pair")
        let payload = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.httpBody))
        XCTAssertEqual(payload, ["text": "private", "deviceName": "Phone"])
        XCTAssertNil(host.bootstrap.value(forHTTPHeaderField: "X-Smrt-Control"))
        XCTAssertEqual(host.bootstrap.url?.absoluteString, "http://127.0.0.1:4123/__smrt/open?launch=\(launch)")
        XCTAssertNil(PairedTransport.session().configuration.httpCookieStorage)
    }

    func testBootstrapAcceptsOnlyExpectedSessionCookieAndRedirect() throws {
        let host = try XCTUnwrap(PairedLaunch(data: message()))
        func response(_ cookie: String, destination: String = "/") throws -> HTTPURLResponse {
            try XCTUnwrap(HTTPURLResponse(url: XCTUnwrap(host.bootstrap.url), statusCode: 303, httpVersion: nil,
                                        headerFields: ["Set-Cookie": cookie, "Location": destination]))
        }
        let valid = "smrt_computer=session; Path=/; HttpOnly; SameSite=Strict"
        XCTAssertEqual(try host.pageCookie(response(valid)).value, "session")
        XCTAssertThrowsError(try host.pageCookie(response(valid, destination: "https://example.org")))
        for broken in ["other=session; Path=/; HttpOnly", "smrt_computer=session; Path=/", valid + "; Max-Age=100"] {
            XCTAssertThrowsError(try host.pageCookie(response(broken)))
        }
    }

    func testStaleResponsesCannotUndoRevocation() throws {
        var current = PairedState(state: .connected, revision: 2)
        current.accept(PairedState(state: .removed, revision: 3))
        current.accept(PairedState(state: .connected, revision: 2))
        current.accept(PairedState(state: .offline, revision: 3))
        XCTAssertEqual(current.state, .removed)
        for value in ["none", "connecting", "connected", "offline", "removed"] {
            let data = Data("{\"state\":\"\(value)\",\"revision\":4}".utf8)
            XCTAssertEqual(try JSONDecoder().decode(PairedState.self, from: data).state.rawValue, value)
        }
        XCTAssertThrowsError(try JSONDecoder().decode(PairedState.self, from: Data(#"{"state":"unknown","revision":5}"#.utf8)))
    }

    @MainActor
    func testSecondEmbeddedRuntimeRefusedEvenAfterExit() async {
        let host = EmbeddedNode()
        let stopped = expectation(description: "runtime exited")
        XCTAssertTrue(host.start({ _, _ in 0 }, arguments: ["first"], ready: { _ in }, exited: { stopped.fulfill() }))
        await fulfillment(of: [stopped], timeout: 2)
        XCTAssertFalse(host.start({ _, _ in 0 }, arguments: ["second"], ready: { _ in }, exited: {}))
    }
}
