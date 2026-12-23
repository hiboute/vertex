import XCTest
@testable import Harness

/// Settings parity: the server settings the panes read and write, what the app
/// applies locally, and the drafts the editors send. No live host.
@MainActor
final class WebSettingsTests: XCTestCase {
    private var calls: [(String, JSONValue)] = []
    private var answers: [String: [Result<JSONValue, Error>]] = [:]

    private func model() -> SettingsModel {
        SettingsModel { [unowned self] method, args in
            self.calls.append((method, args))
            guard var queue = self.answers[method], !queue.isEmpty else { throw HarnessError.remote(code: "stub", message: "no answer for \(method)") }
            let next = queue.removeFirst()
            self.answers[method] = queue.isEmpty ? [next] : queue
            return try next.get()
        }
    }

    private func ns(_ name: String, _ value: JSONValue, revision: Int) -> JSONValue {
        ["ns": .string(name), "schema": .null, "value": value, "user": value, "revision": .number(Double(revision)), "secrets": []]
    }

    private var describe: JSONValue {
        ["writable": true, "namespaces": [
            ns("ui-theme", ["preference": "dark", "fontSize": 18, "codeFontSize": 13], revision: 4),
            ns("ui-chat", ["transcriptView": "expanded", "collapseTiming": "next-input"], revision: 2),
            ns("ui-conversation", ["busyEnter": "steer"], revision: 1),
            ns("permission", ["defaultPreset": "workspace-write"], revision: 7),
        ]]
    }

    override func tearDown() {
        for k in [AppPrefs.appearance, AppPrefs.fontSize, AppPrefs.codeFontSize, AppPrefs.transcriptView, AppPrefs.collapseTiming, AppPrefs.busyEnter] {
            UserDefaults.standard.removeObject(forKey: k)
        }
    }

    func testLoadAppliesGeneralLocally() async {
        answers["settings/describe"] = [.success(describe)]
        let m = model()
        await m.load()
        XCTAssertEqual(m.string(WebSettings.Key.permission), "workspace-write")
        XCTAssertEqual(UserDefaults.standard.string(forKey: AppPrefs.appearance), "dark")
        XCTAssertEqual(AppPrefs.contentScale, 18.0 / 14.0, accuracy: 0.001)
        XCTAssertEqual(AppPrefs.codeScale, 13.0 / 11.0, accuracy: 0.001)
        // A legacy stored "expanded" reads as Detailed, as on the web.
        XCTAssertEqual(AppPrefs.workDetails, "detailed")
        XCTAssertTrue(AppPrefs.collapseOnNextMessage)
        XCTAssertTrue(AppPrefs.steerWhileBusy)
    }

    func testSetSendsMutateWithRevision() async throws {
        answers["settings/describe"] = [.success(describe)]
        answers["settings/mutate"] = [.success(ns("ui-chat", ["transcriptView": "compact", "collapseTiming": "next-input"], revision: 3))]
        let m = model()
        await m.load()
        let e = await m.set(WebSettings.Key.transcriptView, "compact")
        XCTAssertNil(e)
        let (method, args) = try XCTUnwrap(calls.last)
        XCTAssertEqual(method, "settings/mutate")
        XCTAssertEqual(args, ["ns": "ui-chat", "ops": [["op": "set", "path": ["transcriptView"], "value": "compact"]], "expectedRevision": 2])
        XCTAssertEqual(m.string(WebSettings.Key.transcriptView), "compact")
        XCTAssertEqual(m.namespace("ui-chat")?.revision, 3)
        XCTAssertEqual(AppPrefs.workDetails, "compact")
        // nil unsets.
        answers["settings/mutate"] = [.success(ns("ui-chat", ["collapseTiming": "next-input"], revision: 4))]
        _ = await m.set(WebSettings.Key.transcriptView, nil)
        XCTAssertEqual(calls.last?.1["ops"], [["op": "unset", "path": ["transcriptView"]]])
    }

    func testConflictReReadsAndRetriesOnce() async {
        answers["settings/describe"] = [.success(describe)]
        answers["settings/mutate"] = [.failure(HarnessError.remote(code: "settings/conflict", message: "stale")),
                                      .success(ns("ui-theme", ["preference": "light"], revision: 9))]
        let m = model()
        await m.load()
        let e = await m.set(WebSettings.Key.appearance, "light")
        XCTAssertNil(e)
        XCTAssertEqual(calls.map(\.0), ["settings/describe", "settings/mutate", "settings/describe", "settings/mutate"])
        // A rejection is the web's message.
        answers["settings/mutate"] = [.failure(HarnessError.remote(code: "settings/rejected", message: "x"))]
        let r = await m.set(WebSettings.Key.fontSize, 99)
        XCTAssertEqual(r, "The deployment did not accept these values; they were left for you to correct.")
    }

