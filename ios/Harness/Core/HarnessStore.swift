import Foundation
import Observation

/// App-wide state: workspaces, sessions, what needs the user, catalogs.
/// Owns the three always-on streams (`$events`, `workspace/follow`,
/// `session/control`).
@MainActor
@Observable
final class HarnessStore {
    let auth: AuthStore
    let rpc: RPCClient
    var projectIndex: ProjectIndex { rpc.projectIndex }
    let mux: MuxSocket
    let notifier = Notifier()
    private(set) var pluginUpdates = PluginUpdates()
    /// Read aloud of answers (the Voice plugin), shared by every chat.
    let readAloud = ReadAloud()
    /// The live voice conversation (talk mode): one for the app, it goes on in other screens.
    let talk = Talk()

    private(set) var clientId: String?
    private(set) var home: String?
    private(set) var feed = WorkspaceFeed()
    var workspaces: [Workspace] { feed.workspaces }
    var pinned: Set<String> { feed.pinned }
    var pinnedIds: [String] { feed.pinnedIds }
    var archived: Set<String> { feed.archived }
    private(set) var sessions: [String: SessionSummary] = [:]
    private(set) var running: Set<String> = []
    private(set) var pending: [PendingRequest] = []
    private(set) var models: [ModelChoice] = []
    private(set) var defaultModelId: String?
    private(set) var presets: [PermissionPreset] = PermissionPreset.fallback
    private(set) var defaultPreset = "workspace-write"
    /// session/control projections: sessionId -> key -> value
    private(set) var projections: [String: [String: JSONValue]] = [:]
    var lastError: String?
    /// The harness sign-in's person (`/__harness/api/me`); nil on a dsh without the gate.
    private(set) var account: HarnessAccount?
    /// Sidebar entries the web shows for this host's plugins (Plugins, Connectors, Automation tasks).
    /// Fallback entries from the plugin inventory, until the web app's own list is read.
    private(set) var inventoryEntries: [NavEntry] = NavEntry.entries(activeModules: [])
    /// The web app's sidebar entries (`WebSidebar`), kept for the next launch.
    private(set) var webPanels: [WebPanel] = WebSidebar.cached() {
        didSet { WebSidebar.cache(webPanels) }
    }
    /// Without the entries of optional plugins this person does not have (FeatureAvailability):
    /// the web's list read at the last launch may still name them.
    var navEntries: [NavEntry] {
        NavEntry.shown(FeatureAvailability.shared.offered(webPanels.isEmpty ? inventoryEntries : WebSidebar.entries(webPanels)))
    }
    /// The web's More menu rows the app lists under its own More.
    var moreEntries: [NavEntry] {
        let listed = Set(navEntries.map { $0.title.lowercased() })
        return NavEntry.shown(FeatureAvailability.shared.offered(WebSidebar.moreEntries(webPanels))).filter { !listed.contains($0.title.lowercased()) }
    }
    /// The web Settings' server values (General, presets, providers); read at launch
    /// so the app applies the person's theme, font size, work details and Send mode.
    @ObservationIgnored lazy var settingsModel: SettingsModel = {
        #if DEBUG
        if Demo.isOn { return SettingsModel { method, args in try Demo.settingsHost.call(method, args) } }
        #endif
        return SettingsModel { [rpc] method, args in try await rpc.call(method, args) }
    }()
    @ObservationIgnored private let sidebarLoader = WebSidebarLoader()
    @ObservationIgnored private var sidebarTask: Task<Void, Never>?

    /// Read the web app's sidebar again (once per launch and on pull to refresh).
    func loadWebSidebar() {
        guard !Demo.isOn, sidebarTask == nil else { return }
        sidebarTask = Task {
            if let panels = await sidebarLoader.load(cookieHeader: auth.cookieHeader) { webPanels = panels }
            sidebarTask = nil
        }
    }
    /// Text to put in a session's composer when it opens, not sent (the web's draft).
    var drafts: [String: String] = [:]
    /// Files picked in a composer that was left unsent (for a plugin's page, say), by the same keys
    /// as `drafts`: they are back when the composer shows again.
    var draftAttachments: [String: [SessionController.Attachment]] = [:]

    /// The open chat, if any.
    var current: SessionController?
    var selectedWorkspaceId: String? {
        didSet { UserDefaults.standard.set(selectedWorkspaceId, forKey: "workspaceId") }
    }

