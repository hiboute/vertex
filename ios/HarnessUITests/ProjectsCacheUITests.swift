import XCTest

final class ProjectsCacheUITests: NavigationTestCase {
    private func launchProjects() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", "tab-projects", "-askedNotifications", "YES"]
        app.launch()
        return app
    }

    func testProjectConfirmationLoadsDetailsAndCanBeCancelled() {
        let app = launchProjects()
        let row = app.buttons["projects.row.Infra"]
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        row.press(forDuration: 1)
        let menuItem = app.buttons["projects.delete.Infra"]
        XCTAssertTrue(menuItem.waitForExistence(timeout: 5))
        menuItem.tap()
        // The chat choices are shown only once the project with its session counts has loaded.
        XCTAssertTrue(app.buttons["deleteProject.chats"].firstMatch.waitForExistence(timeout: 10))
        app.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["Cancel"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(row.exists)
    }

    func testReopenProjectAfterSwitchingTabs() {
        let app = launchProjects()
        let row = app.buttons["projects.row.Infra"]
        let close = app.buttons["project.close"]
        for pass in 0...1 {
            XCTAssertTrue(row.waitForExistence(timeout: 15))
            row.tap()
            XCTAssertTrue(close.waitForExistence(timeout: 10))
            // The destination-specific UI tests separately enforce which one.
            let choices = app.buttons.matching(NSPredicate(format: "identifier IN %@",
                ["project.threadsPill", "project.threadsRail"] as NSArray))
            XCTAssertTrue(choices.firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(choices.count, 1)
            close.tap()
            XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 8))
            // A regular iPad switches via the sidebar, a compact window uses the bar.
            if pass == 0 {
                let prefix = app.buttons["pad.sidebarToggle"].exists ? "sidebar.tab." : "tab."
                let code = app.buttons[prefix + "code"]
                XCTAssertTrue(code.wait(for: \.isHittable, toEqual: true, timeout: 8))
                code.tap()
                XCTAssertTrue(app.buttons["code.more"].waitForExistence(timeout: 5))
                app.buttons[prefix + "projects"].tap()
            }
        }
    }
}
