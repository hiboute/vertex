import Foundation

/// Projects (the project-memory bundle): a name, an emoji, instructions and
/// knowledge files, with its own folder and workspace. A new chat in a project
/// is a session started in its workspace.
struct HarnessProject: Identifiable, Equatable {
    var id: String
    var name: String
    var description: String
    var icon: String
    var color: String?
    var workspaceId: String?
    /// The GitHub repository linked to a project that is a folder of its own (owner/name, "" for none).
    var repo: String
    /// Custom instructions given to every chat of the project.
    var instructions: String
    /// The project is a repository's own folder (added from Knowledge on the web): its code is there.
    var isRepository: Bool
    var revision: Int
    /// Chat mode chats only (agentPreset "chat").
    var chatCount: Int
    /// Every session in the project, chats and code sessions.
    var sessionCount: Int
    var fileCount: Int
    var lastActiveAt: Date?
    /// Kept at the top of the side menu (Pinned), in the order pinned; nil when not pinned.
    var pinnedAt: Date?
    /// The project's sessions, chats and code: the side menu leaves its code sessions out of Recents.
    var sessionIds: [String] = []
    /// Archived (project settings): out of the project list and the side menu until unarchived.
    var archivedAt: Date?
    /// The environment the project's threads run in; nil for the default.
    var environmentId: String?
    /// A folder the harness made for the project under ~/projects: only such a folder can be deleted with it.
    var owned = false
    /// The project's folder on the harness.
    var root = ""
    var memoryCount = 0

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Project"
        description = v["description"]?.string ?? ""
        icon = v["icon"]?.string ?? ""
        color = v["color"]?.string
        workspaceId = v["workspaceId"]?.string
        repo = v["repo"]?.string ?? ""
        instructions = v["instructions"]?.string ?? ""
        isRepository = v["git"]?.bool ?? (v["git"]?.object != nil)
        revision = v["revision"]?.double.map { Int($0) } ?? 0
        chatCount = v["chatCount"]?.double.map { Int($0) } ?? 0
        sessionCount = v["sessionCount"]?.double.map { Int($0) } ?? chatCount
        fileCount = v["fileCount"]?.double.map { Int($0) } ?? 0
        lastActiveAt = Dates.parse(v["lastActiveAt"]) ?? Dates.parse(v["createdAt"])
        pinnedAt = Dates.parse(v["pinnedAt"])
        sessionIds = (v["sessionIds"]?.array ?? []).compactMap(\.string)
        archivedAt = Dates.parse(v["archivedAt"])
        environmentId = v["environmentId"]?.string
        owned = v["owned"]?.bool ?? false
        root = v["root"]?.string ?? ""
        memoryCount = v["memoryCount"]?.double.map { Int($0) } ?? 0
    }

    /// "12 chats · 3 code sessions · 4 files", leaving out what is zero.
    var counts: String {
        var parts: [String] = []
        if chatCount > 0 { parts.append(chatCount == 1 ? "1 chat" : "\(chatCount) chats") }
        let code = max(0, sessionCount - chatCount)
        if code > 0 { parts.append(code == 1 ? "1 code session" : "\(code) code sessions") }
        if fileCount > 0 { parts.append(fileCount == 1 ? "1 file" : "\(fileCount) files") }
        return parts.joined(separator: " · ")
    }
}

/// A code session started from a project: its linked repository in a sandbox of its own (a Coder
/// workspace named after the repository), or, for a repository's own folder, that folder.
struct ProjectCodeStart: Equatable, Identifiable {
    var id = UUID()
    /// The project the session is linked to once started (listed on its page, given its knowledge).
    var projectId: String
    var git: GitSource?
    var workspaceId: String?
    /// What the project's Code tab bar typed: the new session screen opens with it.
    var draft: CodeDraft?

    /// nil when the project has neither a linked repository nor a repository folder.
    init?(_ project: HarnessProject) {
        projectId = project.id
        if project.isRepository, let w = project.workspaceId { workspaceId = w }
        else if !project.repo.isEmpty { git = GitSource(repo: project.repo) }
        else { return nil }
    }
}

