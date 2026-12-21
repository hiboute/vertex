import Foundation

/// One tool call shown as a row inside a collapsed activity group.
struct ToolRow: Identifiable, Equatable {
    enum Kind: Equatable { case command, read, edit, search, web, agent, other }

    var id: String  // callId
    var name: String
    var arguments: JSONValue
    var result: String?
    var isError = false
    var detail: String?        // "exit code: 0" from job/settled
    var approval: String?      // "Approval asked", "Allowed once", "Rejected"
    var jobId: String?         // background job started by this call (job/registered)

    var kind: Kind {
        switch name {
        case "bash", "job_output", "job_kill": .command
        case "read", "read_image": .read
        case "edit", "write": .edit
        case "grep", "glob": .search
        case "web_fetch", "web_search": .web
        case "subagent", "subagent_fork", "send_message", "workflow": .agent
        default: .other
        }
    }

    /// The short label in the row: the command, the file name, or the pattern.
    var title: String {
        let a = arguments
        switch kind {
        case .command: return a["command"]?.string ?? a["description"]?.string ?? name
        case .read, .edit: return (a["file_path"]?.string).map { ($0 as NSString).lastPathComponent } ?? name
        case .search: return a["pattern"]?.string ?? name
        case .web: return a["url"]?.string ?? a["queries"]?[0]?.string ?? name
        case .agent: return a["description"]?.string ?? name
        case .other: return name.replacingOccurrences(of: "_", with: " ")
        }
    }

    /// For tools the app has no row of its own for (MCP and plugin tools such as
    /// remote_exec): the argument the web app shows after the name, the command,
    /// the action, the path or the query.
    var argumentSummary: String {
        guard let o = arguments.object else { return "" }
        let keys = ["description", "title", "command", "cmd", "script", "code", "action", "operation", "op",
                    "file_path", "path", "paths", "url", "query", "queries", "pattern", "prompt", "name",
                    "job_id", "jobId", "id"]
        func text(_ v: JSONValue) -> String? {
            switch v {
            case .string(let s): return s.isEmpty ? nil : s
            case .number(let n): return n == n.rounded() ? String(Int(n)) : String(n)
            case .array(let a): let parts = a.compactMap { $0.string }; return parts.isEmpty ? nil : parts.joined(separator: ", ")
            default: return nil
            }
        }
        for k in keys { if let v = o[k], let t = text(v) { return Self.oneLine(t) } }
        for k in o.keys.sorted() { if let t = o[k].flatMap(text) { return Self.oneLine(t) } }
        return ""
    }

    /// The call's arguments as indented JSON, for the expanded row.
    var argumentsJSON: String? {
        guard let o = arguments.object, !o.isEmpty else { return nil }
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? e.encode(arguments)).flatMap { String(data: $0, encoding: .utf8) }
    }

    private static func oneLine(_ s: String) -> String {
        s.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: " ⏎ ")
    }

    var exitCode: Int? {
        guard let d = detail, let r = d.range(of: "exit code: ") else { return nil }
        return Int(d[r.upperBound...].prefix { $0.isNumber || $0 == "-" })
    }

    /// `+added −removed` for edit and write calls.
    var lineDelta: (added: Int, removed: Int)? {
        guard kind == .edit else { return nil }
        func lines(_ s: String?) -> Int { s.map { $0.isEmpty ? 0 : $0.split(separator: "\n", omittingEmptySubsequences: false).count } ?? 0 }
        if name == "write" { return (lines(arguments["content"]?.string), 0) }
        return (lines(arguments["new_string"]?.string), lines(arguments["old_string"]?.string))
    }

    var isRunning: Bool { result == nil }
}

/// Reasoning plus tool calls between two pieces of visible text.
struct ActivityGroup: Equatable {
    /// A thought or a tool call, in the order the agent produced them.
    enum Entry: Equatable, Identifiable {
        case thought(Int)      // index into `reasoning`
        case tool(String)      // ToolRow id
        var id: String {
            switch self { case .thought(let i): "r\(i)"; case .tool(let t): "t" + t }
        }
    }
    var entries: [Entry] = []
    /// `entries`, or thoughts then tools for a group built without them.
    var orderedEntries: [Entry] {
        entries.isEmpty ? reasoning.indices.map(Entry.thought) + tools.map { .tool($0.id) } : entries
    }
    var reasoning: [String] = []
    var thoughtMs: Double = 0
    var tools: [ToolRow] = []

