import Foundation
import Security

/// The DGX console itself (a separate service, SPARK_CONSOLE_URL), when the server names one
/// (`/__harness/api/me` links.sparkConsole, admins only), talked
/// to directly for what the harness proxy does not carry: the full recipes
/// (benchmarks, port, served name, note, missing weights) and editing them.
/// Behind Cloudflare Access: the app signs in once in a web view and keeps the
/// `CF_Authorization` cookie in the Keychain. An optional control token (the
/// console's SWITCH_TOKEN, pasted by its owner) goes as `Authorization: Bearer`.
enum DGXConsole {
    /// The console's address as the server gave it, nil when it has none (most servers).
    /// The offline demo names one, so the DGX sign-in rows show there as on an admin's server.
    static var configured: URL? { Demo.isOn ? URL(string: "https://dgx.example") : ServerLinks.sparkConsole }
    static var isAvailable: Bool { configured != nil }
    static var base: URL { configured ?? URL(string: "https://console.invalid")! }
    static var host: String { base.host() ?? "" }

    enum Failure: Error, Equatable, LocalizedError {
        /// Access redirected to its login page, or the console said 401: sign in again.
        case signInNeeded
        case offline
        case remote(String)

        var errorDescription: String? {
            switch self {
            case .signInNeeded: "Your DGX sign-in expired. Sign in to DGX again in Settings."
            case .offline: "The DGX console did not answer."
            case .remote(let m): m
            }
        }
    }

    // MARK: Models (GET /api/control)

    struct State: Equatable {
        var nodes: [String]
        var port: Int
        var servedName: String
        var presets: [Recipe]
        var bench: [String: Bench]
        /// Recipe ids a running job is starting (`ref.preset`).
        var starting: Set<String>
        /// Recipe id served now, per Spark (`slots`).
        var serving: [String: String]

        init(_ v: JSONValue) {
            nodes = (v["nodes"]?.array ?? []).compactMap(\.string)
            port = v["port"]?.int ?? 8002
            servedName = v["served_name"]?.string ?? ""
            presets = (v["presets"]?.array ?? []).compactMap(Recipe.init)
            bench = (v["bench"]?.object ?? [:]).compactMapValues(Bench.init)
            starting = Set((v["jobs"]?.array ?? []).compactMap { j in
                ["running", "queued"].contains(j["state"]?.string ?? "") ? j.at("ref.preset")?.string : nil
            })
            var serving: [String: String] = [:]
            for (node, slot) in v["slots"]?.object ?? [:] {
                if let id = slot["id"]?.string { serving[node] = id }
            }
            self.serving = serving
        }

        var visible: [Recipe] { presets.filter { !$0.hidden } }
        var hidden: [Recipe] { presets.filter(\.hidden) }

        /// Sparks serving this recipe now.
        func servingNodes(_ id: String) -> [String] { nodes.filter { serving[$0] == id } }
    }

    struct Need: Equatable, Hashable {
        var node: String
        var model: String
    }

    struct Step: Equatable, Hashable {
        var node: String
        var cmd: String
        var wait: Int
    }

