#if os(iOS)
import SwiftUI
import QuickLook

/// A project on the iPhone and the iPad, as the Claude app's: its own bar of four tabs.
/// Project chat (the coordinator, who starts each piece of work as a thread, follows it and
/// reports back), Threads (by state, with the project's artifacts on top), Code (the
/// repository, New code session, the Coder workspace) and Artifacts (files, instructions,
/// memories). On the iPhone a thread opens over the tabs; on the iPad (regular width) the project
/// chat keeps a right panel (Threads, Context, Scheduled) where a thread opens beside it.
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

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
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

    @State private var files: [ProjectFile] = []
    @State private var sessions: [ProjectDetailView.Chat] = []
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
    /// The Context tab on a phone: Claude's context list (0) or the artifacts grid (1).
    @State private var filesView = 0
    @State private var removingFile: ProjectFile?
    @State private var filesBusy = false
    @State private var filesError: String?
    /// The Code tab's bottom bar: the task being typed, before New code session starts it.
    @State private var codeText = ""
    @State private var codeAttachments: [SessionController.Attachment] = []

    /// A thread to open as the project comes up (from the side menu, the Code tab, a notification).
    private let startThread: String?

    init(project: HarnessProject, openChat: @escaping (String) -> Void, newCode: @escaping (ProjectCodeStart) -> Void,
         startThread: String? = nil) {
        _project = State(initialValue: project)
        self.openChat = openChat
        self.newCode = newCode
        self.startThread = startThread
        _model = State(initialValue: ProjectThreadsModel(projectId: project.id))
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
        ZStack(alignment: .bottom) {
            Group {
                // A thread shows above the project's bar, as a chat above the app's tabs: the bar
                // stays the project's (Project chat, Threads, Code, Artifacts) and a tap on it
                // leaves the thread for that page of the project.
                if let thread {
                    threadScreen(thread)
                        .transition(.move(edge: .trailing))
                } else {
                    switch tab {
                    case .chat: chatTab
                    case .threads: threadsTab
                    case .code: codeTab
                    case .artifacts: artifactsTab
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Composers and lists end above the floating bar.
            .safeAreaInset(edge: .bottom) { Color.clear.frame(height: keyboardUp ? 0 : TabMetrics.barHeight + TabMetrics.barBottom) }

            if !keyboardUp {
                ProjectHomeTabBar(tab: $tab, waiting: model.counts.blocked, tapped: { _ in closeThread() })
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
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
        .task { await model.openChat(store) }
        .task { await model.poll(store) }
        .task { await load() }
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
                tab = .threads
                openThread(sid)
                Task { await model.load(store) }
            }
            .presentationDetents([.medium, .large])
            .dsSheet()
        }
        .sheet(isPresented: $settingsOpen) {
            ProjectSettingsView(projectId: project.id) { saved in
                if let saved { project = saved } else { settingsOpen = false; dismiss() }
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
            ChatView(controller: c, openDrawer: { dismiss() }, newSession: {},
                     composerPlaceholder: "Message the project", header: AnyView(chatHeader), quiet: !chatDetails)
                .id(c.sessionId)
        } else {
            VStack(spacing: 0) {
                chatHeader
                Spacer()
                if let u = model.unavailable {
                    ContentUnavailableView("Project chats are not on this server yet", systemImage: "bubble.left.and.bubble.right",
                                           description: Text(u))
                } else if let e = model.chatError {
                    ContentUnavailableView {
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

    private var chatHeader: some View {
        HStack(spacing: Space.s) {
            IconButton(systemName: "chevron.left", label: "Close the project") { dismiss() }
                .accessibilityIdentifier("project.close")
            // As Claude's: the project's tile and name, a menu for the project and how its chat reads.
            Menu {
                Button { settingsOpen = true } label: { Label("Project settings", systemImage: "gearshape") }
                Button { editing = .instructions } label: { Label("Instructions", systemImage: "text.alignleft") }
                Button { withAnimation(Motion.standard) { tab = .artifacts } } label: { Label("Files and memories", systemImage: "square.on.square") }
                Divider()
                Toggle(isOn: $chatDetails) { Label("Show activity and stats", systemImage: "list.bullet.rectangle") }
            } label: {
                HStack(spacing: Space.s) {
                    ProjectTile(project: project, size: 36)
                    Text(project.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                    Image(systemName: "chevron.down").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.secondary)
                }
                .contentShape(Rectangle())
            }
            .menuIndicator(.hidden)
            .accessibilityLabel("\(project.name), project menu")
            .accessibilityIdentifier("project.titleMenu")
            Spacer(minLength: Space.s)
            Button { withAnimation(Motion.standard) { tab = .threads } } label: {
                HStack(spacing: 6) {
                    if model.counts.blocked > 0 {
                        ThreadStateIcon(state: .blocked, size: 13)
                    } else if model.counts.working > 0 {
                        RingSpinner(size: 13, color: Theme.brand)
                    }
                    Text("Threads").font(Typo.calloutStrong)
                    if let p = model.counts.pillText {
                        Text("· \(p)").font(Typo.callout).foregroundStyle(Theme.tertiary)
                    }
                }
                .lineLimit(1)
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
        .padding(.horizontal, Space.l)
        .padding(.top, Space.xs).padding(.bottom, Space.s)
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
                        .refreshable { await model.load(store); await load() }
                        .overlay {
                            if let u = model.unavailable {
                                ContentUnavailableView("Threads are not on this server yet", systemImage: "tray.full", description: Text(u))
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
                IconButton(systemName: "chevron.left", label: "Back to the project chat") { withAnimation(Motion.standard) { tab = .chat } }
                    .accessibilityIdentifier("project.backToChat")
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
        .refreshable { await load() }
        .overlay {
            if files.isEmpty {
                ContentUnavailableView("Nothing in the library yet", systemImage: "square.on.square",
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
            .refreshable { await load() }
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

    private var shownFiles: [ProjectFile] { ProjectFile.filtered(files, category: category, query: "") }

    private var artifactsTab: some View {
        VStack(spacing: 0) {
            pageHeader("Context") {
                Menu {
                    Button("Edit details", systemImage: "pencil") { editing = .details }
                    Button("Edit instructions", systemImage: "text.alignleft") { editing = .instructions }
                    Button("Memories", systemImage: "brain.head.profile") { editing = .knowledge }
                    let pinned = ProjectIndex.shared.isPinned(project.id)
                    Button(pinned ? "Unpin from the menu" : "Pin to the menu", systemImage: pinned ? "pin.slash" : "pin") {
                        Task { await ProjectIndex.shared.setPinned(project, !pinned, store: store) }
                    }
                    Divider()
                    Button("Delete project…", systemImage: "trash", role: .destructive) { confirmRemove = true }
                } label: { RoundIcon(systemName: "ellipsis") }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("Project options")
                .accessibilityIdentifier("project.menu")
            }
            Picker("Show", selection: $filesView) {
                Text("Context").tag(0)
                Text("Artifacts").tag(1)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, Space.l).padding(.bottom, Space.s)
            .accessibilityIdentifier("project.filesView")
            if filesView == 0 {
                ProjectContextView(project: project, files: files, openFile: open,
                                   editDetails: { editing = .details }, editInstructions: { editing = .instructions },
                                   openMemories: { editing = .knowledge },
                                   setInContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                                   removeFile: { removingFile = $0 }, addFiles: { importing = true })
            } else {
                List {
                    if !files.isEmpty {
                        Section {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: Space.s) {
                                    ForEach(ProjectFile.Category.allCases) { c in
                                        Button { withAnimation(Motion.standard) { category = c } } label: {
                                            Text(c.rawValue).font(Typo.calloutStrong)
                                                .padding(.horizontal, Space.l).frame(height: 34)
                                                .foregroundStyle(category == c ? Theme.onAccent : Theme.secondary)
                                                .background(category == c ? Theme.accent : .clear, in: Capsule())
                                                .overlay(Capsule().stroke(category == c ? .clear : Theme.hairline, lineWidth: 1))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: Space.s, leading: Space.l, bottom: Space.s, trailing: Space.l))
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Space.m, alignment: .top)],
                                      alignment: .leading, spacing: Space.l) {
                                ForEach(shownFiles) { f in
                                    Button { open(f) } label: { artifactTile(f) }
                                        .buttonStyle(.plain)
                                        .accessibilityIdentifier("project.artifact.\(f.filename)")
                                }
                            }
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: Space.s, leading: Space.l, bottom: Space.s, trailing: Space.l))
                        }
                    }
                    ProjectInstructionsSection(project: project) { editing = .instructions }
                    Section {
                        Button { editing = .knowledge } label: {
                            Label("Memories", systemImage: "brain.head.profile").frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .foregroundStyle(Theme.ink)
                        .accessibilityIdentifier("project.memories")
                    } footer: { Text("Decisions and lessons kept from this project's chats.") }
                    ProjectFilesSection(files: files, busy: filesBusy, error: filesError,
                                        open: open,
                                        addFiles: { importing = true },
                                        setContext: { f, on in Task { await fileAct { try await Projects.setInContext(store.rpc, file: f, on) } } },
                                        remove: { removingFile = $0 })
                    if let error {
                        Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                    }
                }
                .scrollContentBackground(.hidden)
                .refreshable { await load() }
            }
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

    private func threadScreen(_ c: SessionController) -> some View {
        ChatView(controller: c, openDrawer: closeThread, newSession: closeThread, header: AnyView(threadHeader(c)))
            .id(c.sessionId)
            .background(Theme.bg.ignoresSafeArea())
    }

    private func threadHeader(_ c: SessionController) -> some View {
        let known = model.page?.threads.first { $0.id == c.sessionId } ?? ProjectThreadsCache.shared.threads[c.sessionId]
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

    // MARK: Loading

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            files = Demo.projectFiles
            sessions = [ProjectDetailView.Chat(id: "demo-chat", title: "Plan the Steel cookie sync", running: false,
                                               updatedAt: Date().addingTimeInterval(-600))]
            return
        }
        #endif
        if let v = try? await store.rpc.http("GET", "api/project-memory/overview", query: ["projectId": project.id]) {
            sessions = (v["chats"]?.array ?? []).compactMap { c in
                guard let id = c["id"]?.string else { return nil }
                return ProjectDetailView.Chat(id: id, title: c["title"]?.string ?? "Untitled", running: c["running"]?.bool ?? false,
                                              updatedAt: Dates.parse(c["updatedAt"]), code: c["code"]?.bool ?? false,
                                              preset: c["preset"]?.string)
            }
        }
        files = (try? await Projects.files(store.rpc, projectId: project.id)) ?? []
    }

    /// Opens the file in the artifact viewer, as the Claude app does.
    private func open(_ f: ProjectFile) {
        viewing = ArtifactTarget(id: f.id)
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

/// The project home's bar: four icons, as the Claude app's project screen.
struct ProjectHomeTabBar: View {
    @Binding var tab: ProjectHomeTab
    /// Threads waiting on the person: a count on Threads, as Claude's.
    var waiting = 0
    /// Every tap, before the tab changes (an open thread closes).
    var tapped: (ProjectHomeTab) -> Void = { _ in }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(ProjectHomeTab.allCases) { t in
                Button {
                    tapped(t)
                    withAnimation(Motion.standard) { tab = t }
                } label: {
                    Image(systemName: t.icon)
                        .font(.scaled(size: 20))
                        .frame(height: 24)
                        .overlay(alignment: .topTrailing) {
                            if t == .threads && waiting > 0 {
                                WaitBadge(count: waiting).offset(x: 10, y: -6)
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(tab == t ? Theme.selected : .clear, in: Capsule())
                        .contentShape(Capsule())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel(t.title)
                .accessibilityValue(t == .threads && waiting > 0 ? (waiting == 1 ? "A thread waits on you" : "\(waiting) threads wait on you") : "")
                .accessibilityAddTraits(tab == t ? [.isSelected, .isButton] : .isButton)
                .accessibilityIdentifier("projectTab.\(t.rawValue)")
            }
        }
        .padding(5)
        .frame(height: TabMetrics.barHeight)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
        .shadow(color: .black.opacity(0.08), radius: 14, y: 4)
        .padding(.horizontal, Space.l)
        .padding(.bottom, TabMetrics.barBottom)
    }
}
#endif