    var isEmpty: Bool { reasoning.isEmpty && tools.isEmpty }

    /// "Thought for 9 s, ran 2 commands, edited 2 files"
    var summary: String {
        var parts: [String] = []
        if !reasoning.isEmpty {
            let s = Int((thoughtMs / 1000).rounded())
            parts.append(s >= 1 ? "Thought for \(s) s" : "Thought briefly")
        }
        func count(_ k: ToolRow.Kind) -> Int { tools.filter { $0.kind == k }.count }
        func plural(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }
        let verbs: [(ToolRow.Kind, String, String, String)] = [
            (.command, "ran", "command", "commands"), (.read, "read", "file", "files"),
            (.edit, "edited", "file", "files"), (.search, "searched", "time", "times"),
            (.web, "browsed", "page", "pages"), (.agent, "started", "agent", "agents"),
            (.other, "used", "tool", "tools"),
        ]
        for (k, verb, one, many) in verbs where count(k) > 0 {
            parts.append("\(verb) \(plural(count(k), one, many))")
        }
        // A rejection changes what happened, so it shows without expanding.
        let rejected = tools.filter { $0.approval == "Rejected" }.count
        if rejected > 0 { parts.append("\(rejected) rejected") }
        guard var first = parts.first else { return "" }
        first = first.prefix(1).uppercased() + first.dropFirst()
        return ([first] + parts.dropFirst()).joined(separator: ", ")
    }
}

/// An image in a user message. dsh logs it as `{type: "image", attachment: ImageAttachmentRef}`;
/// a block with the reference's fields at the top (older logs) is read the same way.
struct UserImage: Equatable, Hashable {
    var attachmentId: String?
    var mediaType: String?
    var name: String?
    var bytes: Int?
    var width: Int?
    var height: Int?

    init(attachmentId: String?, mediaType: String? = nil, name: String? = nil,
         bytes: Int? = nil, width: Int? = nil, height: Int? = nil) {
        self.attachmentId = attachmentId
        self.mediaType = mediaType
        self.name = name
        self.bytes = bytes
        self.width = width
        self.height = height
    }

    init(block: JSONValue) {
        let ref = block["attachment"] ?? block
        self.init(attachmentId: ref["attachmentId"]?.string ?? block["attachmentId"]?.string ?? block["id"]?.string,
                  mediaType: ref["mediaType"]?.string ?? block["mediaType"]?.string,
                  name: ref["name"]?.string ?? block["name"]?.string,
                  bytes: ref["bytes"]?.int, width: ref["width"]?.int, height: ref["height"]?.int)
    }

    /// The reference `session/attachment` takes; nil without the fields the host verifies.
    var attachment: JSONValue? {
        guard let attachmentId, let mediaType, let bytes, let width, let height else { return nil }
        var o: [String: JSONValue] = [
            "attachmentId": .string(attachmentId), "mediaType": .string(mediaType),
            "bytes": .number(Double(bytes)), "width": .number(Double(width)), "height": .number(Double(height)),
        ]
        if let name { o["name"] = .string(name) }
        return .object(o)
    }
}

enum TranscriptItem: Identifiable, Equatable {
    case user(id: String, text: String, images: [UserImage])
    case activity(id: String, ActivityGroup)
    case text(id: String, markdown: String)
    case notice(id: String, text: String, isError: Bool)

    var id: String {
        switch self {
        case .user(let id, _, _), .activity(let id, _), .text(let id, _), .notice(let id, _, _): id
        }
    }
}

/// The reply being streamed right now, built from `assistant-stream` frames.
struct LiveAssistant: Equatable {
    struct Block: Equatable { var type: String; var text = ""; var toolName: String?; var toolId: String?; var args = "" }
    var attemptId: String
    var revision = 0
    var startedAt = Date()
    var blocks: [Int: Block] = [:]
    var committedSeq: Int?

    var orderedBlocks: [Block] { blocks.keys.sorted().compactMap { blocks[$0] } }
    var text: String { orderedBlocks.filter { $0.type == "text" }.map(\.text).joined() }
    var isThinking: Bool { orderedBlocks.last?.type == "reasoning" }
    var runningTool: String? { orderedBlocks.last { $0.type == "tool-call" }?.toolName }
}

