import Foundation

/// Projects (the project-memory bundle): a name, an emoji, instructions and
/// knowledge files, with its own folder and workspace. A new chat in a project
/// is a session started in its workspace.
struct HarnessProject: Identifiable, Equatable, Codable {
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
        case "html", "react": return .pages
        case "code": return .code
        case "svg", "mermaid": return .images
        default: break
        }
        switch mime {
        case "text/jsx": return .pages
        case "text/vnd.mermaid": return .images
        default: break
        }
        let ext = (filename as NSString).pathExtension.lowercased()
        if mime.hasPrefix("image/") || kind == "screenshot" { return .images }
        if mime.contains("html") || ext == "html" || ext == "htm" { return .pages }
        if kind == "patch" || ["swift", "js", "mjs", "ts", "tsx", "py", "go", "rs", "sh", "json", "yml", "yaml", "diff", "patch", "css"].contains(ext) { return .code }
        return .docs
    }

    /// "Doc", "Page", "Component", "Diagram", "Code", "Image", "PDF": the word under the title.
    var typeLabel: String {
        if let k = ArtifactKinds.label(type) { return k }
        // A React component and a Mermaid diagram say so (the web's Component and Diagram).
        let plain = type.isEmpty ? ArtifactKinds.plainType(mime: mime) ?? "" : type
        if plain == "react" || plain == "mermaid", let k = ArtifactKinds.plainLabel(plain) { return k }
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
        guard let rows = v["projects"]?.array else { throw HarnessError.badResponse("project list") }
        return rows.compactMap(HarnessProject.init)
    }

    static func files(_ rpc: RPCClient, projectId: String? = nil) async throws -> [ProjectFile] {
        #if DEBUG
        if Demo.isOn { return Demo.projectFiles }
        #endif
        let v = try await rpc.http("GET", "api/project-memory/files", query: projectId.map { ["projectId": $0] } ?? [:])
        guard let rows = v["files"]?.array else { throw HarnessError.badResponse("project files") }
        return rows.compactMap(ProjectFile.init)
    }

    /// Creates a project with its own folder and workspace; returns it when the answer carries it.
    @discardableResult
    static func create(_ rpc: RPCClient, name: String, icon: String = "", repo: String = "") async throws -> HarnessProject? {
        var body: [String: JSONValue] = ["action": "project.new", "name": .string(name)]
        if !icon.isEmpty { body["icon"] = .string(icon) }
        if !repo.isEmpty { body["repo"] = .string(repo) }
        let v = try await act(rpc, body)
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

    @MainActor @discardableResult
    static func act(_ rpc: RPCClient, _ body: [String: JSONValue], timeout: TimeInterval? = nil) async throws -> JSONValue {
        let index = rpc.projectIndex
        let generation = index.generation
        let response = try await rpc.http("POST", "api/project-memory/act", json: .object(body), headers: ["x-harness": "1"], timeout: timeout)
        guard generation == index.generation else { throw CancellationError() }
        index.changed(body, response: response)
        return response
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
    private let list = ProjectRead<[HarnessProject]>(seconds: 30)
    private let summary = ProjectRead<ProjectThreadsSummary>(seconds: 15)
    private let disk: ProjectListDisk
    private var preview: [HarnessProject]?
    private(set) var unavailable: String?
    private(set) var loadError: String?
    private(set) var generation = UUID()
    @ObservationIgnored private var scope: String?
    @ObservationIgnored private var contents: [String: ProjectContent] = [:]
    @ObservationIgnored private var recent: [String] = []
    @ObservationIgnored private var prefetch: Task<Void, Never>?
    let threadCards = ProjectThreadsCache()
    private(set) var tree = ProjectThreadTree()

    init(disk: ProjectListDisk = ProjectListDisk()) { self.disk = disk }

    var projects: [HarnessProject] { list.value ?? preview ?? [] }
    var hasList: Bool { list.value != nil || preview != nil }
    var isPreview: Bool { list.value == nil && preview != nil }
    var hasFreshList: Bool { list.isFresh }

    /// Session id to project id.
    private(set) var projectOf: [String: String] = [:]
    /// A project the side menu asked to open.
    var openRequest: String?
    /// With `openRequest`: the thread to open inside it (ProjectRouting); nil opens the project chat.
    var openThread: String?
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

    /// No disk reads before the signed-in account has been confirmed.
    func identify(server: URL, login: String) async {
        guard !login.isEmpty else { return }
        let key = FeatureAvailability.key(base: server, login: login)
        guard scope != key else { return }
        if scope != nil { reset() }
        scope = key
        let token = generation
        let saved = await disk.read(scope: key)
        guard token == generation, scope == key else { return }
        if recent.isEmpty { recent = saved?.recent ?? [] }
        if list.value == nil { preview = saved?.rows }
        else { persist() }
    }

    func reset() {
        generation = UUID()
        if scope != nil { disk.write(nil) }
        scope = nil
        prefetch?.cancel()
        prefetch = nil
        list.invalidate()
        summary.invalidate()
        preview = nil
        unavailable = nil
        loadError = nil
        for cache in contents.values { cache.invalidate() }
        contents = [:]
        recent = []
        waiting = [:]
        projectOf = [:]
        threadCards.clear()
        tree = ProjectThreadTree()
        openRequest = nil
        openThread = nil
    }

    private func persist() {
        guard let scope, let rows = list.value else { return }
        disk.write(ProjectListSnapshot(scope: scope, rows: rows, recent: recent))
    }

    /// The list and the two sidebars observe the same completed read. A stale
    /// value stays on screen even when the next network request fails.
    func load(_ store: HarnessStore, force: Bool = false) async {
        guard store.auth.state == .signedIn || Demo.isOn else { return }
        guard FeatureAvailability.shared.offers(.projects) else {
            if hasList { reset() }
            return
        }
        let token = generation
        do {
            try await refresh(force: force) { try await Projects.list(store.rpc) }
        } catch is CancellationError {
            return
        } catch {
            guard token == generation else { return }
            if FeatureAvailability.shared.note(error, for: .projects) {
                reset()
                unavailable = "Install the Projects plugin to get projects."
            } else if case HarnessError.remote("http-404", _) = error {
                reset()
                unavailable = "Update the server to get projects with knowledge."
            } else {
                loadError = error.localizedDescription
                if force { store.report(error) }
            }
        }
    }

    func refresh(force: Bool = false, fetch: @escaping @MainActor () async throws -> [HarnessProject]) async throws {
        try await list.load(force: force, fetch: fetch) { [self] rows in
            unavailable = nil
            loadError = nil
            preview = nil
            let ids = Set(rows.map(\.id))
            for id in contents.keys where !ids.contains(id) { contents.removeValue(forKey: id)?.invalidate() }
            recent.removeAll { !ids.contains($0) }
            apply(rows)
            persist()
        }
    }

    /// Only full records may be used for navigation and editing.
    func project(_ id: String) -> HarnessProject? {
        list.value?.first { $0.id == id }
    }

    func resolve(_ id: String, store: HarnessStore) async -> HarnessProject? {
        if let cached = project(id) { return cached }
        let token = generation
        await load(store, force: true)
        guard token == generation else { return nil }
        return project(id)
    }

    func toggleArchive(_ project: HarnessProject, store: HarnessStore) async {
        do {
            guard let current = await resolve(project.id, store: store) else { return }
            _ = try await Projects.archive(store.rpc, projectId: current.id, archived: current.archivedAt == nil)
            await load(store, force: true)
        } catch { store.report(error) }
    }

    func content(_ id: String) -> ProjectContent {
        if let existing = contents[id] { return existing }
        let cache = ProjectContent(id: id)
        contents[id] = cache
        return cache
    }

    func visited(_ id: String) {
        guard recent.first != id else { return }
        recent.removeAll { $0 == id }
        recent.insert(id, at: 0)
        if recent.count > 6 {
            contents.removeValue(forKey: recent.removeLast())?.invalidate()
        }
        persist()
    }

    /// One quiet period after loading the sidebar, warm at most two recent
    /// projects. These are GETs only. Opening a chat can create a session.
    func warmRecent(_ store: HarnessStore) {
        guard !Demo.isOn, prefetch == nil, !recent.isEmpty, hasList else { return }
        prefetch = Task(priority: .utility) { [weak self, weak store] in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let self, let store else { return }
            defer { if !Task.isCancelled { self.prefetch = nil } }
            for id in self.recent.prefix(2) {
                guard !Task.isCancelled, store.auth.state == .signedIn, store.running.isEmpty,
                      FeatureAvailability.shared.offers(.projects) else { return }
                guard self.projects.contains(where: { $0.id == id && $0.archivedAt == nil }) else { continue }
                let cache = self.content(id)
                await cache.load(store.rpc)
                guard !Task.isCancelled, self.contents[id] === cache else { return }
                try? await cache.loadThreads(store.rpc)
            }
        }
    }

    /// Patch successful writes immediately. Revalidate the counts and session
    /// membership on the next read. A response started before this edit loses.
    func changed(_ body: [String: JSONValue], response: JSONValue) {
        let action = body["action"]?.string
        let saved = response["project"].flatMap(HarnessProject.init)
        let id = body["projectId"]?.string ?? saved?.id
        if let id {
            if action == "project.remove" {
                contents.removeValue(forKey: id)?.invalidate()
                recent.removeAll { $0 == id }
                summary.invalidate()
                waiting[id] = nil
            } else if action != "project.pin" {
                contents[id]?.markStale()
            }
        }
        guard var rows = list.value else {
            list.invalidate()
            preview = nil
            if scope != nil { disk.write(nil) }
            return
        }
        if let id, let i = rows.firstIndex(where: { $0.id == id }) {
            switch action {
            case "project.remove":
                rows.remove(at: i)
            case "project.pin":
                rows[i].pinnedAt = body["pinned"]?.bool == true ? Date() : nil
            case "project.archive":
                rows[i].archivedAt = body["archived"]?.bool == true ? (saved?.archivedAt ?? Date()) : nil
                if rows[i].archivedAt != nil { rows[i].pinnedAt = nil }
                if let saved { rows[i].revision = saved.revision }
            case "project.update":
                if var p = saved {
                    p.workspaceId = p.workspaceId ?? rows[i].workspaceId
                    p.sessionIds = rows[i].sessionIds
                    p.chatCount = rows[i].chatCount
                    p.sessionCount = rows[i].sessionCount
                    p.fileCount = rows[i].fileCount
                    p.lastActiveAt = rows[i].lastActiveAt
                    rows[i] = p
                }
            default: break
            }
        } else if action == "project.new", var project = saved {
            project.workspaceId = response["workspaceId"]?.string ?? project.workspaceId
            rows.append(project)
        }
        list.invalidate(keeping: rows)
        apply(rows)
        persist()
    }

    /// Reads which projects have a thread waiting on the person (the menu polls it).
    func loadWaiting(_ store: HarnessStore) async {
        guard !Demo.isOn, store.auth.state == .signedIn, FeatureAvailability.shared.offers(.projects) else { return }
        try? await summary.load {
            try await ProjectThreads.summary(store.rpc)
        } onSuccess: { [self] latest in
            let next = latest.projects.compactMapValues { $0.counts.blocked > 0 ? $0.counts.blocked : nil }
            if next != waiting { waiting = next }
        }
    }

    /// A fresher count of one project (its own page read it): the menu follows at once.
    func noteWaiting(_ projectId: String, _ n: Int) {
        if (waiting[projectId] ?? 0) == n { return }
        if n > 0 { waiting[projectId] = n } else { waiting.removeValue(forKey: projectId) }
    }

    private func apply(_ list: [HarnessProject]) {
        var map: [String: String] = [:]
        for p in list { for id in p.sessionIds { map[id] = p.id } }
        projectOf = map
    }

    func setPinned(_ project: HarnessProject, _ on: Bool, store: HarnessStore) async {
        guard await resolve(project.id, store: store) != nil else { return }
        let previous = projects
        var edited = previous
        if let i = edited.firstIndex(where: { $0.id == project.id }) { edited[i].pinnedAt = on ? Date() : nil }
        list.invalidate(keeping: edited)
        let token = generation
        do { try await Projects.pin(store.rpc, projectId: project.id, pinned: on) }
        catch {
            guard token == generation else { return }
            if projects == edited { list.invalidate(keeping: previous) }
            store.report(error)
        }
        guard token == generation else { return }
        await load(store, force: true)
    }

    func isPinned(_ id: String) -> Bool { projects.first { $0.id == id }?.pinnedAt != nil }
}
