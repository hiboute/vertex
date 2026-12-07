import Foundation

struct Workspace: Identifiable, Equatable {
    var id: String
    var path: String
    var title: String
    var sessionIds: [String]
    var updatedAt: Date?

    init?(_ j: JSONValue) {
        guard let id = j["workspaceId"]?.string else { return nil }
        self.id = id
        path = j["path"]?.string ?? ""
        title = j["title"]?.string ?? (path as NSString).lastPathComponent
        sessionIds = j["sessionIds"]?.array?.compactMap(\.string) ?? []
        updatedAt = Dates.parse(j["updatedAt"])
    }
}

struct SessionSummary: Identifiable, Equatable {
    var id: String
    var title: String?
    var updatedAt: Date?
    var running: Bool
    var blank: Bool
    var cwd: String?
    /// Where the session works now (`workingDirectory` projection). The header's `cwd` never changes,
    /// so after "Move this Session" this is the only field that names the new place.
    var workingDirectory: String?
    /// "subagent" for a subagent's session, "side" for a side chat (dsh 0.2.3); the
    /// lists leave both to their parent, as the web's sidebar does.
    var origin: String?
    var parentSessionId: String?
    /// The agent preset: "chat" for a conversation (the Chat tab), anything else is a code session.
    var agentPreset: String?

    var isSubagent: Bool { origin == "subagent" }
    /// A session the lists show under its parent, not on its own: a subagent or a side chat.
    var isChild: Bool { isSubagent || origin == "side" }

    init?(_ j: JSONValue) {
        guard let id = j["sessionId"]?.string else { return nil }
        self.id = id
        title = j.at("projections.values.title")?.string
        updatedAt = Dates.parse(j["updatedAt"])
        running = j["running"]?.bool ?? false
        blank = j["blank"]?.bool ?? false
        cwd = j["cwd"]?.string
        workingDirectory = j.at("projections.values.workingDirectory")?.string ?? j.at("projectionValues.workingDirectory")?.string
        origin = j["origin"]?.string
        parentSessionId = j["parentSessionId"]?.string
        agentPreset = j.at("projections.values.agentPreset")?.string ?? j.at("projectionValues.agentPreset")?.string
            ?? j["agentPreset"]?.string
    }

    var displayTitle: String {
        let t = title.map(PlainText.strip) ?? ""
        return t.isEmpty ? (blank ? "New session" : "Untitled") : t
    }
}

/// Something the agent is blocked on, from the `$events` waterfall.
struct PendingRequest: Identifiable, Equatable {
    enum Kind: Equatable {
        case approval(toolName: String, callId: String?, reason: String)
        case questions([Question])
    }
    var id: String  // eventId
    var sessionId: String
    var kind: Kind
    var receivedAt = Date()

    init?(_ j: JSONValue) {
        guard j["type"]?.string == "waterfall", let id = j["eventId"]?.string,
              let sid = j["agentId"]?.string, let r = j["request"] else { return nil }
        self.id = id
        sessionId = sid
        switch j["event"]?.string {
        case "approval/request":
            kind = .approval(toolName: r["toolName"]?.string ?? "tool", callId: r["callId"]?.string,
                             reason: r.at("displayReason.en")?.string ?? r["reason"]?.string ?? "")
        case "user-questions/request":
            kind = .questions(r["questions"]?.array?.compactMap(Question.init) ?? [])
        default:
            return nil
        }
    }

    var isApproval: Bool { if case .approval = kind { return true }; return false }
}

struct Question: Identifiable, Equatable {
    struct Option: Equatable, Hashable { var label: String; var description: String? }
    var id: String
    var question: String
    var header: String?
    var options: [Option]
    var multiSelect: Bool

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string else { return nil }
        self.id = id
        question = j["question"]?.string ?? ""
        header = j["header"]?.string
        options = j["options"]?.array?.compactMap { o in
            o["label"]?.string.map { Option(label: $0, description: o["description"]?.string) }
        } ?? []
        multiSelect = j["multiSelect"]?.bool ?? false
    }
}

struct ModelChoice: Identifiable, Hashable {
    var provider: String
    var model: String
    var name: String
    var groupName: String
    var efforts: [Effort]
    var contextWindow: Int?
    var id: String { "\(provider)/\(model)" }

    struct Effort: Hashable, Identifiable { var id: String; var name: String }

    /// The effort picked when the current one is not offered: High, else
    /// Medium, else the top level. Not simply the top level, which is Max on
    /// a cloud model and spends its monthly budget fastest.
    var fallbackEffort: String? {
        for id in ["high", "medium"] where efforts.contains(where: { $0.id == id }) { return id }
        return efforts.last?.id
    }
}

enum ModelCatalog {
    /// `{default:{provider,model}, groups:[{id,name,models:[{id,name,reasoning:{efforts:[{id,name}]}}]}]}`
    static func parse(_ j: JSONValue) -> (choices: [ModelChoice], defaultId: String?) {
        var out: [ModelChoice] = []
        for g in j["groups"]?.array ?? [] {
            let provider = g["id"]?.string ?? g["provider"]?.string ?? ""
            for m in g["models"]?.array ?? [] {
                guard let mid = m["id"]?.string else { continue }
                let efforts = m.at("reasoning.efforts")?.array?.compactMap { e -> ModelChoice.Effort? in
                    guard let id = e["id"]?.string else { return nil }
                    return .init(id: id, name: e["name"]?.string ?? id.capitalized)
                } ?? []
                out.append(ModelChoice(provider: m["provider"]?.string ?? provider, model: mid,
                                       name: m["name"]?.string ?? mid, groupName: g["name"]?.string ?? provider,
                                       efforts: efforts, contextWindow: m["contextWindow"]?.int))
            }
        }
        let d = j["default"].flatMap { d in d["provider"]?.string.flatMap { p in d["model"]?.string.map { "\(p)/\($0)" } } }
        return (out, d)
    }
}

