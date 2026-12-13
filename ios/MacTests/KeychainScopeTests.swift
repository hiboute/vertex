import XCTest
@testable import Vertex

/// A test host or local test build must not share the released app's keychain items.
final class KeychainScopeTests: XCTestCase {
    func testReleasedAppsShareTheBaseService() {
        XCTAssertEqual(KeychainScope.service("dev.vertex.harness.session", bundleID: "dev.vertex.mac"), "dev.vertex.harness.session")
        XCTAssertEqual(KeychainScope.service("dev.vertex.harness.session", bundleID: "dev.vertex.harness"), "dev.vertex.harness.session")
    }

    func testOtherBuildsGetTheirOwnService() {
        XCTAssertEqual(KeychainScope.service("dev.vertex.harness.session", bundleID: "dev.vertex.mac.cihost"),
                       "dev.vertex.harness.session.dev.vertex.mac.cihost")
    }
}
