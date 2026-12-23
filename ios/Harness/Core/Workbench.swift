import Foundation
import Observation

/// The workbench plugin's parts that live inside a chat and around Today, as the
/// web's `workbench/client.js` and `today/client.js` read them:
///
/// - `POST api/workbench/act` (`x-harness: 1`):
///   `bookmark.add` / `bookmark.remove` `{sessionId, messageId}`, `bookmark.note` `{sessionId, messageId, note}`;
///   `template.fill` `{id, values}` → `{text, left}`; `handoff` `{sessionId}` → `{title, text}`;
///   `share.text` `{sessionId}` → `{title, text}`; `child.stop` `{sessionId, parentId}` → `{stopped}`;
///   `reminder.set` `{sessionId, when: hour|tomorrow|week|at, at?, zone, note?, repeat?}` → `{reminder: {id, dueAt}}`.
/// - `GET api/workbench/bookmarks` → `{bookmarks: [{sessionId, messageId, title, text, note, at}]}`.
/// - `GET api/workbench/bookmarks/export` → `{filename, count, markdown}`.
/// - `GET api/workbench/export?sessionId=` → `{filename, markdown}`.
/// - `GET api/workbench/children?sessionId=` → `{children: [{id, parentId, depth, title, running, updatedAt}]}`.
/// - `GET api/workbench/search?q=` → `{results: [{sessionId, title, where, role, date, parts, titleParts}], truncated, tags}`.
/// - `GET api/workbench/state` → `{templates: [{id, name, prompt, environmentId, capabilityProfileId, blanks, left}], captures, ...}`.
/// - The gate's `GET|POST __harness/api/push` (notification choices, quiet hours, webhook) and
///   `GET __harness/api/voice` `{stt}` / `POST __harness/api/voice/transcribe` (audio body) → `{text}`.
enum Workbench {
    static let headers = ["x-harness": "1"]

    /// What the gate's own routes are given: the header and the origin it checks.
    static var gateHeaders: [String: String] { ["x-harness": "1", "Origin": HarnessGate.origin(Config.baseURL)] }

    @discardableResult
    @MainActor static func act(_ rpc: RPCClient, _ body: [String: JSONValue], timeout: TimeInterval = 60) async throws -> JSONValue {
        try await rpc.http("POST", "api/workbench/act", json: .object(body), headers: headers, timeout: timeout)
    }

    // MARK: Hand-off, share, export

    /// "Continue this chat in a new one": the text the server writes for the new chat's composer.
    @MainActor static func handoff(_ rpc: RPCClient, sessionId: String) async throws -> (title: String, text: String) {
        let v = try await act(rpc, ["action": "handoff", "sessionId": .string(sessionId)])
        guard let text = v["text"]?.string, !text.isEmpty else { throw HarnessError.badResponse("handoff") }
        return (v["title"]?.string ?? "", text)
    }

    /// "Share this chat with a link": the chat's text, read before any link is made.
    @MainActor static func shareText(_ rpc: RPCClient, sessionId: String) async throws -> (title: String, text: String) {
        let v = try await act(rpc, ["action": "share.text", "sessionId": .string(sessionId)])
        guard let text = v["text"]?.string, !text.isEmpty else { throw HarnessError.badResponse("share.text") }
        return (v["title"]?.string ?? "", text)
    }

    /// A chat as one Markdown file, written by the server (credentials taken out), saved in the temporary folder.
    @MainActor static func exportChat(_ rpc: RPCClient, sessionId: String) async throws -> URL {
        let v = try await rpc.http("GET", "api/workbench/export", query: ["sessionId": sessionId])
        let name = safeName(v["filename"]?.string, pattern: "^[a-z0-9-]{1,80}\\.md$", fallback: "chat.md")
        return try write(v["markdown"]?.string ?? "", named: name)
    }

    /// Every bookmark as one Markdown file, the latest first, saved in the temporary folder.
    @MainActor static func exportBookmarks(_ rpc: RPCClient) async throws -> URL {
        let v = try await rpc.http("GET", "api/workbench/bookmarks/export")
        let name = safeName(v["filename"]?.string, pattern: "^bookmarks(-\\d{4}-\\d\\d-\\d\\d)?\\.md$", fallback: "bookmarks.md")
        return try write(v["markdown"]?.string ?? "", named: name)
    }

