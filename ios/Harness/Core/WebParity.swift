import Foundation

// Native copies of what the dsh web client builds in the browser (see
// docs/web-parity.md). The web registers these surfaces client-side, so no
// route lists them: the layout and copy are mirrored here, the data is live.

// MARK: Composer + menu

/// One row of the composer "+" menu, as in the web popover.
struct CommandRow: Identifiable, Equatable {
    enum Section: String { case add = "Add", commands = "Commands" }
    enum Action: Equatable {
        case pickFiles, pickPhotos, camera
        /// Put `/name ` in the composer for the person to finish (commands with input).
        case insert(String)
        /// Run the command now.
        case run(String)
        case permission, model, export
    }

    var id: String
    var section: Section
    var title: String
    var subtitle: String?
    /// SF Symbol standing in for the web icon, nil for plugin commands.
    var icon: String?
    var action: Action
    /// Shown instead of the subtitle when the row cannot apply yet.
    var disabledReason: String? = nil
}

enum CommandMenu {
    /// The web's fixed faces, by command name (selected by definitionId on the web).
    private static let faces: [String: (definition: String, title: String, subtitle: String, icon: String, section: CommandRow.Section)] = [
        "goal": ("@deepseek-ai/dsh-command-goal", "Goal", "Set or view the goal for a long-running task", "scope", .add),
        "plan": ("@deepseek-ai/dsh-plan-mode", "Plan", "Enter or leave plan mode", "list.bullet.clipboard", .add),
        "feedback": ("@deepseek-ai/dsh-command-feedback", "Feedback", "Record feedback about this session", "paperplane", .add),
        "compact": ("@deepseek-ai/dsh-command-compact", "Compact", "Compact older conversation history", "arrow.down.right.and.arrow.up.left", .commands),
        "permission": ("@deepseek-ai/dsh-permission-presets", "Permission", "Switch the permission preset (sandbox mode + approval policy)", "shield", .commands),
        "export": ("@deepseek-ai/dsh-session-log-export", "Export", "Download this Session log as a ZIP archive", "square.and.arrow.down", .commands),
    ]
    private static let addOrder = ["file", "goal", "plan", "feedback"]
    private static let commandOrder = ["compact", "permission", "model", "export"]

    /// Rows for a session's command catalog. `session` is false on the new-session
    /// screen, where only attachments make sense.
    static func rows(commands: [SlashCommand], session: Bool, camera: Bool) -> [CommandRow] {
        var rows: [CommandRow] = [
            CommandRow(id: "file", section: .add, title: "File", subtitle: nil, icon: "paperclip", action: .pickFiles),
            CommandRow(id: "photos", section: .add, title: "Photo library", subtitle: nil, icon: "photo.on.rectangle", action: .pickPhotos),
        ]
        if camera { rows.append(CommandRow(id: "camera", section: .add, title: "Camera", subtitle: nil, icon: "camera", action: .camera)) }
        let model = CommandRow(id: "model", section: .commands, title: "Model",
                               subtitle: "Select the model for this conversation", icon: "cylinder.split.1x2", action: .model)
        guard session else {
            // No session yet, so no catalog: the web's built-in rows. Commands with input
            // go into the first message, which runs them in the session it creates;
            // Compact and Export need a conversation first.
            func face(_ name: String, _ action: CommandRow.Action, disabled: String? = nil) -> CommandRow {
                let f = faces[name]!
                return CommandRow(id: name, section: f.section, title: f.title, subtitle: f.subtitle, icon: f.icon,
                                  action: action, disabledReason: disabled)
            }
            let later = "Available once the session has messages"
            return rows + [face("goal", .insert("/goal ")), face("plan", .insert("/plan ")), face("feedback", .insert("/feedback ")),
                           face("compact", .run("/compact"), disabled: later), face("permission", .permission), model,
                           face("export", .export, disabled: later)]
        }
        var byName: [String: CommandRow] = [:]
        var extra: [CommandRow] = []
        for c in commands {
            if let f = faces[c.name], c.definitionId == nil || c.definitionId == f.definition {
                let action: CommandRow.Action
                switch c.name {
                case "permission": action = .permission
                case "export": action = .export
                default: action = c.hasInput ? .insert("/\(c.name) ") : .run("/\(c.name)")
                }
                byName[c.name] = CommandRow(id: c.name, section: f.section, title: f.title, subtitle: f.subtitle, icon: f.icon, action: action)
            } else if faces[c.name] == nil {
                // Plugin commands: catalog name and description, appended to Commands.
                extra.append(CommandRow(id: c.name, section: .commands, title: c.name, subtitle: c.summary,
                                        icon: nil, action: c.hasInput ? .insert("/\(c.name) ") : .run("/\(c.name)")))
            }
        }
        byName["model"] = model
        rows += addOrder.dropFirst().compactMap { byName[$0] }
        rows += commandOrder.compactMap { byName[$0] }
        rows += extra
        return rows
    }
}

