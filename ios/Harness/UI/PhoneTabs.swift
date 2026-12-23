#if os(iOS)
import SwiftUI
import QuickLook

/// The iPhone's four tabs, as the Claude app: Chat, Projects, Code, Artifacts.
/// An open conversation takes the whole screen; the tabs come back when it closes.
enum PhoneTab: String, CaseIterable, Identifiable {
    case chat, projects, code, artifacts
    var id: String { rawValue }

    var title: String {
        switch self {
        case .chat: "Chat"
        case .projects: "Projects"
        case .code: "Code"
        case .artifacts: "Artifacts"
        }
    }

    /// The optional plugin behind a tab, nil for the tab every harness has (Code).
    /// Chat lists the `chat` preset's sessions and starts them in the Chats space,
    /// both from the chat plugin: without it a session is a plain one, which the
    /// Code tab lists and starts, so the Chat tab goes too.
    var feature: ServerFeature? {
        switch self {
        case .chat: .chatMode
        case .projects: .projects
        case .artifacts: .artifacts
        case .code: nil
        }
    }

    /// The tabs the bar shows: without those of a plugin this person does not have.
    @MainActor static func offered(_ availability: FeatureAvailability) -> [PhoneTab] {
        allCases.filter { t in t.feature.map { availability.offers($0) } ?? true }
    }

    /// Whether the bar shows: only with two tabs or more to choose from. With
    /// Code alone (no plugin that adds a tab) the screen has no bar.
    @MainActor static func showsBar(_ availability: FeatureAvailability) -> Bool {
        offered(availability).count >= 2
    }

    /// `tab`, or, when its plugin is gone, Chat where the chat plugin answers, else Code (every harness has it).
    @MainActor static func shown(_ tab: PhoneTab, _ availability: FeatureAvailability) -> PhoneTab {
        let tabs = offered(availability)
        return tabs.contains(tab) ? tab : (tabs.contains(.chat) ? .chat : .code)
    }

    var icon: String {
        switch self {
        case .chat: "bubble.left"
        case .projects: "tray.full"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .artifacts: "square.on.square"
        }
    }
}

enum TabMetrics {
    /// The floating tab bar, and the room content leaves under it.
    static let barHeight: CGFloat = 68
    static let barBottom: CGFloat = 4
    static var reserved: CGFloat { barHeight + barBottom + Space.s }
    /// One tab in the side strip's column (DuoRail), and the column's widest.
    static let railItem: CGFloat = 54
    static let railBarWidth: CGFloat = 62

    /// The tab column's width in `rail`.
    static func railBar(_ rail: DuoRail) -> CGFloat { min(railBarWidth, rail.width - Space.s) }
}

/// The floating, rounded tab bar. `vertical`: a column for the iPhone Duo's side strip (DuoRail).
struct PhoneTabBar: View {
    @Binding var tab: PhoneTab
    /// Every tap, before the tab changes (an open conversation closes).
    var tapped: (PhoneTab) -> Void = { _ in }
    var reselect: (PhoneTab) -> Void = { _ in }
    /// The column's width in the side strip; nil for the usual bar along the bottom.
    var vertical: CGFloat? = nil

    var body: some View {
        let layout = vertical == nil ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        let bar = layout {
            ForEach(PhoneTab.offered(FeatureAvailability.shared)) { t in
                Button {
                    tapped(t)
                    if tab == t { reselect(t) } else { withAnimation(Motion.standard) { tab = t } }
                } label: {
                    // Icons only, no name under them (his word, 9 Dec 2026); VoiceOver reads the title.
                    Image(systemName: t.icon).font(.scaled(size: 20))
                        .frame(height: 24)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .frame(height: vertical == nil ? nil : TabMetrics.railItem)
                    .background(tab == t ? Theme.selected : .clear, in: Capsule())
                    .contentShape(Capsule())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel(t.title)
                .accessibilityAddTraits(tab == t ? [.isSelected, .isButton] : .isButton)
                .accessibilityIdentifier("tab.\(t.rawValue)")
            }
        }
        .padding(5)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
        .shadow(color: .black.opacity(0.08), radius: 14, y: 4)
        if let vertical {
            bar.frame(width: vertical).padding(.bottom, TabMetrics.barBottom)
        } else {
            bar.frame(height: TabMetrics.barHeight)
                .padding(.horizontal, Space.l)
                .padding(.bottom, TabMetrics.barBottom)
        }
    }
}

/// Menu on the left; the screen's round actions grouped in one pill on the right.
struct TabHeader<Trailing: View>: View {
    var openDrawer: () -> Void
    @ViewBuilder var trailing: Trailing

    @Environment(\.padLayout) private var pad
    @Environment(\.padSidebarOpen) private var sidebarOpen
    @Environment(\.duoRail) private var rail
    @Environment(\.duoMenuPinned) private var menuPinned
    @Environment(\.duoInner) private var duoInner

