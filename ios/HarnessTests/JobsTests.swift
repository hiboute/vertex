import XCTest
@testable import Harness

final class JobsTests: XCTestCase {
    func testJobViewParses() {
        let j = Job(["id": "bash-1", "kind": "bash", "label": "npm test", "status": "running", "progress": "12/40",
                     "startedAt": 1_700_000_000_000, "output": ["total": 512, "earliest": 0]])
        XCTAssertEqual(j?.id, "bash-1")
        XCTAssertEqual(j?.statusText, "12/40")
        XCTAssertEqual(j?.outputTotal, 512)
        XCTAssertTrue(j?.isRunning ?? false)
        XCTAssertEqual(Job(["jobId": "legacy"])?.id, "legacy")
    }

    func testFollowFrames() {
        var o = JobOutput()
        o.apply(["type": "opened", "from": 0, "job": ["id": "j", "label": "ls", "status": "running"]])
        o.apply(["type": "output", "next": 6, "chunks": [["at": 1, "text": "a\n", "channel": "stdout"],
                                                        ["at": 2, "text": "b\n", "channel": "stderr", "gapBefore": true]]])
        XCTAssertEqual(o.text, "a\n\n[…]\nb\n")
        XCTAssertEqual(o.next, 6)
        o.apply(["type": "status", "job": ["id": "j", "label": "ls", "status": "completed", "detail": "exit code: 0"]])
        XCTAssertEqual(o.job?.status, "completed")
        XCTAssertFalse(o.job!.isRunning)
        XCTAssertFalse(o.lossy)
    }

    func testOutputIsCappedAndMarkedLossy() {
        var o = JobOutput()
        o.limit = 10
        o.apply(["type": "output", "next": 1, "chunks": [["text": "0123456789"], ["text": "abcdef"]]])
        XCTAssertEqual(o.text, "abcdef")
        XCTAssertTrue(o.lossy)
    }

    func testBashToolRowLearnsItsJob() throws {
        let frames = try TranscriptTests.fixture("session-follow")
        var t = Transcript()
        for f in frames { t.apply(frame: f) }
        let tools = t.items.flatMap { item -> [ToolRow] in if case .activity(_, let g) = item { return g.tools }; return [] }
        XCTAssertTrue(tools.contains { $0.name == "bash" && $0.jobId == "bash-6d97136d316d4a50" })
    }
}
