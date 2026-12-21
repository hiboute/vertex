#if os(iOS)
import SwiftUI
import QuickLook

/// A project's four pages: Project chat (the coordinator, who starts each piece of work as a
/// thread, follows it and reports back), Threads (by state, with the project's artifacts on top),
/// Code (the repository, New code session, the Coder workspace) and Context (files, instructions,
/// memories). The bar stays the app's (Projects selected, Chat only with its plugin): the project
/// chat is the page, its header's Threads pill and title menu reach the others. On the iPhone a
/// thread opens over it; on the iPad (regular width) the project chat keeps a right panel
/// (Threads, Context, Scheduled) where a thread opens beside it.
enum ProjectHomeTab: String, CaseIterable, Identifiable {
    case chat, threads, code, artifacts
    var id: String { rawValue }

    var title: String {
        switch self {
        case .chat: "Project chat"
        case .threads: "Threads"
        case .code: "Code"
        case .artifacts: "Context"
        }
    }

    var icon: String {
        switch self {
        case .chat: "bubble.left.and.bubble.right"
        case .threads: "tray.full"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .artifacts: "book"
        }
    }
}

struct ProjectHomeView: View {
    /// Kept here: linking a repository or editing the project changes it.
    @State private var project: HarnessProject
    /// Leave the project for a session of the app (a session the person opens outside the project).
    var openChat: (String) -> Void
    /// A code session from the project's repository (the Code tab's bottom bar).
    var newCode: (ProjectCodeStart) -> Void
    /// The app's bar: leave the project for another tab of the app (Projects is the list itself).
    var switchTab: (PhoneTab) -> Void
    /// Shown inside the app's tabs rather than over them (the open iPhone Duo): leaves the
    /// project, and the app's own bar and side strip stay.
    var close: (() -> Void)?
    /// The app's sessions drawer: a button on the project chat's header on the open Duo. It hides
    /// or shows the pinned list, or slides it over while the chat and a thread share the pages.
    var openSidebar: (() -> Void)?
    /// The open thread changed: the page that shows the project next (folding or unfolding
    /// the Duo moves it between a cover and the tabs) opens on the same thread.
    var threadChanged: (String?) -> Void = { _ in }

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.duoInner) private var duoInner
    @Environment(\.duoFold) private var duoFold
    @Environment(\.duoMenuPinned) private var menuPinned
    /// The open Duo: the project chat and the open thread side by side, split at the fold
    /// unless the divider was dragged (an offset from the fold, kept between launches).
    @AppStorage("duoThreadSplitOffset") private var threadSplit: Double = 0
    @State private var threadSplitDrag: CGFloat = 0
    @State private var pageWidth: CGFloat = 0
    private var columns: Bool { duoInner && close != nil }
    /// The open Duo: the Threads list on the right page beside the project chat, as Claude's.
    @State private var threadsPanel = false
    private var threadsInPanel: Bool { columns && threadsPanel && tab != .threads }
    @State private var model: ProjectThreadsModel
    @State private var tab: ProjectHomeTab
    /// The thread open over the tabs (iPhone).
    @State private var thread: SessionController?
    /// The iPad's right panel beside the project chat, and the thread open inside it.
    @State private var panelTab: ProjectPanelTab = .threads
    @State private var panelThread: String?

    /// The iPad at full or large split width: the project chat with its right panel.
    private var hasPanel: Bool { sizeClass == .regular }
    @State private var keyboardUp = false
    @State private var newThread = false
    /// The Threads page: its menu (Threads, Library, Scheduled) and its search field.
    @State private var threadsPage: ThreadsPage = .threads
    /// A pinned artifact shown as the Threads page (its menu lists the project's pins, as Claude's).
    @State private var pinnedPage: String?
    @State private var pins: ProjectPinsModel?
    @State private var pickingPin = false
    @State private var threadsSearch = false
    /// Project settings (General, Memory, Environment, Usage, Advanced), from the gear.
    @State private var settingsOpen = false

    private var files: [ProjectFile] { model.content.files.value ?? [] }
    private var sessions: [ProjectSessionRow] { model.content.overview.value?.sessions ?? [] }
    @State private var category: ProjectFile.Category = .all
    @State private var preview: URL?
    @State private var opening: String?
    @State private var viewing: ArtifactTarget?
    @State private var editing: ProjectDetailView.Editing?
    @AppStorage(AppPrefs.projectChatDetails) private var chatDetails = false
    @State private var confirmRemove = false
    @State private var error: String?
    @State private var linking = false
    @State private var linkError: String?
    @State private var importing = false
    @State private var removingFile: ProjectFile?
    @State private var filesBusy = false
    @State private var filesError: String?
    /// The Code tab's bottom bar: the task being typed, before New code session starts it.
    @State private var codeText = ""
    @State private var codeAttachments: [SessionController.Attachment] = []

    /// A thread to open as the project comes up (from the side menu, the Code tab, a notification).
    private let startThread: String?

    init(project: HarnessProject, content: ProjectContent, openChat: @escaping (String) -> Void, newCode: @escaping (ProjectCodeStart) -> Void,
         switchTab: @escaping (PhoneTab) -> Void = { _ in }, startThread: String? = nil, close: (() -> Void)? = nil, openSidebar: (() -> Void)? = nil,
         threadChanged: @escaping (String?) -> Void = { _ in }) {
        _project = State(initialValue: project)
        self.openChat = openChat
        self.newCode = newCode
        self.switchTab = switchTab
        self.startThread = startThread
        self.close = close
        self.openSidebar = openSidebar
        self.threadChanged = threadChanged
        _model = State(initialValue: ProjectThreadsModel(content: content))
        var first: ProjectHomeTab = .chat
        #if DEBUG
        switch Demo.isOn ? Demo.screen : nil {
        case "project-threads": first = .threads
        case "project-code": first = .code
        case "project-artifacts": first = .artifacts
        default: break
        }
        #endif
        _tab = State(initialValue: first)
    }

    var body: some View {
        DuoRailReader { rail in
        ZStack(alignment: .bottom) {
            Group {
                // A thread shows above the bar, as a chat above the app's tabs: a tap on the bar
                // leaves the thread for the projects list or another tab of the app.
                if columns, thread != nil || threadsPanel {
                    threadColumns(thread)
                } else if let thread {
                    threadScreen(thread)
                        .transition(.move(edge: .trailing))
                } else {
                    page
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { pageWidth = $0 }
            // Composers and lists end above the floating bar.
            // On the iPhone Duo the bar is in the side strip: nothing to leave room for.
            .safeAreaInset(edge: .bottom) { Color.clear.frame(height: keyboardUp || rail != nil ? 0 : TabMetrics.barHeight + TabMetrics.barBottom) }

            if !keyboardUp && rail == nil {
                // The app's own bar, on Projects: never a second bar that looks like it with other meanings.
                PhoneTabBar(tab: .constant(.projects), tapped: leaveProject)
                    .frame(maxWidth: hasPanel ? 520 : .infinity)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        }
        // The iPhone Duo: the app's bar in the side strip, beside the clock.
        .duoRailHost(close == nil) { rail in
            PhoneTabBar(tab: .constant(.projects), tapped: leaveProject, vertical: TabMetrics.railBar(rail))
        }
        // The open Duo: the chat and the thread take both pages, the app's drawer slides over them.
        .preference(key: DuoColumnsKey.self, value: columns && (thread != nil || threadsPanel))
        .background(Theme.bg.ignoresSafeArea())
        .environment(\.projectThreadNavigation, ProjectThreadNavigation(openThread: { openThread($0) }, openProjectChat: {
            closeThread()
            tab = .chat
        }))
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            withAnimation(Motion.standard) { keyboardUp = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(Motion.standard) { keyboardUp = false }
        }
        .onChange(of: thread?.sessionId) { _, id in threadChanged(id) }
        .task { await model.openChat(store) }
        .task { await model.poll(store) }
        .task(id: project.revision) {
            store.projectIndex.visited(project.id)
            await model.content.load(store.rpc)
        }
        .onChange(of: store.projectIndex.project(project.id)) { _, current in
            if let current, current.revision > project.revision { project = current }
        }
        // A thread starts or stops running, or starts waiting on the person: read the list now.
        .onChange(of: store.running) { _, _ in Task { await model.load(store) } }
        .onChange(of: store.pending.count) { _, _ in Task { await model.load(store) } }
        .onAppear {
            if let startThread { openThread(startThread) }
            #if DEBUG
            if Demo.isOn, Demo.screen == "project-thread" { openThread("demo-thread-3") }
            #endif
        }
        .onDisappear {
            thread?.close()
            model.close()
        }
        // Sheets, the file picker and confirmations hang on the page, never inside a List section.
        .sheet(isPresented: $newThread) {
            NewThreadSheet(projectId: project.id) { sid in
                if columns { threadsPanel = true } else { tab = .threads }
                openThread(sid)
                Task { await model.load(store) }
            }
            .presentationDetents([.medium, .large])
            .dsSheet()
        }
        .sheet(isPresented: $settingsOpen) {
            ProjectSettingsView(projectId: project.id) { saved in
                if let saved { project = saved } else { settingsOpen = false; leave() }
            }
            .dsSheet()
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
            DeleteProjectSheet(project: project) { _ in leave() }.dsSheet()
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            Task {
                filesBusy = true
                let failed = await ProjectFileActions.add(urls, projectId: project.id, rpc: store.rpc)
                filesError = failed.isEmpty ? nil : failed
                await model.content.load(store.rpc, force: true)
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
    }

    // MARK: Project chat

    @ViewBuilder private var chatTab: some View {
        if hasPanel {
            HStack(spacing: 0) {
                chatColumn.frame(maxWidth: .infinity, maxHeight: .infinity)
                Rectangle().fill(Theme.hairline).frame(width: 1)
                sidePanel.frame(width: ProjectPanelMetrics.width).frame(maxHeight: .infinity)
            }
        } else {
            chatColumn
        }
    }

    /// The iPad's right panel: Threads, Context and Scheduled, or the thread opened in it.
    private var sidePanel: some View {
        ProjectSidePanel(model: model, tab: $panelTab, threadId: $panelThread, files: files, openingFile: opening,
                         openFile: open, newThread: { newThread = true }, openFull: { sid in openChat(sid) }) {
            ProjectContextView(project: project, files: files, openFile: open,
                               editDetails: { editing = .details }, editInstructions: { editing = .instructions },
                               openMemories: { editing = .knowledge },
                               setInContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                               removeFile: { removingFile = $0 }, addFiles: { importing = true })
        }
    }

    @ViewBuilder private var chatColumn: some View {
        if let c = model.chat {
            ChatView(controller: c, openDrawer: { leave() }, newSession: {},
                     composerPlaceholder: "Message the project", header: AnyView(chatHeader), quiet: !chatDetails)
                .id(c.sessionId)
        } else {
            VStack(spacing: 0) {
                chatHeader
                Spacer()
                if let u = model.unavailable {
                    EmptyState("Project chats are not on this server yet", systemImage: "bubble.left.and.bubble.right",
                                           description: Text(u))
                } else if let e = model.chatError {
                    EmptyState {
                        Label("The project chat did not open", systemImage: "exclamationmark.bubble")
                    } description: {
                        Text(e)
                    } actions: {
                        Button("Try again") { Task { await model.openChat(store) } }
                    }
                } else {
                    ProgressView()
                }
                Spacer()
            }
        }
    }

    private func threadsPillLabel(word: Bool, count: Bool) -> some View {
        HStack(spacing: 6) {
            if model.counts.blocked > 0 {
                ThreadStateIcon(state: .blocked, size: 13)
            } else if model.counts.working > 0 {
                RingSpinner(size: 13, color: Theme.brand)
            } else if !word {
                Image(systemName: ProjectHomeTab.threads.icon).font(.scaled(size: 14, weight: .semibold))
            }
            if word { Text("Threads").font(Typo.calloutStrong) }
            if count, let p = model.counts.pillText {
                Text("· \(p)").font(Typo.callout).foregroundStyle(Theme.tertiary)
            }
        }
        .lineLimit(1)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(["Threads", model.counts.pillText].compactMap { $0 }.joined(separator: ", "))
    }

    private var chatHeader: some View {
        DuoRailReader { rail in
            HStack(spacing: Space.s) {
                // As Claude's: hides or shows the pinned sessions list, or slides it over the chat and thread.
                // The pinned menu has its own sidebar button beside the logo.
                if columns, !menuPinned, let openSidebar {
                    IconButton(systemName: "sidebar.left", label: "Show sidebar", action: openSidebar)
                        .accessibilityIdentifier("project.sidebar")
                }
                IconButton(systemName: "chevron.left", label: "Close the project") { leave() }
                    .accessibilityIdentifier("project.close")
                // As Claude's: the project's tile and name, a menu for the project and how its chat reads.
                Menu {
                    Button { settingsOpen = true } label: { Label("Project settings", systemImage: "gearshape") }
                    Button { editing = .instructions } label: { Label("Instructions", systemImage: "text.alignleft") }
                    Button { withAnimation(Motion.standard) { tab = .code } } label: { Label("Code", systemImage: ProjectHomeTab.code.icon) }
                        .accessibilityIdentifier("project.menu.code")
                    Button { withAnimation(Motion.standard) { tab = .artifacts } } label: { Label("Context: files and memories", systemImage: ProjectHomeTab.artifacts.icon) }
                        .accessibilityIdentifier("project.menu.context")
                    Divider()
                    Toggle(isOn: $chatDetails) { Label("Show activity and stats", systemImage: "list.bullet.rectangle") }
                } label: {
                    // Too narrow for the name (the open Duo's chat column at its narrowest, with the
                    // sidebar button): the tile alone, rather than a name cut to a letter or two.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: Space.s) {
                            ProjectTile(project: project, size: 36)
                            Text(project.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                            Image(systemName: "chevron.down").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.secondary)
                        }
                        .fixedSize()
                        HStack(spacing: Space.s) {
                            ProjectTile(project: project, size: 36)
                            Image(systemName: "chevron.down").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.secondary)
                        }
                        .fixedSize()
                    }
                    .contentShape(Rectangle())
                }
                .menuIndicator(.hidden)
                // The name keeps its room before the Threads pill does (the pill shortens instead).
                .layoutPriority(1)
                .accessibilityLabel("\(project.name), project menu")
                .accessibilityIdentifier("project.titleMenu")
                Spacer(minLength: Space.s)
                // The iPhone Duo, as Claude's: Threads is an icon in the side strip under the clock, and
                // the settings are only in the title's menu.
                if rail == nil {
                    Button { openThreads() } label: {
                        // A narrow column (the open Duo's divider dragged in) drops the count, then the word,
                        // rather than truncating both the pill and the project's name.
                        ViewThatFits(in: .horizontal) {
                            threadsPillLabel(word: true, count: true)
                            threadsPillLabel(word: true, count: false)
                            threadsPillLabel(word: false, count: false)
                        }
                        .padding(.horizontal, Space.m).frame(height: 40)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("project.threadsPill")
                    IconButton(systemName: "gearshape", label: "Project settings") { settingsOpen = true }
                        .accessibilityIdentifier("project.settings")
                }
            }
            .padding(.horizontal, Space.l)
            .padding(.top, Space.xs).padding(.bottom, Space.s)
            .duoRailActions(rail) {
                IconButton(systemName: "checklist", label: "Threads") { openThreads() }
                    .overlay(alignment: .topTrailing) {
                        // Something is running or waiting on the person, as the pill's icon says.
                        if model.counts.blocked > 0 || model.counts.working > 0 {
                            Circle().fill(model.counts.blocked > 0 ? Theme.warn : Theme.brand)
                                .frame(width: 8, height: 8).offset(x: -6, y: 6)
                        }
                    }
                    .accessibilityIdentifier("project.threadsRail")
            }
        }
    }

    /// The Threads pill or strip icon: on the open Duo the list opens on the right page
    /// (in place of an open thread), the chat stays on the left.
    private func openThreads() {
        withAnimation(Motion.standard) {
            if columns { threadsPanel = true; closeOverlay() } else { tab = .threads }
        }
    }

    // MARK: Threads

    /// The Threads page's title is a menu, as the Claude app's: Threads, Library, Scheduled.
    enum ThreadsPage: String, CaseIterable, Identifiable {
        case threads = "Threads", library = "Library", scheduled = "Scheduled"
        var id: String { rawValue }
    }

    private var threadsTab: some View {
        VStack(spacing: 0) {
            threadsHeader
            if let id = pinnedPage {
                ArtifactViewer(target: ArtifactTarget(id: id), embedded: true, unpin: {
                    Task { await pins?.unpin(store, id) }
                    withAnimation(Motion.standard) { pinnedPage = nil }
                })
                .id(id)
            } else {
                switch threadsPage {
                case .threads:
                    ThreadsList(model: model, files: files,
                                open: { openThread($0.id) },
                                openFile: open, openingFile: opening, showsSearch: threadsSearch)
                        .refreshable { await model.load(store); await model.content.load(store.rpc, force: true) }
                        .overlay {
                            if let u = model.unavailable {
                                EmptyState("Threads are not on this server yet", systemImage: "tray.full", description: Text(u))
                                    .background(Theme.bg)
                            }
                        }
                case .library:
                    libraryPage
                case .scheduled:
                    ProjectScheduledView(projectId: project.id) { sid in openThread(sid) }
                }
            }
        }
        .sheet(isPresented: $pickingPin) {
            ArtifactPinPicker(projectId: project.id, pinned: Set(pins?.pins.map(\.id) ?? [])) { a in
                Task {
                    await pins?.pin(store, a)
                    withAnimation(Motion.standard) { pinnedPage = a.id }
                }
            }
        }
        .task(id: project.id) {
            let m = ProjectPinsModel(projectId: project.id)
            pins = m
            await m.load(store)
        }
        .onReceive(NotificationCenter.default.publisher(for: .artifactPinsChanged)) { n in
            guard (n.object as? String) == project.id else { return }
            Task { await pins?.load(store) }
        }
    }

    /// Back, then search and New thread on the right; under them "Threads ⌃⌄", the page menu.
    private var threadsHeader: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                if threadsInPanel {
                    IconButton(systemName: "xmark", label: "Close threads") { withAnimation(Motion.standard) { threadsPanel = false } }
                        .accessibilityIdentifier("project.closeThreads")
                } else {
                    IconButton(systemName: "chevron.left", label: "Back to the project chat") { withAnimation(Motion.standard) { tab = .chat } }
                        .accessibilityIdentifier("project.backToChat")
                }
                Spacer()
                if threadsPage == .threads && pinnedPage == nil {
                    IconButton(systemName: "magnifyingglass", label: threadsSearch ? "Hide the search" : "Search threads") {
                        withAnimation(Motion.standard) { threadsSearch.toggle() }
                    }
                    .accessibilityIdentifier("threads.searchButton")
                }
                IconButton(systemName: "plus", label: "New thread") { newThread = true }
                    .accessibilityIdentifier("threads.new")
            }
            .padding(.horizontal, Space.l)
            .padding(.top, Space.xs)
            Menu {
                Picker("Show", selection: Binding(get: { pinnedPage == nil ? threadsPage : nil }, set: { p in
                    withAnimation(Motion.standard) { pinnedPage = nil; if let p { threadsPage = p } }
                })) {
                    ForEach(ThreadsPage.allCases) { Text($0.rawValue).tag(Optional($0)) }
                }
                .pickerStyle(.inline)
                // As Claude's: the artifacts pinned to the project, each a page of its own.
                Section {
                    ForEach(pins?.pins ?? []) { a in
                        Button { withAnimation(Motion.standard) { pinnedPage = a.id } } label: {
                            Label(a.title, systemImage: pinnedPage == a.id ? "checkmark" : "star")
                        }
                        .accessibilityIdentifier("threads.pinned.\(a.id)")
                    }
                    if FeatureAvailability.shared.offers(.artifacts) {
                        Button("Pin an artifact\u{2026}", systemImage: "pin") { pickingPin = true }
                            .accessibilityIdentifier("threads.pinArtifact")
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Text(pinnedTitle ?? threadsPage.rawValue).font(Typo.xl).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.scaled(size: 17, weight: .semibold))
                }
                .foregroundStyle(Theme.ink)
                .contentShape(Rectangle())
            }
            .menuIndicator(.hidden)
            .padding(.horizontal, Space.xl)
            .accessibilityLabel("\(pinnedTitle ?? threadsPage.rawValue), show")
            .accessibilityHint("Threads, Library, Scheduled or a pinned artifact")
            .accessibilityIdentifier("threads.pageMenu")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var pinnedTitle: String? {
        guard let id = pinnedPage else { return nil }
        return pins?.pins.first { $0.id == id }?.title ?? "Artifact"
    }

    /// Library: what the project's threads and chats made, as tiles.
    private var libraryPage: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Space.m, alignment: .top)],
                      alignment: .leading, spacing: Space.l) {
                ForEach(files) { f in
                    Button { open(f) } label: { artifactTile(f) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("library.artifact.\(f.filename)")
                }
            }
            .padding(.horizontal, Space.l).padding(.vertical, Space.m)
        }
        .refreshable { await model.content.load(store.rpc, force: true) }
        .overlay {
            if files.isEmpty {
                EmptyState("Nothing in the library yet", systemImage: "square.on.square",
                                       description: Text("Pages, documents and files the project's threads make show here."))
            }
        }
    }

    /// Back on the left, the screen's buttons on the right, then the large title.
    private func pageHeader<Trailing: View>(_ title: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack {
                // Back from Threads, Code or Artifacts is the project chat, as Claude's; the chat's own back closes the project.
                IconButton(systemName: "chevron.left", label: "Back to the project chat") { withAnimation(Motion.standard) { tab = .chat } }
                    .accessibilityIdentifier("project.backToChat")
                Spacer()
                trailing()
            }
            .padding(.horizontal, Space.l)
            .padding(.top, Space.xs)
            Text(title).font(Typo.xl).foregroundStyle(Theme.ink)
                .padding(.horizontal, Space.xl)
                .accessibilityAddTraits(.isHeader)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Code

    private var codeTab: some View {
        let groups = ProjectCodeGroups.make(sessions: sessions, page: model.page)
        let codeStart = ProjectCodeStart(project)
        return VStack(spacing: 0) {
            pageHeader("Code") { EmptyView() }
            List {
                // Where the project's code sessions start, in the place of the Claude app's Devices row.
                CodeHome.label("Repository")
                repositoryRow
                if let linkError {
                    Text(linkError).font(Typo.footnote).foregroundStyle(Theme.danger)
                        .padding(.horizontal, Space.xl).codeRow()
                }
                CoderWorkspaceSection(projectId: project.id, repo: project.repo)
                CodeHome.label("Pinned")
                let pinned = pinnedLines(groups)
                if pinned.isEmpty {
                    CodeHome.pinnedEmpty("Pin threads and sessions you use often. They'll show here.")
                } else {
                    ForEach(pinned) { codeLine($0) }
                }
                CodeHome.label("Recent sessions")
                let recent = recentLines(groups)
                if recent.isEmpty {
                    Text(codeStart == nil ? "Link a repository to start code sessions from it." : "No sessions yet. Describe a task below to start one.")
                        .font(Typo.callout).foregroundStyle(Theme.tertiary)
                        .padding(.horizontal, Space.xl).padding(.vertical, Space.s).codeRow()
                }
                ForEach(recent) { codeLine($0) }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await model.content.load(store.rpc, force: true) }
            .frame(maxWidth: CodeHome.columnWidth)
            CodeStartBar(text: $codeText, attachments: $codeAttachments,
                         placeholder: codeStart == nil ? "Link a repository first" : "Start a coding session",
                         enabled: codeStart != nil) { now in
                guard var start = codeStart else { return }
                start.draft = CodeDraft(text: codeText, attachments: codeAttachments, send: now)
                codeText = ""; codeAttachments = []
                newCode(start)
            }
            .frame(maxWidth: CodeHome.columnWidth)
        }
    }

    /// The repository (or the project's own folder) code sessions start from; a tap changes it.
    @ViewBuilder private var repositoryRow: some View {
        if project.isRepository {
            CodePlaceLabel(icon: "folder", title: project.name, subtitle: "This project is a repository's folder: sessions start there",
                           trailing: "folder")
                .codeRow()
        } else {
            Button { editing = .repo } label: {
                CodePlaceLabel(icon: "book.closed", title: project.repo.isEmpty ? "Link a repository" : project.repo,
                               subtitle: linking ? "Saving…" : project.repo.isEmpty ? "Code sessions start from it"
                                   : "Each session gets a Coder workspace of its own")
            }
            .foregroundStyle(Theme.ink)
            .disabled(linking)
            .accessibilityLabel(project.repo.isEmpty ? "Link a repository" : "Repository, \(project.repo). Change")
            .accessibilityIdentifier("project.repo")
            .codeRow()
        }
    }

    /// One row of the project's Code tab: the project chat, a thread, or a session of the person's.
    private struct CodeLine: Identifiable {
        enum Kind { case projectChat, thread(ProjectThread), session(ProjectSessionRow) }
        var id: String
        var kind: Kind
        var title: String
        var subtitle: String
        var mark: CodeRowMark
        var pinned: Bool
        var updatedAt: Date?
        var leading: String? = nil
    }

    private func threadLine(_ t: ProjectThread) -> CodeLine {
        let mark: CodeRowMark = switch t.state {
        case .blocked: .attention
        case .working: .running
        case .failed: .failed
        case .done: .done
        case .idle: .idle
        }
        var parts: [String] = []
        switch t.state {
        case .blocked: parts.append("Waiting for you")
        case .failed, .done: parts.append(t.state.title)
        default: break
        }
        if let line = t.codeSubline { parts.append(line) }
        if let d = t.updatedAt { parts.append(Ago.text(d)) }
        return CodeLine(id: t.id, kind: .thread(t), title: t.title, subtitle: parts.joined(separator: " · "), mark: mark,
                        pinned: t.pinnedAt != nil, updatedAt: t.updatedAt)
    }

    private func sessionLine(_ s: ProjectSessionRow, chat: Bool = false) -> CodeLine {
        let waiting = store.pending.contains { $0.sessionId == s.id }
        let unread = store.sessions[s.id].map(store.hasUnread) ?? false
        let mark: CodeRowMark = waiting || unread ? .attention : s.running ? .running : .idle
        let what = chat ? "Project chat" : s.code ? "Code session" : "Chat"
        let parts = [waiting ? "Waiting for you" : s.running ? "Working" : what, s.updatedAt.map { Ago.text($0) }].compactMap { $0 }
        return CodeLine(id: s.id, kind: chat ? .projectChat : .session(s), title: s.title, subtitle: parts.joined(separator: " · "),
                        mark: mark, pinned: store.pinned.contains(s.id), updatedAt: s.updatedAt)
    }

    /// The project chat first, then threads and the person's sessions, newest first; pinned ones
    /// show in Pinned instead.
    private func allLines(_ g: ProjectCodeGroups) -> [CodeLine] {
        let rest = (g.threads.map(threadLine) + g.mine.map { sessionLine($0) })
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
        // Project chats from before a restart stay reachable, after the rest.
        let earlier = g.earlierChats.map { c -> CodeLine in
            var l = sessionLine(c)
            l.subtitle = ["Earlier project chat", c.updatedAt.map { Ago.text($0) }].compactMap { $0 }.joined(separator: " · ")
            return l
        }
        return (g.projectChat.map { [sessionLine($0, chat: true)] } ?? []) + rest + earlier
    }

    private func pinnedLines(_ g: ProjectCodeGroups) -> [CodeLine] { allLines(g).filter(\.pinned) }
    private func recentLines(_ g: ProjectCodeGroups) -> [CodeLine] { allLines(g).filter { !$0.pinned } }

    private func codeLine(_ line: CodeLine) -> some View {
        Button {
            if case .projectChat = line.kind { withAnimation(Motion.standard) { tab = .chat } } else { openThread(line.id) }
        } label: {
            CodeSessionLine(title: line.title, subtitle: line.subtitle, mark: line.mark, leading: line.leading)
        }
        .foregroundStyle(Theme.ink)
        .codeRow()
        .accessibilityIdentifier({ if case .projectChat = line.kind { return "code.projectChat" }; return "code.thread.\(line.id)" }())
        .contextMenu {
            Button(line.pinned ? "Unpin" : "Pin", systemImage: line.pinned ? "pin.slash" : "pin") { Task { await setPinned(line, !line.pinned) } }
        }
        .swipeActions(edge: .leading) {
            Button { Task { await setPinned(line, !line.pinned) } } label: {
                Label(line.pinned ? "Unpin" : "Pin", systemImage: line.pinned ? "pin.slash" : "pin")
            }
            .tint(Theme.brand)
        }
    }

    private func setPinned(_ line: CodeLine, _ on: Bool) async {
        switch line.kind {
        case .thread(let t): await model.pin(t, on, store)
        case .projectChat, .session: await store.setPinned(line.id, on)
        }
    }

    // MARK: Artifacts

    private var artifactsTab: some View {
        VStack(spacing: 0) {
            pageHeader("Context") {
                Menu {
                    Button("Edit details", systemImage: "pencil") { editing = .details }
                    Button("Edit instructions", systemImage: "text.alignleft") { editing = .instructions }
                    Button("Memories", systemImage: "brain.head.profile") { editing = .knowledge }
                    let pinned = store.projectIndex.isPinned(project.id)
                    Button(pinned ? "Unpin from the menu" : "Pin to the menu", systemImage: pinned ? "pin.slash" : "pin") {
                        Task { await store.projectIndex.setPinned(project, !pinned, store: store) }
                    }
                    Divider()
                    Button("Delete project…", systemImage: "trash", role: .destructive) { confirmRemove = true }
                } label: { RoundIcon(systemName: "ellipsis") }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("Project options")
                .accessibilityIdentifier("project.menu")
            }
            // Context only: what the project knows (instructions, memory, repository, files). What its
            // chats make lives in the app's Artifacts tab and the Threads page's Library.
            ProjectContextView(project: project, files: files, openFile: open,
                               editDetails: { editing = .details }, editInstructions: { editing = .instructions },
                               openMemories: { editing = .knowledge },
                               setInContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                               removeFile: { removingFile = $0 }, addFiles: { importing = true })
        }
    }

    private func artifactTile(_ f: ProjectFile) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ArtifactPreviewCard(file: f, width: 168, height: 112, opening: opening == f.id)
            Text(f.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
            Text([f.typeLabel, Ago.text(f.updatedAt)].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    // MARK: A thread

    /// The project's page for `tab`.
    @ViewBuilder private var page: some View {
        switch tab {
        case .chat: chatTab
        case .threads: threadsTab
        case .code: codeTab
        case .artifacts: artifactsTab
        }
    }

    /// Leaves the project: back to the projects list.
    private func leave() {
        if let close { close() } else { dismiss() }
    }

    /// The open Duo: the project chat on the left, the thread (or the Threads list) on the
    /// right, split at the fold; the divider between them drags either way and a double tap puts it back.
    private func threadColumns(_ c: SessionController?) -> some View {
        let chat = chatColumnWidth(offset: threadSplit + threadSplitDrag)
        let fold = duoFold
        let atFold = fold.map { abs(chat - $0.minX) < 1 } ?? false
        return HStack(spacing: 0) {
            // The project's page the person is on (the chat, or Threads, Code, Context from its header).
            page.frame(width: chat)
            DuoDivider(width: atFold ? (fold.map { $0.maxX - $0.minX } ?? DuoCrease.divider) : DuoCrease.divider,
                       label: "Project chat width",
                       moved: { threadSplitDrag = $0 },
                       ended: { t in
                           var end = chatColumnWidth(offset: threadSplit + t, snaps: false) - foldX
                           if abs(end) < DuoCrease.snap { end = 0 }
                           withAnimation(Motion.standard) { threadSplit = end; threadSplitDrag = 0 }
                       },
                       reset: { withAnimation(Motion.standard) { threadSplit = 0 } },
                       step: { s in
                           withAnimation(Motion.standard) { threadSplit = chatColumnWidth(offset: threadSplit + s) - foldX }
                       })
            // The thread, else the Threads list (Back from a thread returns to the list).
            Group {
                if let c { threadScreen(c) } else { threadsTab }
            }
            .frame(maxWidth: .infinity)
        }
        .transition(.move(edge: .trailing))
    }

    /// Where the open Duo's chat column ends with no drag: the fold, else half the screen.
    private var foldX: CGFloat { duoFold?.minX ?? pageWidth / 2 }

    /// The open Duo's project chat width for a divider `offset` from the fold: at least
    /// `DuoCrease.minChat`, leaving at least `DuoCrease.minThread` to the thread; within
    /// `DuoCrease.snap` of the fold while dragging, it sticks to the fold.
    private func chatColumnWidth(offset: CGFloat, snaps: Bool = true) -> CGFloat {
        let divider = abs(offset) < 1 ? (duoFold.map { $0.maxX - $0.minX } ?? DuoCrease.divider) : DuoCrease.divider
        let fit = max(DuoCrease.minChat, min(pageWidth - divider - DuoCrease.minThread, foldX + offset))
        return snaps && abs(fit - foldX) < DuoCrease.snap ? foldX : fit
    }

    private func threadScreen(_ c: SessionController) -> some View {
        ChatView(controller: c, openDrawer: closeThread, newSession: closeThread, header: AnyView(threadHeader(c)))
            .id(c.sessionId)
            .background(Theme.bg.ignoresSafeArea())
    }

    private func threadHeader(_ c: SessionController) -> some View {
        let known = model.page?.threads.first { $0.id == c.sessionId } ?? store.projectIndex.threadCards.threads[c.sessionId]
        return HStack(spacing: Space.s) {
            IconButton(systemName: "chevron.left", label: "Back", action: closeThread)
                .accessibilityIdentifier("thread.back")
            VStack(alignment: .leading, spacing: 2) {
                Text(known?.title ?? c.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                if let t = known {
                    HStack(spacing: 5) {
                        ThreadStateIcon(state: t.state, size: 11)
                        Text(t.subtitle).lineLimit(1)
                    }
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                }
            }
            Spacer(minLength: Space.s)
            Menu {
                if let t = known {
                    if t.state == .done {
                        Button("Open again", systemImage: "arrow.uturn.backward") { Task { await model.resolve(t, false, store) } }
                    } else {
                        Button("Mark done", systemImage: "checkmark.circle") { Task { await model.resolve(t, true, store) } }
                    }
                }
                Button("Project chat", systemImage: "bubble.left.and.bubble.right") { closeThread(); tab = .chat }
                Button("Open outside the project", systemImage: "arrow.up.right.square") {
                    let sid = c.sessionId
                    closeThread()
                    openChat(sid)
                }
            } label: { RoundIcon(systemName: "ellipsis") }
            .foregroundStyle(Theme.ink)
            .accessibilityLabel("Thread menu")
        }
        .padding(.horizontal, Space.l)
        .padding(.top, Space.xs).padding(.bottom, Space.s)
    }

    private func openThread(_ sessionId: String) {
        // The project chat is the Project chat tab, not a thread.
        if sessionId == model.chat?.sessionId { closeThread(); tab = .chat; return }
        // The open Duo opens it beside the project chat.
        if hasPanel {
            // The iPad opens it in the right panel, beside the project chat.
            closeOverlay()
            tab = .chat
            panelTab = .threads
            withAnimation(Motion.standard) { panelThread = sessionId }
            return
        }
        if thread?.sessionId == sessionId { return }
        let old = thread
        withAnimation(Motion.standard) { thread = SessionController(sessionId: sessionId, store: store) }
        old?.close()
    }

    /// The app's bar, tapped inside the project: Projects goes back to the projects list,
    /// another tab leaves the project for that tab.
    private func leaveProject(_ t: PhoneTab) {
        closeThread()
        leave()
        if t != .projects { switchTab(t) }
    }

    private func closeThread() {
        if panelThread != nil { withAnimation(Motion.standard) { panelThread = nil } }
        closeOverlay()
    }

    /// The iPhone's full-screen thread.
    private func closeOverlay() {
        guard let old = thread else { return }
        withAnimation(Motion.standard) { thread = nil }
        old.close()
    }

    /// Opens the file in the artifact viewer, as the Claude app does.
    private func open(_ f: ProjectFile) {
        viewing = ArtifactTarget(id: f.id)
    }

    private func fileAct(_ run: () async throws -> Void) async {
        filesBusy = true
        defer { filesBusy = false }
        do { try await run(); filesError = nil } catch { filesError = error.localizedDescription }
        await model.content.load(store.rpc, force: true)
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

#endif
