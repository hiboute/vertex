import Foundation

/// A project's settings, as Claude's project settings: General (name, what to work on, the
/// models, archive, delete), Memory (instructions, MEMORY.md, memory files, export and import),
/// Environment (where threads run, repositories in every thread, folders on the person's Mac),
/// Usage (what the project made and the tokens it used) and Advanced (pause, restart the
/// coordinator, debug access for another project). The harness side is the `project-settings`
/// module (api/project-settings); project details are project-memory's.

/// A model pick: a provider and a model; nil in the settings means the default.
struct ModelRef: Equatable, Hashable {
    var provider: String
    var model: String

    init(provider: String, model: String) { self.provider = provider; self.model = model }

    init?(_ v: JSONValue?) {
        guard let p = v?["provider"]?.string, let m = v?["model"]?.string, !p.isEmpty, !m.isEmpty else { return nil }
        provider = p; model = m
    }

    var json: JSONValue { ["provider": .string(provider), "model": .string(model)] }
    var key: String { "\(provider)/\(model)" }
}

/// One model the harness offers, with its reasoning efforts.
struct SettingsModelChoice: Identifiable, Equatable {
    var ref: ModelRef
    var name: String
    var providerName: String
    var efforts: [String]
    var id: String { ref.key }

    init?(_ v: JSONValue) {
        guard let ref = ModelRef(v) else { return nil }
        self.ref = ref
        name = v["name"]?.string ?? ref.model
        providerName = v["providerName"]?.string ?? ref.provider
        efforts = (v["efforts"]?.array ?? []).compactMap(\.string).filter { $0 != "off" }
    }
}

/// A folder of the person's Mac threads may use without asking.
struct ComputerFolder: Equatable, Hashable, Identifiable {
    var deviceId: String
    var path: String
    var deviceName: String?
    var id: String { deviceId + "\u{0}" + path }

    init(deviceId: String, path: String, deviceName: String?) {
        self.deviceId = deviceId; self.path = path; self.deviceName = deviceName
    }

    init?(_ v: JSONValue) {
        guard let d = v["deviceId"]?.string, let p = v["path"]?.string else { return nil }
        deviceId = d; path = p
        deviceName = v["deviceName"]?.string
    }

    var json: JSONValue {
        var o: [String: JSONValue] = ["deviceId": .string(deviceId), "path": .string(path)]
        if let deviceName, !deviceName.isEmpty { o["deviceName"] = .string(deviceName) }
        return .object(o)
    }
}

/// Another project whose coordinator may read this project's chat and threads, until `until`.
struct DebugAccess: Equatable, Identifiable {
    var projectId: String
    var until: Date?
    var id: String { projectId }

    init?(_ v: JSONValue) {
        guard let id = v["projectId"]?.string else { return nil }
        projectId = id
        until = Dates.parse(v["until"])
    }
}

/// What `project-settings` keeps for a project.
struct ProjectSettingsValues: Equatable {
    var coordinatorModel: ModelRef?
    var threadModel: ModelRef?
    var threadEffort: String?
    var continueOnReset = true
    var paused = false
    var pausedAt: Date?
    var repos: [String] = []
    var computerOn = true
    var folders: [ComputerFolder] = []
    var debugAccess: [DebugAccess] = []

    init() {}

    init(_ v: JSONValue?) {
        coordinatorModel = ModelRef(v?["coordinatorModel"])
        threadModel = ModelRef(v?["threadModel"])
        threadEffort = v?["threadEffort"]?.string
        continueOnReset = v?["continueOnReset"]?.bool ?? true
        paused = v?["paused"]?.bool ?? false
        pausedAt = Dates.parse(v?["pausedAt"])
        repos = (v?["repos"]?.array ?? []).compactMap(\.string)
        computerOn = v?["computer"]?["on"]?.bool ?? true
        folders = (v?["computer"]?["folders"]?.array ?? []).compactMap(ComputerFolder.init)
        debugAccess = (v?["debugAccess"]?.array ?? []).compactMap(DebugAccess.init)
    }
}

