import SwiftUI

/// Above the composer, as the web's git-pr-status: the session's pull request
/// (number, branch, live state), or "N commits ahead of base" with Create PR
/// and Draft while the branch has none. Polled every 15 s while the app is in
/// front, when a turn ends, and on foreground.
struct GitPRDock: View {
    @Bindable var controller: SessionController
    @Environment(HarnessStore.self) private var store
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    @State private var state: GitPR.Session?
    @State private var busy = false
    @State private var error: String?
    @State private var hiddenTick = 0
    /// Right after Create PR, refresh every few seconds for a minute, so a merge
    /// done on GitHub shows soon after coming back.
    @State private var fastUntil: Date?
    /// Failed refreshes in a row: after a few, the last state is too old to show.
    @State private var failures = 0
    @State private var mergeSheet: GitPR.PullRequest?
    @State private var merging = false
    @State private var mergedTick = 0
    @State private var readyBusy = false
    @State private var actionError: String?

    private var cwd: String? {
        let c = store.sessions[controller.sessionId]?.cwd ?? controller.root
        return c.isEmpty ? nil : c
    }

    var body: some View {
        // A container that always exists, so the polling task runs before the first answer.
        VStack(spacing: 0) {
            if let s = state {
                if let pr = s.pr {
                    if !GitPR.isHidden(pr, session: controller.sessionId) || hiddenTick < 0 { chip(pr) }
                } else if let c = s.create, !controller.isRunning {
                    createBar(c)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Space.l).padding(.bottom, state == nil ? 0 : Space.xs)
        .animation(Motion.standard, value: state)
        .task(id: "\(controller.sessionId)|\(cwd ?? "")|\(phase == .active)") {
            guard phase == .active, cwd != nil else { return }
            while !Task.isCancelled {
                await poll()
                let fast = fastUntil.map { $0 > .now } ?? false
                try? await Task.sleep(for: .seconds(fast ? 4 : 15))
            }
        }
        .onChange(of: controller.isRunning) { was, now in
            if was && !now { Task { await poll() } }
        }
    }

    private func poll() async {
        #if DEBUG
        if Demo.isOn { state = Demo.gitPR(controller.sessionId); return }
        #endif
        guard let cwd else { return }
        // Keep the last known state through a transient failure, as the web does,
        // but not through several: then nothing is better than a stale "Open".
        if let s = try? await GitPR.session(store.rpc, sessionId: controller.sessionId, cwd: cwd) {
            state = s
            failures = 0
        } else {
            failures += 1
            if failures >= 3 { state = nil }
        }
    }

    private func chip(_ pr: GitPR.PullRequest) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                Button { if let u = pr.url { openURL(u) } } label: {
                    HStack(spacing: Space.s) {
                        Image(systemName: pr.state == .merged ? "arrow.triangle.merge" : "arrow.triangle.branch")
                            .font(.scaled(size: 13, weight: .semibold)).foregroundStyle(color(pr.state))
                        Text("#\(pr.number)").font(Typo.calloutStrong).monospacedDigit()
                        Text(pr.branch).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: Space.xs)
                        badge(pr.stateName, color(pr.state))
                    }
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("Pull request #\(pr.number): \(pr.title), \(pr.stateName)")
                .accessibilityIdentifier("gitpr.chip")
                Button {
                    GitPR.hide(pr, session: controller.sessionId)
                    withAnimation(Motion.standard) { hiddenTick += 1; state = state.map { var s = $0; s.pr = pr; return s } }
                } label: {
                    Image(systemName: "xmark").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.tertiary)
                        .frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .accessibilityLabel("Hide")
                .accessibilityIdentifier("gitpr.hide")
            }
            // Conflicts, CI and the action, while the pull request is open or a draft.
            if pr.isActive {
                HStack(spacing: Space.s) {
                    if pr.showsConflicts {
                        badge("Conflicts", Theme.danger)
                            .accessibilityHint("This branch conflicts with its base branch.")
                            .accessibilityIdentifier("gitpr.conflicts")
                    }
                    if let b = pr.checksBadge, let checks = pr.checks {
                        Button { if let u = checks.url { openURL(u) } } label: {
                            HStack(spacing: 4) {
                                Image(systemName: Self.checksIcon(b)).font(.scaled(size: 11, weight: .bold))
                                Text(Self.checksLabel(b)).font(Typo.captionStrong)
                            }
                            .foregroundStyle(Self.checksColor(b))
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(Self.checksColor(b).opacity(0.12), in: Capsule())
                        }
                        .accessibilityHint(checks.detail)
                        .accessibilityIdentifier("gitpr.checks")
                    }
                    Spacer(minLength: Space.xs)
                    if pr.state == .open {
                        Button { mergeSheet = pr } label: { actionLabel("Merge", busy: false, primary: pr.canMerge) }
                            .disabled(!pr.canMerge || merging)
                            .accessibilityHint(pr.mergeHint)
                            .accessibilityIdentifier("gitpr.merge")
                    } else {
                        Button { Task { await markReady() } } label: { actionLabel(readyBusy ? "Marking ready…" : "Ready for review", busy: readyBusy, primary: true) }
                            .disabled(readyBusy)
                            .accessibilityHint("Mark pull request #\(pr.number) ready for review")
                            .accessibilityIdentifier("gitpr.ready")
                    }
                }
                .padding(.trailing, Space.s)
                if let actionError {
                    Text(actionError).font(Typo.footnote).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("gitpr.actionError")
                }
            }
        }
        .padding(.leading, Space.m).padding(.trailing, Space.xs).padding(.vertical, pr.isActive ? Space.s : 0)
        .frame(minHeight: 40)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: pr.isActive ? Radius.lg : 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: pr.isActive ? Radius.lg : 20, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gitpr.card")
        .id(hiddenTick)
        .sheet(item: $mergeSheet) { pr in
            MergeSheet(pr: pr) { method, title, message in await merge(pr, method: method, title: title, message: message) }
                .dsSheet()
        }
        .sensoryFeedback(.success, trigger: mergedTick)
    }

    private func badge(_ text: String, _ color: Color) -> some View {
        Text(text).font(Typo.captionStrong).foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(color.opacity(0.12), in: Capsule())
    }

    private func actionLabel(_ title: String, busy: Bool, primary: Bool) -> some View {
        HStack(spacing: 6) {
            if busy { ProgressView().controlSize(.mini) }
            Text(title)
        }
        .font(Typo.calloutStrong)
        .foregroundStyle(primary ? Theme.onAccent : Theme.tertiary)
        .padding(.horizontal, Space.m).frame(height: 30)
        .background(primary ? Theme.accent : Theme.sunken, in: Capsule())
    }

    static func checksLabel(_ b: GitPR.Checks.Badge) -> String {
        switch b { case .success: "CI passing"; case .failure: "CI failing"; case .pending: "CI running"; case .unknown: "CI unknown" }
    }

    static func checksIcon(_ b: GitPR.Checks.Badge) -> String {
        switch b { case .success: "checkmark"; case .failure: "xmark"; case .pending: "circle.dotted"; case .unknown: "questionmark" }
    }

    /// GitHub's colors: green passing, red failing, amber running, grey unavailable.
    static func checksColor(_ b: GitPR.Checks.Badge) -> Color {
        switch b { case .success: Theme.success; case .failure: Theme.danger; case .pending: Theme.warnText; case .unknown: Theme.secondary }
    }

    /// The new chip summary replaces the old one; nil message on success.
    private func merge(_ pr: GitPR.PullRequest, method: GitPR.MergeMethod, title: String, message: String) async -> String? {
        merging = true
        defer { merging = false }
        #if DEBUG
        if Demo.isOn {
            state = state.map { var s = $0; s.pr = Demo.mergedPR(); return s }
            mergedTick += 1
            return nil
        }
        #endif
        guard let cwd else { return "No folder for this session." }
        do {
            let merged = try await GitPR.merge(store.rpc, sessionId: controller.sessionId, cwd: cwd, method: method,
                                               title: title, message: message, sha: pr.headSha)
            state = state.map { var s = $0; s.pr = merged; return s }
            mergedTick += 1
            return nil
        } catch let e {
            return e.localizedDescription  // 409 and GitHub's refusals, with their message
        }
    }

    private func markReady() async {
        readyBusy = true
        actionError = nil
        defer { readyBusy = false }
        #if DEBUG
        if Demo.isOn { state = state.map { var s = $0; s.pr = Demo.readyPR(); return s }; return }
        #endif
        guard let cwd else { return }
        do {
            let pr = try await GitPR.ready(store.rpc, sessionId: controller.sessionId, cwd: cwd)
            state = state.map { var s = $0; s.pr = pr; return s }
            fastUntil = Date().addingTimeInterval(60)
        } catch let e { actionError = e.localizedDescription }
    }

    private func createBar(_ c: GitPR.Create) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                Image(systemName: "arrow.triangle.branch").font(.scaled(size: 13, weight: .semibold)).foregroundStyle(Theme.success)
                VStack(alignment: .leading, spacing: 0) {
                    Text(c.branch).font(Typo.calloutStrong).lineLimit(1).truncationMode(.middle)
                    Text(c.summary).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                Spacer(minLength: Space.xs)
                Button("Draft") { Task { await create(draft: true) } }
                    .font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                    .padding(.horizontal, Space.m).frame(height: 32)
                    .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
                    .accessibilityHint("Create a draft pull request")
                    .accessibilityIdentifier("gitpr.draft")
                Button { Task { await create(draft: false) } } label: {
                    Group {
                        if busy { ProgressView().controlSize(.small).tint(Theme.onAccent) } else { Text("Create PR") }
                    }
                    .font(Typo.calloutStrong).foregroundStyle(Theme.onAccent)
                    .padding(.horizontal, Space.m).frame(height: 32)
                    .background(Theme.accent, in: Capsule())
                }
                .accessibilityHint("Push \(c.branch) and open a pull request into \(c.base)")
                .accessibilityIdentifier("gitpr.create")
            }
            .disabled(busy)
            if let error {
                Text(error).font(Typo.footnote).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gitpr.createBar")
    }

    private func create(draft: Bool) async {
        busy = true
        error = nil
        defer { busy = false }
        #if DEBUG
        if Demo.isOn {
            let pr = Demo.createdPR(draft: draft)
            state = state.map { var s = $0; s.pr = pr; s.create = nil; return s }
            return
        }
        #endif
        guard let cwd else { return }
        do {
            let pr = try await GitPR.create(store.rpc, sessionId: controller.sessionId, cwd: cwd, draft: draft)
            state = state.map { var s = $0; s.pr = pr; s.create = nil; return s }
            fastUntil = Date().addingTimeInterval(60)
            if let u = pr.url { openURL(u) }
        } catch let e {
            // The server's own message ("GitHub refused it: …").
            error = e.localizedDescription
        }
    }

    /// GitHub's colors: green open, grey draft, purple merged, red closed.
    private func color(_ s: GitPR.PullRequest.State) -> Color {
        switch s {
        case .open: Theme.success
        case .draft: Theme.secondary
        case .merged: Color(red: 0.51, green: 0.31, blue: 0.87)
        case .closed: Theme.danger
        }
    }
}

