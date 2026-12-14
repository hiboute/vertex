import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// Projects and Artifacts as Mac pages, as the Claude desktop app's: a grid of
/// project cards with search and New project, a project's page (its chats, code
/// sessions and files, and a New chat box), and every project file by type.
/// Same data as the iPhone's tabs (Projects.swift); the shared pieces are in
/// ProjectViews.swift.

// MARK: - Projects

struct MacProjectsView: View {
    /// Start a chat in this project: MacRootView shows the new chat screen with its chip.
    var newChat: (HarnessProject) -> Void
    var newCode: (ProjectCodeStart) -> Void = { _ in }

    @Environment(HarnessStore.self) private var store
    private var index: ProjectIndex { store.projectIndex }
    private var projects: [HarnessProject] { index.projects }
    private var unavailable: String? { index.unavailable }
    @State private var openingId: String?
    @State private var query = ""
    @State private var sort: HarnessProject.Sort = .recent
    @State private var naming = false
    @State private var newName = ""
    /// The project whose page shows instead of the grid.
    @State private var opened: HarnessProject?

    /// Archived projects (project settings) are listed only when asked for.
    @State private var showArchived = false
    /// The project whose Delete project sheet is open (a card's menu).
    @State private var deleting: HarnessProject?
    private var archivedCount: Int { projects.filter { $0.archivedAt != nil }.count }
    private var shown: [HarnessProject] {
        HarnessProject.filtered(projects.filter { ($0.archivedAt != nil) == showArchived }, query: query, sort: sort)
    }

    var body: some View {
        Group {
            if let p = opened {
                MacProjectDetail(project: p, content: index.content(p.id), back: { opened = nil; Task { await load() } }, newChat: { newChat(p) }, newCode: newCode)
                    .id(p.id)
            } else {
                grid
            }
        }
        .task { await load() }
        .sheet(item: $deleting) { p in
            DeleteProjectSheet(projectId: p.id) { _ in }
        }
        // A pinned project clicked in the sidebar: its page, as a click on its card here.
        .task(id: index.openRequest) { await openRequested() }
        .alert("New project", isPresented: $naming) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) {}
            Button("Create") { Task { await create() } }
                .disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty)
        } message: {
            Text("A project keeps instructions, files and chats together.")
        }
    }

    private var grid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 14)], alignment: .leading, spacing: 14) {
                ForEach(shown) { p in
                    MacProjectCard(project: p) { Task { await open(p.id) } }
                        .accessibilityIdentifier("projects.card.\(p.name)")
                        .contextMenu {
                            let pinned = index.isPinned(p.id)
                            Button(pinned ? "Unpin from the sidebar" : "Pin to the sidebar") {
                                Task { await index.setPinned(p, !pinned, store: store) }
                            }
                            Button(p.archivedAt == nil ? "Archive" : "Unarchive") {
                                Task { await index.toggleArchive(p, store: store) }
                            }
                            Divider()
                            Button("Delete project…", role: .destructive) { deleting = p }
                        }
                }
            }
            .padding(.top, 8).padding(.bottom, archivedCount > 0 || showArchived ? 8 : 28)
            .macPageRail()
            if archivedCount > 0 || showArchived {
                Button(showArchived ? "Back to projects" : "Archived (\(archivedCount))") { showArchived.toggle() }
                    .buttonStyle(.link)
                    .padding(.bottom, 28)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .macPageRail()
                    .accessibilityIdentifier("projects.archived")
            }
        }
        .background(Theme.bg)
        .overlay { emptyState }
        .overlay { if openingId != nil { ProgressView() } }
        .macPageHeader("Projects", subtitle: "Instructions, files and chats kept together.",
                       search: $query, prompt: "Search projects") {
            Button { Task { await load(force: true) } } label: { Image(systemName: "arrow.clockwise") }
                .help("Refresh projects")
                .accessibilityLabel("Refresh projects")
            Menu {
                Picker("Sort by", selection: $sort) {
                    ForEach(HarnessProject.Sort.allCases) { s in Text(s.rawValue).tag(s) }
                }
                .pickerStyle(.inline)
            } label: { Label(sort.rawValue, systemImage: "arrow.up.arrow.down") }
            .menuStyle(.button).fixedSize()
            .help("Sort projects")
            .disabled(unavailable != nil)
            Button { newName = ""; naming = true } label: { Label("New project", systemImage: "plus") }
                .buttonStyle(.ds(.primary))
                .disabled(unavailable != nil)
                .accessibilityIdentifier("projects.new")
        }
    }

    @ViewBuilder private var emptyState: some View {
        if let unavailable {
            MacEmptyState(icon: "tray.full", title: "Projects are not on this server yet", message: unavailable) { EmptyView() }
        } else if !index.hasList {
            ProjectListPlaceholder(index: index) { await load(force: true) }
        } else if projects.isEmpty {
            MacEmptyState(icon: "tray.full", title: "No projects yet",
                          message: "A project keeps instructions, files and chats together. Chats started in it share its folder and knowledge.") {
                Button("New project") { newName = ""; naming = true }
                    .buttonStyle(.ds(.primary))
            }
        } else if shown.isEmpty {
            Text("No project matches \u{201C}\(query)\u{201D}").font(.ui(size: 13)).foregroundStyle(Theme.secondary)
        }
    }

    private func openRequested() async {
        guard let id = index.openRequest else { return }
        await open(id)
        if index.openRequest == id {
            index.openRequest = nil
            index.openThread = nil
        }
    }

    private func open(_ id: String) async {
        openingId = id
        let p = await index.resolve(id, store: store)
        guard openingId == id else { return }
        openingId = nil
        guard let p, !Task.isCancelled else { return }
        opened = p
    }

    private func load(force: Bool = false) async {
        await index.load(store, force: force)
    }

    private func create() async {
        let name = newName.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        do {
            let p = try await Projects.create(store.rpc, name: name)
            if let p { opened = projects.first { $0.id == p.id } ?? p }
            await load(force: true)
        } catch { store.report(error) }
    }
}

