import XCTest
@testable import Harness

@MainActor
final class ProjectCacheTests: XCTestCase {
    private func project(_ name: String = "Infra", id: String = "p") -> HarnessProject {
        HarnessProject(["id": .string(id), "name": .string(name), "revision": 2,
                        "instructions": "Private instructions", "root": "/folder", "repo": "team/repo",
                        "sessionIds": ["s"], "workspaceId": "w", "chatCount": 4, "fileCount": 3])!
    }

    func testRepeatedListReadAndConcurrentRefresh() async throws {
        let index = ProjectIndex()
        var calls = 0
        let fetch = {
            calls += 1
            try await Task.sleep(for: .milliseconds(150))
            return [self.project()]
        }
        let clock = ContinuousClock()
        let start = clock.now
        let sidebar = Task { try await index.refresh(fetch: fetch) }
        let page = Task { try await index.refresh(fetch: fetch) }
        try await sidebar.value
        try await page.value
        let cold = start.duration(to: clock.now)
        XCTAssertEqual(calls, 1)
        let warm = clock.now
        for _ in 0..<100 {
            XCTAssertEqual(index.projects.first?.name, "Infra")
            try await index.refresh(fetch: fetch)
        }
        print("CACHE 150ms simulated list request, first load \(cold), 100 repeat reads \(warm.duration(to: clock.now))")
        XCTAssertEqual(calls, 1)
        try await index.refresh(force: true) { [] }
        XCTAssertTrue(index.hasList)
        XCTAssertTrue(index.projects.isEmpty)
        try await index.refresh { XCTFail("An empty list is a result too"); return [] }
    }

    func testExpiryFailureAndRetry() async throws {
        var now = Date()
        let item = ProjectRead<Int>(seconds: 15, now: { now })
        try await item.load { 1 }
        now.addTimeInterval(14)
        try await item.load { 2 }
        XCTAssertEqual(item.value, 1)
        now.addTimeInterval(1)
        do {
            try await item.load { throw HarnessError.offline }
            XCTFail("Expected an offline error")
        } catch { XCTAssertEqual(error as? HarnessError, .offline) }
        XCTAssertEqual(item.value, 1)
        try await item.load { 3 }
        XCTAssertEqual(item.value, 3)
        try await item.load(force: true) { 4 }
        XCTAssertEqual(item.value, 4)
    }

    func testEditInvalidatesAnOlderReadEvenIfItFinishesLater() async throws {
        let index = ProjectIndex()
        try await index.refresh { [self.project()] }
        let pending = Task {
            try await index.refresh(force: true) {
                XCTAssertEqual(index.projects.first?.name, "Infra")
                index.changed(["action": "project.update", "projectId": "p"],
                              response: ["project": ["id": "p", "name": "Edited", "revision": 3]])
                return [self.project("Old")]
            }
        }
        do { try await pending.value; XCTFail("Superseded read succeeded") }
        catch { XCTAssertTrue(error is CancellationError) }
        XCTAssertEqual(index.projects.first?.name, "Edited")
        XCTAssertEqual(index.projects.first?.workspaceId, "w")
        XCTAssertEqual(index.projects.first?.chatCount, 4)
        XCTAssertEqual(index.projectOf["s"], "p")
        try await index.refresh { [self.project("Confirmed")] }
        XCTAssertEqual(index.projects.first?.name, "Confirmed")
    }

    func testMutationsAndEviction() async throws {
        let index = ProjectIndex()
        try await index.refresh { [self.project()] }
        index.changed(["action": "project.new"], response: ["project": ["id": "b", "name": "Docs"], "workspaceId": "wb"])
        XCTAssertEqual(index.projects.last?.workspaceId, "wb")
        index.changed(["action": "project.pin", "projectId": "p", "pinned": true], response: [:])
        XCTAssertTrue(index.isInPinnedProject("s"))
        index.changed(["action": "project.archive", "projectId": "p", "archived": true], response: [:])
        XCTAssertFalse(index.isInPinnedProject("s"))
        XCTAssertNotNil(index.projects.first?.archivedAt)
        let cache = index.content("p")
        try await cache.files.load { [] }
        index.changed(["action": "project.remove", "projectId": "p"], response: [:])
        XCTAssertNil(cache.files.value)
        XCTAssertNil(index.projectOf["s"])
        XCTAssertEqual(index.projects.map(\.id), ["b"])
        index.visited("b")
        let first = index.content("b")
        for n in 1...6 { index.visited("p\(n)") }
        XCTAssertFalse(first === index.content("b"))
    }

