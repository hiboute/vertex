import XCTest
@testable import Harness

final class NotificationTests: XCTestCase {
    private func approval(_ id: String) -> PendingRequest {
        PendingRequest(["type": "waterfall", "event": "approval/request", "eventId": .string(id), "agentId": "s1",
                        "request": ["toolName": "bash", "callId": "c1", "reason": "needs network"]])!
    }

    func testApprovalNotifiesOnceEvenWhenReplayed() {
        var p = NotificationPolicy()
        let n = p.pendingArrived(approval("e1"), title: "Deploy")
        XCTAssertEqual(n?.category, "approval")
        XCTAssertEqual(n?.body, "Deploy: bash is waiting for you.")
        XCTAssertEqual(n?.sessionId, "s1")
        XCTAssertNil(p.pendingArrived(approval("e1"), title: "Deploy"))
    }

    func testQuestionUsesTheQuestionText() {
        var p = NotificationPolicy()
        let q = PendingRequest(["type": "waterfall", "event": "user-questions/request", "eventId": "e2", "agentId": "s2",
                                "request": ["questions": [["id": "q", "question": "Which branch?", "options": []]]]])!
        XCTAssertEqual(p.pendingArrived(q, title: "CI")?.body, "Which branch?")
    }

    func testFinishedOnlyOnRunningToIdle() {
        var p = NotificationPolicy()
        let t = Date(timeIntervalSince1970: 100)
        XCTAssertNil(p.runningChanged("s", was: false, now: true, title: "x", at: t))
        XCTAssertNil(p.runningChanged("s", was: false, now: false, title: "x", at: t))
        XCTAssertEqual(p.runningChanged("s", was: true, now: false, title: "x", at: t)?.category, "finished")
        XCTAssertNil(p.runningChanged("s", was: true, now: false, title: "x", at: t))
    }

    func testSeenIsBounded() {
        var p = NotificationPolicy(maxSeen: 3)
        for i in 0..<5 { _ = p.pendingArrived(approval("e\(i)"), title: "t") }
        XCTAssertEqual(p.seen, ["e2", "e3", "e4"])
        XCTAssertEqual(NotificationPolicy.badge([approval("a"), approval("b")]), 2)
    }
}