// MARK: Drawer

/// A sidebar entry the web shows, present when its plugin runs on the host.
struct NavEntry: Identifiable, Equatable {
    /// A native screen, or a web panel opened by its sidebar label.
    enum Kind: Equatable { case plugins, connectors, automation, sparks, studio, voice, train, projects, knowledge, runners, capabilities, nod, openbot, computer, investigations, today, compute, redteam, missions, artifacts, web(String) }
    var kind: Kind
    var title: String
    var icon: String
    var order: Int
    /// The web's own icon (`<svg>`), when the entry was read from the web app.
    var svg: String? = nil
    var id: String { title }

    var identifier: String {
        switch kind {
        case .plugins: "plugins"
        case .connectors: "connectors"
        case .automation: "automation"
        case .sparks: "sparks"
        case .studio: "studio"
        case .voice: "voice"
        case .train: "train"
        case .projects: "projects"
        case .knowledge: "knowledge"
        case .redteam: "redteam"
        case .missions: "missions"
        case .compute: "compute"
        case .today: "today"
        case .investigations: "investigations"
        case .nod: "nod"
        case .openbot: "openbot"
        case .computer: "computer"
        case .capabilities: "capabilities"
        case .runners: "runners"
        case .artifacts: "artifacts"
        case .web(let label): "web." + label.lowercased().replacingOccurrences(of: " ", with: "-")
        }
    }

    /// True for an entry the app has a screen of its own for.
    var isNative: Bool {
        if case .web = kind { return false }
        return true
    }

    /// The entries the app lists. The iPhone and iPad never open a web page: a
    /// plugin page without a native screen (someone else's plugin) is left out
    /// there and stays on the website and the Mac. The Mac still opens it as a web page.
    static func shown(_ entries: [NavEntry]) -> [NavEntry] {
        #if os(iOS)
        entries.filter(\.isNative)
        #else
        entries
        #endif
    }

    /// The web registers these from client plugins; the app detects the same
    /// plugins in `pluginInventory/list` (`moduleName`, enabled and not failed).
    static func entries(activeModules: Set<String>) -> [NavEntry] {
        var out = [NavEntry(kind: .plugins, title: "Plugins", icon: "puzzlepiece.extension", order: 0)]
        if activeModules.contains(where: { $0.hasSuffix("/mcp-connectors") }) {
            out.append(NavEntry(kind: .connectors, title: "Connectors", icon: "powerplug", order: 5))
        }
        if activeModules.contains("@deepseek-ai/dsh-client-ui-schedule") || activeModules.contains("@deepseek-ai/dsh-schedule") {
            out.append(NavEntry(kind: .automation, title: "Automation tasks", icon: "clock", order: 10))
        }
        return out.sorted { $0.order < $1.order }
    }

    static func activeModules(_ inventory: JSONValue) -> Set<String> {
        Set((inventory["entries"]?.array ?? []).compactMap { e in
            guard e["enabled"]?.bool == true, e["fiberPhase"]?.string != "failed" else { return nil }
            return e["moduleName"]?.string
        })
    }
}

// MARK: Plugins page

struct PluginBundle: Identifiable, Equatable {
    var name: String
    var title: String
    var summary: String?
    var official: Bool
    var enabled: Bool
    var installed: Bool
    var availability: String
    var readOnlyReason: String?
    var error: String?
    var iconDataURL: String?
    var entryIDs: Set<String>
    /// The installed manifest version, when it declares one.
    var version: String?
    /// The spec it was installed from (a profile dependency the installation does not supply).
    var source: String?
    /// The person can uninstall it (`pluginManager/removeBundle`).
    var removable: Bool
    /// The plugins its patch adds, by title.
    var rowTitles: [String]
    var id: String { name }

    var isExperimental: Bool {
        #if os(macOS)
        if PluginsPage.badged.contains(name) { return true }
        #endif
        return name.hasPrefix("@deepseek-ai/dsh-experimental-")
    }
    var canToggle: Bool { readOnlyReason == nil && !(error != nil && !enabled) && availability != "missing" }

