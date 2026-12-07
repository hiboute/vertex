import XCTest
@testable import Harness

/// Artifacts as Claude's: the viewer's item, and the cards a turn shows from the `artifact` tool.
final class ArtifactsTests: XCTestCase {
    func testItemParsesVersionsAndType() {
        let v: JSONValue = ["id": "a1", "title": "Kerala trip", "type": "markdown", "projectName": "Travel", "version": 2,
                            "versions": [["id": "v1", "number": 1, "label": "", "mime": "text/markdown", "filename": "kerala-trip.md"],
                                         ["id": "v2", "number": 2, "label": "Backwaters on day 2", "mime": "text/markdown", "filename": "kerala-trip.md"]]]
        let info = ArtifactInfo(v)
        XCTAssertEqual(info?.title, "Kerala trip")
        XCTAssertEqual(info?.typeLabel, "Document")
        XCTAssertEqual(info?.version, 2)
        XCTAssertEqual(info?.versions.map(\.label), ["", "Backwaters on day 2"])
    }

    func testTurnCardsKeepTheNewestVersionOfEachArtifact() {
        func call(_ id: String, _ result: String, error: Bool = false) -> ToolRow {
            ToolRow(id: id, name: "artifact", arguments: [:], result: result, isError: error)
        }
        let tools = [
            call("c1", #"{"artifact":{"id":"a1","title":"Kerala trip","type":"markdown","version":1}}"#),
            ToolRow(id: "c2", name: "bash", arguments: [:], result: #"{"artifact":{"id":"x"}}"#),
            call("c3", #"{"artifact":{"id":"a2","title":"Chart","type":"svg","version":1}}"#),
            call("c4", #"{"artifact":{"id":"a1","title":"Kerala trip","type":"markdown","version":2}}"#),
            call("c5", "Artifact not found.", error: true),
        ]
        let cards = ChatArtifact.of(tools)
        XCTAssertEqual(cards.map(\.id), ["a1", "a2"])
        XCTAssertEqual(cards.first?.version, 2)
        XCTAssertEqual(cards.last?.typeLabel, "Image")
    }

    func testPinsAndSharesParse() {
        let pin = ArtifactPin(["id": "a1", "title": "Issue status", "type": "html", "version": 3])
        XCTAssertEqual(pin, ArtifactPin(id: "a1", title: "Issue status", type: "html"))
        XCTAssertNil(ArtifactPin(["title": "no id"]))
        let item = ArtifactInfo(["id": "a1", "title": "Issue status", "projectId": "p1", "versions": []])
        XCTAssertEqual(item?.projectId, "p1")

        let off = ArtifactShare(["access": "private"])
        XCTAssertFalse(off.isLink)
        XCTAssertNil(off.url(login: "acme"))
        let on = ArtifactShare(["access": "link", "token": "AbCdEfGhIjKlMnOpQrStUvWxYz012345"])
        XCTAssertTrue(on.isLink)
        XCTAssertNil(on.url(login: nil), "no link without the login it is made of")
        XCTAssertEqual(on.url(login: "acme")?.path(), "/s/acme/AbCdEfGhIjKlMnOpQrStUvWxYz012345")
    }

    func testPanelTabsKeepThreadsAndContextFirst() {
        XCTAssertEqual(ProjectPanelTab.fixed, [.threads, .context])
        XCTAssertEqual(ProjectPanelTab.artifact("a1").id, "artifact:a1")
        XCTAssertNotEqual(ProjectPanelTab.artifact("a1"), ProjectPanelTab.artifact("a2"))
    }
}