/// A memory of the project, as the Memory tab lists it (a "memory file").
struct ProjectMemoryNote: Identifiable, Equatable, Hashable {
    var id: String
    var title: String
    var text: String
    var status: String
    var pinned: Bool
    var stale: Bool
    var updatedAt: Date?
    var revision: Int?
    var source: String?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        title = v["title"]?.string ?? "Note"
        text = v["text"]?.string ?? ""
        status = v["status"]?.string ?? "accepted"
        pinned = v["pinned"]?.bool ?? false
        stale = v["stale"]?.bool ?? false
        updatedAt = Dates.parse(v["updatedAt"])
        revision = v["revision"]?.int
        if let t = v["source"]?["type"]?.string, let s = v["source"]?["value"]?.string, !s.isEmpty { source = "\(t) \(s)" }
    }

    /// "deploy-rules.md": the note's title as a file name, as Claude's memory files read.
    var fileName: String { ProjectSettingsText.fileName(title) }
}

/// The Memory tab's numbers: the notes every thread reads (MEMORY.md) and the others.
struct ProjectMemorySummary: Equatable {
    var pinned: [ProjectMemoryNote] = []
    var files: [ProjectMemoryNote] = []
    var characters = 0
    var charLimit = 9000
    var limit = 8
    var overLimit = false
    var knowledge = 0
    var artifacts = 0

    init() {}

    init(_ v: JSONValue?) {
        pinned = (v?["pinned"]?.array ?? []).compactMap(ProjectMemoryNote.init)
        files = (v?["files"]?.array ?? []).compactMap(ProjectMemoryNote.init)
        characters = v?["characters"]?.int ?? 0
        charLimit = v?["charLimit"]?.int ?? 9000
        limit = v?["limit"]?.int ?? 8
        overLimit = v?["overLimit"]?.bool ?? false
        knowledge = v?["knowledge"]?.int ?? 0
        artifacts = v?["artifacts"]?.int ?? 0
    }

    var indexUpdatedAt: Date? { pinned.compactMap(\.updatedAt).max() }
    func note(_ id: String) -> ProjectMemoryNote? { (pinned + files).first { $0.id == id } }
}

/// `GET api/project-settings/state`.
struct ProjectSettingsState: Equatable {
    var project: HarnessProject
    var settings: ProjectSettingsValues
    var models: [SettingsModelChoice]
    var defaultModel: ModelRef?
    var memory: ProjectMemorySummary

    init?(_ v: JSONValue) {
        guard let p = v["project"].flatMap(HarnessProject.init) else { return nil }
        project = p
        settings = ProjectSettingsValues(v["settings"])
        models = (v["models"]?.array ?? []).compactMap(SettingsModelChoice.init)
        defaultModel = ModelRef(v["defaultModel"])
        memory = ProjectMemorySummary(v["memory"])
    }

    /// The model a pick shows: the one picked, else the default.
    func shown(_ pick: ModelRef?) -> (name: String, efforts: [String]) {
        if let pick {
            if let m = models.first(where: { $0.ref == pick }) { return (m.name, m.efforts) }
            return (pick.model, [])
        }
        if let d = defaultModel, let m = models.first(where: { $0.ref == d }) { return (m.name, m.efforts) }
        return (defaultModel?.model ?? "Default", [])
    }
}

/// Tokens of a session (the gate's `usage/sessions`), cached and written counted apart.
struct SessionTokens: Equatable {
    var input = 0, output = 0, cached = 0, cacheWrite = 0
    init(_ v: JSONValue?) {
        input = v?["input"]?.int ?? 0
        output = v?["output"]?.int ?? 0
        cached = v?["cached"]?.int ?? 0
        cacheWrite = v?["cacheWrite"]?.int ?? 0
    }
    init() {}
    var total: Int { input + output }
}