    struct Recipe: Equatable, Identifiable {
        var id: String
        var label: String
        var note: String
        var nodes: [String]
        var port: Int
        var servedName: String
        var healthNode: String
        var requires: [Need]
        var start: [Step]
        var tags: [String]
        var route: String?
        /// "repo" (presets.json), "edited" (changed on the page) or "page" (added on the page).
        var origin: String
        var hidden: Bool
        var kind: String
        var missing: [Need]
        var available: Bool
        var runsOn: [String]
        /// The whole answer, so fields the form does not show (a service's own) carry over.
        var raw: JSONValue

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            label = v["label"]?.string ?? id
            note = v["note"]?.string ?? ""
            nodes = (v["nodes"]?.array ?? []).compactMap(\.string)
            port = v["port"]?.int ?? 8002
            servedName = v["served_name"]?.string ?? ""
            healthNode = v["health_node"]?.string ?? nodes.first ?? ""
            requires = (v["requires"]?.array ?? []).compactMap { r in
                r["node"]?.string.flatMap { n in r["model"]?.string.map { Need(node: n, model: $0) } }
            }
            start = (v["start"]?.array ?? []).compactMap { s in
                s["node"]?.string.flatMap { n in s["cmd"]?.string.map { Step(node: n, cmd: $0, wait: s["wait"]?.int ?? 5) } }
            }
            tags = (v["tags"]?.array ?? []).compactMap(\.string)
            route = v["route"]?.string
            origin = v["origin"]?.string ?? "repo"
            hidden = v["hidden"]?.bool ?? false
            kind = v["kind"]?.string ?? "model"
            missing = (v["missing"]?.array ?? []).compactMap { r in
                r["node"]?.string.flatMap { n in r["model"]?.string.map { Need(node: n, model: $0) } }
            }
            available = v["available"]?.bool ?? missing.isEmpty
            runsOn = (v["runs_on"]?.array ?? []).compactMap(\.string)
            raw = v
        }

        /// "gpu-1 + gpu-2 · port 8002 · serves as jev-32b".
        var details: String {
            [nodes.joined(separator: " + "), "port \(port)", servedName.isEmpty ? nil : "serves as \(servedName)"]
                .compactMap { $0 }.joined(separator: " · ")
        }

        /// "Missing org/model on gpu-2", as the console writes it.
        var missingLine: String? {
            missing.isEmpty ? nil : "Missing " + missing.map { "\($0.model) on \($0.node)" }.joined(separator: ", ")
        }

