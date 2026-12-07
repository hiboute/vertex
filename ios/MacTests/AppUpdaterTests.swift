import XCTest
@testable import Vertex

/// The self-update's feed and switches (AppUpdater). The real check, download
/// and install are proved on a Mac against a served appcast, not here.
@MainActor
final class AppUpdaterTests: XCTestCase {
    override func tearDown() {
        UserDefaults.standard.removeObject(forKey: AppUpdater.feedOverrideKey)
        UserDefaults.standard.removeObject(forKey: AppUpdater.betaKey)
        super.tearDown()
    }

    func testTheFeedIsTheHarnessRelay() throws {
        guard Config.hasServer else { throw XCTSkip("no server on this Mac") }
        XCTAssertEqual(AppUpdater.feedURL(), Config.baseURL.appending(path: "__harness/api/apps/mac/appcast.xml"))
    }

    func testAnOverrideReplacesTheFeed() {
        UserDefaults.standard.set("http://127.0.0.1:8089/appcast.xml", forKey: AppUpdater.feedOverrideKey)
        XCTAssertEqual(AppUpdater.feedURL()?.absoluteString, "http://127.0.0.1:8089/appcast.xml")
        UserDefaults.standard.set("not a url", forKey: AppUpdater.feedOverrideKey)
        XCTAssertNotEqual(AppUpdater.feedURL()?.absoluteString, "not a url")
    }

    func testBetaIsTheChannelOfPreReleases() {
        let u = AppUpdater()
        XCTAssertFalse(u.isAvailable, "a unit-test host never starts Sparkle")
        XCTAssertFalse(u.beta)
        u.beta = true
        XCTAssertTrue(UserDefaults.standard.bool(forKey: AppUpdater.betaKey))
    }

    func testTheVersionNamesTheBuild() {
        XCTAssertTrue(AppUpdater.version.contains("("), AppUpdater.version)
    }
}
