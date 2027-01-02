import SmrtMobileSupport
import XCTest

final class LocationOutcomeTests: XCTestCase {
    func testPortableStatesRespectPermissionAndFixAvailability() {
        XCTAssertEqual(LocationOutcome.resolve(allowed: true, denied: false, reduced: false, hasFix: true), .granted)
        XCTAssertEqual(LocationOutcome.resolve(allowed: true, denied: false, reduced: true, hasFix: true), .approximate)
        XCTAssertEqual(LocationOutcome.resolve(allowed: false, denied: true, reduced: false, hasFix: true), .denied)
        XCTAssertEqual(LocationOutcome.resolve(allowed: true, denied: false, reduced: false, hasFix: false), .unavailable)
    }
}