/// The Usage tab's token totals, in Claude's four parts.
struct TokenTotals: Equatable {
    var input = 0, output = 0, cacheWrite = 0, cacheRead = 0
    var total: Int { input + output + cacheWrite + cacheRead }

    /// Input is counted with its cache reads and writes in it: they are taken out once.
    static func of(_ list: [SessionTokens]) -> TokenTotals {
        var t = TokenTotals()
        for s in list {
            t.input += max(0, s.input - s.cached - s.cacheWrite)
            t.output += s.output
            t.cacheRead += s.cached
            t.cacheWrite += s.cacheWrite
        }
        return t
    }
}

/// A recurring task of the project (automations with this projectId).
struct ProjectRecurring: Identifiable, Equatable {
    var id: String
    var name: String
    var label: String
    var active: Bool
    var runSessions: [String]

    init?(_ v: JSONValue, projectId: String) {
        guard let id = v["id"]?.string, v["projectId"]?.string == projectId else { return nil }
        self.id = id
        name = v["name"]?.string ?? id
        label = v["label"]?.string ?? v["schedule"]?["label"]?.string ?? ""
        active = (v["status"]?.string ?? "active") == "active"
        runSessions = (v["runs"]?.array ?? []).compactMap { $0["sessionId"]?.string }
    }
}

enum ProjectSettingsText {
    /// "13.7B", "51.7M", "4K", "718": tokens as Claude's Usage tab writes them.
    static func short(_ n: Int) -> String {
        let v = Double(n)
        for (d, u) in [(1e9, "B"), (1e6, "M"), (1e3, "K")] where abs(v) >= d {
            let x = v / d
            let r = x >= 100 ? x.rounded() : (x * 10).rounded() / 10
            return (r == r.rounded() ? String(Int(r)) : String(r)) + u
        }
        return String(Int(v.rounded()))
    }

    /// "26.2 KB": characters as the memory size bar shows them.
    static func kb(_ chars: Int) -> String {
        let r = (Double(chars) / 102.4).rounded() / 10
        return (r == r.rounded() ? String(Int(r)) : String(r)) + " KB"
    }

    static func fileName(_ title: String) -> String {
        let lower = title.lowercased()
        var out = ""
        var dash = false
        for c in lower {
            if c.isASCII && (c.isLetter || c.isNumber) { out.append(c); dash = false }
            else if !dash && !out.isEmpty { out.append("-"); dash = true }
        }
        while out.hasSuffix("-") { out.removeLast() }
        return String((out.isEmpty ? "note" : out).prefix(60)) + ".md"
    }

    static func plural(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }

    /// "Updated 1 hour ago", "Updated yesterday", "Updated Nov 3".
    static func updated(_ date: Date?, now: Date = .now) -> String {
        guard let date else { return "" }
        let s = now.timeIntervalSince(date)
        if s < 60 { return "Updated just now" }
        if s < 3600 { let m = Int(s / 60); return "Updated \(m) minute\(m == 1 ? "" : "s") ago" }
        if s < 86400 { let h = Int(s / 3600); return "Updated \(h) hour\(h == 1 ? "" : "s") ago" }
        if s < 2 * 86400 { return "Updated yesterday" }
        if s < 7 * 86400 { return "Updated \(Int(s / 86400)) days ago" }
        let f = DateFormatter()
        f.dateFormat = Calendar.current.isDate(date, equalTo: now, toGranularity: .year) ? "MMM d" : "MMM d, yyyy"
        return "Updated " + f.string(from: date)
    }

    static func capitalized(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
}

enum ProjectSettingsAPI {
    private static let base = "api/project-settings"
    private static let harness = ["x-harness": "1"]

