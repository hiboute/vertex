import SwiftUI

/// A project's threads, shared by the iPhone and iPad project home (ProjectHomeView, its
/// Threads tab and panel) and the Mac project page (MacProjectDetail, its inspector): search and
/// filter, the Artifacts strip, then Pinned, Waiting on you, Working, Stopped on an error and
/// Idle, and a "Resolved" row that opens the resolved threads.

/// The project chat's session and the project's threads, read every 5 s while shown.
@MainActor
@Observable
final class ProjectThreadsModel {
    let projectId: String
    let content: ProjectContent
    var page: ProjectThreadsPage? { content.threads.value }
    /// Why the project has no project chat here (the harness has no project threads, or it failed).
    private(set) var unavailable: String?
    /// The project chat, followed while the project is open.
    private(set) var chat: SessionController?
    private(set) var chatError: String?
    private(set) var loaded = false

    init(content: ProjectContent) {
        self.projectId = content.id
        self.content = content
        self.loaded = page != nil
    }

    var groups: [ProjectThread.Group] { page?.groups ?? [] }
    var threadList: [ProjectThread] { page?.threads ?? [] }
    var counts: ThreadCounts { page?.counts ?? ThreadCounts() }

    func load(_ store: HarnessStore, force: Bool = true) async {
        do {
            try await content.loadThreads(store.rpc, force: force)
            guard let p = page, !Task.isCancelled else { return }
            store.projectIndex.threadCards.remember(p.threads)
            store.projectIndex.noteWaiting(projectId, p.counts.blocked)
            unavailable = nil
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            unavailable = "Update the server to get project chats and threads."
        } catch {
            // A failed poll keeps the list it had.
        }
        loaded = true
    }

    /// Makes the project chat the first time, and follows it.
    func openChat(_ store: HarnessStore) async {
        guard chat == nil else { return }
        do {
            let sid = try await ProjectThreads.ensureCoordinator(store.rpc, projectId: projectId)
            guard !Task.isCancelled else { return }
            chatError = nil
            if chat == nil { chat = SessionController(sessionId: sid, store: store) }
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            unavailable = "Update the server to get project chats and threads."
        } catch {
            chatError = error.localizedDescription
        }
    }

    /// Reads the list again every 5 s until the task is cancelled (the view goes away).
    func poll(_ store: HarnessStore) async {
        // On entry a recent page is enough. Keep the five-second live cadence
        // while open, and refresh immediately for user actions and live events.
        await load(store, force: false)
        while !Task.isCancelled {
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
            await load(store)
        }
    }

    func resolve(_ thread: ProjectThread, _ resolved: Bool, _ store: HarnessStore) async {
        do {
            try await ProjectThreads.resolve(store.rpc, sessionId: thread.id, resolved: resolved)
            if resolved { store.projectIndex.threadCards.setState(thread.id, .done) }
            await load(store)
        } catch { store.report(error) }
    }

    func rename(_ thread: ProjectThread, _ title: String, _ store: HarnessStore) async {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, t != thread.title else { return }
        await change(store) { try await ProjectThreads.rename(store.rpc, sessionId: thread.id, title: t) }
    }

    func pin(_ thread: ProjectThread, _ pinned: Bool, _ store: HarnessStore) async {
        await change(store) { try await ProjectThreads.pin(store.rpc, sessionId: thread.id, pinned: pinned) }
    }

    func remind(_ thread: ProjectThread, at: Date?, _ store: HarnessStore) async {
        await change(store) { try await ProjectThreads.remind(store.rpc, sessionId: thread.id, at: at) }
    }

    /// Where threads can run (the Run on menu), read when a thread menu or New thread needs it.
    private(set) var hosts: [ThreadHostOption] = []
    /// A move still copying files (a big folder): its thread id, shown until the list says it arrived.
    private(set) var moving: Set<String> = []

    func loadHosts(_ store: HarnessStore) async {
        if let h = try? await ProjectThreads.hosts(store.rpc, projectId: projectId), !h.isEmpty { hosts = h }
    }

