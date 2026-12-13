import SwiftUI

/// Add a workspace: clone a GitHub repository on the host, or register a folder
/// that is already there.
struct AddWorkspaceView: View {
    var onPick: (String) -> Void
    enum Mode: String, CaseIterable { case clone = "Clone from GitHub", folder = "Existing folder" }
    @State private var mode: Mode = .clone

    var body: some View {
        VStack(spacing: 0) {
            Segmented(options: Mode.allCases.map { ($0.rawValue, $0.rawValue) },
                      selection: Binding(get: { mode.rawValue }, set: { mode = Mode(rawValue: $0) ?? .clone }))
                .padding(.horizontal, Space.l).padding(.vertical, Space.s).macFilterRow()
            switch mode {
            case .clone: CloneFromGitHubView(onPick: onPick)
            case .folder: FolderBrowser(path: nil, onPick: onPick)
            }
        }
        .background(Theme.groupedBg.ignoresSafeArea())
        .navigationTitle("Add workspace").navigationBarTitleDisplayMode(.inline)
    }
}

struct CloneFromGitHubView: View {
    var onPick: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var config: GitWorkspace.Config?
    @State private var error: String?
    @State private var flow: GitWorkspace.DeviceFlow?
    @State private var showToken = false
    @State private var token = ""
    @State private var repos: [GitWorkspace.Repo] = []
    @State private var page = 0
    @State private var hasMore = false
    @State private var loadingRepos = false
    @State private var query = ""
    @State private var selected: GitWorkspace.Repo?
    @State private var branch = ""
    @State private var destination = ""
    @State private var job: GitWorkspace.CloneStatus?
    @State private var jobId: String?
    @State private var unsupported = false
    /// The host's token was rejected; the list needs a fresh GitHub sign-in.
    @State private var reauth = false

