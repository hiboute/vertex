import XCTest

/// The PR chip's conflicts, CI and merge states on the offline demo
/// (`-HarnessDemoPR`): nothing reaches GitHub.
final class GitPRMergeUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch(_ variant: String) {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", "gitpr", "-HarnessDemoPR", variant, "-askedNotifications", "YES"]
        app.launch()
        XCTAssertTrue(app.buttons["gitpr.chip"].waitForExistence(timeout: 10))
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

    func testPassingMergesThroughTheSheet() {
        launch("passing")
        XCTAssertEqual(app.buttons["gitpr.checks"].label, "CI passing")
        let merge = app.buttons["gitpr.merge"]
        XCTAssertTrue(merge.isEnabled)
        shot("pr ci passing")
        tap(merge)
        XCTAssertTrue(app.navigationBars["Merge pull request #57"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["merge.title"].value as? String, "Add a status panel to the chat")
        XCTAssertTrue(app.buttons["Squash and merge"].exists)
        XCTAssertFalse(app.staticTexts["CI is failing. GitHub may still refuse the merge."].exists)
        shot("pr merge sheet")
        tap(app.buttons["merge.confirm"])
        XCTAssertTrue(app.navigationBars["Merge pull request #57"].waitForNonExistence(timeout: 5))
        let chip = app.buttons["gitpr.chip"]
        XCTAssertTrue(chip.label.contains("Merged"), chip.label)
        XCTAssertFalse(app.buttons["gitpr.merge"].exists)
        XCTAssertFalse(app.buttons["gitpr.checks"].exists)
        shot("pr merged")
    }

    func testFailingWarnsInTheSheet() {
        launch("failing")
        XCTAssertEqual(app.buttons["gitpr.checks"].label, "CI failing")
        shot("pr ci failing")
        tap(app.buttons["gitpr.merge"])
        XCTAssertTrue(app.staticTexts["CI is failing. GitHub may still refuse the merge."].waitForExistence(timeout: 5))
        shot("pr merge sheet ci failing")
        app.buttons["Cancel"].tap()
    }

    func testRunningAndWaitingKeepMergeDisabled() {
        launch("waiting")
        XCTAssertEqual(app.buttons["gitpr.checks"].label, "CI running")
        XCTAssertFalse(app.buttons["gitpr.merge"].isEnabled)
        shot("pr ci running")
    }

    func testConflicts() {
        launch("conflicts")
        XCTAssertTrue(app.staticTexts["gitpr.conflicts"].exists || app.otherElements["gitpr.conflicts"].exists || app.staticTexts["Conflicts"].exists)
        XCTAssertFalse(app.buttons["gitpr.merge"].isEnabled)
        shot("pr conflicts")
    }

    func testDraftReadyForReview() {
        launch("draft")
        XCTAssertFalse(app.buttons["gitpr.merge"].exists)
        let ready = app.buttons["gitpr.ready"]
        XCTAssertTrue(ready.exists)
        shot("pr draft")
        tap(ready)
        XCTAssertTrue(app.buttons["gitpr.merge"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["gitpr.chip"].label.contains("Open"))
        shot("pr ready")
    }
}