struct PermissionPreset: Identifiable, Hashable {
    var id: String
    var name: String
    var description: String?

    static let fallback: [PermissionPreset] = [
        .init(id: "read-only", name: "Read only"),
        .init(id: "workspace-write", name: "Workspace"),
        .init(id: "danger-full-access", name: "Full access"),
    ]

    static func parse(_ j: JSONValue) -> [PermissionPreset] {
        // `{options:[{value,name}], defaultOptions, defaultPreset}`
        let list = j["options"]?.array ?? j.array ?? []
        let parsed = list.compactMap { p -> PermissionPreset? in
            guard let id = p["value"]?.string ?? p["id"]?.string else { return nil }
            return .init(id: id, name: shortName(id, p["label"]?.string ?? p["title"]?.string),
                         description: p["description"]?.string)
        }
        return parsed.isEmpty ? fallback : parsed
    }

    static func shortName(_ id: String, _ label: String?) -> String {
        fallback.first { $0.id == id }?.name ?? label ?? id
    }
}

/// `JobView`: `{id, kind, label, owner, status, progress, detail, startedAt, finishedAt, output:{total,earliest}}`.
struct Job: Identifiable, Equatable {
    var id: String
    var label: String
    var kind: String
    var status: String          // running | stopping | completed | killed | failed
    var detail: String?
    var progress: String?
    var owner: String?
    var startedAt: Date?
    var finishedAt: Date?
    var outputTotal: Int?

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string ?? j["jobId"]?.string else { return nil }
        self.id = id
        label = j["label"]?.string ?? id
        kind = j["kind"]?.string ?? "job"
        status = j["status"]?.string ?? "running"
        detail = j["detail"]?.string
        progress = j["progress"]?.string
        owner = j["owner"]?.string
        startedAt = Dates.parse(j["startedAt"])
        finishedAt = Dates.parse(j["finishedAt"])
        outputTotal = j.at("output.total")?.int
    }

    var isRunning: Bool { status == "running" || status == "stopping" || status == "pending" }
    var statusText: String {
        if let progress, isRunning { return progress }
        if let detail { return detail }
        return status.capitalized
    }
}

/// Output of one job as `job/follow` delivers it: `opened`, `output` chunks, `status`.
struct JobOutput: Equatable {
    struct Chunk: Equatable { var text: String; var channel: String; var gapBefore: Bool }
    var job: Job?
    var chunks: [Chunk] = []
    var next = 0
    var lossy = false
    /// Cap kept in memory; older text is dropped first.
    var limit = 400_000

    mutating func apply(_ v: JSONValue) {
        switch v["type"]?.string {
        case "opened":
            job = v["job"].flatMap(Job.init) ?? job
            next = v["from"]?.int ?? next
        case "output":
            for c in v["chunks"]?.array ?? [] {
                chunks.append(Chunk(text: c["text"]?.string ?? "", channel: c["channel"]?.string ?? "stdout",
                                    gapBefore: c["gapBefore"]?.bool ?? false))
            }
            next = v["next"]?.int ?? next
            if v["lossy"]?.bool == true { lossy = true }
            trim()
        case "status":
            job = v["job"].flatMap(Job.init) ?? job
        default: break
        }
    }

    var text: String { chunks.map { ($0.gapBefore ? "\n[…]\n" : "") + $0.text }.joined() }

    private mutating func trim() {
        var total = chunks.reduce(0) { $0 + $1.text.utf8.count }
        while total > limit, chunks.count > 1 {
            total -= chunks.removeFirst().text.utf8.count
            lossy = true
        }
    }
}

struct SlashCommand: Identifiable, Hashable {
    var id: String { name }
    var name: String
    var summary: String?
    /// Which host plugin defines it; the web picks its row face by this.
    var definitionId: String? = nil
    /// `input.hint` when the command takes arguments (the web "claims" it into the composer).
    var inputHint: String? = nil
    var hasInput: Bool { inputHint != nil }

    init(name: String, summary: String? = nil, definitionId: String? = nil, inputHint: String? = nil) {
        self.name = name; self.summary = summary; self.definitionId = definitionId; self.inputHint = inputHint
    }

    /// One `commands/list` descriptor: `{definitionId?, name, description, input?: {hint, attachments?}}`.
    init?(_ c: JSONValue) {
        guard let name = c["name"]?.string else { return nil }
        self.init(name: name, summary: c["description"]?.string, definitionId: c["definitionId"]?.string,
                  inputHint: c["input"].flatMap { $0.isNull ? nil : ($0["hint"]?.string ?? "") })
    }
}

/// Titles can carry Markdown (a model writes them); lists and bars show plain text.
enum PlainText {
    static func strip(_ s: String) -> String {
        var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        while t.hasPrefix("#") { t.removeFirst() }
        for m in ["**", "__", "~~", "`"] { t = t.replacingOccurrences(of: m, with: "") }
        // Single * or _ used as emphasis around a word.
        t = t.replacingOccurrences(of: #"(?<![\w*])[*_]([^*_]+)[*_](?![\w*])"#, with: "$1", options: .regularExpression)
        // [text](url) becomes text.
        t = t.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

enum Dates {
    /// dsh uses both epoch milliseconds and ISO strings.
    static func parse(_ v: JSONValue?) -> Date? {
        if let ms = v?.double { return Date(timeIntervalSince1970: ms / 1000) }
        if let s = v?.string {
            let f = ISO8601DateFormatter()
            f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
        }
        return nil
    }
}
