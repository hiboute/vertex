import XCTest
@testable import Harness

/// The DGX console client against a stubbed console: no request reaches dgx.example.com.
final class DGXConsoleTests: XCTestCase {
    private let control: JSONValue = [
        "nodes": ["gpu-1", "gpu-2"], "port": 8002, "served_name": "spark",
        "slots": ["gpu-1": ["id": "a"]],
        "jobs": [["id": "j", "state": "running", "ref": ["preset": "b"]], ["id": "k", "state": "done", "ref": ["preset": "c"]]],
        "presets": [
            ["id": "a", "label": "Alpha", "note": "n", "nodes": ["gpu-1"], "port": 8002, "served_name": "alpha", "health_node": "gpu-1",
             "origin": "edited", "hidden": false, "tags": ["redteam"], "kind": "model", "missing": [], "available": true,
             "runs_on": ["gpu-1", "gpu-2"], "requires": [["node": "gpu-1", "model": "org/a"]],
             "start": [["node": "gpu-1", "cmd": "./a.sh", "wait": 10]]],
            ["id": "b", "label": "Beta", "nodes": ["gpu-1", "gpu-2"], "port": 8003, "origin": "page", "hidden": false,
             "missing": [["node": "gpu-2", "model": "org/b"]], "available": false, "runs_on": [], "start": []],
            ["id": "c", "label": "Gamma", "nodes": ["gpu-2"], "origin": "repo", "hidden": true, "kind": "service",
             "mem_gb": 12, "api": "tts", "container": "voice", "stop": [["node": "gpu-2", "cmd": "docker rm -f voice"]],
             "start": [["node": "gpu-2", "cmd": "./voice.sh", "wait": 5]]],
        ],
        "bench": ["a": ["ts": 1_700_000_000, "levels": [
            "1": ["agg_tps": .number(41.4), "decode_tps": 43, "ttft_p50": .number(0.214)],
            "8": ["agg_tps": 214, "ttft_p50": .number(0.6)],
            "16": ["error": "timeout"]]]],
    ]

    func testParsesControlState() {
        let s = DGXConsole.State(control)
        XCTAssertEqual(s.nodes, ["gpu-1", "gpu-2"])
        XCTAssertEqual(s.visible.map(\.id), ["a", "b"])
        XCTAssertEqual(s.hidden.map(\.id), ["c"])
        XCTAssertEqual(s.servingNodes("a"), ["gpu-1"])
        XCTAssertEqual(s.starting, ["b"])
        let a = s.presets[0]
        XCTAssertEqual(a.details, "gpu-1 · port 8002 · serves as alpha")
        XCTAssertEqual(a.requires, [.init(node: "gpu-1", model: "org/a")])
        XCTAssertEqual(a.start, [.init(node: "gpu-1", cmd: "./a.sh", wait: 10)])
        XCTAssertNil(a.missingLine)
        XCTAssertEqual(s.presets[1].missingLine, "Missing org/b on gpu-2")
        XCTAssertFalse(s.presets[1].available)
        XCTAssertEqual(a.removal.verb, "Undo edits")
        XCTAssertEqual(s.presets[1].removal.title, "Delete Beta?")
        XCTAssertTrue(s.presets[1].removal.destructive)
        XCTAssertEqual(s.presets[2].removal.verb, "Hide")
    }

    func testBenchSummary() throws {
        let b = try XCTUnwrap(DGXConsole.State(control).bench["a"])
        XCTAssertEqual(b.summary, "41 tok/s, 1 at a time · 214 tok/s at 8 · 0.21 s first token")
        XCTAssertEqual(b.top?.0, 8)  // 16 failed
        XCTAssertEqual(b.ts, Date(timeIntervalSince1970: 1_700_000_000))
    }