    @ObservationIgnored private var streams: [MuxSocket.Stream] = []

    init() {
        let auth = AuthStore()
        self.auth = auth
        rpc = RPCClient(auth: auth)
        mux = MuxSocket(auth: auth)
        selectedWorkspaceId = UserDefaults.standard.string(forKey: "workspaceId")
        notifier.onOpen = { [weak self] sid in self?.open(sid) }
    }

    private func title(_ sid: String) -> String { sessions[sid]?.displayTitle ?? "Vertex" }

    private func updateBadge() { notifier.setBadge(NotificationPolicy.badge(pending)) }

    /// Run from a BGAppRefreshTask: reconnect, pull the session list (which
    /// reveals finished turns), and give `$events` a moment to replay what
    /// is waiting for an answer.
    func backgroundRefresh(seconds: Double = 20) async {
        guard auth.state == .signedIn else { return }
        if streams.isEmpty { start() } else { mux.kick() }
        await refresh()
        try? await Task.sleep(for: .seconds(seconds))
    }

    // MARK: Lifecycle

    func start() {
        #if DEBUG
        if Demo.isOn { loadDemo(); return }
        #endif
        stopStreams()
        mux.start()
        streams = [
            mux.open("$events", [:], onItem: { [weak self] in self?.onEvent($0) }),
            mux.open("workspace/follow", [:], onItem: { [weak self] in self?.onWorkspace($0) }),
            mux.open("session/control", [:], onItem: { [weak self] in self?.onControl($0) }),
        ]
        current?.reopen()
        Task { await refresh() }
    }

    func stopStreams() {
        streams.forEach { $0.cancel() }
        streams = []
        if auth.state != .signedIn {
            projectIndex.reset()
            account = nil
            pluginUpdates = PluginUpdates()
            readAloud.reset()
            talk.close()
        }
    }

    /// A session event from the stream, applied to the list. A session is added
    /// blank (no message yet) and then only gets activity events, so activity or
    /// a running turn clears `blank`; otherwise it stayed hidden until the next
    /// full refresh (the web refetches the list instead). Returns true when the
    /// event names a session the list doesn't have, so the caller refetches it.
    nonisolated static func applySessionEvent(_ event: String, args: [JSONValue], to sessions: inout [String: SessionSummary]) -> Bool {
        switch event {
        case "api-session/added":
            if let s = args.first.flatMap(SessionSummary.init) {
                // Keep what activity already told us if the add arrives late.
                let known = sessions[s.id]
                sessions[s.id] = s
                if let known, !known.blank { sessions[s.id]?.blank = false }
            }
            return false
        case "api-session/status":
            guard let sid = args.first?.string else { return false }
            guard sessions[sid] != nil else { return true }
            let on = args.dropFirst().first?.bool == true
            sessions[sid]?.running = on
            if on { sessions[sid]?.blank = false }
            return false
        case "api-session/activity":
            guard let sid = args.first?.string else { return false }
            guard sessions[sid] != nil else { return true }
            sessions[sid]?.updatedAt = Dates.parse(args.dropFirst().first) ?? Date()
            sessions[sid]?.blank = false
            return false
        case "api-session/removed", "api-session/disposed":
            if let sid = args.first?.string { sessions[sid] = nil }
            return false
        default:
            return false
        }
    }

    @ObservationIgnored private var listRefresh: Task<Void, Never>?

