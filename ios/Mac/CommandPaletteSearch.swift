import Foundation

/// One row of the ⌘K palette (CommandPalette): what it shows and what opening it does.
struct PaletteItem: Identifiable, Equatable {
    /// The palette's groups, in the order they show.
    enum Section: Int, CaseIterable, Hashable {
        case actions, needsYou, pages, sessions, knowledge, missions

        var title: String {
            switch self {
            case .actions: "Actions"
            case .needsYou: "Needs you"
            case .pages: "Pages"
            case .sessions: "Sessions"
            case .knowledge: "Knowledge"
            case .missions: "Missions"
            }
        }
    }

    enum Target: Equatable {
        case newChat, newCode, settings, toggleSidebar, toggleBrowser, handoff
        /// A native page (the sidebar's `show`).
        case sheet(RootView.Sheet)
        /// A web-only page, by its sidebar label (the sidebar's `openPanel`).
        case web(String)
        case session(String)
    }

    /// Unique across sections: "<section>:<key>".
    var id: String
    var section: Section
    var title: String
    var subtitle: String? = nil
    var icon: String
    /// Words the query also matches, not shown.
    var keywords: String = ""
    var target: Target
}

/// A section's header and rows, as the palette shows them.
struct PaletteGroup: Identifiable, Equatable {
    var section: PaletteItem.Section
    var items: [PaletteItem]
    var id: PaletteItem.Section { section }
}

/// A session as the palette sees it, newest first in the input lists.
struct PaletteSession: Equatable {
    var id: String
    var title: String
    var updatedAt: Date?
    var running: Bool = false
    var archived: Bool = false
    /// Where it lives (the workspace name), shown under the title.
    var detail: String? = nil
}

/// A chat found by `GET /api/workbench/search?q=` (workbench/search.js):
/// `{results: [{sessionId, title, where: "title"|"message"|"tag", role, date, parts: [{text, hit}], titleParts}], truncated}`.
struct WorkbenchHit: Equatable {
    var sessionId: String
    var title: String
    /// "title", "message" or "tag".
    var place: String
    /// "user" or "assistant" for a message match.
    var role: String?
    /// The snippet's parts joined, plain text.
    var snippet: String

    /// nil when the answer has no `results` list (not the workbench's).
    static func parse(_ v: JSONValue) -> [WorkbenchHit]? {
        guard let rows = v["results"]?.array else { return nil }
        return rows.compactMap { r -> WorkbenchHit? in
            guard let sid = r["sessionId"]?.string, !sid.isEmpty else { return nil }
            let parts = (r["parts"]?.array ?? []).compactMap { $0["text"]?.string }.joined()
            return WorkbenchHit(sessionId: sid, title: PaletteText.line(r["title"]?.string ?? ""),
                                place: r["where"]?.string ?? "title", role: r["role"]?.string,
                                snippet: PaletteText.line(parts))
        }
    }

    /// The row's second line: what matched, as the web palette labels it.
    var subtitle: String? {
        guard !snippet.isEmpty else { return nil }
        if place == "message" && role == "user" { return "You wrote: " + snippet }
        if place == "message" && role == "assistant" { return "Answer: " + snippet }
        return snippet
    }
}

/// A memory or artifact found by `GET /api/project-memory/search?q=` (project-memory/search.js):
/// `{results: [{kind: "memory"|"artifact", projectId, project, id, title, parts, date}], truncated}`.
struct KnowledgeHit: Equatable {
    var id: String
    var projectId: String
    var project: String
    var title: String
    var kind: String

    static func parse(_ v: JSONValue) -> [KnowledgeHit]? {
        guard let rows = v["results"]?.array else { return nil }
        return rows.compactMap { r -> KnowledgeHit? in
            guard let id = r["id"]?.string else { return nil }
            let title = PaletteText.line(r["title"]?.string ?? "")
            guard !title.isEmpty else { return nil }
            return KnowledgeHit(id: id, projectId: r["projectId"]?.string ?? "", project: PaletteText.line(r["project"]?.string ?? ""),
                                title: title, kind: r["kind"]?.string ?? "memory")
        }
    }
}

/// A mission from `GET /api/missions/state`: `{missions: [{id, title | name | objective, status}], ...}`.
struct MissionRow: Equatable {
    var id: String
    var title: String
    var status: String?

    static func parse(_ v: JSONValue) -> [MissionRow] {
        (v["missions"]?.array ?? []).enumerated().compactMap { i, m -> MissionRow? in
            let title = PaletteText.line(m["title"]?.string ?? m["name"]?.string ?? m["objective"]?.string ?? "")
            guard !title.isEmpty else { return nil }
            return MissionRow(id: m["id"]?.string ?? "\(i)", title: title, status: m["status"]?.string)
        }
    }
}

/// Something that needs the person, from `GET /api/workbench/state`: `{attention: [{id, kind, title, message, sessionId}], sessions, ...}`.
struct AttentionRow: Equatable {
    var id: String
    var title: String
    var message: String?
    var sessionId: String?