/// What a Code screen's bottom bar hands to the new session screen: the task typed there, its
/// attachments, and whether to start at once (send) or only open the screen with it (more options).
struct CodeDraft: Equatable {
    var text: String
    var attachments: [SessionController.Attachment] = []
    var send = true
}

/// A file the agent or the person added to a project: the Artifacts tab.
struct ProjectFile: Identifiable, Equatable {
    var id: String
    var projectId: String
    var projectName: String
    var title: String
    /// "knowledge" for an uploaded file, otherwise the kind of evidence (report, screenshot, patch…).
    var kind: String
    var mime: String
    var filename: String
    var updatedAt: Date?
    var excerpt: String
    var downloadPath: String?
    var revision: Int = 0
    /// The project's chats read this file.
    var inContext = false
    /// The file has text the model can read.
    var readable = false
    /// The artifact's type (doc, slides, html, markdown...), "" when the list does not say.
    var type = ""
    /// Shared by link (the Artifacts page's Shared tab).
    var shared = false
    /// The person made or edited a version of it (the Artifacts page's Yours tab).
    var yours = false
    /// A doc's first lines, as its card draws them.
    var previewLines: [ArtifactPreviewLine] = []

    /// A row of `/api/project-memory/files` or of `/api/artifacts/list` (versions, type, preview, shared).
    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        let versions = v["versions"]?.array ?? []
        let last = versions.last
        projectId = v["projectId"]?.string ?? ""
        projectName = v["projectName"]?.string ?? ""
        filename = v["filename"]?.string ?? last?["filename"]?.string ?? ""
        title = v["title"]?.string ?? (filename.isEmpty ? "Untitled" : filename)
        kind = v["kind"]?.string ?? ""
        mime = v["mime"]?.string ?? last?["mime"]?.string ?? ""
        updatedAt = Dates.parse(v["updatedAt"])
        excerpt = v["excerpt"]?.string ?? ""
        downloadPath = v["downloadUrl"]?.string
            ?? (v["viewUrl"]?.string != nil ? "/api/artifacts/raw?id=\(id)&download=1" : nil)
        revision = v["revision"]?.double.map { Int($0) } ?? 0
        inContext = v["inContext"]?.bool ?? false
        readable = v["readable"]?.bool ?? false
        type = v["type"]?.string ?? ""
        shared = v["shared"]?.bool ?? false
        yours = versions.contains { $0["author"]?.string == "person" }
        previewLines = (v["preview"]?.array ?? []).compactMap { x in
            guard let t = x["t"]?.string else { return nil }
            return ArtifactPreviewLine(kind: x["k"]?.string ?? "p", text: t)
        }
    }

    enum Category: String, CaseIterable, Identifiable {
        case all = "All", docs = "Docs", pages = "Pages", code = "Code", images = "Images"
        var id: String { rawValue }
    }

    var category: Category {
        switch type {
        case "doc", "slides", "sheet", "design", "data", "whiteboard", "markdown", "text": return .docs
        case "html": return .pages
        case "code": return .code
        case "svg": return .images
        default: break
        }
        let ext = (filename as NSString).pathExtension.lowercased()
        if mime.hasPrefix("image/") || kind == "screenshot" { return .images }
        if mime.contains("html") || ext == "html" || ext == "htm" { return .pages }
        if kind == "patch" || ["swift", "js", "mjs", "ts", "tsx", "py", "go", "rs", "sh", "json", "yml", "yaml", "diff", "patch", "css"].contains(ext) { return .code }
        return .docs
    }

    /// "Doc", "Page", "Code", "Image", "PDF": the word under the title.
    var typeLabel: String {
        if let k = ArtifactKinds.label(type) { return k }
        if mime == "application/pdf" || filename.lowercased().hasSuffix(".pdf") { return "PDF" }
        switch category {
        case .images: return "Image"
        case .pages: return "Page"
        case .code: return "Code"
        default: return kind == "knowledge" ? "Knowledge" : "Doc"
        }
    }
}

