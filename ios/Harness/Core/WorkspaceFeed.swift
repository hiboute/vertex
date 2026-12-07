import Foundation

/// Folds `workspace/follow` frames: one `baseline`, then `replace`, `upsert`,
/// `remove`, `order`, `archived` and `pinned` increments.
struct WorkspaceFeed: Equatable {
    var workspaces: [Workspace] = []
    /// Most recently pinned first, as the host sends it.
    var pinnedIds: [String] = []
    var archived: Set<String> = []

    var pinned: Set<String> { Set(pinnedIds) }

    mutating func apply(_ v: JSONValue) {
        switch v["type"]?.string {
        case "baseline", "replace":
            let b = v["value"] ?? v
            workspaces = (b["items"]?.array ?? []).compactMap(Workspace.init)
            pinnedIds = b["pinnedSessionIds"]?.array?.compactMap(\.string) ?? []
            archived = Set(b["archivedSessionIds"]?.array?.compactMap(\.string) ?? [])
        case "upsert":
            if let w = v["workspace"].flatMap(Workspace.init) { upsert(w) }
        case "remove", "delete":
            if let id = v["workspaceId"]?.string { workspaces.removeAll { $0.id == id } }
        case "order":
            if let ids = v["workspaceIds"]?.array?.compactMap(\.string) { reorder(ids) }
        case "archived":
            archived = Set(v["archivedSessionIds"]?.array?.compactMap(\.string) ?? [])
        case "pinned":
            pinnedIds = v["pinnedSessionIds"]?.array?.compactMap(\.string) ?? []
        default:
            if let a = v["archivedSessionIds"]?.array { archived = Set(a.compactMap(\.string)) }
            if let p = v["pinnedSessionIds"]?.array { pinnedIds = p.compactMap(\.string) }
        }
    }

    mutating func upsert(_ w: Workspace) {
        if let i = workspaces.firstIndex(where: { $0.id == w.id }) { workspaces[i] = w } else { workspaces.append(w) }
    }

    /// Registry order from the host; workspaces it does not name keep their place at the end.
    mutating func reorder(_ ids: [String]) {
        let rank = Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        workspaces = workspaces.enumerated()
            .sorted { (rank[$0.element.id] ?? ids.count + $0.offset) < (rank[$1.element.id] ?? ids.count + $1.offset) }
            .map(\.element)
    }
}

extension WorkspaceFeed {
    /// Turn a list move (`onMove` semantics: `to` is an index in the old
    /// order) into `workspace/insertBefore` arguments. Nil when nothing moves.
    static func insertBefore(_ ids: [String], from: Int, to: Int) -> (id: String, before: String?)? {
        guard ids.indices.contains(from), from != to, from + 1 != to else { return nil }
        return (ids[from], to < ids.count ? ids[to] : nil)
    }
}

/// One `session/search` hit: `{sessionId, snippet}`.
struct SearchHit: Identifiable, Equatable {
    var id: String
    var snippet: String

    static func parse(_ v: JSONValue) -> (hits: [SearchHit], hasMore: Bool) {
        let hits = (v["items"]?.array ?? []).compactMap { i -> SearchHit? in
            guard let sid = i["sessionId"]?.string else { return nil }
            return SearchHit(id: sid, snippet: i["snippet"]?.string ?? "")
        }
        return (hits, v["hasMore"]?.bool ?? false)
    }
}
