import XCTest

/// The Studio screen on the offline demo: the four tabs, the model menu with
/// the uncensored ones, Improve prompt and a job in the gallery.
final class StudioUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch() {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", "studio", "-askedNotifications", "YES"]
        app.launch()
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testComposeAndSwitchTabs() {
        launch()
        XCTAssertTrue(app.staticTexts["Studio ready on gpu-1"].waitForExistence(timeout: 10))
        shot("studio image")

        let prompt = app.textFields["studio.prompt"].exists ? app.textFields["studio.prompt"] : app.textViews["studio.prompt"]
        XCTAssertTrue(prompt.waitForExistence(timeout: 5))
        prompt.tap()
        prompt.typeText("perfume bottle")
        // The iPad keyboard has its own Hide keyboard key beside the app's button.
        app.buttons["Hide keyboard"].firstMatch.tap()
        app.buttons["Improve prompt"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 5))
        shot("studio improved")

        app.buttons["studio.model"].tap()
        XCTAssertTrue(app.buttons["Uncensored image (uncensored)"].waitForExistence(timeout: 5))
        shot("studio models")
        app.buttons["Uncensored image (uncensored)"].tap()

        app.buttons["From image"].tap()
        XCTAssertTrue(app.buttons["studio.pickImage"].waitForExistence(timeout: 5))
        shot("studio video from image")
        // The list draws only what is on screen: bring Generate up first.
        let generate = app.buttons["studio.generate"]
        for _ in 0..<4 where !generate.exists { app.swipeUp() }
        XCTAssertTrue(generate.exists)
        XCTAssertFalse(generate.isEnabled)  // no start image yet

        let running = app.staticTexts["Running 42 %"]
        for _ in 0..<4 where !running.exists { app.swipeUp() }
        XCTAssertTrue(running.waitForExistence(timeout: 5))
        shot("studio gallery")
    }
}
