import Foundation
import Observation

/// What the Steel plugin's web panel offers around the live browser
/// (hiboute/vertex-plugins, steel-browser client.js and panel.js), for the
/// app's native Steel screen: the explanation of what the browser waits for,
/// a person's handoff (`session?action=handoff`), the lease, park and resume,
/// the activity timeline with its screenshots, downloads, the work inbox,
/// procedures and their runs, completion receipts, comments on the page
/// (`inspect`), acceptance checks and recorded demonstrations (`work`).
///
/// Models and their parsing over JSONValue; the requests are SteelLiveClient's
/// (the same gate, cookies and demo stand-in as the live view), the screens
/// SteelToolsView.
enum SteelTools {
    static let workPath = "api/steel-browser/work"
    static let sessionPath = "api/steel-browser/session"
    static let inspectPath = "api/steel-browser/inspect"

    // MARK: The browser's state

    /// What the browser is doing or waits for (`GET session?action=explanation`).
    struct Explanation: Equatable {
        var title: String
        var detail: String
        var next: String?
        var lastTool: String?

        init(title: String, detail: String = "", next: String? = nil, lastTool: String? = nil) {
            self.title = title; self.detail = detail; self.next = next; self.lastTool = lastTool
        }

        init?(json: JSONValue) {
            guard let p = json["primary"], let title = p["title"]?.string, !title.isEmpty else { return nil }
            self.init(title: SteelTools.localTimes(title), detail: SteelTools.localTimes(p["detail"]?.string ?? ""),
                      next: p["next"]?.string.map(SteelTools.localTimes), lastTool: json.at("lastAction.tool")?.string)
        }
    }

    /// The agent asked a person to do something in the browser (`GET session?action=handoff`).
    struct Handoff: Equatable {
        var reason: String
        var instructions: String

        /// Only a handoff that still waits.
        init?(json: JSONValue) {
            guard json["status"]?.string == "waiting" else { return nil }
            reason = json["reason"]?.string ?? "The agent needs you in the browser."
            instructions = json["instructions"]?.string ?? ""
        }

        init(reason: String, instructions: String) { self.reason = reason; self.instructions = instructions }
    }

    /// Who holds the browser (`GET control` → `{lease}`).
    struct Lease: Equatable {
        var human: Bool
        var owner: String
        var expires: Date?

        init?(json: JSONValue) {
            guard let l = json["lease"], l.object != nil else { return nil }
            human = l["mode"]?.string == "human"
            owner = l["ownerId"]?.string ?? ""
            expires = l["expiresAt"]?.string.flatMap(SteelTools.date)
        }

        init(human: Bool, owner: String, expires: Date? = nil) { self.human = human; self.owner = owner; self.expires = expires }

        var summary: String { "\(human ? "A person" : "The agent") holds control" + (owner.isEmpty ? "" : " (\(owner))") }
    }

    // MARK: History

    /// One step of the browser's activity (`GET session?action=timeline` → `{entries}`).
    struct Entry: Identifiable, Equatable {
        var seq: Int
        var label: String
        var detail: String
        var at: Date?
        var screenshot: Bool
        var id: Int { seq }

        init?(json: JSONValue) {
            guard let seq = json["seq"]?.int else { return nil }
            self.seq = seq
            label = json["tool"]?.string ?? json["kind"]?.string ?? "Step \(seq)"
            detail = json["title"]?.string ?? json["url"]?.string ?? json["status"]?.string ?? ""
            at = json["at"]?.string.flatMap(SteelTools.date) ?? json["at"]?.double.map { Date(timeIntervalSince1970: $0 / 1000) }
            screenshot = json["screenshot"].map { $0.bool ?? !$0.isNull } ?? false
        }
    }

    /// Newest first, 30 at most, as the web panel lists them.
    static func entries(_ json: JSONValue) -> [Entry] {
        Array((json["entries"]?.array ?? []).compactMap(Entry.init(json:)).reversed().prefix(30))
    }