    func testScopedRelaunchAndSignOut() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let disk = ProjectListDisk(url: folder.appending(path: "list.json"))
        let server = URL(string: "https://test.invalid")!
        let account = FeatureAvailability.key(base: server, login: "one")
        let index = ProjectIndex(disk: disk)
        await index.identify(server: server, login: "one")
        try await index.refresh { [self.project()] }
        index.visited("p")
        let restored = ProjectIndex(disk: disk)
        XCTAssertFalse(restored.hasList)
        await restored.identify(server: server, login: "one")
        XCTAssertTrue(restored.isPreview)
        XCTAssertNil(restored.project("p"), "The disk preview is not editable")
        XCTAssertEqual(restored.projects.first?.name, "Infra")
        XCTAssertEqual(restored.projects.first?.instructions, "")
        XCTAssertEqual(restored.projects.first?.root, "")
        XCTAssertEqual(restored.projects.first?.repo, "")
        XCTAssertEqual(restored.projects.first?.sessionIds, [])
        let different = ProjectIndex(disk: disk)
        await different.identify(server: server, login: "two")
        XCTAssertFalse(different.hasList)
        let other = ProjectIndex(disk: disk)
        await other.identify(server: URL(string: "https://other.invalid")!, login: "one")
        XCTAssertFalse(other.hasList)
        try await restored.refresh { [self.project("New")] }
        XCTAssertFalse(restored.isPreview)
        XCTAssertEqual(restored.projects.first?.name, "New")
        XCTAssertEqual(restored.project("p")?.instructions, "Private instructions")
        let details = restored.content("p")
        try await details.files.load { [] }
        restored.openRequest = "p"
        await restored.identify(server: server, login: "two")
        XCTAssertNil(restored.openRequest)
        XCTAssertNil(details.files.value)
        XCTAssertFalse(restored.hasList)
        let erased = await disk.read(scope: account)
        XCTAssertNil(erased)
        disk.write(ProjectListSnapshot(scope: account, rows: [project()], recent: [], saved: .distantPast))
        let expired = await disk.read(scope: account)
        XCTAssertNil(expired)
    }

    func testSignOutDiscardsPendingResponseAndRouting() async throws {
        let index = ProjectIndex()
        let tree = index.tree
        let content = index.content("p")
        try await index.refresh { [self.project()] }
        index.openRequest = "p"
        index.noteWaiting("p", 2)
        do {
            try await index.refresh(force: true) {
                index.reset()
                return [self.project("Previous account")]
            }
            XCTFail("A response from the previous account was accepted")
        } catch { XCTAssertTrue(error is CancellationError) }
        XCTAssertFalse(index.hasList)
        XCTAssertNil(index.openRequest)
        XCTAssertTrue(index.waiting.isEmpty)
        XCTAssertTrue(index.projectOf.isEmpty)
        XCTAssertFalse(tree === index.tree)
        XCTAssertFalse(content === index.content("p"))
    }

    func testFileAndProjectUpdatesThroughAPI() async throws {
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let index = rpc.projectIndex
        try await index.refresh { [self.project()] }
        let cache = index.content("p")
        try await cache.files.load { [ProjectFile(["id": "f", "projectId": "p"])!] }
        let response: JSONValue = ["project": ["id": "p", "name": "Updated", "revision": 3]]
        GateStub.script = [(200, ["Content-Type": "application/json"], try response.encoded())]
        try await Projects.pin(rpc, projectId: "p", pinned: true)
        XCTAssertTrue(index.isPinned("p"))
        XCTAssertTrue(cache.files.isFresh, "Pinning must not evict files")
        _ = try await Projects.update(rpc, project: project(), ["name": "Updated"])
        XCTAssertEqual(index.projects.first?.name, "Updated")
        XCTAssertFalse(index.hasFreshList)
        XCTAssertEqual(cache.files.value?.first?.id, "f")
        XCTAssertFalse(cache.files.isFresh)
        try await cache.files.load { [] }
        try await Projects.upload(rpc, projectId: "p", name: "note.txt", mime: "text/plain", data: Data())
        XCTAssertFalse(cache.files.isFresh)
        try await Projects.remove(rpc, project: project())
        XCTAssertTrue(index.projects.isEmpty)
        XCTAssertNil(cache.files.value)
    }

    func testReadsSharedAcrossInspectorAndHome() async throws {
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let body: JSONValue = ["chats": [["id": "c", "title": "Recent", "linked": true]],
                               "counts": ["memories": 2], "files": [["id": "f", "projectId": "p"]],
                               "project": ["id": "p"], "threads": []]
        GateStub.script = [(200, ["Content-Type": "application/json"], try body.encoded())]
        let content = rpc.projectIndex.content("p")
        await content.loadOverview(rpc)
        await content.loadFiles(rpc)
        try await content.loadThreads(rpc)
        XCTAssertEqual(GateStub.requests, 3)
        let next = rpc.projectIndex.content("p")
        await next.load(rpc)
        try await next.loadThreads(rpc)
        XCTAssertEqual(GateStub.requests, 3)
        XCTAssertEqual(next.overview.value?.sessions.first?.title, "Recent")
        XCTAssertEqual(next.overview.value?.linkedIds, ["c"])
        XCTAssertEqual(next.files.value?.first?.id, "f")
        XCTAssertEqual(next.threads.value?.projectId, "p")
        await next.loadFiles(rpc, force: true)
        try await next.loadThreads(rpc, force: true)
        XCTAssertEqual(GateStub.requests, 5)
    }
}
