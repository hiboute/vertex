import XCTest
@testable import Harness

/// The iPhone tabs' data: chats by agent preset, projects and project files.
final class PhoneTabsTests: XCTestCase {
    func testChatIsTheChatPresetWherever() {
        let chat = SessionSummary(["sessionId": "c1", "projections": ["values": ["title": "Hi", "agentPreset": "chat"]]])!
        let flat = SessionSummary(["sessionId": "c2", "projectionValues": ["agentPreset": "chat"]])!
        let code = SessionSummary(["sessionId": "s1", "projections": ["values": ["title": "Fix", "agentPreset": "cordis"]]])!
        let plain = SessionSummary(["sessionId": "s2"])!
        XCTAssertEqual(chat.agentPreset, "chat")
        XCTAssertEqual(flat.agentPreset, "chat")
        XCTAssertEqual(code.agentPreset, "cordis")
        XCTAssertNil(plain.agentPreset)
    }

    func testProjectParsesCountsAndDates() {
        let p = HarnessProject(["id": "p1", "name": "Infra", "icon": "🏠", "color": "#3B82F6", "workspaceId": "w1",
                                "chatCount": 12, "fileCount": 1, "lastActiveAt": "2026-11-20T03:00:00.000Z"])!
        XCTAssertEqual(p.counts, "12 chats · 1 file")
        XCTAssertNotNil(p.lastActiveAt)
        XCTAssertEqual(p.workspaceId, "w1")
        XCTAssertNil(HarnessProject(["name": "no id"]))
        let mixed = HarnessProject(["id": "p2", "chatCount": 2, "sessionCount": 5])!
        XCTAssertEqual(mixed.counts, "2 chats · 3 code sessions")
    }

    func testProjectCodeStartsFromItsRepository() {
        let linked = HarnessProject(["id": "p1", "name": "Quiz", "workspaceId": "w1", "repo": "acme/live-quiz", "git": false, "revision": 3])!
        XCTAssertEqual(linked.repo, "acme/live-quiz")
        XCTAssertEqual(linked.revision, 3)
        XCTAssertFalse(linked.isRepository)
        XCTAssertEqual(ProjectCodeStart(linked)?.git?.repo, "acme/live-quiz")
        XCTAssertEqual(ProjectCodeStart(linked)?.projectId, linked.id)
        XCTAssertNil(ProjectCodeStart(linked)?.workspaceId)
        // A repository's own folder: code sessions start there.
        let folder = HarnessProject(["id": "p2", "name": "Infra", "workspaceId": "w2", "git": ["remote": "x"]])!
        XCTAssertTrue(folder.isRepository)
        XCTAssertEqual(ProjectCodeStart(folder)?.workspaceId, "w2")
        XCTAssertNil(ProjectCodeStart(folder)?.git)
        // Neither: no code session from the project.
        XCTAssertNil(ProjectCodeStart(HarnessProject(["id": "p3", "name": "Trip"])!))
    }

    func testProjectsAreEditedNatively() {
        // The web's Projects entry opens the native Projects screen, never the web page.
        XCTAssertEqual(WebSidebar.native("Projects"), .projects)
        XCTAssertEqual(WebSidebar.entries([WebPanel(label: "Projects", svg: nil)]).first?.kind, .projects)
        let p = HarnessProject(["id": "p1", "name": "Quiz", "instructions": "Answer in French."])!
        XCTAssertEqual(p.instructions, "Answer in French.")
        let f = ProjectFile(["id": "a1", "projectId": "p1", "kind": "knowledge", "revision": 4, "inContext": true, "readable": true])!
        XCTAssertEqual(f.revision, 4)
        XCTAssertTrue(f.inContext)
        XCTAssertTrue(f.readable)
        XCTAssertEqual(Projects.colors.count, 8)
    }

    func testComputerReadsTheBridge() {
        let task: JSONValue = ["id": "t1", "text": "Book", "status": "working", "createdAt": 1, "startedAt": 2,
                               "steps": [["text": "a", "status": "succeeded"], ["text": "b", "status": "running"]],
                               "files": [["path": "Documents/a.pdf", "name": "a.pdf", "size": 3]]]
        let state = ComputerState([
            "models": [["id": "a", "name": "Astra", "note": "On the plan"], ["id": "b"]],
            "desks": [["id": "desk1", "name": "Desktop 1", "problem": .null, "task": task],
                      ["id": "desk2", "name": "Desktop 2", "problem": "Off", "task": .null]],
            "tasks": [["id": "t0", "text": "Old", "status": "done", "createdAt": 0, "endedAt": 75, "files": 2]],
        ])
        XCTAssertEqual(state.desks.map(\.id), ["desk1", "desk2"])
        XCTAssertEqual(state.models.map(\.name), ["Astra", "b"])
        XCTAssertNil(state.desks[1].task)
        XCTAssertEqual(state.desks[0].task?.progress, 0.5)
        XCTAssertEqual(state.desks[0].task?.files.map(\.name), ["a.pdf"])
        XCTAssertEqual(state.tasks[0].fileCount, 2)
        XCTAssertEqual(ComputerTask.span(75), "1 min 15 s")
    }