    func testPresetDefaultUsesSettingsUpdate() async {
        answers["settings/describe"] = [.success(describe)]
        answers["settings/update"] = [.success(ns("agent-preset-registry", ["selectedDefault": "redteam"], revision: 2))]
        let m = model()
        await m.load()
        _ = await m.update("agent-preset-registry", patch: ["selectedDefault": "redteam"])
        XCTAssertEqual(calls.last?.0, "settings/update")
        XCTAssertEqual(calls.last?.1, ["ns": "agent-preset-registry", "patch": ["selectedDefault": "redteam"]])
    }

    func testCatalogAndPresets() {
        let c = WebSettings.PermissionCatalog(["defaultPreset": "workspace-write", "defaultOptions": ["read-only", "workspace-write", "danger-full-access", "my-own"]])
        XCTAssertEqual(c.options.map(\.label), ["Read Only", "Workspace Write", "Full access", "My Own"])
        let p = WebSettings.presets(["presets": [["id": "standard", "isDefault": true], ["id": "ptc", "isDefault": false],
                                                  ["id": "redteam", "isDefault": false, "name": "Red Team"]]])
        XCTAssertEqual(p.map(\.title), ["Standard mode", "PTC mode", "Red Team"])
        XCTAssertEqual(p.map(\.isBuiltIn), [true, true, false])
        XCTAssertEqual(p.map(\.isCodingOnly), [false, true, false])
        XCTAssertEqual(p[2].detail, "No description.")
    }

    func testWorkDetailsPolicy() {
        let d = UserDefaults.standard
        d.removeObject(forKey: AppPrefs.transcriptView)
        XCTAssertFalse(AppPrefs.expanded(live: true, latest: true))  // never read: the app's own folded look
        d.set("verbose", forKey: AppPrefs.transcriptView)
        XCTAssertTrue(AppPrefs.expanded(live: false, latest: false))
        d.set("standard", forKey: AppPrefs.transcriptView)
        XCTAssertTrue(AppPrefs.expanded(live: true, latest: true))
        XCTAssertFalse(AppPrefs.expanded(live: false, latest: true))
        d.set("detailed", forKey: AppPrefs.transcriptView)
        d.set("completion", forKey: AppPrefs.collapseTiming)
        XCTAssertFalse(AppPrefs.expanded(live: false, latest: true))
        d.set("next-input", forKey: AppPrefs.collapseTiming)
        XCTAssertTrue(AppPrefs.expanded(live: false, latest: true))
        XCTAssertFalse(AppPrefs.expanded(live: false, latest: false))
        d.set("compact", forKey: AppPrefs.transcriptView)
        XCTAssertFalse(AppPrefs.expanded(live: true, latest: true))
    }

    // MARK: Models

    func testProviderDraftWritesOnlyChanges() throws {
        let p = try XCTUnwrap(WebSettings.Provider(["provider": "litellm", "displayName": "LiteLLM", "settingsNs": "llm-pi-ai", "settingsPath": ["providers", "litellm"]]))
        let profile: JSONValue = ["displayName": "DGX", "baseURL": "https://a/v1", "api": "openai-completions",
                                  "models": [["id": "m1", "contextWindow": 262144, "input": ["text"], "reasoningEfforts": ["low": "low"]]]]
        XCTAssertEqual(p.keyRef(profile: profile), "LITELLM_API_KEY")
        XCTAssertEqual(WebSettings.Provider.derivedRef("minimax-cn"), "MINIMAX_CN_API_KEY")
        var d = WebSettings.ProviderDraft(p, profile: profile)
        XCTAssertEqual(d.ops, [])
        d.baseURL = "https://b/v1"
        d.models[0].image = true
        let ops = d.ops
        XCTAssertEqual(ops.count, 2)
        XCTAssertEqual(ops[0], ["op": "set", "path": ["providers", "litellm", "baseURL"], "value": "https://b/v1"])
        // The model keeps the fields the form does not show.
        XCTAssertEqual(ops[1]["value"]?[0]?["reasoningEfforts"], ["low": "low"])
        XCTAssertEqual(ops[1]["value"]?[0]?["input"], ["text", "image"])
        // Restore defaults unsets the catalog; a typed key on a pi-ai provider with no key variable names it.
        d.customModels = false
        d.apiKey = "sk-test"
        XCTAssertTrue(d.ops.contains(["op": "unset", "path": ["providers", "litellm", "models"]]))
        XCTAssertTrue(d.ops.contains(["op": "set", "path": ["providers", "litellm", "apiKeyEnv"], "value": "LITELLM_API_KEY"]))
    }

