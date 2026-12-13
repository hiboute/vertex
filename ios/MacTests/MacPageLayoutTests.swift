import SwiftUI
import XCTest
@testable import Vertex

final class MacPageLayoutTests: XCTestCase {
    func testPluginsAtWebReferenceSize() {
        XCTAssertEqual(MacChrome.sidebarWidth, 278)
        let metrics = MacPageMetrics(.plugins, available: 2556 - MacChrome.sidebarWidth)
        XCTAssertEqual(metrics.contentWidth, 960)
        XCTAssertEqual(MacChrome.sidebarWidth + (metrics.available - metrics.contentWidth) / 2, 937)
        XCTAssertEqual(metrics.heading, 28)
    }

    func testAllPagesFitAtTheMinimumSizeAndRespectTheirPluginWidths() {
        for page in RootView.Sheet.allCases {
            let metrics = MacPageMetrics(page, available: 860 - MacChrome.sidebarRange.upperBound)
            XCTAssertGreaterThanOrEqual(metrics.contentWidth, 420, page.rawValue)
            XCTAssertLessThanOrEqual(metrics.contentWidth + 2 * metrics.gutter, 480, page.rawValue)
        }
        XCTAssertEqual(MacPageMetrics(.projects, available: 2000).contentWidth, 1016)
        XCTAssertEqual(MacPageMetrics(.artifacts, available: 2000).contentWidth, 1032)
        XCTAssertEqual(MacPageMetrics(.train, available: 2000).contentWidth, 1084)
        XCTAssertEqual(MacPageMetrics(.sparks, available: 2000).contentWidth, 1384)
    }

    func testProjectLinksOnlyOnceAndServerIconsAndOrderPreserved() {
        let tasks = NavEntry(kind: .automation, title: "Automation tasks", icon: "clock", order: 1)
        let projects = NavEntry(kind: .projects, title: "Projects", icon: "folder", order: 2, svg: "<svg/>")
        let rows = [tasks, projects]
        let chat = MacChrome.footerEntries(rows, inChat: true, projects: true, artifacts: true)
        XCTAssertEqual(chat.map(\.kind), [.projects, .artifacts, .automation])
        XCTAssertEqual(chat.first?.svg, projects.svg)
        XCTAssertEqual(MacChrome.footerEntries(rows, inChat: false, projects: true, artifacts: true), rows)
        XCTAssertEqual(MacChrome.footerEntries(rows, inChat: true, projects: false, artifacts: false), [tasks])
    }

    func testPluginTabsFollowInventoryEvenWithoutTheMarket() throws {
        let inv: JSONValue = ["entries": [
            ["enabled": true, "moduleName": "@local/vertex-skills"],
            ["enabled": true, "moduleName": "@local/mcp-connectors", "fiberPhase": "failed"]]]
        let page = PluginsPage(bundles: [], servedNamespaces: [])
        XCTAssertEqual(page.tabs(activeModules: NavEntry.activeModules(inv)).map(\.0), ["installed", "skills"])
        let market = try XCTUnwrap(PluginBundle(["name": .string(PluginsPage.marketBundle), "enabled": true, "official": true]))
        let full = PluginsPage(bundles: [market], servedNamespaces: ["web"])
        XCTAssertEqual(full.tabs(activeModules: ["@local/vertex-skills", "@local/mcp-connectors"]).map(\.0),
                       ["installed", "discover", "updates", "skills", "connectors"])
        XCTAssertEqual(full.builtIn.first?.title, "Web search and fetch")
    }

    func testWebBundleOrderHiddenBundlesAndEnabledExtras() {
        let page = PluginsPage(bundles: Demo.desktopBundles.compactMap(PluginBundle.init).reversed(), servedNamespaces: [])
        XCTAssertEqual(page.experimental.prefix(4).map(\.name), PluginsPage.mainExperimental)
        XCTAssertTrue(page.experimental.allSatisfy(\.isExperimental))
        XCTAssertFalse(page.experimental.contains { $0.title == "Developer tools" })
        XCTAssertTrue(page.experimentalAll.contains { $0.title == "Developer tools" })
        XCTAssertEqual(page.experimental.last?.title, "Session auto-resume")
        let hidden = PluginsPage.hiddenBundles.compactMap { PluginBundle(["name": .string($0), "official": true, "enabled": true]) }
        XCTAssertTrue(PluginsPage(bundles: hidden, servedNamespaces: []).experimentalAll.isEmpty)
    }

    func testBundleSettingsUseTheServedEntryID() throws {
        let bundle = try XCTUnwrap(PluginBundle(["name": "@local/voice-studio",
                                               "rows": [["entryId": "vertex-voice-studio"], ["rowId": "inactive"]]]))
        XCTAssertEqual(bundle.entryIDs, ["vertex-voice-studio"])
    }

    func testMarketplaceOfferUsesItsSourceAndVersion() throws {
        let data: JSONValue = ["marketplaces": [["url": "example", "ref": "v2", "items": [
            ["id": "read", "title": "Read", "installed": "read", "update": true], ["title": "Incomplete"]]]]]
        let offers = MacSkillsView.Offer.parse(data)
        XCTAssertEqual(offers.count, 1)
        let offer = try XCTUnwrap(offers.first)
        XCTAssertTrue(offer.update && offer.installed)
        XCTAssertEqual(offer.installRequest, ["id": "read", "marketplace": "example", "ref": "v2"])
    }

    func testSkillFiltersRespectCurrentStateAndDescription() throws {
        let skill = try XCTUnwrap(MacSkillsView.Skill(["name": "demo", "description": "Review documents", "enabled": true]))
        XCTAssertTrue(skill.matches("DOCUMENT", "on"))
        XCTAssertFalse(skill.matches("demo", "off"))
        XCTAssertTrue(skill.matches("", "all"))
    }
}
