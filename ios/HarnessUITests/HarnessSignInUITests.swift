import XCTest

/// The harness's own sign-in, on the offline demo (no server): account button,
/// Settings account section, and the cold-start banner.
final class HarnessSignInUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch(_ screen: String, extra: [String] = []) {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", screen, "-askedNotifications", "YES"] + extra
        app.launch()
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testAccountInDrawerAndSettings() {
        launch("drawer")
        let account = app.buttons["drawer.account"]
        XCTAssertTrue(account.waitForExistence(timeout: 10))
        XCTAssertEqual(account.value as? String, "Alex Martin, admin")
        shot("signin drawer account")
        account.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        let row = app.descendants(matching: .any)["account.row"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("@alex-m"), row.label)
        XCTAssertTrue(app.buttons["account.people"].exists)
        XCTAssertTrue(app.buttons["account.signOut"].exists)
        // The display-name field is only for a dsh without the harness sign-in.
        XCTAssertFalse(app.textFields["Display name"].exists)
        shot("signin settings account")
    }

    func testStartingBanner() {
        launch("chat", extra: ["-HarnessDemoStarting", "YES"])
        XCTAssertTrue(app.staticTexts["Starting your harness…"].waitForExistence(timeout: 10))
        shot("signin starting banner")
    }
}