    /// A file the browser downloaded (`GET session?action=files` → `{data}`).
    struct Download: Identifiable, Equatable {
        var path: String
        var size: Int
        var id: String { path }
        var name: String { path.split(separator: "/").last.map(String.init) ?? path }

        init?(json: JSONValue) {
            guard let path = json["path"]?.string, !path.isEmpty else { return nil }
            self.path = path
            size = json["size"]?.int ?? 0
        }

        var sizeText: String { "\(max(1, Int((Double(size) / 1024).rounded(.up)))) KB" }
    }

    static func downloads(_ json: JSONValue) -> [Download] { (json["data"]?.array ?? []).compactMap(Download.init(json:)) }

    // MARK: Work

    /// What needs a person (`GET work?action=inbox` → `{items}`).
    struct InboxItem: Identifiable, Equatable {
        var id: String
        var title: String
        var status: String
        var description: String
        var kind: String
        /// Echoed back exactly with an action (`expectedRevision`).
        var revision: JSONValue
        var actions: [String]
        var sessionId: String?
        var proposal: JSONValue?
        var contentHash: String?
        var stepId: String?

        init?(json: JSONValue) {
            guard let id = json["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            title = json["title"]?.string ?? "Work item"
            status = json["status"]?.string ?? ""
            description = json["description"]?.string ?? ""
            kind = json["kind"]?.string ?? ""
            revision = json["revision"] ?? .null
            actions = (json["actions"]?.array ?? []).compactMap(\.string)
            sessionId = json["sessionId"]?.string
            proposal = json.at("details.proposal")
            contentHash = json.at("details.contentHash")?.string
            stepId = json.at("details.stepId")?.string
        }

        /// Approving or rejecting is an operator's, in Steel's own viewer: a person's key cannot.
        var decidedInViewer: Bool { actions.contains("approve") || actions.contains("reject") }
        var ownActions: [String] { actions.filter { $0 != "approve" && $0 != "reject" } }
        var uncertain: Bool { status == "uncertain" }
        var revisionKey: String { (try? String(decoding: revision.encoded(), as: UTF8.self)) ?? "" }
    }

    static func inbox(_ json: JSONValue) -> [InboxItem] { (json["items"]?.array ?? []).compactMap(InboxItem.init(json:)) }

    /// The words of an inbox action's button.
    static func actionTitle(_ action: String) -> String {
        switch action {
        case "answer": "Mark resolved"
        case "retry": "Resume task"
        case "open": "Open browser"
        default: action.prefix(1).uppercased() + action.dropFirst()
        }
    }

    /// The review page of Steel's viewer, where approve and reject are decided.
    static func reviewURL(viewer: URL, session: String?) -> URL? {
        var c = URLComponents(url: viewer, resolvingAgainstBaseURL: false)
        if let p = c?.path, !p.hasSuffix("/") { c?.path = p + "/" }
        var items = [URLQueryItem(name: "view", value: "inbox")]
        if let session, !session.isEmpty { items.append(URLQueryItem(name: "session", value: session)) }
        c?.queryItems = items
        return c?.url
    }

    /// The body of `POST work` for an inbox action. An uncertain step resumes
    /// only with what the person verified (`outcome` applied or not_applied, and evidence).
    static func inboxAction(_ item: InboxItem, decision: String, outcome: String?, evidence: String,
                            token: String?) throws -> JSONValue {
        var body: [String: JSONValue] = ["action": "inbox-action", "id": .string(item.id), "expectedRevision": item.revision,
                                         "decision": .string(decision)]
        if let h = item.contentHash { body["contentHash"] = .string(h) }
        if decision == "retry", item.uncertain {
            let proof = evidence.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let outcome, !outcome.isEmpty, !proof.isEmpty else {
                throw Problem("Check whether the action happened and describe what you saw before resuming.")
            }
            body["resolution"] = ["stepId": .string(item.stepId ?? ""), "outcome": .string(outcome), "evidence": .string(proof)]
        }
        if let token { body["controlToken"] = .string(token) }
        return .object(body)
    }

