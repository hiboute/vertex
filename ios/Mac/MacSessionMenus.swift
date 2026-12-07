import SwiftUI

// MARK: - Pieces of the Mac's new-session menus (Claude desktop app layout)

/// A line of one of the menus: icon, title, grey subtitle, an optional mode
/// tag ("Folder · Git"), the check on the right; greyed when disabled.
struct MacMenuLine: View {
    var icon: String?
    var title: String
    var subtitle: String? = nil
    var tag: String? = nil
    var checked = false
    var disabled = false
    var action: () -> Void

    var body: some View {
        PopoverRow(action: action) {
            HStack(spacing: 9) {
                if let icon {
                    Image(systemName: icon).font(.system(size: 12)).foregroundStyle(Theme.secondary).frame(width: 16)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.system(size: 13)).lineLimit(1).truncationMode(.middle)
                    if let subtitle {
                        Text(subtitle).font(.system(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle)
                    }
                }
                Spacer(minLength: 8)
                if let tag, !tag.isEmpty {
                    Text(tag).font(.system(size: 10)).foregroundStyle(Theme.tertiary)
                        .padding(.horizontal, 5).padding(.vertical, 1)
                        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                }
                if checked {
                    Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.brand)
                }
            }
        }
        .disabled(disabled)
        .opacity(disabled ? 0.45 : 1)
    }
}

/// A menu: an optional header (the Folder | Git switch), a search field, a
/// scrolling body, a footer, on the surface colour.
struct MacMenuFrame<Header: View, Content: View, Footer: View>: View {
    @Binding var search: String
    var prompt: String
    var width: CGFloat = 340
    @ViewBuilder var header: Header
    @ViewBuilder var content: Content
    @ViewBuilder var footer: Footer
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").font(.system(size: 11)).foregroundStyle(Theme.tertiary)
                TextField(prompt, text: $search).textFieldStyle(.plain).font(.system(size: 13)).focused($focused)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) { content }.padding(.vertical, 6)
            }
            .frame(maxHeight: 420)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            VStack(alignment: .leading, spacing: 0) { footer }.padding(.vertical, 6)
        }
        .frame(width: width)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
        .onAppear { focused = true }
    }
}

// MARK: - Where it runs: the grouped menu under "Choose environment"

/// One place in the environment menu.
struct MacPlaceRow: Identifiable {
    var place: MacPlace
    var title: String
    var subtitle: String?
    var icon: String
    var tag: String
    var checked: Bool
    var disabled = false
    /// The saved environment, for Edit.
    var env: HarnessEnvironment? = nil
    var id: String { place.key }
}

/// Search; Cloud (Default, Sandboxed, the cloud environments), Macs (online,
/// offline greyed), Dev boxes (Coder dev box, SSH); Add SSH connection… and New environment.
struct MacPlaceMenu: View {
    var groups: [(title: String, rows: [MacPlaceRow])]
    var error: String?
    var pick: (MacPlace) -> Void
    var edit: (HarnessEnvironment) -> Void
    var addSSH: () -> Void
    var create: () -> Void
    @State private var query = ""

    var body: some View {
        MacMenuFrame(search: $query, prompt: "Search environments", width: 340) {
            EmptyView()
        } content: {
            let shown = groups.map { (title: $0.title, rows: $0.rows.filter(matches)) }.filter { !$0.rows.isEmpty }
            ForEach(Array(shown.enumerated()), id: \.offset) { i, g in
                if i > 0 { PopoverDivider() }
                PopoverHeader(text: g.title)
                ForEach(g.rows) { r in
                    MacMenuLine(icon: r.icon, title: r.title, subtitle: r.subtitle, tag: r.tag, checked: r.checked, disabled: r.disabled) {
                        pick(r.place)
                    }
                    .contextMenu { if let e = r.env { Button("Edit\u{2026}") { edit(e) } } }
                    .accessibilityIdentifier("newSession.place." + r.id)
                }
            }
            if shown.isEmpty { PopoverNote(text: "No environment matches \u{201C}\(query)\u{201D}") }
            if let error { PopoverNote(text: error, danger: true) }
        } footer: {
            MacMenuLine(icon: "plus", title: "Add SSH connection\u{2026}", action: addSSH)
            MacMenuLine(icon: "plus", title: "New environment", action: create)
        }
    }

    private func matches(_ r: MacPlaceRow) -> Bool {
        query.isEmpty || r.title.localizedCaseInsensitiveContains(query) || (r.subtitle ?? "").localizedCaseInsensitiveContains(query)
    }
}

