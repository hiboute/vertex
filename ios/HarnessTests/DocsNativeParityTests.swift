import XCTest
@testable import Harness

/// The native Docs editor reads and writes what the web editor of Artifacts 1.1.0 does: tabs,
/// diagrams, placeholders, dates, "@Vertex" lines, "Edit with Vertex", chart data and downloads.
final class DocsNativeParityTests: XCTestCase {
    // MARK: - Tabs

    func testTabsParseTheFirstTabAndTheOthers() {
        let doc: JSONValue = ["format": "vx-doc", "v": 1, "tab": "Plan",
                              "blocks": [["id": "b1", "t": "h2", "html": "Route"]],
                              "tabs": [["id": "t1", "name": "Notes", "blocks": [["id": "b2", "t": "p", "html": "Call after 9"]]],
                                       ["id": "t2", "name": "", "blocks": []],
                                       ["id": "t1", "name": "Again", "blocks": []]]]
        let tabs = DocTab.all(doc)
        XCTAssertEqual(tabs.map(\.id), ["main", "t1", "t2"])
        XCTAssertEqual(tabs.map(\.name), ["Plan", "Notes", "Tab 3"])
        XCTAssertEqual(tabs[1].blocks.map(\.id), ["b2"])
        // A tab without blocks gets an empty paragraph, as the server keeps it.
        XCTAssertEqual(tabs[2].blocks.count, 1)
        XCTAssertEqual(tabs[2].blocks.first?.t, "p")
    }

    func testAnOlderDocHasOneTabNamedTab1() {
        let tabs = DocTab.all(["format": "vx-doc", "v": 1, "blocks": [["id": "b1", "t": "p", "html": "Hello"]]])
        XCTAssertEqual(tabs.count, 1)
        XCTAssertEqual(tabs[0].id, DocTab.main)
        XCTAssertEqual(tabs[0].name, "Tab 1")
    }

    func testTabNamesAreOneLineOf80Characters() {
        XCTAssertEqual(DocTab.clean("  Kerala \n  notes  "), "Kerala notes")
        XCTAssertEqual(DocTab.clean(String(repeating: "a", count: 100)).count, 80)
        XCTAssertTrue(DocTab.newId().hasPrefix("t"))
        XCTAssertEqual(DocTab.newId().count, 9)
    }

    @MainActor
    func testTheEditorAddsRenamesMovesAndDeletesTabs() {
        let model = DocEditorModel(id: "d1", title: "Trip")
        model.tabs = [DocTab(id: DocTab.main, name: "Plan", blocks: [DocBlock(id: "b1", t: "p")])]
        XCTAssertFalse(model.hasTabs)

        let first = model.addTab()
        let second = model.addTab()
        XCTAssertNotNil(first)
        XCTAssertEqual(model.tabs.map(\.name), ["Plan", "Tab 2", "Tab 3"])
        XCTAssertEqual(model.tabId, second)
        XCTAssertEqual(model.blocks.count, 1)

        // The first tab stays first; the others move among themselves.
        XCTAssertFalse(model.canMoveTab(DocTab.main, by: 1))
        XCTAssertFalse(model.canMoveTab(first ?? "", by: -1))
        model.moveTab(second ?? "", by: -1)
        XCTAssertEqual(model.tabs.map(\.name), ["Plan", "Tab 3", "Tab 2"])

        model.renameTab(second ?? "", to: "  Notes ")
        XCTAssertEqual(model.tabs[1].name, "Notes")

        // Deleting the first tab makes the second the first, under the first tab's id.
        model.deleteTab(DocTab.main)
        XCTAssertEqual(model.tabs.map(\.id), [DocTab.main, first ?? ""])
        XCTAssertEqual(model.tabs[0].name, "Notes")
        XCTAssertEqual(model.tabId, DocTab.main)
    }

    @MainActor
    func testBlocksAreTheOpenTabs() {
        let model = DocEditorModel(id: "d1", title: "Trip")
        model.tabs = [DocTab(id: DocTab.main, name: "Plan", blocks: [DocBlock(id: "b1", t: "p")]),
                      DocTab(id: "t1", name: "Notes", blocks: [DocBlock(id: "b2", t: "p"), DocBlock(id: "b3", t: "h2")])]
        XCTAssertEqual(model.blocks.map(\.id), ["b1"])
        model.openTab("t1")
        XCTAssertEqual(model.blocks.map(\.id), ["b2", "b3"])
        model.insert(DocBlock(id: "b4", t: "p"), after: "b3")
        XCTAssertEqual(model.tabs[1].blocks.map(\.id), ["b2", "b3", "b4"])
        XCTAssertEqual(model.tabs[0].blocks.map(\.id), ["b1"])
        XCTAssertEqual(model.allBlocks.map(\.id), ["b1", "b2", "b3", "b4"])
        XCTAssertEqual(model.tab(holding: "b1")?.name, "Plan")
    }

    // MARK: - New blocks

    func testDiagramPendingAndDateBlocksKeepTheirFields() {
        let d = DocBlock(["id": "b1", "t": "diagram", "src": "flowchart LR\n  A --> B"])
        XCTAssertEqual(d?.json["src"]?.string, "flowchart LR\n  A --> B")
        XCTAssertNil(d?.json["html"])

        let p = DocBlock(["id": "b2", "t": "pending", "html": "list two risks"])
        XCTAssertEqual(p?.json["html"]?.string, "list two risks")

        let day = DocBlock(["id": "b3", "t": "date", "value": "2026-12-14"])
        XCTAssertEqual(day?.json["value"]?.string, "2026-12-14")
        XCTAssertTrue(DocBlock.atomicTypes.contains("diagram"))
        XCTAssertTrue(DocBlock.atomicTypes.contains("pending"))
    }

