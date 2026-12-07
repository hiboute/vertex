import Foundation

/// The dsh-plugin-message-edit host route (`/message-tree`): edit a sent
/// message or retry a turn (each makes a new branch session), and the version
/// tree behind the web's Versions tab.
enum MessageTree {
    static let path = "message-tree"

    struct Version: Identifiable, Equatable {
        var id: String          // sessionId
        var parentId: String?
        var depth: Int
        var current: Bool
        var onCurrentPath: Bool
        var createdAt: Date?
        var operation: String?  // edit | retry
        var targetTurn: Int?
        var before: String?
        var after: String?
        var turns: [String]

        init?(_ v: JSONValue) {
            guard let sid = v["sessionId"]?.string else { return nil }
            id = sid
            parentId = v["parentSessionId"]?.string
            depth = v["depth"]?.int ?? 0
            current = v["current"]?.bool ?? false
            onCurrentPath = v["onCurrentPath"]?.bool ?? false
            createdAt = v["createdAt"]?.double.map { Date(timeIntervalSince1970: $0 / 1000) }
            operation = v["operation"]?.string
            targetTurn = v["targetTurn"]?.int
            before = v["before"]?.string
            after = v["after"]?.string
            turns = (v["turns"]?.array ?? []).compactMap { $0["text"]?.string }
        }

        /// One line for the list: what changed, or the first prompt of the root.
        var title: String {
            switch operation {
            case "edit": return "Edited turn \(targetTurn ?? 0): \(after ?? "")"
            case "retry": return "Retried turn \(targetTurn ?? 0)"
            default: return turns.first ?? "Original"
            }
        }
    }

    static func parse(_ v: JSONValue) -> [Version] {
        (v["versions"]?.array ?? []).compactMap(Version.init)
    }

    @MainActor static func tree(_ rpc: RPCClient, sessionId: String) async throws -> [Version] {
        parse(try await rpc.http("GET", path, query: ["sessionId": sessionId]))
    }

    /// Rewinds to before the message and sends `text` in a new branch; returns the branch's session id.
    @MainActor static func edit(_ rpc: RPCClient, sessionId: String, eventSeq: Int, blockIndex: Int, text: String) async throws -> String? {
        try await rpc.http("POST", path, json: [
            "action": "edit", "sessionId": .string(sessionId), "eventSeq": .number(Double(eventSeq)),
            "blockIndex": .number(Double(blockIndex)), "text": .string(text), "stopPrevious": true,
        ])["sessionId"]?.string
    }

    /// Runs the turn again in a new branch; returns the branch's session id.
    @MainActor static func retry(_ rpc: RPCClient, sessionId: String, turn: Int) async throws -> String? {
        try await rpc.http("POST", path, json: [
            "action": "retry", "sessionId": .string(sessionId), "turn": .number(Double(turn)), "stopPrevious": true,
        ])["sessionId"]?.string
    }
}

extension Transcript {
    /// The first text block of a user message, for an edit.
    func textBlockIndex(ofUserSeq seq: Int) -> Int? {
        events[seq]?.at("data.content")?.array?.firstIndex { $0["type"]?.string == "text" }
    }

    /// The turn a user message started: the next turn/start after it.
    func turn(ofUserSeq seq: Int) -> Int? {
        for s in events.keys.sorted() where s > seq {
            guard let e = events[s] else { continue }
            if e["type"]?.string == "turn/start" { return e.at("data.turn")?.int }
            if e["type"]?.string == "user/message", e.at("data.source.kind")?.string == "user" { return nil }
        }
        return nil
    }
}