    init?(_ v: JSONValue) {
        guard let name = v["name"]?.string else { return nil }
        self.name = name
        title = Localized.text(v.at("meta.title")) ?? PluginBundle.shortName(name)
        summary = Localized.text(v.at("meta.description")) ?? v["description"]?.string
        official = v["official"]?.bool ?? false
        enabled = v["enabled"]?.bool ?? false
        installed = v["installed"]?.bool ?? false
        availability = v["availability"]?.string ?? "profile"
        readOnlyReason = v["readOnlyReason"]?.string
        error = v["error"]?.string ?? v.at("error.diagnostic")?.string ?? v.at("error.code")?.string ?? v.at("meta.error")?.string
        iconDataURL = v.at("meta.icon")?.string
        entryIDs = Set((v["rows"]?.array ?? []).compactMap { $0["entryId"]?.string })
        version = v["version"]?.string
        source = v["source"]?.string
        removable = v["removable"]?.bool == true && availability != "installation"
        rowTitles = (v["rows"]?.array ?? []).compactMap { r in
            Localized.text(r.at("meta.title")) ?? r["moduleName"]?.string.map(PluginInventory.shortName)
        }
    }

    /// The web sorts by the name without scope and dsh prefixes.
    static func shortName(_ name: String) -> String {
        var s = name.split(separator: "/").last.map(String.init) ?? name
        for p in ["dsh-host-", "dsh-client-", "dsh-"] where s.hasPrefix(p) { s.removeFirst(p.count); break }
        return s
    }
}

/// A built-in settings card: shown when the host serves one of its namespaces.
struct BuiltInSettingsCard: Identifiable, Equatable {
    var id: String
    var order: Int
    var title: String
    var summary: String
    /// The web's artwork for the card, as a vector asset.
    var artwork: String
    var namespaces: [String]

    static let all: [BuiltInSettingsCard] = [
        .init(id: "subagent", order: 10, title: "Subagent", summary: "Set Subagent recursion depth, count, and models.",
              artwork: "PluginArtSubagent", namespaces: ["subagent", "subagent-model-selection-settings"]),
        .init(id: "web-search", order: 20, title: "Web search and fetch", summary: "Choose the providers web search and web fetch use.",
              artwork: "PluginArtSearch", namespaces: ["web-search-deepseek", "web", "web-deepseek-api"]),
        .init(id: "agent-loop", order: 30, title: "Agent loop", summary: "Control how the Agent dispatches tool calls.",
              artwork: "PluginArtLoop", namespaces: ["agent-loop"]),
        .init(id: "shell", order: 40, title: "Shell", summary: "Limit how long each command may run and how much it may output.",
              artwork: "PluginArtTerminal", namespaces: ["bash-sandbox", "pwsh-sandbox"]),
    ]
}

