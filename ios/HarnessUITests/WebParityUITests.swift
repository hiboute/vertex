import XCTest

/// The web-parity surfaces on the offline demo fixtures (no server needed):
/// composer + menu, drawer entries from host plugins, the Plugins page sections.
final class WebParityUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func launch(_ screen: String) {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", screen, "-askedNotifications", "YES"]
        app.launch()
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func tap(_ e: XCUIElement, _ t: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ok = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter.wait(for: [ok], timeout: t), .completed, "Not hittable: \(e)", file: file, line: line)
        e.tap()
    }

    func testComposerMenu() {
        launch("chat")
        tap(app.buttons["composer.plus"])
        XCTAssertTrue(app.staticTexts["Add"].waitForExistence(timeout: 5))
        for id in ["file", "photos", "goal", "plan", "feedback", "compact", "permission", "model", "export"] {
            XCTAssertTrue(app.buttons["menu.\(id)"].exists, "No \(id) row")
        }
        XCTAssertTrue(app.staticTexts["Set or view the goal for a long-running task"].exists)
        shot("parity menu")
        // A command with input goes into the composer for the person to finish.
        tap(app.buttons["menu.goal"])
        let field = app.textFields["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertEqual(field.value as? String, "/goal ")
        // Permission opens the preset picker.
        app.buttons["composer.plus"].tap()
        for _ in 0..<3 where !app.buttons["menu.permission"].isHittable {
            app.buttons["menu.goal"].swipeUp()
        }
        tap(app.buttons["menu.permission"])
        XCTAssertTrue(app.buttons["Read only"].waitForExistence(timeout: 5))
        shot("parity permission")
    }

    func testDrawerEntries() {
        launch("drawer")
        XCTAssertTrue(app.drawerEntry("drawer.plugins").waitForExistence(timeout: 10))
        XCTAssertTrue(app.drawerEntry("drawer.connectors").exists)
        XCTAssertTrue(app.drawerEntry("drawer.automation").exists)
        // Entries other plugins add on the web, read from the web app's sidebar.
        XCTAssertTrue(app.drawerEntry("drawer.sparks").exists)  // native screen
        shot("parity drawer")
        for id in ["workspaces", "jobs", "archived", "browsePlugins", "createPlugin"] {
            XCTAssertTrue(app.drawerEntry("drawer.more.\(id)").isHittable)
        }
        shot("parity more")
        tap(app.drawerEntry("drawer.more.browsePlugins"))
        XCTAssertTrue(app.navigationBars["Plugins"].waitForExistence(timeout: 5))
    }

    /// A sidebar entry with no native screen (Shortcut Extensions, someone else's
    /// plugin) is not listed: the iPhone and iPad never open a web page.
    func testEntryWithoutNativeScreenIsHidden() {
        launch("drawer")
        XCTAssertTrue(app.drawerEntry("drawer.sparks").waitForExistence(timeout: 10))
        XCTAssertTrue(app.drawerEntry("drawer.more.browsePlugins").isHittable)
        XCTAssertFalse(app.buttons["drawer.web.shortcut-extensions"].exists)
        XCTAssertFalse(app.buttons["drawer.more.web.shortcut-extensions"].exists)
        XCTAssertFalse(app.otherElements["webPanel"].exists)
    }

    func testConnectorsAndAutomation() {
        launch("drawer")
        tap(app.drawerEntry("drawer.connectors"))
        XCTAssertTrue(app.navigationBars["Connectors"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["connector.authorize.linear"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["connector.oauth.linear"].label, "Not authorized")
        shot("parity connectors")
        // A page has no Done. On a phone it took the chat's place and the menu closed: open it again.
        XCTAssertFalse(app.buttons["Done"].exists)
        if !app.drawerIsReady(timeout: 2) {
            // The closed Duo has no menu button on a page: Chat in the side strip leaves it.
            if !app.buttons["page.menu"].exists { tap(app.buttons["tab.chat"]) }
            tap(app.buttons["page.menu"].exists ? app.buttons["page.menu"] : app.buttons["Open sessions"])
        }
        tap(app.drawerEntry("drawer.automation"))
        XCTAssertTrue(app.navigationBars["Automation tasks"].waitForExistence(timeout: 5))
        let digest = app.buttons["auto.task.t1"]
        XCTAssertTrue(digest.waitForExistence(timeout: 5))
        XCTAssertTrue(digest.label.contains("Morning CI digest"))
        tap(app.buttons["Paused"])
        XCTAssertTrue(digest.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.buttons["auto.task.t2"].label.contains("Review new pull requests"))
        tap(app.buttons["All"])
        // The chat reminders (dsh's schedule list) stay one tap away.
        tap(app.buttons["auto.reminders"])
        let reminder = app.buttons["schedule.t1"]
        XCTAssertTrue(reminder.waitForExistence(timeout: 5))
        XCTAssertTrue(reminder.label.contains("Every day at 09:00 (Europe/Paris)"))
        shot("parity automation detail")
    }

    func testPluginsSections() {
        launch("plugins")
        XCTAssertTrue(app.staticTexts["Built-in plugin settings"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Experimental plugins"].exists)
        XCTAssertTrue(app.buttons["plugins.builtin.agent-loop"].exists)
        // Hidden profile bundles stay out; More-only bundles stay out until enabled.
        XCTAssertFalse(app.staticTexts["dsh-base"].exists)
        for _ in 0..<4 where !app.staticTexts["Session search"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Session search"].exists)
        XCTAssertFalse(app.staticTexts["Persistent terminals"].exists)
        shot("parity plugins")
        app.swipeUp()
        for _ in 0..<4 where !app.staticTexts["Installed plugins"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Installed plugins"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Git Workspace"].exists)
        XCTAssertTrue(app.buttons["Plugin inventory"].exists)
    }
}
