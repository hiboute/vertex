import Foundation

/// The harness's Automation tasks (`@local/automations`, vertex-harness#21): prompts
/// that run on a schedule, a GitHub event or an API call, each run in a new
/// session. Routes behind the same sign-in as dsh's own:
/// `GET /api/automations/state`, `POST /api/automations/act`, `POST /api/automations/draft`.
enum Automations {
    static let base = "api/automations"

    struct State: Equatable {
        var tasks: [Task]
        var options: Options

        init(_ v: JSONValue) {
            tasks = (v["tasks"]?.array ?? []).compactMap(Task.init)
            options = Options(v["options"] ?? .null)
        }

        var anyRunning: Bool { tasks.contains(where: \.running) }
    }

    struct Options: Equatable {
        struct Model: Equatable, Hashable, Identifiable {
            var provider: String, providerName: String, model: String, name: String
            var id: String { provider + "/" + model }
        }
        struct Permission: Equatable, Identifiable { var value: String; var name: String; var asks: Bool; var id: String { value } }
        struct Workspace: Equatable, Identifiable { var id: String; var title: String; var path: String }
        struct Connector: Equatable, Identifiable { var name: String; var enabled: Bool; var id: String { name } }
        /// A capability profile (capability-profiles): which tools a run's session may use.
        struct Profile: Equatable, Identifiable { var id: String; var name: String; var mode: String }

        var timeZone: String
        var githubEvents: [String]
        var models: [Model]
        var defaultModel: String?
        var permissions: [Permission]
        var defaultPermission: String?
        var workspaces: [Workspace]
        var connectors: [Connector]
        var reminders: Int
        /// Empty when the harness has no capability profiles.
        var capabilityProfiles: [Profile]

        init(_ v: JSONValue) {
            timeZone = v["timeZone"]?.string ?? TimeZone.current.identifier
            githubEvents = (v["githubEvents"]?.array ?? []).compactMap(\.string)
            models = (v["models"]?.array ?? []).compactMap { m in
                guard let p = m["provider"]?.string, let id = m["model"]?.string else { return nil }
                return Model(provider: p, providerName: m["providerName"]?.string ?? p, model: id, name: m["name"]?.string ?? id)
            }
            defaultModel = v["defaultModel"]?.string ?? v.at("defaultModel.model")?.string
            permissions = (v["permissions"]?.array ?? []).compactMap { p in
                p["value"]?.string.map { Permission(value: $0, name: p["name"]?.string ?? $0, asks: p["approval"]?.string != "never") }
            }
            defaultPermission = v["defaultPermission"]?.string
            workspaces = (v["workspaces"]?.array ?? []).compactMap { w in
                w["id"]?.string.map { Workspace(id: $0, title: w["title"]?.string ?? $0, path: w["path"]?.string ?? "") }
            }
            connectors = (v["connectors"]?.array ?? []).compactMap { c in
                c["name"]?.string.map { Connector(name: $0, enabled: c["enabled"]?.bool ?? true) }
            }
            reminders = v["reminders"]?.int ?? 0
            capabilityProfiles = (v["capabilityProfiles"]?.array ?? []).compactMap { p in
                p["id"]?.string.map { Profile(id: $0, name: p["name"]?.string ?? p["title"]?.string ?? $0, mode: p["mode"]?.string ?? "limited") }
            }
        }
    }

    /// When a task runs on its own: hourly (minute), daily, weekdays, weekly (ISO days),
    /// monthly (day), once (date), at a time in an IANA zone.
    struct Schedule: Equatable {
        enum Kind: String, CaseIterable, Identifiable {
            case hourly, daily, weekdays, weekly, monthly, once
            var id: String { rawValue }
            var label: String {
                switch self {
                case .hourly: "Hourly"; case .daily: "Daily"; case .weekdays: "Weekdays"
                case .weekly: "Weekly"; case .monthly: "Monthly"; case .once: "Once"
                }
            }
        }

        var kind: Kind = .daily
        var time = "09:00"
        var minute = 0
        var weekdays: [Int] = [1]
        var day = 1
        var date = ""
        var timeZone: String

        init(timeZone: String) { self.timeZone = timeZone }

        init?(_ v: JSONValue?) {
            guard let v, let k = v["kind"]?.string, let kind = Kind(rawValue: k) else { return nil }
            self.kind = kind
            time = v["time"]?.string ?? "09:00"
            minute = v["minute"]?.int ?? 0
            weekdays = (v["weekdays"]?.array ?? []).compactMap(\.int)
            if weekdays.isEmpty { weekdays = [1] }
            day = v["day"]?.int ?? 1
            date = v["date"]?.string ?? ""
            timeZone = v["timeZone"]?.string ?? "UTC"
        }

