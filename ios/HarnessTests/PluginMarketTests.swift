import XCTest
@testable import Harness

/// Discover (PluginMarket): reading dsh's `pluginMarket` answers and the install call they lead to.
final class PluginMarketTests: XCTestCase {
    private func json(_ s: String) throws -> JSONValue { try JSONValue.parse(Data(s.utf8)) }

    func testIndexesKeepTheirOrderTitleAndError() throws {
        let v = try json(#"[{"url":"git+https://github.com/o/r.git?path=index.json&ref=market","title":{"en":"Vertex"}},{"url":"https://x.test/i.json","error":"404"}]"#)
        let list = PluginMarket.Index.parse(v)
        XCTAssertEqual(list.map(\.label), ["Vertex", "x.test/i.json"])
        XCTAssertEqual(list[1].error, "404")
    }

    func testAnEntryOffersItsDefaultVersion() throws {
        let v = try json(#"""
        {"entries":[{"name":"@local/artifacts","title":"Artifacts","description":{"en":"Pages"},"author":"Vertex",
          "icon":"data:image/svg+xml;base64,AA==","defaultVersion":"1.0.1","installation":{"status":"not-installed"},
          "versions":[{"version":"1.1.0","install":{"spec":"git+x#b"},"compatibility":{"compatible":false,"runtimeVersion":"0.2.3","requirements":{},"exempted":false}},
                      {"version":"1.0.1","install":{"spec":"git+x#a","registry":"https://r.test"},"compatibility":{"compatible":true}}]},
         {"name":"@local/chat-mode","installation":{"status":"installed","installedVersion":"1.0.1"},"versions":[]}]}
        """#)
        let e = PluginMarket.entries(v)
        XCTAssertEqual(e.count, 2)
        XCTAssertEqual(e[0].title, "Artifacts")
        XCTAssertEqual(e[0].summary, "Pages")
        XCTAssertEqual(e[0].version, "1.0.1")
        XCTAssertEqual(e[0].spec, "git+x#a")
        XCTAssertTrue(e[0].installable)
        XCTAssertFalse(e[0].isInstalled)
        // No title: the package name; no version: nothing to install.
        XCTAssertEqual(e[1].title, "@local/chat-mode")
        XCTAssertTrue(e[1].isInstalled)
        XCTAssertFalse(e[1].installable)
    }

    func testAnIncompatibleVersionIsNotOfferedUnlessExempted() throws {
        let entry = { (exempted: Bool) in
            try self.json(#"{"name":"p","versions":[{"version":"1.0.0","install":{"spec":"s"},"compatibility":{"compatible":false,"runtimeVersion":"0.2.3","requirements":{},"exempted":\#(exempted)}}]}"#)
        }
        XCTAssertFalse(PluginMarket.Entry.parse(try entry(false))!.installable)
        XCTAssertTrue(PluginMarket.Entry.parse(try entry(true))!.installable)
    }

    func testSearchAndInstallArguments() throws {
        let all = PluginMarket.searchArgs(url: "u", text: "  ")
        XCTAssertEqual(all.at("query.sort.kind")?.string, "index")
        XCTAssertNil(all.at("query.text"))
        let some = PluginMarket.searchArgs(url: "u", text: "art")
        XCTAssertEqual(some.at("query.sort.kind")?.string, "relevance")
        XCTAssertEqual(some.at("query.text")?.string, "art")
        XCTAssertEqual(some["url"]?.string, "u")

        var e = PluginMarket.Entry(name: "p", title: "P", status: "not-installed", spec: "git+x#a", registry: "https://r.test", installable: true)
        let args = try XCTUnwrap(PluginMarket.installArgs(e, requestId: "r1"))
        XCTAssertEqual(args["spec"]?.string, "git+x#a")
        XCTAssertEqual(args.at("options.enabled")?.bool, true)
        XCTAssertEqual(args.at("options.requestId")?.string, "r1")
        XCTAssertEqual(args.at("options.registry")?.string, "https://r.test")
        e.spec = nil
        XCTAssertNil(PluginMarket.installArgs(e))
    }
}
