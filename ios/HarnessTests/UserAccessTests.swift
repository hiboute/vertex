import XCTest
@testable import Harness

final class UserAccessTests: XCTestCase {
    func testReadsTheGateList() {
        let d = UserAccess(Demo.userAccess)
        XCTAssertEqual(d.people.map(\.login), ["alex-m", "sam-k"])
        XCTAssertTrue(d.people[0].isAdmin)
        XCTAssertTrue(d.people[0].isProtected)
        XCTAssertEqual(d.requests.first?.id, "7")
        XCTAssertEqual(d.requests.first?.count, 2)
        XCTAssertEqual(d.teams.first?.name, "Design")
        XCTAssertEqual(d.capacity, 16)
        XCTAssertEqual(d.people[1].limits?.ownConcurrent, 2)
        XCTAssertEqual(d.people[1].limits?.ownDaily, 500_000)
        XCTAssertNotNil(d.people[0].lastSeen)
    }

    func testFiltersByTeam() {
        let d = UserAccess(Demo.userAccess)
        XCTAssertEqual(d.shown(filter: nil).count, 2)
        XCTAssertEqual(d.shown(filter: "t1a2b3c4d5").map(\.login), ["alex-m"])
        XCTAssertEqual(d.shown(filter: "").map(\.login), ["sam-k"])
        // A team deleted since: everyone again.
        XCTAssertEqual(d.shown(filter: "tgone").count, 2)
    }

    func testWordsMatchTheWeb() {
        let d = UserAccess(Demo.userAccess)
        XCTAssertEqual(UserAccess.number(812_000), "812 k")
        XCTAssertEqual(UserAccess.number(4_200_000), "4.2 M")
        XCTAssertEqual(UserAccess.number(1_500), "1.5 k")
        XCTAssertEqual(UserAccess.week(d.people[1]), "1 chat and 64 k tokens in the last seven days")
        XCTAssertEqual(UserAccess.limitsLine(d.people[1].limits!),
                       "Answers at once: 0 running, limit 2 (own limit) · 64 k of 500 k tokens today (own limit)")
        XCTAssertTrue(UserAccess.limitsLine(d.people[0].limits!).hasSuffix("no daily limit (admins are not held by the default)"))
        XCTAssertEqual(d.defaultsLine, "The default: 4 answers at once, 2.0 M tokens per day.")
        let now = Date()
        XCTAssertEqual(UserAccess.seen(nil), "Never signed in")
        XCTAssertEqual(UserAccess.seen(now.addingTimeInterval(-60), now: now), "Active now")
        XCTAssertEqual(UserAccess.seen(now.addingTimeInterval(-30 * 60), now: now), "30 min ago")
        XCTAssertEqual(UserAccess.seen(now.addingTimeInterval(-3 * 3600), now: now), "3 h ago")
        XCTAssertEqual(UserAccess.seen(now.addingTimeInterval(-72 * 3600), now: now), "3 days ago")
    }

    func testParsesWhatIsTyped() {
        XCTAssertEqual(UserAccess.login(" @Octo-Cat "), "Octo-Cat")
        XCTAssertNil(UserAccess.login("not a name"))
        XCTAssertNil(UserAccess.login(""))
        XCTAssertEqual(UserAccess.field(""), .byDefault)
        XCTAssertEqual(UserAccess.field(" 12 "), .value(12))
        XCTAssertEqual(UserAccess.field("1.5"), .invalid)
        XCTAssertEqual(UserAccess.path(UserAccess.teamsPath, "t1", "members", "sam-k"), "__harness/api/teams/t1/members/sam-k")
    }
}
