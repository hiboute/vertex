import XCTest
@testable import Harness

/// The answers of `/api/environments/move` (environments/index.js), as the server's
/// own test (environments/move.service.test.mjs) sees them.
final class SessionMoveTests: XCTestCase {
    private func json(_ s: String) throws -> JSONValue { try JSONValue.parse(Data(s.utf8)) }

    func testOptionsFromTheCloud() throws {
        let o = SessionMoveOptions(try json("""
        {"from":{"kind":"cloud","path":"/home/u/repos/o/app/.agents/worktrees/fix","device":null},"refusal":null,"cloud":false,"move":null,
         "devices":[{"id":"mac-mini","name":"Mac mini","online":true,"home":"/Users/me","suggested":"/Users/me/Vertex/app","folders":["/Users/me/GIT/app"]},
                    {"id":"mbp","name":"MacBook","online":false,"home":null,"suggested":null,"folders":[]}]}
        """))
        XCTAssertEqual(o.fromKind, "cloud")
        XCTAssertFalse(o.cloud)
        XCTAssertNil(o.refusal)
        XCTAssertNil(o.progress)
        XCTAssertEqual(o.devices.map(\.id), ["mac-mini", "mbp"])
        XCTAssertEqual(o.devices[0].suggested, "/Users/me/Vertex/app")
        XCTAssertEqual(o.devices[0].folders, ["/Users/me/GIT/app"])
        XCTAssertFalse(o.devices[1].online)
    }

    func testOptionsOnAMacWithARunningMove() throws {
        let o = SessionMoveOptions(try json("""
        {"from":{"kind":"device","path":"/Users/me/Vertex/app","device":{"id":"mac-mini","name":"Mac mini"}},"refusal":null,"cloud":true,"devices":[],
         "move":{"state":"running","step":"copying","copied":4194304,"size":8388608,"startedAt":"2026-11-29T06:00:00Z"}}
        """))
        XCTAssertEqual(o.fromDeviceName, "Mac mini")
        XCTAssertTrue(o.cloud)
        XCTAssertEqual(o.progress?.state, "running")
        XCTAssertEqual(o.progress?.text, "Copying (50%)…")
    }

    func testDoneMoveCarriesItsResult() throws {
        let p = try XCTUnwrap(SessionMoveProgress(try json("""
        {"state":"done","step":"done","copied":833,"size":833,"result":{"moved":{"kind":"git","path":"/Users/me/Vertex/app","branch":"harness/fix-login",
         "stashed":true,"warnings":["staged changes are unstaged here"],"from":{"kind":"cloud","path":"/x","device":null},
         "to":{"kind":"device","path":"/Users/me/Vertex/app","device":{"id":"mac-mini","name":"Mac mini"}}},"binding":null,"cwd":"/c"}}
        """)))
        let r = try XCTUnwrap(p.result)
        XCTAssertEqual(r.toKind, "device")
        XCTAssertEqual(r.summary, "Moved to Mac mini: /Users/me/Vertex/app on harness/fix-login. Send your next message to continue there.")
        XCTAssertTrue(r.stashed)
        XCTAssertEqual(r.warnings, ["staged changes are unstaged here"])
    }

    func testBackToTheCloud() throws {
        let r = try XCTUnwrap(SessionMoveResult(try json("""
        {"moved":{"kind":"files","path":"/home/u/moved/notes-1a2b3c4d","branch":null,"stashed":false,"warnings":[],
         "to":{"kind":"cloud","path":"/home/u/moved/notes-1a2b3c4d","device":null}}}
        """)))
        XCTAssertEqual(r.summary, "Moved to the cloud: /home/u/moved/notes-1a2b3c4d. Send your next message to continue there.")
    }

    func testFailedStepText() throws {
        let p = try XCTUnwrap(SessionMoveProgress(try json(#"{"state":"failed","step":"unpacking","error":"/Users/me/x has uncommitted changes."}"#)))
        XCTAssertEqual(p.error, "/Users/me/x has uncommitted changes.")
        XCTAssertEqual(p.text, "Unpacking it there…")
        XCTAssertNil(SessionMoveProgress(try json("{}")))
    }
}
