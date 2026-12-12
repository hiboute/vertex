import XCTest

/// Visits every screen against the local dsh and attaches one screenshot per
/// screen, named `<screen>-<light|dark>`. Same switch as EndToEndTests.
final class ScreenshotTour: XCTestCase {
    private var link: String { ProcessInfo.processInfo.environment["E2E_LINK"] ?? "" }
    private var app: XCUIApplication!
    private var mode = "light"

    override func setUpWithError() throws {
        try XCTSkipIf(link.isEmpty, "E2E_LINK not set.")
        continueAfterFailure = false
    }

    func testTourLight() { tour(dark: false) }
    func testTourDark() { tour(dark: true) }

    private func shot(_ name: String) {
        sleep(1)  // let animations settle
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = "\(name)-\(mode)"
        a.lifetime = .keepAlways
        add(a)
    }

    private func waitFor(_ e: XCUIElement, _ t: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: t), "Timed out waiting for \(e)", file: file, line: line)
    }

    private func tap(_ e: XCUIElement, _ t: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) {
        let ok = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter.wait(for: [ok], timeout: t), .completed, "Not hittable: \(e)", file: file, line: line)
        e.tap()
    }

    private func text(_ s: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", s)).firstMatch
    }

    private func send(_ m: String) {
        let f = app.textFields["composer.field"]
        tap(f)
        f.typeText(m)
        tap(app.buttons["composer.send"])
    }

    private func menu(_ item: String) {
        tap(app.buttons["Session menu"])
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", item)).firstMatch
        tap(row)
        // UIKit can cancel a simulated tap after highlighting the menu row.
        // Retry only while the same menu is still open, never on its destination.
        if !row.waitForNonExistence(timeout: 2), row.isHittable,
           app.buttons["New session"].firstMatch.isHittable {
            row.tap()
        }
    }

    /// Close a sheet and wait until it is gone: a dialog cannot present while a sheet is still dismissing.
    private func done() {
        tap(app.buttons["Done"].firstMatch)
        XCTAssertTrue(app.buttons["Done"].firstMatch.waitForNonExistence(timeout: 5), "The sheet did not close")
    }

    private func drawer(_ row: String) {
        let r = app.buttons[row]
        sleep(1)
        if !r.isHittable { tap(app.buttons["Open sessions"]) }
        tap(r)
    }

    private func more(_ item: String) {
        tap(app.buttons["drawer.more"])
        tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", item)).firstMatch)
    }

    private func tour(dark: Bool) {
        mode = dark ? "dark" : "light"
        app = XCUIApplication()
        let u = URL(string: link)!
        app.launchArguments = ["-baseURL", "\(u.scheme!)://\(u.host()!):\(u.port ?? 80)", "-HarnessSignOut", "YES",
                               "-appearance", mode, "-askedNotifications", "YES", "-statusPanelOpen", "YES"]
        app.launch()

        let field = app.textFields["signin.link"]
        waitFor(field, 180)
        shot("sign-in")
        tap(field); field.typeText(link)
        tap(app.buttons["signin.button"])
        waitFor(app.buttons["code.more"], 30)
        shot("new-session")

        send("Hello, show me some markdown")
        waitFor(text("item two"), 60)
        waitFor(app.buttons["composer.talk"], 30)
        shot("chat")

        send("Make a TODO list")
        waitFor(text("Draw the collapsible status panel"), 60)
        waitFor(text("Tool finished"), 60)
        shot("status-panel")

        menu("Context")
        waitFor(text("Tokens this session"), 10)
        shot("context")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
        XCTAssertTrue(text("Tokens this session").waitForNonExistence(timeout: 5))

        send("Please run BASH now")
        waitFor(app.buttons["Allow once"], 60)
        shot("approval")
        tap(app.buttons["Allow once"])
        waitFor(app.buttons["composer.talk"], 60)

        send("Now ASK me something")
        waitFor(text("Pick a color?"), 60)
        shot("question")
        tap(text("Blue"))
        tap(app.buttons["Send"].firstMatch)
        waitFor(app.buttons["composer.talk"], 60)

        send("EDIT the notes")
        waitFor(app.buttons["composer.talk"], 60)
        sleep(2)

        let f = app.textFields["composer.field"]
        tap(f); f.typeText("/")
        waitFor(text("compact"), 15)
        shot("slash-commands")
        f.typeText(XCUIKeyboardKey.delete.rawValue)

        tap(app.buttons["chat.model"])
        waitFor(app.staticTexts["Reasoning effort"], 10)
        shot("model-sheet")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()

        menu("Files")
        waitFor(text("README.md"), 20)
        shot("files")
        tap(text("README.md"))
        waitFor(text("E2E workspace"), 20)
        shot("file-viewer")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        done()

        menu("Changes")
        waitFor(text("notes-"), 20)
        shot("changes")
        tap(text("notes-"))
        waitFor(text("Written by the end-to-end test"), 10)
        shot("diff")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        done()

        menu("Jobs")
        waitFor(app.navigationBars["Jobs"], 10)
        shot("jobs")
        done()

        menu("Export…")
        waitFor(text("Session archive"), 10)
        shot("export")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.5)).tap()
        XCTAssertTrue(text("Session archive").waitForNonExistence(timeout: 5))

        tap(app.buttons["Open sessions"])
        waitFor(app.buttons["drawer.more"], 10)
        shot("drawer")
        more("Workspaces")
        waitFor(app.navigationBars["Workspaces"], 10)
        shot("workspaces")
        done()

        drawer("drawer.more")
        tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Archived")).firstMatch)
        waitFor(app.navigationBars["Archived"], 10)
        shot("archived")
        done()

        if !app.buttons["drawer.more"].firstMatch.isHittable { tap(app.buttons["Open sessions"]) }
        tap(app.drawerEntry("drawer.plugins"))
        waitFor(app.staticTexts["Experimental plugins"], 20)
        shot("plugins")
        done()

        drawer("Settings")
        waitFor(app.navigationBars["Settings"], 10)
        shot("settings")
        tap(app.buttons["All server settings"])
        waitFor(text("Agent Default Model"), 20)
        shot("harness-settings")
        tap(text("Agent Default Model"))
        waitFor(text("provider"), 15)
        shot("settings-form")
    }
}
