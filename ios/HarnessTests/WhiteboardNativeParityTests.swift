import XCTest
@testable import Harness

/// The Whiteboard features of Artifacts 1.1.0 on iPhone, iPad and Mac: the new item fields, pages,
/// the agent's claim, colours, arrow routes, shapes and tables, against the server's own numbers
/// (artifacts/kinds/whiteboard.js).
final class WhiteboardNativeParityTests: XCTestCase {
    private func item(_ v: JSONValue) -> WBItem {
        guard let it = WBItem(v) else { XCTFail("not an item"); return WBItem(id: "x", kind: "sticky") }
        return it
    }

    func testDecodesTheNewFieldsAndWritesThemBack() {
        let it = item(["id": "a", "kind": "rect", "x": 10, "y": 20, "w": 200, "h": 100, "text": "API", "color": "#3b6fd8",
                       "shape": "hexagon", "hollow": true, "align": "left", "size": 24, "votes": ["Ana", "Bo"], "locked": true, "page": "p2"])
        XCTAssertEqual(it.shape, "hexagon")
        XCTAssertTrue(it.hollow)
        XCTAssertEqual(it.alignment, "left")
        XCTAssertEqual(it.fontSize, 24)
        XCTAssertEqual(it.votes, ["Ana", "Bo"])
        XCTAssertTrue(it.locked)
        XCTAssertEqual(it.page, "p2")
        XCTAssertEqual(it.shapeName, "hexagon")
        let back = it.json
        XCTAssertEqual(back["shape"]?.string, "hexagon")
        XCTAssertEqual(back["hollow"]?.bool, true)
        XCTAssertEqual(back["votes"]?.array?.count, 2)
        XCTAssertEqual(back["page"]?.string, "p2")
    }

    func testAnOlderServerStillDecodes() {
        let it = item(["id": "s", "kind": "sticky", "x": 0, "y": 0, "w": 200, "h": 200, "text": "Idea", "color": "yellow"])
        XCTAssertNil(it.size)
        XCTAssertEqual(it.fontSize, 16)
        XCTAssertNil(it.page)
        XCTAssertFalse(it.locked)
        XCTAssertNil(it.json["votes"])
        XCTAssertNil(it.json["page"])
    }

    func testKeepsFieldsItDoesNotKnowAndDropsClearedOnes() {
        var it = item(["id": "a", "kind": "rect", "x": 0, "y": 0, "w": 100, "h": 50, "shape": "cloud", "future": "kept", "locked": true])
        it.shape = nil
        it.locked = false
        let back = it.json
        XCTAssertEqual(back["future"]?.string, "kept")
        XCTAssertNil(back["shape"])
        XCTAssertNil(back["locked"])
    }

    func testArrowFields() {
        let it = item(["id": "r", "kind": "arrow", "from": "a", "to": ["x": 5, "y": 6], "route": "elbow", "head": "both", "dash": true, "fromSide": "bottom"])
        XCTAssertEqual(it.route, "elbow")
        XCTAssertEqual(it.head, "both")
        XCTAssertTrue(it.dash)
        XCTAssertEqual(it.fromSide, "bottom")
        XCTAssertNil(it.toSide)
        let back = it.json
        XCTAssertEqual(back["route"]?.string, "elbow")
        XCTAssertNil(back["x"])
    }

    func testTablesAndEmbeds() {
        let t = item(["id": "t", "kind": "table", "x": 0, "y": 0, "w": 280, "h": 112,
                      "rows": [["Option", "Cost"], ["Stripe", "Low but quite a long cell that wraps"]], "cols": [140, 140], "fills": ["1,1": "green"]])
        XCTAssertEqual(t.rows.count, 2)
        XCTAssertEqual(t.fills["1,1"], "green")
        XCTAssertEqual(WBTable.rowHeights(t), [37, 75])
        XCTAssertEqual(WBTable.cell(t, at: CGPoint(x: 150, y: 40)), WBCellRef(id: "t", r: 1, c: 1))
        XCTAssertNil(WBTable.cell(t, at: CGPoint(x: 400, y: 10)))
        let e = item(["id": "e", "kind": "embed", "x": 0, "y": 0, "w": 420, "h": 320, "html": "<p>Hi</p>", "state": ["n": 2]])
        XCTAssertEqual(e.html, "<p>Hi</p>")
        XCTAssertEqual(e.state?["n"]?.double, 2)
        XCTAssertFalse(e.hasText)
    }

