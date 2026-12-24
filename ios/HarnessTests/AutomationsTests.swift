import XCTest
@testable import Harness

/// Automation tasks (vertex-harness#21): decoding, schedule rules, the form's
/// checks and body, and the routes against a stubbed gate. No live API.
final class AutomationsTests: XCTestCase {
    func testDecodesStateAndTasks() throws {
        let s = Automations.State(Demo.automations)
        XCTAssertEqual(s.tasks.map(\.id), ["t1", "t2", "t3"])
        XCTAssertTrue(s.anyRunning)
        let t = s.tasks[0]
        XCTAssertEqual(t.statusName, "Active")
        XCTAssertEqual(t.triggerLabels, ["Weekdays at 08:30"])
        XCTAssertEqual(t.model?.provider, "litellm")
        XCTAssertEqual(t.notifyMode, "failure")
        XCTAssertEqual(t.runs.map(\.statusName), ["Running", "Verified", "Failed"])
        XCTAssertEqual(t.runs[0].triggerName, "run now")
        XCTAssertEqual(t.runs[2].error, "The model answered HTTP 502.")
        XCTAssertEqual(t.hookURL(base: URL(string: "https://vertex.example.com/x")!), "https://vertex.example.com/__hooks/alex-m/t1")
        XCTAssertEqual(s.tasks[1].triggerLabels, ["On GitHub pull_request"])
        XCTAssertEqual(s.tasks[1].connectors, ["github"])
        XCTAssertNil(s.tasks[0].connectors)  // all connectors
        XCTAssertEqual(s.tasks[2].statusName, "Auto-disabled")
        XCTAssertEqual(s.tasks[2].triggerLabels, ["On API call"])
        XCTAssertEqual(s.options.permissions.first { $0.value == "auto" }?.asks, true)
        XCTAssertEqual(s.options.reminders, 2)
    }

    func testScheduleRulesAndLabels() {
        var r = Automations.Schedule(timeZone: "Europe/Paris")
        XCTAssertEqual(r.label, "Daily at 09:00")
        r.kind = .hourly; r.minute = 5
        XCTAssertEqual(r.label, "Hourly at :05")
        XCTAssertEqual(r.json, ["kind": "hourly", "minute": 5, "timeZone": "Europe/Paris"])
        r.kind = .weekly; r.weekdays = [4, 1]; r.time = "08:30"
        XCTAssertEqual(r.label, "Every Mon, Thu at 08:30")
        XCTAssertEqual(r.json, ["kind": "weekly", "time": "08:30", "weekdays": [1, 4], "timeZone": "Europe/Paris"])
        r.kind = .monthly; r.day = 31
        XCTAssertEqual(r.label, "Monthly on day 31 at 08:30")
        r.kind = .once; r.date = "2026-12-24"
        XCTAssertEqual(r.json, ["kind": "once", "time": "08:30", "date": "2026-12-24", "timeZone": "Europe/Paris"])
        XCTAssertEqual(Automations.Schedule(["kind": "weekdays", "time": "07:00", "timeZone": "UTC"])?.label, "Weekdays at 07:00")
        XCTAssertNil(Automations.Schedule(["kind": "yearly"]))
    }

    func testUntil() {
        let now = Date()
        XCTAssertEqual(Automations.until(now.addingTimeInterval(90), now: now), "in 2 min")
        XCTAssertEqual(Automations.until(now.addingTimeInterval(3 * 3600), now: now), "in 3 h")
        XCTAssertEqual(Automations.until(now.addingTimeInterval(2 * 86400), now: now), "in 2 d")
    }

    func testDraftChecksAndBody() throws {
        var d = Automations.Draft(timeZone: "Europe/Paris")
        XCTAssertEqual(d.problem, "Name is required.")
        d.name = "Nightly check"
        XCTAssertEqual(d.problem, "Instructions are required.")
        d.prompt = "  Check the backups.  "
        d.schedule = nil
        XCTAssertEqual(d.problem, "Add at least one trigger.")
        d.github = .init(events: ["push"], repo: "not a repo")
        XCTAssertEqual(d.problem, "Repository: owner/name, or empty for any repository.")
        d.github?.repo = "acme/app"
        d.notifyMode = "failure"
        XCTAssertEqual(d.problem, "Webhook URL: http:// or https://.")
        d.notifyURL = "https://ntfy.example/x"
        d.model = "litellm/qwen3-coder"
        d.connectors = ["github"]
        XCTAssertNil(d.problem)
        XCTAssertEqual(d.task, [
            "name": "Nightly check", "prompt": "Check the backups.", "schedule": nil,
            "github": ["events": ["push"], "repo": "acme/app", "actions": []], "api": false,
            "permission": nil, "model": ["provider": "litellm", "model": "qwen3-coder"], "workspaceId": nil,
            "connectors": ["github"], "notify": ["mode": "failure", "url": "https://ntfy.example/x"],
            "capabilityProfileId": nil, "checks": [],
        ])
        // Acceptance checks follow the kit's rules; a profile and the checks go with the task.
        d.checks = [.new()]
        XCTAssertEqual(d.problem, "Check 1: add the file path.")
        d.checks[0].fields.values["path"] = "../out.md"
        XCTAssertEqual(d.problem, "Check 1: the path is relative to the task workspace.")
        d.checks[0].fields.values["path"] = "reports/out.md"
        d.capabilityProfileId = "readonly"
        XCTAssertNil(d.problem)
        XCTAssertEqual(d.task["capabilityProfileId"], "readonly")
        XCTAssertEqual(d.task["checks"]?.array?.first?["path"], "reports/out.md")
        // Editing keeps the task's fields; a draft from "Describe it" fills name, prompt and schedule.
        let t = try XCTUnwrap(Automations.State(Demo.automations).tasks.first)
        let e = Automations.Draft(t)
        XCTAssertEqual(e.id, "t1")
        XCTAssertEqual(e.model, "litellm/qwen3-coder")
        XCTAssertEqual(e.schedule?.kind, .weekdays)
        let g = Automations.Draft(draft: ["name": "CI", "prompt": "p", "schedule": ["kind": "hourly", "minute": 15, "timeZone": "UTC"]], timeZone: "UTC")
        XCTAssertEqual(g.schedule?.label, "Hourly at :15")
    }