struct PluginsPage: Equatable {
    #if os(macOS)
    // packages/util/official-bundles/src/plugin-manager.ts in dsh-base.json.
    // The Office preview requires the DSH Electron renderer.
    static let hiddenBundles = Set(["base", "web-app", "desktop-host", "headless", "sdk-app", "acp-app", "sdk-minimal",
                                    "experimental-tool-worktree", "cua-mcp", "client-ui-environment", "office-frame-forwarding-bundle"]
        .map { "@deepseek-ai/dsh-\($0)" })
    static let mainExperimental = ["experimental-voice-input-bundle", "read-aloud-bundle", "experimental-plugin-market-bundle", "experimental-auto-review"]
        .map { "@deepseek-ai/dsh-\($0)" }
    static let moreExperimental = ["experimental-inspector-profile", "cua-bundle", "timeline", "experimental-terminal-bundle",
                                   "experimental-cot-translation-bundle", "experimental-session-search", "experimental-session-titles-bundle",
                                   "experimental-badge-skill-bundle", "experimental-ralph-bundle", "deepseek-chat-import",
                                   "session-auto-resume", "subagent-codex", "subagent-claude-code"]
        .map { "@deepseek-ai/dsh-\($0)" }
    static let badged = Set(["cua-bundle", "timeline", "read-aloud-bundle", "deepseek-chat-import", "session-auto-resume", "client-ui-connectors"]
        .map { "@deepseek-ai/dsh-\($0)" })
    #else
    static let hiddenBundles: Set<String> = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@deepseek-ai/dsh-headless",
                                             "@deepseek-ai/dsh-sdk-app", "@deepseek-ai/dsh-acp-app", "@deepseek-ai/dsh-sdk-minimal"]
    static let mainExperimental = ["agent-team-profile", "voice-input-bundle", "auto-review", "inspector-profile"]
        .map { "@deepseek-ai/dsh-experimental-\($0)" }
    static let moreExperimental = ["tool-worktree", "cot-translation-bundle", "terminal-bundle", "session-search", "session-titles-bundle",
                                   "badge-skill-bundle", "ralph-bundle", "plugin-market-bundle"]
        .map { "@deepseek-ai/dsh-experimental-\($0)" } + ["@deepseek-ai/dsh-subagent-codex", "@deepseek-ai/dsh-subagent-claude-code"]
    #endif
    static let marketBundle = "@deepseek-ai/dsh-experimental-plugin-market-bundle"

    /// The web page's tabs: Discover and Updates with the market bundle, Skills and
    /// Connectors when their plugins (vertex-skills, mcp-connectors) run.
    func tabs(activeModules: Set<String>) -> [(String, String)] {
        var items = [("installed", "Installed")]
        if discoverAvailable { items += [("discover", "Discover"), ("updates", "Updates")] }
        if activeModules.contains(where: { $0.hasSuffix("/vertex-skills") }) { items.append(("skills", "Skills")) }
        if activeModules.contains(where: { $0.hasSuffix("/mcp-connectors") }) { items.append(("connectors", "Connectors")) }
        return items
    }

    var builtIn: [BuiltInSettingsCard]
    /// Experimental plugins on the main list.
    var experimental: [PluginBundle]
    /// Every experimental plugin, for the More page.
    var experimentalAll: [PluginBundle]
    var installed: [PluginBundle]
    var discoverAvailable: Bool

    init(bundles: [PluginBundle], servedNamespaces: Set<String>) {
        builtIn = BuiltInSettingsCard.all.filter { c in c.namespaces.contains { servedNamespaces.contains($0) } }
        let listed = bundles.filter { !Self.hiddenBundles.contains($0.name) && ($0.installed || $0.official || $0.error != nil) }
        installed = listed.filter { !$0.official }.sorted { PluginBundle.shortName($0.name) < PluginBundle.shortName($1.name) }
        func rank(_ b: PluginBundle) -> Int {
            if let i = Self.mainExperimental.firstIndex(of: b.name) { return i }
            if let i = Self.moreExperimental.firstIndex(of: b.name) { return 2000 + i }
            return 1000
        }
        experimentalAll = listed.filter(\.official).sorted { (rank($0), $0.title) < (rank($1), $1.title) }
        experimental = experimentalAll.filter { !Self.moreExperimental.contains($0.name) || $0.enabled }
        discoverAvailable = bundles.contains { $0.name == Self.marketBundle && $0.enabled }
    }
}

// MARK: Automation tasks

/// One `schedule/catalog` entry. From dsh 0.2.2-rc.5 on, an entry names its Session in
/// `target.sessionId` (none for a task that opens a new Session each time) and
/// `involvedSessionIds`, no longer in a top-level `sessionId`.
struct ScheduleTask: Identifiable, Equatable {
    var id: String
    var sessionId: String?
    var title: String
    var prompt: String
    var kind: String
    var nextRun: Date?
    var active: Bool
    var lastDelivered: Date?
    var rule: String
    /// The stored `updatedAt`, sent back as `expectedUpdatedAt` so an edit made meanwhile is not lost.
    var updatedAt: String?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        sessionId = v["sessionId"]?.string ?? v.at("target.sessionId")?.string
            ?? v["involvedSessionIds"]?.array?.first?.string
        updatedAt = v["updatedAt"]?.string
        title = v["title"]?.string ?? "Task"
        prompt = v["prompt"]?.string ?? ""
        kind = v["kind"]?.string ?? ""
        nextRun = Dates.parse(v["scheduledAt"])
        active = (v["status"]?.string ?? "active") == "active"
        lastDelivered = Dates.parse(v.at("lastDelivery.deliveredAt"))
        rule = Self.describe(v)
    }

    /// "Every day at 09:00 (Europe/Paris)", "Every 2 hours", "Once"...
    static func describe(_ v: JSONValue) -> String {
        let tz = v["timeZone"]?.string.map { " (\($0))" } ?? ""
        switch v["kind"]?.string {
        case "daily": return "Every day at \(v["time"]?.string ?? "")\(tz)"
        case "weekly":
            let names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
            let days = (v["weekdays"]?.array ?? []).compactMap(\.int).map { names[(($0 % 7) + 7) % 7] }.joined(separator: ", ")
            return "Every \(days) at \(v["time"]?.string ?? "")\(tz)"
        case "every":
            let s = v["everySeconds"]?.int ?? 0
            if s % 86400 == 0 { return "Every \(s / 86400) day\(s == 86400 ? "" : "s")" }
            if s % 3600 == 0 { return "Every \(s / 3600) hour\(s == 3600 ? "" : "s")" }
            if s % 60 == 0 { return "Every \(s / 60) minute\(s == 60 ? "" : "s")" }
            return "Every \(s) seconds"
        case "cron": return "Cron \(v["expression"]?.string ?? "")\(tz)"
        case "rrule": return "Repeats (\(v["rrule"]?.string ?? ""))"
        case "at", "after": return "Once"
        default: return v["kind"]?.string ?? ""
        }
    }

    /// The `schedule/edit` request that deletes this task.
    var deleteRequest: JSONValue {
        ["request": ["id": .string(id), "action": "delete", "expectedUpdatedAt": updatedAt.map(JSONValue.string) ?? .null]]
    }

    /// What a `schedule/edit` delete answered: nil when the task is gone
    /// (`deleted`, or already missing), else why it was refused.
    static func deleteRefusal(_ v: JSONValue) -> String? {
        if v["deleted"]?.bool == true { return nil }
        switch v["code"]?.string {
        case "schedule_not_found": return nil
        case "schedule_conflict": return "This task changed since you opened it. Go back and try again."
        case let code?: return "Could not delete the task (\(code))."
        default: return "Could not delete the task."
        }
    }
}

