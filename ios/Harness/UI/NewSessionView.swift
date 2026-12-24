import SwiftUI

struct NewSessionView: View {
    var openDrawer: () -> Void
    /// The iPhone's Chat tab (a conversation) or the Code tab's new session screen.
    enum Style { case chat, code }
    var style: Style = .code
    /// The Code tab's back button (nil: the menu button opens the drawer).
    var back: (() -> Void)? = nil
    /// Preselected from the Code tab's Environments row.
    var initialEnvironment: HarnessEnvironment? = nil
    /// Chat: the project the chat starts in (from the Projects tab), and how to leave it.
    var project: HarnessProject? = nil
    var clearProject: () -> Void = {}
    /// Code: started from a project's "New code session" (its linked repository in a Coder
    /// sandbox, or its own folder).
    var start: ProjectCodeStart? = nil
    /// Code: the task typed in a Code screen's bottom bar (the project's comes in `start`). With
    /// `send` the session starts as soon as the place is known, as the Claude app's Code composer.
    var draft: CodeDraft? = nil

    @Environment(HarnessStore.self) private var store
    @State private var text = ""
    @State private var attachments: [SessionController.Attachment] = []
    @State private var showWorkspaces = false
    @State private var showModel = false
    @State private var permission: String?
    @State private var model: ModelChoice?
    @State private var effort: String?
    @State private var sending = false
    // git-pr-status, for a workspace that is a GitHub clone.
    @State private var branches: GitPR.Branches?
    @State private var choice: GitPR.Choice?
    @State private var work: GitPR.Work?
    @State private var showBranches = false
    @State private var showWork = false
    /// The Sub-agents chip's pick (plugins/subagent-models), saved once the session is made.
    @State private var subagentChoice: SubagentModels.Route?

    private var workspace: Workspace? { store.workspaces.first { $0.id == store.selectedWorkspaceId } }
    /// The environment the session starts in (nil: Default, the server workspace).
    @State private var environment: HarnessEnvironment?
    /// The picker's Sandboxed switch, kept across launches as the web keeps it.
    @AppStorage(HarnessEnvironments.sandboxedKey) private var sandboxedSaved = false
    /// A project's code session sets the switch for this screen only, not the kept choice.
    @State private var sandboxOverride: Bool?
    private var sandboxed: Bool { sandboxOverride ?? sandboxedSaved }
    private var sandboxedBinding: Binding<Bool> {
        Binding(get: { sandboxed }, set: { sandboxOverride = nil; sandboxedSaved = $0 })
    }
    /// "Getting … ready" / "Setting up environment…" while the environment starts.
    @State private var environmentNote: String?
    /// A sandbox being made for this send: its steps, shown above the composer.
    @State private var sandboxProgress: SandboxProgress?
    /// Cloud: the repositories this session starts with (the environment's by default).
    @State private var repos: [String] = []
    @State private var editingRepos: HarnessEnvironment?
    /// What the harness says about sources (modes, recent repositories); an older harness keeps
    /// the folder and repository chips.
    @State private var sourceState = SessionSourceState()
    /// Folder or Git, kept across launches.
    @AppStorage("newSession.sourceMode") private var sourceModeRaw = SessionSourceMode.git.rawValue
    /// Git mode: the repository, branch and new-branch switch of the Work in sheet.
    @State private var git: GitSource?
    #if os(macOS)
    @Environment(Connection.self) private var connection
    #else
    @Environment(\.padLayout) private var pad
    @Environment(\.duoMenuPinned) private var menuPinned
    @Environment(\.duoInner) private var duoInner
    /// The Macs running Vertex, for a Mac's recent folders in the Work in sheet.
    @State private var devices: [HarnessDevice] = []
    #endif

