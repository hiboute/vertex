import XCTest
@testable import Vertex

final class MacPluginUpdatesTests: XCTestCase {
    func testServerSettingsFollowRoleAndAvailablePlugins() {
        let user = HarnessAccount(["login": "user"])
        let admin = HarnessAccount(["login": "admin", "role": "admin"])
        for section in [MacServerSection.users, .brand, .versions] {
            XCTAssertTrue(section.isOffered(to: admin, hasSetup: false))
            XCTAssertFalse(section.isOffered(to: user, hasSetup: true))
            XCTAssertFalse(section.isOffered(to: nil, hasSetup: true))
        }
        XCTAssertTrue(MacServerSection.setup.isOffered(to: user, hasSetup: true))
        XCTAssertFalse(MacServerSection.setup.isOffered(to: admin, hasSetup: false))
        XCTAssertFalse(MacServerSection.setup.isOffered(to: nil, hasSetup: true))
    }

    private func version(_ text: String, spec: String = "git+https://example.org/p#commit",
                         compatible: Bool = true, exempted: Bool = false, update: Bool = true) -> JSONValue {
        ["version": .string(text), "update": .bool(update), "install": ["spec": .string(spec)],
         "compatibility": ["compatible": .bool(compatible), "exempted": .bool(exempted)]]
    }

    private func entry(_ name: String, plugin: String? = nil, versions: [JSONValue]? = nil, preferred: String = "2.0.0") -> JSONValue {
        ["name": .string(name), "title": ["en": .string(name)], "defaultVersion": .string(preferred),
         "metadata": ["keywords": ["other", .string("vertex-plugin:" + (plugin ?? name))]],
         "installation": ["status": "update-available", "installedVersion": "1.0.0"],
         "versions": .array(versions ?? [version("2.0.0")])]
    }

    func testCompatibilityAndDefaultVersionFollowDiscover() {
        let versions = [version("4.0.0-beta.1"), version("3.0.0", compatible: false), version("2.1.0"), version("2.0.0")]
        XCTAssertEqual(MarketUpdate(entry("p", versions: versions), index: "A")?.to, "2.0.0")
        XCTAssertEqual(MarketUpdate(entry("p", versions: versions, preferred: "3.0.0"), index: "A")?.to, "2.1.0")
        XCTAssertEqual(MarketUpdate(entry("p", versions: versions, preferred: "4.0.0-beta.1"), index: "A")?.to, "4.0.0-beta.1")
        XCTAssertNotNil(MarketUpdate(entry("p", versions: [version("2.0.0", compatible: false, exempted: true)]), index: "A"))
        XCTAssertNil(MarketUpdate(entry("p", versions: [version("2.0.0", spec: ""), version("3.0.0", update: false)]), index: "A"))
    }

    func testMarketPrecedence() {
        let versions = ["1.2.9", "1.2.10-1", "1.2.10-alpha", "1.2.10-alpha.2", "1.2.10-alpha.10", "1.2.10", "1.10.0", "2.0.0"]
        for (low, high) in zip(versions, versions.dropFirst()) {
            XCTAssertTrue(MarketUpdate.newer(high, than: low))
            XCTAssertFalse(MarketUpdate.newer(low, than: high))
        }
        XCTAssertFalse(MarketUpdate.newer("1.0.0+b", than: "1.0.0+a"))
    }

    func testMalformedPaginationCannotProduceAnAllClear() throws {
        for next: JSONValue in [0, 1, .number(1.5), "2", .number(9_007_199_254_740_992)] {
            XCTAssertThrowsError(try PluginMarket.nextOffset(["entries": [], "nextOffset": next], after: 1, pageCount: 1))
        }
        XCTAssertThrowsError(try PluginMarket.nextOffset([:], after: 0, pageCount: 1))
        XCTAssertThrowsError(try PluginMarket.nextOffset(["entries": [], "nextOffset": 9], after: 8, pageCount: 100))
        XCTAssertNil(try PluginMarket.nextOffset(["entries": [], "nextOffset": nil], after: 8, pageCount: 100))
    }

    @MainActor func testAllPagesAndHighestVersionWinWithoutReordering() async {
        let model = MacPluginUpdates()
        var offsets: [Int] = []
        await model.load(fresh: true) { method, args in
            if method == "pluginMarket/listIndexes" { return [["url": "first"], ["url": "bad", "error": "Unavailable"], ["url": "second"]] }
            XCTAssertEqual(method, "pluginMarket/search")
            let n = try XCTUnwrap(args.at("query.offset")?.int)
            offsets.append(n)
            XCTAssertEqual(args.at("query.refresh")?.bool, n == 0 ? true : nil)
            if args["url"]?.string == "second" {
                return ["title": "Second", "entries": [self.entry("p", versions: [self.version("2.10.0", spec: "new#sha")]), self.entry("q")]]
            }
            if n == 0 { return ["entries": [self.entry("p")], "nextOffset": 100] }
            return ["entries": [self.entry("q")]]
        }
        XCTAssertEqual(offsets, [0, 100, 0])
        XCTAssertEqual(model.items.map(\.name), ["p", "q"])
        XCTAssertEqual(model.items.map(\.index), ["Second", "first"])
        XCTAssertEqual(model.items.first?.spec, "new#sha")
        XCTAssertEqual(model.warnings.count, 1)
    }

