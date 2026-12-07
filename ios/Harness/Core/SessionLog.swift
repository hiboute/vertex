import Foundation

/// The web app's Session Log (Raw Log): one row per session event and per
/// streamed chunk of the reply being written, oldest first.
struct SessionLogRow: Identifiable, Equatable {
    var id: String
    /// The event's seq, or the chunk's position in its attempt.
    var index: String
    var type: String
    /// "turn/step" as the web shows it ("1/31", or "1" before a step).
    var turnStep: String
    var time: Date?
    /// The payload on one line: "turn: 1 · step: 31", or a delta's text.
    var summary: String
    /// The full payload as indented JSON, for the expanded row and Copy.
    var json: String
    /// Streamed rows sit after the event their attempt started after.
    var afterSeq: Int?
    var isStream: Bool
}

enum SessionLog {
    /// Session events by seq, with the streamed rows placed after the event
    /// their attempt started after.
    static func rows(events: [Int: JSONValue], stream: [SessionLogRow]) -> [SessionLogRow] {
        var bySeq: [Int: [SessionLogRow]] = [:]
        var tail: [SessionLogRow] = []
        for r in stream {
            if let s = r.afterSeq, events[s] != nil { bySeq[s, default: []].append(r) } else { tail.append(r) }
        }
        var out: [SessionLogRow] = []
        out.reserveCapacity(events.count + stream.count)
        for seq in events.keys.sorted() {
            if let e = events[seq] { out.append(row(event: e, seq: seq)) }
            if let s = bySeq[seq] { out.append(contentsOf: s) }
        }
        out.append(contentsOf: tail)
        return out
    }

    static func row(event e: JSONValue, seq: Int) -> SessionLogRow {
        let data = e["data"] ?? .null
        return SessionLogRow(id: "e\(seq)", index: String(seq), type: e["type"]?.string ?? "event",
                             turnStep: turnStep(data), time: e["time"]?.double.map { Date(timeIntervalSince1970: $0 / 1000) },
                             summary: summary(data), json: pretty(e), afterSeq: nil, isStream: false)
    }

    /// Rows for one `assistant-stream` frame. `counter` numbers rows across frames.
    static func rows(streamFrame f: JSONValue, counter: inout Int, context: inout StreamContext) -> [SessionLogRow] {
        let attempt = f["attemptId"]?.string ?? ""
        let now = Date()
        func make(_ type: String, _ index: String, _ payload: JSONValue, summary s: String) -> SessionLogRow {
            counter += 1
            return SessionLogRow(id: "s\(counter)", index: index, type: type, turnStep: context.turnStep,
                                 time: now, summary: s, json: pretty(payload), afterSeq: context.afterSeq, isStream: true)
        }
        switch f["type"]?.string {
        case "start":
            context = StreamContext(attempt: attempt, afterSeq: f["startedAfterSeq"]?.int, turnStep: turnStep(f))
            return [make("assistant/live", "", f, summary: summary(f))]
        case "chunk":
            if context.attempt != attempt { context = StreamContext(attempt: attempt, afterSeq: nil, turnStep: turnStep(f)) }
            guard let c = f["chunk"] else { return [] }
            let type = c["type"]?.string ?? "chunk"
            context.chunks += 1
            let text = c["text"]?.string ?? c["argumentsDelta"]?.string
            var rest = c.object ?? [:]
            rest["type"] = nil
            return [make(type, String(context.chunks), c, summary: text ?? summary(.object(rest)))]
        case "end":
            return [make("assistant/end", "", f, summary: summary(f["outcome"] ?? f))]
        default:
            return []
        }
    }

    struct StreamContext {
        var attempt = ""
        var afterSeq: Int?
        var turnStep = ""
        var chunks = 0
    }

    static func turnStep(_ data: JSONValue) -> String {
        guard let t = data["turn"]?.int else { return "" }
        if let s = data["step"]?.int { return "\(t)/\(s)" }
        return String(t)
    }

    /// Scalars as "key: value" joined with " · "; anything nested as compact JSON.
    static func summary(_ v: JSONValue) -> String {
        guard let o = v.object else { return scalar(v) ?? compact(v) }
        var parts: [String] = []
        for k in o.keys.sorted() {
            guard let x = o[k] else { continue }
            parts.append("\(k): \(scalar(x) ?? compact(x))")
        }
        let s = parts.joined(separator: " · ").replacingOccurrences(of: "\n", with: " ")
        return s.count > 400 ? String(s.prefix(400)) + "…" : s
    }

    private static func scalar(_ v: JSONValue) -> String? {
        switch v {
        case .string(let s): return s
        case .number(let n): return n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n)
        case .bool(let b): return b ? "true" : "false"
        case .null: return "null"
        default: return nil
        }
    }

    private static func compact(_ v: JSONValue) -> String {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? e.encode(v)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }

    static func pretty(_ v: JSONValue) -> String {
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? e.encode(v)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }
}