extension GitPR.PullRequest: Identifiable { var id: Int { number } }

/// Merge confirmation, as the web's: method (squash by default), the commit
/// title and message prefilled from the server's suggestion, a warning when CI
/// fails, then Merge with the head commit the chip saw.
struct MergeSheet: View {
    var pr: GitPR.PullRequest
    var merge: (GitPR.MergeMethod, String, String) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var method: GitPR.MergeMethod = .squash
    @State private var title = ""
    @State private var message = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        #if os(macOS)
        MacSheet(title: "Merge pull request #\(pr.number)", confirm: busy ? "Merging…" : "Merge", confirmDisabled: busy,
                 onCancel: { dismiss() }, onConfirm: { busy = true; error = nil; Task { let e = await merge(method, title, message); busy = false; if let e { error = e } else { dismiss() } } }) {
            fields
        }
        .onAppear {
            title = pr.merge?.title ?? pr.title
            message = pr.merge?.message ?? ""
        }
        #else
        phoneBody
        #endif
    }

    /// The form's sections, shared by the Mac sheet and the phone screen.
    @ViewBuilder private var fields: some View {
                    Section {
                        Picker("Method", selection: $method) {
                            ForEach(GitPR.MergeMethod.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.inline).labelsHidden()
                        .accessibilityIdentifier("merge.method")
                    }
                    Section("Commit title") {
                        #if os(macOS)
                        TextField("", text: $title, prompt: Text("Commit title")).textFieldStyle(.roundedBorder)
                            .multilineTextAlignment(.leading).accessibilityIdentifier("merge.title")
                        #else
                        TextField("Commit title", text: $title, axis: .vertical).lineLimit(1...3)
                            .accessibilityIdentifier("merge.title")
                        #endif
                    }
                    Section {
                        #if os(macOS)
                        MacTextEditor(text: $message, placeholder: "Commit message", minHeight: 120)
                            .font(.system(size: 12, design: .monospaced))
                            .accessibilityIdentifier("merge.message")
                        #else
                        TextField("Commit message", text: $message, axis: .vertical).lineLimit(3...10)
                            .font(.system(.callout, design: .monospaced))
                            .accessibilityIdentifier("merge.message")
                        #endif
                    } header: {
                        Text("Commit message")
                    } footer: {
                        Text("Squash merge is the default: \(pr.baseName) gets one commit with this title and message.")
                    }
                    if pr.checksBadge == .failure {
                        Label("CI is failing. GitHub may still refuse the merge.", systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(Theme.warnText).font(Typo.footnote)
                            .accessibilityIdentifier("merge.checksWarn")
                    }
                    if let error {
                        Text(error).foregroundStyle(Theme.danger).font(Typo.footnote)
                            .accessibilityIdentifier("merge.error")
                    }
    }

    private var phoneBody: some View {
        NavigationStack {
            Form {
                Group {
                    fields
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Merge pull request #\(pr.number)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Merging…" : "Merge") {
                        busy = true
                        error = nil
                        Task {
                            let e = await merge(method, title, message)
                            busy = false
                            if let e { error = e } else { dismiss() }
                        }
                    }
                    .disabled(busy)
                    .accessibilityIdentifier("merge.confirm")
                }
            }
            .onAppear {
                title = pr.merge?.title ?? pr.title
                message = pr.merge?.message ?? ""
            }
        }
    }
}

