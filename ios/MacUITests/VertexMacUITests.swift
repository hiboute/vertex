import XCTest

/// The Mac app's Chat / Code features driven through the real window, on the
/// offline demo (Core/Demo.swift): no server, no sign-in. Each test launches
/// the app again on the new-session screen (`-HarnessDemoScreen new`; without
/// it the demo opens a chat).
///
/// Demo sessions used here:
///  code: "Rename the mux endpoints" (s5, preset standard), "Release checklist" (s3, pinned)
///  chat: "Regex for the gate's log lines" (s8)
/// "Why does the socket drop on LTE?" (chat) and "Fix the Access re-auth loop" (code)
/// wait on the person, so they show under Needs you in both modes: not used.
final class VertexMacUITests: XCTestCase {
    private var app: XCUIApplication!

    private let codeTitle = "Rename the mux endpoints"
    private let codeSession = "s5"
    private let pinnedCodeTitle = "Release checklist"
    private let chatTitle = "Regex for the gate's log lines"
    private let codeHero = "What should the agent work on?"
    /// The chat hero greets the demo account ("Evening, Alex").
    private let chatHeroName = "Alex"

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    override func tearDownWithError() throws {
        app?.terminate()
    }

    /// `mode` goes through -HarnessDemoMacMode (Connection): a -mac.sessionMode argument would
    /// sit in the argument domain and the switch's own writes would never take effect.
    private func launch(_ mode: String) {
        app = XCUIApplication()
        app.launchArguments = [
            "-HarnessDemo", "YES", "-HarnessDemoScreen", "new",
            "-HarnessDemoMacMode", mode,
            "-appearance", "light",
            "-askedNotifications", "YES",
            // The window as the tests expect it, whatever this Mac's own runs left.
            "-mac.sidebarOpen", "YES", "-mac.browserOpen", "NO", "-mac.logOpen", "NO",
            "-mac.collapsedWorkspaces", "",
        ]
        app.launch()
        app.activate()
        XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 20), "No window")
        XCTAssertTrue(el("sidebar.mode").waitForExistence(timeout: 20), "No Chat / Code switch")
    }

    // MARK: Helpers

    /// The first element with this accessibility identifier, of any type.
    private func el(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Any element whose label or title starts with this text (a sidebar row, a mention row).
    /// Not `value`: a checkbox's is a number, and BEGINSWITH on it would raise.
    private func shown(_ text: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@", text, text))
            .firstMatch
    }

    /// The sidebar's (or any) button whose label starts with this title.
    private func button(_ title: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR title BEGINSWITH %@", title, title)).firstMatch
    }

    /// What an element reads: its value (static text on macOS), else its label or title.
    private func text(_ e: XCUIElement) -> String {
        for s in [e.value as? String, e.label, e.title] {
            if let s, !s.isEmpty { return s }
        }
        return ""
    }

    private func wait(_ e: XCUIElement, _ timeout: TimeInterval = 15, _ what: String = "",
                      file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: timeout), "Never appeared: \(what.isEmpty ? e.description : what)", file: file, line: line)
    }

    private func waitGone(_ e: XCUIElement, _ timeout: TimeInterval = 15, _ what: String = "",
                          file: StaticString = #filePath, line: UInt = #line) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: e)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: timeout), .completed,
                       "Still there: \(what.isEmpty ? e.description : what)", file: file, line: line)
    }

    private func waitUntil(_ what: String, _ timeout: TimeInterval = 15,
                           file: StaticString = #filePath, line: UInt = #line, _ condition: @escaping () -> Bool) {
        let done = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [done], timeout: timeout), .completed, "Timed out: \(what)", file: file, line: line)
    }

    private func click(_ e: XCUIElement, _ what: String = "", file: StaticString = #filePath, line: UInt = #line) {
        wait(e, 15, what, file: file, line: line)
        e.click()
    }

    private var hero: XCUIElement { el("newSession.hero") }

    private func expectCodeHero(file: StaticString = #filePath, line: UInt = #line) {
        wait(hero, 15, "new session hero", file: file, line: line)
        waitUntil("code hero, got \u{201C}\(text(hero))\u{201D}", file: file, line: line) { self.text(self.hero) == self.codeHero }
    }

    private func expectChatHero(file: StaticString = #filePath, line: UInt = #line) {
        wait(hero, 15, "new chat hero", file: file, line: line)
        waitUntil("chat hero, got \u{201C}\(text(hero))\u{201D}", file: file, line: line) {
            let t = self.text(self.hero)
            return !t.isEmpty && t != self.codeHero && t.contains(self.chatHeroName)
        }
    }

    private func expectMode(_ mode: String, file: StaticString = #filePath, line: UInt = #line) {
        let picked = el("sidebar.mode.\(mode)")
        wait(picked, 15, "sidebar.mode.\(mode)", file: file, line: line)
        waitUntil("sidebar.mode.\(mode) selected", file: file, line: line) { picked.isSelected }
        let newRow = el("drawer.newSession")
        wait(newRow, 15, "drawer.newSession", file: file, line: line)
        let label = mode == "chat" ? "New chat" : "New session"
        waitUntil("New row reads \(label)", file: file, line: line) { self.text(newRow).contains(label) }
    }

    /// The composer's text field (a text field, or a text view for the vertical axis).
    private var composer: XCUIElement { el("composer.field") }

    private func openPalette(file: StaticString = #filePath, line: UInt = #line) {
        app.typeKey("k", modifierFlags: .command)
        wait(el("palette"), 10, "command palette", file: file, line: line)
        wait(el("palette.field"), 10, "palette field", file: file, line: line)
    }

    // MARK: 1. Mode switch

    func testModeSwitchFiltersSidebarAndNewScreen() {
        launch("code")
        expectMode("code")
        wait(shown(codeTitle), 15, "code session in the sidebar")
        XCTAssertFalse(shown(chatTitle).exists, "A chat is listed in Code mode")
        expectCodeHero()

        click(el("sidebar.mode.chat"), "Chat switch")
        wait(shown(chatTitle), 15, "chat in the sidebar")
        waitGone(shown(codeTitle), 15, "code session in Chat mode")
        waitGone(shown(pinnedCodeTitle), 15, "pinned code session in Chat mode")
        expectMode("chat")
        expectChatHero()
        wait(composer, 15, "composer")
        XCTAssertEqual(composer.placeholderValue, "Ask anything")
        wait(el("drawer.projects"), 5, "Projects row in Chat mode")
        wait(el("drawer.artifacts"), 5, "Artifacts row in Chat mode")

        // And back.
        click(el("sidebar.mode.code"), "Code switch")
        wait(shown(codeTitle), 15, "code session back in the sidebar")
        waitGone(shown(chatTitle), 15, "chat in Code mode")
        expectCodeHero()
        waitGone(el("drawer.projects"), 5, "Projects row in Code mode")
    }

    // MARK: 2. Opening a code session from Chat mode

    func testOpeningCodeSessionFromPaletteInChatModeMovesSwitchToCode() {
        launch("chat")
        expectMode("chat")
        wait(shown(chatTitle), 15, "chat in the sidebar")

        openPalette()
        let field = el("palette.field")
        field.click()
        field.typeText("mux endpoints")
        wait(el("palette.session:\(codeSession)"), 10, "the code session in the palette")
        app.typeKey(.return, modifierFlags: [])

        waitGone(el("palette"), 10, "palette after Return")
        wait(el("chat.title.\(codeSession)"), 15, "the opened session's header")
        // The switch follows the session's mode, and the sidebar with it.
        waitUntil("sidebar.mode.code selected") { self.el("sidebar.mode.code").isSelected }
        XCTAssertFalse(el("sidebar.mode.chat").isSelected)
        wait(shown(pinnedCodeTitle), 15, "code sessions in the sidebar")
        waitGone(shown(chatTitle), 15, "chat in the sidebar after the switch moved")
    }

    // MARK: 3. Command palette

    func testPaletteOpensSessionAndCloses() {
        launch("code")
        expectCodeHero()

        // Type, arrow down (one match: it stays on it), Return opens the session.
        openPalette()
        let field = el("palette.field")
        field.click()
        field.typeText("mux endpoints")
        wait(el("palette.session:\(codeSession)"), 10, "the session row")
        app.typeKey(.downArrow, modifierFlags: [])
        app.typeKey(.return, modifierFlags: [])
        waitGone(el("palette"), 10, "palette after Return")
        wait(el("chat.title.\(codeSession)"), 15, "the opened session's header")
        waitGone(hero, 10, "new session screen")

        // Escape closes it.
        openPalette()
        app.typeKey(.escape, modifierFlags: [])
        waitGone(el("palette"), 10, "palette after Escape")

        // A click on the scrim (left edge of the window, outside the panel) closes it.
        openPalette()
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.6)).click()
        waitGone(el("palette"), 10, "palette after a click on the scrim")
        // The session stays open.
        XCTAssertTrue(el("chat.title.\(codeSession)").exists)
    }

    // MARK: 4. Projects

    func testProjectNewChatThenNewCodeSessionFromFileMenu() {
        launch("chat")
        expectMode("chat")
        click(el("drawer.projects"), "Projects row")
        let card = el("projects.card.Infra")
        click(card, "Infra project card")
        click(el("project.newChat"), "the project's New chat")

        let chip = el("newSession.project")
        wait(chip, 15, "project chip")
        XCTAssertTrue(text(chip).contains("Infra"), "Chip reads \u{201C}\(text(chip))\u{201D}")
        expectChatHero()

        // File > New Code Session (⇧⌘N) leaves the project's new chat for the code screen.
        app.menuBars.menuBarItems["File"].click()
        click(app.menuBars.menuItems["New Code Session"], "File > New Code Session")
        waitGone(chip, 10, "project chip")
        expectCodeHero()
        expectMode("code")
        XCTAssertFalse(el("projects.card.Infra").exists)
    }

    // MARK: 5. Artifacts

    func testArtifactsCodeFilter() {
        launch("chat")
        click(el("drawer.artifacts"), "Artifacts row")
        let code = el("artifacts.card.RootView.swift")
        let others = ["night-evals-plan.md", "hero-render.png", "leaderboard.html", "steel-review.pdf"].map { el("artifacts.card.\($0)") }
        wait(code, 15, "RootView.swift card")
        for o in others { wait(o, 10, o.description) }

        // The filter's Code pill, not the sidebar's Code switch (also labelled Code).
        let pill = app.buttons.matching(NSPredicate(format: "(label == 'Code' OR title == 'Code') AND identifier != 'sidebar.mode.code'")).firstMatch
        click(pill, "Code filter")
        for o in others { waitGone(o, 10, "non-code card after the Code filter") }
        XCTAssertTrue(code.exists, "The code file left with the filter")
    }

    // MARK: 6. @ mentions

    func testAtMentionListsFilesAndInserts() {
        launch("code")
        click(button(codeTitle), "code session row")
        wait(el("chat.title.\(codeSession)"), 15, "the opened session")

        let field = composer
        wait(field, 15, "composer")
        field.click()
        field.typeText("@")
        wait(el("composer.mentions"), 10, "mention list")
        wait(shown("Mention README.md"), 10, "README.md row")

        // Two matches: RootView.swift (name starts with it), then MacRootView.swift.
        field.typeText("RootV")
        wait(shown("Mention Harness/UI/RootView.swift"), 10, "RootView row")
        wait(shown("Mention Mac/MacRootView.swift"), 10, "MacRootView row")
        waitGone(shown("Mention README.md"), 10, "README.md row once filtered")

        app.typeKey(.downArrow, modifierFlags: [])
        app.typeKey(.return, modifierFlags: [])
        waitUntil("@Mac/MacRootView.swift inserted, got \u{201C}\((field.value as? String) ?? "")\u{201D}") {
            (field.value as? String) == "@Mac/MacRootView.swift "
        }
        waitGone(el("composer.mentions"), 10, "mention list after the pick")
    }

    // MARK: 7. Menu shortcuts

    func testNewShortcutsSetModeAndHero() {
        launch("code")
        expectCodeHero()

        // ⌥⌘N: New Chat.
        app.typeKey("n", modifierFlags: [.command, .option])
        expectMode("chat")
        expectChatHero()

        // ⇧⌘N: New Code Session.
        app.typeKey("n", modifierFlags: [.command, .shift])
        expectMode("code")
        expectCodeHero()

        // ⌘N from an open code session: a new one in the same mode.
        click(button(codeTitle), "code session row")
        wait(el("chat.title.\(codeSession)"), 15, "the opened session")
        app.typeKey("n", modifierFlags: .command)
        waitGone(el("chat.title.\(codeSession)"), 10, "the session after ⌘N")
        expectMode("code")
        expectCodeHero()

        // ⌘N from an open chat: a new chat.
        click(el("sidebar.mode.chat"), "Chat switch")
        click(button(chatTitle), "chat row")
        wait(el("chat.title.s8"), 15, "the opened chat")
        app.typeKey("n", modifierFlags: .command)
        waitGone(el("chat.title.s8"), 10, "the chat after ⌘N")
        expectMode("chat")
        expectChatHero()
    }

    // MARK: Title bar

    /// Double-clicking the empty part of a header row zooms the window, as a
    /// title bar does, and a second double-click puts it back. Checked on the
    /// sidebar's row and on the main column's, only when this Mac's setting
    /// (System Settings > Desktop & Dock) is to zoom.
    func testDoubleClickHeaderZoomsWindow() throws {
        let setting = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")?.lowercased()
        if setting == "minimize" || setting == "none" || setting == "do nothing" {
            throw XCTSkip("This Mac's title bar double-click is set to \(setting ?? "")")
        }
        launch("code")
        let window = app.windows.firstMatch
        let origin = window.coordinate(withNormalizedOffset: .zero)
        let points: [(String, CGVector)] = [
            // Between the sidebar toggle (after the traffic lights) and the Chat / Code switch.
            ("sidebar row", CGVector(dx: 118, dy: 15)),
            // The main column's header, right of the middle, left of the trailing buttons.
            ("main row", CGVector(dx: window.frame.width * 0.7, dy: 15)),
        ]
        for (name, offset) in points {
            let before = window.frame
            origin.withOffset(offset).doubleClick()
            let zoomed = NSPredicate { _, _ in window.frame != before }
            let changed = expectation(for: zoomed, evaluatedWith: nil)
            wait(for: [changed], timeout: 5)
            XCTAssertNotEqual(window.frame, before, "Double-clicking the \(name) did not zoom")
            // Zoom again from the same spot of the (now resized) window: back to where it was.
            window.coordinate(withNormalizedOffset: .zero).withOffset(
                name == "main row" ? CGVector(dx: window.frame.width * 0.7, dy: 15) : offset).doubleClick()
            let back = expectation(for: NSPredicate { _, _ in window.frame == before }, evaluatedWith: nil)
            wait(for: [back], timeout: 5)
        }
        // Single clicks in the row still reach its buttons: the mode switch answers.
        el("sidebar.mode.chat").click()
        expectMode("chat")
    }
}