    func testDraftDuplicateAndBody() throws {
        let s = DGXConsole.State(control)
        let dup = DGXConsole.Draft(s.presets[0], mode: .duplicate, state: s)
        XCTAssertEqual(dup.id, "a-copy")
        XCTAssertEqual(dup.label, "Alpha (copy)")
        XCTAssertEqual(dup.original, "")
        XCTAssertEqual(dup.title, "Duplicate recipe")
        let r = dup.recipe
        XCTAssertEqual(r["tags"], ["redteam"])
        XCTAssertEqual(r["start"], [["node": "gpu-1", "cmd": "./a.sh", "wait": 10]])
        XCTAssertEqual(r["port"]?.int, 8002)

        var edit = DGXConsole.Draft(s.presets[0], mode: .edit, state: s)
        XCTAssertEqual(edit.original, "a")
        XCTAssertEqual(edit.title, "Edit Alpha")
        edit.start.append(.init(node: "gpu-2", cmd: "  ", wait: 5))  // empty steps drop out
        edit.vision = true
        XCTAssertEqual(edit.recipe["start"]?.array?.count, 1)
        XCTAssertEqual(edit.recipe["tags"], ["redteam", "vision"])
        XCTAssertEqual(DGXConsole.Action.save(edit).body["original"], "a")
        XCTAssertEqual(DGXConsole.Action.save(edit).body["action"], "preset_save")

        // A service's fields the form does not show carry over.
        let svc = DGXConsole.Draft(s.presets[2], mode: .edit, state: s)
        XCTAssertEqual(svc.recipe["kind"], "service")
        XCTAssertEqual(svc.recipe["container"], "voice")
        XCTAssertEqual(svc.recipe["stop"]?.array?.count, 1)
    }

    func testNewDraftFollowsName() {
        var d = DGXConsole.Draft(nil, mode: .new, state: DGXConsole.State(control))
        XCTAssertEqual(d.nodes, ["gpu-1"])
        XCTAssertEqual(d.servedName, "spark")
        d.setLabel("Qwen3 235B, both Sparks!")
        XCTAssertEqual(d.id, "qwen3-235b-both-sparks")
        d.idTouched = true
        d.setLabel("Other")
        XCTAssertEqual(d.id, "qwen3-235b-both-sparks")
        XCTAssertEqual(DGXConsole.Draft.slug("--Ünïcode  name.v2--"), "n-code-name.v2")
    }

    func testActionBodies() {
        XCTAssertEqual(DGXConsole.Action.start("a", node: "gpu-2").body, ["action": "preset", "preset": "a", "node": "gpu-2"])
        XCTAssertEqual(DGXConsole.Action.start("a", node: nil).body, ["action": "preset", "preset": "a"])
        XCTAssertEqual(DGXConsole.Action.remove("a").body, ["action": "preset_remove", "preset": "a"])
        XCTAssertEqual(DGXConsole.Action.restore("a").body, ["action": "preset_restore", "preset": "a"])
    }

    // MARK: Client against a stub

    @MainActor
    private func client(cookie: String? = "jwt.cf", token: String? = nil) -> DGXClient {
        DGXClient(base: URL(string: "https://dgx.example")!, configuration: GateStub.configuration(),
                  cookie: { cookie }, token: { token })
    }

    @MainActor
    func testGetSendsAccessCookieAndToken() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"], try control.encoded())]
        let s = try await client(token: "tok").state()
        XCTAssertEqual(s.presets.count, 3)
        let (req, _) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertEqual(req.url?.absoluteString, "https://dgx.example/api/control")
        XCTAssertEqual(req.httpMethod, "GET")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Cookie"), "CF_Authorization=jwt.cf")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
    }

    @MainActor
    func testPostIsJSONWithoutToken() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"], Data(#"{"ok":true,"result":"hidden"}"#.utf8))]
        try await client().act(.remove("a"))
        let (req, body) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertNil(req.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(try JSONValue.parse(XCTUnwrap(body)), ["action": "preset_remove", "preset": "a"])
    }

    @MainActor
    func testAccessRedirectMeansSignIn() async {
        GateStub.script = [(302, ["Location": "https://team.cloudflareaccess.com/cdn-cgi/access/login/dgx"], Data())]
        do { _ = try await client().state(); XCTFail("expected sign-in") }
        catch { XCTAssertEqual(error as? DGXConsole.Failure, .signInNeeded) }

        GateStub.script = [(401, ["Content-Type": "application/json"], Data(#"{"error":"Sign in through Cloudflare Access, or give the control token."}"#.utf8))]
        do { try await client(cookie: nil).act(.restore("a")); XCTFail("expected sign-in") }
        catch { XCTAssertEqual(error as? DGXConsole.Failure, .signInNeeded) }
    }

    @MainActor
    func testConsoleErrorIsShown() async {
        GateStub.script = [(404, ["Content-Type": "application/json"], Data(#"{"error":"There is already a recipe with the id a."}"#.utf8))]
        do { try await client().act(.restore("a")); XCTFail("expected an error") }
        catch { XCTAssertEqual(error.localizedDescription, "There is already a recipe with the id a.") }
    }
}