    /// One input of a procedure (its `inputSchema.properties`).
    struct Field: Identifiable, Equatable {
        var key: String
        var title: String
        /// "string", "number", "integer", "boolean", "object", "array"…
        var type: String
        var required: Bool
        var description: String
        var choices: [JSONValue]
        var defaultValue: JSONValue?
        var id: String { key }

        var simple: Bool { ["string", "number", "integer", "boolean", ""].contains(type) }

        /// The field's text before the person types: its default, as text.
        var initialText: String {
            guard let d = defaultValue else { return "" }
            switch d {
            case .string(let s): return s
            case .bool(let b): return b ? "true" : "false"
            case .number: return SteelTools.text(d)
            case .null: return ""
            default: return SteelTools.text(d)
            }
        }
    }

    static func fields(_ schema: JSONValue?) -> [Field] {
        guard let props = schema?["properties"]?.object else { return [] }
        let required = Set((schema?["required"]?.array ?? []).compactMap(\.string))
        // Keys in the schema's order are lost in a dictionary: required first, then by name.
        return props.keys.sorted { (required.contains($0) ? 0 : 1, $0) < (required.contains($1) ? 0 : 1, $1) }.map { key in
            let rule = props[key] ?? .null
            return Field(key: key, title: rule["title"]?.string ?? key, type: rule["type"]?.string ?? "",
                         required: required.contains(key), description: rule["description"]?.string ?? "",
                         choices: rule["enum"]?.array ?? [], defaultValue: rule["default"])
        }
    }