    /// Moves a thread to the cloud or a computer; its conversation stays.
    func move(_ thread: ProjectThread, to host: ThreadHostOption, folder: String?, _ store: HarnessStore) async {
        moving.insert(thread.id)
        defer { moving.remove(thread.id) }
        await change(store) { try await ProjectThreads.move(store.rpc, sessionId: thread.id, to: host.id, folder: folder) }
    }

    func delete(_ thread: ProjectThread, _ store: HarnessStore) async {
        await change(store) { try await ProjectThreads.delete(store.rpc, sessionId: thread.id) }
    }
    func detach(_ thread: ProjectThread, _ store: HarnessStore) async {
        await change(store) { try await ProjectThreads.detach(store.rpc, sessionId: thread.id) }
    }

    private func change(_ store: HarnessStore, _ run: () async throws -> Void) async {
        do {
            try await run()
            await load(store)
        } catch { store.report(error) }
    }

    func close() {
        chat?.close()
        chat = nil
    }
}

/// The icon of a thread's state: amber bubble, spinner ring, red mark, dotted circle, check.
struct ThreadStateIcon: View {
    var state: ThreadState
    var size: CGFloat = 18

    var body: some View {
        Group {
            switch state {
            case .blocked:
                Image(systemName: "exclamationmark.bubble").font(.ui(size: size * 0.95, weight: .medium))
            case .working:
                RingSpinner(size: size, color: Theme.brand)
            case .failed:
                Image(systemName: "exclamationmark.circle").font(.ui(size: size * 0.95, weight: .medium))
            case .idle:
                Circle().stroke(style: StrokeStyle(lineWidth: 1.5, dash: [2, 2.6])).frame(width: size - 2, height: size - 2)
            case .done:
                Image(systemName: "checkmark.circle").font(.ui(size: size * 0.95, weight: .medium))
            }
        }
        .foregroundStyle(Self.tint(state))
        .frame(width: size + 4, height: size + 4)
        .accessibilityLabel(state.title)
    }

    static func tint(_ s: ThreadState) -> Color {
        switch s {
        case .blocked: Theme.warnText
        case .working: Theme.accentText
        case .failed: Theme.danger
        case .idle: Theme.tertiary
        case .done: Theme.success
        }
    }
}

enum ThreadStyle {
    /// The pull request chip's purple.
    static let pullRequest = Color(red: 0.55, green: 0.47, blue: 0.96)
    /// The host chip: grey in the cloud, amber on a computer, blue in a sandbox.
    static func host(_ kind: ThreadHost.Kind) -> Color {
        switch kind {
        case .device: return Color(red: 0.80, green: 0.50, blue: 0.10)
        case .sandbox: return Theme.brand
        default: return Theme.secondary
        }
    }
}

/// The thin line from a thread's icon down to its chips.
private struct ChipConnector: Shape {
    /// From the bottom: the middle of the chips.
    var chipMid: CGFloat = 15
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let r: CGFloat = 6
        let y = max(rect.minY + r, rect.maxY - chipMid)
        p.move(to: CGPoint(x: rect.midX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.midX, y: y - r))
        p.addQuadCurve(to: CGPoint(x: rect.midX + r, y: y), control: CGPoint(x: rect.midX, y: y))
        p.addLine(to: CGPoint(x: rect.maxX, y: y))
        return p
    }
}

/// One thread: icon, title with its age, the grey status, and its pull requests and artifacts.
struct ThreadRow: View {
    var thread: ProjectThread
    var compact = false
    var open: () -> Void
    @Environment(\.openURL) private var openURL

    private var iconSize: CGFloat { compact ? 14 : 18 }

