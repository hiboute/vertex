import XCTest
@testable import Harness

final class SubagentsTests: XCTestCase {
    func testCatalogAndRows() {
        let values = Demo.subagentProjections
        let catalog = Subagents.catalog(values[Demo.chatId])
        XCTAssertEqual(catalog.map(\.id), ["sub-1", "sub-2", "sub-3"])
        XCTAssertEqual(catalog[2].mode, "one-shot")
        XCTAssertEqual(catalog[0].title, "Review the status panel")

        let now = Date()
        let r1 = Subagents.row(catalog[0], childValues: values["sub-1"], running: true, title: "Reviewing", now: now)
        XCTAssertTrue(r1.running)
        XCTAssertEqual(r1.status, "running")
        XCTAssertEqual(r1.tokens, 21_300_000)
        XCTAssertEqual(r1.duration ?? 0, 3600 + 426, accuracy: 2)

        let r2 = Subagents.row(catalog[1], childValues: values["sub-2"], running: false, title: nil, now: now)
        XCTAssertTrue(r2.completed)
        XCTAssertEqual(r2.status, "completed")
        XCTAssertEqual(r2.duration, 10_051)
        XCTAssertNil(r2.preview)
    }

    func testEntryParsing() {
        XCTAssertNil(SubagentEntry(["mode": "one-shot"]))
        let e = SubagentEntry(["id": "x", "mode": "external"])!
        XCTAssertFalse(e.canOpen)
        XCTAssertEqual(e.title, "Subagent")
        XCTAssertEqual(SubagentEntry(["id": "y"])?.mode, "unknown")
    }

    func testDurationFrozenWhenNotRunning() {
        let t: JSONValue = ["settledMs": 1000, "active": ["since": 10_000, "through": 13_000]]
        XCTAssertEqual(Subagents.duration(t, running: false, now: Date(timeIntervalSince1970: 100)), 4)
        XCTAssertEqual(Subagents.duration(t, running: true, now: Date(timeIntervalSince1970: 20)), 11)
        XCTAssertNil(Subagents.duration(nil, running: true, now: .now))
    }

    func testFormats() {
        XCTAssertEqual(Subagents.formatTokens(950), "950")
        XCTAssertEqual(Subagents.formatTokens(21_300), "21.3K")
        XCTAssertEqual(Subagents.formatTokens(51_800_000), "51.8M")
        XCTAssertEqual(Subagents.formatTokens(150_000), "150K")
        XCTAssertEqual(Subagents.formatDuration(42), "42s")
        XCTAssertEqual(Subagents.formatDuration(185), "3m 05s")
        XCTAssertEqual(Subagents.formatDuration(4026), "1h 07m 06s")
        XCTAssertEqual(Subagents.formatDuration(86400 * 2 + 3600 * 3), "2d 3h")
        let now = Date()
        XCTAssertEqual(Subagents.age(now.addingTimeInterval(-46 * 60), running: false, now: now), "46m")
        XCTAssertEqual(Subagents.age(nil, running: true, now: now), "now")
    }

    func testLinkAndReadOnly() {
        let link = SubagentLink(parentSessionId: "p", childSessionId: "c", mode: "continuable")
        XCTAssertTrue(link.acceptsMessages)
        XCTAssertEqual(link.address["kind"]?.string, "subagent")
        XCTAssertEqual(link.address["childSessionId"]?.string, "c")
        XCTAssertFalse(SubagentLink(parentSessionId: "p", childSessionId: "c", mode: "one-shot").acceptsMessages)
        XCTAssertFalse(SubagentLink(parentSessionId: "p", childSessionId: "c", mode: "unknown").acceptsMessages)
    }

    func testSpawnFromToolCall() {
        var t = ToolRow(id: "c1", name: "subagent", arguments: ["description": "Review the status panel", "prompt": "..."])
        t.result = #"{"kind":"activation","subagentId":"sub-1"}"#
        XCTAssertEqual(Subagents.spawn(t), Subagents.Spawn(childId: "sub-1", label: "Review the status panel"))
        let catalog = Subagents.catalog(Demo.subagentProjections[Demo.chatId])
        XCTAssertEqual(Subagents.entry(for: Subagents.spawn(t)!, in: catalog)?.id, "sub-1")
        // Still running: no result yet, matched by label.
        let pending = ToolRow(id: "c2", name: "subagent_fork", arguments: ["description": "Write the parser unit tests"])
        XCTAssertEqual(Subagents.entry(for: Subagents.spawn(pending)!, in: catalog)?.id, "sub-2")
        XCTAssertNil(Subagents.spawn(ToolRow(id: "c3", name: "bash", arguments: ["command": "ls"])))
        XCTAssertNil(Subagents.spawn(ToolRow(id: "c4", name: "send_message", arguments: ["description": "x"])))
    }

    func testDrawerHidesSubagentsAndGroupsLooseSessions() {
        let s = SessionSummary(["sessionId": "k", "origin": "subagent", "parentSessionId": "p"])!
        XCTAssertTrue(s.isSubagent)
        XCTAssertEqual(s.parentSessionId, "p")
        XCTAssertFalse(SessionSummary(["sessionId": "m"])!.isSubagent)
    }
}