    /// The inputs object a procedure runs with, from the text of each field.
    static func inputs(_ fields: [Field], values: [String: String]) throws -> JSONValue {
        var out: [String: JSONValue] = [:]
        for f in fields {
            let raw = (values[f.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if raw.isEmpty {
                if f.required { throw Problem("\(f.title) is required.") }
                continue
            }
            if !f.choices.isEmpty, let choice = f.choices.first(where: { text($0) == raw }) { out[f.key] = choice; continue }
            switch f.type {
            case "number", "integer":
                guard let n = Double(raw), f.type == "number" || n.rounded() == n else { throw Problem("\(f.title) must be a number.") }
                out[f.key] = .number(n)
            case "boolean":
                out[f.key] = .bool(raw == "true")
            case "string", "":
                out[f.key] = .string(values[f.key] ?? raw)
            default:
                guard let v = try? JSONValue.parse(Data(raw.utf8)) else { throw Problem("\(f.title) must be JSON.") }
                out[f.key] = v
            }
        }
        return .object(out)
    }

    /// A reusable procedure (`GET work?action=procedures` → `{procedures}`).
    struct Procedure: Identifiable, Equatable {
        var id: String
        var name: String
        var version: Int
        var description: String
        var fields: [Field]

        init?(json: JSONValue) {
            guard let id = json["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            name = json["name"]?.string ?? id
            version = json["version"]?.int ?? 1
            description = json["description"]?.string ?? ""
            fields = SteelTools.fields(json["inputSchema"])
        }
    }

    static func procedures(_ json: JSONValue) -> [Procedure] { (json["procedures"]?.array ?? []).compactMap(Procedure.init(json:)) }

    /// What a finished task proved (`GET work?action=receipts` → `{receipts}`).
    struct Receipt: Identifiable, Equatable {
        struct Check: Identifiable, Equatable {
            var id: String
            var label: String
            var status: String
            var reason: String
        }

        var id: String
        var status: String
        var summary: String
        var checks: [Check]
        var sessionId: String?

        init?(json: JSONValue) {
            guard let id = json["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            status = json["status"]?.string ?? ""
            summary = json["summary"]?.string ?? ""
            checks = (json["assertions"]?.array ?? []).enumerated().map { i, a in
                Check(id: a["id"]?.string ?? "\(i)", label: a["label"]?.string ?? "Check", status: a["status"]?.string ?? "",
                      reason: a["reason"]?.string ?? "")
            }
            sessionId = json["sessionId"]?.string
        }

        var title: String {
            switch status {
            case "verified": "Verified completion"
            case "uncertain": "Outcome uncertain"
            case "failed": "Task failed"
            default: "Waiting for completion"
            }
        }
    }

    static func receipts(_ json: JSONValue) -> [Receipt] { (json["receipts"]?.array ?? []).compactMap(Receipt.init(json:)) }

    /// Kinds of work Steel could not list (`unavailable`).
    static func unavailable(_ json: JSONValue) -> [String] { (json["unavailable"]?.array ?? []).compactMap(\.string) }

    // MARK: Comments on the page

    /// The element under a region of the page (`POST inspect` → `{element}`).
    struct Element: Equatable {
        var tag: String
        var selector: String
        var label: String
        var text: String
        var href: String
        var title: String
        var url: String
        var regionText: String

        init?(json: JSONValue?) {
            guard let e = json, e.object != nil else { return nil }
            tag = e["tag"]?.string ?? ""
            selector = e["selector"]?.string ?? ""
            label = e["label"]?.string ?? ""
            text = e["text"]?.string ?? ""
            href = e["href"]?.string ?? ""
            title = e["title"]?.string ?? ""
            url = e["url"]?.string ?? ""
            regionText = e["regionText"]?.string ?? ""
        }

        /// One line, as the web panel's `describe`.
        var line: String {
            var bits = ["<\(tag)>"]
            if !selector.isEmpty { bits.append("`\(selector)`") }
            if !label.isEmpty { bits.append("label \"\(label)\"") }
            if !text.isEmpty { bits.append("text \"\(text)\"") }
            if !href.isEmpty { bits.append("link \(href)") }
            return bits.joined(separator: ", ")
        }
    }

    /// A region of the page in frame pixels; under 6 x 6 it is a point.
    struct Region: Equatable {
        var x: Int, y: Int, w: Int, h: Int
        var point: Bool { w < 6 && h < 6 }
        var json: [String: JSONValue] { ["x": .number(Double(x)), "y": .number(Double(y)), "w": .number(Double(w)), "h": .number(Double(h))] }
    }

    /// The text a comment puts in the chat's composer (client.js addComment).
    static func commentPrompt(n: Int, note: String, pageTitle: String, pageURL: String, element: Element?,
                              region: Region, viewport: (w: Int, h: Int), screenshot: Bool) -> String {
        let title = element?.title.nonEmpty ?? pageTitle.nonEmpty ?? pageURL
        let url = element?.url.nonEmpty ?? pageURL
        var lines = ["Comment \(n) on the Steel browser page \"\(title)\" (\(url)):"]
        lines += note.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").map { "> \($0)" }
        if let element { lines.append("Element: \(element.line)") }
        if region.point {
            lines.append("Point: x=\(region.x), y=\(region.y) in a \(viewport.w)×\(viewport.h) viewport.")
        } else {
            lines.append("Region: x=\(region.x), y=\(region.y), \(region.w)×\(region.h) px in a \(viewport.w)×\(viewport.h) viewport.")
            if let t = element?.regionText.nonEmpty { lines.append("Text in the region: \"\(t)\"") }
        }
        if screenshot { lines.append("(Screenshot of the region attached.)") }
        return lines.joined(separator: "\n")
    }

    /// The area a comment's screenshot shows (client.js cropShot): the region and
    /// 24 px around it, or 480 x 320 around a point, inside the frame.
    static func crop(_ r: Region, frame: (w: Int, h: Int)) -> Region {
        var x = r.point ? r.x - 240 : r.x - 24
        var y = r.point ? r.y - 160 : r.y - 24
        var w = r.point ? 480 : r.w + 48
        var h = r.point ? 320 : r.h + 48
        x = max(0, min(x, frame.w - 1)); y = max(0, min(y, frame.h - 1))
        w = max(1, min(w, frame.w - x)); h = max(1, min(h, frame.h - y))
        return Region(x: x, y: y, w: w, h: h)
    }

    // MARK: Acceptance checks

    static let checkKinds = ["visible", "text", "checked", "enabled", "url"]

    static func kindTitle(_ kind: String) -> String {
        switch kind {
        case "visible": "Is visible"
        case "text": "Contains text"
        case "checked": "Is checked"
        case "enabled": "Is enabled"
        case "url": "Page address"
        default: kind
        }
    }

    /// A check on the page, as the person writes it before Check or Save.
    struct CheckDraft: Equatable {
        var label: String
        var kind = "visible"
        var selector: String
        var expected = ""
        /// The page it starts from (the procedure's first step).
        var url: String

        /// `spec` of `POST work` (assertion-check, assertion-save): true or false for checked and enabled.
        var spec: JSONValue {
            var o: [String: JSONValue] = ["label": .string(label), "kind": .string(kind), "selector": .string(selector)]
            switch kind {
            case "checked", "enabled": o["expected"] = .bool(expected.trimmingCharacters(in: .whitespaces) != "false")
            case "visible": o["expected"] = ""
            default: o["expected"] = .string(expected)
            }
            return .object(o)
        }
    }

    /// What `assertion-check` answered: the result and its screenshot.
    struct CheckResult: Equatable {
        var status: String
        var reason: String
        var actual: String
        var url: String
        var observed: Date?
        var evidence: Data?
        var sha256: String

        init(json: JSONValue) {
            let r = json["result"] ?? .null
            status = r["status"]?.string ?? "unavailable"
            reason = r["reason"]?.string ?? ""
            actual = r["actual"].map(SteelTools.text) ?? ""
            url = r["url"]?.string ?? ""
            observed = r["observedAt"]?.string.flatMap(SteelTools.date)
            evidence = json.at("evidence.data")?.string.flatMap { Data(base64Encoded: $0) }
            sha256 = json.at("evidence.sha256")?.string ?? ""
        }

        var title: String {
            switch status {
            case "passed": "The check passes"
            case "failed": "The check fails"
            default: "The check could not run"
            }
        }
    }

    // MARK: Demonstrations

    /// A recording of the person's own clicks and typing, to save as a procedure.
    struct Demonstration: Equatable {
        struct Step: Identifiable, Equatable {
            var id: String
            var summary: String
            /// Replays only after a person approves it (clicks and key presses).
            var reviewed: Bool
        }

        var id: String
        var revision: JSONValue
        var url: String
        var steps: [Step]
        var inputs: [Field]
        /// Why the recording cannot be saved as it is (a drag, a password field…).
        var omissions: [String]

        init?(json: JSONValue?) {
            guard let d = json, let id = d["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            revision = d["revision"] ?? .null
            url = d["url"]?.string ?? ""
            steps = (d["steps"]?.array ?? []).enumerated().map { i, s in
                Step(id: s["id"]?.string ?? "step_\(i + 1)", summary: SteelTools.stepSummary(s), reviewed: s["review"]?.object != nil)
            }
            inputs = SteelTools.fields(d["inputSchema"])
            omissions = (d["omissions"]?.array ?? []).compactMap(\.string)
        }
    }

    /// A recorded step in words.
    static func stepSummary(_ step: JSONValue) -> String {
        guard let c = step.at("input.commands")?[0] else { return "Step" }
        let css = c.at("target.css")?.string ?? "an element"
        switch c["command"]?.string ?? "" {
        case "navigate": return "Go to \(c["url"]?.string ?? "a page")"
        case "click": return "Click \(css)"
        case "fill": return "Type the run-time input \(c.at("value.$input")?.string ?? "") into \(css)"
        case "press": return "Press \(c["key"]?.string ?? "a key") on \(css)"
        case "reload": return "Reload the page"
        case "back": return "Go back"
        case "forward": return "Go forward"
        case let other: return other.isEmpty ? "Step" : other
        }
    }

    /// `spec` of a demonstration's completion check: text when an expected text is given, else visible.
    static func completionSpec(selector: String, expected: String) -> JSONValue {
        let text = expected.trimmingCharacters(in: .whitespacesAndNewlines)
        return ["label": "Recorded flow completion", "kind": .string(text.isEmpty ? "visible" : "text"),
                "selector": .string(selector.trimmingCharacters(in: .whitespacesAndNewlines)), "expected": .string(text)]
    }

    // MARK: The agent's Steel connector

    static let connectorsPath = "api/mcp-connectors/connectors"

    /// Why agents cannot use the Steel browser: no connector whose name says
    /// Steel, or none that is on, ready and has tools (client.js connectorProblem).
    struct ConnectorProblem: Equatable {
        var missing: Bool
        var state: String
        var error: String?

        var text: String {
            if missing { return "Agents can't use the Steel browser: you have no Steel connector yet." }
            let words = ["disabled": "turned off", "error": "failing", "connecting": "still connecting",
                         "configured": "not connected", "ready": "connected but has no tools"][state] ?? state
            return "Agents can't use the Steel browser: the Steel connector is \(words)."
        }
    }

    static func connectorProblem(_ json: JSONValue) -> ConnectorProblem? {
        let steel = (json["connectors"]?.array ?? []).compactMap(Connector.init).filter { $0.name.range(of: "steel", options: .caseInsensitive) != nil }
        guard !steel.isEmpty else { return ConnectorProblem(missing: true, state: "missing") }
        if steel.contains(where: { $0.enabled && $0.state == "ready" && $0.tools > 0 }) { return nil }
        let c = steel.first(where: \.enabled) ?? steel[0]
        return ConnectorProblem(missing: false, state: c.enabled ? c.state : "disabled", error: c.error.map { String($0.prefix(200)) })
    }

    // MARK: Text

    struct Problem: LocalizedError, Equatable {
        var message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }

    static func text(_ v: JSONValue) -> String {
        switch v {
        case .string(let s): return s
        case .bool(let b): return b ? "true" : "false"
        case .number(let n): return n.rounded() == n && abs(n) < 1e15 ? String(Int(n)) : String(n)
        case .null: return ""
        default: return (try? String(decoding: v.encoded(), as: UTF8.self)) ?? ""
        }
    }

    /// Indented JSON, for a proposal or a recording's steps.
    static func pretty(_ v: JSONValue) -> String {
        guard let data = try? v.encoded(), let o = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
              let out = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed])
        else { return text(v) }
        return String(decoding: out, as: UTF8.self)
    }

    static func date(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    /// Steel writes deadlines as ISO instants: shown as a time of the person's
    /// zone, with the date when it is not today (client.js localTimes).
    static func localTimes(_ text: String) -> String {
        guard let re = try? NSRegularExpression(pattern: #"\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})\b"#) else { return text }
        var out = text
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            guard let r = Range(m.range, in: text), let d = date(String(text[r])) else { continue }
            let time = d.formatted(date: .omitted, time: .shortened)
            let shown = Calendar.current.isDateInToday(d) ? time : "\(d.formatted(.dateTime.day().month(.abbreviated))) \(time)"
            if let o = Range(m.range, in: out) { out.replaceSubrange(o, with: shown) }
        }
        return out
    }

    /// "just now", "12 s ago", "3 min ago", "2 h ago".
    static func ago(_ date: Date, now: Date = Date()) -> String {
        let s = max(0, Int(now.timeIntervalSince(date).rounded()))
        if s < 5 { return "just now" }
        if s < 60 { return "\(s) s ago" }
        if s < 3600 { return "\(Int((Double(s) / 60).rounded())) min ago" }
        return "\(Int((Double(s) / 3600).rounded())) h ago"
    }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}

// MARK: Requests

extension SteelLiveClient {
    /// A panel route's JSON answer, as JSONValue.
    func json(_ method: String, _ path: String, query: [String: String] = [:], body: JSONValue? = nil) async throws -> JSONValue {
        let answer: Any?
        if method == "GET" {
            answer = try await get(path, query)
        } else {
            let object = try JSONSerialization.jsonObject(with: (body ?? [:]).encoded()) as? [String: Any] ?? [:]
            answer = try await post(path, object)
        }
        return answer.map(JSONValue.from(any:)) ?? .null
    }

    func session(_ steel: String, _ action: String) async throws -> JSONValue {
        try await json("GET", SteelTools.sessionPath, query: ["steel": steel, "action": action])
    }

    /// park, resume, done (a handoff), cancel (a handoff).
    func session(_ steel: String, post action: String, token: String?) async throws {
        var body: [String: JSONValue] = ["steel": .string(steel), "action": .string(action)]
        if let token { body["controlToken"] = .string(token) }
        _ = try await json("POST", SteelTools.sessionPath, body: .object(body))
    }

    func work(_ action: String) async throws -> JSONValue {
        try await json("GET", SteelTools.workPath, query: ["action": action])
    }

    func work(post body: JSONValue) async throws -> JSONValue {
        try await json("POST", SteelTools.workPath, body: body)
    }

    /// The element under `region`; without control Steel reads no element (observer).
    func inspect(page: String, region: SteelTools.Region, token: String?) async throws -> SteelTools.Element? {
        var body = region.json
        body["pageId"] = .string(page)
        if let token { body["controlToken"] = .string(token) }
        return SteelTools.Element(json: try await json("POST", SteelTools.inspectPath, body: .object(body))["element"])
    }

    /// A timeline screenshot (`seq`) or a downloaded file (`path`): its bytes.
    func asset(steel: String, screenshot seq: Int? = nil, file path: String? = nil) async throws -> Data {
        var c = URLComponents(url: base.appending(path: SteelTools.sessionPath), resolvingAgainstBaseURL: false)!
        var items = [URLQueryItem(name: "steel", value: steel)]
        if let seq { items += [URLQueryItem(name: "action", value: "screenshot"), URLQueryItem(name: "seq", value: String(seq))] }
        if let path { items += [URLQueryItem(name: "action", value: "file"), URLQueryItem(name: "path", value: path)] }
        c.queryItems = items
        var r = URLRequest(url: c.url!)
        r.cachePolicy = .reloadIgnoringLocalCacheData
        if let cookie { r.setValue(cookie, forHTTPHeaderField: "Cookie") }
        #if DEBUG
        if SteelDemo.handles(r.url) { return SteelDemo.asset(seq: seq, path: path) }
        #endif
        let (data, response) = try await SteelAssets.session.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw Failure(status: status, message: SteelLive.message(try? JSONSerialization.jsonObject(with: data), status: status))
        }
        return data
    }
}

private enum SteelAssets {
    static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 60
        return URLSession(configuration: cfg, delegate: SteelAssetsNoRedirects(), delegateQueue: nil)
    }()
}

private final class SteelAssetsNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

// MARK: Comments waiting for the chat

/// Comments made on the Steel page, waiting for the chat's composer: the chat
/// takes them when it shows, or at once when it is on screen beside the browser.
@MainActor @Observable
final class SteelComments {
    static let shared = SteelComments()

    struct Shot: Equatable {
        var name: String
        var png: Data
    }

    struct Pending: Equatable {
        var id = UUID()
        var text: String
        var shots: [Shot]
    }

    private(set) var pending: [String: Pending] = [:]

    func add(sessionId: String, text: String, shot: Shot?) {
        var p = pending[sessionId] ?? Pending(text: "", shots: [])
        p.id = UUID()
        p.text = p.text.isEmpty ? text : p.text + "\n\n" + text
        if let shot { p.shots.append(shot) }
        pending[sessionId] = p
    }

    func take(_ sessionId: String) -> Pending? { pending.removeValue(forKey: sessionId) }
}