    var body: some View {
        HStack {
            if menuPinned {
                // The open Duo's pinned menu has the sidebar button in its own header.
                EmptyView()
            } else if duoInner {
                IconButton(systemName: "sidebar.left", label: "Show sidebar", action: openDrawer)
                    .accessibilityIdentifier("duo.showSidebar")
            } else if pad {
                // The iPad keeps the sessions in a sidebar: this button shows or hides it.
                IconButton(systemName: "sidebar.left", label: sidebarOpen ? "Hide sidebar" : "Show sidebar", action: openDrawer)
                    .accessibilityIdentifier("pad.sidebarToggle")
                    .clearsWindowControls()
            } else {
                IconButton(systemName: "line.3.horizontal", label: "Open sessions", action: openDrawer)
            }
            Spacer()
            if rail == nil {
                HStack(spacing: Space.xl) { trailing }
                    .font(.scaled(size: Size.iconGlyph))
                    .padding(.horizontal, Space.l)
                    .frame(height: Size.iconButton)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
                    .foregroundStyle(Theme.ink)
            }
        }
        // The iPhone Duo: the actions go to the side strip, under the clock.
        .duoRailActions(rail) {
            VStack(spacing: Space.l) { trailing }
                .font(.scaled(size: Size.iconGlyph))
                .padding(.vertical, Space.s)
        }
        .padding(.horizontal, Space.l)
        .padding(.top, Space.xs)
    }
}

/// The black pill floating above the tab bar: New session, New project.
struct FloatingPill: View {
    var title: String
    var icon = "plus"
    var action: () -> Void
    var body: some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.scaled(size: 17, weight: .medium))
                .padding(.horizontal, Space.l + 2).frame(height: 44)
                .background(Theme.accent, in: Capsule())
                .foregroundStyle(Theme.onAccent)
                .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        }
        .padding(.trailing, Space.l)
        // Just above the tab bar, as the Claude app: the screen's content already
        // ends above the bar (RootView's inset), so only a small gap here.
        .padding(.bottom, Space.s)
    }
}

/// A search field that slides in under the header.
struct TabSearchField: View {
    @Binding var query: String
    var prompt: String
    @FocusState private var focused: Bool
    var body: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
            TextField(prompt, text: $query).textInputAutocapitalization(.never).font(Typo.body).focused($focused)
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.tertiary) }
                    .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, Space.l).frame(height: 44)
        .background(Theme.sunken, in: Capsule())
        .padding(.horizontal, Space.l).padding(.top, Space.m)
        .onAppear { focused = true }
    }
}

// MARK: - Projects

struct ProjectsTabView: View {
    var openDrawer: () -> Void
    /// Start a chat in this project (its workspace).
    var newChat: (HarnessProject) -> Void
    /// Start a code session from the project's repository.
    var newCode: (ProjectCodeStart) -> Void = { _ in }
    /// The app bar inside a project: leave it for another tab.
    var switchTab: (PhoneTab) -> Void = { _ in }
    /// Bumped when Projects is tapped again on the app's bar: the open project closes.
    var home: Int = 0

    @Environment(HarnessStore.self) private var store
    /// The open iPhone Duo: a project shows inside the tabs, beside the app's drawer and
    /// under its side strip, rather than over the whole screen.
    @Environment(\.duoInner) private var duoInner
    @Environment(\.duoRail) private var rail
    private var index: ProjectIndex { store.projectIndex }
    private var projects: [HarnessProject] { index.projects }
    private var unavailable: String? { index.unavailable }
    @State private var openingId: String?
    @State private var query = ""
    @State private var searching = false
    @State private var sort: Sort = .recent
    @State private var naming = false
    @State private var newName = ""
    @State private var opened: HarnessProject?
    @State private var covered: HarnessProject?
    /// `duoInner` as it is now: the cover's binding outlives the view value it was made from,
    /// and read from there the environment is stale (unfolding then closed the project).
    @State private var innerNow = false
    /// The project whose Delete project sheet is open (a row's menu).
    @State private var deleting: HarnessProject?
    /// The thread the project opens on (a thread opened from the side menu or the Code tab).
    @State private var openedThread: String?

    enum Sort: String, CaseIterable { case recent = "Recent activity", name = "Name" }

    /// Archived projects (project settings) are listed only when asked for.
    @State private var showArchived = false
    private var archivedCount: Int { projects.filter { $0.archivedAt != nil }.count }