        var json: JSONValue {
            var o: [String: JSONValue] = ["kind": .string(kind.rawValue), "timeZone": .string(timeZone)]
            switch kind {
            case .hourly: o["minute"] = .number(Double(minute))
            case .daily, .weekdays: o["time"] = .string(time)
            case .weekly: o["time"] = .string(time); o["weekdays"] = .array(weekdays.sorted().map { .number(Double($0)) })
            case .monthly: o["time"] = .string(time); o["day"] = .number(Double(day))
            case .once: o["time"] = .string(time); o["date"] = .string(date)
            }
            return .object(o)
        }

        static let dayNames = [1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun"]

        /// The web's labels: "Daily at 09:00", "Every Mon, Thu at 08:30"...
        var label: String {
            switch kind {
            case .hourly: String(format: "Hourly at :%02d", minute)
            case .daily: "Daily at \(time)"
            case .weekdays: "Weekdays at \(time)"
            case .weekly: "Every \(weekdays.sorted().compactMap { Self.dayNames[$0] }.joined(separator: ", ")) at \(time)"
            case .monthly: "Monthly on day \(day) at \(time)"
            case .once: "Once, \(date) at \(time)"
            }
        }
    }

    struct GitHub: Equatable {
        var events: [String]
        var repo: String
        var actions: [String]

        init(events: [String] = ["push"], repo: String = "", actions: [String] = []) {
            self.events = events; self.repo = repo; self.actions = actions
        }

        init?(_ v: JSONValue?) {
            guard let v, v.object != nil else { return nil }
            events = (v["events"]?.array ?? []).compactMap(\.string)
            repo = v["repo"]?.string ?? ""
            actions = (v["actions"]?.array ?? []).compactMap(\.string)
        }

        var json: JSONValue {
            ["events": .array(events.map(JSONValue.string)), "repo": .string(repo), "actions": .array(actions.map(JSONValue.string))]
        }

        var label: String { "On GitHub \(events.joined(separator: ", "))" }
    }

    struct Run: Equatable, Identifiable {
        var id: String
        var trigger: String
        var startedAt: Date?
        var finishedAt: Date?
        var status: String
        var sessionId: String?
        var error: String?
        /// The evidence of the task's acceptance checks, after the run's turn ended.
        var receipt: Missions.Receipt?
        /// How many checks the run is verified against (the task's, copied when it started).
        var checksCount: Int

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            receipt = Missions.Receipt(v["receipt"])
            checksCount = v["checks"]?.array?.count ?? 0
            trigger = v["trigger"]?.string ?? "schedule"
            startedAt = Dates.parse(v["startedAt"])
            finishedAt = Dates.parse(v["finishedAt"])
            status = v["status"]?.string ?? "done"
            sessionId = v["sessionId"]?.string
            error = v["error"]?.string
        }

        var statusName: String {
            switch status {
            case "starting": "Starting"; case "running": "Running"; case "done": "Finished"
            case "verified": "Verified"; case "unverified": "Finished, unverified"; case "uncertain": "Outcome uncertain"
            case "failed": "Failed"; case "skipped": "Skipped"; case "interrupted": "Interrupted"
            default: status.capitalized
            }
        }

        var triggerName: String {
            switch trigger {
            case "manual": "run now"; case "github": "GitHub"; case "api": "API"; default: "Schedule"
            }
        }
    }

