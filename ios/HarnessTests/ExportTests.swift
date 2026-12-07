import XCTest
@testable import Harness

final class ExportTests: XCTestCase {
    func testSlugAndArchiveName() {
        XCTAssertEqual(SessionExport.slug("Fix the gate: 403s!"), "fix-the-gate-403s")
        XCTAssertEqual(SessionExport.slug("…"), "session")
        XCTAssertEqual(SessionExport.archiveName(title: "Deploy", sessionId: "0123456789abcdef"), "deploy-01234567.zip")
    }

    func testMarkdown() {
        var g = ActivityGroup()
        g.tools = [ToolRow(id: "c", name: "bash", arguments: ["command": "npm test"], result: "ok", detail: "exit code: 1")]
        let md = SessionExport.markdown(title: "T", items: [
            .user(id: "u", text: "hi\nthere", images: [UserImage(attachmentId: "a")]),
            .activity(id: "a", g),
            .text(id: "t", markdown: "**done**"),
            .notice(id: "n", text: "Stopped", isError: false),
        ])
        XCTAssertTrue(md.hasPrefix("# T\n"))
        XCTAssertTrue(md.contains("> hi\n> there\n"))
        XCTAssertTrue(md.contains("_1 image attached_"))
        XCTAssertTrue(md.contains("- `bash` npm test (exit 1)"))
        XCTAssertTrue(md.contains("## Agent\n\n**done**"))
        XCTAssertTrue(md.contains("_Stopped_"))
    }
}
