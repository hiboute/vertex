import XCTest
@testable import Harness

/// Project settings as Claude's (ProjectSettings): what the state route answers, the
/// numbers of the Usage tab and the names of the memory files.
final class ProjectSettingsTests: XCTestCase {
    func testStateParsesSettingsModelsAndMemory() throws {
        let s = try XCTUnwrap(ProjectSettingsState([
            "project": ["id": "p1", "name": "Infra", "revision": 3, "archivedAt": "2026-12-06T10:00:00.000Z", "environmentId": "e1"],
            "settings": ["coordinatorModel": ["provider": "anthropic", "model": "claude-opus-5-5"], "threadModel": nil, "threadEffort": "high",
                         "continueOnReset": false, "paused": true, "repos": ["acme/infra"],
                         "computer": ["on": true, "folders": [["deviceId": "mac", "path": "~/GIT", "deviceName": "Mac mini"]]],
                         "debugAccess": [["projectId": "p2", "until": "2026-12-13T10:00:00.000Z"]]],
            "defaultModel": ["provider": "anthropic", "model": "claude-sonnet-5-5"],
            "models": [["provider": "anthropic", "providerName": "Anthropic", "model": "claude-sonnet-5-5", "name": "Sonnet 5.5", "efforts": ["off", "low", "high"]]],
            "memory": ["pinned": [["id": "m1", "title": "Deploy rules", "text": "Tuesdays", "status": "accepted", "pinned": true]],
                       "files": [], "characters": 9500, "charLimit": 9000, "limit": 8, "overLimit": true, "knowledge": 4, "artifacts": 2],
        ]))
        XCTAssertNotNil(s.project.archivedAt)
        XCTAssertEqual(s.project.environmentId, "e1")
        XCTAssertEqual(s.settings.coordinatorModel, ModelRef(provider: "anthropic", model: "claude-opus-5-5"))
        XCTAssertNil(s.settings.threadModel)
        XCTAssertEqual(s.settings.threadEffort, "high")
        XCTAssertFalse(s.settings.continueOnReset)
        XCTAssertTrue(s.settings.paused)
        XCTAssertEqual(s.settings.folders.first?.deviceName, "Mac mini")
        XCTAssertEqual(s.settings.debugAccess.first?.projectId, "p2")
        XCTAssertEqual(s.models.first?.efforts, ["low", "high"], "off is not an effort to pick")
        XCTAssertEqual(s.shown(nil).name, "Sonnet 5.5", "no pick shows the default model")
        XCTAssertEqual(s.shown(ModelRef(provider: "x", model: "y")).name, "y")
        XCTAssertTrue(s.memory.overLimit)
        XCTAssertEqual(s.memory.pinned.first?.fileName, "deploy-rules.md")
    }

    func testTokenTotalsTakeCacheOutOfInputOnce() {
        let a = SessionTokens(["input": 1000, "output": 200, "cached": 600, "cacheWrite": 100])
        let b = SessionTokens(["input": 50, "output": 10, "cached": 80, "cacheWrite": 0])
        let t = TokenTotals.of([a, b])
        XCTAssertEqual(t.input, 300, "input without its cache reads and writes, never below zero")
        XCTAssertEqual(t.output, 210)
        XCTAssertEqual(t.cacheRead, 680)
        XCTAssertEqual(t.cacheWrite, 100)
        XCTAssertEqual(t.total, 1290)
    }

    func testShortNumbersAndSizes() {
        XCTAssertEqual(ProjectSettingsText.short(718), "718")
        XCTAssertEqual(ProjectSettingsText.short(4000), "4K")
        XCTAssertEqual(ProjectSettingsText.short(51_700_000), "51.7M")
        XCTAssertEqual(ProjectSettingsText.short(13_700_000_000), "13.7B")
        XCTAssertEqual(ProjectSettingsText.short(250_000), "250K")
        XCTAssertEqual(ProjectSettingsText.kb(26_828), "26.2 KB")
        XCTAssertEqual(ProjectSettingsText.kb(16_384), "16 KB")
        XCTAssertEqual(ProjectSettingsText.fileName("Déploiement: règles!"), "d-ploiement-r-gles.md")
        XCTAssertEqual(ProjectSettingsText.fileName(""), "note.md")
    }

    func testRecurringKeepsOnlyTheProjectsTasks() {
        let mine = ProjectRecurring(["id": "a", "projectId": "p1", "name": "Nightly", "status": "paused", "runs": [["sessionId": "s1"]]], projectId: "p1")
        let other = ProjectRecurring(["id": "b", "projectId": "p2", "name": "Other"], projectId: "p1")
        XCTAssertEqual(mine?.active, false)
        XCTAssertEqual(mine?.runSessions, ["s1"])
        XCTAssertNil(other)
    }
}
