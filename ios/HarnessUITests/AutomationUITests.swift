import XCTest

/// Automation tasks (vertex-harness#21) on the offline demo: list, detail, actions,
/// the form and Describe it. Nothing reaches the live API.
final class AutomationUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch() {
        app = XCUIApplication()
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", "automation", "-askedNotifications", "YES"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Morning CI digest"].waitForExistence(timeout: 10))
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

    private func scrollTo(_ e: XCUIElement) {
        for _ in 0..<12 where !(e.exists && e.isHittable) { app.swipeUp(velocity: .slow) }
    }

    func testListAndDetail() {
        launch()
        XCTAssertTrue(app.buttons["auto.task.t1"].label.contains("Weekdays at 08:30"), app.buttons["auto.task.t1"].label)
        XCTAssertTrue(app.buttons["auto.task.t3"].label.contains("Auto-disabled"), app.buttons["auto.task.t3"].label)
        shot("automation list")
        tap(app.buttons["auto.task.t1"])
        XCTAssertTrue(app.navigationBars["Morning CI digest"].waitForExistence(timeout: 5))
        shot("automation detail")
        let open = app.buttons["auto.open.r2"]
        scrollTo(open)
        XCTAssertTrue(open.exists)
        scrollTo(app.buttons["auto.open.r1"])
        XCTAssertGreaterThan(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'HTTP 502'")).count, 0)
        shot("automation runs")
        // Pause, then Resume.
        let pause = app.buttons["auto.pause"]
        for _ in 0..<4 {
            if pause.exists && pause.isHittable && pause.frame.minY >= app.navigationBars.firstMatch.frame.maxY { break }
            app.swipeDown(velocity: .slow)
        }
        tap(pause)
        XCTAssertTrue(app.buttons["auto.resume"].waitForExistence(timeout: 5))
        tap(app.buttons["auto.resume"])
        XCTAssertTrue(app.buttons["auto.pause"].waitForExistence(timeout: 5))
        // Run now asks for optional input.
        tap(app.buttons["auto.run"])
        XCTAssertTrue(app.alerts["Run now"].waitForExistence(timeout: 5))
        shot("automation run now")
        app.alerts.buttons["Run now"].tap()
    }

    func testWebhookSecretAndDelete() {
        launch()
        tap(app.buttons["auto.task.t3"])
        XCTAssertTrue(app.navigationBars["Deploy notes"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Failed to start three times in a row."].exists)
        let toggle = app.buttons["auto.secret.toggle"]
        scrollTo(toggle)
        XCTAssertGreaterThan(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '/__hooks/alex-m/t3'")).count, 0)
        tap(toggle)
        XCTAssertTrue(app.staticTexts["api-demo-token"].waitForExistence(timeout: 3))
        tap(app.buttons["auto.copy.token"])
        XCTAssertTrue(app.buttons["Copied."].waitForExistence(timeout: 3))
        shot("automation webhook")
        tap(app.buttons["auto.rotate"])
        let confirm = app.buttons.matching(NSPredicate(format: "label == 'New secret' AND identifier != 'auto.rotate'")).firstMatch
        tap(confirm)
        XCTAssertTrue(app.staticTexts["rotated-demo-secret"].waitForExistence(timeout: 5))
        let delete = app.buttons["auto.delete"]
        scrollTo(delete)
        tap(delete)
        XCTAssertTrue(app.staticTexts["Delete “Deploy notes”? Its past sessions stay."].waitForExistence(timeout: 5))
        tap(app.buttons.matching(NSPredicate(format: "label == 'Delete' AND identifier != 'auto.delete'")).firstMatch)
        XCTAssertTrue(app.staticTexts["Morning CI digest"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Deploy notes"].exists)
    }

    func testCreateManuallyNeedsATrigger() {
        launch()
        tap(app.buttons["auto.new"])
        tap(app.buttons["Set up manually"])
        XCTAssertTrue(app.navigationBars["New automation task"].waitForExistence(timeout: 5))
        let name = app.textFields["auto.form.name"]
        tap(name); name.typeText("Nightly backup check")
        let prompt = app.textFields["auto.form.prompt"]
        tap(prompt); prompt.typeText("Check last night's backups.")
        shot("automation form")
        // Remove the default schedule: no trigger left.
        let remove = app.buttons["Remove this trigger"].firstMatch
        for _ in 0..<8 {
            let low = app.keyboards.firstMatch.exists ? app.keyboards.firstMatch.frame.minY : app.frame.maxY
            let high = app.navigationBars.firstMatch.frame.maxY
            if remove.exists && remove.frame.minY >= high && remove.frame.maxY < low && remove.isHittable { break }
            let y = (high + low) / 2
            let delta: CGFloat = remove.exists && remove.frame.minY < high ? 90 : -90
            let c = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.midX, dy: y))
            c.press(forDuration: 0.08, thenDragTo: c.withOffset(CGVector(dx: 0, dy: delta)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        tap(remove)
        tap(app.buttons["auto.form.save"])
        XCTAssertTrue(app.staticTexts["Add at least one trigger."].waitForExistence(timeout: 5))
        // Add the API trigger and save.
        let api = app.buttons["auto.trigger.api"]
        scrollTo(api)
        tap(api)
        tap(app.buttons["auto.form.save"])
        XCTAssertTrue(app.staticTexts["Nightly backup check"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["auto.notice"].exists || app.staticTexts["Saved “Nightly backup check”."].exists)
    }

    func testDescribeItOpensTheDraft() {
        launch()
        tap(app.buttons["auto.new"])
        tap(app.buttons["Describe it"])
        let field = app.textFields["auto.describe"]
        tap(field)
        field.typeText("Every weekday at 8:30, check the infra repo for failing CI and summarise it.")
        shot("automation describe")
        tap(app.buttons["auto.draftIt"])
        XCTAssertTrue(app.navigationBars["New automation task"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["auto.form.name"].value as? String, "Weekday CI check")
        shot("automation drafted form")
        app.buttons["Cancel"].tap()
    }
}
