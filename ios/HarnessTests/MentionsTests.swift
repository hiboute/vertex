import XCTest
@testable import Harness

/// @ mentions in the composer: when the list opens, how files rank, what a pick writes.
final class MentionsTests: XCTestCase {
    func testQueryOnlyForATrailingMention() {
        XCTAssertEqual(Mentions.query(in: "@"), "")
        XCTAssertEqual(Mentions.query(in: "look at @src/ap"), "src/ap")
        XCTAssertEqual(Mentions.query(in: "line one\n@read"), "read")
        XCTAssertNil(Mentions.query(in: "mail me at me@example.com"), "an @ inside a word is not a mention")
        XCTAssertNil(Mentions.query(in: "@src/app.ts "), "a finished mention closes the list")
        XCTAssertNil(Mentions.query(in: "no mention here"))
        XCTAssertNil(Mentions.query(in: "@\"My"), "a quoted path is left alone")
    }

    func testInsertReplacesTheQueryWithThePathAndASpace() {
        XCTAssertEqual(Mentions.insert("src/app.ts", into: "fix @ap"), "fix @src/app.ts ")
        XCTAssertEqual(Mentions.insert("README.md", into: "@"), "@README.md ")
        XCTAssertEqual(Mentions.insert("docs/My Notes.md", into: "see @no"), "see @\"docs/My Notes.md\" ")
        XCTAssertEqual(Mentions.insert("a.txt", into: "no query"), "no query")
    }

    func testFileNameMatchesRankBeforePathMatches() {
        let files = ["src/components/Button.tsx", "app/button/index.ts", "button.md", "lib/b_u_t_ton.js", "src/other.ts"]
        let r = Mentions.rank(files, query: "button")
        XCTAssertEqual(r, ["button.md", "src/components/Button.tsx", "app/button/index.ts"],
                       "file names first (shorter path first), then folders; letters merely in order do not match")
    }

    func testExactNameFirstAndLimit() {
        let files = (0..<20).map { "dir\($0)/main.swift" } + ["main.swift.orig", "x/main.swift"]
        let r = Mentions.rank(files, query: "main.swift")
        XCTAssertEqual(r.count, 8)
        XCTAssertEqual(r.first, "x/main.swift")
        XCTAssertFalse(r.contains("main.swift.orig"), "exact names fill the eight rows first")
    }

    func testEmptyQueryListsShortPathsFirst() {
        XCTAssertEqual(Mentions.rank(["a/b/c.txt", "z.txt", "a/b.txt"], query: ""), ["z.txt", "a/b.txt", "a/b/c.txt"])
    }

    func testCaseInsensitive() {
        XCTAssertEqual(Mentions.rank(["Sources/AppDelegate.swift", "README.md"], query: "appdel"), ["Sources/AppDelegate.swift"])
    }

    func testWalkAgainWhenStaleOrPartial() {
        let now = Date()
        XCTAssertTrue(Mentions.shouldWalk(loadedAt: nil, complete: false, now: now), "never listed")
        XCTAssertFalse(Mentions.shouldWalk(loadedAt: now.addingTimeInterval(-60), complete: true, now: now))
        XCTAssertTrue(Mentions.shouldWalk(loadedAt: now.addingTimeInterval(-301), complete: true, now: now), "older than five minutes")
        XCTAssertTrue(Mentions.shouldWalk(loadedAt: now.addingTimeInterval(-11), complete: false, now: now), "a partial listing is retried")
        XCTAssertFalse(Mentions.shouldWalk(loadedAt: now.addingTimeInterval(-2), complete: false, now: now), "not at every key")
    }
}