    /// The server's file name when it is one of the expected shape, else the fallback.
    static func safeName(_ name: String?, pattern: String, fallback: String) -> String {
        guard let name, name.range(of: pattern, options: .regularExpression) != nil else { return fallback }
        return name
    }

    static func write(_ markdown: String, named name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "workbench-\(UUID().uuidString.prefix(8))")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: name)
        try Data(markdown.utf8).write(to: url)
        return url
    }

    // MARK: Templates

    struct Blank: Equatable, Hashable {
        var name: String
        /// nil: the blank must be filled.
        var defaultValue: String?
    }

    /// A session template (`{{name}}` or `{{name|default}}` blanks), offered above a new chat's composer.
    struct Template: Identifiable, Equatable {
        var id: String
        var name: String
        var prompt: String
        var environmentId: String?
        var profileId: String?
        var blanks: [Blank]
        /// Blanks past the twelfth, left in the text as written.
        var left: [String]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string, let prompt = v["prompt"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? "Template"
            self.prompt = prompt
            environmentId = v["environmentId"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            profileId = v["capabilityProfileId"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            blanks = (v["blanks"]?.array ?? []).compactMap { b in
                b["name"]?.string.map { Blank(name: $0, defaultValue: b["default"]?.string) }
            }
            left = (v["left"]?.array ?? []).compactMap(\.string)
        }

        static func list(_ v: JSONValue?) -> [Template] { (v?["templates"]?.array ?? []).compactMap(Template.init) }
    }

    /// The web's `leftNote`: which blanks stay in the text as written.
    static func leftNote(_ names: [String]) -> String {
        guard !names.isEmpty else { return "" }
        let shown = names.prefix(8).map { "{{\($0)}}" }.joined(separator: ", ")
        let more = names.count - 8
        return "A template asks for 12 blanks at most. \(names.count == 1 ? "This one stays" : "These stay") in the text as written: \(shown)\(more > 0 ? " and \(more) more" : "")."
    }

    @MainActor static func fill(_ rpc: RPCClient, template id: String, values: [String: String]) async throws -> (text: String, left: [String]) {
        let v = try await act(rpc, ["action": "template.fill", "id": .string(id),
                                    "values": .object(values.mapValues { .string($0) })])
        return (v["text"]?.string ?? "", (v["left"]?.array ?? []).compactMap(\.string))
    }

    // MARK: Sub-agents and links of a chat

    struct Child: Identifiable, Equatable {
        var id: String
        var title: String
        var depth: Int
        var running: Bool

        static func list(_ v: JSONValue) -> [Child] {
            (v["children"]?.array ?? []).compactMap { c in
                c["id"]?.string.map { Child(id: $0, title: c["title"]?.string ?? "Sub-agent", depth: max(1, c["depth"]?.int ?? 1), running: c["running"]?.bool == true) }
            }
        }
    }

    @MainActor static func children(_ rpc: RPCClient, of sessionId: String) async throws -> [Child] {
        Child.list(try await rpc.http("GET", "api/workbench/children", query: ["sessionId": sessionId]))
    }

    @MainActor static func stop(_ rpc: RPCClient, child: String, parent: String) async throws {
        try await act(rpc, ["action": "child.stop", "sessionId": .string(child), "parentId": .string(parent)])
    }

    /// A chip under the composer: what the panels hold about this chat.
    struct SessionLink: Identifiable, Equatable {
        enum Panel: Equatable { case missions, knowledge }
        var id: String
        var panel: Panel
        var label: String
        var text: String
        var note: String?
        var projectId: String?
    }

    static func label(_ s: String?) -> String {
        (s ?? "").replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ")
    }

    /// The web's `sessionLinks`: its missions and workflow runs, the project knowledge the last
    /// turn was given, the artifacts captured from it.
    static func sessionLinks(_ sessionId: String, missions: JSONValue?, context: JSONValue?, knowledge: JSONValue?) -> [SessionLink] {
        var out: [SessionLink] = []
        let mine = (missions?["missions"]?.array ?? []).filter { ($0["sessionIds"]?.array ?? []).contains { $0.string == sessionId } }
        let runs = (missions?["runs"]?.array ?? []).filter { r in
            r["sessionId"]?.string == sessionId || (r["steps"]?.array ?? []).contains { s in
                s["sessionId"]?.string == sessionId || (s["sessionIds"]?.array ?? []).contains { $0.string == sessionId }
            }
        }
        for m in mine.prefix(2) {
            out.append(SessionLink(id: "m" + (m["id"]?.string ?? ""), panel: .missions, label: "Mission",
                                   text: m["title"]?.string ?? m["name"]?.string ?? "Untitled", note: label(m["status"]?.string)))
        }
        let mineIds = Set(mine.compactMap { $0["id"]?.string })
        for r in runs.filter({ !mineIds.contains($0["missionId"]?.string ?? "") }).prefix(2) {
            out.append(SessionLink(id: "r" + (r["id"]?.string ?? ""), panel: .missions, label: "Workflow run",
                                   text: r["name"]?.string ?? "Run", note: label(r["status"]?.string)))
        }
        let projectId = context?["context"]?["projectId"]?.string ?? context?["projectId"]?.string
        let used = context?["context"]?["memoryIds"]?.array?.count ?? 0
        if used > 0 {
            out.append(SessionLink(id: "k", panel: .knowledge, label: "Knowledge",
                                   text: "\(used) \(used == 1 ? "note" : "notes") given to the last turn", projectId: projectId))
        }
        let made = (knowledge?["artifacts"]?.array ?? []).filter { $0["sessionId"]?.string == sessionId }.count
        if made > 0 {
            out.append(SessionLink(id: "a", panel: .knowledge, label: "Artifacts", text: "\(made) captured here", projectId: projectId))
        }
        return out.map { var l = $0; if l.note?.isEmpty == true { l.note = nil }; return l }
    }

    /// Each source is optional: a plugin that is not installed adds nothing.
    @MainActor static func sessionLinks(_ rpc: RPCClient, sessionId: String) async -> [SessionLink] {
        let missions = try? await rpc.http("GET", "api/missions/state")
        var context: JSONValue?
        if FeatureAvailability.shared.offers(.projects) {
            context = try? await rpc.http("GET", "api/project-memory/context", query: ["sessionId": sessionId])
        }
        let projectId = context?["context"]?["projectId"]?.string ?? context?["projectId"]?.string
        var knowledge: JSONValue?
        if let projectId { knowledge = try? await rpc.http("GET", "api/project-memory/state", query: ["projectId": projectId]) }
        return sessionLinks(sessionId, missions: missions, context: context, knowledge: knowledge)
    }

    // MARK: Search

    /// A chat found by the server's search, with the matched words marked.
    struct Hit: Identifiable, Equatable {
        struct Part: Equatable { var text: String; var hit: Bool }
        var id: String { sessionId + "|" + place + "|" + (role ?? "") + "|" + parts.map(\.text).joined() }
        var sessionId: String
        var title: String
        /// "title", "message" or "tag".
        var place: String
        var role: String?
        var date: String?
        var parts: [Part]

        var kind: String {
            role == "user" ? "You wrote" : role == "assistant" ? "Answer" : place == "tag" ? "Tag" : "Title"
        }
    }

    struct SearchResult: Equatable {
        var hits: [Hit]
        var truncated: Bool
        /// The query asked for a tag (`tag:name`).
        var tags: Bool
    }

    static func parseSearch(_ v: JSONValue) -> SearchResult {
        let hits = (v["results"]?.array ?? []).compactMap { r -> Hit? in
            guard let sid = r["sessionId"]?.string, !sid.isEmpty else { return nil }
            let parts = (r["parts"]?.array ?? []).map { Hit.Part(text: $0["text"]?.string ?? "", hit: $0["hit"]?.bool == true) }
            return Hit(sessionId: sid, title: r["title"]?.string ?? "Untitled chat", place: r["where"]?.string ?? "title",
                       role: r["role"]?.string, date: r["date"]?.string, parts: parts)
        }
        let tags: Bool = {
            if let b = v["tags"]?.bool { return b }
            return (v["tags"]?.array?.isEmpty == false)
        }()
        return SearchResult(hits: hits, truncated: v["truncated"]?.bool == true, tags: tags)
    }

    /// Server searches start at two characters (workbench/search.js), at most 100.
    @MainActor static func search(_ rpc: RPCClient, _ query: String) async throws -> SearchResult {
        parseSearch(try await rpc.http("GET", "api/workbench/search", query: ["q": String(query.prefix(100))]))
    }

    // MARK: Reminders

    static let remindChoices: [(String, String)] = [("hour", "In an hour"), ("tomorrow", "Tomorrow morning"), ("week", "Next week")]
    static let repeatChoices: [(String, String)] = [("", "Once"), ("day", "Every day"), ("weekdays", "Every week day (Monday to Friday)"), ("week", "Every week")]

    /// Sets the chat's one reminder (set again, it moves). Answers when it is due.
    @MainActor static func remind(_ rpc: RPCClient, sessionId: String, when: String, at: Date? = nil,
                                  note: String, repeatRule: String?) async throws -> Date? {
        var body: [String: JSONValue] = ["action": "reminder.set", "sessionId": .string(sessionId), "when": .string(when),
                                         "zone": .string(TimeZone.current.identifier)]
        if let at { body["at"] = .string(ISO8601DateFormatter().string(from: at)) }
        if !note.isEmpty { body["note"] = .string(String(note.prefix(200))) }
        if let repeatRule { body["repeat"] = .string(repeatRule) }
        let v = try await act(rpc, body)
        return Nod.date(v["reminder"]?["dueAt"]?.string)
    }

    // MARK: Notifications (the gate)

    struct Webhook: Equatable {
        var address: String
        var paused: Bool
        var failures: Int
        var maxFailures: Int
        var lastAt: String?
        var lastStatus: Int?
        var lastError: String?

        init?(_ v: JSONValue?) {
            guard let v, let address = v["address"]?.string else { return nil }
            self.address = address
            paused = v["paused"]?.bool == true
            failures = v["failures"]?.int ?? 0
            maxFailures = v["maxFailures"]?.int ?? 0
            lastAt = v["lastAt"]?.string
            lastStatus = v["lastStatus"]?.int
            lastError = v["lastError"]?.string
        }

        /// The line under the address, as the web says it.
        var status: String {
            paused ? "Paused after \(failures) failures in a row. Nothing is sent until you resume it."
                : failures > 0 ? "\(failures) of \(maxFailures) failures in a row before it is paused."
                : "Events are sent as they happen."
        }
    }

    struct Quiet: Equatable {
        var enabled: Bool
        /// "HH:mm".
        var start: String
        var end: String
        var timeZone: String

        init(_ v: JSONValue?) {
            enabled = v?["enabled"]?.bool == true
            start = v?["start"]?.string ?? "22:00"
            end = v?["end"]?.string ?? "07:00"
            let z = v?["timeZone"]?.string ?? ""
            timeZone = z.isEmpty ? TimeZone.current.identifier : z
        }

        var json: JSONValue {
            .object(["enabled": .bool(enabled), "start": .string(start), "end": .string(end), "timeZone": .string(timeZone)])
        }
    }

    /// What the gate keeps of a person's notification choices (`GET __harness/api/push`).
    struct NotifyState: Equatable {
        struct Kind: Identifiable, Equatable { var id: String; var label: String }
        var kinds: [Kind]
        var events: [String: Bool]
        var quiet: Quiet?
        var held: Int
        /// nil: the gate has no webhooks. `.some(nil)`: none set.
        var webhook: Webhook??

        /// nil when the gate does not answer with its choices (no `kinds`).
        init?(_ v: JSONValue) {
            guard let kinds = v["kinds"]?.array else { return nil }
            self.kinds = kinds.compactMap { k in k["id"]?.string.map { Kind(id: $0, label: k["label"]?.string ?? $0) } }
            events = (v["events"]?.object ?? [:]).compactMapValues { $0.bool }
            quiet = v["quiet"]?.object != nil ? Quiet(v["quiet"]) : nil
            held = v["held"]?.int ?? 0
            if let o = v.object, o.keys.contains("webhook") { webhook = .some(Webhook(v["webhook"])) } else { webhook = nil }
        }

        func on(_ kind: String) -> Bool { events[kind] != false }

        /// An answer of a POST that carries only part of the state.
        mutating func merge(_ v: JSONValue) {
            if let e = v["events"]?.object { events = e.compactMapValues { $0.bool } }
            if v["quiet"]?.object != nil { quiet = Quiet(v["quiet"]) }
            if let h = v["held"]?.int { held = h }
            if let o = v.object, o.keys.contains("webhook") { webhook = .some(Webhook(v["webhook"])) }
        }
    }

    @MainActor static func notifyState(_ rpc: RPCClient) async throws -> NotifyState? {
        NotifyState(try await rpc.http("GET", "__harness/api/push", headers: headers))
    }

    @discardableResult
    @MainActor static func notifyAct(_ rpc: RPCClient, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await rpc.http("POST", "__harness/api/push", json: .object(body), headers: gateHeaders, timeout: 30)
    }

    // MARK: Voice (the gate's speech model)

    /// Whether the gate's own speech model can write what is said.
    @MainActor static func gateDictation(_ rpc: RPCClient) async -> Bool {
        (try? await rpc.http("GET", "__harness/api/voice", headers: headers))?["stt"]?.bool == true
    }

    /// The words of a recording, written by the gate's speech model (five minutes at most).
    @MainActor static func transcribe(_ rpc: RPCClient, audio: Data, contentType: String, seconds: Double) async throws -> String {
        var h = gateHeaders
        h["x-audio-seconds"] = String(Int(seconds.rounded()))
        let v = try await rpc.upload("__harness/api/voice/transcribe", data: audio, contentType: contentType, headers: h)
        return (v["text"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Dictated words go where the text ends, with a space before them when one is needed.
    static func append(_ said: String, to text: String) -> String {
        let t = text.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression)
        return t.isEmpty ? said : t + " " + said
    }
}

/// The person's bookmarks on answers, one list for the app: the button under
/// each answer and Today read it. Kept by the workbench plugin (`marks.js`).
@MainActor @Observable
final class WorkbenchMarks {
    static let shared = WorkbenchMarks()

    struct Bookmark: Identifiable, Equatable {
        var id: String { sessionId + "/" + messageId }
        var sessionId: String
        var messageId: String
        var title: String
        var text: String
        var note: String
        var at: String?

        init?(_ v: JSONValue) {
            guard let s = v["sessionId"]?.string, let m = v["messageId"]?.string else { return nil }
            sessionId = s; messageId = m
            title = v["title"]?.string ?? ""
            text = v["text"]?.string ?? ""
            note = v["note"]?.string ?? ""
            at = v["at"]?.string
        }
    }

    /// nil until read once.
    private(set) var list: [Bookmark]?
    private(set) var busy: Set<String> = []
    private var loading = false

    func isOn(_ sessionId: String, _ messageId: String) -> Bool {
        list?.contains { $0.sessionId == sessionId && $0.messageId == messageId } == true
    }

    /// Reads the list once, for the buttons under the answers.
    func ensure(_ rpc: RPCClient) async {
        guard list == nil, !loading else { return }
        await load(rpc)
    }

    func load(_ rpc: RPCClient) async {
        #if DEBUG
        if Demo.isOn { if list == nil { list = Demo.workbenchBookmarks.compactMap(Bookmark.init) }; return }
        #endif
        guard FeatureAvailability.shared.offers(.workbench) else { return }
        loading = true
        defer { loading = false }
        if let v = try? await rpc.http("GET", "api/workbench/bookmarks") {
            list = (v["bookmarks"]?.array ?? []).compactMap(Bookmark.init)
        }
    }

    /// Marks or unmarks an answer, then reads the list again (a refusal too, so it shows what is there).
    func toggle(_ rpc: RPCClient, sessionId: String, messageId: String) async throws {
        let key = sessionId + "/" + messageId
        let on = !isOn(sessionId, messageId)
        #if DEBUG
        if Demo.isOn {
            if on, let b = Bookmark(.object(["sessionId": .string(sessionId), "messageId": .string(messageId), "title": "Demo chat", "text": "This answer"])) {
                list = [b] + (list ?? [])
            } else { list?.removeAll { $0.id == key } }
            return
        }
        #endif
        busy.insert(key)
        defer { busy.remove(key) }
        do {
            try await Workbench.act(rpc, ["action": .string(on ? "bookmark.add" : "bookmark.remove"),
                                          "sessionId": .string(sessionId), "messageId": .string(messageId)])
        } catch {
            await load(rpc)
            throw error
        }
        await load(rpc)
    }

    func setNote(_ rpc: RPCClient, sessionId: String, messageId: String, note: String) async throws {
        defer { Task { await load(rpc) } }
        try await Workbench.act(rpc, ["action": "bookmark.note", "sessionId": .string(sessionId),
                                      "messageId": .string(messageId), "note": .string(String(note.prefix(280)))])
    }
}