    @MainActor func testIncompleteIndexDropsPartialAndPreviousResults() async {
        let model = MacPluginUpdates()
        await model.load { method, _ in
            if method == "pluginMarket/listIndexes" { return [["url": "test"]] }
            return ["entries": [self.entry("p")], "nextOffset": 0]
        }
        XCTAssertNotNil(model.error)
        XCTAssertTrue(model.items.isEmpty)
        await model.load { _, _ in [:] }
        XCTAssertNotNil(model.error)
        XCTAssertFalse(model.noIndexes)
    }

    func testOutcomesDoNotAssumeSuccess() {
        XCTAssertThrowsError(try PluginMarket.installResult([:]))
        XCTAssertThrowsError(try PluginMarket.installResult(["application": "unknown"]))
        XCTAssertEqual(try PluginMarket.installResult(["application": "applied"]).application, "applied")
        XCTAssertEqual(try PluginMarket.installResult(["application": "cancelled"]).application, "cancelled")
        XCTAssertEqual(MarketUpdateResult(["step": "install", "result": ["application": "overridden"]]), .updated)
        XCTAssertEqual(MarketUpdateResult(["step": "install", "result": ["application": "restart-required"]]), .restart)
        XCTAssertEqual(MarketUpdateResult(["step": "install", "result": [:]]), .unknown("Incomplete update result."))
        XCTAssertEqual(MarketUpdateResult(["step": "check", "result": ["error": ["diagnostic": "Invalid\nDetails"]]]), .failed("Invalid", restored: false))
        XCTAssertEqual(MarketUpdateResult(["step": "install", "result": ["application": "failed"], "restore": [:]]), .broken(""))
    }

    @MainActor func testFailedDependencySkipsRelatedBundlesAndContinues() async {
        let model = MacPluginUpdates()
        let entries = [entry("artifacts"), entry("coder"), entry("project-A", plugin: "projects"),
                       entry("project-B", plugin: "projects"), entry("runners"), entry("other")]
        await model.load { method, _ in
            if method == "pluginMarket/listIndexes" { return [["url": "test"]] }
            return ["entries": .array(entries)]
        }
        var sent: [String] = [], requests = Set<String>()
        let selected = model.items
        await model.run(selected) { method, args in
            if method == "pluginMarket/listIndexes" { return [] }
            XCTAssertEqual(method, "pluginManager/updateBundle")
            let id = try XCTUnwrap(args.at("options.requestId")?.string)
            XCTAssertTrue(requests.insert(id).inserted)
            model.event("plugin-manager/update-state", ["requestId": "other", "step": "restoring"])
            XCTAssertEqual(model.step, "checking")
            model.event("plugin-manager/update-state", ["requestId": .string(id), "step": "installing"])
            XCTAssertEqual(model.step, "installing")
            XCTAssertEqual(args.at("options.spec")?.string, "git+https://example.org/p#commit")
            XCTAssertEqual(args["version"]?.string, "2.0.0")
            let name = try XCTUnwrap(args["name"]?.string)
            sent.append(name)
            if name == "project-A" {
                return ["step": "install", "result": ["application": "failed", "error": ["code": "refused"]], "restore": ["application": "applied"]]
            }
            return ["step": "install", "result": ["application": "applied"]]
        }
        XCTAssertEqual(sent, ["project-A", "runners", "coder", "other"])
        XCTAssertEqual(model.results["project-A"], .failed("refused", restored: true))
        XCTAssertEqual(model.results["project-B"], .skipped("project-A"))
        XCTAssertEqual(model.results["artifacts"], .skipped("project-A"))
        XCTAssertEqual(model.results["other"], .updated)
        XCTAssertTrue(model.noIndexes)
        await model.run(selected) { _, _ in XCTFail("Should reject a stale confirmation"); return [:] }
    }

    @MainActor func testBrokenRestoreOrMissingAnswerStopsBatch() async {
        for mode in ["broken", "offline", "incomplete"] {
            let model = MacPluginUpdates()
            await model.load { method, _ in
                if method == "pluginMarket/listIndexes" { return [["url": "test"]] }
                return ["entries": [self.entry("a"), self.entry("b")]]
            }
            var calls = 0
            await model.run(model.items) { method, _ in
                if method == "pluginMarket/listIndexes" { return [] }
                calls += 1
                if mode == "offline" { throw HarnessError.offline }
                if mode == "incomplete" { return [:] }
                return ["step": "install", "result": ["application": "cancelled"], "restore": ["application": "failed"]]
            }
            XCTAssertEqual(calls, 1)
            XCTAssertEqual(model.results["b"], .stopped)
            XCTAssertFalse(model.running)
        }
    }
}