/// One line of a doc's card: a heading (h), a paragraph (p) or a list item (li).
struct ArtifactPreviewLine: Equatable {
    var kind: String
    var text: String
}

enum Projects {
    static func list(_ rpc: RPCClient) async throws -> [HarnessProject] {
        #if DEBUG
        if Demo.isOn { return Demo.projects }
        #endif
        let v = try await rpc.http("GET", "api/project-memory/projects")
        return (v["projects"]?.array ?? []).compactMap(HarnessProject.init)
    }

    static func files(_ rpc: RPCClient, projectId: String? = nil) async throws -> [ProjectFile] {
        #if DEBUG
        if Demo.isOn { return Demo.projectFiles }
        #endif
        let v = try await rpc.http("GET", "api/project-memory/files", query: projectId.map { ["projectId": $0] } ?? [:])
        return (v["files"]?.array ?? []).compactMap(ProjectFile.init)
    }

    /// Creates a project with its own folder and workspace; returns it when the answer carries it.
    @discardableResult
    static func create(_ rpc: RPCClient, name: String, icon: String = "", repo: String = "") async throws -> HarnessProject? {
        var body: [String: JSONValue] = ["action": "project.new", "name": .string(name)]
        if !icon.isEmpty { body["icon"] = .string(icon) }
        if !repo.isEmpty { body["repo"] = .string(repo) }
        let v = try await rpc.http("POST", "api/project-memory/act", json: .object(body), headers: ["x-harness": "1"])
        return (v["project"]).flatMap(HarnessProject.init)
    }

    /// Links the project to a GitHub repository (owner/name; "" unlinks). Answers the project as saved.
    static func link(_ rpc: RPCClient, project: HarnessProject, repo: String) async throws -> HarnessProject? {
        try await update(rpc, project: project, ["repo": .string(repo)])
    }

    /// Saves some of a project's details (name, description, icon, color, instructions, repo).
    /// Answers the project as saved, with the list's counts kept.
    static func update(_ rpc: RPCClient, project: HarnessProject, _ fields: [String: JSONValue]) async throws -> HarnessProject? {
        #if DEBUG
        if Demo.isOn {
            var p = project
            if let v = fields["name"]?.string { p.name = v }
            if let v = fields["description"]?.string { p.description = v }
            if let v = fields["icon"]?.string { p.icon = v }
            if let v = fields["color"]?.string { p.color = v }
            if let v = fields["instructions"]?.string { p.instructions = v }
            if let v = fields["repo"]?.string { p.repo = v }
            p.revision += 1
            return p
        }
        #endif
        var body = fields
        body["action"] = .string("project.update")
        body["projectId"] = .string(project.id)
        body["revision"] = .number(Double(project.revision))
        let v = try await act(rpc, body)
        guard var saved = v["project"].flatMap(HarnessProject.init) else { return nil }
        // The act answers the project without the list's counts.
        saved.workspaceId = saved.workspaceId ?? project.workspaceId
        saved.chatCount = project.chatCount; saved.sessionCount = project.sessionCount; saved.fileCount = project.fileCount
        saved.lastActiveAt = project.lastActiveAt
        return saved
    }

