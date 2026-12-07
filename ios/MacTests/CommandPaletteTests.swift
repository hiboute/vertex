import XCTest
@testable import Vertex

/// The ⌘K palette's ranking and merging (CommandPaletteSearch), and how it
/// reads the workbench, knowledge and missions answers.
final class CommandPaletteTests: XCTestCase {
    private func item(_ title: String, section: PaletteItem.Section = .pages, subtitle: String? = nil, keywords: String = "") -> PaletteItem {
        PaletteItem(id: "\(section.rawValue):" + title, section: section, title: title, subtitle: subtitle, icon: "circle",
                    keywords: keywords, target: .web(title))
    }

    private func session(_ id: String, _ title: String, minutesAgo: Double = 0) -> PaletteSession {
        PaletteSession(id: id, title: title, updatedAt: Date(timeIntervalSince1970: 1_800_000_000 - minutesAgo * 60))
    }

    // MARK: Ranking

    func testEveryWordMustMatch() {
        let deploy = item("Deploy the harness")
        XCTAssertNotNil(CommandPaletteSearch.score(deploy, "deploy harness"))
        XCTAssertNil(CommandPaletteSearch.score(deploy, "deploy mac"))
    }

    func testCaseAndAccentsAreIgnored() {
        XCTAssertNotNil(CommandPaletteSearch.score(item("Réglages"), "reglages"))
        XCTAssertNotNil(CommandPaletteSearch.score(item("Jobs"), "JOBS"))
    }

    func testExactThenPrefixThenWordThenAnywhere() {
        let rows = [item("My settings page"), item("Unsettings"), item("Settings sync"), item("Settings")]
        let ranked = CommandPaletteSearch.rank(rows, query: "settings", limit: 10).map(\.title)
        XCTAssertEqual(ranked, ["Settings", "Settings sync", "My settings page", "Unsettings"])
    }

    func testKeywordsAndSubtitleMatchButRankLower() {
        let rows = [item("Toggle browser", keywords: "steel"), item("Steel viewer")]
        XCTAssertEqual(CommandPaletteSearch.rank(rows, query: "steel", limit: 10).map(\.title), ["Steel viewer", "Toggle browser"])
    }

    func testEqualScoresKeepTheirOrderAndLimit() {
        let rows = [item("Alpha one"), item("Alpha two"), item("Alpha three")]
        XCTAssertEqual(CommandPaletteSearch.rank(rows, query: "alpha", limit: 2).map(\.title), ["Alpha one", "Alpha two"])
    }

    func testEmptyQueryKeepsEverythingInOrder() {
        let rows = [item("B"), item("A")]
        XCTAssertEqual(CommandPaletteSearch.rank(rows, query: "  ", limit: 10).map(\.title), ["B", "A"])
    }

    // MARK: Pages

    func testPagesMapNativeAndWebEntriesAndAddTheMoreMenu() {
        let nav = [NavEntry(kind: .plugins, title: "Plugins", icon: "puzzlepiece.extension", order: 0),
                   NavEntry(kind: .web("Missions"), title: "Missions", icon: "flag", order: 1)]
        let more = [NavEntry(kind: .web("Shortcut Extensions"), title: "Shortcut Extensions", icon: "command", order: 0),
                    NavEntry(kind: .web("Plugins"), title: "Plugins", icon: "puzzlepiece", order: 1)]
        let pages = CommandPaletteSearch.pages(nav: nav, more: more)
        XCTAssertEqual(pages.map(\.title), ["Plugins", "Missions", "Shortcut Extensions", "Workspaces", "Jobs", "Archived"])
        XCTAssertEqual(pages[0].target, .sheet(.plugins))
        XCTAssertEqual(pages[1].target, .web("Missions"))
        XCTAssertEqual(pages.last?.target, .sheet(.archived))
        XCTAssertEqual(CommandPaletteSearch.panel("missions", in: pages), .web("Missions"))
        XCTAssertEqual(CommandPaletteSearch.panel("Knowledge", in: pages), .web("Knowledge"))
    }

    // MARK: Sessions

    func testNoQueryListsTheMostRecentSessions() {
        let list = (0..<12).map { session("s\($0)", "Session \($0)", minutesAgo: Double($0)) }
        let rows = CommandPaletteSearch.mergeSessions(query: "", sessions: list, remote: PaletteRemote())
        XCTAssertEqual(rows.count, CommandPaletteSearch.recentSessions)
        XCTAssertEqual(rows.first?.target, .session("s0"))
    }

    func testServerHitsJoinTitleMatchesOncePerSession() {
        let list = [session("a", "Fix the deploy"), session("b", "Lunch plans"), session("c", "Notes")]
        let remote = PaletteRemote(
            query: "deploy",
            hits: [SearchHit(id: "a", snippet: "older"), SearchHit(id: "c", snippet: "the deploy failed")],
            chats: [WorkbenchHit(sessionId: "a", title: "Fix the deploy", place: "message", role: "user", snippet: "deploy now"),
                    WorkbenchHit(sessionId: "z", title: "Old deploy chat", place: "title", role: nil, snippet: "")],
            knowledge: nil)
        let rows = CommandPaletteSearch.mergeSessions(query: "deploy", sessions: list, remote: remote)
        XCTAssertEqual(rows.map(\.id), ["session:a", "session:z", "session:c"])
        XCTAssertEqual(rows[0].subtitle, "You wrote: deploy now", "the first server snippet wins")
        XCTAssertEqual(rows[1].title, "Old deploy chat", "a session not known here keeps the server's title")
        XCTAssertEqual(rows[2].title, "Notes")
        XCTAssertEqual(rows[2].subtitle, "the deploy failed")
    }

