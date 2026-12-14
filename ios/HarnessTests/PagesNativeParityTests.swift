import XCTest
@testable import Harness

/// The page viewer on par with the web (Artifacts 1.1.0): React and Mermaid types, the Code view's
/// highlighted lines, Changes between versions and the errors a page reports.
final class PagesNativeParityTests: XCTestCase {
    func testReactAndMermaidHaveTheirLabelsAndIcons() {
        let react = ArtifactInfo(["id": "a1", "title": "Budget widget", "type": "react", "versions": []])
        let mermaid = ArtifactInfo(["id": "a2", "title": "Release flow", "type": "mermaid", "versions": []])
        XCTAssertEqual(react?.typeLabel, "Component")
        XCTAssertEqual(mermaid?.typeLabel, "Diagram")
        XCTAssertEqual(ArtifactInfo(["id": "a3", "type": "html"])?.typeLabel, "Page")
        XCTAssertEqual(ArtifactInfo(["id": "a4", "type": "slides"])?.typeLabel, "Slides")

        let card = ChatArtifact(id: "a1", title: "Budget widget", type: "react", version: 2)
        XCTAssertEqual(card.typeLabel, "Component")
        XCTAssertEqual(card.symbol, "atom")
        XCTAssertEqual(ChatArtifact(id: "a2", title: "Flow", type: "mermaid", version: 1).symbol, "point.3.connected.trianglepath.dotted")
        XCTAssertEqual(ChatArtifact(id: "a3", title: "Deck", type: "slides", version: 1).symbol, ArtifactKinds.symbol("slides"))
        XCTAssertTrue(ArtifactKinds.plain.isSuperset(of: ["react", "mermaid", "html", "markdown", "code"]))
        XCTAssertTrue(ArtifactKinds.plain.isDisjoint(with: ArtifactKinds.editable))
    }

    func testFilesListReactAndMermaidByTypeOrMime() {
        func file(_ fields: JSONValue) -> ProjectFile { ProjectFile(fields)! }
        XCTAssertEqual(file(["id": "f", "type": "react", "filename": "w.jsx"]).typeLabel, "Component")
        XCTAssertEqual(file(["id": "f", "type": "react", "filename": "w.jsx"]).category, .pages)
        XCTAssertEqual(file(["id": "f", "type": "mermaid"]).typeLabel, "Diagram")
        XCTAssertEqual(file(["id": "f", "type": "mermaid"]).category, .images)
        // The files list carries the mime type only.
        XCTAssertEqual(file(["id": "f", "mime": "text/jsx", "filename": "w.jsx"]).typeLabel, "Component")
        XCTAssertEqual(file(["id": "f", "mime": "text/vnd.mermaid", "filename": "flow.mmd"]).typeLabel, "Diagram")
        XCTAssertEqual(ArtifactCard.symbol(file(["id": "f", "mime": "text/jsx", "filename": "w.jsx"])), "atom")
        // The others keep their words.
        XCTAssertEqual(file(["id": "f", "type": "markdown", "filename": "plan.md"]).typeLabel, "Doc")
        XCTAssertEqual(file(["id": "f", "type": "html"]).typeLabel, "Page")
    }

    func testSourceLinesDecodeWithTheirColours() {
        let v: JSONValue = ["language": "swift", "characters": 31, "version": 2,
                            "lines": [[["k", "let"], ["", " x = "], ["n", "1"]], [], [["c", "// done"]]]]
        let s = ArtifactSourceText(v)
        XCTAssertEqual(s.language, "swift")
        XCTAssertEqual(s.lines.count, 3)
        XCTAssertEqual(s.lines[0].map(\.kind), ["k", "", "n"])
        XCTAssertEqual(s.text, "let x = 1\n\n// done")
        XCTAssertFalse(s.binary)
        XCTAssertTrue(ArtifactSourceText(["language": "", "lines": [], "binary": true]).binary)
        XCTAssertNotNil(ArtifactHighlight.color("k"))
        XCTAssertNil(ArtifactHighlight.color(""))
    }

    func testPlainSourceSplitsAsTheServer() {
        let s = ArtifactSourceText.plain("a\r\nb\n\nc\n")
        XCTAssertEqual(s.lines.count, 4, "a final newline ends the last line")
        XCTAssertEqual(s.text, "a\nb\n\nc")
        XCTAssertEqual(ArtifactSourceText.plain("").lines.count, 1)
    }

    func testDiffNumbersEachLineInItsVersion() {
        let v: JSONValue = ["from": 1, "to": 3, "added": 2, "removed": 1,
                            "hunks": [["oldStart": 4, "newStart": 4,
                                       "lines": [["=", "keep"], ["-", "old"], ["+", "new"], ["+", "more"], ["=", "end"]]]]]
        let d = ArtifactTextDiff(v)
        XCTAssertEqual(d.from, 1)
        XCTAssertEqual(d.to, 3)
        XCTAssertEqual(d.added, 2)
        XCTAssertEqual(d.removed, 1)
        let lines = d.hunks[0].lines
        XCTAssertEqual(lines.map(\.op), [.same, .removed, .added, .added, .same])
        XCTAssertEqual(lines.map(\.old), [4, 5, nil, nil, 6])
        XCTAssertEqual(lines.map(\.new), [4, nil, 5, 6, 7])
        XCTAssertTrue(ArtifactTextDiff(["from": 1, "to": 2, "binary": true, "hunks": []]).binary)
    }

    func testPageErrorsDecodeOnceEach() {
        XCTAssertNil(ArtifactPageError(["vxPage": 1, "type": "svg", "id": "s1"]))
        let e = ArtifactPageError(["vxPage": 1, "type": "error", "message": "TypeError: boom", "where": "line 3:7", "kind": "error"])
        XCTAssertEqual(e?.message, "TypeError: boom")
        XCTAssertEqual(e?.location, "line 3:7")
        XCTAssertEqual(ArtifactPageError(["type": "error", "message": "Could not load x.js", "kind": "load"])?.kind, "load")
        XCTAssertEqual(ArtifactPageError(["type": "error", "message": "m", "kind": "odd"])?.kind, "error")
    }

    @MainActor
    func testPageBridgeKeepsEachMessageOnceAndShowsTheFirstRealError() {
        let page = ArtifactPageBridge()
        page.add(ArtifactPageError(message: "Could not load chart.js", kind: "load"))
        page.add(ArtifactPageError(message: "TypeError: boom"))
        page.add(ArtifactPageError(message: "TypeError: boom"))
        XCTAssertEqual(page.errors.count, 2)
        XCTAssertEqual(page.firstError?.message, "TypeError: boom")
        for k in 0..<10 { page.add(ArtifactPageError(message: "e\(k)")) }
        XCTAssertEqual(page.errors.count, 8)
        page.reset()
        XCTAssertNil(page.firstError)
    }

    func testDownloadLabelsFollowTheWeb() {
        XCTAssertEqual(ArtifactKinds.sourceLabel("react"), "Component source")
        XCTAssertEqual(ArtifactKinds.sourceLabel("mermaid"), "Mermaid source")
        XCTAssertEqual(ArtifactKinds.sourceLabel("markdown"), "Markdown file")
        XCTAssertEqual(ArtifactKinds.sourceLabel("file"), "File")
        XCTAssertEqual(ArtifactKinds.plainType(mime: "text/jsx"), "react")
        XCTAssertEqual(ArtifactKinds.plainType(mime: "text/vnd.mermaid"), "mermaid")
        XCTAssertNil(ArtifactKinds.plainType(mime: "text/plain"))
    }
}