    var body: some View {
        List {
            if let error {
                VStack(alignment: .leading, spacing: Space.s) {
                    Text(error).font(Typo.callout).foregroundStyle(Theme.danger)
                    if reauth && flow == nil && config?.auth.throughHarness == true {
                        Text("GitHub access comes from your Vertex sign-in. Sign out of Vertex in Settings and sign in again to refresh it.")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    } else if reauth && flow == nil {
                        Button { Task { reauth = false; await startDevice() } } label: {
                            Label("Sign in again", systemImage: "person.badge.key")
                        }
                        .buttonStyle(.ds(.primary, fill: false))
                        .accessibilityIdentifier("github.reauth")
                    }
                }
                .dsRows()
            }
            if reauth, let f = flow, f.isPending { signIn }
            if unsupported {
                EmptyState("Cloning is not available", systemImage: "arrow.down.doc",
                                       description: Text("This server does not run the git-workspace plugin. Use Existing folder."))
                    .listRowBackground(Color.clear)
            } else if let config {
                if let job {
                    progress(job)
                } else if !config.auth.signedIn {
                    signIn
                } else if let selected {
                    cloneForm(selected, config: config)
                } else {
                    repoList(config)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
            }
        }
        .dsGroupedList()
        #if os(macOS)
        .macPageForm()
        .safeAreaInset(edge: .top, spacing: 0) {
            if config?.auth.signedIn == true && selected == nil && job == nil {
                TextField("Search repositories", text: $query).textFieldStyle(.roundedBorder).macPageRail().padding(.vertical, 8)
            }
        }
        #else
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Search repositories")
        #endif
        .task { await load() }
        .onDisappear { if let f = flow, f.isPending { Task { await GitWorkspace.cancelDevice(store.rpc, id: f.id) } } }
    }

    // MARK: Sign in

    @ViewBuilder private var signIn: some View {
        Section {
            if let f = flow, f.isPending {
                VStack(alignment: .leading, spacing: Space.m) {
                    Text("Enter this code on GitHub").font(Typo.callout).foregroundStyle(Theme.secondary)
                    HStack {
                        Text(f.userCode).font(.scaled(size: 32, weight: .semibold, design: .monospaced))
                            .textSelection(.enabled).accessibilityLabel("Code \(f.userCode.map(String.init).joined(separator: " "))")
                        Spacer()
                        Button { UIPasteboard.general.string = f.userCode } label: { Label("Copy", systemImage: "doc.on.doc") }
                            .buttonStyle(.ds(.secondary, fill: false))
                    }
                    Button { UIApplication.shared.open(f.verificationUri) } label: { Label("Open GitHub", systemImage: "safari") }
                        .buttonStyle(.ds(.primary))
                    HStack(spacing: Space.s) {
                        ProgressView().controlSize(.small)
                        Text("Waiting for GitHub…").font(Typo.callout).foregroundStyle(Theme.secondary)
                    }
                }
                .padding(.vertical, Space.s)
            } else {
                VStack(alignment: .leading, spacing: Space.m) {
                    Text("Sign the server in to GitHub to list and clone your repositories. The token stays on the host.")
                        .font(Typo.callout).foregroundStyle(Theme.secondary)
                    Button { Task { await startDevice() } } label: {
                        Label("Sign in with GitHub", systemImage: "person.badge.key")
                    }
                    .buttonStyle(.ds(.primary))
                    .accessibilityIdentifier("github.signin")
                }
                .padding(.vertical, Space.s)
            }
        }
        .dsRows()
        Section {
            if showToken {
                SecureField("ghp_… or github_pat_…", text: $token)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Save token") { Task { await saveToken() } }
                    .disabled(token.trimmingCharacters(in: .whitespaces).isEmpty)
            } else {
                Button("Paste a token instead") { showToken = true }
            }
        } footer: {
            Text("A fine-grained token with read access to your repositories works too.")
        }
        .dsRows()
    }

    // MARK: Repositories

    @ViewBuilder private func repoList(_ config: GitWorkspace.Config) -> some View {
        let shown = repos.filter { query.isEmpty || $0.fullName.localizedCaseInsensitiveContains(query) }
        Section {
            ForEach(shown) { r in
                Button {
                    selected = r
                    branch = ""
                    destination = ""
                } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: Space.s) {
                            Text(r.fullName).font(Typo.body).lineLimit(1)
                            if r.isPrivate { DSBadge(text: "Private", tone: .neutral) }
                        }
                        if !r.summary.isEmpty { Text(r.summary).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(2) }
                    }
                    .frame(maxWidth: .infinity, minHeight: Size.listRowHeight - 8, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
            }
            if hasMore {
                Button(loadingRepos ? "Loading…" : "Load more") { Task { await loadRepos() } }.disabled(loadingRepos)
            } else if loadingRepos {
                ProgressView()
            } else if shown.isEmpty {
                Text(query.isEmpty ? "No repositories" : "No repository matches").foregroundStyle(Theme.secondary)
            }
        } header: {
            Text(config.auth.heading)
        } footer: {
            if !query.isEmpty && hasMore { Text("Search covers the repositories loaded so far.") }
        }
        .dsRows()
        Section {
            // Any other repository: owner/repo or a full URL.
            Button("Clone by URL or owner/repo…") {
                selected = GitWorkspace.Repo(fullName: query, isPrivate: false, summary: "", defaultBranch: "", updatedAt: nil)
            }
        }
        .dsRows()
    }

    // MARK: Clone

    @ViewBuilder private func cloneForm(_ r: GitWorkspace.Repo, config: GitWorkspace.Config) -> some View {
        Section("Repository") {
            if r.fullName.isEmpty || !repos.contains(r) {
                TextField("owner/repo or https://…", text: Binding(get: { selected?.fullName ?? "" },
                                                                    set: { selected?.fullName = $0 }))
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            } else {
                HStack {
                    Text(r.fullName).font(Typo.bodyStrong)
                    if r.isPrivate { DSBadge(text: "Private", tone: .neutral) }
                }
            }
        }
        .dsRows()
        Section {
            TextField(r.defaultBranch.isEmpty ? "Default branch" : r.defaultBranch, text: $branch)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        } header: { Text("Branch") }
        .dsRows()
        Section {
            TextField(GitWorkspace.defaultDestination(root: config.defaultRoot, fullName: r.fullName), text: $destination)
                .font(.scaled(size: 14, design: .monospaced))
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        } header: { Text("Destination on the host") } footer: {
            Text(config.depth > 0 ? "Shallow clone, the last \(config.depth) commits." : "Full history.")
        }
        .dsRows()
        Section {
            Button { Task { await clone(r) } } label: { Label("Clone", systemImage: "arrow.down.circle") }
                .buttonStyle(.ds(.primary))
                .disabled(r.fullName.trimmingCharacters(in: .whitespaces).isEmpty)
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            Button("Choose another repository") { selected = nil }
                .frame(maxWidth: .infinity).listRowBackground(Color.clear)
        }
    }

