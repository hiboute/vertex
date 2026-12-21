import XCTest
@testable import Harness

/// Fixtures are real frames captured from dsh 0.2.1-rc.5 (paths sanitized).
final class TranscriptTests: XCTestCase {
    static func fixture(_ name: String) throws -> [JSONValue] {
        let url = Bundle(for: TranscriptTests.self).url(forResource: name, withExtension: "jsonl")
            ?? URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/\(name).jsonl")
        let text = try String(contentsOf: url, encoding: .utf8)
        return try text.split(separator: "\n").map { try JSONValue.parse(Data($0.utf8)) }
    }

    func testFoldsCapturedSession() throws {
        var t = Transcript()
        for f in try Self.fixture("session-follow") { t.apply(frame: f) }

        let kinds = t.items.map { item -> String in
            switch item {
            case .user: "user"
            case .activity: "activity"
            case .text: "text"
            case .notice: "notice"
            }
        }
        XCTAssertEqual(kinds, ["user", "activity", "text", "user", "activity", "text", "user", "activity", "text"])

        // Injected runtime and time context never shows as a user bubble.
        guard case .user(_, let first, _) = t.items[0] else { return XCTFail() }
        XCTAssertEqual(first, "hello first")

        guard case .text(_, let md) = t.items[2] else { return XCTFail() }
        XCTAssertTrue(md.contains("```swift"))

        guard case .activity(_, let g) = t.items[4] else { return XCTFail() }
        XCTAssertEqual(g.tools.count, 1)
        let bash = g.tools[0]
        XCTAssertEqual(bash.name, "bash")
        XCTAssertEqual(bash.title, "echo hi > /tmp/dsh-probe.txt")
        XCTAssertEqual(bash.result, "(no output)")
        XCTAssertEqual(bash.exitCode, 0)
        XCTAssertEqual(bash.approval, "Allowed once")
        XCTAssertTrue(g.summary.hasPrefix("Thought"))
        XCTAssertTrue(g.summary.contains("ran 1 command"))

        XCTAssertNil(t.live, "every streamed attempt was committed")
        XCTAssertFalse(t.turnOpen)
        XCTAssertNotNil(t.title)
    }

    func testSnapshotResetsState() throws {
        var t = Transcript()
        let frames = try Self.fixture("session-follow")
        for f in frames { t.apply(frame: f) }
        let count = t.items.count
        // A reconnect replays the snapshot then the live events; nothing doubles.
        for f in frames { t.apply(frame: f) }
        XCTAssertEqual(t.items.count, count)
    }

    func testLiveStreamBuildsTextThenClearsOnCommit() {
        var t = Transcript()
        t.apply(frame: ["type": "assistant-stream", "frame": ["type": "start", "attemptId": "a:1", "revision": 1]])
        t.apply(frame: ["type": "assistant-stream", "frame": ["type": "chunk", "attemptId": "a:1", "revision": 2,
                                                              "chunk": ["type": "block-start", "index": 0, "blockType": "text"]]])
        t.apply(frame: ["type": "assistant-stream", "frame": ["type": "chunk", "attemptId": "a:1", "revision": 3,
                                                              "chunk": ["type": "text-delta", "index": 0, "text": "Hel"]]])
        t.apply(frame: ["type": "assistant-stream", "frame": ["type": "chunk", "attemptId": "a:1", "revision": 4,
                                                              "chunk": ["type": "text-delta", "index": 0, "text": "lo"]]])
        XCTAssertEqual(t.live?.text, "Hello")
        t.apply(frame: ["type": "assistant-stream", "frame": ["type": "end", "attemptId": "a:1", "revision": 5,
                                                              "outcome": ["kind": "committed", "seq": 7]]])
        XCTAssertNotNil(t.live, "kept until the committed event arrives, so the text does not flicker")
        t.apply(frame: ["type": "event", "event": ["type": "assistant/message", "seq": 7, "time": 0,
                                                    "data": ["message": ["content": [["type": "text", "text": "Hello"]]]]]])
        XCTAssertNil(t.live)
        XCTAssertEqual(t.items.count, 1)
    }

    func testFeedbackFollowsPutAndDelete() {
        var t = Transcript()
        t.apply(frame: ["type": "event", "event": ["type": "assistant/message", "seq": 1, "time": 0,
            "data": ["message": ["id": "m1", "role": "assistant", "content": [["type": "text", "text": "Hi"]]]]]])
        XCTAssertEqual(t.meta["t1.0"]?.messageId, "m1")
        t.apply(frame: ["type": "event", "event": ["type": "feedback/message-put", "seq": 2,
            "data": ["sessionId": "s", "item": ["messageId": "m1", "rating": "positive", "version": "v1"]]]])
        XCTAssertEqual(t.feedback["m1"], Transcript.Feedback(rating: "positive", version: "v1"))
        t.apply(frame: ["type": "event", "event": ["type": "feedback/message-delete", "seq": 3,
            "data": ["sessionId": "s", "messageId": "m1"]]])
        XCTAssertNil(t.feedback["m1"])
    }

