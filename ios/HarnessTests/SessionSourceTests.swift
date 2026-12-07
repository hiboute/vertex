import XCTest
@testable import Harness

/// A new session's source (Folder or Git): the shapes of the harness's environments state
/// (`modes`, `defaultModes`, `recentRepos`), `GET /api/git-pr-status/branches?repo=`, and the
/// `git` object of start and bind (environments/index.js, git-pr-status/index.js).
final class SessionSourceTests: XCTestCase {
    private func json(_ s: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(s.utf8))
    }

    func testBranchesDefaultFirstWithPullRequests() throws {
        let v = try json(#"""
        {"repo":"acme/vertex-harness","defaultBranch":"main","branches":[
          {"name":"vertex/session-sources","at":"2026-12-02T09:00:00.000Z","pr":{"number":246,"state":"open"}},
          {"name":"main","at":"2026-12-01T09:00:00Z","pr":null},
          {"name":"ios-polish","at":null,"pr":{"number":240,"state":"draft"}},
          {"at":"2026-12-01T09:00:00Z"}
        ]}
        """#)
        let (def, branches) = SessionSources.parseBranches(v)
        XCTAssertEqual(def, "main")
        XCTAssertEqual(branches.map(\.name), ["main", "vertex/session-sources", "ios-polish"])
        XCTAssertNil(branches[0].prNumber)
        XCTAssertNil(branches[0].prLabel)
        XCTAssertNotNil(branches[0].at)
        XCTAssertEqual(branches[1].prNumber, 246)
        XCTAssertEqual(branches[1].prState, "open")
        XCTAssertEqual(branches[1].prLabel, "PR #246")
        XCTAssertEqual(branches[2].prLabel, "PR #240 · draft")
        XCTAssertNil(branches[2].at)
        XCTAssertEqual(branches[1].id, "vertex/session-sources")
    }

    func testBranchesFromAnOlderHarness() throws {
        // `?repo=` unknown: no repository, nothing listed; the default branch is used.
        let (def, branches) = SessionSources.parseBranches(try json(#"{"repo":null,"branches":[]}"#))
        XCTAssertNil(def)
        XCTAssertTrue(branches.isEmpty)
        // A default branch that is not listed leaves the order alone.
        let other = SessionSources.parseBranches(try json(#"{"defaultBranch":"trunk","branches":[{"name":"a"},{"name":"b"}]}"#))
        XCTAssertEqual(other.defaultBranch, "trunk")
        XCTAssertEqual(other.branches.map(\.name), ["a", "b"])
    }

    func testStateModesAndRecentRepos() throws {
        let v = try json(#"""
        {"environments":[
          {"id":"mac","name":"Mac mini","kind":"device","modes":["folder","git"],"device":{"id":"d1","name":"Mac mini","root":"/Users/me"}},
          {"id":"coder","name":"Coder dev box","kind":"ssh","modes":["git"]},
          {"id":"r1","name":"Apps","kind":"repos","repos":["o/a"]},
          {"id":"s1","name":"Infra","kind":"server","modes":["weird"]}
        ],
        "defaultModes":["folder","git"],
        "recentRepos":[{"repo":"acme/vertex-harness","branch":"main","at":"2026-12-02T08:00:00Z"},{"repo":"o/b","branch":null,"at":null},{"branch":"x"}],
        "options":{"sandbox":{"coder":{"label":"Coder"},"mac":false}}}
        """#)
        let state = SessionSourceState(v)
        XCTAssertTrue(state.supportsGit)
        XCTAssertEqual(state.defaultModes, [.folder, .git])
        XCTAssertEqual(state.sandbox.coder, "Coder")
        XCTAssertEqual(state.environments.map(\.id), ["mac", "coder", "r1", "s1"])
        XCTAssertEqual(state.environments[0].modes, [.folder, .git])
        XCTAssertEqual(state.environments[1].modes, [.git])
        XCTAssertEqual(state.environments[1].sourceModes, [.git])
        // Not sent: repository environments are Git only, the others Folder and Git.
        XCTAssertNil(state.environments[2].sourceModes)
        XCTAssertEqual(state.environments[2].modes, [.git])
        XCTAssertEqual(state.environments[3].modes, [.folder, .git], "unknown modes are ignored")
        XCTAssertEqual(state.recentRepos.count, 2)
        XCTAssertEqual(state.recentRepos[0].repo, "acme/vertex-harness")
        XCTAssertEqual(state.recentRepos[0].branch, "main")
        XCTAssertNotNil(state.recentRepos[0].at)
        XCTAssertEqual(state.recentRepos[1], RecentRepo(repo: "o/b"))
    }

    func testStateFromAnOlderHarness() throws {
        let state = SessionSourceState(try json(#"{"environments":[{"id":"e","kind":"server"}],"sandboxes":[]}"#))
        XCTAssertFalse(state.supportsGit, "no defaultModes, no recentRepos: the older chips stay")
        XCTAssertEqual(state.defaultModes, [.folder, .git])
        XCTAssertTrue(state.recentRepos.isEmpty)
        XCTAssertEqual(state.environments.first?.modes, [.folder, .git])
        var sandbox = HarnessEnvironment(kind: "device")
        sandbox.sandboxed = true
        XCTAssertEqual(sandbox.modes, [.git])
        // recentRepos alone says the harness knows Git sources.
        XCTAssertTrue(SessionSourceState(try json(#"{"recentRepos":[]}"#)).supportsGit)
    }

    func testModeTags() {
        XCTAssertEqual(SessionSourceMode.tag([.folder, .git]), "Folder · Git")
        XCTAssertEqual(SessionSourceMode.tag([.git]), "Git")
        XCTAssertNil(SessionSourceMode.parse(nil))
        XCTAssertNil(SessionSourceMode.parse(.array([])))
    }

    func testStartBodyWithGit() {
        var mac = HarnessEnvironment(kind: "device")
        mac.id = "mac"
        let git = GitSource(repo: "acme/vertex-harness", branch: "main")
        XCTAssertEqual(HarnessEnvironments.startBody(environment: mac, repos: [], git: git),
                       ["id": "mac", "git": ["repo": "acme/vertex-harness", "branch": "main", "newBranch": true]])
        // git replaces repos, on the cloud too.
        var cloud = HarnessEnvironment(kind: "repos")
        cloud.id = "r1"
        XCTAssertEqual(HarnessEnvironments.startBody(environment: cloud, repos: ["o/a"], git: GitSource(repo: "o/b", branch: nil, newBranch: false)),
                       ["id": "r1", "git": ["repo": "o/b", "newBranch": false]])
        // Cloud Default, sandboxed.
        XCTAssertEqual(HarnessEnvironments.startBody(environment: nil, repos: [], git: git, sandboxed: true),
                       ["sandbox": true, "git": ["repo": "acme/vertex-harness", "branch": "main", "newBranch": true]])
    }

    func testStartBodyWithoutGitIsUnchanged() {
        var cloud = HarnessEnvironment(kind: "repos")
        cloud.id = "r1"
        XCTAssertEqual(HarnessEnvironments.startBody(environment: cloud, repos: ["o/a"], git: nil), ["id": "r1", "repos": ["o/a"]])
        var mac = HarnessEnvironment(kind: "device")
        mac.id = "mac"
        XCTAssertEqual(HarnessEnvironments.startBody(environment: mac, repos: ["o/a"], git: nil), ["id": "mac"], "a Mac takes no repos")
        XCTAssertEqual(HarnessEnvironments.startBody(environment: nil, repos: [], git: nil), [:])
    }

    func testBindBody() {
        XCTAssertEqual(HarnessEnvironments.bindBody(sessionId: "s1", environmentId: "e1", git: nil), ["sessionId": "s1", "id": "e1"])
        XCTAssertEqual(HarnessEnvironments.bindBody(sessionId: "s1", environmentId: "e1", git: GitSource(repo: "o/r", branch: "dev")),
                       ["sessionId": "s1", "id": "e1", "git": ["repo": "o/r", "branch": "dev", "newBranch": true]])
    }

    func testGitChoice() {
        XCTAssertEqual(GitSource(repo: "o/r", branch: "dev").choice(), .new(base: "dev"))
        XCTAssertEqual(GitSource(repo: "o/r", branch: "dev", newBranch: false).choice(), .existing("dev"))
        XCTAssertEqual(GitSource(repo: "o/r").choice(defaultBranch: "main"), .new(base: "main"))
        XCTAssertNil(GitSource(repo: "o/r").choice())
        XCTAssertEqual(GitSource(repo: "acme/vertex-harness").name, "vertex-harness")
    }

    func testTypedRepositories() {
        XCTAssertEqual(GitSource.parse("acme/vertex-harness"), "acme/vertex-harness")
        XCTAssertEqual(GitSource.parse("  acme/vertex-harness \n"), "acme/vertex-harness")
        XCTAssertEqual(GitSource.parse("https://github.com/acme/vertex-harness"), "acme/vertex-harness")
        XCTAssertEqual(GitSource.parse("https://github.com/acme/vertex-harness.git"), "acme/vertex-harness")
        XCTAssertEqual(GitSource.parse("https://github.com/acme/vertex-harness/pull/12"), "acme/vertex-harness")
        XCTAssertEqual(GitSource.parse("github.com/o/r"), "o/r")
        XCTAssertEqual(GitSource.parse("git@github.com:o/r.git"), "o/r")
        XCTAssertNil(GitSource.parse("vertex"))
        XCTAssertNil(GitSource.parse("a/b/c"))
        XCTAssertNil(GitSource.parse("https://gitlab.com/o/r"))
        XCTAssertNil(GitSource.parse("o r/x"))
        XCTAssertNil(GitSource.parse(""))
    }

    func testSourceChipLabel() {
        XCTAssertEqual(SourceChip.label(mode: .git, git: GitSource(repo: "acme/vertex-harness", branch: "main"), folderTitle: nil),
                       "vertex-harness · main")
        XCTAssertEqual(SourceChip.label(mode: .git, git: GitSource(repo: "o/r"), folderTitle: nil), "r")
        XCTAssertEqual(SourceChip.label(mode: .git, git: nil, folderTitle: "app"), "Choose a repository")
        XCTAssertEqual(SourceChip.label(mode: .folder, git: nil, folderTitle: "app"), "app")
        XCTAssertEqual(SourceChip.label(mode: .folder, git: GitSource(repo: "o/r"), folderTitle: nil), "No folder")
    }
}