    var body: some View {
        let hasChips = true
        HStack(alignment: .top, spacing: compact ? Space.s : Space.m) {
            VStack(spacing: 2) {
                ThreadStateIcon(state: thread.state, size: iconSize)
                if hasChips {
                    ChipConnector().stroke(Theme.hairline, lineWidth: 1)
                        .frame(width: iconSize + 4)
                        .frame(maxHeight: .infinity)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                    Text(thread.title).font(compact ? Typo.callout : Typo.body).foregroundStyle(Theme.ink).lineLimit(1)
                    Spacer(minLength: Space.s)
                    Text(ThreadAgo.short(thread.updatedAt)).font(compact ? Typo.caption : Typo.callout).foregroundStyle(Theme.tertiary)
                }
                let line = thread.statusLine
                if !line.isEmpty {
                    Text(line).font(compact ? Typo.caption : Typo.callout)
                        .foregroundStyle(thread.state == .blocked ? Theme.warnText : thread.state == .failed ? Theme.danger : Theme.tertiary)
                        .lineLimit(1)
                }
                if hasChips {
                    HStack(spacing: Space.s) {
                        chip(thread.host.name, icon: thread.host.symbol, tint: ThreadStyle.host(thread.host.kind))
                            .accessibilityLabel("Runs on \(thread.host.name)")
                            .accessibilityIdentifier("thread.host.\(thread.id)")
                        if let m = thread.host.move, !m.failed {
                            chip(m.step.isEmpty ? "Moving…" : "Moving… \(m.step)", icon: "arrow.left.arrow.right", tint: ThreadStyle.host(.device))
                                .accessibilityLabel("Moving, \(m.step)")
                        }
                        if let p = thread.progress {
                            chip(p.count, icon: "checklist", tint: Theme.secondary)
                                .accessibilityLabel("\(p.done) of \(p.total) steps done")
                        }
                        ForEach(thread.pullRequests) { pr in
                            Button { if let u = pr.url { openURL(u) } } label: {
                                chip("#\(pr.number)", icon: "arrow.triangle.pull", tint: ThreadStyle.pullRequest)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel("Pull request \(pr.number), \(pr.repo)")
                        }
                        if thread.artifacts > 0 {
                            chip(thread.artifacts == 1 ? "1 artifact" : "\(thread.artifacts) artifacts", icon: "square.on.square", tint: Theme.secondary)
                        }
                    }
                    .padding(.top, Space.xs)
                }
                if let m = thread.host.move, m.failed {
                    Label("Move failed: \(m.error)", systemImage: "exclamationmark.triangle")
                        .font(compact ? Typo.caption : Typo.footnote)
                        .foregroundStyle(Theme.danger)
                        .lineLimit(3)
                        .padding(.top, Space.xs)
                        .accessibilityIdentifier("thread.moveFailed.\(thread.id)")
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, compact ? 6 : Space.s)
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Open", open)
        .accessibilityIdentifier("thread.row.\(thread.id)")
    }

    private func chip(_ text: String, icon: String, tint: Color) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon).font(.ui(size: compact ? 10 : 12, weight: .medium))
            Text(text).font(compact ? Typo.caption : Typo.footnote)
        }
        .foregroundStyle(tint)
        .padding(.horizontal, compact ? 8 : 10).frame(height: compact ? 22 : 28)
        .background(tint.opacity(0.14), in: Capsule())
    }
}

/// An artifact as a small page: its title in a serif face, the date, the first lines.
struct ArtifactPreviewCard: View {
    var file: ProjectFile
    var width: CGFloat = 220
    var height: CGFloat = 124
    var opening = false

    #if os(iOS)
    @Environment(HarnessStore.self) private var store
    @State private var snapshot: UIImage?
    #endif

    var body: some View {
        #if os(iOS)
        if let snapshot {
            rendered(snapshot)
        } else {
            card.task(id: ArtifactSnapshots.key(file)) {
                if ArtifactSnapshots.renders(file) { snapshot = await ArtifactSnapshots.shared.image(file, store: store) }
            }
        }
        #else
        card
        #endif
    }

