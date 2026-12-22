import XCTest

/// Subagents as threads, on the offline demo fixtures (no server needed).
final class SubagentsUITests: NavigationTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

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

    func testOverviewSwitchAndBack() {
        launch("chat")
        let button = app.buttons["chat.subagents"]
        XCTAssertTrue(button.waitForExistence(timeout: 10))
        XCTAssertEqual(button.label, "3 subagents")
        shot("subagents chat with chips")
        tap(button)
        XCTAssertTrue(app.staticTexts["Overview"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Running (1)"].exists)
        XCTAssertTrue(app.staticTexts["Stopped (2)"].exists)
        shot("subagents overview")

        // Search filters the rows.
        tap(app.buttons["subagents.searchToggle"])
        let field = app.textFields["subagents.search"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("parser")
        XCTAssertTrue(app.buttons["subagents.sub-2"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["subagents.sub-1"].exists)
        tap(app.buttons["subagents.searchToggle"])

        // A continuable child opens with the composer and a way back.
        tap(app.buttons["subagents.sub-1"])
        XCTAssertTrue(app.buttons["subagent.back"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["composer.field"].exists)
        shot("subagents child chat")
        tap(app.buttons["subagent.back"])
        XCTAssertTrue(app.buttons["subagent.back"].waitForNonExistence(timeout: 5))

        // A one-shot child is a read-only record.
        tap(app.buttons["chat.subagents"])
        tap(app.buttons["subagents.sub-3"])
        XCTAssertTrue(app.otherElements["subagent.readOnly"].waitForExistence(timeout: 5)
                      || app.staticTexts["One-shot subagent record"].waitForExistence(timeout: 2))
        XCTAssertFalse(app.textFields["composer.field"].exists)
        shot("subagents one-shot record")
    }

    func testThreadChipOpensSubagent() {
        launch("chat")
        let chip = app.buttons.matching(identifier: "thread.chip").firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 10))
        sleep(2)  // the transcript scrolls to its end after loading
        tap(chip)
        XCTAssertTrue(app.buttons["subagent.back"].waitForExistence(timeout: 5))
    }

    func testDrawerGroupsLikeTheWeb() {
        launch("drawer")
        // Workspaces and Ungrouped are under Recents' View all, as in the Claude app.
        tap(app.drawerEntry("drawer.viewAll"))
        XCTAssertTrue(app.drawerEntry("drawer.folder.Ungrouped").isHittable)
        let session = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Regex for the gate's log lines")).firstMatch
        app.revealInDrawer(session, name: "Ungrouped session")
        // Subagent sessions stay out of the drawer.
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "List call sites of /api/remote.mux")).firstMatch.exists)
        shot("drawer ungrouped")
        tap(app.drawerEntry("drawer.showLess", fromBottom: true))
        XCTAssertTrue(app.drawerEntry("drawer.more.workspaces").isHittable)
    }
}