    struct Task: Equatable, Identifiable {
        var id: String
        var name: String
        var prompt: String
        /// active | paused | disabled | ended
        var status: String
        var schedule: Schedule?
        var github: GitHub?
        var api: Bool
        var secret: String
        var permission: String?
        var model: (provider: String, model: String)?
        var workspaceId: String?
        var connectors: [String]?
        var notifyMode: String
        var notifyURL: String
        /// The acceptance checks run after each run's turn (vertex-kit/acceptance), as the server keeps them.
        var checks: [JSONValue]
        var capabilityProfileId: String?
        var nextRunAt: Date?
        var runs: [Run]
        var running: Bool
        var hookPath: String
        var disabledReason: String?
        var raw: JSONValue

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            prompt = v["prompt"]?.string ?? ""
            status = v["status"]?.string ?? "active"
            schedule = Schedule(v["schedule"])
            github = GitHub(v["github"])
            api = v["api"]?.bool ?? false
            secret = v["secret"]?.string ?? ""
            permission = v["permission"]?.string
            if let p = v.at("model.provider")?.string, let m = v.at("model.model")?.string { model = (p, m) }
            workspaceId = v["workspaceId"]?.string
            connectors = v["connectors"]?.array?.compactMap(\.string)
            notifyMode = v.at("notify.mode")?.string ?? "never"
            notifyURL = v.at("notify.url")?.string ?? ""
            checks = v["checks"]?.array ?? []
            capabilityProfileId = v["capabilityProfileId"]?.string
            nextRunAt = Dates.parse(v["nextRunAt"])
            runs = (v["runs"]?.array ?? []).compactMap(Run.init)
            running = v["running"]?.bool ?? false
            hookPath = v["hookPath"]?.string ?? ""
            disabledReason = v["disabledReason"]?.string
            raw = v
        }

        static func == (a: Task, b: Task) -> Bool { a.raw == b.raw }

        var statusName: String {
            switch status {
            case "paused": "Paused"; case "disabled": "Auto-disabled"; case "ended": "Ended"; default: "Active"
            }
        }

        /// Each trigger in words: the schedule, "On GitHub push", "On API call".
        var triggerLabels: [String] {
            [schedule?.label, github?.label, api ? "On API call" : nil].compactMap { $0 }
        }