    /// Default with no repository starts in this workspace (no folder chip on Cloud).
    private var defaultWorkspace: Workspace? { workspace ?? store.workspaces.first }
    private var isCloud: Bool { environment.map(\.isCloud) ?? true }
    /// Branches (git-pr-status) follow the picked repository: its clone on the
    /// server, when exactly one is picked and already cloned.
    private var gitPath: String? {
        guard isCloud, repos.count == 1 else { return nil }
        return store.workspaces.first { $0.path.hasSuffix("/" + repos[0]) }?.path
    }
    private var ready: Bool {
        // Without Runners & environments a plain session starts in a workspace, made in the server's home when there is none.
        style == .chat || !runnersOn || environment != nil || !repos.isEmpty || defaultWorkspace != nil || pickedGit != nil
    }

    /// Runners & environments (FeatureAvailability): without it there is no place, repository,
    /// sandbox or Git source to pick, only the workspace a plain session starts in.
    private var runnersOn: Bool { FeatureAvailability.shared.offers(.runners) }

    /// The place chip is followed by the source chip (Folder or Git) on a harness that knows Git
    /// sources; the phone and the iPad only (the Mac app has its own row).
    private var usesSources: Bool {
        #if os(iOS)
        return style == .code && runnersOn && sourceState.supportsGit
        #else
        return false
        #endif
    }

    /// Sandboxed, and this harness can sandbox something.
    private var sandboxOn: Bool { sandboxed && sourceState.sandbox.any }

    /// What the place offers: a sandbox is Git only; Cloud Default as the state says.
    private var placeModes: [SessionSourceMode] {
        if sandboxOn { return [.git] }
        return environment?.modes ?? sourceState.defaultModes
    }

    private var sourceMode: SessionSourceMode {
        let m = SessionSourceMode(rawValue: sourceModeRaw) ?? .git
        return placeModes.contains(m) ? m : (placeModes.first ?? .git)
    }

    private var sourceModeBinding: Binding<SessionSourceMode> {
        Binding(get: { sourceMode }, set: { sourceModeRaw = $0.rawValue })
    }

    /// The repository the session starts from (Git mode with one picked), nil otherwise.
    private var pickedGit: GitSource? { usesSources && sourceMode == .git ? git : nil }

    var body: some View {
        layout
        .background(Theme.bg.ignoresSafeArea())
        .sheet(isPresented: $showBranches) {
            if let b = branches {
                BranchPickerSheet(info: b, current: choice ?? .new(base: b.defaultBranch)) { choice = $0 }.dsSheet()
            }
        }
        .sheet(isPresented: $showWork) {
            if let work {
                GitHubWorkSheet(work: work, start: { draft, picked in
                    text = draft
                    if let picked { choice = picked }
                }, refresh: { await loadGit(refresh: true) }).dsSheet()
            }
        }
        .task(id: gitPath) { await loadGit() }
        .task {
            if let start { apply(start) }
            let typed = start?.draft ?? draft
            if let typed { text = typed.text; attachments = typed.attachments }
            await loadSources()
            if let typed, typed.send, !sending, !Task.isCancelled {
                #if os(iOS)
                // The Code tab's place, set in onAppear, before the send reads it.
                if runnersOn, let initialEnvironment, environment == nil { environment = initialEnvironment }
                #endif
                // Its own task: send() opens the conversation, which ends this view and its .task.
                if ready { Task { await send() } }
            }
        }
        .onChange(of: environment?.id) { _, _ in
            repos = environment?.kind == "repos" ? environment?.repos ?? [] : []
            // A repositories environment starts from its first repository.
            if usesSources, environment?.kind == "repos", let first = environment?.repos.first,
               git?.repo.caseInsensitiveCompare(first) != .orderedSame {
                git = GitSource(repo: first)
            }
        }
        .sheet(item: Binding(get: { editingRepos.map(EnvironmentChip.EditTarget.init) }, set: { if $0 == nil { editingRepos = nil } })) { t in
            EnvironmentEditor(initial: t.env) { saved in
                if let saved, saved.kind == "repos" { environment = saved; repos = saved.repos }
            }
        }
        .sheet(isPresented: $showWorkspaces) { WorkspacePicker(onPick: { store.selectedWorkspaceId = $0; showWorkspaces = false }) }
        .sheet(isPresented: $showModel) {
            ModelSheet(model: currentModel, effort: effort ?? store.model(for: nil).effort,
                       permission: permission ?? store.defaultPreset) { m, e, p in
                model = m; effort = e; permission = p
            }
            .presentationDetents([.medium])
        }
    }

