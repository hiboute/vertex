import XCTest
@testable import Harness

/// Shapes from the git-workspace plugin (git-workspace/index.js).
final class GitWorkspaceTests: XCTestCase {
    func testConfigAndAuth() {
        let c = GitWorkspace.Config(["defaultRoot": "/home/agent/repos", "depth": 1,
                                     "auth": ["signedIn": true, "login": "acme", "source": "stored", "via": "device", "scopes": "repo"]])
        XCTAssertEqual(c.defaultRoot, "/home/agent/repos")
        XCTAssertEqual(c.depth, 1)
        XCTAssertTrue(c.auth.canSignOut)
        XCTAssertEqual(c.auth.label, "@acme")
        let env = GitWorkspace.Auth(["signedIn": true, "login": "", "source": "env", "via": "env", "scopes": ""])
        XCTAssertFalse(env.canSignOut)
        XCTAssertEqual(env.label, "Host token")
        XCTAssertFalse(GitWorkspace.Auth(["signedIn": false, "login": "", "source": "none"]).signedIn)
    }

    func testDeviceFlowStates() {
        let p = GitWorkspace.DeviceFlow(["id": "f1", "userCode": "ABCD-1234", "verificationUri": "https://github.com/login/device", "state": "pending"])!
        XCTAssertTrue(p.isPending)
        XCTAssertNil(p.failure)
        XCTAssertEqual(p.verificationUri.host(), "github.com")
        XCTAssertNotNil(GitWorkspace.DeviceFlow(["id": "f", "state": "denied"])?.failure)
        XCTAssertEqual(GitWorkspace.DeviceFlow(["id": "f", "state": "error", "error": "Bad client id"])?.failure, "Bad client id")
        XCTAssertNil(GitWorkspace.DeviceFlow(["id": "f", "state": "done", "login": "acme"])?.failure)
        XCTAssertNil(GitWorkspace.DeviceFlow(["state": "pending"]))
    }

    func testReposPage() {
        let r = GitWorkspace.Repo.page(["repos": [
            ["fullName": "acme/harness-ios", "private": true, "description": "iOS client", "defaultBranch": "main", "updatedAt": "2026-11-05T07:00:00Z"],
            ["fullName": "", "private": false],
            ["fullName": "acme/infra", "private": false, "description": "", "defaultBranch": "main", "updatedAt": ""],
        ], "hasMore": true, "page": 2])
        XCTAssertEqual(r.repos.map(\.fullName), ["acme/harness-ios", "acme/infra"])
        XCTAssertTrue(r.repos[0].isPrivate)
        XCTAssertEqual(r.repos[0].owner, "acme")
        XCTAssertEqual(r.repos[0].name, "harness-ios")
        XCTAssertNotNil(r.repos[0].updatedAt)
        XCTAssertTrue(r.hasMore)
        XCTAssertEqual(r.page, 2)
    }

    func testCloneStatus() {
        let s = GitWorkspace.CloneStatus(["state": "done", "lines": ["Cloning into 'x'...", "Receiving objects: 100%"],
                                          "truncated": false, "path": "/home/agent/repos/acme/x", "error": nil])
        XCTAssertFalse(s.isRunning)
        XCTAssertEqual(s.lines.count, 2)
        XCTAssertEqual(s.path, "/home/agent/repos/acme/x")
        XCTAssertTrue(GitWorkspace.CloneStatus(["state": "running", "lines": []]).isRunning)
    }

    func testDefaultDestinationMatchesThePlugin() {
        XCTAssertEqual(GitWorkspace.defaultDestination(root: "/r", fullName: "acme/harness-ios"), "/r/acme/harness-ios")
        XCTAssertEqual(GitWorkspace.defaultDestination(root: "/r/", fullName: "https://github.com/a b/c!d.git"), "/r/a-b/c-d")
    }

    func testErrorBodiesAndReauth() throws {
        let body = try JSONValue.parse(Data(#"{"error":"GitHub rejected the saved token. Sign in again."}"#.utf8))
        XCTAssertEqual(RPCClient.errorMessage(body), "GitHub rejected the saved token. Sign in again.")
        XCTAssertEqual(RPCClient.errorMessage(["error": ["message": "nested"]]), "nested")
        XCTAssertNil(RPCClient.errorMessage(["ok": true]))
        XCTAssertNil(RPCClient.errorMessage(nil))
        XCTAssertTrue(GitWorkspace.needsSignIn(HarnessError.remote(code: "http-502", message: "GitHub rejected the saved token. Sign in again.")))
        XCTAssertTrue(GitWorkspace.needsSignIn(HarnessError.remote(code: "http-401", message: "Sign in with GitHub to list repositories.")))
        XCTAssertFalse(GitWorkspace.needsSignIn(HarnessError.remote(code: "http-502", message: "GitHub answered 500.")))
        XCTAssertFalse(GitWorkspace.needsSignIn(HarnessError.offline))
    }
}