        /// The webhook URL, on the harness's own origin.
        func hookURL(base: URL) -> String {
            guard !hookPath.isEmpty else { return "" }
            if hookPath.hasPrefix("http") { return hookPath }
            return HarnessGate.origin(base) + hookPath
        }
    }

    /// "in 12 min", "in 3 h", "in 2 d" (the web's next-run wording).
    static func until(_ date: Date, now: Date = .now) -> String {
        let s = max(0, date.timeIntervalSince(now))
        if s < 3600 { return "in \(max(1, Int((s / 60).rounded(.up)))) min" }
        if s < 86400 { return "in \(Int((s / 3600).rounded())) h" }
        return "in \(Int((s / 86400).rounded())) d"
    }

    /// The task form: what the web sends for create (whole) and update (the same fields).
    struct Draft: Equatable {
        var id: String?
        var name = ""
        var prompt = ""
        var permission: String?
        var model: String?          // "provider/model", nil = default
        var schedule: Schedule?
        var github: GitHub?
        var api = false
        var workspaceId: String?
        var connectors: [String]?   // nil = all
        var notifyMode = "never"
        var notifyURL = ""
        var capabilityProfileId: String?
        var checks: [Missions.CheckDraft] = []

        init(timeZone: String) { schedule = Schedule(timeZone: timeZone) }

        init(_ t: Task) {
            id = t.id
            name = t.name
            prompt = t.prompt
            permission = t.permission
            model = t.model.map { "\($0.provider)/\($0.model)" }
            schedule = t.schedule
            github = t.github
            api = t.api
            workspaceId = t.workspaceId
            connectors = t.connectors
            notifyMode = t.notifyMode
            notifyURL = t.notifyURL
            capabilityProfileId = t.capabilityProfileId
            checks = t.checks.map(Missions.CheckDraft.init)
        }

        /// From "Describe it": `{name, prompt, schedule}`.
        init(draft v: JSONValue, timeZone: String) {
            name = v["name"]?.string ?? ""
            prompt = v["prompt"]?.string ?? ""
            schedule = Schedule(v["schedule"]) ?? Schedule(timeZone: timeZone)
        }

        var hasTrigger: Bool { schedule != nil || github != nil || api }

        /// The web's checks, in its words.
        var problem: String? {
            if name.trimmingCharacters(in: .whitespaces).isEmpty { return "Name is required." }
            if prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Instructions are required." }
            if !hasTrigger { return "Add at least one trigger." }
            if let s = schedule {
                if s.kind == .weekly && s.weekdays.isEmpty { return "Pick at least one day." }
                if s.kind == .once && s.date.isEmpty { return "Pick a date." }
            }
            if let g = github {
                if g.events.isEmpty { return "Pick at least one GitHub event." }
                if !g.repo.isEmpty && g.repo.range(of: #"^[\w.-]+/[\w.-]+$"#, options: .regularExpression) == nil {
                    return "Repository: owner/name, or empty for any repository."
                }
            }
            if notifyMode != "never", let u = URL(string: notifyURL), !["http", "https"].contains(u.scheme ?? "") { return "Webhook URL: http:// or https://." }
            if notifyMode != "never", notifyURL.isEmpty { return "Webhook URL: http:// or https://." }
            return Self.checkProblem(checks)
        }

        /// The acceptance checks' own rules (vertex-kit/acceptance validateChecks), for what the form edits.
        static func checkProblem(_ checks: [Missions.CheckDraft]) -> String? {
            for (i, c) in checks.enumerated() {
                let f = c.fields
                let n = "Check \(i + 1)"
                if ["file_exists", "file_contains", "json_equals", "sha256"].contains(c.kind) {
                    let path = f.string("path").trimmingCharacters(in: .whitespaces)
                    if path.isEmpty { return "\(n): add the file path." }
                    if path.hasPrefix("/") || path.split(separator: "/").contains("..") { return "\(n): the path is relative to the task workspace." }
                }
                if c.kind == "file_contains", f.string("contains").trimmingCharacters(in: .whitespaces).isEmpty { return "\(n): add the expected text." }
                if c.kind == "sha256", f.string("sha256").range(of: #"^[a-fA-F0-9]{64}$"#, options: .regularExpression) == nil {
                    return "\(n): a SHA-256 is 64 hex characters."
                }
                if c.kind == "http_status" || c.kind == "http_json" {
                    guard let u = URL(string: f.string("url")), ["http", "https"].contains(u.scheme ?? "") else { return "\(n): add an http:// or https:// URL." }
                }
            }
            return nil
        }

        var task: JSONValue {
            var o: [String: JSONValue] = [
                "name": .string(name.trimmingCharacters(in: .whitespaces)),
                "prompt": .string(prompt.trimmingCharacters(in: .whitespacesAndNewlines)),
                "schedule": schedule?.json ?? .null,
                "github": github?.json ?? .null,
                "api": .bool(api),
                "permission": permission.map(JSONValue.string) ?? .null,
                "workspaceId": workspaceId.map(JSONValue.string) ?? .null,
                "connectors": connectors.map { .array($0.map(JSONValue.string)) } ?? .null,
                "notify": ["mode": .string(notifyMode), "url": .string(notifyMode == "never" ? "" : notifyURL)],
                "capabilityProfileId": capabilityProfileId.map(JSONValue.string) ?? .null,
                "checks": .array(checks.map(\.json)),
            ]
            if let m = model, let slash = m.firstIndex(of: "/") {
                o["model"] = ["provider": .string(String(m[..<slash])), "model": .string(String(m[m.index(after: slash)...]))]
            } else {
                o["model"] = .null
            }
            return .object(o)
        }
    }

    enum Action: Equatable {
        case create(Draft)
        case update(Draft)
        case pause(String), resume(String), rotate(String), delete(String)
        case run(String, input: String?)
        /// Checks a finished run again against its acceptance checks; its session must be idle.
        case verify(String, runId: String)

        var body: JSONValue {
            switch self {
            case .create(let d): return ["action": "create", "task": d.task]
            case .update(let d): return ["action": "update", "id": .string(d.id ?? ""), "task": d.task]
            case .pause(let id): return ["action": "pause", "id": .string(id)]
            case .resume(let id): return ["action": "resume", "id": .string(id)]
            case .rotate(let id): return ["action": "rotate", "id": .string(id)]
            case .delete(let id): return ["action": "delete", "id": .string(id)]
            case .verify(let id, let runId): return ["action": "verify", "id": .string(id), "runId": .string(runId)]
            case .run(let id, let input):
                var o: [String: JSONValue] = ["action": "run", "id": .string(id)]
                if let input, !input.isEmpty { o["input"] = .string(input) }
                return .object(o)
            }
        }
    }

    // MARK: Calls

    @MainActor static func state(_ rpc: RPCClient) async throws -> State {
        State(try await rpc.http("GET", "\(base)/state"))
    }

    /// The task the action left (or nil after delete).
    @MainActor @discardableResult
    static func act(_ rpc: RPCClient, _ action: Action) async throws -> Task? {
        try await rpc.http("POST", "\(base)/act", json: action.body)["task"].flatMap(Task.init)
    }

    @MainActor static func draft(_ rpc: RPCClient, description: String, timeZone: String) async throws -> JSONValue {
        let v = try await rpc.http("POST", "\(base)/draft", json: ["description": .string(description), "timeZone": .string(timeZone)])
        guard let d = v["draft"] else { throw HarnessError.badResponse("draft") }
        return d
    }
}