    func testCustomProvider() {
        var d = WebSettings.ProviderDraft(custom: "")
        XCTAssertEqual(d.problem, "Start with a lowercase letter; then lowercase letters, digits, and dashes.")
        d.provider = "my-relay"
        d.baseURL = "https://relay.example/v1"
        XCTAssertEqual(d.problem, "A custom provider needs at least one model.")
        d.models = [WebSettings.Model(id: "gpt-x")]
        d.apiKey = "k"
        XCTAssertNil(d.problem)
        XCTAssertEqual(d.ops, [["op": "set", "path": ["providers", "my-relay"], "value": [
            "api": "openai-completions", "baseURL": "https://relay.example/v1", "apiKeyEnv": "MY_RELAY_API_KEY",
            "models": [["id": "gpt-x", "input": ["text"]]]]]])
        XCTAssertEqual(WebSettings.Model.count("256K"), 262144)
        XCTAssertEqual(WebSettings.Model.count("1M"), 1048576)
        XCTAssertNil(WebSettings.Model.count("x"))
    }

    // MARK: MCP connectors

    func testConnectorDraftPayload() {
        var d = ConnectorDraft(["id": "c1", "name": "gh", "transport": "streamable-http", "url": "https://mcp.example/mcp",
                                "headers": ["Authorization": .string(ConnectorDraft.mask)], "auth": "oauth", "oauthScopes": ["repo", "read:org"],
                                "toolCallTimeoutMs": 30000, "enabled": true])
        XCTAssertFalse(d.isNew)
        XCTAssertNil(d.problem)
        let p = d.payload
        XCTAssertEqual(p["headers"], ["Authorization": .string(ConnectorDraft.mask)])  // the mask keeps the stored value
        XCTAssertEqual(p["oauthScopes"], ["repo", "read:org"])
        XCTAssertEqual(p["command"], "")
        d.name = "bad name"
        XCTAssertEqual(d.problem, "Tool namespace: 1-32 letters, digits, \"_\" or \"-\".")
        var s = ConnectorDraft(.null)
        s.name = "fs"
        XCTAssertEqual(s.problem, "Command: the executable to spawn.")
        s.command = "npx"
        s.args = "-y\n\n@scope/server  \n"
        s.env = [.init(key: "TOKEN", value: "x"), .init(key: " ", value: "ignored")]
        XCTAssertEqual(s.payload["args"], ["-y", "@scope/server"])
        XCTAssertEqual(s.payload["env"], ["TOKEN": "x"])
        XCTAssertEqual(s.payload["url"], "")
    }

    // MARK: Through the gate

    func testMutateGoesThroughTheRPCEnvelope() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"],
                            Data(#"{"type":"server-response","rpcId":"x","result":{"ok":true,"value":{"ns":"ui-theme","value":{"preference":"light"},"revision":5}}}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let m = SettingsModel { method, args in try await rpc.call(method, args) }
        _ = await m.mutate("ui-theme", ops: [["op": "set", "path": ["preference"], "value": "light"]])
        let (req, body) = try XCTUnwrap(GateStub.seen.first)
        XCTAssertTrue(req.url?.path.hasSuffix("/api/settings/mutate") ?? false, req.url?.path ?? "")
        let sent = try JSONValue.parse(XCTUnwrap(body))
        XCTAssertEqual(sent["method"], "settings/mutate")
        XCTAssertEqual(sent.at("payload.args.ns"), "ui-theme")
    }

    // MARK: Connector OAuth (Reconnect from the phone)

    func testConnectorOAuthStatusAndStartBody() throws {
        let authorized = try XCTUnwrap(Connector(["id": "op", "name": "vault", "auth": "oauth", "enabled": true,
                                                  "oauth": ["enabled": true, "connected": true, "expiresAt": "2026-11-09T10:00:00Z"],
                                                  "status": ["state": "error", "error": "mcp-client(vault): initial connection or tool synchronization failed"]]))
        XCTAssertTrue(authorized.oauth)
        XCTAssertTrue(authorized.oauthStatus?.hasPrefix("Authorized · expires ") ?? false, authorized.oauthStatus ?? "")
        XCTAssertNotNil(authorized.oauthExpiresAt)
        // OAuth comes from the auth setting even when the oauth block says disabled.
        let pending = try XCTUnwrap(Connector(["id": "x", "auth": "oauth", "oauth": ["enabled": false, "connected": false]]))
        XCTAssertEqual(pending.oauthStatus, "Not authorized")
        let plain = try XCTUnwrap(Connector(["id": "y", "auth": "none", "status": ["state": "error", "retrying": true, "attempts": 2]]))
        XCTAssertNil(plain.oauthStatus)
        XCTAssertEqual(plain.attempts, 2)
        XCTAssertEqual(Connector.oauthStartBody(base: URL(string: "https://vertex.example.com/x")!),
                       ["origin": "https://vertex.example.com", "appReturn": "harness://mcp-oauth"])
        XCTAssertNil(Connector.oauthFailure(URL(string: "harness://mcp-oauth?connector=op&status=ok")!))
        XCTAssertEqual(Connector.oauthFailure(URL(string: "harness://mcp-oauth?status=error&error=Unknown%20state")!), "Unknown state")
    }
}