    @ViewBuilder private func progress(_ j: GitWorkspace.CloneStatus) -> some View {
        Section {
            HStack(spacing: Space.s) {
                if j.isRunning { ProgressView().controlSize(.small) }
                Text(j.isRunning ? "Cloning…" : j.state == "done" ? "Cloned" : j.state == "cancelled" ? "Cancelled" : "Clone failed")
                    .font(Typo.bodyStrong)
            }
            if let e = j.error { Text(e).font(Typo.callout).foregroundStyle(Theme.danger) }
            ScrollView {
                Text((j.truncated ? "…\n" : "") + j.lines.joined(separator: "\n"))
                    .font(Typo.codeSmall).foregroundStyle(Theme.codeInk)
                    .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
            }
            .frame(minHeight: 120, maxHeight: 260)
            .padding(Space.s)
            .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            if j.isRunning, let id = jobId {
                Button("Cancel clone", role: .destructive) { Task { await GitWorkspace.cancelClone(store.rpc, id: id) } }
            } else if !j.isRunning {
                Button("Back") { job = nil; jobId = nil }
            }
        }
        .dsRows()
    }

    // MARK: Actions

    private func load() async {
        do {
            config = try await GitWorkspace.config(store.rpc)
            error = nil
            if config?.auth.signedIn == true && repos.isEmpty { await loadRepos() }
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            unsupported = true
        } catch let e { error = e.localizedDescription }
    }

    private func loadRepos() async {
        loadingRepos = true
        defer { loadingRepos = false }
        do {
            let r = try await GitWorkspace.repos(store.rpc, page: page + 1)
            repos += r.repos.filter { n in !repos.contains { $0.id == n.id } }
            page = r.page
            hasMore = r.hasMore
        } catch let e {
            error = e.localizedDescription
            reauth = GitWorkspace.needsSignIn(e)
        }
    }

    private func startDevice() async {
        error = nil
        do {
            var f = try await GitWorkspace.startDevice(store.rpc)
            flow = f
            await UIApplication.shared.open(f.verificationUri)
            // The plugin polls GitHub; this polls the plugin every 2 s.
            while f.isPending, !Task.isCancelled {
                try await Task.sleep(for: .seconds(2))
                f = try await GitWorkspace.device(store.rpc, id: f.id)
                flow = f
            }
            if let failure = f.failure { error = failure } else {
                error = nil
                repos = []; page = 0; hasMore = false
                await load()
            }
            flow = nil
        } catch is CancellationError {
        } catch let e { error = e.localizedDescription; flow = nil }
    }

    private func saveToken() async {
        do {
            _ = try await GitWorkspace.saveToken(store.rpc, token.trimmingCharacters(in: .whitespaces))
            token = ""; showToken = false
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func clone(_ r: GitWorkspace.Repo) async {
        error = nil
        do {
            let id = try await GitWorkspace.clone(store.rpc, url: r.fullName.trimmingCharacters(in: .whitespaces),
                                                  branch: branch.trimmingCharacters(in: .whitespaces),
                                                  destination: destination.trimmingCharacters(in: .whitespaces))
            jobId = id
            var s = GitWorkspace.CloneStatus(["state": "running"])
            job = s
            while s.isRunning, !Task.isCancelled {
                try await Task.sleep(for: .seconds(1))
                s = try await GitWorkspace.status(store.rpc, id: id)
                job = s
            }
            if s.state == "done", let path = s.path, let wid = try await store.createWorkspace(path: path) {
                store.selectedWorkspaceId = wid
                Haptics.approve()
                onPick(wid)
            }
        } catch let e { error = e.localizedDescription }
    }
}

/// Settings row: the host's GitHub account and Sign out.
struct GitHubAccountRow: View {
    @Environment(HarnessStore.self) private var store
    @State private var auth: GitWorkspace.Auth?
    @State private var unavailable = false

    var body: some View {
        Group {
            if unavailable {
                LabeledContent("GitHub", value: "Not available")
            } else if let auth {
                LabeledContent("GitHub", value: auth.throughHarness ? "\(auth.label), through Vertex" : auth.signedIn ? auth.label : "Not signed in")
                if auth.canSignOut {
                    Button("Sign out of GitHub", role: .destructive) {
                        Task { self.auth = try? await GitWorkspace.signOut(store.rpc) }
                    }
                }
            } else {
                LabeledContent("GitHub") { ProgressView().controlSize(.small) }
            }
        }
        .task {
            do { auth = try await GitWorkspace.config(store.rpc).auth } catch { unavailable = true }
        }
    }
}
