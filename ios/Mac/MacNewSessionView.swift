import AppKit
import SwiftUI

/// Shared by new chats and code sessions. Match the web title group and let
/// a server theme replace it with the server's logo.
struct MacSessionHeading: View {
    static let codeTitle = "Into the Unknown"
    let title: String

    var body: some View {
        HStack(spacing: 10) {
            HarnessMark(size: 26, themedHeight: 44)
            HStack(alignment: .top, spacing: 7) {
                Text(title).font(.vertexHeading(32)).tracking(-0.32)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Preview").font(.system(size: 12, weight: .medium, design: .monospaced))
                    .foregroundStyle(Theme.accentText).fixedSize()
                    .padding(.horizontal, 7).frame(height: 19)
                    .background(Theme.accentTint, in: Capsule())
                    .overlay(Capsule().stroke(Theme.hover, lineWidth: 0.5))
                    .padding(.top, 2)
            }
            .hiddenWithServerTheme()
        }
        .padding(.horizontal, Space.xl)
        .foregroundStyle(Theme.ink)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("newSession.hero")
    }
}

/// The web's centered composer, with the Mac's environment and source menus.
struct MacNewSessionView: View {
    var openDrawer: () -> Void
    /// From a project's New code session: its repository in a sandbox, or its own folder.
    var start: ProjectCodeStart? = nil

    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection

    // The composer.
    @State private var text = ""
    @State private var attachments: [SessionController.Attachment] = []
    @State private var permission: String?
    @State private var model: ModelChoice?
    @State private var effort: String?
    @State private var sending = false
    /// "Setting up environment…" / "Getting … ready" while the place starts.
    @State private var environmentNote: String?

    // Where it runs.
    @State private var environments: [HarnessEnvironment] = []
    @State private var devices: [HarnessDevice] = []
    @State private var sandbox = SandboxOptions()
    @State private var loadError: String?
    @State private var place: MacPlace = .cloudDefault
    @State private var recentPlaces: [String] = UserDefaults.standard.stringArray(forKey: MacPlaces.recentKey) ?? []
    @State private var cardMenuOpen = false
    @State private var chipMenuOpen = false
    @State private var editing: EditTarget?

    // What it starts from.
    @AppStorage(MacPlaces.modeKey) private var preferredMode = SessionSourceMode.git.rawValue
    /// The folder on a Mac (nil: its home folder).
    @State private var macRoot: String?
    @State private var repo: String?
    /// nil: the repository's default branch.
    @State private var branch: String?
    @State private var newBranch = true
    @State private var recentRepos: [RecentRepo] = []
    @State private var branches: [RepoBranch] = []
    @State private var defaultBranch: String?
    @State private var branchesLoading = false
    @State private var branchError: String?
    @State private var sourceOpen = false
    @State private var branchOpen = false
    @State private var cloneOpen = false
    @State private var cloneURL = ""
    @State private var typedFolderOpen = false
    @State private var typedFolder = ""
    @State private var showWorkspaces = false

    struct EditTarget: Identifiable {
        var env: HarnessEnvironment
        var id: String { env.id.isEmpty ? "new-" + env.kind : env.id }
    }

