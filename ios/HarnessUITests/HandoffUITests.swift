import XCTest

/// Native sign-in through the gate's /__app/auth (the gate's /__app/auth handoff) with the
/// gate in local test mode in front of a local dsh. Skipped unless the runner gets
/// `TEST_RUNNER_E2E_GATE=http://127.0.0.1:8080`.
final class HandoffUITests: XCTestCase {
    private var gate: String { ProcessInfo.processInfo.environment["E2E_GATE"] ?? "" }

    override func setUpWithError() throws {
        try XCTSkipIf(gate.isEmpty, "E2E_GATE not set; run the gate locally to exercise the system sign-in sheet.")
        continueAfterFailure = false
    }

    func testSignInThroughSystemSheet() {
        let app = XCUIApplication()
        app.launchArguments = ["-baseURL", gate, "-HarnessSignOut", "YES", "-HarnessHandoff", "YES",
                               "-askedNotifications", "YES", "-appearance", "light"]
        app.launch()
        let signIn = app.buttons["signin.button"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 15))
        attach("handoff 1 sign-in")
        signIn.tap()

        // iOS asks before an app opens a sign-in sheet for a site.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let proceed = springboard.buttons["Continue"]
        if proceed.waitForExistence(timeout: 10) {
            attach("handoff 2 system prompt")
            proceed.tap()
        }
        // The gate answers /__app/auth with a redirect to harness://auth; the sheet
        // closes by itself and the app trades the dsh token for its cookie.
        XCTAssertTrue(app.buttons["Open sessions"].waitForExistence(timeout: 45), "Not signed in after the sheet")
        attach("handoff 3 signed in")
        app.buttons["Open sessions"].tap()
        XCTAssertTrue(app.drawerEntry("drawer.plugins").waitForExistence(timeout: 10))
        attach("handoff 4 drawer")
    }

    private func attach(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