        /// What Remove does to it, as the console's confirm says.
        var removal: (verb: String, title: String, body: String, destructive: Bool) {
            switch origin {
            case "page": ("Delete", "Delete \(label)?", "It is removed for good.", true)
            case "edited": ("Undo edits", "Undo edits to \(label)?", "It goes back to the version in presets.json.", false)
            default: ("Hide", "Hide \(label)?", "It stays in presets.json; Hidden recipes lets you show it again.", false)
            }
        }
    }

    /// The last benchmark of a recipe: throughput and first token per concurrency.
    struct Bench: Equatable {
        struct Level: Equatable {
            var aggTps: Double?
            var decodeTps: Double?
            var ttft: Double?
            var failed: Bool
        }

        var ts: Date
        var levels: [Int: Level]

        init?(_ v: JSONValue) {
            guard let ts = v["ts"]?.double else { return nil }
            self.ts = Date(timeIntervalSince1970: ts)
            var levels: [Int: Level] = [:]
            for (k, l) in v["levels"]?.object ?? [:] {
                guard let c = Int(k) else { continue }
                levels[c] = Level(aggTps: l["agg_tps"]?.double, decodeTps: l["decode_tps"]?.double,
                                  ttft: l["ttft_p50"]?.double, failed: l["error"] != nil)
            }
            self.levels = levels
        }

        /// One request at a time.
        var single: Level? { levels[1].flatMap { $0.failed ? nil : $0 } }

        /// The highest concurrency that did not fail, when there is more than one.
        var top: (Int, Level)? {
            levels.filter { !$0.value.failed && $0.key > 1 }.max { $0.key < $1.key }.map { ($0.key, $0.value) }
        }

        /// "41 tok/s, 1 at a time · 214 tok/s at 8 · 0.21 s first token".
        var summary: String {
            var parts: [String] = []
            if let s = single, let t = s.aggTps { parts.append("\(Int(t.rounded())) tok/s, 1 at a time") }
            if let (c, l) = top, let t = l.aggTps { parts.append("\(Int(t.rounded())) tok/s at \(c)") }
            if let t = single?.ttft { parts.append(String(format: "%.2f s first token", t)) }
            return parts.isEmpty ? "failed" : parts.joined(separator: " · ")
        }
    }

    // MARK: Editing (POST preset_save)

    /// The editor's fields, sent as the console's own form sends them.
    struct Draft: Equatable {
        enum Mode: Equatable { case new, edit, duplicate }

        var mode: Mode
        var original: String
        var id: String
        var label: String
        var note: String
        var nodes: [String]
        var port: Int
        var servedName: String
        var healthNode: String
        var redTeam: Bool
        var vision: Bool
        var requires: [Need]
        var start: [Step]
        /// A service's fields the form does not show, carried over as the web does.
        var extra: [String: JSONValue]
        /// Set once the id is typed: it stops following the name.
        var idTouched = false
        /// "Edit JEV 32B", "Duplicate recipe" or "New recipe", as the web titles its dialog.
        var title: String

        init(_ r: Recipe?, mode: Mode, state: State) {
            self.mode = mode
            original = mode == .edit ? (r?.id ?? "") : ""
            let first = state.nodes.first ?? "gpu-1"
            id = r?.id ?? ""
            label = r?.label ?? ""
            if mode == .duplicate { id += "-copy"; label += " (copy)" }
            note = r?.note ?? ""
            nodes = r?.nodes ?? [first]
            port = r?.port ?? state.port
            servedName = r?.servedName ?? state.servedName
            healthNode = r?.healthNode ?? first
            redTeam = r?.tags.contains("redteam") ?? false
            vision = r?.tags.contains("vision") ?? false
            requires = r?.requires ?? []
            start = r?.start.isEmpty == false ? r!.start : [Step(node: first, cmd: "", wait: 5)]
            var extra: [String: JSONValue] = [:]
            if let r, r.kind == "service" {
                extra["kind"] = "service"
                for k in ["mem_gb", "api", "container", "stop"] { if let v = r.raw[k] { extra[k] = v } }
            }
            self.extra = extra
            idTouched = mode != .new
            title = mode == .edit ? "Edit \(r?.label ?? "")" : mode == .duplicate ? "Duplicate recipe" : "New recipe"
        }


        /// The web's id from a name: lowercase, runs of other characters to "-", up to 64.
        static func slug(_ s: String) -> String {
            var out = ""
            var dash = false
            for ch in s.lowercased() {
                if ch.isASCII && (ch.isLetter || ch.isNumber || ch == "." || ch == "_" || ch == "-") {
                    out.append(ch); dash = false
                } else if !dash {
                    out.append("-"); dash = true
                }
            }
            return String(out.trimmingCharacters(in: CharacterSet(charactersIn: "-")).prefix(64))
        }

        mutating func setLabel(_ s: String) {
            label = s
            if !idTouched { id = Self.slug(s) }
        }

        /// The recipe JSON, as `readRecipe()` builds it on the web.
        var recipe: JSONValue {
            var o: [String: JSONValue] = [
                "id": .string(id.trimmingCharacters(in: .whitespaces)),
                "label": .string(label.trimmingCharacters(in: .whitespaces)),
                "note": .string(note.trimmingCharacters(in: .whitespacesAndNewlines)),
                "nodes": .array(nodes.map(JSONValue.string)),
                "port": .number(Double(port)),
                "served_name": .string(servedName.trimmingCharacters(in: .whitespaces)),
                "health_node": .string(healthNode),
                "tags": .array([redTeam ? "redteam" : nil, vision ? "vision" : nil].compactMap { $0.map(JSONValue.string) }),
                "requires": .array(requires.filter { !$0.model.trimmingCharacters(in: .whitespaces).isEmpty }
                    .map { ["node": .string($0.node), "model": .string($0.model.trimmingCharacters(in: .whitespaces))] }),
                "start": .array(start.filter { !$0.cmd.trimmingCharacters(in: .whitespaces).isEmpty }
                    .map { ["node": .string($0.node), "cmd": .string($0.cmd.trimmingCharacters(in: .whitespaces)), "wait": .number(Double($0.wait))] }),
            ]
            for (k, v) in extra { o[k] = v }
            return .object(o)
        }
    }

    enum Action: Equatable {
        case start(String, node: String?)
        case save(Draft)
        case remove(String)
        case restore(String)

        var body: JSONValue {
            switch self {
            case .start(let id, let node):
                var o: [String: JSONValue] = ["action": "preset", "preset": .string(id)]
                if let node { o["node"] = .string(node) }
                return .object(o)
            case .save(let d): return ["action": "preset_save", "recipe": d.recipe, "original": .string(d.original)]
            case .remove(let id): return ["action": "preset_remove", "preset": .string(id)]
            case .restore(let id): return ["action": "preset_restore", "preset": .string(id)]
            }
        }
    }
}