/// A project card: tile, name, description, counts and last activity.
private struct MacProjectCard: View {
    var project: HarnessProject
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                ProjectTile(project: project, size: 36)
                VStack(alignment: .leading, spacing: 3) {
                    Text(project.name).font(.ui(size: 14, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    // No placeholder when there is no description (the Claude app's cards); the two lines stay reserved.
                    Text(project.description)
                        .font(.ui(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(2, reservesSpace: true)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Text(footer).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            .padding(14)
            .frame(maxWidth: .infinity, minHeight: 150, alignment: .topLeading)
            .background(hovered ? Theme.selected.opacity(0.45) : Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(hovered ? Theme.borderStrong : Theme.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityLabel(project.name)
        .accessibilityValue(footer)
    }

    /// "12 chats · 4 files · Updated 3 days ago".
    private var footer: String {
        let ago = Ago.text(project.lastActiveAt)
        return [project.counts.isEmpty ? "Empty" : project.counts, ago.isEmpty ? "" : "Updated " + ago]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

// MARK: - A project's page

/// A project, as the Claude desktop app's: the project chat (its coordinator) in the middle,
/// and an inspector on the right (ProjectSidePanel) with its threads, its context (what it is,
/// instructions, files, memories, a New chat box, code, its chats and code sessions) and its
/// scheduled tasks. A thread opens inside the inspector; the project chat stays in the middle.
struct MacProjectDetail: View {
    /// Kept here: linking a repository changes it.
    @State var project: HarnessProject
    var back: () -> Void
    var newChat: () -> Void
    var newCode: (ProjectCodeStart) -> Void = { _ in }

    /// The project chat and the threads (ProjectThreads).
    @State private var threads: ProjectThreadsModel
    /// The thread open in the inspector.
    @State private var threadId: String?
    @State private var showInspector = false
    @State private var inspectorTab: ProjectPanelTab = .threads
    @State private var newThread = false
    /// Project settings (General, Memory, Environment, Usage, Advanced).
    @State private var settingsOpen = false
    @AppStorage(AppPrefs.projectChatDetails) private var chatDetails = false

    init(project: HarnessProject, content: ProjectContent, back: @escaping () -> Void, newChat: @escaping () -> Void,
         newCode: @escaping (ProjectCodeStart) -> Void = { _ in }) {
        _project = State(initialValue: project)
        self.back = back
        self.newChat = newChat
        self.newCode = newCode
        _threads = State(initialValue: ProjectThreadsModel(content: content))
    }

    @Environment(HarnessStore.self) private var store
    @Environment(\.macPageClose) private var pageClose
    private var files: [ProjectFile] { threads.content.files.value ?? [] }
    @State private var opening: String?
    @State private var viewing: ArtifactTarget?
    @State private var editing: Editing?
    @State private var importing = false
    @State private var confirmRemove = false
    @State private var removingFile: ProjectFile?
    @State private var error: String?

    enum Editing: String, Identifiable { case details, instructions, knowledge; var id: String { rawValue } }

    /// Sessions started from the project in a sandbox of their own (linked to it on the harness).
    private var linkedIds: [String] { threads.content.overview.value?.linkedIds ?? [] }

    /// The project's workspace's sessions and its linked ones, newest first (no blanks, subagents
    /// or archived ones).
    private var sessions: [SessionSummary] {
        var list: [SessionSummary] = []
        if let wid = project.workspaceId, let w = store.workspaces.first(where: { $0.id == wid }) { list = store.sessions(in: w) }
        let have = Set(list.map(\.id))
        let linked = linkedIds.compactMap { store.sessions[$0] }
            .filter { !have.contains($0.id) && !$0.isChild && !$0.blank && !store.archived.contains($0.id) }
        return (list + linked).sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }

    var body: some View {
        // Three columns, as the Claude desktop app's project: the app's sidebar stays; the
        // project chat in the middle; the threads (and an open thread), the context and the
        // scheduled tasks in the inspector on the right.
        GeometryReader { geometry in
            let compact = geometry.size.width < Self.inspectorWidth + 381
            VStack(spacing: 0) {
                header(compact: compact)
                HStack(spacing: 0) {
                    center
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    if !compact {
                        Rectangle().fill(Theme.hairline).frame(width: 1)
                        inspector.frame(width: Self.inspectorWidth).frame(maxHeight: .infinity)
                    }
                }
            }
            .onChange(of: compact) { _, value in if !value { showInspector = false } }
        }
        .background(Theme.bg)
        .sheet(isPresented: $showInspector) {
            VStack(spacing: 0) {
                HStack {
                    Text(project.name).font(Typo.bodyStrong).lineLimit(1)
                    Spacer()
                    Button("Done") { showInspector = false }.buttonStyle(.dsOutline)
                }.padding(12)
                inspector
            }
            .frame(width: Self.inspectorWidth, height: 480).background(Theme.bg)
        }
        .task(id: project.revision) {
            store.projectIndex.visited(project.id)
            await threads.content.load(store.rpc)
        }
        .onChange(of: store.projectIndex.project(project.id)) { _, current in
            if let current, current.revision > project.revision { project = current }
        }
        .artifactViewer($viewing)
        .sheet(item: $editing) { e in
            switch e {
            case .details: ProjectDetailsSheet(project: project) { project = $0 }.frame(minWidth: 420, minHeight: 480)
            case .instructions: ProjectInstructionsSheet(project: project) { project = $0 }.frame(minWidth: 520, minHeight: 420)
            case .knowledge: KnowledgeView(projectId: project.id).frame(minWidth: 560, minHeight: 560)
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            Task {
                let failed = await ProjectFileActions.add(urls, projectId: project.id, rpc: store.rpc)
                error = failed.isEmpty ? nil : failed
                await threads.content.load(store.rpc, force: true)
            }
        }
        .sheet(isPresented: $confirmRemove) {
            DeleteProjectSheet(project: project) { _ in back() }
        }
        .confirmationDialog("Remove \(removingFile?.title ?? "this file")?",
                            isPresented: Binding(get: { removingFile != nil }, set: { if !$0 { removingFile = nil } })) {
            Button("Remove", role: .destructive) {
                if let f = removingFile { Task { await fileAct { try await Projects.removeFile(store.rpc, file: f) } } }
            }
        }
        // The project chat and the threads (ProjectThreads), read every 5 s while the page shows.
        .task { await threads.openChat(store) }
        .task { await threads.poll(store) }
        .onChange(of: store.running) { _, _ in Task { await threads.load(store) } }
        .onChange(of: store.pending.count) { _, _ in Task { await threads.load(store) } }
        .onDisappear { threads.close() }
        .sheet(isPresented: $settingsOpen) {
            ProjectSettingsView(projectId: project.id) { saved in
                if let saved { project = saved } else { settingsOpen = false; back() }
            }
        }
        .sheet(isPresented: $newThread) {
            NewThreadSheet(projectId: project.id) { sid in
                inspectorTab = .threads
                openThread(sid)
                Task { await threads.load(store) }
            }
        }
        .environment(\.projectThreadNavigation, ProjectThreadNavigation(openThread: { openThread($0) }, openProjectChat: { closeThread() }))
    }

    static let inspectorWidth: CGFloat = ProjectPanelMetrics.width

    /// The project's sessions without its project chats and the threads they started: those are in
    /// the Threads tab beside them (the Code tab groups them the same way on the iPhone and iPad).
    private var ownSessions: [SessionSummary] {
        let rows = sessions.map { ProjectSessionRow(id: $0.id, title: $0.title ?? "", running: false, updatedAt: $0.updatedAt,
                                                    code: store.kind(of: $0) == .code, preset: $0.agentPreset) }
        let mine = Set(ProjectCodeGroups.make(sessions: rows, page: threads.page).mine.map(\.id))
        return sessions.filter { mine.contains($0.id) }
    }
    private var projectChats: [SessionSummary] { ownSessions.filter { store.kind(of: $0) == .chat } }
    private var projectCodeSessions: [SessionSummary] { ownSessions.filter { store.kind(of: $0) == .code } }

    /// The project chat; threads open in the inspector beside it.
    @ViewBuilder private var center: some View {
        if let c = threads.chat {
            ChatView(controller: c, openDrawer: {}, newSession: {},
                     composerPlaceholder: "Message the project", header: AnyView(EmptyView()), quiet: !chatDetails)
                .id(c.sessionId)
        } else if let u = threads.unavailable {
            EmptyState("Project chats are not on this server yet", systemImage: "bubble.left.and.bubble.right",
                                   description: Text(u))
        } else if let e = threads.chatError {
            EmptyState {
                Label("The project chat did not open", systemImage: "exclamationmark.bubble")
            } description: {
                Text(e)
            } actions: {
                Button("Try again") { Task { await threads.openChat(store) } }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var inspector: some View {
        ProjectSidePanel(model: threads, tab: $inspectorTab, threadId: $threadId, files: files, openingFile: opening,
                         openFile: open, newThread: { newThread = true }, openFull: { sid in pageClose?(); store.open(sid) }) {
            ProjectContextView(project: project, files: files, openFile: open,
                               editDetails: { editing = .details }, editInstructions: { editing = .instructions },
                               openMemories: { editing = .knowledge },
                               setInContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                               removeFile: { removingFile = $0 }, addFiles: { importing = true },
                               footer: AnyView(projectMore))
        }
    }

    /// Under the context: a New chat box, the repository and code sessions, the project's chats.
    private var projectMore: some View {
        VStack(alignment: .leading, spacing: 0) {
            newChatBox.padding(.top, 6)
            if let error {
                Text(error).font(.ui(size: 12)).foregroundStyle(Theme.danger).padding(.top, 6)
            }
            Text("Code").macSectionTitle()
            MacProjectCode(project: $project, newCode: newCode).padding(.top, 6)
            let chats = projectChats
            let code = projectCodeSessions
            let started = threads.page?.threads.filter { $0.startedByCoordinator || $0.scheduledTask != nil } ?? []
            if !started.isEmpty {
                Text("Project chat and threads").macSectionTitle()
                Button { inspectorTab = .threads; closeThread() } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "bubble.left.and.bubble.right").foregroundStyle(Theme.secondary).frame(width: 22)
                        Text(started.count == 1 ? "1 thread from the project chat" : "\(started.count) threads from the project chat")
                            .foregroundStyle(Theme.ink).lineLimit(1)
                        Spacer(minLength: 0)
                        let working = started.filter { $0.state == .working }.count
                        if working > 0 { RingSpinner(size: 11, color: Theme.brand); Text("\(working) working").foregroundStyle(Theme.secondary) }
                        Image(systemName: "chevron.right").font(.ui(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
                    }
                    .font(.ui(size: 13))
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                .padding(.top, 6)
                .help("Open the Threads tab")
                .accessibilityIdentifier("project.threadsGroup")
            }
            if !chats.isEmpty {
                Text("Chats").macSectionTitle()
                sessionList(chats).padding(.top, 6)
            }
            if !code.isEmpty {
                Text(started.isEmpty ? "Code sessions" : "Your code sessions").macSectionTitle()
                sessionList(code).padding(.top, 6)
            }
        }
    }

    /// Opens a thread inside the inspector, beside the project chat.
    private func openThread(_ sessionId: String) {
        // The project chat is the middle column itself.
        if sessionId == threads.chat?.sessionId { closeThread(); return }
        inspectorTab = .threads
        withAnimation(Motion.standard) { threadId = sessionId }
    }

    private func closeThread() {
        withAnimation(Motion.standard) { threadId = nil }
    }

    private func header(compact: Bool) -> some View {
        HStack(spacing: 6) {
            Button(action: back) {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.left").font(.ui(size: 11, weight: .semibold))
                    Text("Projects")
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Theme.secondary)
            .keyboardShortcut("[", modifiers: .command)
            .help("All projects (⌘[)")
            .accessibilityIdentifier("project.back")
            Image(systemName: "chevron.right").font(.ui(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
            Text(project.name).foregroundStyle(Theme.ink).lineLimit(1)
            Spacer(minLength: 0)
            if threads.counts.working > 0 || threads.counts.blocked > 0 {
                HStack(spacing: 4) {
                    if threads.counts.blocked > 0 { ThreadStateIcon(state: .blocked, size: 11) } else { RingSpinner(size: 11, color: Theme.brand) }
                    Text(threads.counts.pillText ?? "").foregroundStyle(Theme.secondary)
                }
                .help("Threads")
            }
            if compact {
                Button { showInspector = true } label: { Image(systemName: "sidebar.right") }
                    .buttonStyle(.borderless).accessibilityLabel("Project threads and context")
                    .help("Project threads and context")
            }
            Button { settingsOpen = true } label: { Image(systemName: "gearshape") }
                .buttonStyle(.borderless)
                .help("Project settings")
                .accessibilityIdentifier("project.settings")
            Menu {
                Button("Project settings…") { settingsOpen = true }
                Divider()
                Button("Edit details…") { editing = .details }
                Button("Edit instructions…") { editing = .instructions }
                Button("Memories…") { editing = .knowledge }
                Button("Add files…") { importing = true }
                let pinned = store.projectIndex.isPinned(project.id)
                Button(pinned ? "Unpin from the sidebar" : "Pin to the sidebar") {
                    Task { await store.projectIndex.setPinned(project, !pinned, store: store) }
                }
                Divider()
                Toggle("Show activity and stats", isOn: $chatDetails)
                Divider()
                Button("Delete project…", role: .destructive) { confirmRemove = true }
            } label: { Image(systemName: "ellipsis.circle") }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .help("Project options")
            .accessibilityIdentifier("project.menu")
        }
        .font(.ui(size: 13))
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.bg)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
    }

    /// A composer-like box, as the Claude app's project page: it opens the new chat screen in this project.
    private var newChatBox: some View {
        Button(action: newChat) {
            HStack(spacing: 10) {
                Text("New chat in \(project.name)").font(.ui(size: 14)).foregroundStyle(Theme.tertiary).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "arrow.up").font(.ui(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.onAccent)
                    .frame(width: 28, height: 28)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            .padding(.leading, 14).padding(.trailing, 10)
            .frame(height: 52)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Start a chat in this project")
        .accessibilityLabel("New chat in this project")
        .accessibilityIdentifier("project.newChat")
    }

    private func sessionList(_ list: [SessionSummary]) -> some View {
        VStack(spacing: 0) {
            ForEach(list) { s in
                MacProjectSessionRow(session: s, chat: store.kind(of: s) == .chat, running: store.running.contains(s.id)) {
                    // Leave the page first: opening the session already shown would not close it.
                    pageClose?()
                    store.open(s.id)
                }
                if s.id != list.last?.id { Divider().padding(.leading, 40) }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    private func fileAct(_ run: () async throws -> Void) async {
        do { try await run(); error = nil } catch { self.error = error.localizedDescription }
        await threads.content.load(store.rpc, force: true)
    }

    /// Opens the file in the artifact viewer, as the Claude app does.
    private func open(_ f: ProjectFile) {
        viewing = ArtifactTarget(id: f.id)
    }
}

/// A chat or code session of a project: icon, title, spinner while running, age.
/// The project's repository and New code session, on the Mac (ProjectCodeSection on iOS).
private struct MacProjectCode: View {
    @Binding var project: HarnessProject
    var newCode: (ProjectCodeStart) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var picking = false
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: project.isRepository ? "folder" : "book.closed").foregroundStyle(Theme.secondary).frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(project.isRepository ? "A repository's folder" : (project.repo.isEmpty ? "No repository linked" : project.repo))
                        .font(.ui(size: 13)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(project.isRepository ? "Its code sessions start in that folder."
                         : project.repo.isEmpty ? "Link a GitHub repository to start code sessions from it, each in a Coder workspace named after it."
                         : "Code sessions start from it in a Coder workspace of their own, named after it.")
                        .font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            // Under the text: the page's right column is narrow.
            HStack(spacing: 8) {
                if !project.isRepository {
                    Button(project.repo.isEmpty ? "Link…" : "Change…") { picking = true }
                        .buttonStyle(.bordered).disabled(saving)
                        .accessibilityIdentifier("project.repo")
                    if saving { ProgressView().controlSize(.small) }
                }
                if let start = ProjectCodeStart(project) {
                    Button("New code session") { newCode(start) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("project.newCode")
                }
            }
            .padding(.leading, 26)
            if let error { Text(error).font(.ui(size: 12)).foregroundStyle(Theme.danger) }
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .sheet(isPresented: $picking) {
            RepoLinkSheet(current: project.repo) { repo in
                picking = false
                Task { await link(repo) }
            }
        }
    }

    private func link(_ repo: String) async {
        guard repo != project.repo else { return }
        saving = true
        defer { saving = false }
        do {
            if let saved = try await Projects.link(store.rpc, project: project, repo: repo) { project = saved }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct MacProjectSessionRow: View {
    var session: SessionSummary
    var chat: Bool
    var running: Bool
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: chat ? "bubble.left" : "chevron.left.forwardslash.chevron.right")
                    .font(.ui(size: 12)).foregroundStyle(Theme.secondary).frame(width: 18)
                Text(session.displayTitle).font(.ui(size: 13)).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer(minLength: 8)
                if running { ProgressView().controlSize(.mini) }
                Text(Ago.text(session.updatedAt)).font(.ui(size: 11)).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(hovered ? Theme.selected.opacity(0.55) : Color.clear, in: Rectangle())
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityValue(running ? "running" : "")
    }
}

// MARK: - Artifacts

/// The Artifacts page, as the Claude desktop app's: All / Yours / Shared, the type filter, search,
/// grid or list, "Make something new", and cards with a picture, the title, the kind and when.
struct MacArtifactsView: View {
    @Environment(HarnessStore.self) private var store
    @State private var files: [ProjectFile] = []
    @State private var loaded = false
    @State private var unavailable: String?
    @State private var scope: ArtifactScope = .all
    @State private var category: ProjectFile.Category = .all
    @State private var query = ""
    @State private var viewing: ArtifactTarget?
    @State private var making: String?
    @State private var showSystems = false
    @AppStorage("artifacts.list") private var rows = false

    /// As in Claude: what the agent made, not the files the person uploaded (those stay in the project's Files).
    private var shown: [ProjectFile] { ArtifactLibrary.shown(files, scope: scope, category: category, query: query) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                ArtifactMakeRow(busy: making, tile: 72) { make($0) }
                if rows {
                    LazyVStack(spacing: 0) {
                        ForEach(shown) { f in
                            Button { open(f) } label: { ArtifactGalleryRow(file: f) }
                                .buttonStyle(.plain)
                                .contextMenu { fileMenu(f) }
                                .accessibilityIdentifier("artifacts.card.\(f.filename)")
                            Divider()
                        }
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 16)], alignment: .leading, spacing: 16) {
                        ForEach(shown) { f in
                            Button { open(f) } label: { ArtifactGalleryCard(file: f, height: 120) }
                                .buttonStyle(.plain)
                                .contextMenu { fileMenu(f) }
                                .help(f.filename.isEmpty ? f.title : f.filename)
                                .accessibilityIdentifier("artifacts.card.\(f.filename)")
                        }
                    }
                }
            }
            .padding(.top, 8).padding(.bottom, 28)
            .macPageRail()
        }
        .background(Theme.bg)
        .safeAreaInset(edge: .top, spacing: 0) {
            let categories = Segmented(options: ProjectFile.Category.allCases.map { ($0.rawValue, $0.rawValue) },
                                       selection: Binding(get: { category.rawValue },
                                                          set: { category = ProjectFile.Category(rawValue: $0) ?? .all }))
                .accessibilityIdentifier("artifacts.filter")
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) {
                    ArtifactScopeTabs(scope: $scope)
                    Spacer(minLength: 12)
                    categories.fixedSize()
                }
                VStack(alignment: .leading, spacing: 10) {
                    ArtifactScopeTabs(scope: $scope)
                    categories
                }
            }
            .padding(.horizontal, Space.l).padding(.vertical, Space.s)
            .macFilterRow()
            .background(Theme.bg)
        }
        .overlay { emptyState }
        .macPageHeader("Artifacts", subtitle: "Docs, pages, code and more, made by you and the agent.",
                       search: $query, prompt: "Search artifacts") {
            Button { rows.toggle() } label: { Label(rows ? "Grid" : "List", systemImage: rows ? "square.grid.2x2" : "list.bullet") }
                .help(rows ? "Show as grid" : "Show as list")
            Menu {
                ForEach(ArtifactKinds.makeable, id: \.self) { type in
                    Button(ArtifactKinds.label(type) ?? type, systemImage: ArtifactKinds.symbol(type) ?? "doc") { make(type) }
                }
            } label: { Label("New", systemImage: "plus") }
                .help("Make a new artifact")
            Button { showSystems = true } label: { Label("Design systems", systemImage: "paintpalette") }
                .help("Colours, type and components your artifacts follow")
                .accessibilityIdentifier("artifacts.designSystems")
            Button { Task { await load() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                .help("Load the artifacts again")
        }
        .task {
            await load()
            // Screenshots: open one artifact at launch (`-HarnessDemoArtifact f6`).
            if Demo.isOn, viewing == nil, let id = UserDefaults.standard.string(forKey: "HarnessDemoArtifact") { viewing = ArtifactTarget(id: id) }
        }
        .artifactViewer($viewing)
        .onChange(of: viewing) { _, now in if now == nil { Task { await load() } } }
        .sheet(isPresented: $showSystems) { DesignSystemsListView().frame(minWidth: 760, minHeight: 560) }
    }

    @ViewBuilder private var emptyState: some View {
        if let unavailable {
            MacEmptyState(icon: "square.on.square", title: "Artifacts are not on this server yet", message: unavailable) { EmptyView() }
        } else if !loaded {
            ProgressView()
        } else if shown.isEmpty {
            MacEmptyState(icon: "square.on.square", title: files.isEmpty ? "No artifacts yet" : "Nothing here",
                          message: files.isEmpty ? "Make a doc above, or ask a chat for a page, a deck or a sheet." : "No artifact matches this tab, filter or search.") { EmptyView() }
                .padding(.top, 120)
        }
    }

    @ViewBuilder private func fileMenu(_ f: ProjectFile) -> some View {
        Button("Open") { open(f) }
        Button("Show in Finder") { Task { await MacArtifacts.reveal(f, store: store) } }
    }

    private func load() async {
        do { files = try await ArtifactLibrary.list(store.rpc); unavailable = nil }
        catch let e as HarnessError where FeatureAvailability.isRouteMissing(e) {
            // No Artifacts plugin for this person (any more): the tab or page goes away.
            FeatureAvailability.shared.noteMissing(.artifacts)
            unavailable = "Install the Artifacts plugin to get artifacts."
        }
        catch HarnessError.remote(let code, _) where code == "http-404" { unavailable = "Update the server to get artifacts." }
        catch { store.report(error) }
        loaded = true
    }

    /// Opens the artifact in the viewer (an editable kind in its editor), as the Claude app does.
    private func open(_ f: ProjectFile) {
        viewing = ArtifactTarget(id: f.id)
    }

    /// A new, empty artifact of a kind, opened in its editor.
    private func make(_ type: String) {
        guard making == nil else { return }
        making = type
        Task {
            do {
                let id = try await ArtifactKinds.create(store.rpc, type: type)
                viewing = ArtifactTarget(id: id, type: type)
                await load()
            } catch {
                store.report(error)
            }
            making = nil
        }
    }
}

/// A file card for the Mac grids: its preview on top, title and type under it.
struct MacArtifactTile: View {
    var file: ProjectFile
    /// The project's name in the meta line (left out on the project's own page).
    var showProject = true
    var opening = false
    var action: () -> Void

    @Environment(HarnessStore.self) private var store
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                ArtifactThumbnail(file: file, fontSize: 7.5)
                    .frame(maxWidth: .infinity)
                    .frame(height: 112)
                    .clipped()
                    .overlay(alignment: .topTrailing) {
                        if opening { ProgressView().controlSize(.small).padding(8) }
                    }
                Rectangle().fill(Theme.hairline).frame(height: 1)
                VStack(alignment: .leading, spacing: 3) {
                    Text(file.title).font(.ui(size: 13, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(meta).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
                .padding(.horizontal, 12).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(hovered ? Theme.borderStrong : Theme.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .contextMenu {
            Button("Open") { action() }
            Button("Show in Finder") { Task { await MacArtifacts.reveal(file, store: store) } }
        }
        .help(file.filename.isEmpty ? file.title : file.filename)
        .accessibilityLabel(file.title)
        .accessibilityValue(meta)
    }

    /// "Doc · Infra · 3 hours ago".
    private var meta: String {
        [file.typeLabel, showProject ? file.projectName : "", Ago.text(file.updatedAt)]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// Opening a project file on the Mac: the latest version is downloaded
/// (ArtifactOpener, as the iPhone), then opened in its default app or shown in Finder.
@MainActor
enum MacArtifacts {
    static func open(_ f: ProjectFile, store: HarnessStore) async {
        guard let url = await ArtifactOpener.open(f, store: store) else { return }
        NSWorkspace.shared.open(url)
    }

    /// A copy in Downloads, shown in Finder: a temporary file is no place to keep it.
    static func reveal(_ f: ProjectFile, store: HarnessStore) async {
        guard let url = await ArtifactOpener.open(f, store: store) else { return }
        let fm = FileManager.default
        guard let downloads = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first else {
            NSWorkspace.shared.activateFileViewerSelecting([url]); return
        }
        let base = url.deletingPathExtension().lastPathComponent
        let ext = url.pathExtension
        var dest = downloads.appending(path: url.lastPathComponent)
        var n = 2
        while fm.fileExists(atPath: dest.path) {
            dest = downloads.appending(path: ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        do {
            try fm.copyItem(at: url, to: dest)
            NSWorkspace.shared.activateFileViewerSelecting([dest])
        } catch {
            store.report(error)
        }
    }
}
