import XCTest

final class ProjectsCacheUITests: XCTestCase {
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
            XCTAssertTrue(app.buttons["project.threadsPill"].exists)
            close.tap()
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            // On iPad the list stays in the sidebar layout between visits.
            if pass == 0 && UIDevice.current.userInterfaceIdiom != .pad {
                app.buttons["tab.code"].tap()
                XCTAssertTrue(app.buttons["code.more"].waitForExistence(timeout: 5))
                app.buttons["tab.projects"].tap()
            }
        }
    }
}
