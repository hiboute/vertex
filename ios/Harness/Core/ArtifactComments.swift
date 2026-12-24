import Foundation

/// Comments on a page artifact (artifacts page-comments.js), as the web viewer's column: each
/// thread has a number on its artifact, the spots of the page it is pinned to, whether it asks
/// for a change, and its messages (the person's and Vertex's answers). "Fix with Vertex" sends
/// the open change requests to the chat that made the page.
///
///   GET  api/artifacts/comments?id=            {comments, open, requests}
///   POST api/artifacts/comments {id, action}   add | reply | resolve | reopen | request | delete
///   POST api/artifacts/comments/fix {id, comment?}
struct ArtifactComment: Identifiable, Equatable, Sendable {
    struct Spot: Equatable, Sendable {
        var selector: String
        var text: String
        var label: String
        var tag: String

        /// The web's wording of a spot: its label, else its tag and text.
        var name: String {
            if !label.isEmpty { return label }
            let t = text.isEmpty ? "" : " “\(text.prefix(40))”"
            return (tag.isEmpty ? "element" : tag) + t
        }
    }

    struct Message: Identifiable, Equatable, Sendable {
        var id: String
        var fromAgent: Bool
        var name: String
        var text: String
        var at: Date?
    }

    var id: String
    var n: Int
    var spots: [Spot]
    var request: Bool
    var resolved: Bool
    var version: Int?
    var messages: [Message]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        n = v["n"]?.int ?? 0
        spots = (v["anchors"]?.array ?? []).compactMap { a in
            a["selector"]?.string.map { Spot(selector: $0, text: a["text"]?.string ?? "", label: a["label"]?.string ?? "", tag: a["tag"]?.string ?? "") }
        }
        request = v["request"]?.bool ?? false
        resolved = v["resolved"]?.bool ?? false
        version = v["version"]?.int
        messages = (v["messages"]?.array ?? []).enumerated().map { i, m in
            Message(id: m["id"]?.string ?? "\(id)-\(i)", fromAgent: m["author"]?.string == "agent",
                    name: m["name"]?.string ?? "", text: m["text"]?.string ?? "", at: Dates.parse(m["at"]))
        }
    }
}

enum ArtifactComments {
    /// The types whose pages take comments (PLAIN_FIXABLE without `file`: a file has no page to pin to).
    static let types: Set<String> = ["html", "markdown", "svg", "code", "text", "react", "mermaid"]

    @MainActor static func list(_ rpc: RPCClient, id: String) async throws -> [ArtifactComment] {
        #if DEBUG
        if Demo.isOn { return await DemoComments.shared.list(id) }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/comments", query: ["id": id])
        return parse(v)
    }

    /// One action on the comments; the comments after it.
    @MainActor static func act(_ rpc: RPCClient, id: String, _ body: [String: JSONValue]) async throws -> [ArtifactComment] {
        #if DEBUG
        if Demo.isOn { return await DemoComments.shared.act(id, body) }
        #endif
        var input = body
        input["id"] = .string(id)
        return parse(try await rpc.http("POST", "api/artifacts/comments", json: .object(input)))
    }

    /// Sends the open change requests (or one comment) to the artifact's chat; how many went.
    @MainActor @discardableResult
    static func fix(_ rpc: RPCClient, id: String, comment: String? = nil) async throws -> Int {
        #if DEBUG
        if Demo.isOn { return await DemoComments.shared.openRequests(id, comment: comment) }
        #endif
        var body: [String: JSONValue] = ["id": .string(id)]
        if let comment { body["comment"] = .string(comment) }
        return try await rpc.http("POST", "api/artifacts/comments/fix", json: .object(body))["comments"]?.array?.count ?? 1
    }

    static func parse(_ v: JSONValue) -> [ArtifactComment] {
        (v["comments"]?.array ?? []).compactMap(ArtifactComment.init).filter { $0.n > 0 }
    }
}

#if DEBUG
/// The demo's comments, kept while the app runs.
actor DemoComments {
    static let shared = DemoComments()
    private var threads: [String: [JSONValue]] = [:]

    private func seeded(_ id: String) -> [JSONValue] {
        if let t = threads[id] { return t }
        let at = JSONValue.string(ISO8601DateFormatter().string(from: Date().addingTimeInterval(-3600)))
        let t: [JSONValue] = [
            ["id": "dc1", "n": 1, "request": true, "resolved": false, "version": 1,
             "anchors": [["selector": "h1", "tag": "h1", "text": "Spark Console", "label": "Title"]],
             "messages": [["id": "dm1", "author": "person", "name": "Alex", "text": "Make the title shorter: just “Sparks”.", "at": at]]],
            ["id": "dc2", "n": 2, "request": false, "resolved": true, "version": 1, "anchors": [],
             "messages": [["id": "dm2", "author": "person", "name": "Alex", "text": "Lanes read well now.", "at": at],
                          ["id": "dm3", "author": "agent", "name": "Vertex", "text": "Thanks, I kept them as they are.", "at": at]]],
        ]
        threads[id] = t
        return t
    }

    func list(_ id: String) -> [ArtifactComment] { seeded(id).compactMap(ArtifactComment.init) }

    func openRequests(_ id: String, comment: String?) -> Int {
        list(id).filter { x in !x.resolved && (comment.map { c in x.id == c } ?? x.request) }.count
    }

    func act(_ id: String, _ body: [String: JSONValue]) -> [ArtifactComment] {
        var t = seeded(id)
        let now = JSONValue.string(ISO8601DateFormatter().string(from: Date()))
        let target = body["comment"]?.string
        func edit(_ f: (inout [String: JSONValue]) -> Void) {
            guard let i = t.firstIndex(where: { $0["id"]?.string == target }), var o = t[i].object else { return }
            f(&o)
            t[i] = .object(o)
        }
        switch body["action"]?.string {
        case "add":
            let n = (t.compactMap { $0["n"]?.int }.max() ?? 0) + 1
            t.append(["id": .string("dc\(n)"), "n": .number(Double(n)), "request": .bool(body["request"]?.bool == true), "resolved": false,
                      "anchors": [], "messages": [["id": .string("dm\(n)"), "author": "person", "name": "Alex", "text": body["text"] ?? "", "at": now]]])
        case "reply":
            edit { o in
                o["messages"] = .array((o["messages"]?.array ?? []) + [["id": .string(UUID().uuidString), "author": "person", "name": "Alex", "text": body["text"] ?? "", "at": now]])
                if body["resolve"]?.bool == true { o["resolved"] = true }
            }
        case "resolve": edit { $0["resolved"] = true }
        case "reopen": edit { $0["resolved"] = false }
        case "request": edit { $0["request"] = .bool(body["request"]?.bool == true) }
        case "delete": t.removeAll { $0["id"]?.string == target }
        default: break
        }
        threads[id] = t
        return t.compactMap(ArtifactComment.init)
    }
}
#endif