/// Folds the session event log into transcript items. Pure value type so it
/// can be tested against captured fixtures.
struct Transcript: Equatable {
    private(set) var events: [Int: JSONValue] = [:]  // seq -> event
    private(set) var items: [TranscriptItem] = []
    private(set) var lastSeq = -1
    private(set) var firstSeq: Int?
    private(set) var cursor: Int?
    var hasMore = false
    var live: LiveAssistant?
    private(set) var title: String?
    /// Whether the newest turn is still open (turn/start without turn/end).
    private(set) var turnOpen = false
    /// When each user message and reply was written; the usage of a turn on its last reply.
    private(set) var meta: [String: ItemMeta] = [:]
    /// The counts and speed the web shows under the composer.
    private(set) var stats = Stats()
    /// When the open turn started (for "Working for 12s").
    private(set) var turnStartedAt: Date?

    struct ItemMeta: Equatable {
        var time: Date?
        /// Tokens the turn used, on the turn's last reply.
        var turnTokens: Int?
        /// How long the turn took, on the turn's last reply.
        var turnSeconds: Double?
        /// The assistant message a reply belongs to, for Good/Bad response.
        var messageId: String?
    }

    /// The web's Good/Bad response rating of one assistant message.
    struct Feedback: Equatable {
        var rating: String   // positive | negative
        var version: String
    }
    /// Ratings by assistant message id, from feedback/message-put and -delete.
    private(set) var feedback: [String: Feedback] = [:]
    /// The "[Thread report]" notices of a project chat, by their notice item id (ProjectThreads).
    private(set) var threadReports: [String: ThreadReport] = [:]
    /// The turn each turn's last reply closes ("t<seq>.<block>" -> turn number): the thread links
    /// of a project chat go under it (api/project-threads/links is by turn).
    private(set) var turnOfReply: [String: Int] = [:]

    struct Stats: Equatable {
        var turns = 0
        var steps = 0
        /// Output tokens per second of the newest step that reported usage.
        var tokensPerSecond: Double?
    }

    // MARK: Session follow frames

    /// Apply one `session/follow` item. Returns true when the visible state changed.
    @discardableResult
    mutating func apply(frame v: JSONValue) -> Bool { apply(frames: [v]) }

    /// Apply several items in order, folding the log once at the end.
    @discardableResult
    mutating func apply(frames: [JSONValue]) -> Bool {
        var changed = false, folds = false
        for v in frames {
            let r = take(v)
            changed = changed || r.changed
            folds = folds || r.folds
        }
        if folds { rebuild() }
        return changed
    }

    /// Take one item in: whether something visible changed, and whether the log must be folded again.
    private mutating func take(_ v: JSONValue) -> (changed: Bool, folds: Bool) {
        switch v["type"]?.string {
        case "snapshot":
            let before = (events: events, arguments: readArguments, first: firstSeq, hasMore: hasMore)
            events = [:]
            readArguments = [:]
            lastSeq = -1
            live = nil
            cursor = v["cursor"]?.int
            hasMore = v["hasMore"]?.bool ?? false
            insert(records: v["records"]?.array ?? [])
            // A reconnection sends the newest page only. When it joins what was already read,
            // the older pages stay: the chat jumped away from the person reading them.
            if let first = firstSeq, let old = before.first, old < first, before.events[first] != nil {
                events.merge(before.events.filter { $0.key < first }) { new, _ in new }
                readArguments = before.arguments
                firstSeq = old
                hasMore = before.hasMore
            }
            if let a = v.at("assistantStream.activeAttempt") { restoreLive(a) }
            return (true, true)
        case "event":
            guard let e = v["event"], let seq = e["seq"]?.int, events[seq] == nil else { return (false, false) }
            events[seq] = e
            lastSeq = max(lastSeq, seq)
            if let c = live?.committedSeq, seq >= c { live = nil }
            return (true, true)
        case "assistant-stream":
            guard let f = v["frame"] else { return (false, false) }
            applyStream(f)
            return (true, false)
        default:
            return (false, false)
        }
    }

    /// Prepend an older page from `session/page`.
    mutating func prepend(page: JSONValue) {
        insert(records: page["records"]?.array ?? [])
        hasMore = page["hasMore"]?.bool ?? false
        rebuild()
    }

