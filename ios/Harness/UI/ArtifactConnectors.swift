import SwiftUI
import WebKit

/// Connectors for an artifact page on iPhone, iPad and the Mac, as on the web
/// (artifacts/connectors.js): the page's `window.claude.use('mcp')` posts to the
/// `vxConnectors` script handler, this bridge asks the harness
/// (`POST /api/artifacts/connectors`), and the person allows each connector once
/// for the page (`/connectors/grant`). The page never gets a token.
@MainActor @Observable
final class ArtifactConnectorBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let handlerName = "vxConnectors"

    let artifactId: String
    @ObservationIgnored private let rpc: RPCClient
    /// The connector a page is waiting for the person's OK on.
    var ask: String?
    var granted: [String] = []
    var refused: Set<String> = []
    @ObservationIgnored private var waiting: [(server: String, op: String, data: JSONValue, done: CheckedContinuation<JSONValue, Never>)] = []

    init(rpc: RPCClient, artifactId: String) {
        self.rpc = rpc
        self.artifactId = artifactId
    }

    nonisolated static func label(_ server: String) -> String { server == "github" ? "GitHub" : server }

    /// Allows (or stops) a connector for an artifact outside a page, as the Data editor's live
    /// sources do before a refresh (`POST /connectors/grant`). Returns the connectors now allowed.
    @discardableResult
    static func grant(_ rpc: RPCClient, artifactId: String, server: String, allow: Bool) async throws -> [String] {
        let v = try await rpc.http("POST", "api/artifacts/connectors/grant",
                                   json: .object(["id": .string(artifactId), "server": .string(server), "allow": .bool(allow)]), headers: ["x-harness": "1"])
        return v["granted"]?.array?.compactMap(\.string) ?? []
    }

    func loadGrants() async {
        if let v = try? await rpc.http("GET", "api/artifacts/connectors/grants", query: ["id": artifactId]) {
            granted = v["granted"]?.array?.compactMap(\.string) ?? []
        }
    }

    /// One request of the page; the answer is `{result}` or `{error: {code, message}}`, as on the web.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let body = JSONValue.from(any: message.body)
        let out = await run(op: body["op"]?.string ?? "", data: body["data"] ?? .object([:]))
        return (Self.foundation(out), nil)
    }

    private func request(op: String, data: JSONValue) async -> JSONValue {
        do {
            return try await rpc.http("POST", "api/artifacts/connectors", json: .object(["id": .string(artifactId), "op": .string(op), "data": data]), headers: ["x-harness": "1"], timeout: 150)
        } catch {
            return .object(["error": .object(["code": .string("tool_error"), "message": .string(error.localizedDescription)])])
        }
    }

    private func run(op: String, data: JSONValue) async -> JSONValue {
        let out = await request(op: op, data: data)
        let server = data["server"]?.string ?? ""
        guard out["error"]?["code"]?.string == "approval_required", !refused.contains(server) else { return out }
        // Wait for the person: Allow runs it again, Not now answers the page.
        return await withCheckedContinuation { done in
            waiting.append((server, op, data, done))
            self.ask = server
        }
    }

    /// The person's answer to `ask`.
    func decide(_ server: String, allow: Bool) async {
        ask = nil
        let queued = waiting.filter { $0.server == server }
        waiting.removeAll { $0.server == server }
        if allow {
            refused.remove(server)
            if let v = try? await rpc.http("POST", "api/artifacts/connectors/grant",
                                           json: .object(["id": .string(artifactId), "server": .string(server), "allow": .bool(true)]), headers: ["x-harness": "1"]) {
                granted = v["granted"]?.array?.compactMap(\.string) ?? granted
            }
            for w in queued { w.done.resume(returning: await request(op: w.op, data: w.data)) }
        } else {
            refused.insert(server)
            let denied: JSONValue = .object(["error": .object(["code": .string("approval_required"),
                                                              "message": .string("You did not allow \(Self.label(server)) for this page.")])])
            for w in queued { w.done.resume(returning: denied) }
        }
    }

    /// The viewer closed: every page request still waiting is answered.
    func close() {
        ask = nil
        let queued = waiting
        waiting.removeAll()
        for w in queued {
            w.done.resume(returning: .object(["error": .object(["code": .string("approval_required"), "message": .string("The viewer was closed.")])]))
        }
    }

    func stop(_ server: String) async {
        if let v = try? await rpc.http("POST", "api/artifacts/connectors/grant",
                                       json: .object(["id": .string(artifactId), "server": .string(server), "allow": .bool(false)]), headers: ["x-harness": "1"]) {
            granted = v["granted"]?.array?.compactMap(\.string) ?? []
        }
    }

    /// A JSON value as the Foundation objects WebKit hands to the page.
    static func foundation(_ v: JSONValue) -> Any {
        switch v {
        case .null: return NSNull()
        case .bool(let b): return b
        case .number(let n): return n
        case .string(let s): return s
        case .array(let a): return a.map(foundation)
        case .object(let o): return o.mapValues(foundation)
        }
    }
}

/// The OK a page asks for before it reads through a connector.
struct ArtifactConnectorAsk: View {
    var server: String
    var decide: (Bool) -> Void

    var body: some View {
        HStack(alignment: .center, spacing: Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text("This page wants to use \(ArtifactConnectorBridge.label(server))").font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                Text(server == "github" ? "It reads through your GitHub sign-in, read only. No token is given to the page."
                                        : "It reads through your \(ArtifactConnectorBridge.label(server)) connector, read only.")
                    .font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
            Spacer(minLength: Space.s)
            Button("Not now") { decide(false) }.buttonStyle(.bordered)
            Button("Allow") { decide(true) }.buttonStyle(.borderedProminent).tint(Theme.accent)
        }
        .padding(Space.m)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline))
        .shadow(color: .black.opacity(0.12), radius: 14, y: 6)
        .padding(Space.m)
        .accessibilityIdentifier("artifact.connector.ask")
    }
}