    private var shown: [HarnessProject] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let kept = projects.filter { ($0.archivedAt != nil) == showArchived }
        let list = q.isEmpty ? kept : kept.filter { $0.name.localizedCaseInsensitiveContains(q) || $0.description.localizedCaseInsensitiveContains(q) }
        switch sort {
        case .recent: return list.sorted { ($0.lastActiveAt ?? .distantPast) > ($1.lastActiveAt ?? .distantPast) }
        case .name: return list.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            VStack(spacing: 0) {
                TabHeader(openDrawer: openDrawer) {
                    Menu {
                        Picker("Sort", selection: $sort) { ForEach(Sort.allCases, id: \.self) { Text($0.rawValue) } }
                    } label: { Image(systemName: "line.3.horizontal.decrease") }
                        .accessibilityLabel("Sort projects")
                    Button { withAnimation(Motion.standard) { searching.toggle(); if !searching { query = "" } } } label: {
                        Image(systemName: "magnifyingglass")
                    }
                    .accessibilityLabel("Search projects")
                }
                if searching { TabSearchField(query: $query, prompt: "Search projects") }
                List {
                    ForEach(shown) { p in
                        Button { Task { await open(p.id) } } label: { ProjectRow(project: p) }
                            .foregroundStyle(Theme.ink)
                            .accessibilityIdentifier("projects.row.\(p.name)")
                            .drawerRow()
                            .contextMenu {
                                // Pinned projects head the side menu, as the Claude app's.
                                let pinned = index.isPinned(p.id)
                                Button(pinned ? "Unpin from the menu" : "Pin to the menu", systemImage: pinned ? "pin.slash" : "pin") {
                                    Task { await index.setPinned(p, !pinned, store: store) }
                                }
                                Button(p.archivedAt == nil ? "Archive" : "Unarchive", systemImage: "archivebox") {
                                    Task { await index.toggleArchive(p, store: store) }
                                }
                                Divider()
                                Button("Delete project…", systemImage: "trash", role: .destructive) { deleting = p }
                                    .accessibilityIdentifier("projects.delete.\(p.name)")
                            }
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button("Delete", systemImage: "trash", role: .destructive) { deleting = p }
                            }
                    }
                    if archivedCount > 0 || showArchived {
                        Button(showArchived ? "Back to projects" : "Archived (\(archivedCount))") {
                            withAnimation(Motion.standard) { showArchived.toggle() }
                        }
                        .font(Typo.callout).foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("projects.archived")
                        .drawerRow()
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 0)
                .padding(.top, Space.s)
                .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 60) }
                .refreshable { await load(force: true) }
                .overlay {
                    if let unavailable {
                        EmptyState("Projects are not on this server yet", systemImage: "tray.full", description: Text(unavailable))
                    } else if !index.hasList {
                        ProjectListPlaceholder(index: index) { await load(force: true) }
                    } else if openingId != nil {
                        ProgressView()
                    } else if projects.isEmpty {
                        EmptyState("No projects yet", systemImage: "tray.full",
                                               description: Text("A project keeps instructions, files and chats together."))
                    }
                }
            }
            if unavailable == nil {
                FloatingPill(title: "New project") { newName = ""; naming = true }
                    .accessibilityIdentifier("projects.new")
            }
        }
        .task {
            await load()
            #if DEBUG
            if Demo.isOn, ["tab-project", "project-artifacts", "project-threads", "project-code", "project-thread"].contains(Demo.screen),
               opened == nil, index.openRequest == nil { opened = projects.first }
            #endif
        }
        .sheet(item: $deleting) { p in
            // A row restored on launch has no folder path. Confirm only against the full record.
            DeleteProjectSheet(projectId: p.id) { _ in }.dsSheet()
        }
        // A pinned project tapped in the side menu: its page, as a tap on its row here.
        .task(id: index.openRequest) { await openRequested() }
        .alert("New project", isPresented: $naming) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) {}
            Button("Create") { Task { await create() } }.disabled(newName.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        // The project takes the whole screen, never a card over the list: on the iPhone its pages
        // (Project chat, Threads, Code, Artifacts), on the iPad the project chat with its right panel.
        // A repository linked on the project's page changes the project: read the list again.
        // Under an open project the list's header keeps its actions out of the side strip.
        .environment(\.duoRail, duoInner && opened != nil ? nil : rail)
        // The cover follows `opened` while the Duo is folded or upright. Unfolding takes the
        // project out of the cover into the tabs: the cover going then must not close it
        // (SwiftUI clears the cover's binding as it dismisses), so the binding never clears it.
        // A dismissal by the person (the project's Back) clears it all.
        .fullScreenCover(item: Binding(get: { covered }, set: { p in
                            if let p { covered = p } else if !innerNow { covered = nil; opened = nil }
                         }),
                         onDismiss: { if opened == nil { closed() } }) { p in
            projectHome(p).themeGlowOverCover()
        }
        .onChange(of: opened?.id, initial: true) { _, _ in syncCover() }
        .onChange(of: duoInner, initial: true) { _, now in innerNow = now; syncCover() }
        .overlay {
            if duoInner, let p = opened {
                projectHome(p, inline: true)
                    .id(p.id)
                    .transition(.move(edge: .trailing))
            }
        }
        .onChange(of: home) { _, _ in
            guard duoInner, opened != nil else { return }
            withAnimation(Motion.standard) { opened = nil }
            closed()
        }
    }

    /// The project in the full-screen cover: the open one, except on the open Duo's inner screen.
    private func syncCover() {
        let want = duoInner ? nil : opened
        if covered?.id != want?.id { covered = want }
    }

    /// The project's page was left: read the list again (a linked repository changes it).
    private func closed() {
        openedThread = nil
        Task { await load() }
    }


    private func projectHome(_ p: HarnessProject, inline: Bool = false) -> some View {
        // Leaving the project for one of its sessions is on purpose: it stays in the app's tabs.
        ProjectHomeView(project: p, content: index.content(p.id), openChat: { sid in ProjectRouting.keepOutside(sid); opened = nil; store.open(sid) },
                        newCode: { start in opened = nil; newCode(start) },
                        switchTab: { t in opened = nil; switchTab(t) }, startThread: openedThread,
                        close: inline ? { withAnimation(Motion.standard) { opened = nil }; closed() } : nil, openSidebar: inline ? openDrawer : nil,
                        threadChanged: { openedThread = $0 })
    }

    private func openRequested() async {
        guard let id = index.openRequest else { return }
        let thread = index.openThread
        await open(id, thread: thread)
        if index.openRequest == id {
            index.openRequest = nil
            index.openThread = nil
        }
    }

    private func open(_ id: String, thread: String? = nil) async {
        openingId = id
        let p = await index.resolve(id, store: store)
        guard openingId == id else { return }
        openingId = nil
        guard let p, !Task.isCancelled else { return }
        openedThread = thread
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

struct ProjectRow: View {
    var project: HarnessProject
    var body: some View {
        HStack(spacing: Space.l) {
            ProjectTile(project: project)
            VStack(alignment: .leading, spacing: 3) {
                Text(project.name).font(Typo.body).lineLimit(1)
                Text([project.counts, Ago.text(project.lastActiveAt)].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Space.xl).padding(.vertical, Space.s)
        .contentShape(Rectangle())
    }
}

/// A project: what it is, a New chat button, its chats and files.
struct ProjectDetailView: View {
    /// Kept here: linking a repository changes it.
    @State var project: HarnessProject
    var newChat: () -> Void
    var openChat: (String) -> Void
    /// A code session from the project's repository (ProjectCodeSection).
    var newCode: (ProjectCodeStart) -> Void = { _ in }

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    typealias Chat = ProjectSessionRow
    @State private var chats: [Chat] = []
    @State private var files: [ProjectFile] = []
    @State private var preview: URL?
    @State private var viewing: ArtifactTarget?
    @State private var editing: Editing?
    @State private var confirmRemove = false
    @State private var error: String?

    @State private var linking = false
    @State private var linkError: String?
    @State private var importing = false
    @State private var removingFile: ProjectFile?
    @State private var filesBusy = false
    @State private var filesError: String?

    enum Editing: String, Identifiable { case details, instructions, repo, knowledge; var id: String { rawValue } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: Space.m) {
                        ProjectTile(project: project, size: 64)
                        Text(project.name).font(Typo.xl)
                        if !project.description.isEmpty {
                            Text(project.description).font(Typo.body).foregroundStyle(Theme.secondary)
                        }
                        Button(action: newChat) {
                            Label("New chat in this project", systemImage: "plus").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.ds(.primary))
                        .accessibilityIdentifier("project.newChat")
                    }
                    .padding(.vertical, Space.s)
                    .listRowBackground(Color.clear)
                }
                ProjectInstructionsSection(project: project) { editing = .instructions }
                Section {
                    Button { editing = .knowledge } label: {
                        Label("Memories", systemImage: "brain.head.profile").frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("project.memories")
                } footer: { Text("Decisions and lessons kept from this project's chats.") }
                ProjectCodeSection(project: project, newCode: newCode, pickRepo: { editing = .repo },
                                   saving: linking, error: linkError)
                CoderWorkspaceSection(projectId: project.id, repo: project.repo)
                if !chats.isEmpty {
                    Section(chats.contains(where: \.code) ? "Chats and code sessions" : "Chats") {
                        ForEach(chats) { c in
                            Button { openChat(c.id) } label: {
                                HStack {
                                    Image(systemName: c.code ? "chevron.left.forwardslash.chevron.right" : "bubble.left")
                                        .foregroundStyle(Theme.secondary)
                                        .accessibilityLabel(c.code ? "Code session" : "Chat")
                                    Text(c.title).lineLimit(1)
                                    Spacer()
                                    if c.running { RingSpinner(size: 12, color: Theme.brand) }
                                    Text(Ago.text(c.updatedAt)).font(Typo.caption).foregroundStyle(Theme.tertiary)
                                }
                            }
                            .foregroundStyle(Theme.ink)
                        }
                    }
                }
                ProjectFilesSection(files: files, busy: filesBusy, error: filesError,
                                    open: { f in viewing = ArtifactTarget(id: f.id) },
                                    addFiles: { importing = true },
                                    setContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                                    remove: { removingFile = $0 })
                if let error {
                    Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Menu {
                        Button("Edit details", systemImage: "pencil") { editing = .details }
                        Button("Edit instructions", systemImage: "text.alignleft") { editing = .instructions }
                        let pinned = store.projectIndex.isPinned(project.id)
                        Button(pinned ? "Unpin from the menu" : "Pin to the menu", systemImage: pinned ? "pin.slash" : "pin") {
                            Task { await store.projectIndex.setPinned(project, !pinned, store: store) }
                        }
                        Divider()
                        Button("Delete project…", systemImage: "trash", role: .destructive) { confirmRemove = true }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("Project options")
                    .accessibilityIdentifier("project.menu")
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .sheet(item: $editing) { e in
                Group {
                    switch e {
                    case .details: ProjectDetailsSheet(project: project) { project = $0 }
                    case .instructions: ProjectInstructionsSheet(project: project) { project = $0 }
                    case .knowledge: KnowledgeView(projectId: project.id) { p in if p.id == project.id { project.revision = p.revision } }
                    case .repo:
                        RepoLinkSheet(current: project.repo) { repo in
                            editing = nil
                            Task { await link(repo) }
                        }
                    }
                }
                .dsSheet()
            }
            .sheet(isPresented: $confirmRemove) {
                DeleteProjectSheet(project: project) { _ in dismiss() }.dsSheet()
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                Task {
                    filesBusy = true
                    let failed = await ProjectFileActions.add(urls, projectId: project.id, rpc: store.rpc)
                    filesError = failed.isEmpty ? nil : failed
                    await load()
                    filesBusy = false
                }
            }
            .confirmationDialog("Remove \(removingFile?.title ?? "this file")?",
                                isPresented: Binding(get: { removingFile != nil }, set: { if !$0 { removingFile = nil } }),
                                titleVisibility: .visible) {
                Button("Remove", role: .destructive) {
                    if let f = removingFile { Task { await fileAct { try await Projects.removeFile(store.rpc, file: f) } } }
                }
            } message: { Text("The project's chats no longer read it.") }
            .quickLookPreview($preview)
            .artifactViewer($viewing)
            .task { await load() }
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            chats = [Chat(id: "demo-chat", title: "Plan the Steel cookie sync", running: false, updatedAt: Date().addingTimeInterval(-600))]
            files = Demo.projectFiles
            return
        }
        #endif
        if let v = try? await store.rpc.http("GET", "api/project-memory/overview", query: ["projectId": project.id]) {
            chats = (v["chats"]?.array ?? []).compactMap { c in
                guard let id = c["id"]?.string else { return nil }
                return Chat(id: id, title: c["title"]?.string ?? "Untitled", running: c["running"]?.bool ?? false,
                            updatedAt: Dates.parse(c["updatedAt"]), code: c["code"]?.bool ?? false)
            }
        }
        files = (try? await Projects.files(store.rpc, projectId: project.id)) ?? []
    }

    private func fileAct(_ run: () async throws -> Void) async {
        filesBusy = true
        defer { filesBusy = false }
        do { try await run(); filesError = nil } catch { filesError = error.localizedDescription }
        await load()
    }

    private func link(_ repo: String) async {
        guard repo != project.repo else { return }
        linking = true
        defer { linking = false }
        do {
            if let saved = try await Projects.link(store.rpc, project: project, repo: repo) { project = saved }
            linkError = nil
        } catch { linkError = error.localizedDescription }
    }

}

// MARK: - Code

struct CodeTabView: View {
    var openDrawer: () -> Void
    /// Open the new session screen in this environment (nil: the default), with the bar's draft;
    /// the draft's `send` starts the session at once, as the Claude app's Code composer.
    var newSession: (HarnessEnvironment?, CodeDraft?) -> Void
    var showArchived: () -> Void

    @Environment(HarnessStore.self) private var store
    @State private var environments: [HarnessEnvironment] = []
    @State private var devices: [HarnessDevice] = []
    @State private var sourceState = SessionSourceState()
    @State private var query = ""
    @State private var searching = false
    @State private var filter: Filter = .all
    @State private var text = ""
    @State private var attachments: [SessionController.Attachment] = []
    /// Where the bar starts sessions, kept across launches ("" is Cloud, the default).
    @AppStorage("code.environmentId") private var environmentId = ""
    /// The new session screen's own choices, read to say what the bar starts from.
    @AppStorage("newSession.sourceMode") private var sourceModeRaw = SessionSourceMode.git.rawValue
    @AppStorage(HarnessEnvironments.sandboxedKey) private var sandboxed = false

    enum Filter: String, CaseIterable { case all = "All sessions", running = "Running", needsYou = "Needs you" }

    private var runnersOn: Bool { FeatureAvailability.shared.offers(.runners) }
    private var environment: HarnessEnvironment? { environments.first { $0.id == environmentId } }

    private func isCode(_ s: SessionSummary) -> Bool {
        !s.blank && !s.isChild && !store.archived.contains(s.id) && store.kind(of: s) == .code
    }

    private var pinned: [SessionSummary] { store.pinnedSessions.filter(isCode) }

    private var sessions: [SessionSummary] {
        let needs = Set(store.pending.map(\.sessionId))
        let q = query.trimmingCharacters(in: .whitespaces)
        let filtering = !q.isEmpty || filter != .all
        return store.sessions.values
            .filter(isCode)
            // Pinned sessions show in Pinned, not twice; a search or filter looks at all of them.
            .filter { filtering || !store.pinned.contains($0.id) }
            .filter { q.isEmpty || $0.displayTitle.localizedCaseInsensitiveContains(q) }
            .filter {
                switch filter {
                case .all: true
                case .running: store.running.contains($0.id)
                case .needsYou: needs.contains($0.id)
                }
            }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }

    private var filtering: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty || filter != .all }

    var body: some View {
        VStack(spacing: 0) {
            TabHeader(openDrawer: openDrawer) {
                Button { withAnimation(Motion.standard) { searching.toggle(); if !searching { query = "" } } } label: {
                    Image(systemName: "magnifyingglass")
                }
                .accessibilityLabel("Search sessions")
                Menu {
                    Picker("Show", selection: $filter) { ForEach(Filter.allCases, id: \.self) { Text($0.rawValue) } }
                    Divider()
                    Button("New session with options", systemImage: "slider.horizontal.3") { newSession(environment, nil) }
                    Button("Archived sessions", systemImage: "archivebox", action: showArchived)
                } label: {
                    Image(systemName: filter == .all ? "ellipsis" : "line.3.horizontal.decrease.circle.fill")
                        .frame(height: Size.iconButton)
                }
                .accessibilityLabel("More")
                .accessibilityIdentifier("code.more")
            }
            if searching { TabSearchField(query: $query, prompt: "Search sessions") }
            List {
                if !searching { CodeHome.title("Code") }
                if filtering {
                    CodeHome.label(filter == .all ? "Results" : filter.rawValue)
                    rows(sessions)
                    if sessions.isEmpty {
                        Text("No sessions match.").font(Typo.callout).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, Space.xl).codeRow()
                    }
                } else {
                    if runnersOn {
                        CodeHome.label("Environment")
                        placeMenu
                    }
                    CodeHome.label("Pinned")
                    if pinned.isEmpty { CodeHome.pinnedEmpty() } else { rows(pinned) }
                    CodeHome.label("Recent sessions")
                    if sessions.isEmpty {
                        Text("No sessions yet. Describe a task below to start one.")
                            .font(Typo.callout).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, Space.xl).padding(.vertical, Space.s).codeRow()
                    }
                    rows(sessions)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await store.refresh(); await loadPlaces() }
            .frame(maxWidth: CodeHome.columnWidth)
            CodeStartBar(text: $text, attachments: $attachments) { now in
                let draft = CodeDraft(text: text, attachments: attachments, send: now)
                text = ""; attachments = []
                newSession(environment, draft)
            }
            .frame(maxWidth: CodeHome.columnWidth)
        }
        .task { await loadPlaces() }
        // One choice with the new session screen's place chip (it restores the last pick), so a
        // session sent from the bar runs where the row says, Cloud included.
        .onChange(of: environmentId) { _, id in
            let e = environments.first { $0.id == id }
            let key = e.map { $0.isLocal ? "device:" + ($0.deviceId ?? "") : $0.id }
            if let key { UserDefaults.standard.set(key, forKey: HarnessEnvironments.lastKey) }
            else { UserDefaults.standard.removeObject(forKey: HarnessEnvironments.lastKey) }
        }
    }

    @ViewBuilder private func rows(_ list: [SessionSummary]) -> some View {
        ForEach(list) { s in
            Button { store.open(s.id) } label: { CodeSessionRow(session: s) }
                .foregroundStyle(Theme.ink)
                .codeRow()
                .accessibilityIdentifier("code.session.\(s.id)")
                .contextMenu { SessionMenu(session: s) }
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    Button { Task { await store.archive(s.id) } } label: { Label("Archive", systemImage: "archivebox") }
                        .tint(Theme.secondary)
                }
                .swipeActions(edge: .leading) {
                    let on = store.pinned.contains(s.id)
                    Button { Task { await store.setPinned(s.id, !on) } } label: { Label(on ? "Unpin" : "Pin", systemImage: on ? "pin.slash" : "pin") }
                        .tint(Theme.brand)
                }
        }
    }

    // MARK: Environment

    /// The Claude app's Devices row: where the bar starts sessions, with every place in its menu.
    private var placeMenu: some View {
        Menu {
            Picker("Environment", selection: $environmentId) {
                Label("Cloud", systemImage: "cloud").tag("")
                ForEach(environments.filter { !$0.sandboxed }) { e in
                    Label(placeName(e), systemImage: e.icon).tag(e.id)
                }
            }
            Divider()
            Button("More options", systemImage: "slider.horizontal.3") { newSession(environment, nil) }
        } label: {
            CodePlaceLabel(icon: environment?.icon ?? "cloud", title: environment?.title ?? "Cloud",
                           subtitle: placeSubtitle, online: environment.flatMap(online))
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Environment, \(environment?.title ?? "Cloud")")
        .accessibilityIdentifier("code.environment")
        .codeRow()
    }

    private func online(_ e: HarnessEnvironment) -> Bool? {
        guard e.isLocal else { return nil }
        guard let id = e.deviceId, let d = devices.first(where: { $0.id == id }) else { return devices.isEmpty ? nil : false }
        return d.online
    }

    private func placeName(_ e: HarnessEnvironment) -> String {
        online(e) == false ? "\(e.title) (offline)" : e.title
    }

    /// What a session from the bar starts from: the repository the new session screen would pick.
    private var placeSubtitle: String? {
        var parts: [String] = []
        if let e = environment {
            if let s = e.subtitle, e.kind != "device" { parts.append(s) }
            if e.isLocal, online(e) == false { parts.append("Offline") }
        } else if sourceState.supportsGit, sourceModeRaw == SessionSourceMode.git.rawValue, let r = sourceState.recentRepos.first {
            parts.append([r.repo, r.branch].compactMap { $0 }.joined(separator: " · "))
        } else {
            parts.append("Default workspace")
        }
        if sandboxed && sourceState.sandbox.any && (environment?.isCloud ?? true) { parts.append("Sandboxed") }
        return parts.joined(separator: " · ")
    }

    private func loadPlaces() async {
        #if DEBUG
        if Demo.isOn {
            environments = Demo.environments; devices = Demo.devices
            var state = SessionSourceState()
            state.supportsGit = true
            state.recentRepos = [RecentRepo(repo: "acme/vertex", branch: "main")]
            sourceState = state
            return
        }
        #endif
        guard runnersOn else { return }
        async let list = try? HarnessEnvironments.list(store.rpc)
        async let macs = try? HarnessEnvironments.devices(store.rpc)
        async let state = try? SessionSources.state(store.rpc)
        if let l = await list { environments = l }
        if let m = await macs { devices = m }
        if let s = await state { sourceState = s }
        // The place last picked on either screen; a place deleted since: back to Cloud.
        let last = UserDefaults.standard.string(forKey: HarnessEnvironments.lastKey)
        let match = last.flatMap { l in
            environments.first { l.hasPrefix("device:") ? ($0.isLocal && "device:" + ($0.deviceId ?? "") == l) : (!$0.isLocal && $0.id == l) }
        }
        if let match { environmentId = match.id }
        else if last == nil || !environments.isEmpty { environmentId = "" }
    }
}

struct EnvironmentPill: View {
    var environment: HarnessEnvironment
    var body: some View {
        HStack(spacing: Space.s) {
            Image(systemName: Self.symbol(environment)).font(.scaled(size: 17))
            Text(environment.name).font(Typo.callout).lineLimit(1)
        }
        .padding(.horizontal, Space.l).frame(height: 44)
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
        .contentShape(Capsule())
    }

    static func symbol(_ e: HarnessEnvironment) -> String {
        switch e.kind {
        case "device": "laptopcomputer"
        case "ssh": "terminal"
        case "repos": "arrow.triangle.branch"
        default: "cloud"
        }
    }
}

struct CodeSessionRow: View {
    var session: SessionSummary
    @Environment(HarnessStore.self) private var store

    var body: some View {
        let running = store.running.contains(session.id)
        let waiting = store.pending.contains { $0.sessionId == session.id }
        let mark: CodeRowMark = waiting || store.hasUnread(session) ? .attention : running ? .running : .idle
        CodeSessionLine(title: session.displayTitle, subtitle: subtitle(running: running, waiting: waiting), mark: mark)
    }

    /// "Waiting for you · vertex · 2h", as the Claude app's grey line.
    private func subtitle(running: Bool, waiting: Bool) -> String {
        var parts: [String] = []
        if waiting { parts.append("Waiting for you") } else if running { parts.append("Working") }
        if let w = store.workspace(for: session.id) { parts.append(w.title) }
        else if let cwd = session.cwd { parts.append((cwd as NSString).lastPathComponent) }
        if let d = session.updatedAt { parts.append(DrawerView.age(d)) }
        return parts.joined(separator: " · ")
    }
}

// MARK: - Artifacts

struct ArtifactsTabView: View {
    var openDrawer: () -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var files: [ProjectFile] = []
    @State private var loaded = false
    @State private var unavailable: String?
    @State private var scope: ArtifactScope = .all
    @State private var category: ProjectFile.Category = .all
    @State private var query = ""
    @State private var searching = false
    @State private var viewing: ArtifactTarget?
    @State private var making: String?
    @State private var showSystems = false
    /// The filter by project (ArtifactLibraryActions.swift): nil for all projects.
    @State private var project: String?
    @AppStorage("artifacts.list") private var rows = false

    private var shown: [ProjectFile] {
        // As in Claude: what the agent made, not the files the person uploaded (those stay in the project's Files).
        ArtifactLibrary.shown(files, scope: scope, category: category, query: query)
            .filter { project == nil || ArtifactLibrary.projectKey($0) == project }
    }

    /// The iPhone: one full-width card per artifact, as the Claude app; the iPad: a grid of them.
    private var compact: Bool { sizeClass != .regular }

    var body: some View {
        VStack(spacing: 0) {
            TabHeader(openDrawer: openDrawer) {
                Button { withAnimation(Motion.standard) { searching.toggle(); if !searching { query = "" } } } label: {
                    Image(systemName: "magnifyingglass")
                }
                .accessibilityLabel("Search artifacts")
                Menu {
                    Picker("Show", selection: $scope) { ForEach(ArtifactScope.allCases) { Label($0.rawValue, systemImage: $0.icon).tag($0) } }
                    ArtifactProjectFilterMenu(files: files, project: $project)
                    Divider()
                    Button(rows ? "Show as cards" : "Show as list", systemImage: rows ? "rectangle.grid.1x2" : "list.bullet") {
                        withAnimation(Motion.standard) { rows.toggle() }
                    }
                    Button("Design systems", systemImage: "paintpalette") { showSystems = true }
                        .accessibilityIdentifier("artifacts.designSystems")
                } label: { Image(systemName: "ellipsis") }
                    .accessibilityLabel("Artifact options")
                    .accessibilityIdentifier("artifacts.menu")
            }
            if searching { TabSearchField(query: $query, prompt: "Search artifacts") }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(scope == .all ? "Artifacts" : "\(scope.rawValue) artifacts").font(Typo.xl).foregroundStyle(Theme.ink)
                        .padding(.horizontal, Space.xl).padding(.top, Space.m)
                    ArtifactMakeRow(busy: making, tile: compact ? 84 : 96, width: compact ? 118 : 150) { make($0) }
                        .padding(.leading, Space.xl).padding(.top, Space.l)
                    categoryChips.padding(.top, Space.xl).padding(.bottom, Space.m)
                    if rows {
                        LazyVStack(spacing: 0) {
                            ForEach(shown) { f in
                                Button { viewing = ArtifactTarget(id: f.id) } label: { ArtifactGalleryRow(file: f) }
                                    .buttonStyle(.plain)
                                    .artifactLibraryActions(f) { changed(f.id, title: $0) }
                                    .accessibilityIdentifier("artifacts.card.\(f.filename)")
                                Divider()
                            }
                        }
                        .padding(.horizontal, Space.xl)
                    } else {
                        LazyVGrid(columns: compact ? [GridItem(.flexible())] : [GridItem(.adaptive(minimum: 300), spacing: Space.l)], spacing: Space.l) {
                            ForEach(shown) { f in
                                Button { viewing = ArtifactTarget(id: f.id) } label: { ArtifactLargeCard(file: f) }
                                    .buttonStyle(.plain)
                                    .artifactLibraryActions(f) { changed(f.id, title: $0) }
                                    .accessibilityIdentifier("artifacts.card.\(f.filename)")
                            }
                        }
                        .padding(.horizontal, Space.l)
                    }
                }
                .padding(.bottom, Space.l)
            }
            .refreshable { await load() }
            .overlay {
                if let unavailable {
                    EmptyState("Artifacts are not on this server yet", systemImage: "square.on.square", description: Text(unavailable))
                } else if loaded && shown.isEmpty {
                    EmptyState(files.isEmpty ? "No artifacts yet" : "Nothing here", systemImage: "square.on.square",
                                           description: Text(files.isEmpty ? "Make one above, or ask a chat for a doc, a deck or a sheet." : "No artifact matches this filter or search."))
                        .padding(.top, 330)
                }
            }
        }
        .task {
            await load()
            // Screenshots: open one artifact at launch (`-HarnessDemoArtifact f6`).
            if Demo.isOn, viewing == nil, let id = UserDefaults.standard.string(forKey: "HarnessDemoArtifact") { viewing = ArtifactTarget(id: id) }
        }
        .artifactViewer($viewing)
        .onChange(of: viewing) { _, now in if now == nil { Task { await load() } } }
        .sheet(isPresented: $showSystems) { DesignSystemsListView() }
        // The page runs under the status bar and the tab bar: no band of another colour.
        .background(Theme.bg.ignoresSafeArea())
    }

    /// All, Docs, Pages, Code, Images as capsules: black when picked, hairline otherwise.
    private var categoryChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.s) {
                ForEach(ProjectFile.Category.allCases) { c in
                    Button { withAnimation(Motion.standard) { category = c } } label: {
                        Text(c.rawValue).font(Typo.calloutStrong)
                            .padding(.horizontal, Space.l).frame(height: 34)
                            .foregroundStyle(category == c ? Theme.onAccent : Theme.secondary)
                            .background(category == c ? Theme.accent : .clear, in: Capsule())
                            .overlay(Capsule().stroke(category == c ? .clear : Theme.hairline, lineWidth: 1))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(category == c ? .isSelected : [])
                    .accessibilityIdentifier("artifacts.type.\(c.rawValue)")
                }
            }
            .padding(.horizontal, Space.xl)
        }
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

    /// After Rename (the new title) or Delete (nil): the card changes at once, then the list is read again.
    private func changed(_ id: String, title: String?) {
        if let title, let i = files.firstIndex(where: { $0.id == id }) { files[i].title = title }
        if title == nil { files.removeAll { $0.id == id } }
        if !Demo.isOn { Task { await load() } }
    }

    /// A new, empty artifact of a kind, opened in its editor.
    private func make(_ type: String) {
        guard making == nil else { return }
        making = type
        Task {
            do {
                let id = try await ArtifactKinds.create(store.rpc, type: type, projectId: project.map { ArtifactLibrary.projectId(ofKey: $0) } ?? "")
                viewing = ArtifactTarget(id: id, type: type)
                await load()
            } catch {
                store.report(error)
            }
            making = nil
        }
    }
}

#endif