    func testActionBodies() {
        var d = Automations.Draft(timeZone: "UTC")
        d.id = "t9"; d.name = "n"; d.prompt = "p"
        XCTAssertEqual(Automations.Action.update(d).body["id"], "t9")
        XCTAssertEqual(Automations.Action.create(d).body["action"], "create")
        XCTAssertEqual(Automations.Action.run("t1", input: "range a..b").body, ["action": "run", "id": "t1", "input": "range a..b"])
        XCTAssertEqual(Automations.Action.run("t1", input: "").body, ["action": "run", "id": "t1"])
        XCTAssertEqual(Automations.Action.rotate("t1").body, ["action": "rotate", "id": "t1"])
        XCTAssertEqual(Automations.Action.delete("t1").body, ["action": "delete", "id": "t1"])
        XCTAssertEqual(Automations.Action.verify("t1", runId: "r2").body, ["action": "verify", "id": "t1", "runId": "r2"])
    }

    func testEvidenceAndProfiles() throws {
        let s = Automations.State(Demo.automations)
        let t = try XCTUnwrap(s.tasks.first)
        XCTAssertFalse(t.checks.isEmpty)
        XCTAssertNotNil(t.capabilityProfileId)
        XCTAssertFalse(s.options.capabilityProfiles.isEmpty)
        let run = try XCTUnwrap(t.runs.first { $0.receipt != nil })
        XCTAssertEqual(run.statusName, "Verified")
        XCTAssertEqual(run.receipt?.checks.isEmpty, false)
        XCTAssertEqual(Automations.Draft(t).checks.count, t.checks.count)
    }

    // MARK: Routes against the stub

    @MainActor
    func testRoutes() async throws {
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        GateStub.script = [(200, ["Content-Type": "application/json"], Data(#"{"tasks":[],"options":{"timeZone":"UTC"}}"#.utf8))]
        let s = try await Automations.state(rpc)
        XCTAssertEqual(s.options.timeZone, "UTC")
        XCTAssertTrue(GateStub.seen[0].0.url?.path.hasSuffix("/api/automations/state") ?? false)

        GateStub.script = [(200, ["Content-Type": "application/json"], Data(#"{"task":{"id":"t1","name":"n","status":"paused"}}"#.utf8))]
        let t = try await Automations.act(rpc, .pause("t1"))
        XCTAssertEqual(t?.status, "paused")
        let (req, body) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertTrue(req.url?.path.hasSuffix("/api/automations/act") ?? false)
        XCTAssertEqual(try JSONValue.parse(XCTUnwrap(body)), ["action": "pause", "id": "t1"])

        GateStub.script = [(200, ["Content-Type": "application/json"], Data(#"{"draft":{"name":"CI","prompt":"p","schedule":{"kind":"daily","time":"08:00","timeZone":"UTC"}}}"#.utf8))]
        let d = try await Automations.draft(rpc, description: "every day at 8", timeZone: "UTC")
        XCTAssertEqual(d["name"], "CI")
        XCTAssertEqual(try JSONValue.parse(XCTUnwrap(GateStub.seen.first?.1)), ["description": "every day at 8", "timeZone": "UTC"])

        // A bad input answers {error} with 400: its message.
        GateStub.script = [(400, ["Content-Type": "application/json"], Data(#"{"error":"A task needs at least one trigger."}"#.utf8))]
        do { try await Automations.act(rpc, .create(.init(timeZone: "UTC"))); XCTFail("expected an error") }
        catch { XCTAssertEqual(error.localizedDescription, "A task needs at least one trigger.") }

        // A harness without the page: 404, so the app falls back to the reminders.
        GateStub.script = [(404, ["Content-Type": "text/plain"], Data("not found".utf8))]
        do { _ = try await Automations.state(rpc); XCTFail("expected 404") }
        catch HarnessError.remote(let code, _) { XCTAssertEqual(code, "http-404") }
    }
}
