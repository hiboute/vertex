import XCTest
@testable import Harness

/// Shapes from git-pr-status/ (index.js, client.js).
final class GitPRTests: XCTestCase {
    func testSessionWithPullRequest() {
        let s = GitPR.Session(["repo": "o/r", "branch": "harness/x-1a2b", "pending": .null,
                               "pr": ["number": 12, "title": "Add X", "url": "https://github.com/o/r/pull/12", "state": "merged", "branch": "harness/x-1a2b"]])
        XCTAssertEqual(s.pr?.number, 12)
        XCTAssertEqual(s.pr?.state, .merged)
        XCTAssertEqual(s.pr?.stateName, "Merged")
        XCTAssertEqual(s.pr?.url?.absoluteString, "https://github.com/o/r/pull/12")
        XCTAssertNil(s.create)
    }

    func testSessionOffersCreate() {
        let s = GitPR.Session(["repo": "o/r", "branch": "harness/y", "pr": .null, "create": ["base": "main", "ahead": 3]])
        XCTAssertNil(s.pr)
        XCTAssertEqual(s.create, GitPR.Create(base: "main", ahead: 3, branch: "harness/y"))
        XCTAssertEqual(s.create?.summary, "3 commits ahead of main")
        XCTAssertEqual(GitPR.Create(base: "dev", ahead: 1, branch: "b").summary, "1 commit ahead of dev")
        // Nothing to offer: no commits ahead, or not a GitHub clone.
        XCTAssertNil(GitPR.Session(["repo": "o/r", "branch": "b", "create": .null]).create)
        XCTAssertNil(GitPR.Session(["repo": .null, "branch": .null, "pr": .null]).pr)
        XCTAssertEqual(GitPR.PullRequest(["number": 1, "state": "weird"])?.state, .open)
    }

    func testBranches() {
        let b = GitPR.Branches(["repo": "o/r", "defaultBranch": "trunk", "branches": [["name": "trunk", "at": 1_700_000_000_000], ["name": "feat/a", "at": 1_690_000_000_000]]])
        XCTAssertEqual(b?.defaultBranch, "trunk")
        XCTAssertEqual(b?.branches.map(\.name), ["trunk", "feat/a"])
        XCTAssertNil(GitPR.Branches(["repo": .null, "branches": []]))
    }

    func testChoiceBodiesAndLabels() {
        XCTAssertEqual(GitPR.Choice.new(base: "main").body, ["mode": "new", "base": "main"])
        XCTAssertEqual(GitPR.Choice.existing("feat/a").body, ["mode": "existing", "branch": "feat/a"])
        XCTAssertEqual(GitPR.Choice.none.body, ["mode": "none"])
        XCTAssertEqual(GitPR.Choice.new(base: "main").label(defaultBranch: "main"), "New from main")
        XCTAssertEqual(GitPR.Choice.existing("feat/a").label(defaultBranch: "main"), "feat/a")
        XCTAssertEqual(GitPR.Choice.none.label(defaultBranch: "main"), "main")
    }

    func testStartSessionDrafts() throws {
        let work = Demo.gitWork
        let issue = try XCTUnwrap(work.issues.first)
        let i = GitPR.start(issue: issue)
        XCTAssertEqual(i.draft, "Work on issue #213: Reconnect after the phone sleeps\nhttps://github.com/acme/harness-ios/issues/213\n\nThe socket stays closed after a long sleep until the app is relaunched.\n")
        XCTAssertNil(i.choice)

        let pull = try XCTUnwrap(work.pulls.first)
        let p = GitPR.start(pull: pull)
        XCTAssertTrue(p.draft.hasPrefix("Continue pull request #42: Fix the Access re-auth loop (branch harness/access-reauth-3f2a)\nhttps://github.com/acme/harness-ios/pull/42\n"))
        XCTAssertEqual(p.choice, .existing("harness/access-reauth-3f2a"))

        // A fork: the note to fetch it, and no branch picked; an empty body adds nothing.
        let fork = try XCTUnwrap(work.pulls.last)
        let f = GitPR.start(pull: fork)
        XCTAssertEqual(f.draft, "Continue pull request #39: Polish the drawer (branch polish-drawer)\nhttps://github.com/acme/harness-ios/pull/39\nThis pull request comes from a fork: fetch it with `git fetch origin pull/39/head` first.\n")
        XCTAssertNil(f.choice)
    }

    func testWorkParsing() {
        let w = Demo.gitWork
        XCTAssertEqual(w.repo, "acme/harness-ios")
        XCTAssertEqual(w.issues.first?.labels, ["bug"])
        XCTAssertEqual(w.issues.first?.comments, 2)
        XCTAssertTrue(w.pulls.last?.fork ?? false)
        XCTAssertTrue(w.pulls.last?.draft ?? false)
        XCTAssertNil(GitPR.Work(["repo": .null, "issues": [], "pulls": []]))
    }

    func testHiddenChipIsPerPullRequest() {
        let session = "test-\(UUID().uuidString)"
        let pr = GitPR.PullRequest(["number": 7])!
        XCTAssertFalse(GitPR.isHidden(pr, session: session))
        GitPR.hide(pr, session: session)
        XCTAssertTrue(GitPR.isHidden(pr, session: session))
        // A new pull request on the same session shows again.
        XCTAssertFalse(GitPR.isHidden(GitPR.PullRequest(["number": 8])!, session: session))
        UserDefaults.standard.removeObject(forKey: "gitPRHidden.\(session)")
    }
}
