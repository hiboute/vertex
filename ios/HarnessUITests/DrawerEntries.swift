import XCTest

extension XCUIApplication {
    // The footer is outside the lazy List and stays put while it scrolls.
    func drawerIsReady(timeout: TimeInterval = 10) -> Bool {
        buttons["drawer.account"].wait(for: \.isHittable, toEqual: true, timeout: timeout)
    }

    /// Requires an open tabbed drawer. Never open it here: Back, edge swipe and
    /// dismissal tests must fail if they did not return to the drawer.
    func drawerEntry(_ id: String, fromBottom: Bool = false,
                     file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let row = buttons.matching(identifier: id).firstMatch
        revealInDrawer(row, name: id, fromBottom: fromBottom, file: file, line: line)
        return row
    }

    func revealInDrawer(_ row: XCUIElement, name: String, fromBottom: Bool = false,
                        file: StaticString = #filePath, line: UInt = #line) {
        guard drawerIsReady() else {
            XCTFail("Drawer is closed or covered while looking for \(name)", file: file, line: line)
            return
        }
        if row.exists && row.isHittable { return }
        let list = descendants(matching: .any).matching(identifier: "drawer.list").firstMatch
        guard list.waitForExistence(timeout: 5) else {
            XCTFail("Missing drawer.list", file: file, line: line)
            return
        }
        // iPad has more than one list. A reused drawer may be scrolled past
        // the target. Step less than one viewport, then reverse once.
        let upper = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.24))
        let lower = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.68))
        for towardTop in [fromBottom, !fromBottom] {
            for _ in 0..<12 {
                if row.exists && row.isHittable { return }
                let up = row.exists ? row.frame.midY < list.frame.midY : towardTop
                let start = up ? upper : lower
                start.press(forDuration: 0.05, thenDragTo: up ? lower : upper,
                            withVelocity: .slow, thenHoldForDuration: 0.12)
            }
        }
        XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 2),
                      "Drawer row \(name) not reachable. Check search, View all and sidebar profile.",
                      file: file, line: line)
    }
}