    func testANewTableTakesTheSizeOfItsCells() {
        let t = WBItem(id: "t", kind: "table")
        XCTAssertEqual(t.rows.count, 3)
        XCTAssertEqual(t.w, 420)
        XCTAssertEqual(t.h, WBTable.rowHeights(t).reduce(0, +))
    }

    func testTableRowsAndColumnsCarryTheirColours() {
        var t = WBItem(id: "t", kind: "table")
        t.fills = ["1,1": "red", "2,2": "blue"]
        WBTable.edit(&t, "row+", at: WBCellRef(id: "t", r: 0, c: 0))
        XCTAssertEqual(t.rows.count, 4)
        XCTAssertEqual(t.fills["2,1"], "red")
        XCTAssertEqual(t.fills["3,2"], "blue")
        WBTable.edit(&t, "col-", at: WBCellRef(id: "t", r: 0, c: 1))
        XCTAssertEqual(t.cols.count, 2)
        XCTAssertNil(t.fills["2,1"])
        XCTAssertEqual(t.fills["3,1"], "blue")
        XCTAssertEqual(t.w, 280)
    }

    func testCustomColoursAsOnTheServer() {
        XCTAssertEqual(WBPalette.hex("#3b6fd8"), 0x3B6FD8)
        XCTAssertNil(WBPalette.hex("#+12345"))
        XCTAssertNil(WBPalette.hex("blue"))
        // A dark colour: its own line and text, white words on it.
        XCTAssertEqual(WBPalette.lineValue("#3b6fd8"), 0x3B6FD8)
        XCTAssertEqual(WBPalette.inkValue("#3b6fd8"), 0xFFFFFF)
        // A light one: darker line and text.
        XCTAssertEqual(WBPalette.hexString(WBPalette.lineValue("#ffe08a")), "#a6925a")
        XCTAssertEqual(WBPalette.hexString(WBPalette.textValue("#ffe08a")), "#73653e")
        XCTAssertEqual(WBPalette.inkValue("yellow"), 0x1F1F1F)
        XCTAssertTrue(WBPalette.isColor("teal"))
        XCTAssertEqual(WBPalette.hexString(0x0000FF), "#0000ff")
    }

    func testPages() {
        XCTAssertEqual(WBPage.list(["format": "vx-board", "v": 1, "items": []]), [WBPage(id: "p1", name: "Page 1")])
        let list = WBPage.list(["pages": [["id": "p1", "name": "Flow"], ["id": "p3", "name": ""], ["id": "p1", "name": "Again"]]])
        XCTAssertEqual(list, [WBPage(id: "p1", name: "Flow"), WBPage(id: "p3", name: "Page 2")])
        XCTAssertEqual(WBPage.freeId(list), "p4")
        XCTAssertEqual(WBPage.freeId([WBPage(id: "p1", name: "A")]), "p2")
    }

    func testTheAgentsClaim() {
        XCTAssertNil(WBClaim(.null))
        XCTAssertNil(WBClaim(nil))
        let box = WBClaim(["box": ["x": -300, "y": 620, "w": 700, "h": 240], "ids": [], "page": "p1", "text": "Adding the risks"])
        XCTAssertEqual(box?.label, "Vertex: Adding the risks")
        XCTAssertEqual(box?.frame([:]), CGRect(x: -312, y: 608, width: 724, height: 264))
        let items = WBClaim(["box": .null, "ids": ["a"], "page": "p1", "text": ""])
        let a = item(["id": "a", "kind": "sticky", "x": 0, "y": 0, "w": 200, "h": 200])
        XCTAssertEqual(items?.label, "Vertex is working here")
        XCTAssertEqual(items?.frame(["a": a]), CGRect(x: -12, y: -12, width: 224, height: 224))
    }

    private var boxes: [String: WBItem] {
        ["a": item(["id": "a", "kind": "rect", "x": 0, "y": 0, "w": 100, "h": 50]),
         "b": item(["id": "b", "kind": "rect", "x": 300, "y": 200, "w": 100, "h": 50])]
    }