    #if os(iOS)
    /// The page as it renders, top of it, as the Claude app's artifact cards.
    private func rendered(_ image: UIImage) -> some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFill()
            .frame(width: width - 24, height: height - 12, alignment: .top)
            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 10, topTrailingRadius: 10, style: .continuous))
            .overlay(UnevenRoundedRectangle(topLeadingRadius: 10, topTrailingRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            .padding(.top, 12)
            .frame(width: width, height: height, alignment: .top)
            .clipped()
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            .overlay {
                if opening { ProgressView() }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(file.title), \(file.typeLabel)")
    }
    #endif

    private var card: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(file.title).font(.system(size: width > 180 ? 16 : 13, design: .serif)).foregroundStyle(Theme.ink).lineLimit(2)
            if let d = file.updatedAt {
                Text(d.formatted(date: .abbreviated, time: .omitted))
                    .font(.ui(size: 9)).foregroundStyle(Theme.secondary)
                    .padding(.horizontal, 4).padding(.vertical, 1)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 3, style: .continuous))
            }
            if !file.excerpt.isEmpty && !ArtifactSnapshots.renders(file) {
                Text(file.excerpt).font(.ui(size: 9.5)).foregroundStyle(Theme.secondary).lineLimit(4)
            } else {
                Image(systemName: ArtifactCard.symbol(file)).font(.ui(size: 22)).foregroundStyle(Theme.tertiary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .padding(12)
        .frame(width: width - 24, height: height - 12, alignment: .topLeading)
        .background(Theme.surface, in: UnevenRoundedRectangle(topLeadingRadius: 10, topTrailingRadius: 10, style: .continuous))
        .overlay(UnevenRoundedRectangle(topLeadingRadius: 10, topTrailingRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .padding(.top, 12)
        .frame(width: width, height: height, alignment: .top)
        .clipped()
        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        .overlay {
            if opening { ProgressView() }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(file.title), \(file.typeLabel)")
    }
}

/// The threads list, as the web's: a search field and a filter menu, the Artifacts strip, then
/// Pinned, Waiting on you, Working (collapsible), Stopped on an error and Idle, and a
/// "Resolved · N" row that opens the resolved threads. Each row has a menu (context menu, and
/// swipe actions on iPhone): Open, Rename, Pin, Add a reminder, Resolve, Copy link, Delete.
struct ThreadsList: View {
    var model: ProjectThreadsModel
    var files: [ProjectFile] = []
    var compact = false
    var open: (ProjectThread) -> Void
    var openFile: (ProjectFile) -> Void = { _ in }
    var openingFile: String? = nil
    /// The search field and filter menu under the title. The iPhone's Threads page, as Claude's,
    /// shows them only after its search button (and keeps them while a search is typed).
    var showsSearch = true

    @Environment(HarnessStore.self) private var store
    @State private var query = ""
    @State private var filter: ThreadFilter = .all
    /// Sections the person folded (Working, Idle...), by kind: each header folds its section, as Claude's.
    @State private var folded: Set<String> = []
    @State private var artifactsOpen = true
    @State private var showResolved = false
    @State private var renaming: ProjectThread?
    @State private var newTitle = ""
    @State private var deleting: ProjectThread?
    @State private var movingTo: (thread: ProjectThread, host: ThreadHostOption)?
    @State private var moveFolder = ""

    private var shown: ThreadSections {
        ThreadSections(ThreadFilter.apply(model.threadList, filter: filter, query: query))
    }

    var body: some View {
        let sections = shown
        VStack(spacing: 0) {
            if showsSearch || !query.isEmpty || filter != .all { searchBar }
            if showResolved {
                resolvedList(sections.resolved)
                    .transition(.move(edge: .trailing))
            } else {
                mainList(sections)
            }
        }
        // The rename alert and the delete confirmation hang on the page, never inside a List section.
        .alert("Rename thread", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Title", text: $newTitle)
            Button("Cancel", role: .cancel) { renaming = nil }
            Button("Rename") {
                if let t = renaming { Task { await model.rename(t, newTitle, store) } }
                renaming = nil
            }
        }
        .alert(movingTo.map { "Move to \($0.host.name)" } ?? "Move", isPresented: Binding(get: { movingTo != nil }, set: { if !$0 { movingTo = nil } })) {
            TextField("Folder", text: $moveFolder)
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .autocorrectionDisabled()
            Button("Cancel", role: .cancel) { movingTo = nil }
            Button("Move") {
                if let m = movingTo { Task { await model.move(m.thread, to: m.host, folder: moveFolder, store) } }
                movingTo = nil
            }
        } message: {
            Text("The folder it works in on \(movingTo?.host.name ?? "the computer"). The conversation stays; its branch and changes go with it.")
        }
        .task { await model.loadHosts(store) }
        .confirmationDialog("Delete \(deleting?.title ?? "this thread")?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            Button("Delete thread", role: .destructive) {
                if let t = deleting { Task { await model.delete(t, store) } }
                deleting = nil
            }
        } message: { Text("The thread leaves the project and its lists. Its pull requests and files stay.") }
    }

    private var searchBar: some View {
        HStack(spacing: Space.s) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.scaled(size: 13)).foregroundStyle(Theme.tertiary)
                TextField("Search threads", text: $query)
                    .textFieldStyle(.plain)
                    .font(compact ? Typo.callout : Typo.body)
                    .accessibilityIdentifier("threads.search")
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.tertiary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear the search")
                }
            }
            .padding(.horizontal, Space.m).frame(height: compact ? 30 : 38)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            Menu {
                Picker("Show", selection: $filter) {
                    ForEach(ThreadFilter.allCases) { f in Text(f.title).tag(f) }
                }
                .pickerStyle(.inline)
            } label: {
                Image(systemName: filter == .all ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    .font(.scaled(size: compact ? 15 : 18))
                    .foregroundStyle(filter == .all ? Theme.secondary : Theme.brand)
                    .frame(width: compact ? 28 : 36, height: compact ? 28 : 36)
            }
            .menuIndicator(.hidden)
            .fixedSize()
            .accessibilityLabel("Filter threads")
            .accessibilityValue(filter.title)
            .accessibilityIdentifier("threads.filter")
        }
        .padding(.horizontal, compact ? Space.l : Space.xl)
        .padding(.vertical, Space.s)
    }

    private func mainList(_ sections: ThreadSections) -> some View {
        List {
            if !files.isEmpty && query.isEmpty && filter == .all {
                header(title: "Artifacts", count: nil, open: artifactsOpen) {
                    withAnimation(Motion.standard) { artifactsOpen.toggle() }
                }
                if artifactsOpen {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: compact ? Space.s : Space.m) {
                            ForEach(files) { f in
                                Button { openFile(f) } label: {
                                    ArtifactPreviewCard(file: f, width: compact ? 150 : 236, height: compact ? 88 : 134,
                                                        opening: openingFile == f.id)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("threads.artifact.\(f.filename)")
                            }
                        }
                        .padding(.horizontal, compact ? Space.l : Space.xl)
                    }
                    .drawerRow()
                }
            }
            ForEach(sections.sections) { section in
                let open = !folded.contains(section.id)
                header(title: section.title, count: section.threads.count, open: open) {
                    withAnimation(Motion.standard) {
                        if open { folded.insert(section.id) } else { folded.remove(section.id) }
                    }
                }
                if open {
                    ForEach(section.threads) { t in row(t) }
                }
            }
            if !sections.resolved.isEmpty {
                Button { withAnimation(Motion.standard) { showResolved = true } } label: {
                    HStack(spacing: 6) {
                        Text("Resolved · \(sections.resolved.count)").font(compact ? Typo.calloutStrong : Typo.bodyStrong)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.scaled(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(Theme.tertiary)
                    .padding(.horizontal, compact ? Space.l : Space.xl)
                    .padding(.vertical, Space.m)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("threads.resolved")
                .drawerRow()
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .overlay {
            if model.loaded && sections.sections.isEmpty && sections.resolved.isEmpty {
                if model.threadList.isEmpty {
                    EmptyState("No threads yet", systemImage: "tray.full",
                                           description: Text("Ask the project chat for a piece of work, or start a thread with New thread."))
                } else {
                    EmptyState("No thread matches", systemImage: "magnifyingglass",
                                           description: Text("Try other words or another filter."))
                }
            }
        }
    }

    private func resolvedList(_ list: [ProjectThread]) -> some View {
        VStack(spacing: 0) {
            Button { withAnimation(Motion.standard) { showResolved = false } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.left").font(.scaled(size: 13, weight: .semibold))
                    Text("Resolved · \(list.count)").font(compact ? Typo.calloutStrong : Typo.bodyStrong)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, compact ? Space.l : Space.xl)
                .padding(.vertical, Space.s)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to the threads")
            .accessibilityIdentifier("threads.resolved.back")
            List {
                ForEach(list) { t in row(t) }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .overlay {
                if list.isEmpty {
                    EmptyState("No resolved threads", systemImage: "checkmark.circle")
                }
            }
        }
    }

    private func row(_ t: ProjectThread) -> some View {
        ThreadRow(thread: t, compact: compact) { open(t) }
            .padding(.horizontal, compact ? Space.l : Space.xl)
            .drawerRow()
            .contextMenu { menu(t) }
            #if os(iOS)
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button(role: .destructive) { deleting = t } label: { Label("Delete", systemImage: "trash") }
                if isResolved(t) {
                    Button { Task { await model.resolve(t, false, store) } } label: { Label("Open again", systemImage: "arrow.uturn.backward") }
                        .tint(Theme.brand)
                } else {
                    Button { Task { await model.resolve(t, true, store) } } label: { Label("Resolve", systemImage: "checkmark") }
                        .tint(Theme.success)
                }
            }
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button { Task { await model.pin(t, t.pinnedAt == nil, store) } } label: {
                    Label(t.pinnedAt == nil ? "Pin" : "Unpin", systemImage: t.pinnedAt == nil ? "pin" : "pin.slash")
                }
                .tint(Theme.warn)
            }
            #endif
    }

    private func isResolved(_ t: ProjectThread) -> Bool { t.state == .done || t.resolvedAt != nil }

    @ViewBuilder private func menu(_ t: ProjectThread) -> some View {
        Button("Open", systemImage: "arrow.up.right") { open(t) }
        Button("Rename", systemImage: "pencil") { newTitle = t.title; renaming = t }
        Button(t.pinnedAt == nil ? "Pin" : "Unpin", systemImage: t.pinnedAt == nil ? "pin" : "pin.slash") {
            Task { await model.pin(t, t.pinnedAt == nil, store) }
        }
        Menu {
            ForEach(Array(ThreadReminder.choices().enumerated()), id: \.offset) { _, choice in
                Button(choice.0) { Task { await model.remind(t, at: choice.1, store) } }
            }
            if t.remindAt != nil {
                Divider()
                Button("Remove", role: .destructive) { Task { await model.remind(t, at: nil, store) } }
            }
        } label: { Label(t.remindAt == nil ? "Add a reminder" : "Change the reminder", systemImage: "bell") }
        runOn(t)
        if isResolved(t) {
            Button("Open again", systemImage: "arrow.uturn.backward") { Task { await model.resolve(t, false, store) } }
        } else {
            Button("Resolve", systemImage: "checkmark.circle") { Task { await model.resolve(t, true, store) } }
        }
        Button("Copy link", systemImage: "link") {
            if let u = ProjectThreads.webLink(sessionId: t.id) { UIPasteboard.general.string = u.absoluteString }
        }
        Divider()
        Button("Remove from project", systemImage: "folder.badge.minus") { Task { await model.detach(t, store) } }
        Button("Delete", systemImage: "trash", role: .destructive) { deleting = t }
    }

    /// Run on: where the thread runs, ticked; another host moves it (a computer asks for the folder).
    @ViewBuilder private func runOn(_ t: ProjectThread) -> some View {
        Menu {
            let hosts = model.hosts.isEmpty ? [ThreadHostOption(.object(["id": "cloud", "kind": "cloud", "name": "Cloud", "online": true]))!] : model.hosts
            ForEach(hosts) { h in
                let here = h.holds(t.host)
                Button {
                    if h.kind == .cloud { Task { await model.move(t, to: h, folder: nil, store) } }
                    else { moveFolder = h.suggestedFolder(repo: t.repo); movingTo = (t, h) }
                } label: {
                    Label(here ? h.name : h.note.isEmpty ? h.name : "\(h.name) · \(h.note)", systemImage: here ? "checkmark" : ThreadHost.symbol(h.kind))
                }
                .disabled(here || !h.usable || h.kind == .sandbox)
            }
        } label: { Label("Run on: \(t.host.name)", systemImage: t.host.symbol) }
        .accessibilityIdentifier("thread.runOn")
    }

    private func header(title: String, count: Int?, open: Bool, toggle: @escaping () -> Void) -> some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Text(count.map { "\(title) · \($0)" } ?? title)
                    .font(compact ? Typo.calloutStrong : Typo.title.weight(.regular))
                Image(systemName: open ? "chevron.down" : "chevron.right").font(.ui(size: compact ? 10 : 13, weight: .semibold))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Theme.tertiary)
            .padding(.horizontal, compact ? Space.l : Space.xl)
            .padding(.top, compact ? Space.m : Space.l).padding(.bottom, Space.xs)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
        .drawerRow()
    }
}