/// The branch a new session gets, as the web's picker: a new branch from the
/// default one (preselected), from another base, an existing branch, or none.
struct BranchPickerSheet: View {
    var info: GitPR.Branches
    var current: GitPR.Choice
    var pick: (GitPR.Choice) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var shown: [GitPR.Branches.Branch] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return info.branches.filter { q.isEmpty || $0.name.lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        row("New branch from \(info.defaultBranch)", systemImage: "plus", selected: current == .new(base: info.defaultBranch)) {
                            choose(.new(base: info.defaultBranch))
                        }
                        .accessibilityIdentifier("branch.new")
                        row("No branch: work in the clone (\(info.defaultBranch))", systemImage: "folder", selected: current == .none) {
                            choose(.none)
                        }
                        .accessibilityIdentifier("branch.none")
                    } footer: {
                        Text("The session gets its own copy of the repository on this branch.")
                    }
                    Section("Existing branches") {
                        if shown.isEmpty { Text("No branch matches.").foregroundStyle(Theme.secondary) }
                        ForEach(shown) { b in
                            HStack {
                                row(b.name, systemImage: "arrow.triangle.branch", selected: current == .existing(b.name),
                                    detail: b.at.map { DrawerView.age($0) }) { choose(.existing(b.name)) }
                                Button("New from here") { choose(.new(base: b.name)) }
                                    .font(Typo.footnoteStrong).foregroundStyle(Theme.brand).buttonStyle(.borderless)
                            }
                            .accessibilityIdentifier("branch.\(b.name)")
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search branches")
            .navigationTitle("Branch").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
        }
    }

