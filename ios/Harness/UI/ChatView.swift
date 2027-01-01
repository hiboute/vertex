import SwiftUI

struct ChatView: View {
    @Environment(\.duoRail) private var duoRail
    #if os(iOS)
    @Environment(\.duoRailRoom) private var railRoom
    #endif
    // Redraw the transcript when Settings > General changes its sizes or detail level.
    @AppStorage(AppPrefs.fontSize) private var fontPx = 0
    @AppStorage(AppPrefs.codeFontSize) private var codePx = 0
    @AppStorage(AppPrefs.transcriptView) private var workDetails = ""
    @Bindable var controller: SessionController
    var openDrawer: () -> Void
    var newSession: () -> Void
    /// The composer's placeholder in place of the default ("Message the project" in a project chat).
    var composerPlaceholder: String? = nil
    /// A header in place of the top bar (the project home's own header).
    var header: AnyView? = nil
    /// A project chat as Claude's: no tool lines, context notices or thread reports between the
    /// replies (the project's "Show activity and stats" turns them back on).
    var quiet: Bool = false
    /// Shown in place of "Nothing here yet" while the chat has no message (an artifact's start panel).
    var emptyState: AnyView? = nil

    @Environment(HarnessStore.self) private var store
    /// Set by a project's home or page: where a thread opens (thread links, "Started a thread").
    @Environment(\.projectThreadNavigation) private var threadNavigation
    /// What this session is to a project (api/project-threads/of): a thread shows its steps card.
    @State private var projectRole: SessionProjectRole?
    /// A project chat's thread links under its replies, by turn (api/project-threads/links).
    @State private var threadLinks: [Int: [ThreadLink]] = [:]
    /// A project chat's emoji under the person's messages, by message key (api/project-threads/reactions).
    @State private var reactions: [String: String] = [:]
    /// A project chat: the person's own emoji and replies on the coordinator's messages.
    @State private var marks = MessageMarks()
    @State private var replyTarget: CoordinatorMessageTarget?
    @State private var replyText = ""
    @State private var text = ""
    @State private var attachments: [SessionController.Attachment] = []
    @State private var onScreen = false
    @State private var showModel = false
    @State private var showRename = false
    @State private var newTitle = ""
    @State private var chatSheet: ChatSheet?
    @State private var showExport = false
    @State private var exporting = false
    @State private var exported: URL?
    @State private var showPermission = false
    @State private var showSubagents = false
    /// A workbench row of the chat menu (continue, share, Markdown, remind).
    @State private var workbench: WorkbenchChatRequest?
    /// A sent message being edited (message-edit plugin).
    @State private var editing: EditDraft?
    /// The draft kept on the server (workbench plugin), so it follows to other devices.
    @State private var draftSync: DraftSync?
    /// A chat (the chat-mode preset): no workspace, mode or permission pickers.
    private var isChat: Bool {
        (controller.status.agentPreset ?? store.sessions[controller.sessionId]?.agentPreset) == ChatMode.preset
    }
    #if os(macOS)
    @State private var tab = "Chat"
    @State private var showFeedback = false
    /// The session's git branch, for the web's branch chip.
    @State private var gitBranch: String?
    @State private var feedbackText = ""
    @AppStorage("mac.logOpen") private var logOpen = false
    @AppStorage("mac.browserOpen") private var browserOpen = false
    #endif

    enum ChatSheet: Identifiable {
        /// The sheets the iPhone Duo's side strip opens directly.
        enum Shortcut { case files, changes, jobs }

        case files, changes, jobs, context, move, file(String), job(String)
        var id: String {
            switch self {
            case .files: "files"; case .changes: "changes"; case .jobs: "jobs"; case .context: "context"; case .move: "move"
            case .file(let p): "file:" + p; case .job(let j): "job:" + j
            }
        }
    }

    private var pending: [PendingRequest] { controller.pending }
    private var approval: PendingRequest? { pending.first { $0.isApproval } }
    private var questions: PendingRequest? { pending.first { !$0.isApproval } }

