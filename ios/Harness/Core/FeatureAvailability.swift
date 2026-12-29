import Foundation
import Observation

/// Server features that come from optional dsh plugins (hiboute/vertex-plugins):
/// each person installs them or not, so the apps show a feature's tabs, menu
/// entries, buttons and background calls only while its plugin answers.
/// Voice (`/api/voice`, read aloud: ReadAloud reads its profile itself) is a plugin
/// too, with no screen of its own.
enum ServerFeature: String, CaseIterable, Sendable {
    /// Projects: project-memory, project-threads, project-settings, capability-profiles.
    case projects
    /// Artifacts (`/api/artifacts`).
    case artifacts
    /// Automation tasks (`/api/automations`).
    case automations
    /// Workbench (`/api/workbench`): Today's feed, inbox, capture, journal and the drafts kept on the server.
    case workbench
    /// Chat mode (plugins/chat, `/api/chat-mode`).
    case chatMode
    /// Git PR status (`/api/git-pr-status`).
    case gitPRStatus
    /// Runners & environments (plugins/runners: runtime-tools and environments): the
    /// Runners page, the place and repository pickers of a new session, saved
    /// environments, Move session, the environment setup card and this Mac as a runner.
    case runners
    /// MCP connectors (`/api/mcp-connectors`).
    case connectors
    /// Sub-agent models (`/api/subagent-models`): the composer's Sub-agents chip.
    case subagentModels
    /// Harness adapter (`/api/harness-adapter`): the composer's Adapter switch.
    case harnessAdapter
    /// Short sidebar (`/api/sidebar-more`): which pages stay in the sidebar, the others under More.
    case sidebarMore
    /// Writing help (`/api/writing`): what the Vertex keyboard asks, in every app.
    case writing

    /// A GET with no side effect that the plugin answers, even with a JSON
    /// error (a missing parameter); without the plugin dsh answers a plain 404.
    var probePath: String {
        switch self {
        case .projects: "api/project-memory/projects"
        case .artifacts: "api/artifacts/pins"
        case .automations: "api/automations/state"
        case .workbench: "api/workbench/state"
        case .chatMode: "api/chat-mode/space"
        case .gitPRStatus: "api/git-pr-status/session"
        case .runners: "api/environments/state"
        case .connectors: "api/mcp-connectors/connectors"
        // Both answer a JSON 400 without a session id.
        case .subagentModels: "api/subagent-models/state"
        case .harnessAdapter: "api/harness-adapter/state"
        case .sidebarMore: "api/sidebar-more/state"
        // 200 with the models, or a JSON 503 on a server with no model service.
        case .writing: "api/writing/models"
        }
    }

    /// The feature that serves a route (`api/automations/state`, `/api/project-threads/tree`), if any.
    static func of(path: String) -> ServerFeature? {
        let p = path.hasPrefix("/") ? String(path.dropFirst()) : path
        let prefixes: [(String, ServerFeature)] = [
            ("api/project-memory", .projects), ("api/project-threads", .projects),
            ("api/project-settings", .projects), ("api/capability-profiles", .projects),
            ("api/artifacts", .artifacts), ("api/automations", .automations),
            ("api/workbench", .workbench), ("api/chat-mode", .chatMode),
            ("api/git-pr-status", .gitPRStatus),
            ("api/runtime-tools", .runners), ("api/environments", .runners),
            ("api/mcp-connectors", .connectors),
            ("api/subagent-models", .subagentModels), ("api/harness-adapter", .harnessAdapter),
            ("api/sidebar-more", .sidebarMore), ("api/writing", .writing),
        ]
        return prefixes.first { p == $0.0 || p.hasPrefix($0.0 + "/") || p.hasPrefix($0.0 + "?") }?.1
    }

    /// The feature behind a drawer or sidebar entry the app draws natively, if any.
    static func of(_ kind: NavEntry.Kind) -> ServerFeature? {
        switch kind {
        case .projects, .knowledge, .capabilities: .projects
        case .artifacts: .artifacts
        case .automation: .automations
        case .today: .workbench
        case .runners: .runners
        case .connectors: .connectors
        default: nil
        }
    }
}

