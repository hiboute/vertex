import XCTest

/// Drives the app against a local `dsh web` and the mock model server in
/// ios/e2e (see docs/e2e.md). Skipped unless the runner gets the
/// printed sign-in link: `TEST_RUNNER_E2E_LINK=http://127.0.0.1:3080/?token=… xcodebuild test …`.
final class EndToEndTests: XCTestCase {
    private var link: String { ProcessInfo.processInfo.environment["E2E_LINK"] ?? "" }
    private var app: XCUIApplication!
    // Each test run starts a different local server, even on a reused simulator.
    // Reset the first launch even if the caller selected only one later test.
    private static var signedIn = false

    override func setUpWithError() throws {
        try XCTSkipIf(link.isEmpty, "E2E_LINK not set; start dsh web and pass its link to run these.")
        continueAfterFailure = false
    }

    private func launch() {
        app = XCUIApplication()
        let base = URL(string: link).map { "\($0.scheme!)://\($0.host()!):\($0.port ?? 80)" } ?? ""
        app.launchArguments = ["-baseURL", base, "-HarnessSignOut", Self.signedIn ? "NO" : "YES",
                               "-appearance", "light", "-askedNotifications", "YES"]
        app.launch()
        // A cold simulator may still be clearing WebKit stores. Wait for the
        // actual destination, including when running a single test on its own.
        let ready = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == 'signin.link' OR label == 'Open sessions'")
        ).firstMatch
        waitFor(ready, 180)
        let field = app.textFields["signin.link"]
        if !Self.signedIn || field.exists {
            waitFor(field)
            shot("01 sign-in (local)")
            tapWhenReady(field)
            field.typeText(link)
            tapWhenReady(app.buttons["signin.button"])
        }
        waitFor(app.buttons["Open sessions"])
        Self.signedIn = true
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func waitFor(_ e: XCUIElement, _ t: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: t), "Timed out waiting for \(e)", file: file, line: line)
    }

    private func text(_ s: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", s)).firstMatch
    }

    /// Taps once the element can take the tap (drawer and sheet animations).
    private func tapWhenReady(_ e: XCUIElement, _ t: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ok = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter.wait(for: [ok], timeout: t), .completed, "Not hittable: \(e)", file: file, line: line)
        e.tap()
    }

    private func openDrawer() {
        waitFor(app.buttons["Open sessions"])
        app.buttons["Open sessions"].tap()
    }

    /// Drawer pages the web keeps under More (Workspaces, Jobs, Archived).
    private func more(_ item: String) {
        tapWhenReady(app.buttons["drawer.more"])
        tapWhenReady(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", item)).firstMatch)
    }

    private func send(_ message: String) {
        let field = app.textFields["composer.field"]
        waitFor(field)
        field.tap()
        field.typeText(message)
        tapWhenReady(app.buttons["composer.send"])
    }

    private func newSession() {
        // The plain local profile opens Code once its features have loaded.
        if app.buttons["Session menu"].exists {
            // In a chat, New session is the first item of the session menu.
            tapWhenReady(app.buttons["Session menu"])
            tapWhenReady(app.buttons["New session"].firstMatch)
        }
        waitFor(app.buttons["code.more"])
        waitFor(app.textFields["composer.field"])
    }

    func test01SignInAndMarkdownReply() {
        launch()
        newSession()
        shot("02 new session")
        send("hello there")
        waitFor(text("item two"), 60)
        waitFor(app.buttons["composer.talk"])
        let time = app.staticTexts["reply.time"].firstMatch
        waitFor(time)
        let field = app.textFields["composer.field"]
        // Verify that the completed response is visible without a corrective swipe.
        let visible = expectation(for: NSPredicate { _, _ in
            time.frame.maxY <= field.frame.minY && time.frame.minY > 0
        }, evaluatedWith: time)
        XCTAssertEqual(XCTWaiter.wait(for: [visible], timeout: 5), .completed)
        shot("03 markdown reply")
        XCTAssertTrue(text("let x = 1").exists)
    }

    func test02ApproveBash() {
        launch()
        newSession()
        send("Please run BASH now")
        let allow = app.buttons["Allow once"]
        waitFor(allow, 60)
        shot("04 approval card")
        allow.tap()
        waitFor(text("Tool finished"), 60)
        shot("05 after approval")
    }

    func test03RejectBash() {
        launch()
        newSession()
        send("Please run BASH now")
        let reject = app.buttons["Reject"]
        waitFor(reject, 60)
        reject.tap()
        waitFor(text("1 rejected"), 60)
        shot("06 after reject")
    }

    func test04AnswerQuestion() {
        launch()
        newSession()
        send("Now ASK me something")
        waitFor(text("Pick a color?"), 60)
        shot("07 question")
        text("Blue").tap()
        app.buttons["Send"].firstMatch.tap()
        waitFor(text("Tool finished"), 60)
        shot("08 after answer")
    }

    func test05SheetsCommandsAndStop() {
        launch()
        newSession()
        send("hello again")
        waitFor(text("item two"), 60)
        // Model and permission sheet from the title.
        app.buttons["chat.model"].tap()
        let effortHeader = app.staticTexts["Reasoning effort"]
        waitFor(effortHeader, 10)
        shot("09 model and permission sheet")
        // Tap the dimmed chat above the half-height sheet to close it.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        XCTAssertTrue(effortHeader.waitForNonExistence(timeout: 5))
        // Slash commands.
        let field = app.textFields["composer.field"]
        field.tap(); field.typeText("/")
        waitFor(text("compact"), 15)
        shot("10 slash commands")
        field.typeText(XCUIKeyboardKey.delete.rawValue)
        // A slow reply, stopped half way.
        send("Count SLOW please")
        let stop = app.buttons["Stop"]
        waitFor(stop, 30)
        stop.tap()
        waitFor(text("Stopped"), 30)
        shot("11 stopped")
    }

    func test06FilesJobsAndMenus() {
        launch()
        newSession()
        send("hello files")
        waitFor(text("item two"), 60)
        app.buttons["Session menu"].tap()
        app.buttons["Files"].tap()
        waitFor(text("README.md"), 20)
        shot("12 files")
        text("README.md").tap()
        waitFor(text("E2E workspace"), 20)
        shot("13 file viewer")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Done"].firstMatch.tap()
        app.buttons["Session menu"].tap()
        app.buttons["Changes"].tap()
        waitFor(app.navigationBars["Changes"], 10)
        shot("14 changes")
        app.buttons["Done"].firstMatch.tap()
    }

    func test07RenameArchiveAndDrawer() {
        launch()
        newSession()
        send("hello rename")
        waitFor(text("item two"), 60)
        let title = app.buttons["chat.model"]
        title.press(forDuration: 1.2)
        tapWhenReady(app.buttons["Rename"])
        let alert = app.alerts["Rename session"]
        let input = alert.textFields.firstMatch
        tapWhenReady(input)
        input.typeText("Reviewed")
        tapWhenReady(alert.buttons["Save"])
        let renamed = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Reviewed"))
        waitFor(renamed["chat.model"], 10)
        title.press(forDuration: 1.2)
        waitFor(app.buttons["Pin"], 10)
        shot("15 session menu")
        app.buttons["Pin"].tap()
        openDrawer()
        // Pinned sessions stay in their workspace folder, first, with a pin.
        let pinned = renamed.matching(NSPredicate(format: "value CONTAINS %@", "pinned")).firstMatch
        waitFor(pinned, 10)
        shot("16 drawer with pin")
        tapWhenReady(pinned)
        title.press(forDuration: 1.2)
        tapWhenReady(app.buttons["Archive"])
        waitFor(app.buttons["code.more"])
        openDrawer()
        more("Archived")
        waitFor(app.navigationBars["Archived"], 10)
        XCTAssertTrue(renamed.firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 10))
        shot("16a archived session")
        tapWhenReady(app.buttons["Done"].firstMatch)
        XCTAssertTrue(app.navigationBars["Archived"].waitForNonExistence(timeout: 5))
        if !app.buttons["drawer.more"].isHittable { openDrawer() }
        more("Workspaces")
        waitFor(app.navigationBars["Workspaces"], 10)
        shot("17 workspaces")
        app.buttons["Done"].firstMatch.tap()
    }

    func test08Settings() {
        launch()
        openDrawer()
        tapWhenReady(app.buttons["Settings"])
        waitFor(app.navigationBars["Settings"], 10)
        shot("18 settings")
        app.buttons["All server settings"].tap()
        waitFor(text("Agent Default Model"), 20)
        shot("19 harness settings")
        text("Agent Default Model").tap()
        waitFor(text("provider"), 15)
        shot("20 namespace form")
    }

    func test09Plugins() {
        launch()
        openDrawer()
        tapWhenReady(app.drawerEntry("drawer.plugins"))
        waitFor(app.navigationBars["Plugins"], 10)
        // The web's sections: the local profile serves agent-loop and shell settings,
        // and lists the official experimental bundles.
        waitFor(app.staticTexts["Built-in plugin settings"], 20)
        waitFor(app.staticTexts["Experimental plugins"], 20)
        waitFor(app.switches.firstMatch, 20)
        shot("21 plugins")
        // The long technical list is one level down.
        app.swipeUp()
        tapWhenReady(app.buttons["Plugin inventory"])
        waitFor(app.navigationBars["Plugin inventory"], 10)
    }

    func test10DrawerClosesKeyboard() {
        launch()
        newSession()
        let field = app.textFields["composer.field"]
        waitFor(field)
        // From the menu button.
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.buttons["Open sessions"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "Keyboard still up with the drawer open")
        shot("22 drawer without keyboard")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        // From the edge swipe.
        waitFor(field)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.45))
        start.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.45)))
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "Keyboard still up after the edge swipe")
        XCTAssertTrue(app.buttons["drawer.more"].wait(for: \.isHittable, toEqual: true, timeout: 5))
    }

    func test11AddWorkspaceSheet() {
        launch()
        openDrawer()
        more("Workspaces")
        waitFor(app.navigationBars["Workspaces"], 10)
        tapWhenReady(app.buttons["workspaces.add"])
        // The local dsh has no git-workspace plugin, so cloning says so.
        waitFor(text("Cloning is not available"), 20)
        shot("23 add workspace, clone tab")
        tapWhenReady(app.buttons["Existing folder"])
        let field = app.textFields["folder.path"]
        waitFor(field, 20)
        shot("24 add workspace, existing folder")
        // The local dsh only has a native picker here, so add the workspace by path.
        tapWhenReady(field)
        field.typeText(ProcessInfo.processInfo.environment["E2E_WORKSPACE"] ?? "/tmp/dsh-e2e/workspace")
        tapWhenReady(app.buttons["Add"])
        XCTAssertTrue(app.navigationBars["Workspaces"].waitForNonExistence(timeout: 15))
    }
}
