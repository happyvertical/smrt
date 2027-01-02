import Foundation
@testable import SmrtIos
import XCTest

final class LocalLaunchTests: XCTestCase {
    private func message(port: Int = 4123, route: String = "/api/owner", secret: String = String(repeating: "a", count: 64)) -> Data {
        try! JSONSerialization.data(withJSONObject: ["port": port, "ownerClaimRoute": route, "launch": secret])
    }

    func testMalformedHandoffsFailClosed() {
        XCTAssertNil(LocalLaunch(data: Data("{}".utf8)))
        XCTAssertNil(LocalLaunch(data: Data(repeating: 0, count: 513)))
        for port in [0, -1, 65536] { XCTAssertNil(LocalLaunch(data: message(port: port))) }
        for route in ["//example.org", "/a/../b", "/a?x", "/a#b", "/a%2fb", "file://a"] {
            XCTAssertNil(LocalLaunch(data: message(route: route)))
        }
        XCTAssertNil(LocalLaunch(data: message(secret: "missing")))
        XCTAssertNil(LocalLaunch(data: message(secret: String(repeating: "z", count: 64))))
    }

    func testSingleOwnerRequestThenExactOriginOnly() throws {
        var launch = try XCTUnwrap(LocalLaunch(data: message()))
        let request = try XCTUnwrap(launch.request())
        let url = try XCTUnwrap(request.url)
        XCTAssertFalse(launch.admit(url, mainFrame: false, method: "GET"))
        XCTAssertFalse(launch.admit(url, mainFrame: true, method: "POST"))
        XCTAssertFalse(launch.admit(URL(string: "http://127.0.0.1:4123/")!, mainFrame: true, method: "GET"))
        XCTAssertTrue(launch.admit(url, mainFrame: true, method: "GET"))
        XCTAssertNil(launch.request())
        XCTAssertFalse(launch.admit(url, mainFrame: true, method: "GET"))
        for address in [
            "https://127.0.0.1:4123/", "http://127.0.0.1:4124/", "http://localhost:4123/",
            "http://127.0.0.1.example.org:4123/", "http://user@127.0.0.1:4123/",
            "file:///local", "http://127.0.0.1:4123/api/owner?launch=again"
        ] {
            XCTAssertFalse(launch.admit(URL(string: address)!, mainFrame: true, method: "GET"))
        }
        XCTAssertTrue(launch.admit(URL(string: "http://127.0.0.1:4123/notes")!, mainFrame: true, method: "POST"))
    }
}
