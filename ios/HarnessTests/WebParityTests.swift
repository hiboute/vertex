import XCTest
@testable import Harness

final class WebParityTests: XCTestCase {
    // MARK: + menu

    func testMenuFollowsWebSections() {
        let rows = CommandMenu.rows(commands: Demo.commands.compactMap(SlashCommand.init), session: true, camera: false)
        XCTAssertEqual(rows.filter { $0.section == .add }.map(\.id), ["file", "photos", "goal", "plan", "feedback"])
        XCTAssertEqual(rows.filter { $0.section == .commands }.map(\.id), ["compact", "permission", "model", "export", "release-notes"])
        let byId = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
        XCTAssertEqual(byId["goal"]?.action, .insert("/goal "))
        XCTAssertEqual(byId["compact"]?.action, .run("/compact"))
        XCTAssertEqual(byId["permission"]?.action, .permission)
        XCTAssertEqual(byId["export"]?.action, .export)
        XCTAssertEqual(byId["model"]?.action, .model)
        XCTAssertEqual(byId["export"]?.subtitle, "Download this Session log as a ZIP archive")
        // Plugin commands keep their catalog copy and have no icon.
        XCTAssertEqual(byId["release-notes"]?.subtitle, "Draft release notes from the merged PRs")
        XCTAssertNil(byId["release-notes"]?.icon)
        XCTAssertEqual(byId["release-notes"]?.action, .insert("/release-notes "))
    }

    func testMenuOmitsMissingCommandsAndHonorsDefinition() {
        let cmds = [SlashCommand(name: "compact", summary: "x", definitionId: "@deepseek-ai/dsh-command-compact"),
                    SlashCommand(name: "goal", summary: "Someone else's goal", definitionId: "@other/goal"),
                    SlashCommand(name: "ping", summary: "Ping")]
        let rows = CommandMenu.rows(commands: cmds, session: true, camera: true)
        XCTAssertEqual(rows.map(\.id), ["file", "photos", "camera", "compact", "model", "ping"])
        XCTAssertEqual(rows.last?.action, .run("/ping"))
    }

    func testNewSessionMenu() {
        let rows = CommandMenu.rows(commands: [], session: false, camera: false)
        XCTAssertEqual(rows.map(\.id), ["file", "photos", "goal", "plan", "feedback", "compact", "permission", "model", "export"])
        let byId = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
        XCTAssertEqual(byId["goal"]?.action, .insert("/goal "))
        XCTAssertNil(byId["goal"]?.disabledReason)
        XCTAssertNotNil(byId["compact"]?.disabledReason)
        XCTAssertNotNil(byId["export"]?.disabledReason)
        XCTAssertNil(byId["permission"]?.disabledReason)
    }

    func testCommandDescriptor() {
        let c = SlashCommand(["name": "plan", "definitionId": "d", "description": "P", "input": ["hint": "[off]"]])
        XCTAssertEqual(c?.inputHint, "[off]")
        XCTAssertTrue(c?.hasInput ?? false)
        XCTAssertFalse(SlashCommand(["name": "compact"])?.hasInput ?? true)
        XCTAssertTrue(SlashCommand(["name": "x", "input": [:]])?.hasInput ?? false)
        XCTAssertNil(SlashCommand(["description": "no name"]))
    }

    // MARK: Drawer

    func testNavEntriesFromInventory() {
        let inv: JSONValue = ["entries": [
            ["entryId": "1", "moduleName": "@local/mcp-connectors", "enabled": true, "fiberPhase": "active"],
            ["entryId": "2", "moduleName": "@deepseek-ai/dsh-client-ui-schedule", "enabled": true],
            ["entryId": "3", "moduleName": "@x/broken", "enabled": true, "fiberPhase": "failed"],
        ]]
        let active = NavEntry.activeModules(inv)
        XCTAssertEqual(active, ["@local/mcp-connectors", "@deepseek-ai/dsh-client-ui-schedule"])
        XCTAssertEqual(NavEntry.entries(activeModules: active).map(\.kind), [.plugins, .connectors, .automation])
        XCTAssertEqual(NavEntry.entries(activeModules: []).map(\.kind), [.plugins])
    }

    // MARK: Plugins page

    private func bundle(_ name: String, official: Bool = false, enabled: Bool = false, installed: Bool = false,
                        error: String? = nil) -> PluginBundle {
        var o: [String: JSONValue] = ["name": .string(name), "official": .bool(official), "enabled": .bool(enabled),
                                      "installed": .bool(installed)]
        if let error { o["error"] = .string(error) }
        return PluginBundle(.object(o))!
    }