    var body: some View {
        VStack(spacing: 0) {
            if let header {
                header
            } else {
            TopBar(openDrawer: openDrawer, newSession: nil, trailing: AnyView(trailingButtons)) {
                #if os(macOS)
                // Keep the title and actions reachable in a split window. Let
                // the chips yield first, then truncate the title at its tail.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Space.s) {
                        sessionTitleMenu
                        sessionChips
                    }.fixedSize()
                    sessionTitleMenu
                }
                #else
                // The session as a pill: tinted folder, title; tap for model and permissions.
                Button { UIApplication.dismissKeyboard(); showModel = true } label: {
                    // Hugs its content and stays centered; long titles use the free width, then truncate.
                    HStack(spacing: Space.s) {
                        Image(systemName: "folder").font(.scaled(size: 15, weight: .medium)).foregroundStyle(Theme.brand)
                            .frame(width: Size.composerButton - 8, height: Size.composerButton - 8)
                            .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: Radius.sm + 2, style: .continuous))
                        Text(pillTitle).font(Typo.bodyStrong).lineLimit(1)
                    }
                    .padding(.leading, Space.xs + 2).padding(.trailing, Space.l)
                    .frame(minHeight: Size.iconButton)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("\(controller.title), \(subtitle)")
                .accessibilityHint("Model and permissions")
                .accessibilityIdentifier("chat.model")
                .contextMenu {
                    Button("Rename", systemImage: "pencil") { newTitle = controller.title; showRename = true }
                    if FeatureAvailability.shared.offers(.runners) {
                        Button("Move to a Mac or the Cloud…", systemImage: "arrow.left.arrow.right") { chatSheet = .move }
                    }
                    SessionMenu(session: store.sessions[controller.sessionId]
                                ?? SessionSummary(["sessionId": .string(controller.sessionId)])!,
                                onArchive: newSession)
                }
                #endif
            }
            }

            if let link = controller.subagent {
                SubagentBanner(parentTitle: store.sessions[link.parentSessionId]?.displayTitle
                                   ?? store.projections[link.parentSessionId]?["title"]?.string ?? "",
                               mode: link.mode) { store.open(link.parentSessionId) }
            }

            StatusPanel(status: controller.status, run: { line in Task { await controller.runSlash(line) } }).macColumn()

            #if os(macOS)
            // Chat and Trajectory, as the web's session tabs.
            HStack(spacing: Space.l) {
                ForEach(["Chat", "Trajectory", "Versions"], id: \.self) { t in
                    Button { tab = t } label: { SessionTabLabel(title: t, on: tab == t) }
                }
                // The web's plugin actions beside the session tabs.
                Menu {
                    Button("Browse other plugins", systemImage: "puzzlepiece.extension") {
                        NotificationCenter.default.post(name: .vertexShowSheet, object: RootView.Sheet.plugins)
                    }
                    Button("Create your plugin", systemImage: "plus") { Task { await store.startPluginSession() } }
                } label: { Image(systemName: "ellipsis").foregroundStyle(Theme.secondary) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .help("Plugins")
                Spacer()
            }
            .padding(.horizontal, Space.xl)
            .macColumn()
            .background(Theme.bg)
            // The branch chip: read again when a turn ends, since the agent may switch branches.
            .task(id: "\(controller.sessionId)|\(controller.isRunning)") {
                guard controller.subagent == nil, !controller.root.isEmpty else { gitBranch = nil; return }
                gitBranch = (try? await GitPR.session(store.rpc, sessionId: controller.sessionId, cwd: controller.root))?.branch
            }
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
            if tab == "Trajectory" {
                TrajectoryView(events: controller.transcript.events)
            } else if tab == "Versions" {
                VersionsView(sessionId: controller.sessionId)
            } else {
                transcript
            }
            #else
            transcript
            #endif

            QueueDock(queue: controller.status.queue, running: controller.isRunning) { id, action in
                Task { await controller.updateQueue(id, action) }
            }
            .macColumn()

            // The session's pull request, or Create PR (git-pr-status), above the composer.
            if controller.subagent == nil { GitPRDock(controller: controller).macColumn() }

            if let approval {
                ApprovalCard(request: approval, toolArgs: toolArgs(for: approval)) { allow in
                    Task { await store.answerApproval(approval, allow: allow) }
                }
                .macColumn()
                .transition(.move(edge: .bottom).combined(with: .opacity))
            } else if let link = controller.subagent, controller.isReadOnly {
                ReadOnlyNotice(title: link.readOnlyTitle, message: link.readOnlyBody).macColumn()
            } else {
                // The first message waiting for its place (the Git clone, the setup script).
                if !isChat, FeatureAvailability.shared.offers(.runners) {
                    EnvironmentSetupCard(sessionId: controller.sessionId, running: controller.isRunning).macColumn()
                }
                ReadingBar(sessionId: controller.sessionId)
                if controller.subagent == nil { WorkbenchChatDock(controller: controller, text: $text).macColumn() }
                if let note = draftSync?.note {
                    Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Space.l)
                        .macColumn()
                        .accessibilityIdentifier("composer.draftNote")
                }
                #if os(iOS)
                // The plugins' chips of the web composer toolbar: Sub-agents, Adapter.
                ComposerPluginChips(sessionId: controller.sessionId, running: controller.isRunning).macColumn()
                #endif
                if store.talk.isIn(controller.sessionId), !store.talk.typing {
                    TalkBar().macColumn()
                } else {
                Composer(text: $text, attachments: $attachments,
                         placeholder: controller.isRunning ? "Steer or queue a message" : composerPlaceholder ?? (isChat ? "Ask anything" : "Reply to the agent"),
                         running: controller.isRunning,
                         permission: store.permission(for: controller.sessionId),
                         commands: controller.commands,
                         inSession: true,
                         onCommand: perform,
                         onSend: { steer in send(steer: steer) },
                         onStop: { Task { await controller.stop() } },
                         modelLabel: store.model(for: controller.sessionId).choice?.name,
                         permissionLabel: isChat ? nil : store.presets.first { $0.id == store.permission(for: controller.sessionId) }?.name,
                         currentModel: store.model(for: controller.sessionId).choice,
                         currentEffort: store.model(for: controller.sessionId).effort,
                         onPermissionPick: { p in Task { await controller.setPermission(p) } },
                         onModelPick: { m, e in Task { await controller.selectModel(m, effort: e) } },
                         mentions: mentionSource,
                         onVoice: voiceAction,
                         voiceLive: store.talk.isIn(controller.sessionId))
                    .macColumn()
                }
                #if os(macOS)
                SessionStatsLine(stats: controller.transcript.stats, status: controller.status)
                    .padding(.bottom, Space.s).macColumn()
                #endif
            }
        }
        #if os(macOS)
        // Mac buttons without a style of their own are plain rows, not bezels.
        .buttonStyle(.plain)
        #endif
        .background(Theme.bg.ignoresSafeArea())
        .animation(Motion.sheet, value: approval?.id)
        .fullScreenCover(isPresented: $showSubagents) {
            SubagentsOverview(root: controller.catalogRoot, current: controller.sessionId,
                              onOpenMain: { store.open(controller.catalogRoot) },
                              onOpen: { store.openSubagent($0) })
                .themeGlowOverCover()
        }
        .environment(\.openSubagent, OpenSubagentAction { spawn in
            let root = controller.catalogRoot
            if let e = Subagents.entry(for: spawn, in: Subagents.catalog(store.projections[root])) {
                store.openSubagent(e.link(parent: root))
            } else {
                showSubagents = true
            }
        })
        .task(id: controller.catalogRoot) {
            // The catalog arrives with the projections; poll faster while something runs.
            while !Task.isCancelled {
                await store.refreshSubagents(of: controller.catalogRoot)
                let busy = store.running.contains(controller.catalogRoot) || store.subagentRows(of: controller.catalogRoot).contains(where: \.running)
                try? await Task.sleep(for: .seconds(busy ? 5 : 20))
            }
        }
        .sheet(isPresented: $showModel) {
            let m = store.model(for: controller.sessionId)
            ModelSheet(model: m.choice, effort: m.effort, permission: store.permission(for: controller.sessionId)) { choice, effort, perm in
                Task {
                    if let choice { await controller.selectModel(choice, effort: effort) }
                    if perm != store.permission(for: controller.sessionId) { await controller.setPermission(perm) }
                }
            }
            .presentationDetents([.medium])
        }
        // The draft on the server: read once the chat opens, saved while typing, told on leaving.
        .task(id: controller.sessionId) {
            guard draftSync == nil, !Demo.isOn, controller.subagent == nil else { return }
            let sync = DraftSync(sessionId: controller.sessionId, rpc: store.rpc)
            draftSync = sync
            await sync.open(local: text) { text = $0 }
        }
        .onChange(of: text) { _, new in draftSync?.changed(new) }
        // A reply to one of the coordinator's messages, as Claude's Reply.
        .coordinatorReplyAlert(target: $replyTarget, text: $replyText) { sendReply($0) }
        // A thread of a project shows its steps at the end; a project chat its thread links and reactions.
        .task(id: controller.sessionId) {
            guard controller.subagent == nil else { projectRole = nil; return }
            // Read again while the chat is open: a thread's steps and state move as it works,
            // and the coordinator starts threads and reacts.
            while !Task.isCancelled {
                let role = await ProjectThreads.role(store.rpc, sessionId: controller.sessionId)
                if role != projectRole { projectRole = role }
                guard let role else { break }
                if role.role == .coordinator {
                    let links = await ProjectThreads.links(store.rpc, coordinatorId: controller.sessionId)
                    if links != threadLinks { threadLinks = links }
                    let (r, m) = await ProjectThreads.reactionsAndMarks(store.rpc, coordinatorId: controller.sessionId)
                    if r != reactions { reactions = r }
                    if m != marks { marks = m }
                }
                try? await Task.sleep(for: .seconds(controller.isRunning || role.role == .thread ? 5 : 15))
            }
        }
        .modifier(TalkPresence(sessionId: controller.sessionId, coordinator: projectRole?.role == .coordinator))
        // Read aloud (the Voice plugin): offered once its profile is read; a
        // turn that ends in front of the person reads its last answer when
        // they turned that on; leaving the chat stops the voice.
        .task { if !store.readAloud.loaded { await store.readAloud.refresh(store.rpc) } }
        .onChange(of: controller.isRunning) { was, now in
            // While they talk the voice says it already.
            if was, !now, onScreen, controller.subagent == nil, !store.talk.isLive { store.readAloud.readLast(store.rpc, sessionId: controller.sessionId) }
        }
        .onChange(of: controller.sessionId) { old, _ in store.readAloud.stop(session: old) }
        // Comments made on the Steel page beside the chat land in its composer at once.
        .onChange(of: SteelComments.shared.pending[controller.sessionId]?.id) { _, id in if id != nil, onScreen { takeSteelComments() } }
        .onDisappear {
            store.readAloud.stop(session: controller.sessionId)
            onScreen = false; draftSync?.leave()
            // Left unsent (a plugin's page took the chat's place): back when the chat shows again.
            if !text.isEmpty { store.drafts[controller.sessionId] = text }
            if !attachments.isEmpty { store.draftAttachments[controller.sessionId] = attachments }
        }
        .onAppear {
            onScreen = true
            if let d = store.drafts.removeValue(forKey: controller.sessionId), text.isEmpty { text = d }
            if let a = store.draftAttachments.removeValue(forKey: controller.sessionId), attachments.isEmpty { attachments = a }
            takeSteelComments()
            guard Demo.isOn, controller.subagent == nil, controller.sessionId == Demo.chatId else { return }
            switch Demo.screen {
            case "files": chatSheet = .files
            case "changes": chatSheet = .changes
            case "jobs": chatSheet = .jobs
            case "job": chatSheet = .job("bash-1")
            case "export": showExport = true
            case "model": showModel = true
            case "subagents": showSubagents = true
            case "remind": workbench = .remind
            case "share-link": workbench = .share
            default: break
            }
        }
        .environment(\.openFile, OpenFileAction { chatSheet = .file($0) })
        .environment(\.openJob, OpenJobAction { chatSheet = .job($0) })
        // Runners & environments removed since: Move session closes.
        .onChange(of: FeatureAvailability.shared.offers(.runners)) { _, on in
            if !on, case .move? = chatSheet { chatSheet = nil }
        }
        .sheet(item: $chatSheet) { s in
            Group {
            switch s {
            case .files: FilesView(controller: controller)
            case .changes: ChangesView(controller: controller)
            case .file(let p): FileSheet(controller: controller, path: p)
            case .job(let j): JobSheet(controller: controller, jobId: j)
            case .jobs: JobsView()
            case .context: ContextDetails(status: controller.status)
            case .move: MoveSessionView(sessionId: controller.sessionId)
            }
            }
            .dsSheet()
        }
        .workbenchChat($workbench, sessionId: controller.sessionId, title: controller.title)
        .sheet(item: $editing) { d in
            EditMessageSheet(draft: d) { text in
                branch { try await MessageTree.edit(store.rpc, sessionId: controller.sessionId, eventSeq: d.seq,
                                                    blockIndex: d.block, text: text) }
            }
        }
        .confirmationDialog("Permission", isPresented: $showPermission, titleVisibility: .visible) {
            ForEach(store.presets) { p in
                Button(p.id == store.permission(for: controller.sessionId) ? "\(p.name) (current)" : p.name,
                       role: p.id == "danger-full-access" ? .destructive : nil) {
                    Task { await controller.setPermission(p.id) }
                }
            }
        } message: {
            Text("Switch the permission preset (sandbox mode + approval policy). Full access runs commands outside the workspace without asking.")
        }
        .confirmationDialog("Export this session", isPresented: $showExport, titleVisibility: .visible) {
            Button("Session archive (.zip)") { Task { await export(archive: true) } }
            Button("Transcript as Markdown") { Task { await export(archive: false) } }
        } message: {
            Text("The archive is the host's full log with attachments, the same file as the /export command.")
        }
        .sheet(item: Binding(get: { exported.map(ExportedFile.init) }, set: { if $0 == nil { exported = nil } })) { f in
            ShareSheet(items: [f.url]).presentationDetents([.medium, .large])
        }
        .overlay {
            if exporting {
                ProgressView("Preparing export…").padding(20)
                    .dsCard()
            }
        }
        .alert("Rename session", isPresented: $showRename) {
            TextField("Title", text: $newTitle)
            Button("Cancel", role: .cancel) {}
            Button("Save") { Task { await store.rename(controller.sessionId, to: newTitle) } }
        }
    }

    #if os(macOS)
    private var sessionTitleMenu: some View {
        Menu {
            Button("Rename…", systemImage: "pencil") { newTitle = controller.title; showRename = true }
            SessionMenu(session: store.sessions[controller.sessionId]
                        ?? SessionSummary(["sessionId": .string(controller.sessionId)])!,
                        onArchive: newSession)
            Divider()
            if controller.status.context.fraction != nil || controller.status.tokens != nil {
                Button(ContextDetails.menuTitle(controller.status), systemImage: "gauge.with.dots.needle.33percent") { chatSheet = .context }
            }
            Button("Files", systemImage: "folder") { chatSheet = .files }
            Button("Changes", systemImage: "plus.forwardslash.minus") { chatSheet = .changes }
            Button("Jobs", systemImage: "terminal") { chatSheet = .jobs }
            Divider()
            // Continue this chat on a Mac, or back in the cloud (environments' move).
            if FeatureAvailability.shared.offers(.runners) {
                Button("Move to a Mac or the Cloud…", systemImage: "arrow.left.arrow.right") { chatSheet = .move }
            }
            Button("Export…", systemImage: "square.and.arrow.up") { showExport = true }
            WorkbenchChatMenuItems(request: $workbench)
        } label: {
            HStack(spacing: 5) {
                Text(controller.title).font(.ui(size: 14, weight: .medium)).lineLimit(1)
                Image(systemName: "chevron.down").font(.ui(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, 8).frame(height: 28)
            .contentShape(Rectangle())
        }
        .menuIndicator(.hidden)
        .foregroundStyle(Theme.ink)
        .help(controller.title)
        .accessibilityIdentifier("chat.title.\(controller.sessionId)")
    }

    @ViewBuilder private var sessionChips: some View {
        if !isChat {
            if let p = controller.status.agentPreset, p != "standard", !p.isEmpty {
                HeaderChip(text: p.split(separator: "-").map { $0.capitalized }.joined(separator: " "), icon: "person.2")
            }
            HeaderChip(text: controller.status.planActive ? "Plan mode" : "Standard mode",
                       icon: controller.status.planActive ? "list.bullet.clipboard" : "circle.dashed")
            if let ws = store.workspace(for: controller.sessionId)?.title, !ws.isEmpty {
                HeaderChip(text: ws, icon: "folder", tint: Theme.success)
            }
        }
        if let b = gitBranch, !b.isEmpty {
            HeaderChip(text: b, icon: "arrow.triangle.branch", tint: .pink)
        }
    }
    #endif

    /// The threads-style subagents button (only when there are subagents), then the menu.
    private var trailingButtons: some View {
        // A row in the header, a column in the iPhone Duo's side strip (DuoRail).
        (duoRail == nil ? AnyLayout(HStackLayout(spacing: Space.s)) : AnyLayout(VStackLayout(spacing: Space.s))) {
            let rows = store.subagentRows(of: controller.catalogRoot)
            if !rows.isEmpty {
                SubagentsButton(count: rows.count, running: rows.filter(\.running).count) {
                    UIApplication.dismissKeyboard(); showSubagents = true
                }
            }
            #if os(macOS)
            // The web header's … menu.
            Menu {
                Button("Download session log", systemImage: "arrow.down.to.line") { Task { await export(archive: true) } }
                Button("Export as Markdown", systemImage: "doc.richtext") { Task { await export(archive: false) } }
                Button("Feedback…", systemImage: "paperplane") { feedbackText = ""; showFeedback = true }
            } label: { Image(systemName: "ellipsis").foregroundStyle(Theme.secondary) }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .help("More")
            .alert("Feedback", isPresented: $showFeedback) {
                TextField("What went well or wrong in this session?", text: $feedbackText)
                Button("Cancel", role: .cancel) {}
                Button("Send") {
                    let t = feedbackText.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !t.isEmpty { Task { await controller.runSlash("/feedback " + t) } }
                }
            } message: { Text("Recorded with this session, as the web's Feedback.") }
            // The web app's header shortcuts: the session's files, changes and jobs.
            MacIconButton("folder", help: "Files") { chatSheet = .files }
            MacIconButton("plus.forwardslash.minus", help: "Changes") { chatSheet = .changes }
            MacIconButton("terminal", help: controller.jobs.contains(where: \.isRunning) ? "Jobs (running)" : "Jobs") { chatSheet = .jobs }
            MacIconButton("cube", help: logOpen ? "Hide the session log" : "Session log") {
                withAnimation(Motion.standard) { logOpen.toggle(); if logOpen { browserOpen = false } }
            }
            #else
            if duoRail != nil {
                // The iPhone Duo's side strip holds the menu's shortcuts, as the Mac header, as
                // many as fit above the tabs (they stay in the menu). New session is the Chat or Code tab.
                let shown = railShortcuts(subagents: !rows.isEmpty)
                if shown.contains(.files) {
                    IconButton(systemName: "folder", label: "Files") { UIApplication.dismissKeyboard(); chatSheet = .files }
                        .accessibilityIdentifier("chat.rail.files")
                }
                if shown.contains(.changes) {
                    IconButton(systemName: "plus.forwardslash.minus", label: "Changes") { UIApplication.dismissKeyboard(); chatSheet = .changes }
                        .accessibilityIdentifier("chat.rail.changes")
                }
                if shown.contains(.jobs) {
                IconButton(systemName: "terminal", label: controller.jobs.contains(where: \.isRunning) ? "Jobs (running)" : "Jobs") {
                    UIApplication.dismissKeyboard(); chatSheet = .jobs
                }
                .overlay(alignment: .topTrailing) {
                    if controller.jobs.contains(where: \.isRunning) {
                        Circle().fill(Theme.brand).frame(width: 8, height: 8).offset(x: -6, y: 6)
                    }
                }
                .accessibilityIdentifier("chat.rail.jobs")
                }
            }
            chatMenu
            #endif
        }
    }

    #if os(iOS)
    /// The menu's shortcuts that fit in the iPhone Duo's side strip beside the subagents
    /// button, the menu and the Steel globe: Files first, then Jobs, then Changes (code sessions).
    private func railShortcuts(subagents: Bool) -> Set<ChatSheet.Shortcut> {
        let slot = Size.iconButton + Space.s
        // The strip pill's padding, less one spacing: n buttons take n slots.
        let fit = railRoom.isFinite ? Int((railRoom - Space.s * 2 + Space.s) / slot) : 99
        let globe = SteelAvailability.offered(store) ? 1 : 0
        let free = fit - 1 - (subagents ? 1 : 0) - globe
        let order: [ChatSheet.Shortcut] = isChat ? [.files, .jobs] : [.files, .jobs, .changes]
        return Set(order.prefix(max(0, free)))
    }
    #endif

    private var chatMenu: some View {
        Menu {
            // The full title, which the header pill may shorten.
            Section(controller.title) {
                Button("New session", systemImage: "square.and.pencil") { newSession() }
            }
            Divider()
            if controller.status.context.fraction != nil || controller.status.tokens != nil {
                Button(ContextDetails.menuTitle(controller.status), systemImage: "gauge.with.dots.needle.33percent") { chatSheet = .context }
            }
            Button("Files", systemImage: "folder") { chatSheet = .files }
            Button("Changes", systemImage: "plus.forwardslash.minus") { chatSheet = .changes }
            Button(controller.jobs.contains(where: \.isRunning) ? "Jobs (running)" : "Jobs", systemImage: "terminal") { chatSheet = .jobs }
            Divider()
            Button("Export…", systemImage: "square.and.arrow.up") { showExport = true }
            if controller.subagent == nil { WorkbenchChatMenuItems(request: $workbench) }
        } label: {
            RoundIcon(systemName: "ellipsis")
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Session menu")
        .simultaneousGesture(TapGesture().onEnded { UIApplication.dismissKeyboard() })
    }

    /// + menu rows the composer hands back.
    private func perform(_ action: CommandRow.Action) {
        switch action {
        case .run(let line): Task { _ = await controller.send(line, attachments: []) }
        case .permission: showPermission = true
        case .model: showModel = true
        case .export: Task { await export(archive: true) }
        default: break
        }
    }

    private func export(archive: Bool) async {
        exporting = true
        defer { exporting = false }
        do { exported = archive ? try await controller.exportArchive() : try controller.exportMarkdown() }
        catch { store.report(error) }
    }

    /// The title without a leading workspace name the folder icon already stands for.
    private var pillTitle: String {
        let t = controller.title
        guard let ws = store.workspace(for: controller.sessionId)?.title, !ws.isEmpty,
              t.count > ws.count + 1, t.lowercased().hasPrefix(ws.lowercased()) else { return t }
        let rest = t.dropFirst(ws.count).drop { " :-·".contains($0) }
        return rest.isEmpty ? t : String(rest)
    }

    private var subtitle: String {
        let m = store.model(for: controller.sessionId)
        let effort = m.choice?.efforts.first { $0.id == m.effort }?.name
        let ws = store.workspace(for: controller.sessionId)?.title
        return [m.choice?.name, effort, ws].compactMap { $0 }.joined(separator: " · ")
    }

    private func userFooter(id: String, text: String) -> some View {
        let seq = Int(id.dropFirst())
        #if os(macOS)
        let canBranch = controller.subagent == nil && seq != nil
        #else
        let canBranch = false
        #endif
        return UserMessageFooter(
            text: text, time: controller.transcript.meta[id]?.time,
            onRetry: canBranch ? seq.flatMap { s in controller.transcript.turn(ofUserSeq: s) }.map { turn -> () -> Void in
                { branch { try await MessageTree.retry(store.rpc, sessionId: controller.sessionId, turn: turn) } }
            } : nil,
            onEdit: canBranch ? seq.flatMap { s in controller.transcript.textBlockIndex(ofUserSeq: s).map { (s, $0) } }.map { p -> () -> Void in
                { editing = EditDraft(seq: p.0, block: p.1, text: text) }
            } : nil)
    }

    /// Opens the branch an edit or a retry made.
    private func branch(_ make: @escaping () async throws -> String?) {
        Task {
            do { if let sid = try await make() { store.open(sid) } }
            catch { store.report(error) }
        }
    }

    /// The event seq of a reply item ("t<seq>.<block>").
    static func seq(of itemId: String) -> Int? {
        guard itemId.hasPrefix("t") else { return nil }
        return Int(itemId.dropFirst().prefix { $0.isNumber })
    }

    /// Opens a thread a "Started a thread" card names: in the project's home when it is shown,
    /// otherwise as any session.
    private func openThread(_ sessionId: String) {
        if let threadNavigation { threadNavigation.openThread(sessionId) } else { store.open(sessionId) }
    }

    /// The newest work group: after it, only replies (no user message yet).
    private var lastActivityId: String? {
        for item in controller.transcript.items.reversed() {
            switch item {
            case .activity(let id, _): return id
            case .user: return nil
            default: continue
            }
        }
        return nil
    }

    private func reactTo(_ md: String, _ emoji: String) {
        Task {
            do {
                try await ProjectThreads.reactToMessage(store.rpc, coordinatorId: controller.sessionId, key: ThreadReactions.replyKey(md), emoji: emoji)
                marks = await ProjectThreads.reactionsAndMarks(store.rpc, coordinatorId: controller.sessionId).1
            } catch { store.report(error) }
        }
    }

    private func sendReply(_ target: CoordinatorMessageTarget) {
        let t = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        replyTarget = nil
        guard !t.isEmpty else { return }
        Task {
            do {
                let quote = target.text.replacingOccurrences(of: #"[*_`#>\[\]]"#, with: "", options: .regularExpression).replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                try await ProjectThreads.replyToMessage(store.rpc, coordinatorId: controller.sessionId, key: ThreadReactions.replyKey(target.text), quote: quote, text: t)
                marks = await ProjectThreads.reactionsAndMarks(store.rpc, coordinatorId: controller.sessionId).1
            } catch { store.report(error) }
        }
    }

    private var transcriptRows: some View {
        LazyVStack(alignment: .leading, spacing: Space.l) {
            if controller.transcript.hasMore {
                Button(controller.loadingOlder ? "Loading…" : "Load earlier messages") {
                    Task {
                        // The older messages go above what is on screen: stay where the person was reading.
                        let top = firstMessageId
                        await controller.loadOlder()
                        if top != firstMessageId { readingFrom = top }
                    }
                }
                .disabled(controller.loadingOlder)
                .font(Typo.footnote).foregroundStyle(Theme.accentText)
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            if !controller.loaded {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if controller.transcript.items.isEmpty && controller.transcript.live == nil && !controller.isRunning {
                if let emptyState {
                    emptyState
                        .frame(maxWidth: .infinity)
                        .padding(.top, Space.xl)
                } else {
                    EmptyState("Nothing here yet", systemImage: "text.bubble",
                                           description: Text("Send a message to start this session."))
                        .padding(.top, 60)
                }
            }
            ForEach(controller.transcript.items) { item in
                switch item {
                case .user(let id, let t, let imgs):
                    VStack(alignment: .trailing, spacing: 2) {
                        UserBubble(text: t, images: imgs, controller: controller)
                        if let emoji = reactions[ThreadReactions.key(t)] { ReactionChip(emoji: emoji) }
                        if !t.isEmpty { userFooter(id: id, text: t) }
                    }
                case .activity(let id, let g):
                    if quiet {
                        EmptyView()
                    } else if g.tools.contains(where: { ThreadStart.isStartThread($0.name) }) {
                        // The coordinator's start_thread calls, each as a card that opens its thread.
                        VStack(alignment: .leading, spacing: Space.m) {
                            ActivityView(group: g, latest: id == lastActivityId)
                            ForEach(ThreadStart.all(in: g)) { s in ThreadStartedCard(start: s, open: openThread) }
                        }
                    } else {
                        ActivityView(group: g, latest: id == lastActivityId)
                    }
                case .text(let id, let md):
                    VStack(alignment: .leading, spacing: Space.s) {
                        if projectRole?.role == .coordinator {
                            CoordinatorMessage(text: md, marks: marks, react: { e in reactTo(md, e) },
                                               reply: { replyText = ""; replyTarget = CoordinatorMessageTarget(text: md) })
                        } else {
                            MarkdownView(text: md)
                        }
                        if let m = controller.transcript.meta[id], m.turnTokens != nil || m.turnSeconds != nil {
                            ReplyFooter(text: md, meta: m, onBranch: Self.seq(of: id).map { seq in
                                { Task { await store.fork(controller.sessionId, atSeq: seq) } }
                            }, rating: m.messageId.flatMap { controller.feedback(for: $0)?.rating },
                            onRate: m.messageId.map { mid -> (String) -> Void in { r in Task { await controller.rate(mid, r) } } },
                            readAloud: m.messageId.map { (controller.sessionId, $0) })
                        }
                        // The threads this turn started or named, under its last reply.
                        if let n = controller.transcript.turnOfReply[id], let links = threadLinks[n] {
                            VStack(alignment: .leading, spacing: Space.xs) {
                                ForEach(links) { l in ThreadLinkRow(link: l, open: openThread) }
                            }
                        }
                    }
                case .notice(let id, let t, let err):
                    if quiet && !err {
                        EmptyView()
                    } else if let report = controller.transcript.threadReports[id] {
                        ThreadReportRow(report: report)
                    } else {
                        NoticeView(text: t, isError: err)
                    }
                }
            }
            if let live = controller.transcript.live { LiveReplyView(live: live, since: controller.transcript.turnStartedAt ?? live.startedAt) }
            else if controller.isRunning && approval == nil {
                ElapsedWorkingLabel(text: "Working", since: controller.transcript.turnStartedAt)
            }
            if approval != nil {
                HStack(spacing: 8) {
                    StatusDot(color: Theme.warn)
                    Text("Paused, waiting for your approval")
                }
                .font(Typo.callout).foregroundStyle(Theme.warnText)
            }
            if let q = questions {
                QuestionCard(request: q) { answers in
                    Task { await store.answerQuestions(q, answers: answers) }
                }
            }
            if let e = controller.sendError { NoticeView(text: e, isError: true) }
            // A thread's steps, as Claude's: a quiet card at the end of its conversation.
            if let role = projectRole, role.role == .thread, let p = role.progress {
                ThreadStepsCard(progress: p)
            }
        }
        .padding(.horizontal, Space.xl).padding(.top, Space.m).padding(.bottom, Space.m)
        .macColumn()
        .foregroundStyle(Theme.ink)
    }

    @State private var followsReplies = true
    /// The message to keep at the top once older ones are added above it.
    @State private var readingFrom: String?

    /// The oldest message on screen (a work group's id changes when older steps join it).
    private var firstMessageId: String? {
        controller.transcript.items.first {
            switch $0 { case .user, .text: true; default: false }
        }?.id
    }

    private var transcript: some View {
        TranscriptViewport(following: $followsReplies, keep: $readingFrom) { transcriptRows }
            .id(controller.sessionId)
            .onChange(of: controller.sessionId) { followsReplies = true }
            .onChange(of: pending.count) { old, new in
                if new > old { UIApplication.dismissKeyboard() }
            }
    }

    private func toolArgs(for p: PendingRequest) -> JSONValue? {
        guard case .approval(_, let callId?, _) = p.kind else { return nil }
        for item in controller.transcript.items.reversed() {
            if case .activity(_, let g) = item, let t = g.tools.first(where: { $0.id == callId }) { return t.arguments }
        }
        return nil
    }

    /// The Mac's @ mentions: the files of this session's workspace (none in a
    /// chat or a sub-agent). The phone keeps its composer as it is.
    private var mentionSource: MentionSource? {
        #if os(macOS)
        guard controller.subagent == nil, !isChat, !controller.root.isEmpty else { return nil }
        return MentionSource.shared(rpc: store.rpc, scope: controller.sessionId, root: controller.root)
        #else
        return nil
        #endif
    }

    /// The Steel browser's comments on its page, with their screenshots, after what is typed.
    private func takeSteelComments() {
        guard let c = SteelComments.shared.take(controller.sessionId) else { return }
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        text = typed.isEmpty ? c.text : typed + "\n\n" + c.text
        attachments += c.shots.map { SessionController.Attachment(name: $0.name, data: $0.png, kind: .image(mediaType: "image/png")) }
    }

    /// Talk mode, in the chat of a project whose server has a voice.
    private var voiceAction: (() -> Void)? {
        guard store.talk.available, controller.subagent == nil, let role = projectRole, role.role == .coordinator else { return nil }
        return {
            let talk = store.talk
            if talk.isIn(controller.sessionId) { withAnimation(Motion.standard) { talk.typing = false }; return }
            store.readAloud.stop()
            Haptics.tap()
            withAnimation(Motion.standard) { talk.start(projectId: role.projectId, sessionId: controller.sessionId, auth: store.auth) }
        }
    }

    private func send(steer: Bool) {
        followsReplies = true
        let t = text, a = attachments
        text = ""; attachments = []
        Task {
            guard !(await controller.send(t, attachments: a, steer: steer)) else { return }
            // Not sent: back in the field, before anything typed meanwhile. A chat left
            // meanwhile finds it there when it opens again.
            guard onScreen else {
                if !t.isEmpty { store.drafts[controller.sessionId] = t }
                return
            }
            text = text.isEmpty ? t : t + "\n" + text
            attachments = a + attachments
        }
    }
}

struct ExportedFile: Identifiable { var url: URL; var id: String { url.path } }

struct EditDraft: Identifiable {
    var seq: Int
    var block: Int
    var text: String
    var id: Int { seq }
}

/// Edit a sent message: Cancel / Save below the box, as the plugin's Claude layout.
struct EditMessageSheet: View {
    @State var draft: EditDraft
    var save: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            Text("Edit message").font(Typo.title)
            Text("The conversation rewinds to this message and continues from your new text in a new version.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
            TextEditor(text: $draft.text)
                .font(Typo.body).frame(minHeight: 140)
                .padding(6)
                .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Theme.hairline))
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save") { save(draft.text); dismiss() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(Space.xl)
        .frame(minWidth: 520)
    }
}

#if os(iOS)
/// UIActivityViewController, for files (SwiftUI's ShareLink needs the item up front).
struct ShareSheet: UIViewControllerRepresentable {
    var items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
#else
/// The Mac's export: share it, or show it in the Finder.
struct ShareSheet: View {
    var items: [Any]
    @Environment(\.dismiss) private var dismiss
    private var url: URL? { items.first as? URL }

    var body: some View {
        VStack(spacing: Space.l) {
            Text(url?.lastPathComponent ?? "Export").font(Typo.title)
            if let url {
                HStack(spacing: Space.m) {
                    ShareLink(item: url) { Label("Share…", systemImage: "square.and.arrow.up") }
                    Button { NSWorkspace.shared.activateFileViewerSelecting([url]) } label: { Label("Show in Finder", systemImage: "folder") }
                }
            }
            Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
        }
        .padding(Space.xxl)
        .frame(minWidth: 380)
    }
}
#endif

/// Follow the measured end of the rendered conversation. The streaming row,
/// final Markdown, footer and keyboard can all change height independently.
struct TranscriptViewport<Rows: View>: View {
    @Binding var following: Bool
    /// A row to put back at the top, after older ones were added above it.
    @Binding var keep: String?
    @ViewBuilder var rows: () -> Rows
    @State private var nearEnd = true
    @State private var pace = FollowPace()

    /// Scrolls to the end after a height change. Scrolling draws other rows, whose measured
    /// heights change the content's height again: done inside the layout each time, this
    /// never ended in a short viewport and froze the app. Only the first of a burst is immediate.
    private func follow(_ proxy: ScrollViewProxy, height: CGFloat? = nil) {
        guard following else { return }
        switch pace.next(height: height, now: .now) {
        case .skip: break
        case .now: proxy.scrollTo("end", anchor: .bottom)
        case .soon:
            Task {
                try? await Task.sleep(for: .milliseconds(30))
                pace.waiting = false
                if following { proxy.scrollTo("end", anchor: .bottom) }
            }
        }
    }

    var body: some View {
        GeometryReader { viewport in
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        rows()
                        // Keep the scroll target outside LazyVStack so it is always present.
                        Color.clear.frame(height: 1).id("end")
                    }
                    .frame(minHeight: viewport.size.height, alignment: .bottom)
                    .onGeometryChange(for: Bool.self, of: {
                        $0.frame(in: .scrollView).maxY <= viewport.size.height + 24
                    }) { near in
                        nearEnd = near
                        if #unavailable(iOS 18), near { following = true }
                    }
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height in
                        follow(proxy, height: height)
                    }
                    #if os(macOS)
                    .background(PersonScroll(following: $following))
                    #endif
                }
                .scrollDismissesKeyboard(.interactively)
                #if os(iOS)
                .modifier(ReadingPosition(following: $following, nearEnd: nearEnd))
                #else
                .defaultScrollAnchor(.bottom)
                #endif
                .onChange(of: viewport.size.height) { _, _ in
                    follow(proxy)
                }
                .onChange(of: following) { _, follow in
                    if follow { proxy.scrollTo("end", anchor: .bottom) }
                }
                .onChange(of: keep) { _, id in
                    guard let id else { return }
                    following = false
                    proxy.scrollTo(id, anchor: .top)
                    keep = nil
                }
                .overlay(alignment: .bottom) {
                    if !following && !nearEnd {
                        Button {
                            following = true
                            // Rows not drawn yet only have a guessed height: the first jump can stop
                            // short of the end, so go again once they are measured.
                            Task {
                                for _ in 0..<4 {
                                    try? await Task.sleep(for: .milliseconds(80))
                                    guard following else { return }
                                    proxy.scrollTo("end", anchor: .bottom)
                                }
                            }
                        } label: {
                            Image(systemName: "arrow.down").font(.scaled(size: 15, weight: .semibold))
                                .foregroundStyle(Theme.ink)
                                .frame(width: 36, height: 36)
                                .background(Theme.surface, in: Circle())
                                .overlay(Circle().stroke(Theme.hairline, lineWidth: 1))
                                .shadow(color: .black.opacity(0.1), radius: 8, y: 2)
                                .frame(width: 44, height: 44)
                                .contentShape(Circle())
                        }
                        .padding(.bottom, Space.xs)
                        .transition(.opacity)
                        .buttonStyle(.plain)
                        .help("Go to the latest message")
                        .accessibilityLabel("Go to the latest message")
                        .accessibilityIdentifier("chat.latest")
                    }
                }
                .animation(Motion.standard, value: following || nearEnd)
            }
        }
    }
}