/// New thread: chat or code, and what to do. Starts a thread the person asked for.
struct NewThreadSheet: View {
    var projectId: String
    var started: (String) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var kind: ProjectThread.Kind = .code
    @State private var hosts: [ThreadHostOption] = []
    @State private var hostId = "cloud"
    @State private var folder = ""
    @State private var prompt = ""
    @State private var title = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var canStart: Bool { !busy && !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            HStack {
                Text("New thread").font(Typo.title)
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Picker("Kind", selection: $kind) {
                Text("Chat").tag(ProjectThread.Kind.chat)
                Text("Code").tag(ProjectThread.Kind.code)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .accessibilityIdentifier("newThread.kind")
            TextField("Title (optional)", text: $title)
                .font(Typo.body)
                .padding(Space.m)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .textFieldStyle(.plain)
            TextField(kind == .code ? "What should this thread build or fix" : "What should this thread find out or write",
                      text: $prompt, axis: .vertical)
                .lineLimit(4...10)
                .font(Typo.body)
                .focused($focused)
                .padding(Space.m)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .textFieldStyle(.plain)
                .accessibilityIdentifier("newThread.prompt")
            HStack(spacing: Space.s) {
                Text("Run on").font(Typo.callout).foregroundStyle(Theme.secondary)
                Picker("Run on", selection: $hostId) {
                    ForEach(hosts.isEmpty ? [ThreadHostOption(.object(["id": "cloud", "kind": "cloud", "name": "Cloud", "online": true]))!] : hosts) { h in
                        Label(h.note.isEmpty ? h.name : "\(h.name) · \(h.note)", systemImage: ThreadHost.symbol(h.kind)).tag(h.id)
                            .selectionDisabled(!h.usable)
                    }
                }
                .labelsHidden()
                .accessibilityIdentifier("newThread.host")
                Spacer(minLength: 0)
            }
            if let h = hosts.first(where: { $0.id == hostId }), h.kind == .device {
                TextField("Folder on \(h.name)", text: $folder)
                    .font(Typo.body)
                    .padding(Space.m)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .textFieldStyle(.plain)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("newThread.folder")
            }
            if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
            Button { Task { await start() } } label: {
                HStack {
                    if busy { ProgressView() }
                    Text("Start thread")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.ds(.primary))
            .disabled(!canStart)
            .keyboardShortcut(.defaultAction)
            .accessibilityIdentifier("newThread.start")
            Spacer(minLength: 0)
        }
        .padding(Space.xl)
        .onAppear { focused = true }
        .task { if let h = try? await ProjectThreads.hosts(store.rpc, projectId: projectId) { hosts = h } }
        .onChange(of: hostId) { _, id in
            if let h = hosts.first(where: { $0.id == id }), h.kind == .device { folder = h.projectFolders.isEmpty ? "" : h.suggestedFolder(repo: nil) }
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 320)
        #endif
    }

    private func start() async {
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let sid = try await ProjectThreads.newThread(store.rpc, projectId: projectId, kind: kind, prompt: text, title: title, host: hostId, folder: folder)
            dismiss()
            started(sid)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