    func testMessageTreeParsesVersionsAndTurns() throws {
        let v = try JSONValue.parse(Data("""
        {"sessionId":"b","versions":[{"sessionId":"a","depth":0,"current":false,"onCurrentPath":true,"turns":[{"turn":1,"text":"Hello"}]},
        {"sessionId":"b","parentSessionId":"a","depth":1,"current":true,"onCurrentPath":true,"operation":"edit","targetTurn":1,"after":"Hi","turns":[]}]}
        """.utf8))
        let vs = MessageTree.parse(v)
        XCTAssertEqual(vs.map(\.id), ["a", "b"])
        XCTAssertEqual(vs[0].title, "Hello")
        XCTAssertEqual(vs[1].title, "Edited turn 1: Hi")
        XCTAssertTrue(vs[1].current)

        var t = Transcript()
        t.apply(frame: ["type": "event", "event": ["type": "user/message", "seq": 4,
            "data": ["source": ["kind": "user"], "content": [["type": "image"], ["type": "text", "text": "Go"]]]]])
        t.apply(frame: ["type": "event", "event": ["type": "turn/start", "seq": 5, "data": ["turn": 3]]])
        XCTAssertEqual(t.textBlockIndex(ofUserSeq: 4), 1)
        XCTAssertEqual(t.turn(ofUserSeq: 4), 3)
    }

    func testCancelledTurnShowsStopped() {
        var t = Transcript()
        t.apply(frame: ["type": "event", "event": ["type": "turn/start", "seq": 1, "data": ["turn": 1]]])
        XCTAssertTrue(t.turnOpen)
        t.apply(frame: ["type": "event", "event": ["type": "turn/end", "seq": 2, "data": ["turn": 1, "reason": ["kind": "cancelled"]]]])
        XCTAssertFalse(t.turnOpen)
        XCTAssertEqual(t.items, [.notice(id: "n2", text: "Stopped", isError: false)])
    }
}

#if os(iOS)
final class FollowPaceTests: XCTestCase {
    /// Heights that answer each scroll by switching between two values must come to rest.
    func testHeightsGoingBackAndForthComeToRest() {
        let pace = FollowPace()
        var now = Date(timeIntervalSince1970: 0), scrolls = 0
        for i in 0..<200 {
            if pace.next(height: i.isMultiple(of: 2) ? 900 : 1100, now: now) != .skip { scrolls += 1 }
            pace.waiting = false
            now += 0.03
        }
        XCTAssertLessThanOrEqual(scrolls, 4)
    }

    /// A reply that keeps growing is followed to its end.
    func testGrowingReplyIsFollowed() {
        let pace = FollowPace()
        var now = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(pace.next(height: 900, now: now), .now)
        for i in 1...50 {
            now += 0.05
            XCTAssertEqual(pace.next(height: 900 + CGFloat(i) * 20, now: now), .soon)
            pace.waiting = false
        }
        now += 1
        XCTAssertEqual(pace.next(height: 900, now: now), .now)
    }
}
#endif

final class TranscriptBatchTests: XCTestCase {
    /// Frames applied in batches give the transcript that one by one gave.
    func testBatchesMatchSingleFrames() throws {
        let frames = try TranscriptTests.fixture("session-follow")
        var one = Transcript()
        for f in frames { one.apply(frame: f) }
        for size in [2, 7, frames.count] {
            var many = Transcript()
            for start in stride(from: 0, to: frames.count, by: size) {
                many.apply(frames: Array(frames[start..<min(start + size, frames.count)]))
            }
            XCTAssertEqual(many.items, one.items)
            XCTAssertEqual(many.meta, one.meta)
            XCTAssertEqual(many.turnOpen, one.turnOpen)
        }
    }

    private func said(_ seq: Int) -> JSONValue {
        ["type": "event", "event": ["seq": .number(Double(seq)), "type": "session/title", "time": 0, "data": ["title": .string("t\(seq)")]]]
    }

    private func snapshot(_ seqs: ClosedRange<Int>, hasMore: Bool) -> JSONValue {
        ["type": "snapshot", "cursor": .number(Double(seqs.upperBound)), "hasMore": .bool(hasMore), "records": .array(seqs.map(said))]
    }

    /// A reconnection keeps the older pages already loaded, unless a gap separates them from the new one.
    func testReconnectionKeepsOlderPages() {
        var t = Transcript()
        t.apply(frame: snapshot(10...20, hasMore: true))
        t.prepend(page: ["hasMore": false, "records": .array((1...9).map(said))])
        t.apply(frame: snapshot(15...25, hasMore: true))
        XCTAssertEqual(t.firstSeq, 1)
        XCTAssertFalse(t.hasMore)
        XCTAssertEqual(t.events.count, 25)
        t.apply(frame: snapshot(40...50, hasMore: true))
        XCTAssertEqual(t.firstSeq, 40)
        XCTAssertTrue(t.hasMore)
        XCTAssertEqual(t.events.count, 11)
    }
}

