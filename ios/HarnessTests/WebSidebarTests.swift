import XCTest
@testable import Harness

final class WebSidebarTests: XCTestCase {
    func testParsesTheWebNav() {
        let raw = #"[{"label":"Plugins","svg":"<svg/>"},{"label":"Sparks","svg":null},{"label":"","svg":null}]"#
        let panels = WebSidebar.parse(raw)
        XCTAssertEqual(panels?.map(\.label), ["Plugins", "Sparks"])
        XCTAssertNil(WebSidebar.parse(nil))
        XCTAssertNil(WebSidebar.parse("[]"))
        XCTAssertNil(WebSidebar.parse("not json"))
    }

    func testEntriesKeepTheWebOrderAndMapNativeScreens() {
        let entries = WebSidebar.entries(Demo.webPanels)
        XCTAssertEqual(entries.map(\.title), ["Plugins", "Connectors", "Automation tasks", "Sparks", "Shortcut Extensions"])
        XCTAssertEqual(entries.map(\.kind), [.plugins, .connectors, .automation, .sparks, .web("Shortcut Extensions")])
        XCTAssertEqual(entries.map(\.identifier), ["plugins", "connectors", "automation", "sparks", "web.shortcut-extensions"])
        XCTAssertNotNil(entries[3].svg)
        // An entry no version of the app knows: a web panel, with the web's icon.
        let unknown = WebSidebar.entries([WebPanel(label: "Brand New Panel", svg: "<svg></svg>")])
        XCTAssertEqual(unknown.first?.kind, .web("Brand New Panel"))
    }