    /// Pins the project to the top of the side menu, or takes it off. Not an edit: no revision.
    static func pin(_ rpc: RPCClient, projectId: String, pinned: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "project.pin", "projectId": .string(projectId), "pinned": .bool(pinned)])
    }

    /// Archives the project (out of the list and the side menu, unpinned), or brings it back.
    static func archive(_ rpc: RPCClient, projectId: String, archived: Bool) async throws -> HarnessProject? {
        #if DEBUG
        if Demo.isOn { return nil }
        #endif
        return try await act(rpc, ["action": "project.archive", "projectId": .string(projectId), "archived": .bool(archived)])["project"]
            .flatMap(HarnessProject.init)
    }

    /// Deletes the project, as the Claude app's Delete project: its instructions, files, memories,
    /// project chat, scheduled tasks and settings. `archiveChats` archives its chats and threads too
    /// (kept as ordinary chats otherwise); `deleteFolder` deletes the folder the harness made for it
    /// (only an owned one; it stays otherwise, and its chats are then archived with it).
    static func remove(_ rpc: RPCClient, project: HarnessProject, archiveChats: Bool = false, deleteFolder: Bool = false) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        var body: [String: JSONValue] = ["action": "project.remove", "projectId": .string(project.id), "revision": .number(Double(project.revision)),
                                         "chats": .string(archiveChats || deleteFolder ? "archive" : "keep")]
        if deleteFolder { body["folder"] = .bool(true) }
        _ = try await act(rpc, body)
    }

    /// The project as the list has it now (fresh revision and counts), or nil when it is gone.
    static func fresh(_ rpc: RPCClient, projectId: String) async throws -> HarnessProject? {
        try await list(rpc).first { $0.id == projectId }
    }

    /// Links a session started from the project in a folder of its own (a sandbox): the project's
    /// page lists it and the session gets the project's instructions, files and memories.
    static func linkSession(_ rpc: RPCClient, projectId: String, sessionId: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "session.link", "projectId": .string(projectId), "sessionId": .string(sessionId)])
    }

    /// Adds a file to the project (at most 8 MiB); a file of the same name becomes its new version.
    static func upload(_ rpc: RPCClient, projectId: String, name: String, mime: String, data: Data) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        let file: [String: JSONValue] = ["name": .string(name), "mime": .string(mime), "data": .string(data.base64EncodedString())]
        _ = try await act(rpc, ["action": "knowledge.upload", "projectId": .string(projectId), "file": .object(file)], timeout: 120)
    }

    /// Whether the project's chats read this file.
    static func setInContext(_ rpc: RPCClient, file: ProjectFile, _ on: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "knowledge.context", "projectId": .string(file.projectId), "id": .string(file.id),
                                "revision": .number(Double(file.revision)), "inContext": .bool(on)])
    }

    static func removeFile(_ rpc: RPCClient, file: ProjectFile) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "artifact.remove", "projectId": .string(file.projectId), "id": .string(file.id),
                                "revision": .number(Double(file.revision))])
    }

    private static func act(_ rpc: RPCClient, _ body: [String: JSONValue], timeout: TimeInterval? = nil) async throws -> JSONValue {
        try await rpc.http("POST", "api/project-memory/act", json: .object(body), headers: ["x-harness": "1"], timeout: timeout)
    }

    /// The tile colours the server accepts (project-memory PROJECT_COLORS).
    static let colors = ["#e8edff", "#fff1e0", "#fde8ef", "#e3f6ee", "#f1e8ff", "#e6f4fb", "#fdf6d8", "#eceef1"]
}

extension HarnessProject {
    /// The Projects page's sort, as the Claude app's.
    enum Sort: String, CaseIterable, Identifiable {
        case recent = "Recent activity", name = "Name"
        var id: String { rawValue }
    }

    /// The projects whose name or description matches `query`, in `sort` order.
    static func filtered(_ list: [HarnessProject], query: String, sort: Sort) -> [HarnessProject] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let found = q.isEmpty ? list : list.filter {
            $0.name.localizedCaseInsensitiveContains(q) || $0.description.localizedCaseInsensitiveContains(q)
        }
        switch sort {
        case .recent: return found.sorted { ($0.lastActiveAt ?? .distantPast) > ($1.lastActiveAt ?? .distantPast) }
        case .name: return found.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }
}

extension ProjectFile {
    /// The files of `category` (every file for All) whose title or project matches `query`.
    static func filtered(_ files: [ProjectFile], category: Category, query: String) -> [ProjectFile] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return files.filter { f in
            (category == .all || f.category == category) &&
                (q.isEmpty || f.title.localizedCaseInsensitiveContains(q) || f.projectName.localizedCaseInsensitiveContains(q))
        }
    }
}

