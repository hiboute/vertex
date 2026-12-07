import Foundation

/// The durable address of one subagent chat, as the web opens it
/// (`SessionAddress` kind `subagent`).
struct SubagentLink: Equatable, Hashable {
    var parentSessionId: String
    var childSessionId: String
    /// one-shot | continuable | unknown (external children cannot be opened).
    var mode: String

    var address: JSONValue {
        ["kind": "subagent", "parentSessionId": .string(parentSessionId),
         "childSessionId": .string(childSessionId), "mode": .string(mode)]
    }

    /// Only continuable children take messages, through their live parent.
    var acceptsMessages: Bool { mode == "continuable" }

    /// The web's read-only composer copy for the other modes.
    var readOnlyTitle: String { mode == "one-shot" ? "One-shot subagent record" : "This subagent is read-only" }
    var readOnlyBody: String {
        mode == "one-shot" ? "One-shot tasks do not accept follow-ups; review the full execution record here."
            : "Read the child session to determine whether it can be continued."
    }
}

/// One row of a parent's `subagentCatalog` projection: `{id, createdAt, mode, label?}`.
struct SubagentEntry: Identifiable, Equatable {
    var id: String
    var createdAt: Date?
    var mode: String
    var label: String?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        createdAt = Dates.parse(v["createdAt"])
        mode = v["mode"]?.string ?? "unknown"
        label = v["label"]?.string
    }

    var canOpen: Bool { mode != "external" }
    var title: String { label.map(PlainText.strip).flatMap { $0.isEmpty ? nil : $0 } ?? "Subagent" }

    var modeName: String {
        switch mode {
        case "one-shot": "one-shot"
        case "continuable": "continuable"
        case "external": "External task"
        default: "unknown mode"
        }
    }

    func link(parent: String) -> SubagentLink { SubagentLink(parentSessionId: parent, childSessionId: id, mode: mode) }
}

/// What a catalog row shows, from the child's own projections and status.
struct SubagentRow: Identifiable, Equatable {
    var entry: SubagentEntry
    var running: Bool
    var completed: Bool
    /// The child's session title: the web's one-line task preview.
    var preview: String?
    var tokens: Int?
    var duration: TimeInterval?
    var lastActivity: Date? = nil
    var id: String { entry.id }

    var status: String { running ? "running" : completed ? "completed" : "not running" }
}

enum Subagents {
    static func catalog(_ values: [String: JSONValue]?) -> [SubagentEntry] {
        (values?["subagentCatalog"]?.array ?? []).compactMap(SubagentEntry.init)
    }

    static func row(_ e: SubagentEntry, childValues: [String: JSONValue]?, running: Bool, title: String?, now: Date = .now) -> SubagentRow {
        let timing = childValues?["subagentTiming"]
        return SubagentRow(entry: e, running: running,
                           completed: !running && timing?["lastTurnCompleted"]?.bool == true,
                           preview: title.map(PlainText.strip).flatMap { $0.isEmpty ? nil : $0 },
                           tokens: tokens(childValues?["tokenUsage"]),
                           duration: duration(timing, running: running, now: now),
                           lastActivity: Dates.parse(timing?.at("active.through")))
    }

    /// The four disjoint usage buckets, summed as the web does.
    static func tokens(_ u: JSONValue?) -> Int? {
        guard let u, u.object != nil else { return nil }
        return ["uncachedInputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"].reduce(0) { $0 + (u[$1]?.int ?? 0) }
    }

    /// Settled active time plus the open turn, which keeps counting while running.
    static func duration(_ timing: JSONValue?, running: Bool, now: Date) -> TimeInterval? {
        guard let timing, let settled = timing["settledMs"]?.double else { return nil }
        guard let since = timing.at("active.since")?.double else { return settled / 1000 }
        let end = running ? now.timeIntervalSince1970 * 1000 : (timing.at("active.through")?.double ?? since)
        return (settled + max(0, end - since)) / 1000
    }

    /// "950", "21.3K", "51.8M" (the web's compact token count).
    static func formatTokens(_ n: Int) -> String {
        func scaled(_ x: Double) -> String { x >= 100 ? String(Int(x.rounded())) : String(format: "%g", (x * 10).rounded() / 10) }
        if n < 1000 { return String(n) }
        if n < 1_000_000 { return scaled(Double(n) / 1000) + "K" }
        return scaled(Double(n) / 1_000_000) + "M"
    }

    /// "42s", "3m 05s", "1h 07m 06s", "2d 3h".
    static func formatDuration(_ t: TimeInterval) -> String {
        let s = Int(max(0, t))
        let (d, h, m, sec) = (s / 86400, s / 3600, s / 60, s % 60)
        if d > 0 { return h % 24 == 0 ? "\(d)d" : "\(d)d \(h % 24)h" }
        if h > 0 { return "\(h)h " + String(format: "%02dm %02ds", m % 60, sec) }
        if m > 0 { return "\(m)m " + String(format: "%02ds", sec) }
        return "\(sec)s"
    }
}

extension Subagents {
    /// A delegation call in the transcript: `{description, prompt}` in, `{kind: "activation", subagentId}` out.
    struct Spawn: Equatable {
        var childId: String?
        var label: String
    }

    static func spawn(_ t: ToolRow) -> Spawn? {
        guard t.kind == .agent, t.name != "send_message" else { return nil }
        let result = t.result.flatMap { try? JSONValue.parse(Data($0.utf8)) }
        let child = result?["subagentId"]?.string ?? result?.at("value.subagentId")?.string
        let label = t.arguments["description"]?.string ?? t.arguments["label"]?.string
        guard child != nil || label != nil else { return nil }
        return Spawn(childId: child, label: label.map(PlainText.strip) ?? "Subagent")
    }

    /// The catalog row a spawn refers to: by child id, else by its label.
    static func entry(for s: Spawn, in catalog: [SubagentEntry]) -> SubagentEntry? {
        if let id = s.childId, let e = catalog.first(where: { $0.id == id }) { return e }
        return catalog.first { $0.label == s.label }
    }

    /// Relative age for the overview: "now" while running, then "46m", "5h", "3d".
    static func age(_ d: Date?, running: Bool, now: Date = .now) -> String? {
        if running { return "now" }
        guard let d else { return nil }
        let s = max(0, now.timeIntervalSince(d))
        if s < 60 { return "now" }
        if s < 3600 { return "\(Int(s / 60))m" }
        if s < 86400 { return "\(Int(s / 3600))h" }
        return "\(Int(s / 86400))d"
    }
}

extension SubagentRow {
    /// When it last did something: the end of its latest turn, else its creation.
    var lastActive: Date? { lastActivity ?? entry.createdAt }
}
