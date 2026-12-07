import XCTest

extension XCUIApplication {
    /// The More menu's items by the identifier their drawer row had: a SwiftUI
    /// Menu becomes a UIMenu, whose items keep their titles but not identifiers.
    static let drawerTitles = [
        "drawer.plugins": "Plugins", "drawer.connectors": "Connectors",
        "drawer.automation": "Automation tasks", "drawer.sparks": "Sparks",
        "drawer.web.shortcut-extensions": "Shortcut Extensions",
    ]

    /// Opens the drawer's More menu unless it is open already.
    func openDrawerMore() {
        if buttons["Browse other plugins"].exists { return }
        let more = buttons["drawer.more"].firstMatch
        if more.waitForExistence(timeout: 10) && more.isHittable { more.tap() }
        _ = buttons["Browse other plugins"].waitForExistence(timeout: 5)
    }

    /// A page of the drawer (Plugins, Connectors, Automations, Sparks, a web panel):
    /// a row in the iPad sidebar, an item of the More menu on the iPhone. Opens
    /// More when the row is not there.
    func drawerEntry(_ id: String) -> XCUIElement {
        let row = buttons[id]
        if !buttons["Browse other plugins"].exists && row.waitForExistence(timeout: 2) { return row }
        guard let title = Self.drawerTitles[id] else { return row }
        let item = buttons[title].firstMatch
        if !item.exists { openDrawerMore() }
        return item
    }
}
