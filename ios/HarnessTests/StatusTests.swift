import XCTest
@testable import Harness

final class StatusTests: XCTestCase {
    func testParsesProjections() throws {
        let values = try JSONValue.parse(Data("""
        {"todos":[{"content":"Read the gate","status":"completed"},{"content":"Patch it","status":"in_progress"},{"content":"Ship","status":"pending"}],
         "plan":{"active":true,"pending":false},
         "goal":{"goal":{"id":"g1","revision":2,"objective":"Green CI","phase":"blocked","blockedReason":{"code":"needs-input","message":"Which branch?"},"maxGoalRounds":8},"roundsStarted":3,"createdAt":1,"updatedAt":2},
         "tokenUsage":{"uncachedInputTokens":1200,"outputTokens":300,"cacheReadTokens":5000,"cacheWriteTokens":0},
         "contextPressure":{"pressureTokens":64000,"contextWindow":128000},
         "contextBreakdown":{"systemTokens":4000,"toolsTokens":9000,"messageTokens":51000},
         "inbox":{"next-turn":[{"id":"m1","role":"user","content":[{"type":"text","text":"then run tests"}]}],
                  "next-step":[{"id":"m2","role":"user","content":[{"type":"text","text":"stop"},{"type":"image","attachmentId":"a"}]}]}}
        """.utf8)).object!
        let s = SessionStatus(values)
        XCTAssertEqual(s.todos.map(\.state), [.completed, .inProgress, .pending])
        XCTAssertEqual(s.doneCount, 1)
        XCTAssertEqual(s.activeTodo?.content, "Patch it")
        XCTAssertTrue(s.planActive)
        XCTAssertEqual(s.goal?.phase, "blocked")
        XCTAssertEqual(s.goal?.blockedReason, "Which branch?")
        XCTAssertEqual(s.goal?.roundsStarted, 3)
        XCTAssertEqual(s.tokens?.total, 6500)
        XCTAssertEqual(s.context.fraction, 0.5)
        XCTAssertEqual(s.context.tools, 9000)
        XCTAssertEqual(s.queue.map(\.id), ["m2", "m1"])
        XCTAssertEqual(s.queue.first?.hasAttachments, true)
        XCTAssertEqual(s.queue.last?.text, "then run tests")
        XCTAssertTrue(s.hasPanel)
    }

    func testEmptyAndFallbacks() {
        let s = SessionStatus(["todos": .null, "goal": .null, "contextPressure": ["projectedTokens": 10]], fallbackWindow: 100)
        XCTAssertFalse(s.hasPanel)
        XCTAssertNil(s.goal)
        XCTAssertNil(s.tokens)
        XCTAssertEqual(s.context.fraction, 0.1)
        XCTAssertTrue(s.queue.isEmpty)
    }

    func testCompactCounts() {
        XCTAssertEqual(SessionStatus.compact(950), "950")
        XCTAssertEqual(SessionStatus.compact(1234), "1.2k")
        XCTAssertEqual(SessionStatus.compact(64000), "64k")
        XCTAssertEqual(SessionStatus.compact(2_500_000), "2.5M")
    }
}