    @ViewBuilder private var layout: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            TopBar(openDrawer: openDrawer, newSession: nil) { EmptyView() }
            Spacer(minLength: Space.xl)
            VStack(spacing: 12) {
                MacSessionHeading(title: style == .chat ? heroTitle : MacSessionHeading.codeTitle)
                VStack(spacing: Space.m) {
                    if style == .chat, let project {
                        // The project this chat starts in, above the composer as on the iPhone; x leaves it.
                        HStack {
                            Button(action: clearProject) {
                                HStack(spacing: 6) {
                                    ProjectTile(project: project, size: 18)
                                    Text(project.name).font(.ui(size: 12)).lineLimit(1)
                                    Image(systemName: "xmark").font(.ui(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
                                }
                                .padding(.leading, 4).padding(.trailing, 8).frame(height: 26)
                                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                                .contentShape(Rectangle())
                            }
                            .help("Remove the project from this chat")
                            .accessibilityLabel("In project \(project.name)")
                            .accessibilityHint("Removes the project from this chat")
                            .accessibilityIdentifier("newSession.project")
                            Spacer(minLength: 0)
                        }
                        // The composer's own margins, so the chip lines up with its left edge.
                        .padding(.horizontal, Space.xl)
                    }
                    composer.padding(.bottom, -Space.l)
                    // A chat has no workspace, mode or permission pickers (the web's chat-mode).
                    if style == .code { WrapRow(spacing: Space.s, leading: true) {
                        locationChips
                        macChip(nil, "/plan", detail: "Plan first") { text = "/plan " }
                        macChip(nil, "/goal", detail: "Set a goal") { text = "/goal " }
                        if let work, !(work.issues.isEmpty && work.pulls.isEmpty) {
                            macChip("arrow.triangle.pull", "Issues & pull requests") { showWork = true }
                                .accessibilityIdentifier("newSession.github")
                        }
                    }
                    .padding(.horizontal, Space.xl + 2)
                    // Under the composer's left edge, not floating in the middle of the window.
                    .frame(maxWidth: MacLayout.column + 2 * Space.xl, alignment: .leading) }
                    if let sandboxProgress {
                        SandboxProgressCard(progress: sandboxProgress)
                            .padding(.horizontal, Space.xl)
                            .frame(maxWidth: MacLayout.column + 2 * Space.xl)
                    }
                }
            }
            .macColumn()
            .foregroundStyle(Theme.ink)
            Spacer(minLength: Space.xl)
        }
        .buttonStyle(.plain)
        #else
            VStack(spacing: 0) {
                HStack(spacing: Space.s) {
                    if let back {
                        IconButton(systemName: "chevron.left", label: "Back", action: back)
                            .accessibilityIdentifier("newSession.back")
                    } else if menuPinned {
                        // The open Duo's pinned menu has the sidebar button in its own header.
                        EmptyView()
                    } else if duoInner {
                        IconButton(systemName: "sidebar.left", label: "Show sidebar", action: openDrawer)
                            .accessibilityIdentifier("duo.showSidebar")
                    } else if pad {
                        IconButton(systemName: "sidebar.left", label: "Show or hide the sidebar", action: openDrawer)
                            .accessibilityIdentifier("pad.sidebarToggle")
                    } else {
                        IconButton(systemName: "line.3.horizontal", label: "Open sessions", action: openDrawer)
                    }
                    Spacer(minLength: 0)
                    Button { showModel = true } label: {
                        HStack(spacing: 5) {
                            Text(currentModel?.name ?? "Model").font(Typo.bodyStrong).lineLimit(1)
                            if let e = currentEffortName { Text(e).font(Typo.body).foregroundStyle(Theme.tertiary) }
                            Image(systemName: "chevron.down").font(.scaled(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
                        }
                        .padding(.horizontal, Space.l).frame(height: Size.iconButton)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                        .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
                    }
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("newSession.model")
                }
                .padding(.horizontal, Space.l).padding(.top, Space.xs)

                Spacer()
                VStack(spacing: 18) {
                    if style == .code {
                        Image(systemName: "chevron.left.forwardslash.chevron.right")
                            .font(.ui(size: 44, weight: .medium)).foregroundStyle(Theme.brand)
                            .accessibilityHidden(true)
                    } else {
                        HarnessMark(size: 48, color: Theme.brand, themedHeight: 36)
                    }
                    Text(heroTitle)
                        .font(.scaled(size: 28, weight: .semibold)).multilineTextAlignment(.center)
                        .padding(.horizontal, 28)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("newSession.hero")
                        .hiddenWithServerTheme()
                    if style == .code, let work, !(work.issues.isEmpty && work.pulls.isEmpty) {
                        Button { showWork = true } label: {
                            Label("Issues & pull requests", systemImage: "arrow.triangle.pull")
                                .font(Typo.calloutStrong)
                                .padding(.horizontal, Space.m).frame(height: 34)
                                .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                        }
                        .foregroundStyle(Theme.ink)
                        .accessibilityIdentifier("newSession.github")
                    }
                }
                .foregroundStyle(Theme.ink)
                Spacer()

                if style == .chat, let project {
                    HStack {
                        Button(action: clearProject) {
                            HStack(spacing: 6) {
                                ProjectTile(project: project, size: 22)
                                Text(project.name).font(Typo.callout).lineLimit(1)
                                Image(systemName: "xmark").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.tertiary)
                            }
                            .padding(.horizontal, Space.m).frame(height: 40)
                            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
                        }
                        .foregroundStyle(Theme.ink)
                        .accessibilityLabel("In project \(project.name)")
                        .accessibilityHint("Removes the project from this chat")
                        .accessibilityIdentifier("newSession.project")
                        Spacer()
                    }
                    .padding(.horizontal, Space.l).padding(.bottom, Space.s)
                }
                if style == .code {
                    // Where the session runs, just above the composer, as the Claude app.
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            locationChips
                            chip("/plan", "Plan first")
                            chip("/goal", "Set a goal")
                            PendingSubagentModelsChip(choice: $subagentChoice)
                        }
                        .padding(.horizontal, Space.l)
                    }
                    .padding(.bottom, environmentNote == nil || sandboxProgress != nil ? Space.s : Space.xl)
                    if let sandboxProgress {
                        SandboxProgressCard(progress: sandboxProgress)
                            .padding(.horizontal, Space.l).padding(.bottom, Space.s)
                            .macColumn()
                            .transition(.opacity)
                    }
                } else {
                    PendingSubagentModelsChip(choice: $subagentChoice, ownRow: true)
                }

                Composer(text: $text, attachments: $attachments,
                         placeholder: !ready ? "Choose a workspace first" : (style == .chat ? "Type a message" : "Describe a task"),
                         running: sending, permission: permission ?? store.defaultPreset,
                         onCommand: { if $0 == .model || $0 == .permission { showModel = true } },
                         onSend: { _ in Task { await send() } }, onStop: {})
                    .disabled(!ready || sending)
                    .macColumn()
            }
            .onAppear {
                if runnersOn, let initialEnvironment, environment == nil { environment = initialEnvironment }
                if let d = store.drafts.removeValue(forKey: draftKey), text.isEmpty { text = d }
                if let a = store.draftAttachments.removeValue(forKey: draftKey), attachments.isEmpty { attachments = a }
            }
            // Left unsent (a plugin's page took its place): back when this screen shows again.
            .onDisappear {
                guard !sending else { return }
                if !text.isEmpty { store.drafts[draftKey] = text }
                if !attachments.isEmpty { store.draftAttachments[draftKey] = attachments }
            }
        #endif
    }

    /// Where this screen's unsent text waits in `store.drafts`: never a session id.
    private var draftKey: String { "new.\(style == .chat ? "chat" : "code").\(project?.id ?? "")" }

    private var modelButton: some View {
        Button { showModel = true } label: {
            HStack(spacing: 5) {
                Text(currentModel?.name ?? "Model").font(Typo.bodyStrong)
                if let e = currentEffortName { Text(e).font(Typo.body).foregroundStyle(Theme.tertiary) }
                Image(systemName: "chevron.down").font(.scaled(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, Space.s)
        }
        .foregroundStyle(Theme.ink)
        .help("Model, effort and permissions")
    }

    private var composer: some View {
        return Composer(text: $text, attachments: $attachments,
                 placeholder: style == .chat ? "Ask anything" : ready ? "Message the agent" : "Choose a workspace first",
                 running: sending, permission: permission ?? store.defaultPreset,
                 onCommand: { if $0 == .model || $0 == .permission { showModel = true } },
                 onSend: { _ in Task { await send() } }, onStop: {},
                 modelLabel: [currentModel?.name ?? "Model", currentEffortName].compactMap { $0 }.joined(separator: " "),
                 permissionLabel: style == .chat ? nil : store.presets.first { $0.id == (permission ?? store.defaultPreset) }?.name,
                 currentModel: currentModel, currentEffort: effort ?? store.model(for: nil).effort,
                 onPermissionPick: { permission = $0 },
                 onModelPick: { m, e in model = m; effort = e },
                 mentions: mentionSource)
            .disabled(!ready || sending)
    }

    /// The Mac's @ mentions: the files of the workspace the session will start
    /// in, listed through one of its sessions (the file routes are scoped to a
    /// session). None for a chat, an environment, or a workspace with no session yet.
    private var mentionSource: MentionSource? {
        #if os(macOS)
        guard style == .code else { return nil }
        let target: Workspace?
        if environment == nil, repos.isEmpty {
            target = defaultWorkspace
        } else if let gitPath {
            target = store.workspaces.first { $0.path == gitPath }
        } else {
            target = nil
        }
        guard let w = target, let scope = w.sessionIds.first, !w.path.isEmpty else { return nil }
        return MentionSource.shared(rpc: store.rpc, scope: scope, root: w.path)
        #else
        return nil
        #endif
    }

    /// A small bordered chip for the Mac's one wrapped row under the composer.
    @ViewBuilder
    private func macChip(_ icon: String?, _ title: String, detail: String? = nil, menu: Bool = false,
                         action: @escaping () -> Void) -> some View {
        #if os(macOS)
        if menu, let icon {
            ChipButton(icon: icon, title: title, action: action)
        } else {
            plainChip(icon, title, detail: detail, menu: menu, action: action)
        }
        #else
        plainChip(icon, title, detail: detail, menu: menu, action: action)
        #endif
    }

    private func plainChip(_ icon: String?, _ title: String, detail: String?, menu: Bool,
                           action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let icon { Image(systemName: icon).foregroundStyle(Theme.secondary) }
                if icon == nil {
                    Text(title).font(.system(size: 12, weight: .medium, design: .monospaced)).foregroundStyle(Theme.brand)
                } else {
                    Text(title).lineLimit(1)
                }
                if let detail { Text(detail).foregroundStyle(Theme.secondary) }
                if menu { Image(systemName: "chevron.down").font(.ui(size: 8, weight: .semibold)).foregroundStyle(Theme.tertiary) }
            }
            .font(.ui(size: 12))
            .padding(.horizontal, 10).frame(height: 26)
            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink)
    }

    /// Branches and open issues / pull requests, when the workspace is a GitHub clone.
    private func loadGit(refresh: Bool = false) async {
        if !refresh { branches = nil; work = nil; choice = nil }
        guard let path = gitPath else { return }
        #if DEBUG
        if Demo.isOn { branches = Demo.gitBranches; work = Demo.gitWork; return }
        #endif
        async let b = try? GitPR.branches(store.rpc, cwd: path)
        async let w = try? GitPR.work(store.rpc, cwd: path, refresh: refresh)
        let (branchesResult, workResult) = await (b, w)
        branches = branchesResult ?? nil
        work = workResult ?? nil
    }

    /// "Evening, Ada" on Chat; "Back at it, Ada" on Code.
    private var heroTitle: String {
        let first = store.account?.name.split(separator: " ").first.map(String.init)
        if style == .code { return first.map { "Back at it, \($0)" } ?? "What should the agent work on?" }
        let hour = Calendar.current.component(.hour, from: .now)
        let part = hour < 5 ? "Late night" : hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"
        return first.map { "\(part), \($0)" } ?? "What's on your mind?"
    }

    private var currentModel: ModelChoice? { model ?? store.model(for: nil).choice }
    private var currentEffortName: String? {
        let id = effort ?? store.model(for: nil).effort
        return currentModel?.efforts.first { $0.id == id }?.name
    }

    private func chip(_ cmd: String, _ label: String) -> some View {
        Button { text = cmd + " " } label: {
            HStack(spacing: 6) {
                Text(cmd).font(.scaled(size: 15, weight: .medium, design: .monospaced)).foregroundStyle(Theme.brand)
                Text(label).font(Typo.callout).foregroundStyle(Theme.secondary)
            }
            .padding(.horizontal, Space.m).frame(height: 34)
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        }
        .foregroundStyle(Theme.ink)
    }

    /// A new Repositories environment with the repositories picked here.
    private var reposDraft: HarnessEnvironment {
        var e = HarnessEnvironment(kind: "repos")
        e.repos = repos
        return e
    }

    /// The place, then the source chip (Folder or Git) on a harness that knows Git sources;
    /// otherwise the folder or repository chips.
    @ViewBuilder private var locationChips: some View {
        #if os(iOS)
        if !runnersOn {
            workspaceChip
        } else if usesSources {
            EnvironmentChip(selection: $environment, sandboxed: sandboxedBinding, note: sandboxProgress == nil ? environmentNote : nil)
            SourceChip(mode: sourceModeBinding, git: $git, modes: placeModes, placeName: placeName,
                       folderTitle: folderTitle, folders: folderRows, folderNote: folderNote,
                       chooseFolder: folderChooser, recent: sourceState.recentRepos)
        } else {
            legacyLocationChips
        }
        #else
        if runnersOn { legacyLocationChips } else { workspaceChip }
        #endif
    }

    /// Without Runners & environments: the workspace the session starts in (the latest
    /// one, or the server's home folder when there is none yet), to pick another.
    private var workspaceChip: some View {
        ChipButton(icon: "folder", title: defaultWorkspace?.title ?? "Home folder") { showWorkspaces = true }
            .accessibilityLabel("Workspace")
            .accessibilityValue(defaultWorkspace?.title ?? "Home folder")
            .accessibilityIdentifier("newSession.workspace")
    }

    /// Environment, then a Mac's folder or the cloud repositories (the only
    /// location chip on Cloud), then the picked repository's branch.
    @ViewBuilder private var legacyLocationChips: some View {
        EnvironmentChip(selection: $environment, sandboxed: sandboxedBinding, note: sandboxProgress == nil ? environmentNote : nil)
        if environment?.isLocal == true {
            #if os(macOS)
            MacFolderChip(environment: $environment)
            #else
            DeviceFolderChip(environment: $environment)
            #endif
        } else if isCloud {
            RepoChip(picked: $repos) { editingRepos = environment?.kind == "repos" ? environment : reposDraft }
            if gitPath != nil, let b = branches {
                ChipButton(icon: "arrow.triangle.branch",
                           title: (choice ?? .new(base: b.defaultBranch)).label(defaultBranch: b.defaultBranch)) { showBranches = true }
                    .accessibilityLabel("Branch")
                    .accessibilityValue((choice ?? .new(base: b.defaultBranch)).label(defaultBranch: b.defaultBranch))
                    .accessibilityIdentifier("newSession.branch")
            }
        }
    }

    // MARK: Sources (Work in)

    /// The environments state for sources; a Mac's folders on the phone.
    /// A project's code session: its repository, sandboxed (a Coder workspace named after it), or its folder.
    private func apply(_ start: ProjectCodeStart) {
        if let g = start.git {
            git = g
            sourceModeRaw = SessionSourceMode.git.rawValue
            sandboxOverride = true
        } else if let w = start.workspaceId {
            store.selectedWorkspaceId = w
            sourceModeRaw = SessionSourceMode.folder.rawValue
            sandboxOverride = false
        }
    }

    private func loadSources() async {
        guard style == .code, runnersOn else { return }
        #if DEBUG
        if Demo.isOn {
            var state = SessionSourceState()
            // The demo pickers of the older chips (a cloned repository's branch, a Mac's folder,
            // the repositories) keep them.
            state.supportsGit = !["cloned", "folder", "repo"].contains(Demo.openPicker ?? "")
            state.recentRepos = [RecentRepo(repo: "acme/vertex", branch: "main"), RecentRepo(repo: "acme/vertex-ios", branch: "main")]
            sourceState = state
            #if os(iOS)
            devices = Demo.devices
            #endif
            if git == nil { git = GitSource(repo: "acme/vertex", branch: "main") }
            return
        }
        #endif
        if let state = try? await SessionSources.state(store.rpc) {
            sourceState = state
            // Start from the last repository picked, as the board shows ("vertex-harness · main").
            if git == nil, let last = state.recentRepos.first { git = GitSource(repo: last.repo, branch: last.branch) }
        }
        #if os(iOS)
        if sourceState.supportsGit { devices = (try? await HarnessEnvironments.devices(store.rpc)) ?? [] }
        #endif
    }

    /// The place, for the Work in sheet's copy.
    private var placeName: String {
        if sandboxOn { return "a sandbox" }
        return environment?.title ?? "Default"
    }

    #if os(iOS)
    private var device: HarnessDevice? { devices.first { $0.id == environment?.deviceId } }
    #endif

    /// Folder mode: the folder's name on the chip (nil: No folder).
    private var folderTitle: String? {
        guard let e = environment else { return defaultWorkspace?.title }
        switch e.kind {
        case "device": return e.root.map(WorkspacePlace.name)
        case "server": return e.folders.first.map { WorkspacePlace.name($0.path) }
        case "ssh": return e.ssh.root.isEmpty ? nil : WorkspacePlace.name(e.ssh.root)
        default: return nil
        }
    }

    /// Folder mode: the place's recent folders.
    private var folderRows: [SourceFolderRow] {
        guard let e = environment else {
            // Cloud Default: the server's workspaces.
            let current = defaultWorkspace?.id
            return store.workspaces.filter { !$0.path.isEmpty }.prefix(8).map { w in
                SourceFolderRow(id: w.id, title: w.title, subtitle: WorkspacePlace.parent(w.path), checked: w.id == current) {
                    store.selectedWorkspaceId = w.id
                }
            }
        }
        switch e.kind {
        case "device":
            #if os(iOS)
            let recent = Array((device?.folders ?? []).prefix(8))
            #else
            let recent: [String] = []
            #endif
            var rows = [SourceFolderRow(id: "none", title: "No folder", subtitle: "The Mac's home folder", checked: e.root == nil) {
                environment?.root = nil
            }]
            rows += recent.map { f in
                SourceFolderRow(id: f, title: WorkspacePlace.name(f), subtitle: WorkspacePlace.parent(f), checked: f == e.root) {
                    environment?.root = f
                }
            }
            if let root = e.root, !recent.contains(root) {
                rows.append(SourceFolderRow(id: root, title: WorkspacePlace.name(root), subtitle: WorkspacePlace.parent(root), checked: true) {})
            }
            return rows
        case "server":
            return e.folders.enumerated().map { i, f in
                SourceFolderRow(id: f.path, title: WorkspacePlace.name(f.path), subtitle: f.path, checked: i == 0)
            }
        case "ssh":
            return e.ssh.root.isEmpty ? [] : [SourceFolderRow(id: e.ssh.root, title: WorkspacePlace.name(e.ssh.root), subtitle: e.ssh.root, checked: true)]
        default:
            return []
        }
    }

    private var folderNote: String? {
        switch environment?.kind ?? "" {
        case "server": return "The environment's folders. Edit the environment to change them."
        case "ssh": return "The folder set on this SSH connection."
        case "device": return "The session's commands and files run in this folder on \(environment?.deviceName ?? "the Mac")."
        default: return nil
        }
    }

    private var folderChooser: SourceFolderChooser? {
        switch environment?.kind ?? "" {
        case "":
            return .workspace { store.selectedWorkspaceId = $0 }
        case "device":
            #if os(iOS)
            let home = environment?.deviceHome ?? device?.home
            #else
            let home = environment?.deviceHome
            #endif
            return .typed(title: "Folder on the Mac", placeholder: "~/GIT/app",
                          message: "The session's commands and files run in this folder on \(environment?.deviceName ?? "the Mac").") { typed in
                environment?.root = HarnessDevice.expand(typed, home: home)
            }
        default:
            return nil
        }
    }

    private func send() async {
        let env = environment
        let picked = pickedGit
        guard ready else { return }
        sending = true
        defer { sending = false }
        do {
            let sid: String
            if style == .chat {
                // A chat (the "chat" preset): in the project's folder, or in the Chats space.
                sid = try await store.createChat(in: project?.workspaceId)
            } else if !runnersOn {
                // No Runners & environments: a plain session, nothing asked of the plugin.
                let w: String
                if let id = defaultWorkspace?.id { w = id } else { w = try await store.plainWorkspaceId() }
                sid = try await store.createSession(in: w)
            } else if sandboxed {
                // Sandboxed: a container of its own (refused by the harness where it cannot be made).
                sid = try await HarnessEnvironments.startSession(store, environment: env, repos: picked == nil ? repos : [],
                                                                 sandboxed: true, git: picked,
                                                                 progress: { p in
                                                                     var next = p
                                                                     if next != nil, next?.startedAt == nil { next?.startedAt = sandboxProgress?.startedAt }
                                                                     sandboxProgress = next
                                                                 }) { environmentNote = $0 }
            } else if env != nil || !repos.isEmpty || picked != nil {
                sid = try await HarnessEnvironments.startSession(store, environment: env, repos: picked == nil ? repos : [],
                                                                 git: picked) { environmentNote = $0 }
                #if os(macOS)
                if let env, env.isLocal, let root = env.root { connection.runner.used(root) }
                #endif
            } else {
                guard let w = defaultWorkspace else { return }
                sid = try await store.createSession(in: w.id)
            }
            // The picked branch, before the first model step makes the worktree.
            // (A Git source's branch is picked by the harness at start.)
            if runnersOn, picked == nil, !sandboxed, gitPath != nil, branches != nil, let choice { try? await GitPR.choose(store.rpc, sessionId: sid, choice) }
            // Started from a project: linked to it before its first turn, so the turn gets the project.
            if style == .code, let pid = start?.projectId {
                do { try await Projects.linkSession(store.rpc, projectId: pid, sessionId: sid) }
                catch { store.report(error) }
            }
            store.open(sid)
            guard let c = store.current else { return }
            if let p = permission, p != store.defaultPreset { await c.setPermission(p) }
            if let m = model ?? (effort != nil ? currentModel : nil) { await c.selectModel(m, effort: effort) }
            #if os(iOS)
            await PendingSubagentModelsChip.apply(subagentChoice, sessionId: sid, store: store)
            #endif
            if await c.send(text, attachments: attachments) { text = ""; attachments = [] }
        } catch { store.report(error) }
    }
}