/// Which optional features this harness offers the signed-in person: one GET
/// per feature (`ServerFeature.probePath`), asked once per server and account,
/// then again on a refresh (launch, foreground, pull to refresh) at most once a
/// minute, so a plugin installed later shows up. A feature is hidden only once
/// known to be missing (a plain 404, or an admin switch); unknown (offline, a
/// cold start) keeps it shown, as before. The last answers are kept per server
/// and account for the next launch.
/// Not through RPCClient.http: a probe never signs the app out or waits for a cold start.
@MainActor @Observable
final class FeatureAvailability {
    enum State: String, Sendable { case unknown, available, missing }

    static let shared = FeatureAvailability()
    /// A refresh asks again when the last answers are older than this.
    nonisolated static let recheckAfter: TimeInterval = 60

    private(set) var states: [ServerFeature: State] = [:]
    @ObservationIgnored private var key: String?
    @ObservationIgnored private var checkedAt: Date?
    @ObservationIgnored private var checking = false
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        // The last server and account's answers until the first check: a
        // missing feature stays hidden from launch.
        if let last = defaults.string(forKey: Self.lastKey), last.hasPrefix(Config.baseURL.absoluteString + "|") { adopt(last) }
    }

    nonisolated private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 15
        return URLSession(configuration: cfg, delegate: FeatureNoRedirects(), delegateQueue: nil)
    }()

    func state(_ feature: ServerFeature) -> State { states[feature] ?? .unknown }

    /// Whether the app shows the feature's entry points: unless it is known missing.
    func offers(_ feature: ServerFeature) -> Bool {
        if Demo.isOn { return !Demo.missing.contains(feature.rawValue) }
        return state(feature) != .missing
    }

    /// `entries` without those of a feature known missing.
    func offered(_ entries: [NavEntry]) -> [NavEntry] {
        entries.filter { e in ServerFeature.of(e.kind).map { self.offers($0) } ?? true }
    }

    /// Ask every feature again: on the store's refresh (`force` skips the minute's wait).
    func check(_ store: HarnessStore, force: Bool = false) async {
        if Demo.isOn { return }
        guard store.auth.state == .signedIn else { return }
        let key = Self.key(base: Config.baseURL, login: store.account?.login)
        adopt(key)
        if !force, let checkedAt, Date().timeIntervalSince(checkedAt) < Self.recheckAfter { return }
        guard !checking else { return }
        checking = true
        defer { checking = false }
        let cookie = store.auth.cookieHeader
        let base = Config.baseURL
        // The Projects probe is the full list endpoint. A successful recent
        // list fetch already proves this route exists.
        let listed = !force && store.projectIndex.hasFreshList
        let answers = await withTaskGroup(of: (ServerFeature, State?).self, returning: [ServerFeature: State].self) { group in
            for feature in ServerFeature.allCases {
                if feature == .projects && listed { continue }
                group.addTask { (feature, await Self.probe(feature, base: base, cookie: cookie)) }
            }
            var out: [ServerFeature: State] = listed ? [.projects: .available] : [:]
            for await (feature, state) in group { if let state { out[feature] = state } }
            return out
        }
        // Another server or account while asking: these answers are not about it.
        guard self.key == key else { return }
        apply(answers)
        if answers.count == ServerFeature.allCases.count { checkedAt = Date() }
    }

    /// A feature's call found its route missing (the plugin was removed since
    /// the last check): hide its entry points until a check finds it again.
    func noteMissing(_ feature: ServerFeature) {
        guard !Demo.isOn, states[feature] != .missing else { return }
        apply([feature: .missing])
    }

    /// Throws the plain 404 of a missing route, without asking, when `feature` is known missing.
    func require(_ feature: ServerFeature) throws {
        guard offers(feature) else { throw HarnessError.remote(code: "http-404", message: RPCClient.missingRoute) }
    }

    /// Whether `error` is the plain 404 of a route the harness does not have
    /// (RPCClient.http), as opposed to the route's own JSON 404 (an item gone).
    nonisolated static func isRouteMissing(_ error: Error) -> Bool {
        guard case HarnessError.remote(let code, let message) = error else { return false }
        return code == "http-404" && message == RPCClient.missingRoute
    }

    /// Hides `feature` when `error` says its route is missing; true when it did.
    @discardableResult
    func note(_ error: Error, for feature: ServerFeature) -> Bool {
        guard Self.isRouteMissing(error) else { return false }
        noteMissing(feature)
        return true
    }

    /// What a probe's answer says, nil when it says nothing about the plugin
    /// (a sign-in page, a cold start, a proxy's error).
    nonisolated static func verdict(status: Int, contentType: String?, body: Data?) -> State? {
        if HarnessGate.isSignedOut(status: status, body: body) { return nil }
        let type = contentType ?? ""
        let json = type.contains("json") ? body.flatMap { try? JSONValue.parse($0) } : nil
        // An admin switched the feature off (the gate's `switchedOff`).
        if let flag = json?["switchedOff"], flag != .null, flag != .bool(false) { return .missing }
        switch status {
        case 200..<300:
            // A sign-in page in place of the route's JSON.
            return type.contains("html") || json == nil ? nil : .available
        case 404:
            // The route's own JSON 404 (nothing to show) is still the plugin's answer.
            return RPCClient.errorMessage(json) != nil ? .available : .missing
        case 400, 405, 409, 422:
            // The plugin answered, refusing the probe's missing parameters.
            return json != nil ? .available : nil
        default:
            return nil
        }
    }

    nonisolated static func key(base: URL, login: String?) -> String {
        base.absoluteString + "|" + (login ?? "")
    }

    nonisolated static let defaultsKey = "featureAvailability"
    nonisolated static let lastKey = "featureAvailability.last"

    // MARK: -

    /// The answers kept for `key` (another server or account than the last).
    private func adopt(_ key: String) {
        guard self.key != key else { return }
        self.key = key
        checkedAt = nil
        let kept = (defaults.dictionary(forKey: Self.defaultsKey) as? [String: [String: String]])?[key] ?? [:]
        var next: [ServerFeature: State] = [:]
        for (name, raw) in kept {
            if let feature = ServerFeature(rawValue: name), let state = State(rawValue: raw) { next[feature] = state }
        }
        states = next
    }

    private func apply(_ answers: [ServerFeature: State]) {
        guard !answers.isEmpty else { return }
        var next = states
        for (feature, state) in answers { next[feature] = state }
        if next != states { states = next }
        guard let key else { return }
        var all = defaults.dictionary(forKey: Self.defaultsKey) as? [String: [String: String]] ?? [:]
        all[key] = Dictionary(uniqueKeysWithValues: next.map { ($0.key.rawValue, $0.value.rawValue) })
        defaults.set(all, forKey: Self.defaultsKey)
        defaults.set(key, forKey: Self.lastKey)
    }

    private nonisolated static func probe(_ feature: ServerFeature, base: URL, cookie: String?) async -> State? {
        var req = URLRequest(url: base.appending(path: feature.probePath))
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("1", forHTTPHeaderField: "x-harness")
        if let cookie { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        guard let (data, response) = try? await session.data(for: req), let http = response as? HTTPURLResponse else {
            return nil
        }
        return verdict(status: http.statusCode, contentType: http.value(forHTTPHeaderField: "Content-Type"), body: data)
    }

    #if DEBUG
    /// Tests: set answers as a check would for `key`.
    func setForTesting(_ answers: [ServerFeature: State], key: String = "test") {
        adopt(key)
        apply(answers)
    }
    #endif
}

/// A redirect from the gate or Access means the session ended: never follow it.
private final class FeatureNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
