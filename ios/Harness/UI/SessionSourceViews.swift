import SwiftUI

// MARK: - Source chip and the Work in sheet (iPhone, iPad)

/// A folder offered in the Work in sheet's Folder mode.
struct SourceFolderRow: Identifiable {
    var id: String
    var title: String
    var subtitle: String? = nil
    var checked = false
    /// Nil: shown only (an environment's own folders).
    var pick: (() -> Void)? = nil
}

/// "Choose another folder…" of the Folder mode: a path typed for a Mac (the phone cannot
/// browse it), or one of the server's workspaces.
enum SourceFolderChooser {
    case typed(title: String, placeholder: String, message: String, use: (String) -> Void)
    case workspace(pick: (String) -> Void)
}

#if os(iOS)
/// The source chip of the new-session row, next to the place chip: "vertex-harness · main" in
/// Git mode, the folder's name in Folder mode, "No folder" when there is none. It opens Work in:
/// a sheet on the iPhone, a popover anchored on the chip on the iPad.
struct SourceChip: View {
    @Binding var mode: SessionSourceMode
    @Binding var git: GitSource?
    /// What the place offers (Folder is greyed without .folder).
    var modes: [SessionSourceMode]
    /// "Mac mini", "Default": the place, for the sheet's copy.
    var placeName: String
    /// The folder's name in Folder mode; nil: "No folder".
    var folderTitle: String?
    var folders: [SourceFolderRow] = []
    var folderNote: String? = nil
    var chooseFolder: SourceFolderChooser? = nil
    var recent: [RecentRepo] = []
    @Environment(\.padLayout) private var pad
    @State private var open = false

    static func label(mode: SessionSourceMode, git: GitSource?, folderTitle: String?) -> String {
        switch mode {
        case .git:
            guard let git else { return "Choose a repository" }
            return git.branch.map { "\(git.name) · \($0)" } ?? git.name
        case .folder:
            return folderTitle ?? "No folder"
        }
    }

    private var title: String { Self.label(mode: mode, git: git, folderTitle: folderTitle) }

    var body: some View {
        ChipButton(icon: mode == .git ? "arrow.triangle.branch" : "folder", title: title, active: open) { open = true }
            .accessibilityLabel("Work in")
            .accessibilityValue(title)
            .accessibilityIdentifier("newSession.source")
            .popover(isPresented: $open, arrowEdge: .bottom) {
                WorkInView(mode: $mode, git: $git, modes: modes, placeName: placeName, folders: folders,
                           folderNote: folderNote, chooseFolder: chooseFolder, recent: recent) { open = false }
                    .frame(width: pad ? 400 : nil, height: pad ? 580 : nil)
                    .presentationDetents([.medium, .large])
                    .dsSheet()
            }
            #if DEBUG
            .task { if Demo.openPicker == "source" { try? await Task.sleep(for: .milliseconds(700)); open = true } }
            #endif
    }
}

/// Work in: Folder | Git. Git: a search field (a name, owner/repo or a GitHub URL), Recent, All
/// repositories, the Branch (default branch first, its pull request), and "Work on a new branch"
/// (on by default: vertex/<title> made from the branch). Folder: the place's recent folders and
/// "Choose another folder…". Folder is greyed, with a footnote, where nothing persists.
struct WorkInView: View {
    @Binding var mode: SessionSourceMode
    @Binding var git: GitSource?
    var modes: [SessionSourceMode]
    var placeName: String
    var folders: [SourceFolderRow]
    var folderNote: String?
    var chooseFolder: SourceFolderChooser?
    var recent: [RecentRepo]
    var done: () -> Void

    @Environment(HarnessStore.self) private var store
    @State private var query = ""
    @State private var repos: [GitWorkspace.Repo] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loadingRepos = false
    @State private var reposError: String?
    @State private var showAllRepos = false
    @State private var branches: [RepoBranch] = []
    @State private var defaultBranch: String?
    @State private var loadingBranches = false
    @State private var branchesError: String?
    @State private var typing = false
    @State private var typed = ""
    @State private var pickingWorkspace = false

