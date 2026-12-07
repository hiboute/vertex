import XCTest
@testable import Harness

/// The session list as the stream updates it: a session created elsewhere is
/// added blank, then only gets activity, and must show once it has a message.
final class SessionListTests: XCTestCase {
    private func added(_ id: String, blank: Bool, cwd: String = "/data/dsh/environments/control/73e2b654") -> JSONValue {
        ["sessionId": .string(id), "blank": .bool(blank), "cwd": .string(cwd), "running": false, "updatedAt": 1794721951635]
    }

    func testAddedBlankThenActivityBecomesVisible() {
        var sessions: [String: SessionSummary] = [:]
        XCTAssertFalse(HarnessStore.applySessionEvent("api-session/added", args: [added("s1", blank: true)], to: &sessions))
        XCTAssertEqual(sessions["s1"]?.blank, true)
        XCTAssertFalse(HarnessStore.applySessionEvent("api-session/activity", args: ["s1", 1794721960000], to: &sessions))
        XCTAssertEqual(sessions["s1"]?.blank, false, "a session with activity has a message: the drawer must list it")
    }

    func testRunningTurnClearsBlank() {
        var sessions: [String: SessionSummary] = [:]
        _ = HarnessStore.applySessionEvent("api-session/added", args: [added("s1", blank: true)], to: &sessions)
        _ = HarnessStore.applySessionEvent("api-session/status", args: ["s1", true], to: &sessions)
        XCTAssertEqual(sessions["s1"]?.blank, false)
        XCTAssertEqual(sessions["s1"]?.running, true)
    }

    func testUnknownSessionAsksForARefetch() {
        var sessions: [String: SessionSummary] = [:]
        XCTAssertTrue(HarnessStore.applySessionEvent("api-session/activity", args: ["s9", 1794721960000], to: &sessions))
        XCTAssertTrue(HarnessStore.applySessionEvent("api-session/status", args: ["s9", true], to: &sessions))
        XCTAssertNil(sessions["s9"])
    }

    func testLateAddKeepsActivity() {
        var sessions: [String: SessionSummary] = ["s1": SessionSummary(added("s1", blank: false))!]
        _ = HarnessStore.applySessionEvent("api-session/added", args: [added("s1", blank: true)], to: &sessions)
        XCTAssertEqual(sessions["s1"]?.blank, false)
    }

    func testRemoved() {
        var sessions: [String: SessionSummary] = ["s1": SessionSummary(added("s1", blank: false))!]
        _ = HarnessStore.applySessionEvent("api-session/removed", args: ["s1"], to: &sessions)
        XCTAssertNil(sessions["s1"])
    }
}
