import XCTest
@testable import Harness

final class PluginsTests: XCTestCase {
    func testInventory() {
        let inv = PluginInventory(["managementAvailable": true, "entries": [
            ["entryId": "e2", "moduleName": "@deepseek-ai/dsh-tool-bash", "enabled": true, "fiberPhase": "active"],
            ["entryId": "e1", "moduleName": "@x/y", "meta": ["title": ["en": "Agent", "fr": "Agent FR"], "description": "Runs"],
             "enabled": false, "fiberPhase": "failed"],
            ["moduleName": "no-id"],
        ]])
        XCTAssertTrue(inv.managementAvailable)
        XCTAssertEqual(inv.entries.map(\.id), ["e1", "e2"])
        XCTAssertEqual(inv.entries.last?.title, "tool bash")
        XCTAssertEqual(inv.entries.first?.summary, "Runs")
        XCTAssertEqual(PluginInventory([:]).managementAvailable, false)
        let pkg = PluginInventory(["entries": [["entryId": "x", "moduleName": "m", "meta": ["title": "@deepseek-ai/dsh-api-remote-access"]]]])
        XCTAssertEqual(pkg.entries.first?.title, "api remote access")
    }

    func testChangeMessages() {
        XCTAssertNil(PluginChange(["changed": true, "application": "applied", "stage": "enable", "target": "x"]).message)
        XCTAssertNotNil(PluginChange(["application": "restart-required"]).message)
        XCTAssertEqual(PluginChange(["application": "failed", "error": ["code": "stop-profile"]]).message,
                       "The change failed: stop-profile")
    }

    func testSkills() {
        let s = SkillInfo.parse(["skills": [["name": "pdf", "description": "Read PDFs", "path": "/s/pdf"], ["description": "x"]]])
        XCTAssertEqual(s, [SkillInfo(name: "pdf", summary: "Read PDFs", path: "/s/pdf")])
    }
}