    var body: some View {
        VStack(spacing: 0) {
            TopBar(openDrawer: openDrawer, newSession: nil) { EmptyView() }
            Spacer(minLength: Space.xl)
            MacSessionHeading(title: MacSessionHeading.codeTitle)
                .padding(.bottom, 12)
            VStack(alignment: .leading, spacing: 12) {
                composer.padding(.bottom, -Space.l)
                WrapRow(spacing: 4, leading: true) {
                    if runnersOn {
                        placeChip
                        sourceChip
                        if mode == .git, repo != nil { branchChip }
                    } else {
                        workspaceChip
                    }
                    if let environmentNote {
                        Text(environmentNote).font(.ui(size: 11)).foregroundStyle(Theme.secondary).lineLimit(1)
                            .padding(.leading, 6)
                    }
                }
                .padding(.horizontal, Space.xl + 2)
            }
            .macColumn()
            // The place chip always opens the full picker. Keep the quick
            // choices when there is room below the composer.
            if runnersOn && cardPlaces.count > 1 {
                ViewThatFits(in: .vertical) {
                    placeCard.fixedSize(horizontal: false, vertical: true).padding(.top, 18)
                    Color.clear.frame(height: 0)
                }
            }
            Spacer(minLength: Space.xl)
        }
        .foregroundStyle(Theme.ink)
        .buttonStyle(.plain)
        .background(Theme.bg.ignoresSafeArea())
        .task(id: runnersOn) { await load() }
        .task(id: repo) { await loadBranches() }
        .sheet(item: $editing) { t in
            EnvironmentEditor(initial: t.env) { saved in
                let removed = t.env.id
                Task {
                    await reloadEnvironments()
                    if let saved, !saved.isLocal { pick(.environment(id: saved.id)) }
                    else if saved == nil, place == .environment(id: removed) { pick(.cloudDefault) }
                }
            }
        }
        .sheet(isPresented: $showWorkspaces) {
            WorkspacePicker(onPick: { store.selectedWorkspaceId = $0; showWorkspaces = false })
        }
        .alert("Clone from URL", isPresented: $cloneOpen) {
            TextField("https://github.com/owner/repo", text: $cloneURL)
            Button("Use") { if let r = MacSourceText.repo(from: cloneURL) { pickRepo(r, nil) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A GitHub repository (owner/repo or its URL). It is cloned where the session runs.") }
        .alert("Folder on \(placeName)", isPresented: $typedFolderOpen) {
            TextField("~/GIT/app", text: $typedFolder)
            Button("Use") {
                let home = currentDevice?.home
                if !typedFolder.isEmpty { macRoot = HarnessDevice.expand(typedFolder, home: home) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The session's commands and files run in this folder on \(placeName).") }
    }

    // MARK: - Recent environments

    private var placeCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(cardPlaces, id: \.key) { p in
                Button { pick(p) } label: {
                    HStack(spacing: 9) {
                        Image(systemName: icon(p)).font(.ui(size: 12)).foregroundStyle(Theme.secondary).frame(width: 16)
                        Text(title(p)).font(.ui(size: 13)).lineLimit(1)
                        Spacer(minLength: 8)
                        if p == place {
                            Image(systemName: "checkmark").font(.ui(size: 12, weight: .semibold)).foregroundStyle(Theme.ink)
                        }
                    }
                    .padding(.horizontal, 10).frame(height: 30)
                    .contentShape(Rectangle())
                }
                .modifier(HoverFill())
                .disabled(!usable(p))
                .opacity(usable(p) ? 1 : 0.45)
                .accessibilityIdentifier("newSession.card." + p.key)
            }
            Rectangle().fill(Theme.hairline).frame(height: 1).padding(.horizontal, 8).padding(.vertical, 5)
            Button { cardMenuOpen.toggle() } label: {
                HStack(spacing: 5) {
                    Text("Choose environment").font(.ui(size: 13))
                    Image(systemName: "chevron.down").font(.ui(size: 8, weight: .semibold)).foregroundStyle(Theme.tertiary)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 10).frame(height: 30)
                .contentShape(Rectangle())
            }
            .modifier(HoverFill(active: cardMenuOpen))
            .accessibilityIdentifier("newSession.chooseEnvironment")
            .popover(isPresented: $cardMenuOpen, arrowEdge: .bottom) { placeMenu { cardMenuOpen = false } }
        }
        .padding(6)
        .frame(width: 320)
        .background(Theme.bg, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    private func placeMenu(close: @escaping () -> Void) -> some View {
        MacPlaceMenu(groups: menuGroups, error: loadError,
                     pick: { p in close(); pick(p) },
                     edit: { e in close(); editing = EditTarget(env: e) },
                     addSSH: { close(); editing = EditTarget(env: HarnessEnvironment(kind: "ssh")) },
                     create: { close(); editing = EditTarget(env: HarnessEnvironment(kind: "repos")) })
    }

    // MARK: - The composer and its chips

    private var composer: some View {
        Composer(text: $text, attachments: $attachments,
                 placeholder: ready ? "Describe a task or ask a question" : "Choose where the session runs first",
                 running: sending, permission: permission ?? store.defaultPreset,
                 onCommand: { _ in },
                 onSend: { _ in Task { await send() } }, onStop: {},
                 modelLabel: [currentModel?.name ?? "Model", currentEffortName].compactMap { $0 }.joined(separator: " "),
                 permissionLabel: store.presets.first { $0.id == (permission ?? store.defaultPreset) }?.name,
                 currentModel: currentModel, currentEffort: effort ?? store.model(for: nil).effort,
                 onPermissionPick: { permission = $0 },
                 onModelPick: { m, e in model = m; effort = e },
                 mentions: mentionSource)
            .disabled(!ready || sending)
    }

    /// Runners & environments (FeatureAvailability): without it there is no place, repository
    /// or branch to pick, only the server workspace a plain session starts in.
    private var runnersOn: Bool { FeatureAvailability.shared.offers(.runners) }

    /// Without Runners & environments: the workspace the session starts in (the server's
    /// home folder when there is none yet), to pick another.
    private var workspaceChip: some View {
        let w = store.workspaces.first { $0.id == store.selectedWorkspaceId } ?? store.workspaces.first
        return ChipButton(icon: "folder", title: w?.title ?? "Home folder", detail: w.map { WorkspacePlace.parent($0.path) }) {
            showWorkspaces = true
        }
        .help("The folder the session starts in")
        .accessibilityIdentifier("newSession.workspace")
    }

    private var placeChip: some View {
        ChipButton(icon: icon(place), title: title(place), active: chipMenuOpen) { chipMenuOpen.toggle() }
            .help("Where the session's commands and files run")
            .accessibilityIdentifier("newSession.placeChip")
            .popover(isPresented: $chipMenuOpen, arrowEdge: .top) { placeMenu { chipMenuOpen = false } }
    }

    private var sourceChip: some View {
        let label = sourceLabel
        return ChipButton(icon: label.0, title: label.1, detail: label.2, active: sourceOpen) { sourceOpen.toggle() }
            .help(mode == .git ? (repo ?? "Choose a repository") : "The folder the session starts in")
            .accessibilityIdentifier("newSession.source")
            .popover(isPresented: $sourceOpen, arrowEdge: .top) {
                MacSourceMenu(mode: mode, folderAllowed: modes.contains(.folder),
                              setMode: { m in preferredMode = m.rawValue },
                              placeName: placeName,
                              pickedRepo: repo, recentRepos: recentRepos,
                              pickRepo: { r, b in sourceOpen = false; pickRepo(r, b) },
                              cloneFromURL: {
                                  sourceOpen = false
                                  cloneURL = ""
                                  DispatchQueue.main.async { cloneOpen = true }
                              },
                              folders: folderItems, noFolderChecked: noFolderChecked,
                              pickFolder: { f in sourceOpen = false; pickFolder(f) },
                              chooseFolder: chooseFolderAction)
            }
    }

    private var branchChip: some View {
        let name = branch ?? defaultBranch ?? "Default branch"
        return ChipButton(icon: "arrow.triangle.branch", title: name, active: branchOpen) { branchOpen.toggle() }
            .help(newBranch ? MacSourceText.newBranchHint(base: name) : "Work on \(name) itself")
            .accessibilityLabel("Branch")
            .accessibilityValue(name)
            .accessibilityIdentifier("newSession.branch")
            .popover(isPresented: $branchOpen, arrowEdge: .top) {
                MacBranchMenu(repo: repo ?? "", branches: branches, defaultBranch: defaultBranch, picked: branch,
                              loading: branchesLoading, error: branchError, newBranch: $newBranch,
                              pick: { b in branch = b == defaultBranch ? nil : b; branchOpen = false })
            }
    }

    // MARK: - Places

    private var thisMacId: String { connection.runner.deviceId }

    private func savedEnvironment(_ id: String) -> HarnessEnvironment? { environments.first { $0.id == id } }

    private func device(_ id: String) -> HarnessDevice? { devices.first { $0.id == id } }

    private var currentDevice: HarnessDevice? {
        if case .mac(let id) = place { return device(id) }
        return nil
    }

    /// The Macs: this one first (even before the harness lists it), the others by name.
    private var macs: [(id: String, name: String, online: Bool)] {
        var out: [(id: String, name: String, online: Bool)] = [
            (id: thisMacId, name: device(thisMacId)?.name ?? MacRunner.macName, online: true),
        ]
        for d in devices where d.id != thisMacId { out.append((id: d.id, name: d.name, online: d.online)) }
        return out
    }

    private func isDevBox(_ e: HarnessEnvironment) -> Bool { e.kind == "ssh" && !e.modes.contains(.folder) }

    private func title(_ p: MacPlace) -> String {
        switch p {
        case .cloudDefault: return "Cloud, Default"
        case .sandboxed: return "Sandboxed"
        case .mac(let id): return id == thisMacId ? (device(id)?.name ?? MacRunner.macName) : (device(id)?.name ?? "Mac")
        case .environment(let id): return savedEnvironment(id)?.name ?? "Environment"
        }
    }

    private func icon(_ p: MacPlace) -> String {
        switch p {
        case .cloudDefault: return "cloud"
        case .sandboxed: return "shippingbox"
        case .mac: return "laptopcomputer"
        case .environment(let id):
            guard let e = savedEnvironment(id) else { return "square.stack" }
            return isDevBox(e) ? "server.rack" : e.icon
        }
    }

    private func exists(_ p: MacPlace) -> Bool {
        switch p {
        case .cloudDefault: return true
        case .sandboxed: return sandbox.coder != nil
        case .mac(let id): return id == thisMacId || device(id) != nil
        case .environment(let id): return savedEnvironment(id).map { !$0.isLocal && !$0.sandboxed } ?? false
        }
    }

    /// Exists and can start now (an offline Mac cannot).
    private func usable(_ p: MacPlace) -> Bool {
        guard exists(p) else { return false }
        if case .mac(let id) = p, id != thisMacId { return device(id)?.online ?? false }
        return true
    }

    private var cardPlaces: [MacPlace] {
        MacPlaces.cardPlaces(recent: recentPlaces, selected: place, exists: exists)
    }

    private func placeModes(_ p: MacPlace) -> [SessionSourceMode] {
        if case .environment(let id) = p { return MacPlaces.modes(for: p, environmentModes: savedEnvironment(id)?.modes) }
        return MacPlaces.modes(for: p, environmentModes: nil)
    }

    private var modes: [SessionSourceMode] { placeModes(place) }

    private var mode: SessionSourceMode {
        MacPlaces.effectiveMode(preferred: SessionSourceMode(rawValue: preferredMode) ?? .git, available: modes)
    }

    private var placeName: String { place == .cloudDefault ? "Cloud" : title(place) }

    private var menuGroups: [(title: String, rows: [MacPlaceRow])] {
        var cloud: [MacPlaceRow] = [
            MacPlaceRow(place: .cloudDefault, title: "Default", subtitle: Config.baseURL.host(percentEncoded: false),
                        icon: "cloud", tag: MacPlaces.tag(placeModes(.cloudDefault)), checked: place == .cloudDefault),
        ]
        if sandbox.any {
            cloud.append(MacPlaceRow(place: .sandboxed, title: "Sandboxed",
                                     subtitle: sandbox.refusal(nil) ?? "own container, removed when archived",
                                     icon: "shippingbox", tag: MacPlaces.tag([.git]), checked: place == .sandboxed,
                                     disabled: sandbox.coder == nil))
        }
        cloud += environments.filter { $0.isCloud && !$0.sandboxed }.map { e in
            MacPlaceRow(place: .environment(id: e.id), title: e.name, subtitle: e.subtitle, icon: e.icon,
                        tag: MacPlaces.tag(placeModes(.environment(id: e.id))), checked: place == .environment(id: e.id), env: e)
        }
        let macRows = macs.map { m in
            MacPlaceRow(place: .mac(deviceId: m.id), title: m.name,
                        subtitle: m.id == thisMacId ? "this Mac" : (m.online ? "online" : "offline"),
                        icon: "laptopcomputer", tag: MacPlaces.tag(placeModes(.mac(deviceId: m.id))),
                        checked: place == .mac(deviceId: m.id), disabled: !m.online)
        }
        let boxes = environments.filter { $0.kind == "ssh" && !$0.sandboxed }.map { e in
            MacPlaceRow(place: .environment(id: e.id), title: e.name,
                        subtitle: isDevBox(e) ? (e.ssh.host.isEmpty ? "Coder dev box" : e.ssh.host) : "SSH",
                        icon: isDevBox(e) ? "server.rack" : "terminal",
                        tag: MacPlaces.tag(placeModes(.environment(id: e.id))), checked: place == .environment(id: e.id), env: e)
        }
        return [(title: "Cloud", rows: cloud), (title: "Macs", rows: macRows), (title: "Dev boxes", rows: boxes)]
    }

    private func pick(_ p: MacPlace) {
        guard usable(p) else { return }
        if p != place {
            place = p
            if case .mac(let id) = p {
                macRoot = id == thisMacId ? connection.runner.recent.first : device(id)?.folders.first
            }
            // A repositories environment starts with its first repository picked.
            if case .environment(let id) = p, let e = savedEnvironment(id), e.kind == "repos", let first = e.repos.first,
               repo == nil || !(e.repos.contains(repo ?? "")) {
                pickRepo(first, nil)
            }
        }
        recentPlaces = MacPlaces.remember(p, in: recentPlaces)
        UserDefaults.standard.set(recentPlaces, forKey: MacPlaces.recentKey)
    }

    // MARK: - Sources

    private func pickRepo(_ r: String, _ b: String?) {
        if r != repo { branches = []; defaultBranch = nil }
        repo = r
        branch = b
        preferredMode = SessionSourceMode.git.rawValue
    }

    private func pickFolder(_ f: String?) {
        switch place {
        case .mac:
            macRoot = f
            if let f, case .mac(let id) = place, id == thisMacId { connection.runner.used(f) }
        case .cloudDefault:
            if let f, let w = cloudWorkspaces.first(where: { $0.path == f }) { store.selectedWorkspaceId = w.id }
        default: break
        }
        preferredMode = SessionSourceMode.folder.rawValue
    }

    private var defaultWorkspace: Workspace? {
        store.workspaces.first { $0.id == store.selectedWorkspaceId } ?? cloudWorkspaces.first ?? store.workspaces.first
    }

    /// The harness's own workspaces: not the control folder of a Mac or SSH environment.
    private var cloudWorkspaces: [Workspace] {
        let controlled = Set(environments.compactMap(\.controlPath))
        return store.workspaces.filter { !$0.path.isEmpty && !controlled.contains($0.path) }
    }

    private func folderItem(_ path: String, checked: Bool) -> MacFolderItem {
        MacFolderItem(path: path, title: WorkspacePlace.name(path), subtitle: WorkspacePlace.parent(path), checked: checked)
    }

    private var folderItems: [MacFolderItem] {
        switch place {
        case .mac(let id):
            let recent = id == thisMacId ? connection.runner.recent : (device(id)?.folders ?? [])
            var list = Array(recent.prefix(8))
            if let macRoot, !list.contains(macRoot) { list.insert(macRoot, at: 0) }
            return list.map { folderItem($0, checked: $0 == macRoot) }
        case .cloudDefault:
            let current = defaultWorkspace?.id
            return cloudWorkspaces.prefix(8).map { w in
                MacFolderItem(path: w.path, title: w.title, subtitle: WorkspacePlace.parent(w.path), checked: w.id == current)
            }
        case .environment(let id):
            guard let e = savedEnvironment(id) else { return [] }
            if e.kind == "ssh", !e.ssh.root.isEmpty { return [folderItem(e.ssh.root, checked: true)] }
            return e.folders.enumerated().map { i, f in folderItem(f.path, checked: i == 0) }
        case .sandboxed:
            return []
        }
    }

    /// No folder is offered on a Mac only (its home folder).
    private var noFolderChecked: Bool? {
        if case .mac = place { return macRoot == nil }
        return nil
    }

    private var chooseFolderAction: (() -> Void)? {
        switch place {
        case .mac(let id):
            if id == thisMacId {
                return {
                    sourceOpen = false
                    // After the popover closes, so the panel is not behind it.
                    DispatchQueue.main.async {
                        if let p = MacFolderPanel.choose(start: macRoot ?? connection.runner.recent.first) { pickFolder(p) }
                    }
                }
            }
            return {
                sourceOpen = false
                typedFolder = ""
                DispatchQueue.main.async { typedFolderOpen = true }
            }
        case .cloudDefault:
            return { sourceOpen = false; DispatchQueue.main.async { showWorkspaces = true } }
        default:
            return nil
        }
    }

    /// The source chip: the repository's name in Git mode; "folder ~/parent" in Folder mode.
    private var sourceLabel: (String, String, String?) {
        if mode == .git {
            return ("book.closed", repo.map(MacSourceText.shortName) ?? "Choose repository", nil)
        }
        switch place {
        case .mac:
            guard let r = macRoot else { return ("folder", "No folder", nil) }
            return ("folder", WorkspacePlace.name(r), WorkspacePlace.parent(r))
        case .cloudDefault:
            guard let w = defaultWorkspace else { return ("folder", "No folder", nil) }
            return ("folder", w.title, WorkspacePlace.parent(w.path))
        default:
            guard let f = folderItems.first else { return ("folder", "Folder", nil) }
            return ("folder", f.title, f.subtitle)
        }
    }

    // MARK: - Sending

    /// The place can start, and Cloud Default in Folder mode has a workspace.
    private var ready: Bool {
        if !runnersOn { return true }
        guard usable(place) else { return false }
        if place == .cloudDefault, mode == .folder || repo == nil { return defaultWorkspace != nil }
        return true
    }

    private var gitSource: GitSource? {
        guard mode == .git, let repo else { return nil }
        return GitSource(repo: repo, branch: branch, newBranch: newBranch)
    }

    /// The Mac a session runs on, with its folder (none in Git mode: the harness clones into its home).
    private func macEnvironment(_ id: String) -> HarnessEnvironment {
        var e = HarnessEnvironment.thisMac(deviceId: id, root: mode == .folder ? macRoot : nil,
                                           deviceName: id == thisMacId ? MacRunner.macName : (device(id)?.name ?? "Mac"))
        e.deviceHome = device(id)?.home
        return e
    }

    private func send() async {
        guard ready else { return }
        sending = true
        defer { sending = false }
        do {
            let git = gitSource
            let sid: String
            if !runnersOn {
                // No Runners & environments: a plain session in a server workspace, nothing asked of the plugin.
                let w: String
                if let id = (store.workspaces.first { $0.id == store.selectedWorkspaceId } ?? store.workspaces.first)?.id { w = id }
                else { w = try await store.plainWorkspaceId() }
                sid = try await store.createSession(in: w)
            } else {
            switch place {
            case .cloudDefault:
                if let git {
                    sid = try await HarnessEnvironments.startSession(store, environment: nil, repos: [], sandboxed: false, git: git) { environmentNote = $0 }
                } else {
                    guard let w = defaultWorkspace else { return }
                    sid = try await store.createSession(in: w.id)
                }
            case .sandboxed:
                sid = try await HarnessEnvironments.startSession(store, environment: nil, repos: [], sandboxed: true, git: git) { environmentNote = $0 }
            case .mac(let id):
                let env = macEnvironment(id)
                sid = try await HarnessEnvironments.startSession(store, environment: env, repos: [], sandboxed: false, git: git) { environmentNote = $0 }
                if id == thisMacId, mode == .folder, let root = env.root { connection.runner.used(root) }
            case .environment(let id):
                guard let env = savedEnvironment(id) else { return }
                sid = try await HarnessEnvironments.startSession(store, environment: env, repos: [], sandboxed: false, git: git) { environmentNote = $0 }
            }
            }
            recentPlaces = MacPlaces.remember(place, in: recentPlaces)
            UserDefaults.standard.set(recentPlaces, forKey: MacPlaces.recentKey)
            // Started from a project: linked to it before its first turn, so the turn gets the project.
            if let pid = start?.projectId {
                do { try await Projects.linkSession(store.rpc, projectId: pid, sessionId: sid) }
                catch { store.report(error) }
            }
            store.open(sid)
            guard let c = store.current else { return }
            if let p = permission, p != store.defaultPreset { await c.setPermission(p) }
            if let m = model ?? (effort != nil ? currentModel : nil) { await c.selectModel(m, effort: effort) }
            if await c.send(text, attachments: attachments) { text = ""; attachments = [] }
        } catch { store.report(error) }
    }

    // MARK: - Loading

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            environments = Demo.environments; devices = Demo.devices
            restoreLastPlace()
            applyStart()
            return
        }
        #endif
        guard runnersOn else { applyStart(); return }
        async let recent = try? SessionSources.recentRepos(store.rpc)
        async let devs = try? HarnessEnvironments.devices(store.rpc)
        await reloadEnvironments()
        devices = (await devs) ?? []
        recentRepos = (await recent) ?? []
        restoreLastPlace()
        applyStart()
        if repo == nil, let r = recentRepos.first { repo = r.repo; branch = r.branch }
    }

    /// A project's code session: its repository, Sandboxed (a Coder workspace named after it) where
    /// this harness can; a repository project's own folder on Cloud.
    private func applyStart() {
        guard let start else { return }
        if let g = start.git {
            if usable(.sandboxed) { place = .sandboxed }
            pickRepo(g.repo, g.branch)
        } else if let w = start.workspaceId {
            place = .cloudDefault
            store.selectedWorkspaceId = w
            preferredMode = SessionSourceMode.folder.rawValue
        }
    }

    private func reloadEnvironments() async {
        do {
            (environments, sandbox) = try await HarnessEnvironments.state(store.rpc)
            loadError = nil
        } catch HarnessError.remote(code: "http-404", _) {
            environments = []
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// The newest recent place that can start, else Cloud Default.
    private func restoreLastPlace() {
        guard place == .cloudDefault else { return }
        if let p = recentPlaces.lazy.compactMap(MacPlace.init(key:)).first(where: usable), p != .cloudDefault {
            place = p
            if case .mac(let id) = p { macRoot = id == thisMacId ? connection.runner.recent.first : device(id)?.folders.first }
        }
    }

    private func loadBranches() async {
        branchError = nil
        guard let repo else { branches = []; defaultBranch = nil; return }
        #if DEBUG
        if Demo.isOn { return }
        #endif
        branchesLoading = true
        defer { branchesLoading = false }
        do {
            let r = try await SessionSources.branches(store.rpc, repo: repo)
            guard repo == self.repo else { return }
            defaultBranch = r.defaultBranch
            branches = MacSourceText.ordered(r.branches, defaultBranch: r.defaultBranch)
        } catch {
            branchError = error.localizedDescription
        }
    }

    // MARK: - Model and mentions (as NewSessionView)

    private var currentModel: ModelChoice? { model ?? store.model(for: nil).choice }
    private var currentEffortName: String? {
        let id = effort ?? store.model(for: nil).effort
        return currentModel?.efforts.first { $0.id == id }?.name
    }

    /// @ mentions: the files of the server workspace a Cloud Default folder session starts in.
    private var mentionSource: MentionSource? {
        guard place == .cloudDefault, mode == .folder, let w = defaultWorkspace,
              let scope = w.sessionIds.first, !w.path.isEmpty else { return nil }
        return MentionSource.shared(rpc: store.rpc, scope: scope, root: w.path)
    }
}

/// A soft grey fill under a card or menu line while hovered (or its menu is open).
private struct HoverFill: ViewModifier {
    var active = false
    @State private var hovered = false

    func body(content: Content) -> some View {
        content
            .background(active || hovered ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .onHover { hovered = $0 }
    }
}