/// When the transcript scrolls to its end as its height changes: at once after a pause, then
/// one at a time, and no more once the height only goes back and forth between the same values.
final class FollowPace {
    enum Step { case now, soon, skip }
    /// A `soon` scroll is on its way; the changes until then are covered by it.
    var waiting = false
    private var last: Date?
    private var heights: [Int] = []

    func next(height: CGFloat?, now: Date) -> Step {
        let burst = last.map { now.timeIntervalSince($0) < 0.25 } ?? false
        if !burst { heights = [] }
        if let height {
            let h = Int(height.rounded())
            guard heights.filter({ $0 == h }).count < 2 else { last = now; return .skip }
            heights.append(h)
            if heights.count > 24 { heights.removeFirst() }
        }
        guard burst else { last = now; return .now }
        guard !waiting else { return .skip }
        last = now
        waiting = true
        return .soon
    }
}

#if os(iOS)
/// Pause while reading older messages and resume on returning to the end.
private struct ReadingPosition: ViewModifier {
    @Binding var following: Bool
    let nearEnd: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.onScrollPhaseChange { old, phase, context in
                if phase == .interacting {
                    following = false
                } else if phase == .idle && (old == .interacting || old == .decelerating) {
                    let g = context.geometry
                    following = g.contentSize.height - g.visibleRect.maxY <= 24
                }
            }
        } else {
            content.simultaneousGesture(DragGesture().onChanged { value in
                if !nearEnd && value.translation.height > 0 { following = false }
            })
        }
    }
}
#endif