    /// Rows of All repositories shown before "Show all".
    static let collapsedRepos = 5

    private var folderAllowed: Bool { modes.contains(.folder) }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        Picker("Work in", selection: $mode) {
                            Text("Folder").tag(SessionSourceMode.folder)
                            Text("Git").tag(SessionSourceMode.git)
                        }
                        .pickerStyle(.segmented)
                        .disabled(!folderAllowed)
                        .accessibilityIdentifier("workIn.mode")
                    } footer: {
                        if !folderAllowed {
                            Text("Folders are not offered on \(placeName): nothing stays there after the session. Start from a repository.")
                        }
                    }
                    if mode == .git || !folderAllowed { gitSections } else { folderSections }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Work in").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: done).fontWeight(.semibold).accessibilityIdentifier("workIn.done")
                }
            }
        }
        .task(id: git?.repo) { await loadBranches() }
        .task { if repos.isEmpty { await reloadRepos() } }
        .onChange(of: query) { _, q in if !q.isEmpty, hasMore, !loadingRepos { Task { await moreRepos() } } }
        .alert(typedTitle, isPresented: $typing) {
            TextField(typedPlaceholder, text: $typed).autocorrectionDisabled().textInputAutocapitalization(.never)
            Button("Use") { if case .typed(_, _, _, let use) = chooseFolder, !typed.isEmpty { use(typed) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text(typedMessage) }
        .sheet(isPresented: $pickingWorkspace) {
            WorkspacePicker(onPick: { id in
                if case .workspace(let pick) = chooseFolder { pick(id) }
                pickingWorkspace = false
            })
        }
    }

    // MARK: Git

    /// What was typed, read as a repository (owner/name or a GitHub URL).
    private var typedRepo: String? { GitSource.parse(query) }

    private func matches(_ name: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces)
        if q.isEmpty { return true }
        if let r = typedRepo { return name.caseInsensitiveCompare(r) == .orderedSame }
        return name.localizedCaseInsensitiveContains(q)
    }

    /// The recent picks, one row per repository.
    private var recentShown: [RecentRepo] {
        var seen = Set<String>()
        return recent.filter { seen.insert($0.repo.lowercased()).inserted && matches($0.repo) }
    }

    private var reposShown: [GitWorkspace.Repo] {
        let recentNames = Set(recentShown.map { $0.repo.lowercased() })
        return repos.filter { !recentNames.contains($0.fullName.lowercased()) && matches($0.fullName) }
    }

    @ViewBuilder private var gitSections: some View {
        Section {
            HStack(spacing: Space.s) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.secondary)
                TextField("Search, owner/repo or a GitHub URL", text: $query)
                    .autocorrectionDisabled().textInputAutocapitalization(.never).keyboardType(.URL)
                    .submitLabel(.done)
                    .onSubmit { if let r = typedRepo { pickRepo(r, branch: nil) } }
                    .accessibilityIdentifier("workIn.search")
            }
            if let r = typedRepo, !recentShown.contains(where: { $0.repo.caseInsensitiveCompare(r) == .orderedSame }),
               !repos.contains(where: { $0.fullName.caseInsensitiveCompare(r) == .orderedSame }) {
                repoRow(r, subtitle: "Use this repository", icon: "plus") { pickRepo(r, branch: nil) }
            }
        }
        if !recentShown.isEmpty {
            Section("Recent") {
                ForEach(recentShown, id: \.repo) { r in
                    repoRow(r.repo, subtitle: r.branch, icon: "clock") { pickRepo(r.repo, branch: r.branch) }
                }
            }
        }
        Section("All repositories") {
            let all = reposShown
            let shown = showAllRepos || !query.isEmpty ? all : Array(all.prefix(Self.collapsedRepos))
            ForEach(shown) { r in
                repoRow(r.fullName, subtitle: r.summary.isEmpty ? nil : r.summary, icon: r.isPrivate ? "lock" : "book.closed") {
                    pickRepo(r.fullName, branch: nil)
                }
                .onAppear { if showAllRepos, r == all.last { Task { await moreRepos() } } }
            }
            if shown.count < all.count {
                Button { showAllRepos = true } label: {
                    HStack {
                        Text("Show all")
                        Spacer()
                        Text("\(all.count)\(hasMore ? "+" : "")").font(Typo.caption).foregroundStyle(Theme.tertiary)
                    }
                }
                .foregroundStyle(Theme.brand)
            }
            if loadingRepos { ProgressView().frame(maxWidth: .infinity) }
            if let reposError { Text(reposError).font(Typo.footnote).foregroundStyle(Theme.danger) }
            if !loadingRepos, reposError == nil, all.isEmpty, recentShown.isEmpty, typedRepo == nil {
                Text(query.isEmpty ? "No repository" : "No repository matches").foregroundStyle(Theme.secondary)
            }
        }
        if let git {
            Section {
                if loadingBranches && branches.isEmpty { ProgressView().frame(maxWidth: .infinity) }
                if let branchesError { Text(branchesError).font(Typo.footnote).foregroundStyle(Theme.danger) }
                if !loadingBranches, branches.isEmpty, branchesError == nil {
                    branchRow(RepoBranch(name: git.branch ?? defaultBranch ?? "Default branch"), checked: true, isDefault: true) {}
                }
                ForEach(branches) { b in
                    branchRow(b, checked: (git.branch ?? defaultBranch) == b.name, isDefault: b.name == defaultBranch) {
                        self.git?.branch = b.name
                    }
                }
            } header: {
                Text("Branch of \(git.name)")
            }
            Section {
                Toggle("Work on a new branch", isOn: Binding(get: { self.git?.newBranch ?? true }, set: { self.git?.newBranch = $0 }))
                    .accessibilityIdentifier("workIn.newBranch")
            } footer: {
                let base = git.branch ?? defaultBranch ?? "the default branch"
                Text(git.newBranch ? "vertex/<title>, made from \(base)" : "The session works on \(base) itself.")
            }
        }
    }

    private func repoRow(_ name: String, subtitle: String?, icon: String, pick: @escaping () -> Void) -> some View {
        let checked = git?.repo.caseInsensitiveCompare(name) == .orderedSame
        return Button(action: pick) {
            HStack(spacing: Space.m) {
                Image(systemName: icon).foregroundStyle(Theme.secondary).frame(width: 20)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).lineLimit(1).truncationMode(.middle)
                    if let subtitle { Text(subtitle).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1) }
                }
                Spacer(minLength: Space.xs)
                if checked { Image(systemName: "checkmark").font(Typo.calloutStrong).foregroundStyle(Theme.brand) }
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityIdentifier("workIn.repo.\(name)")
    }

    private func branchRow(_ b: RepoBranch, checked: Bool, isDefault: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(spacing: Space.m) {
                Image(systemName: "arrow.triangle.branch").foregroundStyle(Theme.secondary).frame(width: 20)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Space.xs) {
                        Text(b.name).lineLimit(1).truncationMode(.middle)
                        if isDefault { Text("default").font(Typo.caption).foregroundStyle(Theme.tertiary) }
                    }
                    if let pr = b.prLabel { Text(pr).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                }
                Spacer(minLength: Space.xs)
                if let at = b.at { Text(DrawerView.age(at)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                if checked { Image(systemName: "checkmark").font(Typo.calloutStrong).foregroundStyle(Theme.brand) }
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityIdentifier("workIn.branch.\(b.name)")
    }

    private func pickRepo(_ repo: String, branch: String?) {
        if git?.repo.caseInsensitiveCompare(repo) == .orderedSame {
            if let branch { git?.branch = branch }
            return
        }
        git = GitSource(repo: repo, branch: branch, newBranch: git?.newBranch ?? true)
        query = ""
    }

    private func loadBranches() async {
        branches = []; defaultBranch = nil; branchesError = nil
        guard let repo = git?.repo else { return }
        #if DEBUG
        if Demo.isOn {
            defaultBranch = "main"
            branches = [RepoBranch(name: "main", at: Date().addingTimeInterval(-3600)),
                        RepoBranch(name: "vertex/session-sources", at: Date().addingTimeInterval(-7200), prNumber: 246, prState: "open"),
                        RepoBranch(name: "ios-polish", at: Date().addingTimeInterval(-86400 * 3))]
            if git?.branch == nil { git?.branch = "main" }
            return
        }
        #endif
        loadingBranches = true
        defer { loadingBranches = false }
        do {
            let result = try await SessionSources.branches(store.rpc, repo: repo)
            guard !Task.isCancelled, git?.repo == repo else { return }
            defaultBranch = result.defaultBranch
            branches = result.branches
            if git?.branch == nil, let first = result.defaultBranch ?? result.branches.first?.name { git?.branch = first }
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled { branchesError = error.localizedDescription }
        }
    }

    private func reloadRepos() async {
        repos = []; page = 0; hasMore = true; reposError = nil
        await moreRepos()
    }

    private func moreRepos() async {
        #if DEBUG
        if Demo.isOn { repos = Demo.repos; hasMore = false; return }
        #endif
        guard hasMore, !loadingRepos else { return }
        loadingRepos = true
        defer { loadingRepos = false }
        do {
            let next = try await GitWorkspace.repos(store.rpc, page: page + 1)
            repos += next.repos.filter { r in !repos.contains { $0.fullName == r.fullName } }
            page = next.page
            hasMore = next.hasMore
        } catch HarnessError.unauthorized, HarnessError.remote(code: "http-401", _) {
            reposError = "Sign the server in to GitHub (Add workspace, Sign in with GitHub) to list your repositories."
            hasMore = false
        } catch {
            reposError = error.localizedDescription
            hasMore = false
        }
    }

    // MARK: Folder

    @ViewBuilder private var folderSections: some View {
        Section {
            if folders.isEmpty { Text("No recent folder").foregroundStyle(Theme.secondary) }
            ForEach(folders) { f in
                Button { f.pick?() } label: {
                    HStack(spacing: Space.m) {
                        Image(systemName: "folder").foregroundStyle(Theme.secondary).frame(width: 20)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.title).lineLimit(1).truncationMode(.middle)
                            if let s = f.subtitle { Text(s).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle) }
                        }
                        Spacer(minLength: Space.xs)
                        if f.checked { Image(systemName: "checkmark").font(Typo.calloutStrong).foregroundStyle(Theme.brand) }
                    }
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .disabled(f.pick == nil)
                .accessibilityIdentifier("workIn.folder.\(f.id)")
            }
            if let chooseFolder {
                Button {
                    switch chooseFolder {
                    case .typed: typed = ""; typing = true
                    case .workspace: pickingWorkspace = true
                    }
                } label: {
                    Label("Choose another folder…", systemImage: "folder.badge.plus")
                }
                .foregroundStyle(Theme.brand)
                .accessibilityIdentifier("workIn.chooseFolder")
            }
        } header: {
            Text("Recent folders on \(placeName)")
        } footer: {
            if let folderNote { Text(folderNote) }
        }
    }

    private var typedTitle: String {
        if case .typed(let title, _, _, _) = chooseFolder { return title }
        return "Folder"
    }

    private var typedPlaceholder: String {
        if case .typed(_, let placeholder, _, _) = chooseFolder { return placeholder }
        return ""
    }

    private var typedMessage: String {
        if case .typed(_, _, let message, _) = chooseFolder { return message }
        return ""
    }
}
#endif
