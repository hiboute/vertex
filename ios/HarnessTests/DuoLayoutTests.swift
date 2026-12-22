import XCTest
import UIKit
@testable import Harness

final class DuoLayoutTests: XCTestCase {
    func testActionsClearTheClockOnEachDisplay() {
        XCTAssertEqual(DuoRail.actionsTop(inner: false), 168)
        XCTAssertEqual(DuoRail.actionsTop(inner: true), 116)
    }

    @MainActor
    func testRailRequiresPhoneAndSufficientInset() {
        XCTAssertNil(DuoRail.under(trailing: 43.9))
        if UIDevice.current.userInterfaceIdiom == .phone {
            XCTAssertEqual(DuoRail.under(trailing: 44)?.width, 44)
            XCTAssertEqual(DuoRail.under(trailing: 62.9)?.width, 62)
        } else {
            XCTAssertNil(DuoRail.under(trailing: 62.9))
        }
    }
}