    func testDiagramSizeComesFromTheServersSVG() {
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 487 142\" width=\"487\" role=\"img\"><path stroke-width=\"1.4\"/></svg>"
        XCTAssertEqual(DocDiagram.size(svg), CGSize(width: 487, height: 142))
        XCTAssertEqual(DocDiagram.shownWidth(svg), 487)
        XCTAssertNil(DocDiagram.size("<svg></svg>"))
        XCTAssertTrue(DocDiagram.page(svg).contains(svg))
        XCTAssertTrue(DocDiagram.starter.hasPrefix("flowchart LR"))
    }

    // MARK: - Asking Vertex

    func testAskLinesAreVertexOrClaudeMentionsAtTheStart() {
        XCTAssertEqual(DocAskLine.request("@Vertex list two risks"), "list two risks")
        XCTAssertEqual(DocAskLine.request("  @vertex, write a summary "), "write a summary")
        XCTAssertEqual(DocAskLine.request("@Claude: a title"), "a title")
        XCTAssertEqual(DocAskLine.request("@Vertex"), "")
        XCTAssertNil(DocAskLine.request("@Vertexx do it"))
        XCTAssertNil(DocAskLine.request("Ask @Vertex later"))
        XCTAssertNil(DocAskLine.request(""))
    }

    func testEditWithVertexSendsTheSelectedRange() {
        let target = DocAskTarget(blockId: "b1", lastBlockId: "b1", quote: "Kochi first", partial: true)
        let body = DocEditorModel.askBody(id: "d1", text: "Shorter", target: target, focusedId: "b9", selectedText: "other")
        XCTAssertEqual(body["blockId"]?.string, "b1")
        XCTAssertEqual(body["lastBlockId"]?.string, "b1")
        XCTAssertEqual(body["partial"]?.bool, true)
        XCTAssertEqual(body["quote"]?.string, "Kochi first")
        XCTAssertEqual(target.placeholder, "Edit with Vertex: \"Kochi first\"")

        let plain = DocEditorModel.askBody(id: "d1", text: "Shorter", target: nil, focusedId: "b9", selectedText: "")
        XCTAssertEqual(plain["blockId"]?.string, "b9")
        XCTAssertNil(plain["lastBlockId"])
        XCTAssertNil(plain["quote"])
    }

    func testASelectionIsPartialWhenItIsLessThanItsBlock() {
        var b = DocBlock(id: "b1", t: "p")
        b.html = "Two days in <b>Kerala</b>"
        XCTAssertTrue(DocEditorModel.selectionTarget(block: b, quote: "Kerala").partial)
        XCTAssertFalse(DocEditorModel.selectionTarget(block: b, quote: "Two days in Kerala").partial)
        XCTAssertEqual(DocAskTarget(blockId: "b1", lastBlockId: "b1", quote: "", partial: false).placeholder,
                       "Edit with Vertex: this block")
    }

    @MainActor
    func testAskAtALineTurnsItIntoAPlaceholder() async {
        let model = DocEditorModel(id: "d1", title: "Trip")
        var line = DocBlock(id: "b1", t: "p")
        line.html = "@Vertex list two risks"
        model.tabs = [DocTab(id: DocTab.main, name: "Tab 1", blocks: [line])]
        await model.askAtLine("b1", text: "list two risks")
        XCTAssertEqual(model.blocks.first?.t, "pending")
        XCTAssertEqual(model.blocks.first?.id, "b1")
        XCTAssertEqual(DocHTML.plain(model.blocks.first?.html ?? ""), "list two risks")
    }

    // MARK: - Chart data

    func testChartDataRoundTripsThroughItsRows() {
        var c = DocChart()
        c.title = "Spend"
        c.labels = ["Day 1", "Day 2"]
        c.series = [DocChartSeries(name: "INR", values: [4200, 1.5])]
        XCTAssertEqual(c.csv, ", INR\nDay 1, 4200\nDay 2, 1.5")

        let back = DocChart.fromCSV(", INR, Extra\nDay 1, 4200, 3\nDay 2, 6000\n", base: c)
        XCTAssertEqual(back?.title, "Spend")
        XCTAssertEqual(back?.labels, ["Day 1", "Day 2"])
        XCTAssertEqual(back?.series.map(\.name), ["INR", "Extra"])
        XCTAssertEqual(back?.series.first?.values, [4200, 6000])
        XCTAssertEqual(back?.series.last?.values, [3, 0])
        XCTAssertNil(DocChart.fromCSV(", INR", base: c))
        XCTAssertEqual(DocChart.starter.labels.count, 4)
    }

    // MARK: - Download

    func testDownloadFormatsAndFileNames() {
        XCTAssertEqual(DocExportFormat.allCases.map(\.title), ["Word document (.docx)", "Markdown (.md)", "Print or save as PDF"])
        XCTAssertEqual(DocExportFormat.pdf.serverFormat, "html")
        XCTAssertEqual(DocExportFormat.docx.serverFormat, "docx")
        XCTAssertEqual(DocExportFormat.fileName("Kerala: trip / plan", ext: "docx"), "Kerala trip plan.docx")
        XCTAssertEqual(DocExportFormat.fileName("", ext: "md"), "Untitled document.md")
        XCTAssertEqual(DocExportFormat.fileName("???", ext: "md"), "Document.md")
    }
}