    private func choose(_ c: GitPR.Choice) { pick(c); dismiss() }

    private func row(_ title: String, systemImage: String, selected: Bool, detail: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Space.m) {
                Image(systemName: systemImage).foregroundStyle(Theme.secondary).frame(width: 20)
                Text(title).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: Space.xs)
                if let detail { Text(detail).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                if selected { Image(systemName: "checkmark").font(Typo.calloutStrong) }
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
    }
}

/// The repository's open issues and pull requests (the web's start-screen
/// panel): Start session puts one into the draft, and a pull request from
/// this repository also picks its branch.
struct GitHubWorkSheet: View {
    var work: GitPR.Work
    var start: (String, GitPR.Choice?) -> Void
    var refresh: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var tab = "issues"
    @State private var query = ""

    private var items: [GitPR.Work.Item] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return (tab == "issues" ? work.issues : work.pulls)
            .filter { q.isEmpty || $0.title.lowercased().contains(q) || "#\($0.number)".contains(q) || $0.author.lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    if items.isEmpty {
                        Text(tab == "issues" ? "No open issues." : "No open pull requests.").foregroundStyle(Theme.secondary)
                    }
                    ForEach(items) { item in row(item) }
                }
                .dsRows()
            }
            .dsGroupedList()
            .safeAreaInset(edge: .top) {
                Segmented(options: [("issues", "Issues"), ("pulls", "Pull requests")], selection: $tab)
                    .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
            }
            .searchable(text: $query, prompt: "Filter")
            .refreshable { await refresh() }
            .navigationTitle(work.repo).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                DoneToolbarItem()
                ToolbarItem(placement: .topBarLeading) {
                    if let u = URL(string: "https://github.com/\(work.repo)/\(tab == "issues" ? "issues" : "pulls")") {
                        Link(destination: u) { Image(systemName: "arrow.up.right.square") }.accessibilityLabel("Open on GitHub")
                    }
                }
            }
        }
    }

    private func row(_ item: GitPR.Work.Item) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                Text("#\(item.number)").font(Typo.calloutStrong).foregroundStyle(Theme.secondary).monospacedDigit()
                Text(item.title).font(Typo.bodyStrong).lineLimit(2)
            }
            HStack(spacing: Space.s) {
                if tab == "pulls" {
                    if item.draft { DSBadge(text: "draft", tone: .neutral) }
                    if item.fork { DSBadge(text: "fork", tone: .warn) }
                    if let b = item.branch, !b.isEmpty { Text(b).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle) }
                } else {
                    ForEach(item.labels, id: \.self) { DSBadge(text: $0, tone: .info) }
                }
                Text([item.author.isEmpty ? nil : "@\(item.author)", item.updatedAt.map { DrawerView.age($0) }].compactMap { $0 }.joined(separator: " · "))
                    .font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                Spacer(minLength: 0)
                Button("Start session") {
                    let s = tab == "issues" ? GitPR.start(issue: item) : GitPR.start(pull: item)
                    start(s.draft, s.choice)
                    dismiss()
                }
                .font(Typo.footnoteStrong).buttonStyle(.borderless).foregroundStyle(Theme.brand)
                .accessibilityIdentifier("github.start.\(item.number)")
            }
        }
        .padding(.vertical, 2)
    }
}