    static func state(_ rpc: RPCClient, projectId: String) async throws -> ProjectSettingsState {
        #if DEBUG
        if Demo.isOn, let s = Demo.projectSettings(projectId) { return s }
        #endif
        let v = try await rpc.http("GET", "\(base)/state", query: ["projectId": projectId])
        guard let s = ProjectSettingsState(v) else { throw HarnessError.badResponse("project-settings/state") }
        return s
    }

    /// Saves some settings (only the fields sent); answers them as saved.
    static func update(_ rpc: RPCClient, projectId: String, _ fields: [String: JSONValue]) async throws -> ProjectSettingsValues {
        #if DEBUG
        if Demo.isOn { return Demo.applySettings(fields) }
        #endif
        var body = fields
        body["action"] = "settings.update"
        body["projectId"] = .string(projectId)
        return ProjectSettingsValues(try await act(rpc, body)["settings"])
    }

    static func grantDebug(_ rpc: RPCClient, projectId: String, link: String, days: Int) async throws -> ProjectSettingsValues {
        ProjectSettingsValues(try await act(rpc, ["action": "debug.grant", "projectId": .string(projectId),
                                                  "link": .string(link), "days": .number(Double(days))])["settings"])
    }

    static func revokeDebug(_ rpc: RPCClient, projectId: String, readerId: String) async throws -> ProjectSettingsValues {
        ProjectSettingsValues(try await act(rpc, ["action": "debug.revoke", "projectId": .string(projectId),
                                                  "readerId": .string(readerId)])["settings"])
    }

