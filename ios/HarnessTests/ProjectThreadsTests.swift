import XCTest
@testable import Harness

/// Projects as Claude's: the project chat, its threads by state, the banner of a thread,
/// the thread reports and the "Started a thread" cards (ProjectThreads).
final class ProjectThreadsTests: XCTestCase {
    private func thread(_ id: String, _ state: String, minutesAgo: Double, prs: [JSONValue] = [], artifacts: Int = 0) -> JSONValue {
        let at = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-minutesAgo * 60))
        return ["id": .string(id), "title": .string("Thread \(id)"), "kind": "code", "state": .string(state), "status": "",
                "startedBy": "coordinator", "updatedAt": .string(at), "repo": "acme/vertex-harness",
                "pullRequests": .array(prs), "artifacts": .number(Double(artifacts)), "coordinatorId": "c1"]
    }

    @MainActor func testTreeNestsThreadsUnderTheNewestShownProjectChat() {
        let p = ProjectThreadTree.Project(["projectId": "p1", "coordinators": ["c2", "c1"],
                                           "threads": [["id": "t1", "title": "Reduce CI", "state": "working", "progress": ["done": 2, "total": 5]],
                                                       ["id": "t2", "title": "Done one", "state": "done", "progress": ["done": 3, "total": 3]]]])!
        XCTAssertEqual(p.threads.first?.steps, "2/5")
        XCTAssertNil(p.threads.last?.steps, "no step count once done")
        let both = ProjectThreadTree.nesting([p], visible: ["c1", "c2", "t1", "x"])
        XCTAssertEqual(both.keys.sorted(), ["c2"])
        XCTAssertEqual(both.nestedIds, ["t1", "t2"])
        XCTAssertEqual(ProjectThreadTree.nesting([p], visible: ["c1"]).keys.sorted(), ["c1"], "an earlier project chat when the current one is not shown")
        XCTAssertTrue(ProjectThreadTree.nesting([p], visible: ["t1"]).isEmpty, "no project chat shown: the threads stay in their folder")
        XCTAssertNil(ProjectThreadTree.Project(["projectId": "p2", "coordinators": [], "threads": []]))
    }

    func testCodeTabGroupsProjectChatAndItsThreads() {
        let mine: JSONValue = ["id": "own", "title": "Own", "kind": "code", "state": "idle", "startedBy": "person"]
        let page = ProjectThreadsPage(["project": ["id": "p1", "name": "infra"], "coordinatorId": "c1",
                                       "threads": [thread("t1", "working", minutesAgo: 3), thread("t2", "done", minutesAgo: 60), mine]])
        let rows = [
            ProjectSessionRow(["id": "c1", "title": "infra: project chat", "preset": "coordinator", "code": true])!,
            ProjectSessionRow(["id": "c0", "title": "infra: project chat", "preset": "coordinator", "code": true])!,
            ProjectSessionRow(["id": "t1", "title": "Thread t1", "code": true])!,
            ProjectSessionRow(["id": "own", "title": "Own", "code": true])!,
            ProjectSessionRow(["id": "chat", "title": "A chat", "preset": "chat"])!,
        ]
        let g = ProjectCodeGroups.make(sessions: rows, page: page)
        XCTAssertEqual(g.projectChat?.id, "c1")
        XCTAssertEqual(g.threads.map(\.id), ["t1", "t2"])
        XCTAssertEqual(g.earlierChats.map(\.id), ["c0"])
        XCTAssertEqual(Set(g.mine.map(\.id)), ["own", "chat"])
        XCTAssertEqual(g.working, 1)
        XCTAssertTrue(g.hasGroup)
        // A harness without project threads: one flat list, as before.
        let flat = ProjectCodeGroups.make(sessions: rows, page: nil)
        XCTAssertFalse(flat.hasGroup)
        XCTAssertEqual(flat.mine.count, 5)
    }

    func testPageParsesThreadsCountsAndPullRequests() {
        let page = ProjectThreadsPage([
            "project": ["id": "p1", "name": "Infra", "repo": "acme/infra"],
            "coordinatorId": "c1",
            "counts": ["blocked": 1, "working": 2, "failed": 0, "idle": 0, "done": 4],
            "threads": [thread("t1", "blocked", minutesAgo: 2,
                               prs: [["repo": "acme/infra", "number": 882, "url": "https://github.com/acme/infra/pull/882"]],
                               artifacts: 2)],
        ])
        XCTAssertEqual(page?.projectId, "p1")
        XCTAssertEqual(page?.projectName, "Infra")
        XCTAssertEqual(page?.repo, "acme/infra")
        XCTAssertEqual(page?.coordinatorId, "c1")
        XCTAssertEqual(page?.counts, ThreadCounts(blocked: 1, working: 2, done: 4))
        let t = page?.threads.first
        XCTAssertEqual(t?.state, .blocked)
        XCTAssertEqual(t?.kind, .code)
        XCTAssertTrue(t?.startedByCoordinator ?? false)
        XCTAssertEqual(t?.pullRequests.first?.number, 882)
        XCTAssertEqual(t?.pullRequests.first?.url?.absoluteString, "https://github.com/acme/infra/pull/882")
        XCTAssertEqual(t?.chips, ["#882", "2 artifacts"])
        // An empty status says what the state means.
        XCTAssertEqual(t?.statusLine, "Waiting on you")
        XCTAssertEqual(t?.subtitle, "Blocked · Code · vertex-harness")
        // No project chat yet, no counts: counted from the threads.
        let fresh = ProjectThreadsPage(["project": ["id": "p2"], "coordinatorId": nil,
                                        "threads": [thread("a", "working", minutesAgo: 1), thread("b", "idle", minutesAgo: 1)]])
        XCTAssertNil(fresh?.coordinatorId)
        XCTAssertEqual(fresh?.counts, ThreadCounts(working: 1, idle: 1))
        XCTAssertNil(ProjectThreadsPage(["threads": []]))
        XCTAssertNil(ProjectThread(["title": "no id"]))
    }

    func testCodeStatusSaysWaitingOnce() {
        func status(_ state: String, _ line: String) -> [String]? {
            ProjectThread(["id": "a", "state": .string(state), "status": .string(line)])?.codeStatus
        }
        XCTAssertEqual(status("blocked", "Waiting on you: approve the write"), ["Waiting on you: approve the write"])
        XCTAssertEqual(status("blocked", "Which branch?"), ["Waiting for you", "Which branch?"])
        XCTAssertEqual(status("failed", "The build broke"), ["Failed", "The build broke"])
        XCTAssertEqual(status("working", "Reading the logs"), ["Reading the logs"])
    }

    func testThreadSaysWhereItRunsAndRunOnOffersTheOtherHosts() {
        XCTAssertEqual(ProjectThread(["id": "a"])?.host, ThreadHost.cloud)
        let t = ProjectThread(["id": "b", "repo": "acme/infra", "host": ["kind": "device", "name": "Mac mini", "deviceId": "m1", "path": "/Users/ada/Vertex/infra"]])
        XCTAssertEqual(t?.host.kind, .device)
        XCTAssertEqual(t?.host.symbol, "desktopcomputer")
        let mini = ThreadHostOption(["id": "m1", "kind": "device", "name": "Mac mini", "online": true, "home": "/Users/ada", "projectFolders": ["/Users/ada/Documents/Scans"]])!
        XCTAssertTrue(mini.holds(t!.host))
        XCTAssertEqual(mini.suggestedFolder(repo: "acme/infra"), "~/Documents/Scans")
        let air = ThreadHostOption(["id": "air", "kind": "device", "name": "MacBook Air", "online": false])!
        XCTAssertFalse(air.usable); XCTAssertEqual(air.note, "offline")
        XCTAssertEqual(air.suggestedFolder(repo: "acme/infra"), "~/Vertex/infra")
        let off = ThreadHostOption(["id": "m2", "kind": "device", "name": "Studio", "online": true, "allowed": false])!
        XCTAssertFalse(off.usable); XCTAssertEqual(off.note, "off in settings")
        let cloud = ThreadHostOption(["id": "cloud", "kind": "cloud", "name": "Cloud"])!
        XCTAssertTrue(cloud.usable); XCTAssertFalse(cloud.holds(t!.host)); XCTAssertTrue(cloud.holds(ThreadHost.cloud))
    }

    func testThreadsGroupByStateInListOrderNewestFirst() {
        let list = [thread("done", "done", minutesAgo: 1), thread("idle-old", "idle", minutesAgo: 600),
                    thread("work", "working", minutesAgo: 5), thread("idle-new", "idle", minutesAgo: 3),
                    thread("fail", "failed", minutesAgo: 9), thread("block", "blocked", minutesAgo: 30),
                    thread("odd", "unknown", minutesAgo: 1000)].compactMap(ProjectThread.init)
        let groups = ProjectThread.grouped(list)
        XCTAssertEqual(groups.map(\.state), [.blocked, .working, .failed, .idle, .done])
        // An unknown state reads as idle; each group is newest first.
        XCTAssertEqual(groups.first { $0.state == .idle }?.threads.map(\.id), ["idle-new", "idle-old", "odd"])
        XCTAssertTrue(ProjectThread.grouped([]).isEmpty)
    }

    func testThreadsPillSaysWhatWaitsThenWhatRuns() {
        XCTAssertEqual(ThreadCounts(blocked: 1, working: 3).pillText, "1 waiting")
        XCTAssertEqual(ThreadCounts(working: 3).pillText, "3 working")
        XCTAssertNil(ThreadCounts(idle: 2, done: 9).pillText)
        XCTAssertEqual(ThreadCounts(working: 2)[.working], 2)
    }

    func testRoleGivesTheThreadBanner() {
        let byCoordinator = SessionProjectRole(["role": "thread", "projectId": "p1", "projectName": "Infra",
                                                "coordinatorId": "c1", "startedBy": "coordinator", "resolved": false])
        XCTAssertEqual(byCoordinator?.role, .thread)
        XCTAssertEqual(byCoordinator?.coordinatorId, "c1")
        XCTAssertEqual(byCoordinator?.bannerText, "Infra · thread started by the coordinator")
        let byPerson = SessionProjectRole(["role": "thread", "projectId": "p1", "projectName": "Infra", "startedBy": "person"])
        XCTAssertEqual(byPerson?.bannerText, "Infra · thread")
        XCTAssertEqual(SessionProjectRole(["role": "coordinator", "projectId": "p1", "coordinatorId": "c1"])?.role, .coordinator)
        XCTAssertNil(SessionProjectRole(["role": nil]))
    }

    func testThreadProgressGivesTheStepsAndTheCount() {
        let role = SessionProjectRole(["role": "thread", "projectId": "p1", "title": "Group code sessions", "state": "working",
                                       "progress": ["title": "Plan", "steps": [["text": "Mockups", "state": "done"],
                                                                               ["text": "Deploy", "state": "doing"],
                                                                               ["text": "TestFlight", "state": "todo"]]]])
        XCTAssertEqual(role?.state, .working)
        XCTAssertEqual(role?.progress?.count, "1/3")
        XCTAssertEqual(role?.progress?.current, "Deploy")
        XCTAssertEqual(role?.progress?.steps.map(\.state), [.done, .doing, .todo])
        XCTAssertNil(ThreadProgress(["steps": []]))
        let row = ProjectThread(["id": "t1", "title": "x", "progress": ["steps": [["text": "a", "state": "done"]]]])
        XCTAssertEqual(row?.progress?.count, "1/1")
    }

    func testSummaryReadsEachProject() {
        let s = ProjectThreadsSummary(["projects": ["p1": ["coordinatorId": "c1", "counts": ["working": 3]],
                                                    "p2": ["coordinatorId": nil, "counts": [:]]]])
        XCTAssertEqual(s.projects["p1"]?.coordinatorId, "c1")
        XCTAssertEqual(s.projects["p1"]?.counts.working, 3)
        XCTAssertNil(s.projects["p2"]?.coordinatorId)
    }

    func testStartThreadCallBecomesACard() {
        var row = ToolRow(id: "call_1", name: "start_thread",
                          arguments: ["title": "Fix Safari export", "kind": "chat", "brief": "..."])
        var start = ThreadStart(row)
        XCTAssertEqual(start?.title, "Fix Safari export")
        XCTAssertEqual(start?.kind, .chat)
        XCTAssertNil(start?.sessionId)
        row.result = "{\"sessionId\":\"s42\",\"title\":\"Fix Safari export\",\"kind\":\"chat\",\"state\":\"working\"}"
        start = ThreadStart(row)
        XCTAssertEqual(start?.sessionId, "s42")
        XCTAssertNil(ThreadStart(ToolRow(id: "x", name: "bash", arguments: ["command": "ls"])))
        XCTAssertTrue(ThreadStart.isStartThread("project_threads__start_thread"))
        XCTAssertFalse(ThreadStart.isStartThread("restart_thread"))
    }

    func testThreadReportIsANoticeNotAUserBubble() {
        func ev(_ seq: Int, _ type: String, _ data: JSONValue) -> JSONValue {
            ["type": "event", "event": ["type": .string(type), "seq": .number(Double(seq)), "time": 1_793_820_505_000, "data": data]]
        }
        var t = Transcript()
        t.apply(frame: ["type": "snapshot", "records": [], "hasMore": false])
        t.apply(frame: ev(1, "user/message", ["content": [["type": "text", "text": "Start the export fix"]], "source": ["kind": "user"]]))
        t.apply(frame: ev(2, "user/message", ["content": [["type": "text", "text": "[Thread report]\n\n\"Fix\" ended its turn."]],
                                              "source": ["kind": "project-thread", "form": "notice", "summary": "Fix: reported"]]))
        XCTAssertEqual(t.items.count, 2)
        guard case .user = t.items[0] else { return XCTFail("the person's message is a bubble") }
        guard case .notice(let id, let text, let isError) = t.items[1] else { return XCTFail("the report is a notice") }
        XCTAssertEqual(text, "Thread report: Fix: reported")
        XCTAssertFalse(isError)
        XCTAssertEqual(t.threadReports[id]?.text, "[Thread report]\n\n\"Fix\" ended its turn.")
    }

    func testShortAge() {
        let now = Date()
        XCTAssertEqual(ThreadAgo.short(now.addingTimeInterval(-20), now: now), "now")
        XCTAssertEqual(ThreadAgo.short(now.addingTimeInterval(-120), now: now), "2m")
        XCTAssertEqual(ThreadAgo.short(now.addingTimeInterval(-3 * 3600), now: now), "3h")
        XCTAssertEqual(ThreadAgo.short(now.addingTimeInterval(-3 * 86400), now: now), "3d")
        XCTAssertEqual(ThreadAgo.short(nil, now: now), "")
    }

    func testSectionsKeepPinnedFirstAndResolvedApart() {
        var list = [thread("block", "blocked", minutesAgo: 30), thread("work", "working", minutesAgo: 5),
                    thread("idle", "idle", minutesAgo: 1), thread("done", "done", minutesAgo: 2)].compactMap(ProjectThread.init)
        list[2].pinnedAt = Date()
        let s = ThreadSections(list)
        XCTAssertEqual(s.sections.map(\.kind), [.pinned, .blocked, .working])
        XCTAssertEqual(s.sections.first?.threads.map(\.id), ["idle"])
        XCTAssertEqual(s.resolved.map(\.id), ["done"])
        XCTAssertEqual(s.sections.map(\.title), ["Pinned", "Waiting on you", "Working"])
    }

    func testFilterAndSearchKeepTheMatchingThreads() {
        let list = [thread("a", "blocked", minutesAgo: 1), thread("b", "working", minutesAgo: 1)].compactMap(ProjectThread.init)
        XCTAssertEqual(ThreadFilter.apply(list, filter: .blocked, query: "").map(\.id), ["a"])
        XCTAssertEqual(ThreadFilter.apply(list, filter: .all, query: "  thread B ").map(\.id), ["b"])
        XCTAssertEqual(ThreadFilter.apply(list, filter: .code, query: "").count, 2)
        XCTAssertTrue(ThreadFilter.apply(list, filter: .mine, query: "").isEmpty)
    }

    func testLinksByTurnAndReactionKeys() {
        let links = ThreadLink.byTurn(["turns": ["3": [["id": "t1", "title": "Fix export", "state": "working",
                                                        "progress": ["steps": [["text": "Read", "state": "done"]]]],
                                                       ["title": "no id"]],
                                                 "x": [["id": "t2"]]]])
        XCTAssertEqual(Array(links.keys), [3])
        XCTAssertEqual(links[3]?.map(\.id), ["t1"])
        XCTAssertEqual(links[3]?.first?.state, .working)
        XCTAssertEqual(links[3]?.first?.progress?.count, "1/1")
        XCTAssertEqual(ThreadReactions.key("  can you\n\n also  add a test? "), "can you also add a test")
        // As the server's messageKey: punctuation and Markdown link targets out.
        XCTAssertEqual(ThreadReactions.key("Thanks!"), "Thanks")
        XCTAssertEqual(ThreadReactions.key("See **[PR 12](https://github.com/a/b/pull/12)**, merge"), "See PR 12 merge")
        XCTAssertEqual(ThreadReactions.key(String(repeating: "a", count: 100)).count, 80)
        XCTAssertEqual(ThreadReactions.parse(["reactions": [["key": "hi", "emoji": "ok"], ["key": "x", "emoji": ""]]]), ["hi": "ok"])
    }

    func testStepsFoldDoneStepsPastFive() {
        let steps = (0..<7).map { ThreadProgress.Step(index: $0, text: "s\($0)", state: $0 < 4 ? .done : $0 == 4 ? .doing : .todo) }
        let folded = ThreadStepsFold.shown(steps, unfolded: false)
        XCTAssertEqual(folded.hidden, 3)
        XCTAssertEqual(folded.steps.map(\.index), [3, 4, 5, 6])
        XCTAssertEqual(ThreadStepsFold.shown(steps, unfolded: true).hidden, 0)
        XCTAssertEqual(ThreadStepsFold.shown(Array(steps.prefix(5)), unfolded: false).hidden, 0)
    }

    func testScheduleObjectPerKind() {
        let tz = TimeZone(identifier: "Europe/Paris")!
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let time = cal.date(from: DateComponents(year: 2026, month: 12, day: 6, hour: 9, minute: 5))!
        let weekly = ProjectScheduledTask.schedule(kind: .weekly, time: time, weekday: 1, day: 1, date: time, timeZone: tz)
        XCTAssertEqual(weekly, ["kind": "weekly", "time": "09:05", "weekdays": [1], "timeZone": "Europe/Paris"])
        let hourly = ProjectScheduledTask.schedule(kind: .hourly, time: time, weekday: 1, day: 1, date: time, timeZone: tz)
        XCTAssertEqual(hourly, ["kind": "hourly", "minute": 5, "timeZone": "Europe/Paris"])
        let once = ProjectScheduledTask.schedule(kind: .once, time: time, weekday: 1, day: 1, date: time, timeZone: tz)
        XCTAssertEqual(once["date"]?.string, "2026-12-06")
        let monthly = ProjectScheduledTask.schedule(kind: .monthly, time: time, weekday: 1, day: 15, date: time, timeZone: tz)
        XCTAssertEqual(monthly["day"]?.int, 15)
    }
}