    func testKnowledgeIsNativeAndFilters() {
        XCTAssertEqual(WebSidebar.native("Knowledge"), .knowledge)
        XCTAssertEqual(WebSidebar.native("Runners & previews"), .runners)
        XCTAssertEqual(WebSidebar.native("Capabilities"), .capabilities)
        XCTAssertEqual(WebSidebar.native("Nod"), .nod)
        XCTAssertEqual(WebSidebar.native("OpenBot"), .openbot)
        XCTAssertEqual(WebSidebar.native("Computer"), .computer)
        XCTAssertEqual(WebSidebar.native("Investigations"), .investigations)
        XCTAssertEqual(WebSidebar.native("Today"), .today)
        XCTAssertEqual(WebSidebar.native("Compute"), .compute)
        XCTAssertEqual(WebSidebar.native("Red team"), .redteam)
        XCTAssertEqual(WebSidebar.native("Missions"), .missions)
        let v: JSONValue = .object([
            "projects": .array([.object(["id": "p1", "name": "Infra", "memoryCount": 2])]),
            "project": .object(["id": "p1", "name": "Infra", "revision": 2, "staleAfterDays": 90]),
            "proposing": .object(["enabled": true, "idleMinutes": 30]),
            "memories": .array([
                .object(["id": "a", "title": "Old", "text": "x", "status": "accepted", "updatedAt": 1000, "source": .object(["type": "note", "value": "n"])]),
                .object(["id": "b", "title": "New", "text": "y", "status": "proposed", "updatedAt": 2000]),
                .object(["id": "c", "title": "Pinned", "text": "z", "status": "accepted", "pinned": true, "updatedAt": 10]),
            ]),
        ])
        let s = KnowledgeState(v)
        XCTAssertEqual(s.staleAfterDays, 90)
        XCTAssertEqual(s.proposing, true)
        XCTAssertEqual(s.memories.first?.sourceValue, "n")
        XCTAssertEqual(KnowledgeState.filtered(s.memories, filter: .all, query: "").map(\.id), ["c", "b", "a"])
        XCTAssertEqual(KnowledgeState.filtered(s.memories, filter: .review, query: "").map(\.id), ["b"])
        XCTAssertEqual(KnowledgeState.filtered(s.memories, filter: .all, query: "old").map(\.id), ["a"])
    }

    func testFileCategories() {
        func file(_ name: String, _ mime: String, kind: String = "report") -> ProjectFile {
            ProjectFile(["id": "f", "filename": .string(name), "mime": .string(mime), "kind": .string(kind)])!
        }
        XCTAssertEqual(file("shot.png", "image/png").category, .images)
        XCTAssertEqual(file("page.html", "text/html").category, .pages)
        XCTAssertEqual(file("fix.patch", "text/plain", kind: "patch").category, .code)
        XCTAssertEqual(file("RootView.swift", "text/plain").category, .code)
        XCTAssertEqual(file("plan.md", "text/markdown").category, .docs)
        XCTAssertEqual(file("review.pdf", "application/pdf").typeLabel, "PDF")
        XCTAssertEqual(file("notes.md", "text/markdown", kind: "knowledge").typeLabel, "Knowledge")
    }

    func testAgoText() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(Ago.text(now.addingTimeInterval(-30), now: now), "this minute")
        XCTAssertEqual(Ago.text(now.addingTimeInterval(-300), now: now), "5 min ago")
        XCTAssertEqual(Ago.text(now.addingTimeInterval(-3 * 3600), now: now), "3 hours ago")
        XCTAssertEqual(Ago.text(now.addingTimeInterval(-86400 - 10), now: now), "yesterday")
        XCTAssertEqual(Ago.text(now.addingTimeInterval(-10 * 86400), now: now), "last week")
    }
}

final class DictationMergeTests: XCTestCase {
    func testMergeKeepsWhatWasTyped() {
        XCTAssertEqual(Dictation.merge(prefix: "", transcript: "Hello there"), "Hello there")
        XCTAssertEqual(Dictation.merge(prefix: "Fix", transcript: "the gate"), "Fix the gate")
        XCTAssertEqual(Dictation.merge(prefix: "Fix ", transcript: "the gate"), "Fix the gate")
        XCTAssertEqual(Dictation.merge(prefix: "Fix", transcript: "  "), "Fix")
    }
}