    private mutating func insert(records: [JSONValue]) {
        for r in records where r["type"]?.string == "event" {
            guard let e = r["event"], let seq = e["seq"]?.int else { continue }
            events[seq] = e
            lastSeq = max(lastSeq, seq)
        }
        firstSeq = events.keys.min()
    }

    // MARK: Live stream

    private mutating func applyStream(_ f: JSONValue) {
        let attempt = f["attemptId"]?.string ?? ""
        let rev = f["revision"]?.int ?? 0
        switch f["type"]?.string {
        case "start":
            live = LiveAssistant(attemptId: attempt, revision: rev)
        case "chunk":
            if live?.attemptId != attempt { live = LiveAssistant(attemptId: attempt) }
            guard rev > live!.revision || rev == 0 else { return }
            live!.revision = rev
            if let c = f["chunk"] { applyChunk(c) }
        case "end":
            guard live?.attemptId == attempt else { return }
            if f.at("outcome.kind")?.string == "committed", let seq = f.at("outcome.seq")?.int {
                if lastSeq >= seq { live = nil } else { live?.committedSeq = seq }
            } else {
                live = nil
            }
        default: break
        }
    }

    private mutating func applyChunk(_ c: JSONValue) {
        let i = c["index"]?.int ?? 0
        switch c["type"]?.string {
        case "block-start":
            live!.blocks[i] = .init(type: c["blockType"]?.string ?? "text")
        case "reasoning-delta", "text-delta":
            let type = c["type"]?.string == "text-delta" ? "text" : "reasoning"
            live!.blocks[i, default: .init(type: type)].text += c["text"]?.string ?? ""
        case "tool-call-delta":
            var b = live!.blocks[i, default: .init(type: "tool-call")]
            b.toolId = c["id"]?.string ?? b.toolId
            b.toolName = c["name"]?.string ?? b.toolName
            b.args += c["argumentsDelta"]?.string ?? ""
            live!.blocks[i] = b
        case "block-end":
            if let t = c.at("block.text")?.string { live!.blocks[i, default: .init(type: c.at("block.type")?.string ?? "text")].text = t }
        default: break
        }
    }

    private mutating func restoreLive(_ a: JSONValue) {
        guard let id = a["attemptId"]?.string else { return }
        live = LiveAssistant(attemptId: id)
        for c in a["stream"]?.array ?? [] {
            if c["type"]?.string == "chunk", let inner = c["chunk"] { applyChunk(inner) } else { applyChunk(c) }
        }
    }

    // MARK: Folding

