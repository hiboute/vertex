import XCTest
import UIKit

/// CI specifies the expected layout independently of what the app renders.
/// Example: TEST_RUNNER_VERTEX_LAYOUT=phone xcodebuild test …
/// The Duo simulators must already be in the requested physical posture.
final class NavigationUITests: XCTestCase {
    private enum Layout: String {
        case phone, pad, folded, book
        var rail: Bool { self == .folded || self == .book }
    }

    private var layout: Layout!
    private var app: XCUIApplication!
    private var originalOrientation: UIDeviceOrientation = .unknown

    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let value = ProcessInfo.processInfo.environment["VERTEX_LAYOUT"] else {
            throw XCTSkip("Set TEST_RUNNER_VERTEX_LAYOUT to phone, pad, folded or book")
        }
        layout = try XCTUnwrap(Layout(rawValue: value))
        originalOrientation = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = layout == .book ? .landscapeLeft : .portrait
        app = XCUIApplication()
    }

    override func tearDown() {
        app?.terminate()
        if originalOrientation.isPortrait || originalOrientation.isLandscape {
            XCUIDevice.shared.orientation = originalOrientation
        }
        super.tearDown()
    }

    private func launch(_ screen: String) {
        app.launchArguments = ["-HarnessDemo", "YES", "-HarnessDemoScreen", screen,
                               "-askedNotifications", "YES", "-AppleLanguages", "(en)"]
        app.launch()
    }

    @discardableResult
    private func button(_ id: String, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let b = app.buttons[id]
        XCTAssertTrue(b.wait(for: \.isHittable, toEqual: true, timeout: 12), id, file: file, line: line)
        return b
    }

    // The closed sliding drawer is translated off screen. Its controls can still exist.
    private func hidden(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
        let b = app.buttons[id].firstMatch
        if b.exists && b.isHittable {
            let gone = expectation(for: NSPredicate { _, _ in !b.exists || !b.isHittable }, evaluatedWith: b)
            XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 5), .completed, id, file: file, line: line)
        }
    }

    private func checkTabs() {
        let tabs = ["chat", "projects", "code", "artifacts"].map { button("tab." + $0).frame }
        for (a, b) in zip(tabs, tabs.dropFirst()) {
            if layout.rail {
                XCTAssertEqual(a.midX, b.midX, accuracy: 3)
                XCTAssertLessThan(a.midY, b.midY)
                XCTAssertGreaterThan(a.midX, app.windows.firstMatch.frame.midX)
            } else {
                XCTAssertEqual(a.midY, b.midY, accuracy: 3)
                XCTAssertLessThan(a.midX, b.midX)
                XCTAssertGreaterThan(a.midY, app.frame.midY)
            }
        }
    }

    func testSessionControls() {
        for (screen, marker) in [("tab-code", "code.more"), ("tab-chat", "newSession.model"), ("chat", "chat.model")] {
            launch(screen)
            button(marker)
            switch layout! {
            case .book:
                button("drawer.hideSidebar")
                hidden("duo.showSidebar")
                hidden("Open sessions")
                hidden("pad.sidebarToggle")
                button("drawer.hideSidebar").tap()
                button("duo.showSidebar")
                hidden("drawer.account")
                button("duo.showSidebar").tap()
                button("drawer.hideSidebar")
                hidden("duo.showSidebar")
            case .pad:
                button("pad.sidebarToggle")
                XCTAssertTrue(app.drawerIsReady())
                hidden("drawer.hideSidebar")
                hidden("Open sessions")
                button("pad.sidebarToggle").tap()
                hidden("drawer.account")
                button("pad.sidebarToggle").tap()
                XCTAssertTrue(app.drawerIsReady())
                hidden("tab.code")
            case .phone, .folded:
                button("Open sessions")
                hidden("pad.sidebarToggle")
                hidden("duo.showSidebar")
                checkTabs()
                button("Open sessions").tap()
                XCTAssertTrue(app.drawerIsReady())
                hidden("drawer.hideSidebar")
            }
            app.terminate()
        }
    }

    func testSearchHidesMoreAndClearingRestoresIt() {
        launch("drawer")
        let workspaces = app.drawerEntry("drawer.more.workspaces")
        let field = app.textFields["drawer.search"]
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 5))
        field.tap()
        field.typeText("R") // Two characters would trigger server search.
        button("Clear search")
        XCTAssertTrue(workspaces.waitForNonExistence(timeout: 5))
        button("Clear search").tap()
        XCTAssertTrue(app.drawerEntry("drawer.more.workspaces").isHittable)
    }

    func testMoreDestinationsAndReturn() {
        launch("drawer")
        XCTAssertTrue(app.drawerIsReady())
        for (id, title) in [("workspaces", "Workspaces"), ("jobs", "Jobs"),
                            ("archived", "Archived"), ("browsePlugins", "Plugins")] {
            let row = app.drawerEntry("drawer.more." + id)
            XCTAssertFalse(app.buttons["drawer.more"].exists)
            row.tap()
            let bar = app.navigationBars[title]
            XCTAssertTrue(bar.waitForExistence(timeout: 10), title)
            // The workspace picker is a sheet; the other entries are pages in the chat's
            // place, with the tab bar still there and the pinned menu still beside them.
            // On the iPad the workspace picker is a page too.
            let sheet = id == "workspaces" && layout != .pad
            let pinned = layout == .pad || layout == .book
            if !sheet && layout != .pad { checkTabs() }
            // Over a sheet (the workspace picker on the open Duo) the pinned menu cannot be tapped.
            if pinned && !sheet { XCTAssertTrue(app.drawerIsReady()) }
            if sheet {
                button("Done").tap()
                XCTAssertTrue(bar.waitForNonExistence(timeout: 6))
            } else {
                // A page has no Done: the menu (button, or pinned beside it) leaves it.
                XCTAssertFalse(app.buttons["Done"].exists, title)
                // A phone page shows the menu button in its bar. On the closed Duo the side strip
                // holds the tabs: Chat leaves the page, and the chat has the menu button.
                if layout == .folded {
                    button("tab.chat").tap()
                    button("Open sessions").tap()
                } else if !pinned {
                    button("page.menu").tap()
                }
            }
            XCTAssertTrue(app.drawerIsReady())
        }
        // Creating a plugin invokes session/create. Keep the offline suite read-only.
        XCTAssertTrue(app.drawerEntry("drawer.more.createPlugin").isHittable)
    }

    private func project() {
        launch("tab-projects")
        if layout == .book { button("drawer.hideSidebar") }
        if layout == .pad { button("pad.sidebarToggle") } else { checkTabs() }
        button("projects.row.Infra").tap()
        button("project.close")
        if layout.rail {
            button("project.threadsRail")
            hidden("project.threadsPill")
            hidden("project.settings")
        } else {
            button("project.threadsPill")
            button("project.settings")
            hidden("project.threadsRail")
        }
    }

    func testProjectAndThreadReturn() {
        project()
        switch layout! {
        case .book:
            button("drawer.hideSidebar")
            hidden("project.sidebar")
            button("drawer.hideSidebar").tap()
            button("project.sidebar")
            hidden("drawer.account")
            button("project.sidebar").tap()
            button("drawer.hideSidebar")
            hidden("project.sidebar")
            button("project.threadsRail").tap()
            let close = button("project.closeThreads")
            XCTAssertLessThan(button("project.titleMenu").frame.midX, close.frame.midX)
            hidden("project.backToChat")
            hidden("drawer.hideSidebar")
            button("project.sidebar").tap()
            button("drawer.hideSidebar").tap()
            hidden("drawer.account")
            button("project.closeThreads")
            button("project.sidebar")
        case .pad:
            // Already in the inspector. Tapping the pill would change pages.
            button("panel.plus")
            hidden("project.sidebar")
            hidden("project.closeThreads")
        case .phone, .folded:
            hidden("project.sidebar")
            button(layout.rail ? "project.threadsRail" : "project.threadsPill").tap()
            button("project.backToChat")
            hidden("project.closeThreads")
        }

        let first = "thread.row.demo-thread-1"
        let row = app.buttons[first]
        // On the smaller display the artifact strip can push the first thread down.
        let list = app.collectionViews.containing(.button, identifier: first).firstMatch
        if row.waitForExistence(timeout: 8), !row.isHittable, list.exists {
            list.swipeUp(velocity: .slow)
        }
        button(first).tap()
        let back = button("thread.back")
        hidden(first)
        if layout == .book || layout == .pad {
            XCTAssertLessThan(button("project.titleMenu").frame.midX, back.frame.midX)
        } else {
            hidden("project.titleMenu")
        }
        back.tap()
        button(first)
        if layout == .book {
            button("project.closeThreads").tap()
            button("drawer.hideSidebar")
            hidden("project.sidebar")
            hidden("project.closeThreads")
            button("tab.projects").tap()
        } else {
            if layout != .pad { button("project.backToChat").tap() }
            button("project.close").tap()
        }
        button("projects.row.Infra")
    }

    func testDuoRailWithKeyboard() throws {
        try XCTSkipUnless(layout.rail, "Duo only")
        launch("chat")
        if layout == .book { button("drawer.hideSidebar").tap() }
        let menu = button("Session menu")
        checkTabs()
        let origin = menu.frame
        XCTAssertEqual(origin.midX, button("tab.chat").frame.midX, accuracy: 5)
        XCTAssertLessThan(origin.maxY, button("tab.chat").frame.minY)
        let field = app.descendants(matching: .any)["composer.field"]
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 10))
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 6), "Enable the software keyboard")
        XCTAssertTrue(app.buttons["tab.chat"].waitForNonExistence(timeout: 6))
        XCTAssertEqual(button("Session menu").frame.midY, origin.midY, accuracy: 5)
        button(layout == .book ? "duo.showSidebar" : "Open sessions").tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 6))
        XCTAssertTrue(app.drawerIsReady())
        if layout == .folded {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
            hidden("drawer.account")
        }
        checkTabs()
    }

    func testDuoProjectSettingsInTitle() throws {
        try XCTSkipUnless(layout.rail, "Duo only")
        project()
        button("project.titleMenu").tap()
        button("Project settings").tap()
        XCTAssertTrue(app.descendants(matching: .any)["projectSettings.tab.general"].waitForExistence(timeout: 8))
        button("Done").tap()
        button("project.titleMenu")
    }

    private func rotateBook(portrait: Bool) throws {
        guard ProcessInfo.processInfo.environment["VERTEX_HOST_ROTATION"] == "1" else {
            XCUIDevice.shared.orientation = portrait ? .portrait : .landscapeLeft
            return
        }
        let name = portrait ? "vertex-portrait" : "vertex-landscape"
        let files = FileManager.default
        let request = files.temporaryDirectory.appendingPathComponent(name)
        try Data().write(to: request, options: .atomic)
        let rotated = expectation(for: NSPredicate { _, _ in !files.fileExists(atPath: request.path) },
                                  evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [rotated], timeout: 60), .completed, name)
        // DeviceHub can report the new display rotation before SwiftUI has
        // resized its window. Wait for the app's geometry independently.
        let window = app.windows.firstMatch
        let resized = expectation(for: NSPredicate { _, _ in
            guard window.exists else { return false }
            let frame = window.frame
            return !frame.isEmpty && (portrait ? frame.height > frame.width : frame.width > frame.height)
        }, evaluatedWith: window)
        XCTAssertEqual(XCTWaiter.wait(for: [resized], timeout: 15), .completed, name)
    }

    func testBookRotationRestoresTabs() throws {
        try XCTSkipUnless(layout == .book, "Open Duo only")
        launch("tab-code")
        button("drawer.hideSidebar")
        checkTabs()
        // Continue through the landscape request even if a portrait check
        // fails, so a failed rotation does not strand later tests in portrait.
        continueAfterFailure = true
        try rotateBook(portrait: true)
        button("Open sessions")
        hidden("drawer.hideSidebar")
        try rotateBook(portrait: false)
        button("drawer.hideSidebar")
        button("code.more")
        checkTabs()
    }

    func testBookDividersSurviveRelaunchAndReset() throws {
        try XCTSkipUnless(layout == .book, "Open Duo only")
        for id in ["duo.sidebarDivider", "duo.threadDivider"] {
            func openSplit() -> XCUIElement {
                if id == "duo.sidebarDivider" {
                    launch("tab-projects")
                    button("drawer.hideSidebar")
                } else {
                    project()
                    button("project.threadsRail").tap()
                    button("project.closeThreads")
                }
                let grip = app.descendants(matching: .any)[id]
                XCTAssertTrue(grip.waitForExistence(timeout: 10))
                return grip
            }
            let grip = openSplit()
            grip.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleTap()
            let baseline = grip.frame.midX
            let center = grip.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            center.press(forDuration: 0.15, thenDragTo: center.withOffset(CGVector(dx: -100, dy: 0)))
            let shifted = expectation(for: NSPredicate { _, _ in grip.frame.midX < baseline - 40 }, evaluatedWith: grip)
            XCTAssertEqual(XCTWaiter.wait(for: [shifted], timeout: 5), .completed)
            let moved = grip.frame.midX
            XCTAssertLessThan(moved, baseline - 40)
            app.terminate()
            let restored = openSplit()
            XCTAssertEqual(restored.frame.midX, moved, accuracy: 6)
            // Exercise the opposite direction too. The divider must still
            // leave space on the right, even after a drag to the screen edge.
            let window = app.windows.firstMatch
            let right = window.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.50))
            restored.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                .press(forDuration: 0.15, thenDragTo: right)
            XCTAssertGreaterThan(restored.frame.midX, moved + 40)
            let minimum: CGFloat = id == "duo.sidebarDivider" ? 360 : 300
            // The accessibility hit area extends 8 pt to either side of the
            // 16 pt divider. Measure the layout split from the divider center.
            let halfDivider: CGFloat = 8
            XCTAssertGreaterThanOrEqual(window.frame.maxX - (restored.frame.midX - halfDivider), minimum - 2)
            let left = window.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.50))
            restored.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                .press(forDuration: 0.15, thenDragTo: left)
            XCTAssertGreaterThanOrEqual(restored.frame.midX - halfDivider - window.frame.minX, 258)
            XCTAssertLessThan(restored.frame.midX, moved)
            restored.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleTap()
            let reset = expectation(for: NSPredicate { _, _ in abs(restored.frame.midX - baseline) <= 6 },
                                    evaluatedWith: restored)
            XCTAssertEqual(XCTWaiter.wait(for: [reset], timeout: 5), .completed)
        }
    }
}
