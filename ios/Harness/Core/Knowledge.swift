import Foundation

/// Project knowledge (project-memory /state and /act): the decisions, constraints, procedures,
/// questions and lessons a project keeps, reviewed by the person before chats rely on them.
struct ProjectMemory: Identifiable, Equatable {
    var id: String
    var projectId: String
    var title: String
    var text: String
    /// decision, constraint, procedure, question or lesson.
    var kind: String
    /// "proposed" or "accepted".
    var status: String
    var pinned: Bool
    var stale: Bool
    /// Stale for a reason that keeps it from the chats (expired, source changed), not age alone.
    var blocked: Bool
    var staleReasons: [String]
    var sourceType: String
    var sourceValue: String
    var sessionId: String?
    var verifiedAt: Date?
    var expiresAt: Date?
    var revision: Int
    var updatedAt: Date?
    /// The memory as the server sent it, for the fields this app does not edit.
    var raw: JSONValue = .null

    static let kinds = ["decision", "constraint", "procedure", "question", "lesson"]
    static let sourceTypes = ["note", "file", "url", "session", "vault"]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        projectId = v["projectId"]?.string ?? ""
        title = v["title"]?.string ?? "Untitled"
        text = v["text"]?.string ?? ""
        kind = v["kind"]?.string ?? "decision"
        status = v["status"]?.string ?? "proposed"
        pinned = v["pinned"]?.bool ?? false
        stale = v["stale"]?.bool ?? false
        blocked = v["blocked"]?.bool ?? false
        staleReasons = (v["staleReasons"]?.array ?? []).compactMap(\.string)
        sourceType = v["source"]?["type"]?.string ?? "note"
        sourceValue = v["source"]?["value"]?.string ?? ""
        sessionId = v["source"]?["sessionId"]?.string ?? v["sessionId"]?.string
        verifiedAt = Dates.parse(v["verifiedAt"])
        expiresAt = Dates.parse(v["expiresAt"])
        revision = v["revision"]?.double.map { Int($0) } ?? 0
        updatedAt = Dates.parse(v["updatedAt"])
        raw = v
    }

    var needsReview: Bool { status == "proposed" || stale }

    /// The badge under the title: Proposed, Accepted, Needs rechecking, Possibly out of date.
    var statusLabel: String {
        if stale { return blocked ? "Needs rechecking" : "Possibly out of date" }
        return status == "proposed" ? "Proposed" : "Accepted"
    }
}

struct KnowledgeState {
    struct ProjectRef: Identifiable, Equatable { var id: String; var name: String; var memoryCount: Int }
    var projects: [ProjectRef] = []
    var project: HarnessProject?
    var staleAfterDays = 60
    var memories: [ProjectMemory] = []
    /// nil when the harness cannot propose memories from chats.
    var proposing: Bool?
    var proposingIdleMinutes = 0
    var briefMarkdown = ""
    /// The Obsidian vault link: nil when the harness has none.
    var vaultConnected: Bool?
    var vaultId = ""
    var vaultWaiting = 0
    /// The connector the vault is reached through, and the note last sent for this project.
    var vaultConnector = ""
    var vaultLastPath = ""
    /// The project's evidence library: captured reports, screenshots, patches, uploaded files.
    var artifacts: [KnowledgeArtifact] = []

    init() {}

    init(_ v: JSONValue) {
        projects = (v["projects"]?.array ?? []).compactMap { p in
            guard let id = p["id"]?.string else { return nil }
            return ProjectRef(id: id, name: p["name"]?.string ?? "Project", memoryCount: p["memoryCount"]?.double.map { Int($0) } ?? 0)
        }
        project = v["project"].flatMap(HarnessProject.init)
        staleAfterDays = v["project"]?["staleAfterDays"]?.double.map { Int($0) } ?? 60
        memories = (v["memories"]?.array ?? []).compactMap(ProjectMemory.init)
        if let p = v["proposing"], p.object != nil {
            proposing = p["enabled"]?.bool ?? false
            proposingIdleMinutes = p["idleMinutes"]?.double.map { Int($0) } ?? 0
        }
        briefMarkdown = v["brief"]?["markdown"]?.string ?? ""
        if let vault = v["vault"], vault.object != nil {
            vaultConnected = vault["connected"]?.bool ?? false
            vaultId = vault["vaultId"]?.string ?? ""
            vaultWaiting = vault["waiting"]?.double.map { Int($0) } ?? 0
            vaultConnector = vault["connector"]?.string ?? ""
            vaultLastPath = vault["last"]?["path"]?.string ?? ""
        }
        artifacts = (v["artifacts"]?.array ?? []).compactMap(KnowledgeArtifact.init)
    }

    enum Filter: String, CaseIterable, Identifiable {
        case all = "All", review = "Needs review", pinned = "Pinned"
        var id: String { rawValue }
    }

    /// Pinned first, then the newest; the web Knowledge page's order.
    static func filtered(_ list: [ProjectMemory], filter: Filter, query: String) -> [ProjectMemory] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return list.filter { m in
            (q.isEmpty || m.title.localizedCaseInsensitiveContains(q) || m.text.localizedCaseInsensitiveContains(q)) &&
                (filter == .all || (filter == .review && m.needsReview) || (filter == .pinned && m.pinned))
        }
        .sorted {
            if $0.pinned != $1.pinned { return $0.pinned }
            return ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast)
        }
    }
}

enum Knowledge {
    static func state(_ rpc: RPCClient, projectId: String?) async throws -> KnowledgeState {
        #if DEBUG
        if Demo.isOn { var s = Demo.knowledge; s.addDemoEvidence(); return s }
        #endif
        let v = try await rpc.http("GET", "api/project-memory/state", query: projectId.map { ["projectId": $0] } ?? [:])
        return KnowledgeState(v)
    }

    /// One project-memory act; the answer as the server gives it.
    @discardableResult
    static func act(_ rpc: RPCClient, _ body: [String: JSONValue]) async throws -> JSONValue {
        #if DEBUG
        if Demo.isOn { return .object([:]) }
        #endif
        return try await Projects.act(rpc, body)
    }

    /// The memory fields a new or corrected memory carries.
    /// A correction replaces the whole memory on the server: carry over what the editor
    /// does not show (revision tracking, the session and task it came from).
    static func keepTracking(_ body: JSONValue, from old: JSONValue) -> JSONValue {
        guard case .object(var m) = body else { return body }
        if old["revisionBound"]?.bool == true { m["revisionBound"] = true }
        for key in ["sessionId", "taskId"] { if let v = old[key], v.string != nil { m[key] = v } }
        if case .object(var src)? = m["source"], let sid = old["source"]?["sessionId"], sid.string != nil {
            src["sessionId"] = sid
            m["source"] = .object(src)
        }
        return .object(m)
    }

    static func memoryBody(title: String, text: String, kind: String, sourceType: String, sourceValue: String,
                           expiresAt: Date?) -> JSONValue {
        var m: [String: JSONValue] = [
            "title": .string(title), "text": .string(text), "kind": .string(kind),
            "source": .object(["type": .string(sourceType), "value": .string(sourceValue)]),
        ]
        if let expiresAt {
            let f = DateFormatter(); f.calendar = Calendar(identifier: .iso8601); f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = "yyyy-MM-dd"
            m["expiresAt"] = .string(f.string(from: expiresAt))
        } else {
            m["expiresAt"] = .null
        }
        return .object(m)
    }
}
