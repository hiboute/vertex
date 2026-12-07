import XCTest
@testable import Harness

final class FilesTests: XCTestCase {
    func testListingSortsDirectoriesFirstAndJoinsPaths() {
        let v: JSONValue = ["path": "/w", "truncated": true, "entries": [
            ["name": "b.swift", "type": "file", "size": 12],
            ["name": "Sources", "type": "directory"],
            ["name": "a.md", "type": "file"],
        ]]
        let r = FileEntry.parseListing(v, parent: "/w")
        XCTAssertEqual(r.entries.map(\.name), ["Sources", "a.md", "b.swift"])
        XCTAssertEqual(r.entries.first?.path, "/w/Sources")
        XCTAssertEqual(r.entries.last?.size, 12)
        XCTAssertTrue(r.truncated)
    }

    func testDisplayPath() {
        XCTAssertEqual(FilePaths.display("/w/app/main.swift", root: "/w/app"), "main.swift")
        XCTAssertEqual(FilePaths.display("/etc/hosts", root: "/w/app"), "/etc/hosts")
        XCTAssertEqual(FilePaths.join("/w/", "x"), "/w/x")
    }

    func testUnifiedDiffKeepsContextAndCounts() {
        let old = (1...10).map { "line \($0)" }.joined(separator: "\n")
        var lines = (1...10).map { "line \($0)" }
        lines[4] = "line five"
        lines.insert("inserted", at: 8)
        let d = UnifiedDiff(old: old, new: lines.joined(separator: "\n"), context: 1)
        XCTAssertEqual(d.added, 2)
        XCTAssertEqual(d.removed, 1)
        XCTAssertEqual(d.lines.first?.kind, .hunk)
        XCTAssertTrue(d.lines.contains { $0.kind == .removed && $0.text == "line 5" && $0.oldNumber == 5 })
        XCTAssertTrue(d.lines.contains { $0.kind == .added && $0.text == "line five" && $0.newNumber == 5 })
        // Two separate hunks with one line of context each.
        XCTAssertEqual(d.lines.filter { $0.kind == .hunk }.count, 2)
        XCTAssertFalse(d.lines.contains { $0.text == "line 1" })
    }

    func testWriteIsAllAdditions() {
        let d = UnifiedDiff(old: "", new: "a\nb")
        XCTAssertEqual(d.added, 2)
        XCTAssertEqual(d.removed, 0)
    }

    func testChangesFoldEditsPerFileNewestFirst() {
        let tools = [
            ToolRow(id: "1", name: "edit", arguments: ["file_path": "/w/a", "old_string": "x", "new_string": "y"]),
            ToolRow(id: "2", name: "write", arguments: ["file_path": "/w/b", "content": "hello"]),
            ToolRow(id: "3", name: "edit", arguments: ["file_path": "/w/a", "old_string": "y", "new_string": "z"]),
            ToolRow(id: "4", name: "bash", arguments: ["command": "ls"]),
            ToolRow(id: "5", name: "edit", arguments: ["file_path": "/w/c", "old_string": "q", "new_string": "r"], isError: true),
        ]
        let c = FileChange.collect(from: tools)
        XCTAssertEqual(c.map(\.path), ["/w/b", "/w/a"])
        XCTAssertEqual(c.last?.diffs.count, 2)
        XCTAssertTrue(c.first!.wrote)
    }

    func testMultipartSplitsMetadataAndBytes() throws {
        let bytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A])
        var body = Data()
        body.append(Data("--XYZ\r\nContent-Type: application/json\r\nContent-Disposition: form-data; name=\"metadata\"\r\n\r\n".utf8))
        body.append(Data(#"{"result":{"ok":true,"value":{"absolutePath":"/w/i.png","offset":0,"eof":true,"data":null}}}"#.utf8))
        body.append(Data("\r\n--XYZ\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
        body.append(bytes)
        body.append(Data("\r\n--XYZ--\r\n".utf8))
        let r = try Multipart.split(data: body, contentType: "multipart/form-data; boundary=XYZ")
        XCTAssertEqual(r.value["absolutePath"]?.string, "/w/i.png")
        XCTAssertEqual(r.bytes, [bytes])
    }

    /// Layout captured from dsh 0.2.1-rc.5: the byte part comes first, the metadata part has no content type.
    func testMultipartAsDshSendsIt() throws {
        let b = "----formdata-undici-099929763587"
        var body = Data()
        body.append(Data("--\(b)\r\nContent-Disposition: form-data; name=\"bytes-0\"; filename=\"blob\"\r\nContent-Type: application/octet-stream\r\n\r\n# E2E workspace\n\r\n".utf8))
        body.append(Data("--\(b)\r\nContent-Disposition: form-data; name=\"metadata\"\r\n\r\n".utf8))
        body.append(Data(#"{"type":"server-response","rpcId":"x","result":{"ok":true,"value":{"absolutePath":"/w/README.md","bytes":16,"offset":0,"data":null,"eof":true}}}"#.utf8))
        body.append(Data("\r\n--\(b)--\r\n".utf8))
        let r = try Multipart.split(data: body, contentType: "multipart/form-data; boundary=\(b)")
        XCTAssertEqual(r.value["bytes"]?.int, 16)
        XCTAssertEqual(r.bytes, [Data("# E2E workspace\n".utf8)])
    }

    func testListingWithEmptyEchoedPathKeepsParent() {
        let r = FileEntry.parseListing(["path": "", "entries": [["name": "README.md", "type": "file", "size": 16]], "truncated": false], parent: "/w")
        XCTAssertEqual(r.entries.first?.path, "/w/README.md")
    }

    func testSafeDownloadName() {
        XCTAssertEqual(FilePaths.safeName("report.pdf", fallback: "x"), "report.pdf")
        XCTAssertEqual(FilePaths.safeName("../../etc/passwd", fallback: "x"), "passwd")
        XCTAssertEqual(FilePaths.safeName("a/b:c.txt", fallback: "x"), "b_c.txt")
        XCTAssertEqual(FilePaths.safeName("..", fallback: "x"), "x")
        XCTAssertEqual(FilePaths.safeName("dir/", fallback: "x"), "dir")
        XCTAssertEqual(FilePaths.safeName("", fallback: "x"), "x")
        XCTAssertEqual(FilePaths.safeName("a\\..\\b.txt", fallback: "x"), "b.txt")
    }
}