    /// "Tell the coordinator what to change or remove": the project chat proposes the changes.
    static func askMemory(_ rpc: RPCClient, projectId: String, coordinatorId: String, text: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "memory.ask", "projectId": .string(projectId),
                                "coordinatorId": .string(coordinatorId), "text": .string(text)])
    }

    /// The project's memory as a file: Markdown (MEMORY.md and its notes) or the harness's JSON package.
    static func export(_ rpc: RPCClient, project: HarnessProject, json: Bool) async throws -> URL {
        var query = ["projectId": project.id]
        if json { query["format"] = "json" }
        let slug = ProjectSettingsText.fileName(project.name).replacingOccurrences(of: ".md", with: "")
        let day = ISO8601DateFormatter.string(from: .now, timeZone: TimeZone(identifier: "UTC")!, formatOptions: [.withFullDate])
        return try await rpc.download("\(base)/memory/export", query: query, filename: "\(slug)-memory-\(day).\(json ? "json" : "md")",
                                      folder: "project-memory")
    }

    struct Imported { var imported: Int; var pinned: Int; var review: Bool; var failed: [String] }

    /// Imports one file: Markdown notes are kept (MEMORY.md's read by every thread), a JSON package waits for review.
    static func importMemory(_ rpc: RPCClient, projectId: String, filename: String, text: String) async throws -> Imported {
        let v = try await rpc.http("POST", "\(base)/memory/import", json: ["projectId": .string(projectId), "filename": .string(filename),
                                                                         "text": .string(text)], headers: harness, timeout: 120)
        return Imported(imported: v["imported"]?.int ?? 0, pinned: v["pinned"]?.int ?? 0, review: v["review"]?.bool ?? false,
                        failed: (v["failed"]?.array ?? []).compactMap(\.string))
    }

    /// Lines added and removed by the pull requests of the threads.
    static func changes(_ rpc: RPCClient, pulls: [ThreadPullRequest]) async -> (additions: Int, deletions: Int) {
        var seen = Set<String>()
        let unique = pulls.filter { seen.insert("\($0.repo.lowercased())#\($0.number)").inserted }
        guard !unique.isEmpty else { return (0, 0) }
        #if DEBUG
        if Demo.isOn { return (21_400, 6_300) }
        #endif
        let list = JSONValue.array(unique.map { ["repo": .string($0.repo), "number": .number(Double($0.number))] })
        guard let v = try? await rpc.http("POST", "\(base)/changes", json: ["pulls": list], headers: harness) else { return (0, 0) }
        return (v["additions"]?.int ?? 0, v["deletions"]?.int ?? 0)
    }

    /// Tokens of the person's own sessions, all days (the gate; empty on a harness without it).
    static func tokens(_ rpc: RPCClient, sessionIds: [String]) async -> [String: SessionTokens] {
        let ids = Array(Set(sessionIds)).sorted().prefix(500)
        guard !ids.isEmpty else { return [:] }
        #if DEBUG
        if Demo.isOn { return Demo.sessionTokens(Array(ids)) }
        #endif
        guard let v = try? await rpc.http("GET", "__harness/api/usage/sessions", query: ["ids": ids.joined(separator: ",")]),
              let o = v["sessions"]?.object else { return [:] }
        return o.mapValues { SessionTokens($0) }
    }

    /// The project's recurring tasks (automations), with their runs.
    static func recurring(_ rpc: RPCClient, projectId: String) async -> [ProjectRecurring] {
        #if DEBUG
        if Demo.isOn { return Demo.recurring }
        #endif
        guard await FeatureAvailability.shared.offers(.automations),
              let v = try? await rpc.http("GET", "api/automations/state") else { return [] }
        return (v["tasks"]?.array ?? []).compactMap { ProjectRecurring($0, projectId: projectId) }
    }

    static func setRecurring(_ rpc: RPCClient, id: String, active: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        try await rpc.http("POST", "api/automations/act", json: ["action": .string(active ? "resume" : "pause"), "id": .string(id)])
    }

    /// Starts the project chat over in a new session (project-threads).
    static func restartCoordinator(_ rpc: RPCClient, projectId: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        try await rpc.http("POST", "api/project-threads/act", json: ["action": "coordinator.restart", "projectId": .string(projectId)],
                           headers: harness)
    }

    /// Removes a memory, or sets whether every thread reads it (project-memory).
    static func removeMemory(_ rpc: RPCClient, projectId: String, note: ProjectMemoryNote) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        var body: [String: JSONValue] = ["action": "memory.remove", "projectId": .string(projectId), "id": .string(note.id)]
        if let r = note.revision { body["revision"] = .number(Double(r)) }
        try await rpc.http("POST", "api/project-memory/act", json: .object(body), headers: harness)
    }

    static func pinMemory(_ rpc: RPCClient, projectId: String, note: ProjectMemoryNote, pinned: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        var body: [String: JSONValue] = ["action": "memory.pin", "projectId": .string(projectId), "id": .string(note.id), "pinned": .bool(pinned)]
        if let r = note.revision { body["revision"] = .number(Double(r)) }
        try await rpc.http("POST", "api/project-memory/act", json: .object(body), headers: harness)
    }

    private static func act(_ rpc: RPCClient, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await rpc.http("POST", "\(base)/act", json: .object(body), headers: harness)
    }
}

#if DEBUG
extension Demo {
    private static var demoSettings = ProjectSettingsValues()