    func testPluginsGrouping() {
        let bundles = [
            bundle("@deepseek-ai/dsh-base", official: true, enabled: true, installed: true),
            bundle("@deepseek-ai/dsh-experimental-voice-input-bundle", official: true),
            bundle("@deepseek-ai/dsh-experimental-agent-team-profile", official: true, enabled: true),
            bundle("@deepseek-ai/dsh-experimental-terminal-bundle", official: true),
            bundle("@deepseek-ai/dsh-experimental-session-search", official: true, enabled: true),
            bundle("@local/zeta", installed: true),
            bundle("@local/alpha", enabled: true, installed: true),
            bundle("@local/not-installed"),
            bundle("@local/broken", error: "boom"),
        ]
        let page = PluginsPage(bundles: bundles, servedNamespaces: ["agent-loop", "bash-sandbox"])
        XCTAssertEqual(page.builtIn.map(\.id), ["agent-loop", "shell"])
        XCTAssertEqual(page.experimental.map(\.name), [
            "@deepseek-ai/dsh-experimental-agent-team-profile", "@deepseek-ai/dsh-experimental-voice-input-bundle",
            "@deepseek-ai/dsh-experimental-session-search",
        ])
        XCTAssertEqual(page.experimentalAll.count, 4)
        XCTAssertEqual(page.installed.map(\.name), ["@local/alpha", "@local/broken", "@local/zeta"])
        XCTAssertFalse(page.discoverAvailable)
        XCTAssertTrue(page.experimental[0].isExperimental)
        XCTAssertFalse(page.installed.first { $0.name == "@local/broken" }!.canToggle)

        let market = PluginsPage(bundles: [bundle(PluginsPage.marketBundle, official: true, enabled: true)], servedNamespaces: [])
        XCTAssertTrue(market.discoverAvailable)
    }

    func testBundleTitles() {
        let b = PluginBundle(["name": "@deepseek-ai/dsh-experimental-voice-input-bundle",
                              "meta": ["title": ["en": "Voice input"], "description": "Talk to the agent"]])!
        XCTAssertEqual(b.title, "Voice input")
        XCTAssertEqual(b.summary, "Talk to the agent")
        XCTAssertEqual(PluginBundle.shortName("@deepseek-ai/dsh-host-git"), "git")
        XCTAssertEqual(PluginBundle(["name": "@local/thing"])?.title, "thing")
    }

    // MARK: Automation tasks

    func testScheduleRecords() {
        let daily = ScheduleTask(["id": "a", "sessionId": "s", "title": "Standup", "prompt": "Summarize", "kind": "daily",
                                  "time": "09:00", "timeZone": "Europe/Paris", "scheduledAt": 1_800_000_000_000,
                                  "status": "active", "lastDelivery": ["deliveredAt": 1_799_000_000_000]])!
        XCTAssertEqual(daily.rule, "Every day at 09:00 (Europe/Paris)")
        XCTAssertTrue(daily.active)
        XCTAssertEqual(daily.nextRun, Date(timeIntervalSince1970: 1_800_000_000))
        XCTAssertNotNil(daily.lastDelivered)
        XCTAssertEqual(ScheduleTask.describe(["kind": "every", "everySeconds": 7200]), "Every 2 hours")
        XCTAssertEqual(ScheduleTask.describe(["kind": "every", "everySeconds": 60]), "Every 1 minute")
        XCTAssertEqual(ScheduleTask.describe(["kind": "weekly", "weekdays": [1, 5], "time": "08:30"]), "Every Mon, Fri at 08:30")
        XCTAssertEqual(ScheduleTask.describe(["kind": "cron", "expression": "0 * * * *"]), "Cron 0 * * * *")
        XCTAssertEqual(ScheduleTask.describe(["kind": "after", "afterSeconds": 30]), "Once")
        XCTAssertFalse(ScheduleTask(["id": "b", "sessionId": "s", "status": "inactive"])!.active)
        XCTAssertNil(ScheduleTask(["sessionId": "s"]))
        XCTAssertNil(ScheduleTask(["id": "c"])?.sessionId)
    }

    // MARK: Connectors

    func testConnectors() {
        let c = Connector(["id": "gh", "name": "GitHub", "transport": "http", "url": "https://api.example/mcp", "auth": "oauth",
                           "oauth": ["enabled": true, "connected": false], "enabled": true,
                           "status": ["state": "error", "tools": 0, "error": "401"]])!
        XCTAssertEqual(c.state, "error")
        XCTAssertEqual(c.error, "401")
        XCTAssertTrue(c.needsAuthorization)
        let local = Connector(["id": "fs", "transport": "stdio", "command": "npx", "args": ["-y", "server-fs"],
                               "enabled": true, "status": ["state": "ready", "tools": [["name": "read"], ["name": "write"]]]])!
        XCTAssertEqual(local.name, "fs")
        XCTAssertEqual(local.target, "npx -y server-fs")
        XCTAssertEqual(local.tools, 2)
        XCTAssertFalse(local.needsAuthorization)
        XCTAssertEqual(Connector(["id": "x", "enabled": false])?.state, "disabled")
    }
}