    private mutating func rebuild() {
        var out: [TranscriptItem] = []
        var group = ActivityGroup()
        var groupId: String?
        var stepStart: Double?
        var open = false
        var newTitle: String? = nil
        var newMeta: [String: ItemMeta] = [:]
        var newFeedback: [String: Feedback] = [:]
        var newReports: [String: ThreadReport] = [:]
        var newTurnOfReply: [String: Int] = [:]
        var currentTurn: Int?
        var newStats = Stats()
        var turnStart: Double?
        var turnTokens = 0
        var lastTextId: String?
        /// Approval id -> the call it was asked for.
        var askedCall: [String: String] = [:]
        func date(_ ms: Double?) -> Date? { ms.map { Date(timeIntervalSince1970: $0 / 1000) } }

        func flush() {
            if !group.isEmpty, let gid = groupId { out.append(.activity(id: gid, group)) }
            group = ActivityGroup(); groupId = nil
        }
        func startGroup(_ seq: Int) { if groupId == nil { groupId = "a\(seq)" } }
        func updateTool(_ callId: String, _ change: (inout ToolRow) -> Void) {
            if let i = group.tools.firstIndex(where: { $0.id == callId }) { change(&group.tools[i]); return }
            for idx in out.indices.reversed() {
                if case .activity(let gid, var g) = out[idx], let i = g.tools.firstIndex(where: { $0.id == callId }) {
                    change(&g.tools[i]); out[idx] = .activity(id: gid, g); return
                }
            }
        }

        for seq in events.keys.sorted() {
            guard let e = events[seq], let type = e["type"]?.string else { continue }
            let d = e["data"] ?? .null
            let time = e["time"]?.double
            switch type {
            case "turn/start":
                open = true
                currentTurn = d["turn"]?.int
                newStats.turns += 1
                turnStart = time
                turnTokens = 0
                lastTextId = nil
            case "step/start":
                stepStart = time
                newStats.steps += 1
            case "user/message":
                if d.at("source.kind")?.string == ThreadReport.sourceKind {
                    // A thread's report to its project chat: a compact notice, never a user bubble.
                    flush()
                    let text = (d["content"]?.array ?? []).filter { $0["type"]?.string == "text" }
                        .compactMap { $0["text"]?.string }.joined(separator: "\n")
                    let report = ThreadReport(summary: d.at("source.summary")?.string ?? "", text: text)
                    out.append(.notice(id: "r\(seq)", text: report.title, isError: false))
                    newReports["r\(seq)"] = report
                    newMeta["r\(seq)"] = ItemMeta(time: date(time))
                    continue
                }
                guard d.at("source.kind")?.string == "user" else { continue }
                flush()
                let parts = d["content"]?.array ?? []
                let text = parts.filter { $0["type"]?.string == "text" }.compactMap { $0["text"]?.string }.joined(separator: "\n")
                let images = parts.filter { $0["type"]?.string == "image" }.map { UserImage(block: $0) }
                out.append(.user(id: "u\(seq)", text: text, images: images))
                newMeta["u\(seq)"] = ItemMeta(time: date(time))
            case "assistant/message":
                let blocks = d.at("message.content")?.array ?? []
                if let u = d["usage"] {
                    turnTokens += u["totalTokens"]?.int ?? ((u["inputTokens"]?.int ?? 0) + (u["outputTokens"]?.int ?? 0))
                    if let outTok = u["outputTokens"]?.int, outTok > 0, let s0 = stepStart, let t = time, t - s0 > 50 {
                        newStats.tokensPerSecond = Double(outTok) / ((t - s0) / 1000)
                    }
                }
                for (i, b) in blocks.enumerated() {
                    switch b["type"]?.string {
                    case "reasoning":
                        guard let r = b["text"]?.string, !r.isEmpty else { continue }
                        startGroup(seq)
                        group.reasoning.append(r)
                        group.entries.append(.thought(group.reasoning.count - 1))
                        if let s = stepStart, let t = time { group.thoughtMs += max(0, t - s) }
                    case "tool-call":
                        guard let id = b["id"]?.string, !group.tools.contains(where: { $0.id == id }) else { continue }
                        startGroup(seq)
                        group.tools.append(ToolRow(id: id, name: b["name"]?.string ?? "tool",
                                                   arguments: arguments("\(seq).\(i)", b["arguments"])))
                        group.entries.append(.tool(id))
                    case "text":
                        guard let s = b["text"]?.string, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                        flush()
                        out.append(.text(id: "t\(seq).\(i)", markdown: s))
                        newMeta["t\(seq).\(i)"] = ItemMeta(time: date(time), messageId: d.at("message.id")?.string)
                        lastTextId = "t\(seq).\(i)"
                    default: break
                    }
                }
                stepStart = nil
            case "feedback/message-put":
                if let m = d.at("item.messageId")?.string, let r = d.at("item.rating")?.string, let v = d.at("item.version")?.string {
                    newFeedback[m] = Feedback(rating: r, version: v)
                }
            case "feedback/message-delete":
                if let m = d["messageId"]?.string { newFeedback[m] = nil }
            case "tool/call":
                guard let id = d["callId"]?.string else { continue }
                var exists = group.tools.contains { $0.id == id }
                if !exists { updateTool(id) { _ in exists = true } }
                if !exists {
                    startGroup(seq)
                    group.tools.append(ToolRow(id: id, name: d["name"]?.string ?? "tool", arguments: arguments("\(seq)", d["arguments"])))
                    group.entries.append(.tool(id))
                }
            case "tool/result":
                guard let id = d.at("message.toolCallId")?.string else { continue }
                let text = (d.at("message.content")?.array ?? []).compactMap { $0["text"]?.string }.joined(separator: "\n")
                let err = d.at("message.isError")?.bool ?? false
                updateTool(id) { $0.result = text; $0.isError = err }
            case "job/registered", "job/settled":
                guard let id = d.at("toolCall.callId")?.string else { continue }
                let jobId = d["jobId"]?.string, detail = d["detail"]?.string
                updateTool(id) { t in
                    if let jobId { t.jobId = jobId }
                    if let detail { t.detail = detail }
                }
            case "approval/asked":
                if let id = d["callId"]?.string {
                    if let ask = d["id"]?.string { askedCall[ask] = id }
                    updateTool(id) { $0.approval = "Waiting for approval" }
                }
            case "approval/decided":
                let outcome = d["outcome"]?.string ?? ""
                let label = outcome == "allowed-once" ? "Allowed once" : outcome == "rejected" ? "Rejected" : outcome
                // approval/decided carries the approval id; match it to the asked event's callId.
                if let askId = d["id"]?.string, let callId = askedCall[askId] {
                    updateTool(callId) { $0.approval = label }
                }
            case "turn/end":
                open = false
                flush()
                if let id = lastTextId {
                    if let n = d["turn"]?.int ?? currentTurn { newTurnOfReply[id] = n }
                    newMeta[id, default: ItemMeta()].turnTokens = turnTokens > 0 ? turnTokens : nil
                    if let a = turnStart, let b = time { newMeta[id, default: ItemMeta()].turnSeconds = max(0, (b - a) / 1000) }
                }
                turnStart = nil
                let kind = d.at("reason.kind")?.string ?? "completed"
                if kind == "max-tokens" {
                    out.append(.notice(id: "n\(seq)", text: "Output token limit reached. The reply was cut off; send \"continue\" to let the model resume.", isError: false))
                } else if kind != "completed" {
                    let text = ["cancelled": "Stopped", "aborted": "Stopped", "interrupted": "Stopped"][kind]
                        ?? "Turn ended: \(d.at("reason.message")?.string ?? kind)"
                    out.append(.notice(id: "n\(seq)", text: text, isError: text != "Stopped"))
                }
            case "compaction/summary":
                // As the web's marker: how much history the summary replaced.
                var text = "Context compacted"
                if let n = d["shadowedSeqs"]?.array?.count {
                    text += " · Compacted \(n) history items"
                    if let t = d["shadowedTokenCount"]?.int { text += " (~\(t) tokens)" }
                }
                flush()
                out.append(.notice(id: "n\(seq)", text: text, isError: false))
            case "llm/retry":
                // One line per retry chain, showing its newest attempt.
                let attempt = d["attempt"]?.int ?? d["retry"]?.int
                let maximum = d["maxAttempts"]?.int ?? d["maximum"]?.int ?? d["maxRetries"]?.int
                var text = "Retrying model request"
                if let attempt { text += maximum.map { " (\(attempt)/\($0))" } ?? " (\(attempt))" }
                if let ms = d["delayMs"]?.double { text += " · \(Int((ms / 1000).rounded()))s" }
                if let why = d.at("error.message")?.string ?? d["message"]?.string { text += " · " + why }
                if case .notice(let nid, let prev, _)? = out.last, prev.hasPrefix("Retrying model request") {
                    out[out.count - 1] = .notice(id: nid, text: text, isError: false)
                } else {
                    flush()
                    out.append(.notice(id: "n\(seq)", text: text, isError: false))
                }
            case "session/title":
                newTitle = d["title"]?.string ?? newTitle
            case "error", "turn/error", "llm/error":
                out.append(.notice(id: "n\(seq)", text: d["message"]?.string ?? "Something went wrong", isError: true))
            default:
                break
            }
        }
        flush()
        items = out
        turnOpen = open
        meta = newMeta
        feedback = newFeedback
        threadReports = newReports
        turnOfReply = newTurnOfReply
        stats = newStats
        turnStartedAt = open ? date(turnStart) : nil
        if let newTitle { title = newTitle }
    }

    /// Tool arguments already read from their JSON text, by event and block: the log is
    /// folded again on every event, and a long session has thousands of calls.
    private var readArguments: [String: JSONValue] = [:]

    private mutating func arguments(_ key: String, _ v: JSONValue?) -> JSONValue {
        guard case .string? = v else { return v ?? .null }
        if let known = readArguments[key] { return known }
        let read = Self.parseArgs(v)
        readArguments[key] = read
        return read
    }

    static func parseArgs(_ v: JSONValue?) -> JSONValue {
        if let s = v?.string, let d = s.data(using: .utf8), let j = try? JSONValue.parse(d) { return j }
        return v ?? .null
    }
}