    static func projectSettings(_ projectId: String) -> ProjectSettingsState? {
        guard let p = projects.first(where: { $0.id == projectId }) ?? projects.first else { return nil }
        let ago = { (minutes: Double) -> JSONValue in .number((Date().timeIntervalSince1970 - minutes * 60) * 1000) }
        let notes: [(String, String, Bool, Double)] = [
            ("Deploy rules", "A merge to `main` deploys to vertex.example.com within minutes. Releases go out on Tuesdays.", true, 60),
            ("Secrets", "Env values come from the secrets vault only, never a compose file.", true, 300),
            ("iOS is native", "Every harness page gets a native screen on iPhone, iPad and Mac; never a web view.", true, 900),
            ("Test runner", "Node 24 at /opt/node24/bin; the browser group needs CHROME_BIN.", false, 30),
            ("Gate usage", "Cache write is counted apart since 6 Dec 2026.", false, 2000),
            ("Mac runner", "Apps CI runs on a Mac runner; one job folder per run.", false, 9000),
        ]
        var v: [String: JSONValue] = [
            "project": ["id": .string(p.id), "name": .string(p.name), "icon": .string(p.icon), "revision": 4,
                        "description": "Ship the harness as Claude's: project chat, threads, settings.",
                        "instructions": "Commit as the owner only. Keep the iOS screens native.", "repo": "acme/vertex-harness"],
            "defaultModel": ["provider": "anthropic", "model": "claude-opus-5-5"],
            "models": [
                ["provider": "anthropic", "providerName": "Anthropic", "model": "claude-opus-5-5", "name": "Opus 5.5", "efforts": ["low", "medium", "high", "xhigh"]],
                ["provider": "anthropic", "providerName": "Anthropic", "model": "claude-sonnet-5-5", "name": "Sonnet 5.5", "efforts": ["low", "medium", "high"]],
                ["provider": "litellm", "providerName": "Sparks", "model": "qwen4-coder", "name": "Qwen4 Coder", "efforts": []],
            ],
        ]
        let rows = notes.enumerated().map { i, n -> JSONValue in
            ["id": .string("m\(i)"), "title": .string(n.0), "text": .string(n.1), "status": i == 4 ? "proposed" : "accepted",
             "pinned": .bool(n.2), "updatedAt": ago(n.3), "revision": 1]
        }
        let pinned = rows.filter { $0["pinned"]?.bool == true }
        v["memory"] = ["pinned": .array(pinned), "files": .array(rows.filter { $0["pinned"]?.bool != true }),
                       "characters": 26_800, "charLimit": 9000, "limit": 8, "overLimit": true, "knowledge": 14, "artifacts": 6]
        guard var s = ProjectSettingsState(.object(v)) else { return nil }
        s.settings = demoSettings
        if s.settings.repos.isEmpty && s.settings.folders.isEmpty {
            s.settings.repos = ["acme/infra", "acme/vertex-plugins"]
            s.settings.folders = [ComputerFolder(deviceId: "mac-mini", path: "~/GIT/infra", deviceName: "Mac mini")]
        }
        return s
    }

    static func applySettings(_ fields: [String: JSONValue]) -> ProjectSettingsValues {
        var s = demoSettings
        if let v = fields["coordinatorModel"] { s.coordinatorModel = ModelRef(v) }
        if let v = fields["threadModel"] { s.threadModel = ModelRef(v) }
        if let v = fields["threadEffort"] { s.threadEffort = v.string }
        if let v = fields["continueOnReset"]?.bool { s.continueOnReset = v }
        if let v = fields["paused"]?.bool { s.paused = v; s.pausedAt = v ? .now : nil }
        if let v = fields["repos"]?.array { s.repos = v.compactMap(\.string) }
        if let v = fields["computerOn"]?.bool { s.computerOn = v }
        if let v = fields["folders"]?.array { s.folders = v.compactMap(ComputerFolder.init) }
        demoSettings = s
        return s
    }

    static func sessionTokens(_ ids: [String]) -> [String: SessionTokens] {
        var out: [String: SessionTokens] = [:]
        for (i, id) in ids.enumerated() {
            let n = 2_000_000 / (i + 1)
            let v: JSONValue = ["input": .number(Double(n * 6)), "output": .number(Double(n / 3)),
                                "cached": .number(Double(n * 4)), "cacheWrite": .number(Double(n))]
            out[id] = SessionTokens(v)
        }
        return out
    }

    static var recurring: [ProjectRecurring] {
        let list: [JSONValue] = [["id": "r1", "projectId": "x", "name": "Nightly dependency check", "label": "Every day at 02:00", "status": "active", "runs": [["sessionId": "rs1"]]],
         ["id": "r2", "projectId": "x", "name": "Weekly release notes", "label": "Mondays at 09:00", "status": "paused", "runs": []]]
        return list.compactMap { ProjectRecurring($0, projectId: "x") }
    }
}
#endif
