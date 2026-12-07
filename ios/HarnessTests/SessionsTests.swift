import XCTest
@testable import Harness

final class SessionsTests: XCTestCase {
    private func ws(_ id: String, _ title: String) -> JSONValue {
        ["workspaceId": .string(id), "path": .string("/w/\(id)"), "title": .string(title), "sessionIds": []]
    }

    func testWorkspaceFeedBaselineAndIncrements() {
        var f = WorkspaceFeed()
        f.apply(["type": "baseline", "value": [
            "items": [ws("a", "A"), ws("b", "B")],
            "archivedSessionIds": ["s1"], "pinnedSessionIds": ["s3", "s2"],
        ]])
        XCTAssertEqual(f.workspaces.map(\.id), ["a", "b"])
        XCTAssertEqual(f.pinnedIds, ["s3", "s2"])
        XCTAssertEqual(f.archived, ["s1"])

        f.apply(["type": "upsert", "workspace": ws("b", "Bee")])
        XCTAssertEqual(f.workspaces.last?.title, "Bee")
        f.apply(["type": "upsert", "workspace": ws("c", "C")])
        f.apply(["type": "order", "workspaceIds": ["c", "a", "b"]])
        XCTAssertEqual(f.workspaces.map(\.id), ["c", "a", "b"])
        f.apply(["type": "remove", "workspaceId": "a"])
        XCTAssertEqual(f.workspaces.map(\.id), ["c", "b"])
        f.apply(["type": "pinned", "pinnedSessionIds": ["s9"]])
        XCTAssertEqual(f.pinnedIds, ["s9"])
        f.apply(["type": "archived", "archivedSessionIds": []])
        XCTAssertTrue(f.archived.isEmpty)
    }

    func testWorkspaceFeedReplaceSupersedesEverything() {
        var f = WorkspaceFeed()
        f.apply(["type": "baseline", "value": ["items": [ws("a", "A")], "archivedSessionIds": ["x"], "pinnedSessionIds": ["y"]]])
        f.apply(["type": "replace", "value": ["items": [ws("z", "Z")], "archivedSessionIds": [], "pinnedSessionIds": []]])
        XCTAssertEqual(f.workspaces.map(\.id), ["z"])
        XCTAssertTrue(f.archived.isEmpty)
        XCTAssertTrue(f.pinnedIds.isEmpty)
    }

    func testOrderKeepsUnnamedWorkspacesAtTheEnd() {
        var f = WorkspaceFeed()
        f.apply(["type": "baseline", "value": ["items": [ws("a", "A"), ws("b", "B"), ws("c", "C")]]])
        f.apply(["type": "order", "workspaceIds": ["b"]])
        XCTAssertEqual(f.workspaces.map(\.id), ["b", "a", "c"])
    }

    func testSearchHits() {
        let r = SearchHit.parse(["items": [["sessionId": "s1", "snippet": "…deploy the gate…"], ["snippet": "orphan"]], "hasMore": true])
        XCTAssertEqual(r.hits, [SearchHit(id: "s1", snippet: "…deploy the gate…")])
        XCTAssertTrue(r.hasMore)
    }

    func testMoveBecomesInsertBefore() {
        let ids = ["a", "b", "c"]
        XCTAssertNil(WorkspaceFeed.insertBefore(ids, from: 1, to: 1))
        XCTAssertNil(WorkspaceFeed.insertBefore(ids, from: 1, to: 2))
        XCTAssertEqual(WorkspaceFeed.insertBefore(ids, from: 2, to: 0)?.before, "a")
        let end = WorkspaceFeed.insertBefore(ids, from: 0, to: 3)
        XCTAssertEqual(end?.id, "a")
        XCTAssertNil(end?.before)
    }

    func testTitlesLoseMarkdown() {
        XCTAssertEqual(PlainText.strip("Here is **markdown** with `code`:"), "Here is markdown with code:")
        XCTAssertEqual(PlainText.strip("# Fix the _gate_ [docs](http://x)"), "Fix the gate docs")
        XCTAssertEqual(PlainText.strip("snake_case_name stays"), "snake_case_name stays")
        XCTAssertEqual(SessionSummary(["sessionId": "s", "projections": ["values": ["title": "**Bold**"]]])?.displayTitle, "Bold")
    }
}