    static func parse(_ v: JSONValue) -> [AttentionRow] {
        (v["attention"]?.array ?? []).enumerated().compactMap { i, a -> AttentionRow? in
            let title = PaletteText.line(a["title"]?.string ?? "")
            guard !title.isEmpty else { return nil }
            let message = a["message"]?.string.map(PaletteText.line)
            return AttentionRow(id: a["id"]?.string ?? "\(i)", title: title,
                                message: message?.isEmpty == false ? message : nil, sessionId: a["sessionId"]?.string)
        }
    }
}

/// What the server found for one query. Rows are used only while `query` is
/// the text in the field, so an answer to an earlier text never shows.
struct PaletteRemote: Equatable {
    var query = ""
    /// `session/search` (HarnessStore.search).
    var hits: [SearchHit] = []
    /// `/api/workbench/search`; nil when the plugin did not answer.
    var chats: [WorkbenchHit]? = nil
    /// `/api/project-memory/search`; nil when the plugin did not answer.
    var knowledge: [KnowledgeHit]? = nil
}

enum PaletteText {
    /// One line, collapsed spaces, at most 160 characters.
    static func line(_ s: String) -> String {
        let words = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline })
        return String(words.joined(separator: " ").prefix(160))
    }

    /// Case and accent folded, for matching.
    static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }
}

/// The palette's pure logic: ranking local rows against the query and merging
/// in what the server found. No SwiftUI and no store, so it is unit tested
/// (MacTests/CommandPaletteTests).
enum CommandPaletteSearch {
    /// Server searches start at this many characters (workbench/search.js `minQuery`).
    static let minRemoteQuery = 2
    static let recentSessions = 8
    static let maxSessions = 20
    static let maxPerSection = 8

    /// How well a row answers the query; nil when one of the words is missing.
    /// Every word must be in the title, subtitle or keywords. A title equal to
    /// the query ranks first, then a title starting with it, then a word of
    /// the title starting with the first word, then the query anywhere in the title.
    static func score(_ item: PaletteItem, _ query: String) -> Int? {
        let q = PaletteText.fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        if q.isEmpty { return 0 }
        let terms = q.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        let title = PaletteText.fold(item.title)
        let hay = PaletteText.fold([item.title, item.subtitle ?? "", item.keywords].joined(separator: " "))
        guard let first = terms.first, terms.allSatisfy({ hay.contains($0) }) else { return nil }
        if title == q { return 100 }
        if title.hasPrefix(q) { return 80 }
        let words = title.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        if words.contains(where: { $0.hasPrefix(first) }) { return 60 }
        if title.contains(q) { return 40 }
        if terms.allSatisfy({ title.contains($0) }) { return 30 }
        return 10
    }

    /// The rows that match, best first; equal scores keep their input order.
    static func rank(_ items: [PaletteItem], query: String, limit: Int) -> [PaletteItem] {
        let scored: [(item: PaletteItem, score: Int, index: Int)] = items.enumerated().compactMap { pair in
            guard let s = score(pair.element, query) else { return nil }
            return (item: pair.element, score: s, index: pair.offset)
        }
        let sorted = scored.sorted { a, b in a.score != b.score ? a.score > b.score : a.index < b.index }
        return Array(sorted.prefix(max(0, limit))).map { $0.item }
    }

    /// Where a sidebar entry opens: a native page or the web panel of that label.
    static func target(for kind: NavEntry.Kind) -> PaletteItem.Target {
        switch kind {
        case .plugins: .sheet(.plugins)
        case .connectors: .sheet(.connectors)
        case .automation: .sheet(.automation)
        case .sparks: .sheet(.sparks)
        case .studio: .sheet(.studio)
        case .voice: .sheet(.voice)
        case .train: .sheet(.train)
        case .projects: .sheet(.projects)
        case .knowledge: .sheet(.knowledge)
        case .redteam: .sheet(.redteam)
        case .missions: .web("Missions")
        case .compute: .sheet(.compute)
        case .today: .sheet(.today)
        case .investigations: .sheet(.investigations)
        case .nod: .sheet(.nod)
        case .openbot: .sheet(.openbot)
        case .computer: .sheet(.computer)
        case .capabilities: .sheet(.capabilities)
        case .runners: .sheet(.runners)
        case .artifacts: .sheet(.artifacts)
        case .web(let label): .web(label)
        }
    }

    /// The sidebar's entries, its More menu's, then Workspaces, Jobs and
    /// Archived; one row per title.
    static func pages(nav: [NavEntry], more: [NavEntry]) -> [PaletteItem] {
        var seen = Set<String>()
        var out: [PaletteItem] = []
        func add(_ title: String, _ icon: String, _ target: PaletteItem.Target) {
            guard seen.insert(title.lowercased()).inserted else { return }
            out.append(PaletteItem(id: "page:" + title.lowercased(), section: .pages, title: title, icon: icon, target: target))
        }
        for e in nav + more { add(e.title, e.icon, target(for: e.kind)) }
        add("Workspaces", "folder", .sheet(.workspaces))
        add("Jobs", "terminal", .sheet(.jobs))
        add("Archived", "archivebox", .sheet(.archived))
        return out
    }

