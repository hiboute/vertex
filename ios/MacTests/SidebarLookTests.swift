import AppKit
import XCTest
@testable import Vertex

/// The web's pinnable sidebar and the sidebar's session ages.
final class SidebarLookTests: XCTestCase {
    func testPanelLinksUseWholeRowsAndKeepMoreVisible() {
        XCTAssertEqual(MacChrome.panelCapacity(height: 0), 0)
        XCTAssertEqual(MacChrome.panelCapacity(height: 88), 0)
        XCTAssertEqual(MacChrome.panelCapacity(height: 153), 0)
        XCTAssertEqual(MacChrome.panelCapacity(height: 154), 1)
        XCTAssertEqual(MacChrome.panelCapacity(height: 320), 3)
        XCTAssertEqual(MacChrome.panelCapacity(height: 600), 7)
    }

    func testComposerMatchesWebColumnAsSidebarResizes() {
        XCTAssertEqual(MacLayout.columnWidth(for: 860), 712)
        XCTAssertEqual(MacLayout.columnWidth(for: 1200), 800)
        XCTAssertEqual(MacLayout.columnWidth(for: 1800), 952)
    }

    func testPinButtonsAreNotEntries() {
        XCTAssertTrue(WebSidebar.isRowAction("Unpin Projects from sidebar"))
        XCTAssertTrue(WebSidebar.isRowAction("Pin Sparks to sidebar"))
        XCTAssertTrue(WebSidebar.isRowAction("unpin automation tasks from sidebar"))
        XCTAssertFalse(WebSidebar.isRowAction("Projects"))
        XCTAssertFalse(WebSidebar.isRowAction("Pinboard"))
        XCTAssertFalse(WebSidebar.isRowAction("Spinner sidebar"))

        let raw = #"[{"label":"Projects","svg":null},{"label":"Unpin Projects from sidebar","svg":null},{"label":"Voice","svg":null}]"#
        XCTAssertEqual(WebSidebar.parse(raw)?.map(\.label), ["Projects", "Voice"])
        // An older cache that still holds the unpin rows.
        let cached = [WebPanel(label: "Sparks"), WebPanel(label: "Unpin Sparks from sidebar"),
                      WebPanel(label: "Unpin Shortcut Extensions from sidebar", svg: nil, more: true)]
        XCTAssertEqual(WebSidebar.entries(cached).map(\.title), ["Sparks"])
        XCTAssertFalse(WebSidebar.moreEntries(cached).contains { $0.title.hasPrefix("Unpin") })
    }

    /// dsh localizes each row's unpin button (`panels.unpin`): on a French device
    /// the sidebar showed "Désépingler Projects de la barre latérale" under every row.
    func testLocalizedPinButtonsAreNotEntries() {
        let rows = ["Projects", "Automations", "Knowledge", "Sparks", "Studio", "Voice"]
        let unpin: [String: (String) -> String] = [
            "fr": { "Désépingler \($0) de la barre latérale" },
            "es": { "Desfijar \($0) de la barra lateral" },
            "de": { "\($0) von der Seitenleiste lösen" },
            "ru": { "Открепить \($0) от боковой панели" },
            "pt": { "Desafixar \($0) da barra lateral" },
            "ja": { "\($0)をサイドバーから固定解除" },
            "zh": { "从侧边栏取消固定\($0)" },
        ]
        for (lang, phrase) in unpin {
            let panels = rows.flatMap { [WebPanel(label: $0), WebPanel(label: phrase($0))] }
            XCTAssertEqual(WebSidebar.entries(panels).map(\.title), rows, lang)
            let raw = String(decoding: try! JSONEncoder().encode(panels), as: UTF8.self)
            XCTAssertEqual(WebSidebar.parse(raw)?.map(\.label), rows, lang)
        }
        // Real entries that only share a word with the row before stay.
        XCTAssertFalse(WebSidebar.isRowAction("Automation Tasks", after: "Automation"))
        XCTAssertFalse(WebSidebar.isRowAction("Studio Pro", after: "Studio"))
        XCTAssertFalse(WebSidebar.isRowAction("Voice", after: "Sparks"))
        let more = [WebPanel(label: "Projects"), WebPanel(label: "Désépingler Projects de la barre latérale"),
                    WebPanel(label: "Shortcut Extensions", svg: nil, more: true)]
        XCTAssertEqual(WebSidebar.moreEntries(more).map(\.title), ["Shortcut Extensions"])
    }

    func testAges() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(SidebarAge.short(now.addingTimeInterval(-20), now: now), "now")
        XCTAssertEqual(SidebarAge.short(now.addingTimeInterval(-5 * 60), now: now), "5m")
        XCTAssertEqual(SidebarAge.short(now.addingTimeInterval(-3 * 3600), now: now), "3h")
        XCTAssertEqual(SidebarAge.short(now.addingTimeInterval(-2 * 86_400), now: now), "2d")
        XCTAssertEqual(SidebarAge.short(now.addingTimeInterval(-14 * 86_400), now: now), "2w")
    }
}

/// Settings > Appearance maps to the app-wide NSAppearance (Settings window included).
final class AppearanceTests: XCTestCase {
    func testAppearanceNames() {
        XCTAssertEqual(MacAppearance.name("light"), .aqua)
        XCTAssertEqual(MacAppearance.name("dark"), .darkAqua)
        XCTAssertNil(MacAppearance.name("system"))
    }
}