// MARK: - The source: Folder | Git

/// A folder line of the source menu.
struct MacFolderItem: Identifiable {
    var path: String
    var title: String
    var subtitle: String?
    var checked: Bool
    var id: String { path }
}

/// The source chip's menu, opening upward: the Folder | Git switch (Folder
/// greyed where nothing persists), a search, then in Git mode Recent, All
/// repositories and Clone from URL…; in Folder mode the place's recent
/// folders, No folder and Choose folder…
struct MacSourceMenu: View {
    var mode: SessionSourceMode
    var folderAllowed: Bool
    var setMode: (SessionSourceMode) -> Void
    var placeName: String
    // Git
    var pickedRepo: String?
    var recentRepos: [RecentRepo]
    var pickRepo: (_ repo: String, _ branch: String?) -> Void
    var cloneFromURL: () -> Void
    // Folder
    var folders: [MacFolderItem]
    /// nil: the place has no "No folder" (a fixed folder, the server's workspaces).
    var noFolderChecked: Bool?
    var pickFolder: (String?) -> Void
    var chooseFolder: (() -> Void)?

    @Environment(HarnessStore.self) private var store
    @State private var query = ""
    @State private var repos: [GitWorkspace.Repo] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var error: String?
    @State private var showAll = false

    var body: some View {
        MacMenuFrame(search: $query, prompt: mode == .git ? "Search repositories or paste owner/repo" : "Search folders on \(placeName)",
                     width: 340) {
            modeSwitch.padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 2)
        } content: {
            if mode == .git { gitBody } else { folderBody }
        } footer: {
            if mode == .git {
                MacMenuLine(icon: "plus", title: "Clone from URL\u{2026}", action: cloneFromURL)
            } else {
                if let noFolderChecked {
                    MacMenuLine(icon: nil, title: "No folder", subtitle: "starts in the home folder", checked: noFolderChecked) { pickFolder(nil) }
                }
                if let chooseFolder {
                    MacMenuLine(icon: "plus", title: "Choose folder\u{2026}", action: chooseFolder)
                }
                if noFolderChecked == nil && chooseFolder == nil {
                    PopoverNote(text: "The folder is set by the environment.")
                }
            }
        }
        .task(id: mode) { if mode == .git, repos.isEmpty { await more() } }
        .onChange(of: query) { _, q in if mode == .git, !q.isEmpty, hasMore, !loading { Task { await more() } } }
    }

    private var modeSwitch: some View {
        HStack(spacing: 2) {
            segment(.folder, "Folder", "folder", allowed: folderAllowed)
            segment(.git, "Git", "arrow.triangle.branch", allowed: true)
        }
        .padding(3)
        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private func segment(_ m: SessionSourceMode, _ title: String, _ icon: String, allowed: Bool) -> some View {
        Button { setMode(m) } label: {
            HStack(spacing: 6) {
                Image(systemName: icon).font(.system(size: 11))
                Text(title).font(.system(size: 13, weight: mode == m ? .medium : .regular))
            }
            .foregroundStyle(mode == m ? Theme.ink : Theme.secondary)
            .frame(maxWidth: .infinity).frame(height: 26)
            .background(mode == m ? Theme.surface : Color.clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .shadow(color: .black.opacity(mode == m ? 0.08 : 0), radius: 2, y: 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!allowed)
        .opacity(allowed ? 1 : 0.45)
        .help(allowed ? title : "Nothing persists on this place: Git only")
        .accessibilityIdentifier("newSession.source." + m.rawValue)
    }

    // MARK: Git

    @ViewBuilder private var gitBody: some View {
        if let typed = MacSourceText.repo(from: query), typed != pickedRepo,
           !recentRepos.contains(where: { $0.repo == typed }), !repos.contains(where: { $0.fullName == typed }) {
            MacMenuLine(icon: "book.closed", title: typed, subtitle: "Use this repository") { pickRepo(typed, nil) }
            PopoverDivider()
        }
        let recent = recentRepos.filter { matches($0.repo) }
        if !recent.isEmpty {
            PopoverHeader(text: "Recent")
            ForEach(recent, id: \.repo) { r in
                MacMenuLine(icon: "book.closed", title: r.repo,
                            subtitle: [r.branch, MacSourceText.relative(r.at)].compactMap { $0 }.joined(separator: " \u{00B7} "),
                            checked: r.repo == pickedRepo) { pickRepo(r.repo, r.branch) }
            }
        }
        let others = repos.filter { r in !recentRepos.contains { $0.repo == r.fullName } && matches(r.fullName) }
        let limit = showAll || !query.isEmpty ? others.count : min(others.count, 5)
        if !others.isEmpty {
            if !recent.isEmpty { PopoverDivider() }
            PopoverHeader(text: "All repositories")
            ForEach(others.prefix(limit)) { r in
                MacMenuLine(icon: "book.closed", title: r.fullName, checked: r.fullName == pickedRepo) { pickRepo(r.fullName, nil) }
                    .help(r.summary.isEmpty ? r.fullName : r.summary)
                    .onAppear { if (showAll || !query.isEmpty), r == others.last { Task { await more() } } }
            }
            if limit < others.count || (!showAll && hasMore && query.isEmpty) {
                PopoverRow(action: { showAll = true; Task { await more() } }) { Text("More").font(.system(size: 13)) }
            }
        }
        if loading { ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(8) }
        if let error { PopoverNote(text: error, danger: true) }
        if !loading, error == nil, recent.isEmpty, others.isEmpty, MacSourceText.repo(from: query) == nil {
            PopoverNote(text: query.isEmpty ? "No repositories yet" : "No repository matches \u{201C}\(query)\u{201D}")
        }
    }

    private func matches(_ name: String) -> Bool { query.isEmpty || name.localizedCaseInsensitiveContains(query) }

    /// The account's repositories, a page at a time (as RepoPicker).
    private func more() async {
        #if DEBUG
        if Demo.isOn { repos = Demo.repos; hasMore = false; return }
        #endif
        guard hasMore, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let next = try await GitWorkspace.repos(store.rpc, page: page + 1)
            repos += next.repos.filter { r in !repos.contains { $0.fullName == r.fullName } }
            page = next.page
            hasMore = next.hasMore
        } catch HarnessError.unauthorized, HarnessError.remote(code: "http-401", _) {
            error = "Sign in with GitHub on the website (Settings) to list your repositories."
            hasMore = false
        } catch {
            self.error = error.localizedDescription
            hasMore = false
        }
    }

    // MARK: Folder

    @ViewBuilder private var folderBody: some View {
        let shown = folders.filter { query.isEmpty || $0.path.localizedCaseInsensitiveContains(query) }
        if !shown.isEmpty {
            PopoverHeader(text: "Recent on \(placeName)")
            ForEach(shown) { f in
                MacMenuLine(icon: "folder", title: f.title, subtitle: f.subtitle, checked: f.checked) { pickFolder(f.path) }
                    .help(f.path)
            }
        } else {
            PopoverNote(text: query.isEmpty ? "No recent folder on \(placeName)" : "No folder matches \u{201C}\(query)\u{201D}")
        }
    }
}

// MARK: - The branch

/// The branch chip's menu: search, the repository's branches (default first,
/// "PR #n" under the ones with a pull request), then "Work on a new branch".
struct MacBranchMenu: View {
    var repo: String
    var branches: [RepoBranch]
    var defaultBranch: String?
    var picked: String?
    var loading: Bool
    var error: String?
    @Binding var newBranch: Bool
    var pick: (String) -> Void
    @State private var query = ""

    private var current: String? { picked ?? defaultBranch }

    var body: some View {
        MacMenuFrame(search: $query, prompt: "Search branches", width: 340) {
            EmptyView()
        } content: {
            let shown = branches.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
            PopoverHeader(text: MacSourceText.shortName(repo))
            ForEach(shown) { b in
                MacMenuLine(icon: "arrow.triangle.branch", title: b.name,
                            subtitle: MacSourceText.branchSubtitle(b, isDefault: b.name == defaultBranch),
                            checked: b.name == current) { pick(b.name) }
            }
            if loading { ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(8) }
            if let error { PopoverNote(text: error, danger: true) }
            if !loading, error == nil, shown.isEmpty {
                PopoverNote(text: query.isEmpty ? "No branches" : "No branch matches \u{201C}\(query)\u{201D}")
            }
        } footer: {
            Toggle(isOn: $newBranch) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Work on a new branch").font(.system(size: 13))
                    Text(MacSourceText.newBranchHint(base: current ?? "the default branch"))
                        .font(.system(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle)
                }
            }
            .toggleStyle(.checkbox)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .accessibilityIdentifier("newSession.newBranch")
        }
    }
}