// MARK: Connectors

struct Connector: Identifiable, Equatable {
    var id: String
    var name: String
    var transport: String
    var target: String
    var enabled: Bool
    /// disabled | configured | connecting | ready | error
    var state: String
    var tools: Int
    var error: String?
    var oauth: Bool
    var oauthConnected: Bool
    /// The bridge retries a server that failed; `attempts` counts them.
    var retrying = false
    var attempts = 0
    /// OAuth token expiry, when authorized.
    var oauthExpiresAt: Date?
    /// The whole record, for the editor.
    var raw: JSONValue = .null
    /// The name people see (`title`), else the tool namespace.
    var title = ""
    /// A data URL or https address, from the marketplace entry it was added from.
    var icon = ""
    /// The marketplace entry it came from: `source.marketplace` and `source.id`.
    var sourceMarketplace: String?
    var sourceId: String?
    var url = ""
    var command = ""
    var args: [String] = []
    /// Stored header names (their values never reach the app).
    var headerNames: [String] = []
    /// `status.tools` with their hints and policies.
    var toolList: [ConnectorTool] = []
    /// The policy of tools without their own (`defaultPolicy`).
    var defaultPolicy = "auto"
    /// `status.auth`: required | expired | rejected, while the server waits for a sign-in or a key.
    var authState: String?
    /// Why the tool hints could not be read (`status.toolsError`).
    var toolsError: String?
    var nextRetryAt: Date?
    /// The built-in GitHub connector signs in with the person's GitHub sign-in.
    var githubSignedIn = false
    var githubLogin = ""

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        raw = v
        name = v["name"]?.string ?? id
        transport = v["transport"]?.string ?? ""
        // The host sends `url: ""` for a local command: its command line is the target then.
        let address = v["url"]?.string ?? ""
        target = !address.isEmpty ? address
            : ([v["command"]?.string] + (v["args"]?.array ?? []).map(\.string)).compactMap { $0 }.joined(separator: " ")
        enabled = v["enabled"]?.bool ?? false
        state = v.at("status.state")?.string ?? (enabled ? "configured" : "disabled")
        if let a = v.at("status.tools")?.array { tools = a.count } else { tools = v.at("status.tools")?.int ?? 0 }
        error = v.at("status.error")?.string
        // The web keys OAuth on the connector's auth setting.
        oauth = v["auth"]?.string == "oauth" || v.at("oauth.enabled")?.bool == true
        oauthConnected = v.at("oauth.connected")?.bool ?? false
        retrying = v.at("status.retrying")?.bool ?? false
        attempts = v.at("status.attempts")?.int ?? 0
        oauthExpiresAt = Dates.parse(v.at("oauth.expiresAt"))
        title = v["title"]?.string ?? ""
        icon = v["icon"]?.string ?? ""
        sourceMarketplace = v.at("source.marketplace")?.string
        sourceId = v.at("source.id")?.string
        url = v["url"]?.string ?? ""
        command = v["command"]?.string ?? ""
        args = (v["args"]?.array ?? []).compactMap(\.string)
        headerNames = (v["headers"]?.object ?? [:]).keys.sorted()
        toolList = (v.at("status.tools")?.array ?? []).compactMap(ConnectorTool.init)
        defaultPolicy = v["defaultPolicy"]?.string ?? "auto"
        authState = v.at("status.auth")?.string
        toolsError = v.at("status.toolsError")?.string
        nextRetryAt = Dates.parse(v.at("status.nextRetryAt"))
        githubSignedIn = v.at("github.signedIn")?.bool ?? false
        githubLogin = v.at("github.login")?.string ?? ""
    }

    /// The title people see: the connector's title, else its tool namespace.
    var displayTitle: String { title.isEmpty ? name : title }
    var isGitHub: Bool { raw["auth"]?.string == "github" }
    var isLocal: Bool { transport == "stdio" }

    /// "From a marketplace · mcp.example.com", "Local command · npx", as the web's subtitle.
    var subtitle: String {
        let place = isLocal ? command : (URL(string: url)?.host() ?? url)
        if isGitHub { return "Your GitHub sign-in · " + (isLocal ? "Local command" : place) }
        let kind = sourceMarketplace != nil ? "From a marketplace" : isLocal ? "Local command" : "Custom connector"
        return place.isEmpty ? kind : "\(kind) · \(place)"
    }

    /// The detail page's Sign-in line.
    var signInText: String {
        if oauth {
            guard oauthConnected else { return "Not signed in" }
            return "Signed in with OAuth" + (oauthExpiresAt.map { " · renews " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")
        }
        if isGitHub {
            return githubSignedIn ? "Your GitHub sign-in (\(githubLogin.isEmpty ? "GitHub" : githubLogin))"
                : "Not signed in to GitHub. Sign in from Add workspace, Clone from GitHub."
        }
        return headerNames.isEmpty ? "No sign-in" : "API key or headers"
    }

    /// Whether this connector was added from `item` (same entry, or the same server address).
    func matches(_ item: ConnectorMarketItem) -> Bool {
        if sourceId == item.itemId && sourceMarketplace == item.marketplace { return true }
        func bare(_ s: String) -> String { s.hasSuffix("/") ? String(s.dropLast()) : s }
        return !url.isEmpty && bare(url) == bare(item.url)
    }

    /// "Authorized · expires …" or "Not authorized", as the web's card.
    var oauthStatus: String? {
        guard oauth else { return nil }
        guard oauthConnected else { return "Not authorized" }
        return "Authorized" + (oauthExpiresAt.map { " · expires " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")
    }

    /// The app's URL scheme, which the host's OAuth callback redirects the sign-in sheet to.
    static let appReturnScheme = "harness"
    static let appReturn = "harness://mcp-oauth"

    /// `POST /oauth/start` body: the origin the host builds its redirect from, as the
    /// web sends, plus where the callback sends the app's sign-in sheet back.
    static func oauthStartBody(base: URL) -> JSONValue {
        ["origin": .string(HarnessGate.origin(base)), "appReturn": .string(appReturn)]
    }

    /// The error the host's callback reported (`harness://mcp-oauth?status=error&error=…`), or nil.
    static func oauthFailure(_ callback: URL) -> String? {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.first(where: { $0.name == "status" })?.value == "error" else { return nil }
        return items.first(where: { $0.name == "error" })?.value ?? "The sign-in failed."
    }

    var needsAuthorization: Bool { oauth && !oauthConnected && enabled }
}

/// An MCP connector being added or edited: the web editor's fields, sent as its
/// `Payload`. Env, header and client-secret values come back masked; the mask
/// sent back unchanged keeps the stored value.
struct ConnectorDraft: Identifiable, Equatable {
    struct Pair: Identifiable, Equatable { var id = UUID(); var key: String; var value: String }
    /// The web form's two steps for a custom connector: its URL first (checked
    /// with `POST detect`), then the details.
    enum Stage: Equatable { case url, details }

    static let mask = "••••••••"
    static let headerNamePattern = "^[!#$%&'*+\\-.^_`|~0-9A-Za-z]+$"

    var id: String?
    var stage = Stage.details
    /// The name people see (`title`).
    var title = ""
    /// The tool namespace (`name`): tools are `mcp__<name>__<tool>`.
    var name = ""
    /// A new draft's namespace follows its title until it is typed in.
    var nameTouched = true
    var transport = "stdio"
    var command = ""
    var args = ""
    var env: [Pair] = []
    var cwd = ""
    var url = ""
    /// The sign-in method: oauth | bearer | header | none | github. Bearer and
    /// header are a new connector's API key, sent as a header; stored they are `none`.
    var auth = "none"
    /// A new connector's API key and, for `header`, the header it goes in.
    var key = ""
    var headerName = ""
    var scopes = ""
    /// The OAuth client: auto | dcr | cimd | custom (the person's own app).
    var clientMode = "auto"
    var clientId = ""
    var clientSecret = ""
    var headers: [Pair] = []
    var timeoutMs = 60000
    var enabled = true
    var icon = ""
    /// `{ marketplace, id }` of the marketplace entry it was added from.
    var source: JSONValue = .null
    /// What `POST detect` found for the URL.
    var detected: ConnectorDetection?

    init(_ v: JSONValue) {
        id = v["id"]?.string
        name = v["name"]?.string ?? ""
        title = v["title"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? name
        transport = v["transport"]?.string ?? "stdio"
        command = v["command"]?.string ?? ""
        args = (v["args"]?.array ?? []).compactMap(\.string).joined(separator: "\n")
        env = Self.pairs(v["env"])
        cwd = v["cwd"]?.string ?? ""
        url = v["url"]?.string ?? ""
        auth = v["auth"]?.string ?? "none"
        scopes = (v["oauthScopes"]?.array ?? []).compactMap(\.string).joined(separator: " ")
        clientMode = v.at("oauthClient.mode")?.string ?? "auto"
        clientId = v.at("oauthClient.clientId")?.string ?? ""
        clientSecret = v.at("oauthClient.clientSecret")?.string ?? ""
        headers = Self.pairs(v["headers"])
        timeoutMs = v["toolCallTimeoutMs"]?.int ?? 60000
        enabled = v["enabled"]?.bool ?? true
        icon = v["icon"]?.string ?? ""
        if let m = v.at("source.marketplace")?.string, let sid = v.at("source.id")?.string {
            source = ["marketplace": .string(m), "id": .string(sid)]
        }
    }

    /// Add custom connector: the server URL first, OAuth until the check says otherwise.
    static func custom() -> ConnectorDraft {
        var d = ConnectorDraft(.null)
        d.stage = .url
        d.transport = "streamable-http"
        d.auth = "oauth"
        d.nameTouched = false
        return d
    }

    /// A marketplace entry, ready to check and add. Its namespace is the entry's
    /// own when free, else one derived from its title.
    init(item: ConnectorMarketItem, taken: [Connector]) {
        self.init(.null)
        transport = "streamable-http"
        url = item.url
        title = item.title
        name = ConnectorNames.free(item.name, fallback: item.title.isEmpty ? item.itemId : item.title, taken: taken, own: nil)
        nameTouched = !item.name.isEmpty
        auth = item.auth
        headerName = item.headerName
        icon = item.icon
        source = ["marketplace": .string(item.marketplace), "id": .string(item.itemId)]
    }

    private static func pairs(_ v: JSONValue?) -> [Pair] {
        (v?.object ?? [:]).sorted { $0.key < $1.key }.map { Pair(key: $0.key, value: $0.value.string ?? "") }
    }

    var isNew: Bool { id == nil }
    var isHTTP: Bool { transport == "streamable-http" || transport == "http" }
    var isGitHub: Bool { auth == "github" }
    /// The API key fields show only while adding: a stored key is one of the headers.
    var asksForKey: Bool { isNew && isHTTP && (auth == "bearer" || auth == "header") }

    /// The sign-in methods the form offers; GitHub only for the built-in GitHub connector.
    var methods: [String] { ["oauth", "bearer", "header", "none"] + (isGitHub ? ["github"] : []) }

    static func methodLabel(_ method: String) -> String {
        switch method {
        case "oauth": "OAuth (sign in in your browser)"
        case "bearer": "API key (sent as Authorization: Bearer)"
        case "header": "API key in another header"
        case "github": "Your GitHub sign-in"
        default: "No sign-in"
        }
    }

    static func clientLabel(_ mode: String) -> String {
        switch mode {
        case "dcr": "Register Vertex automatically"
        case "cimd": "Vertex's own client ID"
        case "custom": "Your own OAuth app"
        default: "Automatic (recommended)"
        }
    }

    /// The web's hint under the OAuth client choice; `origin` is the server's public address.
    func clientHint(origin: String) -> String {
        switch clientMode {
        case "dcr": return "The authorization server registers Vertex as a client the first time you connect."
        case "cimd": return "The authorization server reads Vertex's client document at \(origin)/__mcp-connectors/oauth/client.json; it must be reachable from there."
        case "custom": return "Create an OAuth app at the provider with the callback address \(origin)/__mcp-connectors/oauth/callback."
        default: return "Registers automatically when the server allows it, else uses Vertex's client ID document."
        }
    }

    /// While the namespace was not typed in, it follows the title.
    mutating func titleChanged(taken: [Connector]) {
        if !nameTouched { name = ConnectorNames.unique(title.isEmpty ? "connector" : title, taken: taken, own: id) }
    }

    /// Fill in what the server check found: the sign-in method, and a title and namespace when empty.
    mutating func apply(_ found: ConnectorDetection, taken: [Connector]) {
        detected = found
        stage = .details
        switch found.auth {
        case "oauth": auth = "oauth"
        case "key": auth = "bearer"
        case "none": auth = "none"
        default: break
        }
        if title.isEmpty {
            let host = URL(string: url)?.host() ?? ""
            let fromHost = host.replacingOccurrences(of: "^(www|mcp|api)\\.", with: "", options: .regularExpression)
                .split(separator: ".").first.map(String.init) ?? ""
            let suggested = found.serverTitle.isEmpty ? fromHost : found.serverTitle
            title = suggested.prefix(1).uppercased() + suggested.dropFirst()
        }
        titleChanged(taken: taken)
    }

    /// The web's checks, in its words.
    var problem: String? {
        if name.range(of: "^[A-Za-z0-9_-]{1,32}$", options: .regularExpression) == nil {
            return "Tool namespace: 1-32 letters, digits, \"_\" or \"-\"."
        }
        if isHTTP {
            guard let u = URL(string: url.trimmingCharacters(in: .whitespaces)), ["http", "https"].contains(u.scheme ?? "") else {
                return "Enter an http:// or https:// address."
            }
        } else if command.trimmingCharacters(in: .whitespaces).isEmpty {
            return "Command: the executable to spawn."
        }
        if asksForKey && key.trimmingCharacters(in: .whitespaces).isEmpty { return "Enter the API key." }
        if asksForKey && auth == "header" && headerName.range(of: Self.headerNamePattern, options: .regularExpression) == nil {
            return "Enter the header name."
        }
        if isHTTP && auth == "oauth" && clientMode == "custom" && clientId.trimmingCharacters(in: .whitespaces).isEmpty {
            return "Enter your OAuth app's client ID."
        }
        if !(1000...600_000).contains(timeoutMs) { return "Tool call timeout: between 1000 and 600000." }
        return nil
    }

    /// The namespace's holder among the other connectors, if any.
    func holder(in taken: [Connector]) -> Connector? {
        taken.first { $0.name == name && $0.id != id }
    }

    var payload: JSONValue {
        func dict(_ p: [Pair]) -> [String: JSONValue] {
            Dictionary(p.filter { !$0.key.trimmingCharacters(in: .whitespaces).isEmpty }
                .map { ($0.key.trimmingCharacters(in: .whitespaces), JSONValue.string($0.value)) }, uniquingKeysWith: { $1 })
        }
        var headerMap = isHTTP ? dict(headers) : [:]
        if asksForKey {
            let k = key.trimmingCharacters(in: .whitespaces)
            if auth == "bearer" { headerMap["Authorization"] = .string("Bearer \(k)") } else { headerMap[headerName] = .string(k) }
        }
        let storedAuth = isGitHub ? "github" : isHTTP && auth == "oauth" ? "oauth" : "none"
        let shownTitle = title.trimmingCharacters(in: .whitespaces)
        var body: [String: JSONValue] = [
            "name": .string(name), "title": .string(shownTitle.isEmpty ? name : shownTitle), "transport": .string(transport),
            "command": .string(isHTTP ? "" : command),
            "args": .array(isHTTP ? [] : args.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map(JSONValue.string)),
            "env": isHTTP ? .object([:]) : .object(dict(env)),
            "cwd": .string(isHTTP ? "" : cwd),
            "url": .string(isHTTP ? url.trimmingCharacters(in: .whitespaces) : ""),
            "headers": .object(headerMap),
            "auth": .string(storedAuth),
            "oauthScopes": .array(storedAuth == "oauth" ? scopes.split(separator: " ").map { JSONValue.string(String($0)) } : []),
            "oauthClient": ["mode": .string(clientMode), "clientId": .string(clientId.trimmingCharacters(in: .whitespaces)),
                            "clientSecret": .string(clientSecret)],
            "enabled": .bool(enabled), "toolCallTimeoutMs": .number(Double(timeoutMs)),
        ]
        if !icon.isEmpty { body["icon"] = .string(icon) }
        if !source.isNull { body["source"] = source }
        return .object(body)
    }
}
