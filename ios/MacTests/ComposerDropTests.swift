import AppKit
import XCTest
@testable import Vertex

/// Pictures dropped on or pasted into the Mac composer become attachments, not path text.
final class ComposerDropTests: XCTestCase {
    private let shot = "/Users/me/Library/CloudStorage/OneDrive-L'Oréal/8 - Screenshots/Snapzy_2026-12-14_11-12-11_403.png"
    private func exists(_ paths: String...) -> (String) -> Bool { { paths.contains($0) } }

    func testADroppedPathAfterTextBecomesAFile() {
        let r = ComposerDrop.droppedFiles(old: "look at this ", new: "look at this " + shot, exists: exists(shot))
        XCTAssertEqual(r?.text, "look at this ")
        XCTAssertEqual(r?.urls.map(\.path), [shot])
    }

    func testADroppedPathInTheMiddleKeepsTheTextAround() {
        let r = ComposerDrop.droppedFiles(old: "before  after", new: "before \(shot) after", exists: exists(shot))
        XCTAssertEqual(r?.text, "before  after")
    }

    func testSeveralDroppedFilesOnePerLine() {
        let r = ComposerDrop.droppedFiles(old: "", new: "/tmp/a.png\n/tmp/b.pdf", exists: exists("/tmp/a.png", "/tmp/b.pdf"))
        XCTAssertEqual(r?.urls.map(\.path), ["/tmp/a.png", "/tmp/b.pdf"])
        XCTAssertEqual(r?.text, "")
    }

    func testFileURLsAreAcceptedToo() {
        let r = ComposerDrop.droppedFiles(old: "", new: "file:///tmp/a%20b.png", exists: exists("/tmp/a b.png"))
        XCTAssertEqual(r?.urls.map(\.path), ["/tmp/a b.png"])
    }

    func testTypingAndUnknownPathsStayText() {
        XCTAssertNil(ComposerDrop.droppedFiles(old: "/tmp/a.pn", new: "/tmp/a.png", exists: exists("/tmp/a.png")), "one typed character")
        XCTAssertNil(ComposerDrop.droppedFiles(old: "", new: "/etc/missing.png", exists: exists()), "no such file")
        XCTAssertNil(ComposerDrop.droppedFiles(old: "", new: "see /tmp/a.png", exists: exists("/tmp/a.png")), "pasted text that holds a path")
        XCTAssertNil(ComposerDrop.droppedFiles(old: "abc", new: "ab", exists: exists()), "a deletion")
    }

    func testFilesBecomeImagesOrFilesByType() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let png = dir.appendingPathComponent("shot.png"), txt = dir.appendingPathComponent("notes.txt")
        try pngData().write(to: png)
        try Data("hi".utf8).write(to: txt)
        let found = ComposerDrop.attachments(for: [png, txt])
        XCTAssertEqual(found.map(\.name), ["shot.png", "notes.txt"])
        XCTAssertEqual(found.first?.kind, .image(mediaType: "image/png"))
        XCTAssertEqual(found.last?.kind, .file)
    }

    func testPasteTakesAPictureButLeavesText() {
        let board = NSPasteboard(name: .init("vertex-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.setData(pngData(), forType: .png)
        let pic = ComposerDrop.pasted(from: board, index: 2)
        XCTAssertEqual(pic.map(\.name), ["pasted-2.png"])
        XCTAssertEqual(pic.first?.kind, .image(mediaType: "image/png"))

        board.clearContents()
        board.setString("plain words", forType: .string)
        XCTAssertTrue(ComposerDrop.pasted(from: board).isEmpty)
    }

    private func pngData() -> Data {
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8, samplesPerPixel: 4,
                                   hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        return rep.representation(using: .png, properties: [:])!
    }
}