// MARK: Credentials

/// The DGX sign-in (Access cookie) and control token, in the Keychain only.
enum DGXCredentials {
    private static let tokenService = KeychainScope.service("dev.vertex.harness.dgx-token")

    static var access: StoredCookie? {
        CookieVault.load(host: DGXConsole.host).first { $0.name == "CF_Authorization" && $0.isLive(at: .now) }
    }

    static func saveAccess(jwt: String) {
        CookieVault.save([SessionCookies.access(jwt: jwt)], host: DGXConsole.host)
    }

    static func signOut() { CookieVault.clear(host: DGXConsole.host) }

    static var token: String? {
        var q = tokenQuery
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data,
              let s = String(data: d, encoding: .utf8), !s.isEmpty else { return nil }
        return s
    }

    static func saveToken(_ token: String) {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        SecItemDelete(tokenQuery as CFDictionary)
        guard !t.isEmpty else { return }
        var q = tokenQuery
        q[kSecValueData as String] = Data(t.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }

    static func clearToken() { SecItemDelete(tokenQuery as CFDictionary) }

    private static var tokenQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: tokenService, kSecAttrAccount as String: DGXConsole.host]
    }

    /// Something to try the console with.
    static var isSignedIn: Bool {
        #if DEBUG
        if Demo.isOn { return Demo.dgxSignedIn }
        #endif
        return access != nil || token != nil
    }
}

// MARK: Client

/// `GET` / `POST /api/control` on the console. Redirects are never followed:
/// Access answering with its login page means signing in again.
@MainActor
final class DGXClient {
    private let session: URLSession
    private let cookie: () -> String?
    private let token: () -> String?
    var base: URL

    init(base: URL = DGXConsole.base, configuration: URLSessionConfiguration = .ephemeral,
         cookie: @escaping () -> String? = { DGXCredentials.access?.value },
         token: @escaping () -> String? = { DGXCredentials.token }) {
        let cfg = configuration
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 30
        session = URLSession(configuration: cfg, delegate: DGXNoRedirects(), delegateQueue: nil)
        self.base = base
        self.cookie = cookie
        self.token = token
    }

    func state() async throws -> DGXConsole.State {
        DGXConsole.State(try await send("GET", body: nil))
    }

    @discardableResult
    func act(_ action: DGXConsole.Action) async throws -> JSONValue {
        try await send("POST", body: action.body)
    }

    private func send(_ method: String, body: JSONValue?) async throws -> JSONValue {
        var req = URLRequest(url: base.appending(path: "api/control"))
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let c = cookie() { req.setValue("CF_Authorization=\(c)", forHTTPHeaderField: "Cookie") }
        if let t = token() { req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
        if let body {
            // The console wants JSON (it forces a CORS preflight on the web).
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try body.encoded()
        }
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) } catch { throw DGXConsole.Failure.offline }
        guard let http = resp as? HTTPURLResponse else { throw DGXConsole.Failure.offline }
        let json = try? JSONValue.parse(data)
        switch http.statusCode {
        case 200..<300: return json ?? .null
        case 301, 302, 303, 307, 308, 401: throw DGXConsole.Failure.signInNeeded
        case 403 where json == nil: throw DGXConsole.Failure.signInNeeded  // Access's own HTML page
        default:
            throw DGXConsole.Failure.remote(RPCClient.errorMessage(json) ?? "The DGX console answered HTTP \(http.statusCode).")
        }
    }
}

private final class DGXNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