/// One of the Mac's session tabs (Chat, Trajectory, Versions), underlined when open.
/// Its own view so the compiler checks it apart from the long chat body.
private struct SessionTabLabel: View {
    let title: String
    let on: Bool

    var body: some View {
        Text(title).font(Typo.callout)
            .foregroundStyle(on ? Theme.ink : Theme.secondary)
            .padding(.vertical, 6)
            .overlay(alignment: .bottom) { Rectangle().fill(on ? Theme.ink : Color.clear).frame(height: 2) }
    }
}

/// The Reply alert of a coordinator message, as its own modifier: inline in the
/// chat body it pushed that expression past the type checker's time limit.
private extension View {
    func coordinatorReplyAlert(target: Binding<CoordinatorMessageTarget?>, text: Binding<String>,
                               send: @escaping (CoordinatorMessageTarget) -> Void) -> some View {
        let shown = Binding<Bool>(get: { target.wrappedValue != nil }, set: { if !$0 { target.wrappedValue = nil } })
        return alert("Reply to this message", isPresented: shown, presenting: target.wrappedValue) { (t: CoordinatorMessageTarget) in
            TextField("Your reply", text: text)
            Button("Cancel", role: .cancel) { target.wrappedValue = nil }
            Button("Send") { send(t) }
        } message: { (t: CoordinatorMessageTarget) in
            Text(String(t.text.prefix(140)))
        }
    }
}
