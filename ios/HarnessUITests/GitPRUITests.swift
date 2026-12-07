import XCTest

/// git-pr-status on the offline demo: Create PR, the PR chip, the branch
/// picker and starting a session from an issue or pull request.
final class GitPRUITests: XCTestCase {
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

    func testCreatePRThenChip() {
        launch("gitpr")
        XCTAssertTrue(app.staticTexts["3 commits ahead of main"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["gitpr.draft"].exists)
        shot("gitpr create bar")
        tap(app.buttons["gitpr.create"])
        let chip = app.buttons["gitpr.chip"]
        XCTAssertTrue(chip.waitForExistence(timeout: 5))
        XCTAssertTrue(chip.label.contains("#57"), chip.label)
        XCTAssertTrue(chip.label.contains("Open"), chip.label)
        shot("gitpr chip")
        tap(app.buttons["gitpr.hide"])
        XCTAssertTrue(chip.waitForNonExistence(timeout: 5))
    }

    func testBranchPickerAndStartFromPullRequest() {
        // The branch chip is on the Code tab's new session (the Chat tab has no repository),
        // once one repository cloned on the server is picked.
        launch("tab-code-new", ["-HarnessDemoOpen", "cloned"])
        let branch = app.buttons["newSession.branch"]
        XCTAssertTrue(branch.waitForExistence(timeout: 10))
        XCTAssertEqual(branch.value as? String, "New from main")
        tap(branch)
        XCTAssertTrue(app.navigationBars["Branch"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["New branch from main"].exists)
        shot("gitpr branch picker")
        tap(app.buttons["branch.feature/offline-cache"].firstMatch)
        XCTAssertTrue(branch.waitForExistence(timeout: 5))
        XCTAssertEqual(branch.value as? String, "feature/offline-cache")

        tap(app.buttons["newSession.github"])
        XCTAssertTrue(app.staticTexts["Reconnect after the phone sleeps"].waitForExistence(timeout: 5))
        app.buttons["Pull requests"].tap()
        XCTAssertTrue(app.staticTexts["Fix the Access re-auth loop"].waitForExistence(timeout: 5))
        shot("gitpr issues and pull requests")
        tap(app.buttons["github.start.42"])
        // The draft holds the pull request, and its branch is picked.
        let field = app.textFields["composer.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertTrue((field.value as? String ?? "").hasPrefix("Continue pull request #42"))
        XCTAssertEqual(branch.value as? String, "harness/access-reauth-3f2a")
    }
}
