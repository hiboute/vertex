import XCTest

/// Settings as the web dialog, on the offline demo host: every pane opens, General
/// saves, presets and providers list; and the drawer's More with and without the
/// web's sidebar trim (vertex-harness#18).
final class SettingsUITests: NavigationTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch(_ screen: String, _ extra: [String] = []) {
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

    private func tap(_ e: XCUIElement, _ t: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ok = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter.wait(for: [ok], timeout: t), .completed, "Not hittable: \(e)", file: file, line: line)
        e.tap()
    }

    private func open(_ id: String, title: String) {
        let row = app.buttons["settings.\(id)"]
        // Scroll the settings list itself, gently: on the iPad it is a short form
        // sheet over the sidebar, where a full-screen swipe overshoots the row.
        let list = app.collectionViews.containing(.button, identifier: "settings.general").firstMatch
        for _ in 0..<8 where !row.isHittable {
            if row.exists && row.frame.midY < list.frame.midY { list.swipeDown(velocity: .slow) } else { list.swipeUp(velocity: .slow) }
        }
        tap(row)
        XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 5), title)
    }

    private func back() {
        app.navigationBars.buttons.element(boundBy: 0).tap()
    }

    func testEveryPane() {
        launch("settings")
        XCTAssertTrue(app.buttons["settings.general"].waitForExistence(timeout: 10))
        shot("settings root")
        let panes = [("general", "General"), ("models", "Models"), ("plugins", "Built-in plugins"), ("connectors", "MCP connectors"),
                     ("presets", "Agent presets"), ("notify", "Notify me"), ("messageEdit", "Message Edit")]
        for (id, title) in panes {
            open(id, title: title)
            sleep(1)
            shot("settings \(title.lowercased())")
            back()
        }
    }

    func testGeneralSavesAndApplies() {
        launch("settings")
        open("general", title: "General")
        XCTAssertTrue(app.buttons["general.permission"].waitForExistence(timeout: 5) || app.staticTexts["Permission"].exists)
        // Work details: Verbose (deployment default) to Compact.
        let work = app.buttons["general.workDetails"]
        for _ in 0..<3 where !work.isHittable { app.swipeUp() }
        tap(work)
        tap(app.buttons["Compact"])
        XCTAssertTrue(app.buttons["general.workDetails"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["general.workDetails"].label.contains("Compact") || (app.buttons["general.workDetails"].value as? String)?.contains("Compact") == true)
        // Full access asks first.
        app.swipeDown(); app.swipeDown()
        tap(app.buttons["general.permission"])
        tap(app.buttons["Full access"])
        XCTAssertTrue(app.alerts["Enable Full access?"].waitForExistence(timeout: 5))
        shot("settings full access confirm")
        app.alerts.buttons["Cancel"].tap()
    }

    func testAgentPresetsDefaultAndConfiguration() {
        launch("settings")
        open("presets", title: "Agent presets")
        XCTAssertTrue(app.staticTexts["Standard mode"].waitForExistence(timeout: 5))
        let red = app.buttons["preset.default.redteam"]
        for _ in 0..<4 where !red.isHittable { app.swipeUp() }
        tap(red)
        XCTAssertTrue(app.buttons["preset.default.redteam"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["preset.default.redteam"].isEnabled)
        let view = app.buttons["preset.view.standard"]
        let list = app.collectionViews.containing(.button, identifier: "preset.default.redteam").firstMatch
        list.swipeDown()
        for _ in 0..<2 where !view.isHittable || view.frame.minY < app.navigationBars.firstMatch.frame.maxY { list.swipeDown() }
        tap(view)
        XCTAssertTrue(app.navigationBars["View configuration · Standard mode"].waitForExistence(timeout: 5))
        shot("settings preset configuration")
        app.buttons["Close"].tap()
    }

    func testModelsProviderEditor() {
        launch("settings")
        open("models", title: "Models")
        tap(app.buttons["models.provider.litellm"])
        XCTAssertTrue(app.navigationBars["DGX Spark (LiteLLM)"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["provider.baseURL"].value as? String, "https://litellm.example/v1")
        shot("settings provider editor")
        app.buttons["Cancel"].tap()
        tap(app.buttons["models.add"])
        XCTAssertTrue(app.buttons["Custom model API"].waitForExistence(timeout: 5))
        app.buttons["Custom model API"].tap()
        XCTAssertTrue(app.navigationBars["Custom model API"].waitForExistence(timeout: 5))
        tap(app.buttons["provider.save"])
        XCTAssertTrue(app.staticTexts["provider.error"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
    }

    func testConnectorReconnectAndMenu() {
        launch("settings")
        open("connectors", title: "MCP connectors")
        // A failed server without OAuth gets Retry; OAuth ones Authorize, or Reconnect and Disconnect once authorized.
        XCTAssertTrue(app.buttons["connector.retry.vault"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Retrying (attempt 3)"].exists)
        XCTAssertTrue(app.buttons["connector.authorize.linear"].exists)
        XCTAssertEqual(app.staticTexts["connector.oauth.linear"].label, "Not authorized")
        XCTAssertTrue(app.buttons["connector.reconnect.github"].exists)
        XCTAssertTrue(app.buttons["connector.disconnect.github"].exists)
        XCTAssertTrue(app.staticTexts["connector.oauth.github"].label.hasPrefix("Authorized"))
        tap(app.buttons["connector.menu.vault"])
        XCTAssertTrue(app.buttons["Edit"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Retry"].exists)
        XCTAssertTrue(app.buttons["Delete"].exists)
        shot("settings connector actions")
        app.buttons["Edit"].tap()
        XCTAssertTrue(app.navigationBars["Edit server"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
    }

    func testConnectorEditor() {
        launch("settings")
        open("connectors", title: "MCP connectors")
        tap(app.buttons["connectors.add"])
        XCTAssertTrue(app.navigationBars["New server"].waitForExistence(timeout: 5))
        shot("settings connector editor")
        tap(app.buttons["connector.save"])
        XCTAssertTrue(app.staticTexts["connector.error"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
    }

    // MARK: Drawer and the web's sidebar trim

    func testDrawerWithFullSidebar() {
        launch("drawer")
        XCTAssertTrue(app.drawerEntry("drawer.plugins").waitForExistence(timeout: 10))
        assertSingleShortcut("drawer.web.shortcut-extensions")
        XCTAssertTrue(app.drawerEntry("drawer.more.browsePlugins").isHittable)
    }

    private func assertSingleShortcut(_ id: String) {
        XCTAssertTrue(app.drawerEntry(id).isHittable)
        let either = NSPredicate(format: "identifier IN %@",
            ["drawer.web.shortcut-extensions", "drawer.more.web.shortcut-extensions"] as NSArray)
        XCTAssertEqual(app.buttons.matching(either).count, 1)
    }

    func testPinnableSidebarKeepsOneShortcut() {
        launch("drawer", ["-HarnessDemoSidebar", "pinnable"])
        assertSingleShortcut("drawer.web.shortcut-extensions")
        XCTAssertTrue(app.drawerEntry("drawer.plugins", fromBottom: true).isHittable)
        XCTAssertFalse(app.buttons["drawer.web.unpin-plugins-from-sidebar"].exists)
    }

    func testDrawerWithTrimmedSidebar() {
        launch("drawer", ["-HarnessDemoSidebar", "trimmed"])
        XCTAssertTrue(app.drawerEntry("drawer.automation").waitForExistence(timeout: 10))
        // The native pages would be adjacent to Automation in the full fixture.
        XCTAssertFalse(app.buttons["drawer.plugins"].exists)
        XCTAssertFalse(app.buttons["drawer.connectors"].exists)
        assertSingleShortcut("drawer.more.web.shortcut-extensions")
        XCTAssertTrue(app.drawerEntry("drawer.more.browsePlugins").isHittable)
        shot("drawer trimmed more")
    }
}