    func testAnswersToAnEarlierQueryAreIgnored() {
        let remote = PaletteRemote(query: "dep", hits: [SearchHit(id: "x", snippet: "deploy")])
        let rows = CommandPaletteSearch.mergeSessions(query: "deploy", sessions: [], remote: remote)
        XCTAssertTrue(rows.isEmpty)
    }

    func testOneLetterNeverUsesTheServer() {
        let remote = PaletteRemote(query: "d", hits: [SearchHit(id: "x", snippet: "d")])
        XCTAssertTrue(CommandPaletteSearch.mergeSessions(query: "d", sessions: [], remote: remote).isEmpty)
    }

    // MARK: Building

    func testBuildGroupsSectionsInOrderAndLeavesMissingPluginsOut() {
        let actions = [item("New chat", section: .actions)]
        let pages = [item("Knowledge"), item("Missions")]
        let missions = [MissionRow(id: "m1", title: "Ship the knowledge base", status: "running")]
        let knowledge = [KnowledgeHit(id: "k1", projectId: "p1", project: "Vertex", title: "Knowledge of deploys", kind: "memory")]
        let remote = PaletteRemote(query: "knowledge", hits: [], chats: nil, knowledge: knowledge)
        let rows = CommandPaletteSearch.build(query: "knowledge", actions: actions, needsYou: [], pages: pages,
                                              sessions: [], missions: missions, remote: remote)
        XCTAssertEqual(CommandPaletteSearch.sections(rows).map(\.section), [.pages, .knowledge, .missions])
        XCTAssertEqual(rows.first { $0.section == .knowledge }?.target, .web("Knowledge"))
        XCTAssertEqual(rows.first { $0.section == .missions }?.target, .web("Missions"))

        let offline = CommandPaletteSearch.build(query: "knowledge", actions: actions, needsYou: [], pages: pages,
                                                 sessions: [], missions: [], remote: PaletteRemote(query: "knowledge"))
        XCTAssertEqual(CommandPaletteSearch.sections(offline).map(\.section), [.pages])
    }

    func testEmptyQueryShowsActionsPagesAndRecentsButNoMissions() {
        let rows = CommandPaletteSearch.build(query: "", actions: [item("New chat", section: .actions)], needsYou: [],
                                              pages: [item("Jobs")], sessions: [session("a", "Hello")],
                                              missions: [MissionRow(id: "m", title: "Mission", status: nil)], remote: PaletteRemote())
        XCTAssertEqual(CommandPaletteSearch.sections(rows).map(\.section), [.actions, .pages, .sessions])
    }

    func testBuildKeepsOneRowPerId() {
        let twice = [item("Jobs"), item("Jobs")]
        let rows = CommandPaletteSearch.build(query: "", actions: [], needsYou: [], pages: twice, sessions: [],
                                              missions: [], remote: PaletteRemote())
        XCTAssertEqual(rows.count, 1)
    }

    // MARK: Server answers

    func testWorkbenchSearchAnswer() throws {
        let v = try JSONValue.parse(Data("""
        {"query":"deploy","results":[
          {"sessionId":"s1","title":"Fix  the\\ndeploy","where":"message","role":"assistant","seq":4,"date":null,
           "parts":[{"text":"… the ","hit":false},{"text":"deploy","hit":true},{"text":" broke","hit":false}],"titleParts":null},
          {"sessionId":"s2","title":"Deploy notes","where":"title","role":null,"parts":[],"titleParts":[]},
          {"title":"no id"}
        ],"truncated":false,"chats":2,"read":2}
        """.utf8))
        let hits = try XCTUnwrap(WorkbenchHit.parse(v))
        XCTAssertEqual(hits.count, 2)
        XCTAssertEqual(hits[0].title, "Fix the deploy")
        XCTAssertEqual(hits[0].subtitle, "Answer: … the deploy broke")
        XCTAssertNil(hits[1].subtitle)
        XCTAssertNil(WorkbenchHit.parse(["error": "nope"]), "an answer without results is not the workbench's")
    }

    func testKnowledgeAnswer() throws {
        let v: JSONValue = ["results": [
            ["kind": "artifact", "projectId": "p", "project": "Vertex", "id": "a1", "title": "Spec"],
            ["kind": "memory", "projectId": "p", "project": "Vertex", "id": "m1", "title": ""],
        ], "truncated": false]
        let hits = try XCTUnwrap(KnowledgeHit.parse(v))
        XCTAssertEqual(hits, [KnowledgeHit(id: "a1", projectId: "p", project: "Vertex", title: "Spec", kind: "artifact")])
    }

    func testMissionsAndAttentionAnswers() {
        let missions: JSONValue = ["missions": [
            ["id": "m1", "title": "Nightly", "status": "verified"],
            ["id": "m2", "objective": "Clean the logs"],
            ["id": "m3"],
        ]]
        XCTAssertEqual(MissionRow.parse(missions).map(\.title), ["Nightly", "Clean the logs"])
        let state: JSONValue = ["attention": [
            ["id": "q1", "kind": "question", "title": "Question: Deploy", "message": "Which host?", "sessionId": "s1"],
            ["id": "n1", "kind": "night", "title": "Night report", "message": ""],
        ]]
        let rows = AttentionRow.parse(state)
        XCTAssertEqual(rows.map(\.sessionId), ["s1", nil])
        XCTAssertNil(rows[1].message)
        XCTAssertTrue(MissionRow.parse(["error": "Not found"]).isEmpty)
    }
}