    func testIconTakesTheTextColor() {
        let url = WebSidebar.iconURL(#"<svg viewBox="0 0 16 16"><path stroke="currentColor"/></svg>"#, hex: "#0F1115")
        XCTAssertTrue(url.hasPrefix("data:image/svg+xml;base64,"))
        let svg = String(data: Data(base64Encoded: String(url.dropFirst("data:image/svg+xml;base64,".count)))!, encoding: .utf8)!
        XCTAssertTrue(svg.contains("#0F1115"))
        XCTAssertFalse(svg.contains("currentColor"))
        XCTAssertTrue(svg.contains("xmlns="))
    }

    func testOpenScriptQuotesTheLabel() {
        let js = WebSidebar.openScript(#"Say "hi""#)
        XCTAssertTrue(js.contains(#""Say \"hi\"""#))
    }

    // MARK: More menu (vertex-harness#18: sidebar trim)

    func testFullSidebarKeepsNativeRowsAndAddsNoDuplicateMore() {
        let panels = [WebPanel(label: "Plugins", svg: nil), WebPanel(label: "Connectors", svg: nil),
                      WebPanel(label: "Automation tasks", svg: nil), WebPanel(label: "Shortcut Extensions", svg: nil)]
        XCTAssertEqual(WebSidebar.entries(panels).map(\.kind), [.plugins, .connectors, .automation, .web("Shortcut Extensions")])
        // More rows never read (older cache): no fallback, the list has it.
        XCTAssertEqual(WebSidebar.moreEntries(panels).map(\.title), [])
        // More read, and it repeats panels (pin toggles): none twice.
        let withMore = panels + [WebPanel(label: "Browse other plugins", svg: nil, more: true),
                                 WebPanel(label: "Shortcut Extensions", svg: nil, more: true)]
        XCTAssertEqual(WebSidebar.moreEntries(withMore).map(\.title), [])
        XCTAssertEqual(WebSidebar.entries(withMore).count, 4)
    }

    func testTrimmedSidebarMovesShortcutExtensionsToMore() {
        let panels = [WebPanel(label: "Automation tasks", svg: nil), WebPanel(label: "Sparks", svg: nil),
                      WebPanel(label: "Shortcut Extensions", svg: "<svg/>", more: true),
                      WebPanel(label: "Browse other plugins", svg: nil, more: true),
                      WebPanel(label: "Create your plugin", svg: nil, more: true)]
        XCTAssertEqual(WebSidebar.entries(panels).map(\.kind), [.automation, .sparks])
        let more = WebSidebar.moreEntries(panels)
        XCTAssertEqual(more.map(\.kind), [.web("Shortcut Extensions")])
        XCTAssertEqual(more.first?.identifier, "web.shortcut-extensions")
        XCTAssertEqual(more.first?.svg, "<svg/>")
    }

    func testFallbackWhenMoreIsUnknown() {
        // Sidebar read without Shortcut Extensions and no More rows: the fixed entry.
        let panels = [WebPanel(label: "Automation tasks", svg: nil)]
        XCTAssertEqual(WebSidebar.moreEntries(panels).map(\.title), ["Shortcut Extensions"])
        // The cache keeps the flag.
        let data = try! JSONEncoder().encode([WebPanel(label: "X", svg: nil, more: true)])
        XCTAssertEqual(try! JSONDecoder().decode([WebPanel].self, from: data).first?.inMore, true)
        // An older cache entry has no flag.
        XCTAssertEqual(try! JSONDecoder().decode([WebPanel].self, from: Data(#"[{"label":"Y"}]"#.utf8)).first?.inMore, false)
    }

    func testOpenScriptReachesMoreRows() {
        let js = WebSidebar.openScript("Shortcut Extensions")
        XCTAssertTrue(js.contains("button[role=\"menuitem\"]"))
        XCTAssertTrue(js.contains("aria-expanded"))
        XCTAssertTrue(WebSidebar.moreScript.contains("Escape"))
    }

    /// iPad in French: dsh's localized unpin buttons were listed as sidebar rows
    /// ("Désépingler Projects de la barre latérale" under Projects, and so on).
    func testLocalizedUnpinButtonsAreNotRows() {
        let rows = ["Projects", "Automations", "Knowledge", "Sparks", "Studio", "Voice"]
        let panels = rows.flatMap { [WebPanel(label: $0, svg: "<svg/>"), WebPanel(label: "Désépingler \($0) de la barre latérale", svg: "<svg/>")] }
        XCTAssertEqual(WebSidebar.entries(panels).map(\.title), rows)
        let raw = String(decoding: try! JSONEncoder().encode(panels), as: UTF8.self)
        XCTAssertEqual(WebSidebar.parse(raw)?.map(\.label), rows)
        XCTAssertTrue(WebSidebar.readScript.contains("panelUnpin"))
    }

    /// iPad in French (13 Dec 2026): "Tâches d'automatisation" was a web panel with no icon.
    /// It is the native Automation tasks page, listed under the app's own English name.
    func testLocalizedAutomationTasksIsNative() {
        XCTAssertEqual(WebSidebar.native("Tâches d'automatisation"), .automation)
        XCTAssertEqual(WebSidebar.native("Tâches d’automatisation"), .automation)
        let e = WebSidebar.entries([WebPanel(label: "Plugins", svg: nil), WebPanel(label: "Tâches d'automatisation", svg: nil)])
        XCTAssertEqual(e.map(\.title), ["Plugins", "Automation tasks"])
        XCTAssertEqual(e.last?.kind, .automation)
        XCTAssertEqual(e.last?.icon, "clock")
        // A web-only panel keeps the web's label.
        XCTAssertEqual(WebSidebar.title("Shortcut Extensions"), "Shortcut Extensions")
    }

    /// dsh draws its product icons as `<use href="#dsw-icon-…">` into a page sprite: the read
    /// scripts inline the symbol, or the icon markup draws nothing outside the page.
    func testReadScriptsInlineSpriteIcons() {
        for js in [WebSidebar.readScript, WebSidebar.moreScript] {
            XCTAssertTrue(js.contains("querySelectorAll('use')"))
            XCTAssertTrue(js.contains("svg: svgOf(b)"))
        }
    }

    func testPhoneListsOnlyNativeScreens() {
        let entries = WebSidebar.entries(Demo.webPanels)
        XCTAssertTrue(entries.contains { !$0.isNative })
        // The iPhone and iPad drop web-only entries: nothing they list opens a web page.
        XCTAssertEqual(NavEntry.shown(entries).map(\.kind), [.plugins, .connectors, .automation, .sparks])
        XCTAssertEqual(NavEntry.shown(WebSidebar.moreEntries([WebPanel(label: "Automation tasks", svg: nil)])).count, 0)
        XCTAssertTrue(NavEntry.shown([NavEntry(kind: .computer, title: "Computer", icon: "desktopcomputer", order: 0)]).first?.isNative == true)
    }
}