    func testArrowRoutesAsTheServer() {
        let map = boxes
        var arrow = item(["id": "r", "kind": "arrow", "from": "a", "to": "b"])
        XCTAssertEqual(WBGeometry.route(arrow, map).pts, [CGPoint(x: 87.5, y: 50), CGPoint(x: 312.5, y: 200)])
        arrow.route = "elbow"
        let elbow = WBGeometry.route(arrow, map)
        XCTAssertEqual(elbow.pts, [CGPoint(x: 100, y: 25), CGPoint(x: 200, y: 25), CGPoint(x: 200, y: 225), CGPoint(x: 300, y: 225)])
        XCTAssertEqual(elbow.middle, CGPoint(x: 200, y: 125))
        arrow.route = "curve"
        let curve = WBGeometry.route(arrow, map)
        XCTAssertEqual(curve.pts, [CGPoint(x: 100, y: 25), CGPoint(x: 300, y: 225)])
        XCTAssertEqual(curve.c1, CGPoint(x: 213.1, y: 25))
        XCTAssertEqual(curve.c2, CGPoint(x: 186.9, y: 225))
        arrow.route = "elbow"
        arrow.fromSide = "bottom"
        arrow.toSide = "left"
        XCTAssertEqual(WBGeometry.route(arrow, map).pts, [CGPoint(x: 50, y: 50), CGPoint(x: 50, y: 225), CGPoint(x: 300, y: 225)])
    }

    func testFacingSidesAndHeads() {
        let (f, t) = WBGeometry.facingSides(CGRect(x: 0, y: 0, width: 100, height: 50), CGRect(x: 300, y: 200, width: 100, height: 50))
        XCTAssertEqual(f, "right")
        XCTAssertEqual(t, "left")
        let (f2, t2) = WBGeometry.facingSides(CGRect(x: 0, y: 0, width: 100, height: 50), CGRect(x: 0, y: 300, width: 100, height: 50))
        XCTAssertEqual(f2, "bottom")
        XCTAssertEqual(t2, "top")
        let r = WBRoute(pts: [CGPoint(x: 0, y: 0), CGPoint(x: 100, y: 0)])
        XCTAssertEqual(r.heads(nil).count, 1)
        XCTAssertEqual(r.heads(nil).first?.tip, CGPoint(x: 100, y: 0))
        XCTAssertEqual(r.heads("both").count, 2)
        XCTAssertEqual(r.heads("start").first?.tip, CGPoint(x: 0, y: 0))
        XCTAssertTrue(r.heads("none").isEmpty)
    }

    func testWordsAndTheirLines() {
        XCTAssertEqual(WBText.lines("hello world", width: 100, fontSize: 10), 1)
        XCTAssertEqual(WBText.lines("the quick brown fox jumps over the lazy dog", width: 100, fontSize: 10), 3)
        XCTAssertEqual(WBText.lines("**bold** words\n\nmore", width: 200, fontSize: 15), 3)
        XCTAssertEqual(WBText.stripMarks("**b** *i* `c` [l](https://x.y) ***bi***"), "b i c l bi")
        XCTAssertEqual(String(WBText.attributed("- one").characters), "\u{2022} one")
    }

    func testShapesKeepTheirWordsInside() {
        var hex = item(["id": "h", "kind": "rect", "x": 0, "y": 0, "w": 200, "h": 100, "shape": "hexagon"])
        XCTAssertEqual(WBGeometry.textArea(hex), CGRect(x: 18, y: 0, width: 164, height: 100))
        hex.text = String(repeating: "word ", count: 60)
        XCTAssertGreaterThan(WBGeometry.neededHeight(hex), 100)
        let cloud = WBShapePath(shape: "cloud").path(in: CGRect(x: 0, y: 0, width: 100, height: 60))
        XCTAssertFalse(cloud.isEmpty)
        let end = WBShapePath.arcPoints(from: (22, 58), to: (14, 32), radius: 14).last
        XCTAssertEqual(end?.0, 14)
        XCTAssertEqual(end?.1, 32)
    }
}