    /// Refetch session/list once, shortly after, for sessions the stream named before the list knew them.
    private func scheduleSessionListRefresh() {
        guard listRefresh == nil else { return }
        listRefresh = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            await self?.reloadSessionList()
            self?.listRefresh = nil
        }
    }

    private func reloadSessionList() async {
        guard let list = try? await rpc.call("session/list", ["_request": [:]]) else { return }
        var next: [String: SessionSummary] = [:]
        for s in (list["items"]?.array ?? []).compactMap(SessionSummary.init) { next[s.id] = s }
        sessions = next
        running = Set(next.values.filter(\.running).map(\.id))
    }

    /// Refreshes under way, so the app coming to the front does not start a second one.
    @ObservationIgnored private var refreshes = 0

    /// The app came to the front: check the socket, then the lists. At launch `start()`
    /// is already reading them (or is about to), and everything was fetched twice.
    func resume() {
        mux.resume()
        guard refreshes == 0, !streams.isEmpty else { return }
        Task { await refresh() }
    }

    /// Pull the lists that have no stream. It runs on foreground too.
    func refresh() async {
        refreshes += 1
        defer { refreshes -= 1 }
        // Who is signed in, then a theme plugin's colors, font and logo
        // (ServerTheme, keyed on the login): asked first, so a first launch does
        // not show the built-in look while the lists load.
        let generation = projectIndex.generation
        let server = Config.baseURL
        if account == nil, let me = try? await rpc.http("GET", "__harness/api/me") {
            guard auth.state == .signedIn, server == Config.baseURL, generation == projectIndex.generation else { return }
            account = HarnessAccount(me)
            if let account { ServerLinks.save(account) }
        }
        if let account, !Demo.isOn, auth.state == .signedIn {
            await projectIndex.identify(server: server, login: account.login)
            projectIndex.warmRecent(self)
        }
        Task { await ServerTheme.shared.load(self) }
        do {
            let list = try await rpc.call("session/list", ["_request": [:]])
            var next: [String: SessionSummary] = [:]
            for s in (list["items"]?.array ?? []).compactMap(SessionSummary.init) { next[s.id] = s }
            sessions = next
            let now = Set(next.values.filter(\.running).map(\.id))
            for sid in running.subtracting(now) { notifier.runningChanged(sid, was: true, now: false, title: title(sid)) }
            running = now
        } catch { report(error) }
        await reloadModels()
        // The plugin inventory is half a megabyte: only read while the web's own sidebar list is unknown.
        if webPanels.isEmpty { await loadNav() } else if !Demo.isOn { Task { await settingsModel.load() } }
        loadWebSidebar()
        // Optional plugins (Projects, Artifacts, Today...): hide what this person has not installed.
        Task { await FeatureAvailability.shared.check(self) }
        if let p = try? await rpc.call("permissionPresets/catalog") {
            presets = PermissionPreset.parse(p)
            defaultPreset = p["defaultPreset"]?.string ?? defaultPreset
        }
    }

    /// The model catalog changes on the server (a model switched on, a Spark
    /// loading another recipe), so it is read again on every refresh and each
    /// time the Model sheet opens. A failed read keeps the list we have.
    func reloadModels() async {
        if Demo.isOn { return }
        guard let cat = try? await rpc.callFirst(RemoteCompat.modelCatalog) else { return }
        let (next, def) = ModelCatalog.parse(cat)
        guard !next.isEmpty else { return }
        if next != models { models = next }
        if def != defaultModelId { defaultModelId = def }
    }

    func report(_ error: Error) {
        if let h = error as? HarnessError, h.needsSignIn { return }
        if Demo.isOn { return }
        lastError = error.localizedDescription
    }

    #if DEBUG
    private func loadDemo() {
        // Look snapshots with a server theme: `-VertexSnapshotTheme /folder` (theme.json + its
        // assets under ServerTheme.localName), as the Mac's.
        if let folder = UserDefaults.standard.string(forKey: "VertexSnapshotTheme") {
            ServerTheme.shared.adoptForTesting(folder: URL(fileURLWithPath: folder))
        }
        onWorkspace(Demo.workspaceBaseline)
        for s in Demo.sessions.compactMap(SessionSummary.init) { sessions[s.id] = s }
        running = Set(sessions.values.filter(\.running).map(\.id))
        onEvent(["type": "ready", "clientId": "demo", "host": ["home": "/home/ada"]])
        for p in Demo.pending() { onEvent(p) }
        projections[Demo.chatId] = Demo.projections
        account = HarnessAccount(Demo.account)
        for (sid, values) in Demo.subagentProjections { projections[sid] = values }
        (models, defaultModelId) = ModelCatalog.parse([
            "default": ["provider": "litellm", "model": "spark"],
            "groups": [["id": "litellm", "name": "LiteLLM", "models": [
                ["id": "spark", "name": "Spark", "contextWindow": 128000,
                 "reasoning": ["efforts": [["id": "low", "name": "Low"], ["id": "high", "name": "High"]]]]]]],
        ])
        inventoryEntries = NavEntry.entries(activeModules: ["@local/mcp-connectors", "@deepseek-ai/dsh-client-ui-schedule"])
        webPanels = Demo.webPanels
        if Demo.screen == "status" { UserDefaults.standard.set(true, forKey: "statusPanelOpen") }
        // Unread dots in the drawer: seen before their last change.
        SeenSessions.mark("s2", at: .distantPast)
        SeenSessions.mark("s6", at: .distantPast)
        // Demo runs start clean: no pull-request chip hidden by an earlier run.
        // Settings > General values from an earlier demo run: each run starts from the app's own look.
        for key in [AppPrefs.fontSize, AppPrefs.codeFontSize, AppPrefs.transcriptView, AppPrefs.collapseTiming, AppPrefs.busyEnter] {
            UserDefaults.standard.removeObject(forKey: key)
        }
        for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix("gitPRHidden.") {
            UserDefaults.standard.removeObject(forKey: key)
        }
        if Demo.screen == "gitpr" { open("s3") }  // an idle session on a branch with commits (git-pr-status)
        else if !["drawer", "new", "workspaces", "archived", "settings", "plugin-setup", "plugin-versions", "theme-everyone", "brand", "plugins", "connectors", "automation", "missions", "sparks", "studio", "voice", "train", "tab-chat", "tab-projects", "tab-project", "tab-code", "tab-code-new", "tab-artifacts", "project-code", "project-threads", "project-artifacts", "project-thread"].contains(Demo.screen ?? "chat") { open(Demo.chatId) }
    }
    #endif

    // MARK: Streams

    private func onEvent(_ v: JSONValue) {
        switch v["type"]?.string {
        case "ready":
            clientId = v["clientId"]?.string
            home = v.at("host.home")?.string
            // Pending requests are replayed after ready on every connection.
            pending = []
        case "emit":
            let args = v["args"]?.array ?? []
            let event = v["event"]?.string ?? ""
            if event.hasPrefix("plugin-") { pluginUpdates.event(event, args.first) }
            if event == "api-session/status", let sid = args.first?.string {
                let was = running.contains(sid)
                if args.dropFirst().first?.bool == true { running.insert(sid) } else { running.remove(sid) }
                notifier.runningChanged(sid, was: was, now: running.contains(sid), title: title(sid))
            }
            if Self.applySessionEvent(event, args: args, to: &sessions) { scheduleSessionListRefresh() }
        case "waterfall":
            if let p = PendingRequest(v), !pending.contains(where: { $0.id == p.id }) {
                pending.append(p)
                notifier.pendingArrived(p, title: title(p.sessionId))
                updateBadge()
            }
        case "cancel":
            // Answered elsewhere (another client) or no longer needed.
            if let id = v["eventId"]?.string {
                pending.removeAll { $0.id == id }
                notifier.withdraw(id)
                updateBadge()
            }
        default: break
        }
    }

    private func onWorkspace(_ v: JSONValue) {
        feed.apply(v)
        if selectedWorkspaceId == nil || !workspaces.contains(where: { $0.id == selectedWorkspaceId }) {
            selectedWorkspaceId = workspaces.sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }.first?.id
        }
    }

    private func onControl(_ v: JSONValue) {
        switch v["type"]?.string {
        case "baseline":
            var next: [String: [String: JSONValue]] = [:]
            for (sid, p) in (v.at("value.projections")?.object ?? v["projections"]?.object ?? [:]) {
                next[sid] = p["values"]?.object ?? [:]
            }
            projections = next
            for (sid, values) in next { if let t = values["title"]?.string { sessions[sid]?.title = t } }
        case "projection":
            guard let sid = v["sessionId"]?.string, let key = v["key"]?.string else { return }
            projections[sid, default: [:]][key] = v["value"] ?? .null
            if key == "title" { sessions[sid]?.title = v["value"]?.string }
        default: break
        }
    }

    // MARK: Derived

    func workspace(for sessionId: String) -> Workspace? {
        movedWorkspace(sessionId)
            ?? workspaces.first { $0.sessionIds.contains(sessionId) }
            ?? sessions[sessionId]?.cwd.flatMap { cwd in workspaces.first { $0.path == cwd } }
    }

    /// Where a session works now, from its `workingDirectory` projection (live value first).
    func workingDirectory(of sessionId: String) -> String? {
        projections[sessionId]?["workingDirectory"]?.string ?? sessions[sessionId]?.workingDirectory
    }

    /// The workspace a moved session now belongs to. The server files a session under the
    /// workspace of its header cwd, which never changes; "Move this Session" changes only its
    /// working directory, to the new place's folder (a Mac's control folder, a cloud clone).
    /// When that folder is another workspace, the session is shown there, like a session
    /// started in it. A worktree of the same repository has no workspace of its own: no move.
    func movedWorkspace(_ sessionId: String) -> Workspace? {
        guard let wd = workingDirectory(of: sessionId), !wd.isEmpty, wd != sessions[sessionId]?.cwd,
              let to = workspaces.first(where: { $0.path == wd }), !to.sessionIds.contains(sessionId) else { return nil }
        return to
    }

    /// Every session filed in a workspace, moved sessions where they work now.
    func members(of w: Workspace) -> [SessionSummary] {
        let own = w.sessionIds.compactMap { sessions[$0] }.filter { s in movedWorkspace(s.id).map { $0.id == w.id } ?? true }
        let movedIn = sessions.values.filter { !w.sessionIds.contains($0.id) && movedWorkspace($0.id)?.id == w.id }
        return own + movedIn
    }

    /// Sessions in a workspace, newest first, without archived or blank ones.
    func sessions(in w: Workspace, matching query: String = "") -> [SessionSummary] {
        drawerList(members(of: w), matching: query)
    }

    /// Sessions in no workspace: the web's "Ungrouped" group.
    func ungroupedSessions(matching query: String = "") -> [SessionSummary] {
        let grouped = Set(workspaces.flatMap(\.sessionIds))
        return drawerList(sessions.values.filter { !grouped.contains($0.id) && movedWorkspace($0.id) == nil }, matching: query)
    }

    /// The web's visibility rule (no subagents, no blank drafts, no archived): pinned first, then newest first.
    private func drawerList(_ list: [SessionSummary], matching query: String) -> [SessionSummary] {
        list.filter { !$0.isChild && !archived.contains($0.id) && !$0.blank }
            .filter { query.isEmpty || $0.displayTitle.localizedCaseInsensitiveContains(query) }
            .sorted { a, b in
                let (pa, pb) = (pinned.contains(a.id), pinned.contains(b.id))
                if pa != pb { return pa }
                return (a.updatedAt ?? .distantPast) > (b.updatedAt ?? .distantPast)
            }
    }

    func pending(for sessionId: String) -> [PendingRequest] { pending.filter { $0.sessionId == sessionId } }

    func permission(for sessionId: String) -> String {
        projections[sessionId]?["permissions"]?["currentValue"]?.string ?? defaultPreset
    }

    func model(for sessionId: String?) -> (choice: ModelChoice?, effort: String?) {
        let sel = sessionId.flatMap { projections[$0]?["modelSelection"] }
        let pick = sel?["next"] ?? sel?["lastUsed"]
        let id = pick.flatMap { p in p["provider"]?.string.flatMap { pr in p["model"]?.string.map { "\(pr)/\($0)" } } } ?? defaultModelId
        let choice = models.first { $0.id == id } ?? models.first
        let effort = pick?["reasoningEffort"]?.string ?? UserDefaults.standard.string(forKey: "effort")
        return (choice, effort)
    }

    // MARK: Actions

    func answerApproval(_ p: PendingRequest, allow: Bool) async {
        await answer(p, value: .string(allow ? "allowed-once" : "rejected"))
    }

    /// `answers[questionId] = (selected labels, custom text)`
    func answerQuestions(_ p: PendingRequest, answers: [String: (selected: [String], custom: String?)]) async {
        guard case .questions(let qs) = p.kind else { return }
        let list: [JSONValue] = qs.map { q in
            let a = answers[q.id]
            var o: [String: JSONValue] = ["id": .string(q.id), "selected": .array((a?.selected ?? []).map(JSONValue.string))]
            if let c = a?.custom, !c.isEmpty { o["custom"] = .string(c) }
            return .object(o)
        }
        await answer(p, value: ["answers": .array(list)])
    }

    private func answer(_ p: PendingRequest, value: JSONValue) async {
        guard let clientId else { lastError = "Not connected yet."; return }
        do {
            try await rpc.call("$events/result", [
                "clientId": .string(clientId), "eventId": .string(p.id),
                "outcome": ["kind": "result", "value": value],
            ])
            pending.removeAll { $0.id == p.id }
            notifier.withdraw(p.id)
            updateBadge()
        } catch { report(error) }
    }

    /// The web registers sidebar entries from client plugins; the app finds the same
    /// plugins in the inventory, then asks the two services directly in case the
    /// inventory names them differently.
    func loadNav() async {
        if Demo.isOn { return }
        Task { await settingsModel.load() }
        var mods = Set<String>()
        if let inv = try? await rpc.call("pluginInventory/list") { mods = NavEntry.activeModules(inv) }
        // MCP connectors is a plugin too: nothing asked once FeatureAvailability knows it missing.
        if !mods.contains(where: { $0.hasSuffix("/mcp-connectors") }), FeatureAvailability.shared.offers(.connectors),
           (try? await rpc.http("GET", "api/mcp-connectors/connectors"))?["connectors"] != nil {
            mods.insert("@local/mcp-connectors")
        }
        if !mods.contains("@deepseek-ai/dsh-client-ui-schedule"), (try? await rpc.call("schedule/catalog"))?.array != nil {
            mods.insert("@deepseek-ai/dsh-schedule")
        }
        inventoryEntries = NavEntry.entries(activeModules: mods)
    }

    /// Where a session started from the drawer goes: the open chat's workspace, the picked one, or the latest.
    var defaultWorkspaceId: String? {
        current.flatMap { workspace(for: $0.sessionId)?.id } ?? selectedWorkspaceId
            ?? workspaces.max { ($0.updatedAt ?? .distantPast) < ($1.updatedAt ?? .distantPast) }?.id
    }

    /// The workspace a plain session starts in: `defaultWorkspaceId`, or, on a harness
    /// with no workspace yet, one made in the server's home folder, as the web's first session.
    func plainWorkspaceId() async throws -> String {
        if let w = defaultWorkspaceId { return w }
        var path = home
        if path?.isEmpty ?? true { path = try await rpc.call("directoryPicker/list")["path"]?.string }
        guard let path, !path.isEmpty, let id = try await createWorkspace(path: path) else {
            throw HarnessError.remote(code: "workspace", message: "Add a workspace first.")
        }
        await refresh()
        selectedWorkspaceId = id
        return id
    }

    /// "Create your plugin": a session on the `cordis` preset with the web's prompt as an unsent draft.
    func startPluginSession() async {
        guard let w = defaultWorkspaceId else { lastError = "Add a workspace first."; return }
        do {
            let sid = try await createSession(in: w, agentPreset: "cordis")
            drafts[sid] = "Create a DSH plugin with a left sidebar entry."
            open(sid)
        } catch { report(error) }
    }

    func createSession(in workspaceId: String, agentPreset: String? = nil) async throws -> String {
        var req: [String: JSONValue] = ["workspaceId": .string(workspaceId)]
        if let agentPreset { req["agentPreset"] = .string(agentPreset) }
        let v = try await rpc.call("session/create", ["request": .object(req)])
        guard let sid = v["sessionId"]?.string else { throw HarnessError.badResponse("session/create") }
        return sid
    }

    func createWorkspace(path: String) async throws -> String? {
        let v = try await rpc.call("workspace/create", ["request": ["path": .string(path)]])
        return v.at("workspace.workspaceId")?.string ?? v["workspaceId"]?.string
    }

    func archive(_ sessionId: String, stopActivity: Bool = false) async {
        var req: [String: JSONValue] = ["sessionId": .string(sessionId)]
        if stopActivity { req["stopActivity"] = true }
        do {
            let v = try await rpc.call("workspace/archiveSession", ["request": .object(req)])
            applyArchived(v)
            if current?.sessionId == sessionId { closeCurrent() }
        } catch HarnessError.remote(let code, _) where code == "workspace/session-active" && !stopActivity {
            // Still running: archive anyway and stop its work, as the web app offers.
            await archive(sessionId, stopActivity: true)
        } catch { report(error) }
    }

    func unarchive(_ sessionId: String) async {
        do {
            applyArchived(try await rpc.call("workspace/unarchiveSession", ["request": ["sessionId": .string(sessionId)]]))
        } catch { report(error) }
    }

    func setPinned(_ sessionId: String, _ on: Bool) async {
        do {
            let v = try await rpc.call(on ? "workspace/pinSession" : "workspace/unpinSession",
                                       ["request": ["sessionId": .string(sessionId)]])
            feed.apply(["type": "pinned", "pinnedSessionIds": v["pinnedSessionIds"] ?? []])
        } catch { report(error) }
    }

    private func applyArchived(_ v: JSONValue) {
        if let a = v["archivedSessionIds"] { feed.apply(["type": "archived", "archivedSessionIds": a]) }
    }

    /// Fork at the latest completed turn and open the copy.
    @discardableResult
    /// Fork a session, or branch it at an event (`atSeq`) as the web's
    /// "Branch into a new conversation" does.
    func fork(_ sessionId: String, atSeq: Int? = nil) async -> String? {
        do {
            var request: [String: JSONValue] = ["sessionId": .string(sessionId), "increaseTitle": true]
            if let atSeq { request["atSeq"] = .number(Double(atSeq)) }
            let v = try await rpc.call("session/fork", ["request": .object(request)])
            guard let sid = v["sessionId"]?.string else { throw HarnessError.badResponse("session/fork") }
            await refresh()
            open(sid)
            return sid
        } catch { report(error); return nil }
    }

    /// Full-text search across sessions (`session/search`, at most 20 hits).
    func search(_ query: String) async throws -> [SearchHit] {
        SearchHit.parse(try await rpc.call("session/search", ["request": ["query": .string(query)]])).hits
    }

    // MARK: Workspaces

    func renameWorkspace(_ id: String, to title: String) async {
        do {
            let v = try await rpc.call("workspace/rename", ["request": ["workspaceId": .string(id), "title": .string(title)]])
            if let w = v["workspace"].flatMap(Workspace.init) { feed.upsert(w) }
        } catch { report(error) }
    }

    func deleteWorkspace(_ id: String) async {
        do {
            try await rpc.call("workspace/delete", ["request": ["workspaceId": .string(id)]])
            feed.apply(["type": "remove", "workspaceId": .string(id)])
            if selectedWorkspaceId == id { selectedWorkspaceId = workspaces.first?.id }
        } catch { report(error) }
    }

    /// DOM-insertBefore-like move: `before == nil` moves to the end.
    func moveWorkspace(_ id: String, before: String?) async {
        var req: [String: JSONValue] = ["workspaceId": .string(id)]
        if let before { req["beforeWorkspaceId"] = .string(before) }
        do {
            let v = try await rpc.call("workspace/insertBefore", ["request": .object(req)])
            if let ids = v["workspaceIds"] { feed.apply(["type": "order", "workspaceIds": ids]) }
        } catch { report(error) }
    }

    /// Sessions that are archived, newest first.
    var archivedSessions: [SessionSummary] {
        archived.compactMap { sessions[$0] ?? SessionSummary(["sessionId": .string($0)]) }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }

    /// Pinned sessions in pin order, skipping archived ones.
    var pinnedSessions: [SessionSummary] {
        pinnedIds.filter { !archived.contains($0) }.compactMap { sessions[$0] }
    }

    func rename(_ sessionId: String, to title: String) async {
        do {
            try await rpc.call("session/rename", ["request": ["sessionId": .string(sessionId), "title": .string(title)]])
            sessions[sessionId]?.title = title
        } catch { report(error) }
    }

    func open(_ sessionId: String) {
        if current?.sessionId == sessionId, current?.subagent == nil { return }
        if let was = current?.sessionId { SeenSessions.mark(was) }
        SeenSessions.mark(sessionId)
        current?.close()
        current = SessionController(sessionId: sessionId, store: self)
    }

    // MARK: Subagents

    /// Switch the chat to one subagent of `link.parentSessionId` (the web's `openSession(address)`).
    func openSubagent(_ link: SubagentLink) {
        if current?.subagent == link { return }
        current?.close()
        current = SessionController(sessionId: link.childSessionId, store: self, subagent: link)
    }

    /// `session/projections`: read a session's projections without opening it,
    /// and merge them over what `session/control` pushed.
    func refreshProjections(_ sessionId: String) async {
        if Demo.isOn { return }
        guard let v = try? await rpc.call("session/projections", ["request": ["sessionId": .string(sessionId)]]),
              let values = v["values"]?.object else { return }
        projections[sessionId, default: [:]].merge(values) { $1 }
    }

    /// The parent's catalog and each child's own projections, read again.
    func refreshSubagents(of parent: String) async {
        await refreshProjections(parent)
        for e in Subagents.catalog(projections[parent]) where e.canOpen { await refreshProjections(e.id) }
    }

    func subagentRows(of parent: String, now: Date = .now) -> [SubagentRow] {
        Subagents.catalog(projections[parent]).map { e in
            Subagents.row(e, childValues: projections[e.id], running: running.contains(e.id),
                          title: projections[e.id]?["title"]?.string ?? sessions[e.id]?.title, now: now)
        }
    }

    func closeCurrent() {
        if let was = current?.sessionId { SeenSessions.mark(was) }
        current?.close()
        current = nil
    }
}