final class EventsTests: XCTestCase {
    func testWaterfallParsesApprovalAndQuestions() throws {
        let frames = try TranscriptTests.fixture("events")
        let pending = frames.compactMap(PendingRequest.init)
        XCTAssertEqual(pending.count, 3)
        XCTAssertTrue(pending.contains { $0.isApproval })
        let q = pending.first { !$0.isApproval }
        guard case .questions(let qs)? = q?.kind else { return XCTFail("no question request") }
        XCTAssertFalse(qs.isEmpty)
        XCTAssertFalse(qs[0].options.isEmpty)
    }
}

final class MarkdownTests: XCTestCase {
    func testBlocks() {
        let md = """
        # Title
        Some **bold** text
        that wraps.

        ```swift
        let x = 1
        ```

        - one
        - two
          continued
        1. first
        > quoted
        ---
        | a | b |
        |---|---|
        | 1 | 2 |
        """
        XCTAssertEqual(MarkdownBlock.parse(md), [
            .heading(1, "Title"),
            .paragraph("Some **bold** text\nthat wraps."),
            .code("swift", "let x = 1"),
            .list(ordered: false, [.init(indent: 0, text: "one"), .init(indent: 0, text: "two continued")]),
            .list(ordered: true, [.init(indent: 0, text: "first", number: 1)]),
            .quote("quoted"),
            .rule,
            .table([["a", "b"], ["1", "2"]]),
        ])
    }

    func testEscapedBarStaysInItsCell() {
        XCTAssertEqual(MarkdownBlock.parse("| a | b |\n|---|---|\n| x \\| y | 2 |"), [.table([["a", "b"], ["x | y", "2"]])])
    }

    /// Bullets under a numbered item, blank lines and code between items: the numbers go on.
    func testNumberedListKeepsItsNumbers() {
        func markers(_ md: String) -> [String] {
            MarkdownBlock.parse(md).flatMap { b -> [String] in
                if case .list(_, let items) = b { return items.map { "\($0.indent)\($0.marker)" } }
                return []
            }
        }
        XCTAssertEqual(markers("1. a\n   - x\n   - y\n2. b\n   - z\n3. c"), ["01.", "1•", "1•", "02.", "1•", "03."])
        XCTAssertEqual(markers("1. a\n\n2. b\n\n3. c"), ["01.", "02.", "03."])
        XCTAssertEqual(markers("1. a\n```sh\nls\n```\n2. b"), ["01.", "02."])
        XCTAssertEqual(markers("1. a\n1. b\n1. c"), ["01.", "02.", "03."])
        XCTAssertEqual(markers("- a\n  1. x\n  2. y\n- b\n  1. z"), ["0•", "11.", "12.", "0•", "11."])
        XCTAssertEqual(markers("- a\n\t- b"), ["0•", "1•"])
        // A paragraph between two lists still separates them.
        XCTAssertEqual(MarkdownBlock.parse("- a\n\ntext\n\n- b").count, 3)
    }

    func testUnclosedFenceWhileStreaming() {
        XCTAssertEqual(MarkdownBlock.parse("Here:\n```js\nconst a"), [.paragraph("Here:"), .code("js", "const a")])
    }
}

final class JSONTests: XCTestCase {
    func testBoolsAndNumbersStayDistinct() throws {
        let v = try JSONValue.parse(Data(#"{"a":1,"b":true,"c":0,"d":false,"e":1.5}"#.utf8))
        XCTAssertEqual(v["a"], .number(1))
        XCTAssertEqual(v["b"], .bool(true))
        XCTAssertEqual(v["c"], .number(0))
        XCTAssertEqual(v["d"], .bool(false))
        XCTAssertEqual(v["e"], .number(1.5))
    }

    func testRPCUnwrap() throws {
        let ok: JSONValue = ["type": "server-response", "result": ["ok": true, "value": ["x": 1]]]
        XCTAssertEqual(try RPCClient.unwrap(ok)["x"], .number(1))
        let bad: JSONValue = ["result": ["ok": false, "error": ["code": "gateway/input-invalid", "message": "nope", "details": [:]]]]
        XCTAssertThrowsError(try RPCClient.unwrap(bad)) { e in
            XCTAssertEqual(e as? HarnessError, .remote(code: "gateway/input-invalid", message: "nope"))
        }
    }

    func testModelCatalog() throws {
        let j = try JSONValue.parse(Data(#"{"default":{"provider":"litellm","model":"spark"},"groups":[{"id":"litellm","name":"DGX Spark (LiteLLM)","models":[{"id":"spark","name":"DGX Spark","reasoning":{"efforts":[{"id":"off","name":"Off"},{"id":"high","name":"High"}]}}]}]}"#.utf8))
        let (choices, def) = ModelCatalog.parse(j)
        XCTAssertEqual(def, "litellm/spark")
        XCTAssertEqual(choices.first?.name, "DGX Spark")
        XCTAssertEqual(choices.first?.efforts.map(\.id), ["off", "high"])
    }

    func testSummaryShowsRejections() {
        var g = ActivityGroup()
        g.tools = [ToolRow(id: "a", name: "bash", arguments: [:], approval: "Rejected"), ToolRow(id: "b", name: "bash", arguments: [:])]
        XCTAssertEqual(g.summary, "Ran 2 commands, 1 rejected")
    }
}