/// The projects as the side menu needs them, shared by the iPhone drawer, the iPad and Mac
/// sidebars and the Projects screens: which are pinned, and which project each session is in
/// (so a pinned project's code sessions stay inside it, out of Recents). A drawer's tap on a pinned
/// project sets `openRequest`; the Projects screen opens that project and clears it.
@MainActor @Observable
final class ProjectIndex {
    static let shared = ProjectIndex()
    private(set) var projects: [HarnessProject] = []
    /// Session id to project id.
    private(set) var projectOf: [String: String] = [:]
    /// A project the side menu asked to open.
    var openRequest: String?
    /// With `openRequest`: the thread to open inside it (ProjectRouting); nil opens the project chat.
    var openThread: String?
    private var loadedAt: Date?
    /// Threads waiting on the person, by project (api/project-threads/summary): the menu's dot.
    private(set) var waiting: [String: Int] = [:]

    /// Pinned projects, in the order they were pinned.
    var pinned: [HarnessProject] {
        projects.filter { $0.pinnedAt != nil }.sorted { ($0.pinnedAt ?? .distantPast) < ($1.pinnedAt ?? .distantPast) }
    }

    /// A session of a pinned project: the menu leaves it out, since the project's row leads to it.
    /// Sessions of a project that is not pinned stay in Recents, so none goes out of reach.
    func isInPinnedProject(_ sessionId: String) -> Bool {
        guard let id = projectOf[sessionId] else { return false }
        return isPinned(id)
    }

    /// Reads the list again; `force` skips the few seconds a fresh list is kept.
    func load(_ store: HarnessStore, force: Bool = false) async {
        // No Projects plugin for this person: nothing pinned, nothing to ask.
        guard FeatureAvailability.shared.offers(.projects) else {
            if !projects.isEmpty { apply([]) }
            if !waiting.isEmpty { waiting = [:] }
            return
        }
        if !force, let at = loadedAt, Date().timeIntervalSince(at) < 5 { return }
        loadedAt = Date()
        let list: [HarnessProject]
        do { list = try await Projects.list(store.rpc) } catch {
            if FeatureAvailability.shared.note(error, for: .projects) { apply([]) }
            return
        }
        apply(list)
        await loadWaiting(store)
    }

    /// Reads which projects have a thread waiting on the person (the menu polls it).
    func loadWaiting(_ store: HarnessStore) async {
        guard FeatureAvailability.shared.offers(.projects),
              let s = try? await ProjectThreads.summary(store.rpc) else { return }
        let next = s.projects.compactMapValues { $0.counts.blocked > 0 ? $0.counts.blocked : nil }
        if next != waiting { waiting = next }
    }

    /// A fresher count of one project (its own page read it): the menu follows at once.
    func noteWaiting(_ projectId: String, _ n: Int) {
        if (waiting[projectId] ?? 0) == n { return }
        if n > 0 { waiting[projectId] = n } else { waiting.removeValue(forKey: projectId) }
    }

    /// A list another screen just read (the Projects tab): the menu follows it.
    func apply(_ list: [HarnessProject]) {
        projects = list
        var map: [String: String] = [:]
        for p in list { for id in p.sessionIds { map[id] = p.id } }
        projectOf = map
    }

    func setPinned(_ project: HarnessProject, _ on: Bool, store: HarnessStore) async {
        // At once in the menu, then as the server keeps it.
        if let i = projects.firstIndex(where: { $0.id == project.id }) { projects[i].pinnedAt = on ? Date() : nil }
        do { try await Projects.pin(store.rpc, projectId: project.id, pinned: on) }
        catch { store.report(error) }
        await load(store, force: true)
    }

    func isPinned(_ id: String) -> Bool { projects.first { $0.id == id }?.pinnedAt != nil }
}
