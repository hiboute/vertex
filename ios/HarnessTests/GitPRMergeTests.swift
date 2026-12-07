import XCTest
@testable import Harness

/// git-pr-status 2.5: conflicts, CI checks and merge on the PR chip. Routes run
/// against a stubbed gate: nothing reaches a live merge.
final class GitPRMergeTests: XCTestCase {
    private let open: JSONValue = [
        "number": 57, "title": "Add a status panel", "url": "https://github.com/acme/app/pull/57", "state": "open",
        "branch": "harness/status-9c1e", "base": "main", "headSha": "abc123", "mergeable": true, "mergeState": "clean",
        "conflicts": false,
        "checks": ["state": "failure", "total": 4, "failing": 1, "pending": 0, "url": "https://github.com/acme/app/pull/57/checks"],
        "merge": ["method": "squash", "title": "Add a status panel", "message": "First\nSecond"],
    ]

    func testDecodesMergeFields() throws {
        let pr = try XCTUnwrap(GitPR.PullRequest(open))
        XCTAssertEqual(pr.base, "main")
        XCTAssertEqual(pr.headSha, "abc123")
        XCTAssertEqual(pr.mergeable, true)
        XCTAssertEqual(pr.mergeState, "clean")
        XCTAssertFalse(pr.conflicts)
        XCTAssertEqual(pr.checks?.failing, 1)
        XCTAssertEqual(pr.checks?.detail, "4 checks: 1 failing, 0 pending")
        XCTAssertEqual(pr.checks?.url?.absoluteString, "https://github.com/acme/app/pull/57/checks")
        XCTAssertEqual(pr.checksBadge, .failure)
        XCTAssertEqual(pr.merge, GitPR.Suggestion(["method": "squash", "title": "Add a status panel", "message": "First\nSecond"]))
        XCTAssertTrue(pr.canMerge)
        XCTAssertEqual(pr.mergeHint, "Merge pull request #57")
    }

    func testChipStates() throws {
        func pr(_ patch: [String: JSONValue]) -> GitPR.PullRequest {
            var o = open.object!
            for (k, v) in patch { o[k] = v }
            return GitPR.PullRequest(.object(o))!
        }
        // GitHub still computing: Merge stays disabled with the web's reason.
        let waiting = pr(["mergeable": nil])
        XCTAssertNil(waiting.mergeable)
        XCTAssertFalse(waiting.canMerge)
        XCTAssertEqual(waiting.mergeHint, "GitHub is still checking whether this pull request can merge.")
        // Conflicts.
        let conflict = pr(["mergeable": false, "conflicts": true])
        XCTAssertTrue(conflict.showsConflicts)
        XCTAssertFalse(conflict.canMerge)
        XCTAssertEqual(conflict.mergeHint, "This branch conflicts with its base branch.")
        // No checks: no badge; an unexpected state reads as unknown.
        XCTAssertNil(pr(["checks": ["state": "none", "total": 0]]).checksBadge)
        XCTAssertEqual(pr(["checks": ["state": "weird"]]).checksBadge, .unknown)
        XCTAssertEqual(pr(["checks": ["state": "pending", "pending": 2]]).checksBadge, .pending)
        XCTAssertNil(pr(["checks": nil]).checksBadge)
        // Merged or closed: neither conflicts nor CI, whatever the payload says.
        let merged = pr(["state": "merged", "conflicts": true])
        XCTAssertFalse(merged.showsConflicts)
        XCTAssertNil(merged.checksBadge)
        XCTAssertFalse(merged.canMerge)
        // A draft shows CI but no Merge.
        let draft = pr(["state": "draft"])
        XCTAssertEqual(draft.checksBadge, .failure)
        XCTAssertFalse(draft.canMerge)
        // An older server (no new fields) still decodes.
        let old = try XCTUnwrap(GitPR.PullRequest(["number": 1, "state": "open", "branch": "b"]))
        XCTAssertNil(old.mergeable)
        XCTAssertNil(old.checks)
        XCTAssertEqual(old.baseName, "main")
    }

    func testMergeBody() {
        XCTAssertEqual(GitPR.mergeBody(sessionId: "s1", cwd: "/w", method: .rebase, title: "T", message: "M", sha: "abc"),
                       ["sessionId": "s1", "cwd": "/w", "method": "rebase", "title": "T", "message": "M", "sha": "abc"])
        XCTAssertNil(GitPR.mergeBody(sessionId: "s1", cwd: "/w", method: .squash, title: "T", message: "", sha: "")["sha"])
        XCTAssertEqual(GitPR.MergeMethod.allCases.map(\.label), ["Squash and merge", "Create a merge commit", "Rebase and merge"])
    }

    @MainActor
    func testMergeRouteAgainstStub() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"],
                            Data(#"{"pr":{"number":57,"title":"T","url":"https://github.com/acme/app/pull/57","state":"merged","branch":"b","base":"main","headSha":"abc123","mergeable":null,"conflicts":false,"checks":null}}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let pr = try await GitPR.merge(rpc, sessionId: "s1", cwd: "/w", method: .squash, title: "T", message: "M", sha: "abc123")
        XCTAssertEqual(pr.state, .merged)
        let (req, body) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertTrue(req.url?.path.hasSuffix("/api/git-pr-status/merge") ?? false, req.url?.path ?? "")
        XCTAssertEqual(try JSONValue.parse(XCTUnwrap(body)),
                       ["sessionId": "s1", "cwd": "/w", "method": "squash", "title": "T", "message": "M", "sha": "abc123"])
    }

    @MainActor
    func testMergeRefusalShowsItsMessage() async {
        GateStub.script = [(409, ["Content-Type": "application/json"],
                            Data(#"{"error":"Pull request #57 has conflicts with main: resolve them before merging."}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        do {
            _ = try await GitPR.merge(rpc, sessionId: "s1", cwd: "/w", method: .squash, title: "T", message: "M", sha: "abc")
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Pull request #57 has conflicts with main: resolve them before merging.")
        }
    }

    @MainActor
    func testReadyRouteAgainstStub() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"],
                            Data(#"{"pr":{"number":57,"title":"T","state":"open","branch":"b","mergeable":null}}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let pr = try await GitPR.ready(rpc, sessionId: "s1", cwd: "/w")
        XCTAssertEqual(pr.state, .open)
        let (req, body) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertTrue(req.url?.path.hasSuffix("/api/git-pr-status/ready") ?? false)
        XCTAssertEqual(try JSONValue.parse(XCTUnwrap(body)), ["sessionId": "s1", "cwd": "/w"])
    }
}