    /// The web page that opens a section's rows, found among the sidebar's
    /// entries by its label ("Missions", "Knowledge"); the label itself otherwise.
    static func panel(_ label: String, in pages: [PaletteItem]) -> PaletteItem.Target {
        pages.first { $0.title.caseInsensitiveCompare(label) == .orderedSame }?.target ?? .web(label)
    }

    static func sessionItem(_ s: PaletteSession) -> PaletteItem {
        let note = [s.running ? "running" : nil, s.archived ? "archived" : nil, s.detail].compactMap { $0 }.joined(separator: " · ")
        return PaletteItem(id: "session:" + s.id, section: .sessions, title: s.title, subtitle: note.isEmpty ? nil : note,
                           icon: s.running ? "circle.dotted" : "bubble.left", target: .session(s.id))
    }

    /// Every row for this query, grouped by section in section order.
    /// `sessions` is newest first. `remote` counts only when it answers `query`.
    static func build(query: String, actions: [PaletteItem], needsYou: [PaletteItem], pages: [PaletteItem],
                      sessions: [PaletteSession], missions: [MissionRow], remote: PaletteRemote) -> [PaletteItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let empty = q.isEmpty
        var out: [PaletteItem] = []
        out += rank(actions, query: q, limit: empty ? actions.count : 5)
        out += rank(needsYou, query: q, limit: empty ? 6 : 4)
        out += rank(pages, query: q, limit: empty ? 12 : 6)
        out += mergeSessions(query: q, sessions: sessions, remote: remote)
        if !empty, remote.query == q, let found = remote.knowledge {
            let target = panel("Knowledge", in: pages)
            out += found.prefix(maxPerSection).map { k in
                PaletteItem(id: "knowledge:\(k.projectId)/\(k.id)", section: .knowledge, title: k.title,
                            subtitle: k.project.isEmpty ? nil : k.project,
                            icon: k.kind == "artifact" ? "doc" : "brain", target: target)
            }
        }
        if !empty {
            let target = panel("Missions", in: pages)
            let rows = missions.map { m in
                PaletteItem(id: "mission:" + m.id, section: .missions, title: m.title, subtitle: m.status, icon: "flag", target: target)
            }
            out += rank(rows, query: q, limit: 6)
        }
        return unique(out)
    }

    /// Sessions: titles matched here at once (or the most recent with no
    /// query), then what the server found in titles and messages, one row per
    /// session. A server hit on a session already listed only adds its snippet.
    static func mergeSessions(query q: String, sessions: [PaletteSession], remote: PaletteRemote) -> [PaletteItem] {
        if q.isEmpty { return sessions.prefix(recentSessions).map(sessionItem) }
        var rows = rank(sessions.map(sessionItem), query: q, limit: maxSessions)
        guard q.count >= minRemoteQuery, remote.query == q else { return rows }
        var index = [String: Int]()
        for (i, r) in rows.enumerated() { index[r.id] = i }
        let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        // Rows whose second line is already a server snippet: the first one found stays.
        var snipped = Set<String>()

        func merge(_ sid: String, title: String?, snippet: String?) {
            let key = "session:" + sid
            if let i = index[key] {
                // Listed by its title already: keep the row, add what the message said.
                if let snippet, !snippet.isEmpty, !snipped.contains(key) {
                    rows[i].subtitle = snippet
                    snipped.insert(key)
                }
                return
            }
            guard rows.count < maxSessions else { return }
            var item = byId[sid].map(sessionItem)
                ?? PaletteItem(id: key, section: .sessions, title: "Untitled", icon: "bubble.left", target: .session(sid))
            if let title, !title.isEmpty, byId[sid] == nil { item.title = title }
            if let snippet, !snippet.isEmpty { item.subtitle = snippet; snipped.insert(key) }
            index[key] = rows.count
            rows.append(item)
        }
        for h in remote.chats ?? [] {
            merge(h.sessionId, title: h.title, snippet: h.place == "title" ? nil : h.subtitle)
        }
        for h in remote.hits {
            merge(h.id, title: nil, snippet: PaletteText.line(h.snippet))
        }
        return rows
    }

    /// Rows grouped for display, sections in order, rows in their order.
    static func sections(_ items: [PaletteItem]) -> [PaletteGroup] {
        PaletteItem.Section.allCases.compactMap { s -> PaletteGroup? in
            let rows = items.filter { $0.section == s }
            if rows.isEmpty { return nil }
            return PaletteGroup(section: s, items: rows)
        }
    }

    /// One row per id, the first kept (a list with twice the same id confuses SwiftUI).
    static func unique(_ items: [PaletteItem]) -> [PaletteItem] {
        var seen = Set<String>()
        return items.filter { seen.insert($0.id).inserted }
    }
}
