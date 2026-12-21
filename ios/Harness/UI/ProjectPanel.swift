import SwiftUI

/// The right panel of a project on the iPad and the Mac, as Claude's: Threads and Context tabs,
/// and a + menu that opens Scheduled tasks and the artifacts pinned to the project as tabs of
/// their own (the live page), with "Pin an artifact"; and a thread opened inside it (its
/// conversation, its steps and a "Steer this thread" composer) while the project chat stays in
/// the middle. The iPhone pushes a thread full screen instead (ProjectHomeView).

enum ProjectPanelTab: Hashable, Identifiable {
    case threads, context, scheduled
    /// A pinned artifact, by id.
    case artifact(String)

    var id: String {
        switch self {
        case .threads: "threads"
        case .context: "context"
        case .scheduled: "scheduled"
        case .artifact(let a): "artifact:\(a)"
        }
    }

    var icon: String {
        switch self {
        case .threads: "list.bullet.rectangle"
        case .context: "book"
        case .scheduled: "clock"
        case .artifact: "star"
        }
    }

    /// The tabs that are always there; the others open from the + menu and can be closed.
    static let fixed: [ProjectPanelTab] = [.threads, .context]
}

enum ProjectPanelMetrics {
    /// The panel's width beside the project chat.
    static let width: CGFloat = 380
}

struct ProjectSidePanel<Context: View>: View {
    var model: ProjectThreadsModel
    @Binding var tab: ProjectPanelTab
    /// The thread open in the panel; nil shows the tabs.
    @Binding var threadId: String?
    var files: [ProjectFile] = []
    var openingFile: String? = nil
    var openFile: (ProjectFile) -> Void = { _ in }
    var newThread: () -> Void
    /// Opens a thread as a full chat (its approvals and questions are answered there).
    var openFull: ((String) -> Void)? = nil
    /// The Context tab's page (the platform's own editing hangs on it).
    @ViewBuilder var context: () -> Context

    @Environment(HarnessStore.self) private var store
    /// The tabs opened from the + menu (Scheduled, pinned artifacts), in the order they were opened.
    @State private var extra: [ProjectPanelTab] = []
    @State private var pins: ProjectPinsModel?
    @State private var picking = false

    private var tabs: [ProjectPanelTab] { ProjectPanelTab.fixed + extra }

    private func title(_ t: ProjectPanelTab) -> String {
        switch t {
        case .threads: "Threads"
        case .context: "Context"
        case .scheduled: "Scheduled"
        case .artifact(let id): pins?.pins.first { $0.id == id }?.title ?? "Artifact"
        }
    }

    private func open(_ t: ProjectPanelTab) {
        if !tabs.contains(t) { extra.append(t) }
        withAnimation(Motion.standard) { tab = t }
    }

    private func close(_ t: ProjectPanelTab) {
        extra.removeAll { $0 == t }
        if tab == t { tab = .threads }
    }

    var body: some View {
        Group {
            if let id = threadId {
                ProjectThreadPane(sessionId: id, known: model.threadList.first { $0.id == id }, close: {
                    withAnimation(Motion.standard) { threadId = nil }
                }, openFull: openFull)
                .id(id)
                .transition(.move(edge: .trailing))
            } else {
                VStack(spacing: 0) {
                    HStack(spacing: Space.s) {
                        tabStrip
                        plusMenu
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    Divider()
                    switch tab {
                    case .threads:
                        ThreadsList(model: model, files: files, compact: true,
                                    open: { t in withAnimation(Motion.standard) { threadId = t.id } },
                                    openFile: openFile, openingFile: openingFile)
                            .overlay {
                                if let u = model.unavailable {
                                    EmptyState("Threads are not on this server yet", systemImage: "tray.full", description: Text(u))
                                        .background(Theme.bg)
                                }
                            }
                    case .context:
                        context()
                    case .scheduled:
                        ProjectScheduledView(projectId: model.projectId) { sid in
                            withAnimation(Motion.standard) { threadId = sid }
                        }
                    case .artifact(let id):
                        ArtifactViewer(target: ArtifactTarget(id: id), embedded: true, unpin: {
                            Task { await pins?.unpin(store, id) }
                            close(.artifact(id))
                        })
                        .id(id)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.bg)
        .sheet(isPresented: $picking) {
            ArtifactPinPicker(projectId: model.projectId, pinned: Set(pins?.pins.map(\.id) ?? [])) { a in
                Task {
                    await pins?.pin(store, a)
                    open(.artifact(a.id))
                }
            }
            #if os(macOS)
            .frame(minWidth: 420, minHeight: 460)
            #endif
        }
        .task(id: model.projectId) {
            let m = ProjectPinsModel(projectId: model.projectId)
            pins = m
            await m.load(store)
        }
        .onReceive(NotificationCenter.default.publisher(for: .artifactPinsChanged)) { n in
            guard (n.object as? String) == model.projectId else { return }
            Task { await pins?.load(store) }
        }
        // A tab opened from outside (a binding set to Scheduled) shows in the strip too.
        .onChange(of: tab) { _, t in if !tabs.contains(t) { extra.append(t) } }
    }

    /// Threads | Context | the opened tabs (each closable), as Claude's tab strip.
    private var tabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
                ForEach(tabs) { t in
                    let on = tab == t
                    HStack(spacing: 4) {
                        Image(systemName: t.icon).font(.scaled(size: 11, weight: .medium))
                        Text(title(t)).font(Typo.callout).lineLimit(1)
                        if t == .threads, model.counts.blocked > 0 { WaitBadge(count: model.counts.blocked) }
                        if !ProjectPanelTab.fixed.contains(t) {
                            Button { withAnimation(Motion.standard) { close(t) } } label: {
                                Image(systemName: "xmark").font(.scaled(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
                                    .frame(width: 16, height: 16).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Close \(title(t))")
                        }
                    }
                    .foregroundStyle(on ? Theme.ink : Theme.secondary)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    // As Claude's: the open tab raised on a white card, the others plain.
                    .background {
                        if on {
                            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.surface)
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                                .shadow(color: .black.opacity(0.06), radius: 1.5, y: 1)
                        }
                    }
                    .contentShape(Rectangle())
                    .onTapGesture { withAnimation(Motion.standard) { tab = t } }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("project.inspectorTab.\(t.id)")
                }
            }
        }
        .accessibilityIdentifier("project.inspectorTab")
    }

    /// +, as Claude's: Scheduled tasks, the pinned artifacts, Pin an artifact; and New thread.
    private var plusMenu: some View {
        Menu {
            Button("New thread", systemImage: "square.and.pencil", action: newThread)
                .accessibilityIdentifier("threads.new")
            Divider()
            Button("Scheduled tasks", systemImage: "clock") { open(.scheduled) }
                .accessibilityIdentifier("panel.plus.scheduled")
            ForEach(pins?.pins ?? []) { a in
                Button(a.title, systemImage: "star") { open(.artifact(a.id)) }
                    .accessibilityIdentifier("panel.plus.artifact.\(a.id)")
            }
            if FeatureAvailability.shared.offers(.artifacts) {
                Divider()
                Button("Pin an artifact\u{2026}", systemImage: "pin") { picking = true }
                    .accessibilityIdentifier("panel.plus.pin")
            }
        } label: {
            Image(systemName: "plus").font(.scaled(size: 14, weight: .medium)).frame(width: 28, height: 28)
        }
        .menuIndicator(.hidden)
        .buttonStyle(.borderless)
        .fixedSize()
        .help("New tab")
        .accessibilityLabel("New tab")
        .accessibilityIdentifier("panel.plus")
    }
}

/// Threads waiting on the person, as Claude's: a blue count.
struct WaitBadge: View {
    var count: Int
    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.scaled(size: 11, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .frame(minWidth: 18, minHeight: 18)
            .background(Color.blue, in: Capsule())
            .accessibilityLabel(count == 1 ? "1 waiting on you" : "\(count) waiting on you")
    }
}

// MARK: - A thread in the panel

/// One thread inside the panel: a back chevron, its conversation, its steps at the end, and a
/// "Steer this thread" composer that writes to it (thread.message).
struct ProjectThreadPane: View {
    var sessionId: String
    /// The thread as the list last read it, shown until its conversation arrives.
    var known: ProjectThread?
    var close: () -> Void
    /// Opens the thread as a full chat, where its approvals and questions are answered.
    var openFull: ((String) -> Void)? = nil

    @Environment(HarnessStore.self) private var store
    @State private var showPulls = false
    @State private var detail: ThreadDetail?
    @State private var error: String?
    @State private var text = ""
    @State private var sending = false

    private var thread: ProjectThread? { detail?.thread ?? known }
    private var canSend: Bool { !sending && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.m) {
                        if detail == nil && error == nil {
                            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                        }
                        // As Claude: the steps card sits above the thread's last answer once the turn is over.
                        let messages = (detail?.messages ?? []).filter { $0.role != .tools }
                        let lastAnswer = detail?.running == false ? messages.lastIndex(where: { $0.role == .assistant }) : nil
                        ForEach(Array(messages.enumerated()), id: \.element.id) { i, m in
                            if i == lastAnswer, let p = thread?.progress { ThreadStepsCard(progress: p) }
                            message(m)
                        }
                        if detail?.running == true {
                            HStack(spacing: 6) {
                                RingSpinner(size: 12, color: Theme.brand)
                                Text("Working")
                            }
                            .font(Typo.footnote).foregroundStyle(Theme.accentText)
                        }
                        if lastAnswer == nil, let p = thread?.progress { ThreadStepsCard(progress: p) }
                        if isResolved {
                            Text("Resolved this thread").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                        }
                        if let t = thread, t.state == .blocked, let openFull { waitingCard(t, openFull) }
                        if let error { NoticeView(text: error, isError: true) }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(Space.l)
                }
                .defaultScrollAnchor(.bottom)
                .onChange(of: detail?.messages.count) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
            }
            footer
            composer
        }
        .background(Theme.bg)
        // Read again while the pane shows: the thread works on its own.
        .task(id: sessionId) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(detail?.running == true ? 3 : 8))
            }
        }
    }

    private var header: some View {
        HStack(spacing: Space.s) {
            Button(action: close) {
                Image(systemName: "chevron.left").font(.scaled(size: 14, weight: .semibold)).foregroundStyle(Theme.ink)
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to the threads")
            .accessibilityIdentifier("thread.back")
            if let t = thread { ThreadStateIcon(state: t.state, size: 13) }
            VStack(alignment: .leading, spacing: 1) {
                Text(thread?.title ?? "Thread").font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                if let t = thread {
                    Text(t.subtitle).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            Menu {
                if let openFull {
                    Button { openFull(sessionId) } label: { Label("Open as a full chat", systemImage: "arrow.up.left.and.arrow.down.right") }
                }
                if thread != nil {
                    Button { Task { await setResolved(!isResolved) } } label: {
                        isResolved ? Label("Open again", systemImage: "arrow.uturn.backward") : Label("Resolve", systemImage: "checkmark.circle")
                    }
                }
            } label: {
                Image(systemName: "ellipsis").font(.scaled(size: 14, weight: .semibold)).foregroundStyle(Theme.secondary)
                    .frame(width: 30, height: 30)
                    .contentShape(Rectangle())
            }
            .menuIndicator(.hidden)
            .accessibilityLabel("Thread actions")
            .accessibilityIdentifier("thread.menu")
        }
        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
    }

    /// A thread waiting on an approval or a question: answered in its full chat, which has the cards.
    private func waitingCard(_ t: ProjectThread, _ openFull: @escaping (String) -> Void) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Text(t.statusLine).font(Typo.callout).foregroundStyle(Theme.ink)
            Button("Answer in the full chat") { openFull(sessionId) }
                .font(Typo.callout)
                .accessibilityIdentifier("thread.answer")
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
    }

    @ViewBuilder private func message(_ m: ThreadDetail.Message) -> some View {
        switch m.role {
        case .brief:
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Brief").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                Text(m.text).font(Typo.callout).foregroundStyle(Theme.secondary).textSelection(.enabled)
            }
            .padding(Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        case .user:
            Text(m.text).font(Typo.callout).foregroundStyle(Theme.ink).textSelection(.enabled)
                .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .frame(maxWidth: .infinity, alignment: .trailing)
        case .coordinator:
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("From the project chat").font(Typo.footnote).foregroundStyle(Theme.accentText)
                Text(m.text).font(Typo.callout).foregroundStyle(Theme.ink).textSelection(.enabled)
            }
            .padding(Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        case .assistant:
            MarkdownView(text: m.text)
        case .tools:
            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "wrench.and.screwdriver").font(.scaled(size: 11))
                Text(toolLine(m)).lineLimit(2)
            }
            .font(Typo.footnote).foregroundStyle(Theme.tertiary)
        }
    }

    /// "Used 3 tools: Bash, Read, Edit".
    private func toolLine(_ m: ThreadDetail.Message) -> String {
        let n = max(m.toolCount, m.toolNames.count)
        let head = n == 1 ? "Used 1 tool" : "Used \(n) tools"
        let names = Array(Set(m.toolNames)).sorted()
        return names.isEmpty ? head : head + ": " + names.joined(separator: ", ")
    }

    private var isResolved: Bool { thread.map { $0.state == .done || $0.resolvedAt != nil } ?? false }

    /// Under the conversation: the thread's pull requests as one pill, and a bar when it is resolved.
    @ViewBuilder private var footer: some View {
        let pulls = thread?.pullRequests ?? []
        if !pulls.isEmpty || isResolved {
            VStack(spacing: Space.s) {
                if !pulls.isEmpty {
                    Button { showPulls.toggle() } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "arrow.triangle.pull").font(.scaled(size: 12, weight: .medium)).foregroundStyle(Color(red: 0.537, green: 0.341, blue: 0.898))
                            Text(pulls.count == 1 ? "1 PR" : "\(pulls.count) PRs").font(Typo.callout).foregroundStyle(Theme.ink)
                        }
                        .padding(.horizontal, Space.m).frame(height: 30)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("thread.prs")
                    .popover(isPresented: $showPulls, arrowEdge: .bottom) {
                        ThreadPullList(pulls: pulls) { pr in
                            Task {
                                do { try await ProjectThreads.removePull(store.rpc, sessionId: sessionId, pull: pr); await load() }
                                catch { store.report(error) }
                            }
                        }
                        .presentationCompactAdaptation(.popover)
                    }
                }
                if isResolved {
                    HStack(spacing: Space.s) {
                        Image(systemName: "checkmark.circle").foregroundStyle(Theme.secondary)
                        (Text("This thread is resolved. ").foregroundStyle(Theme.ink) + Text("Send a message to reopen it.").foregroundStyle(Theme.tertiary))
                            .font(Typo.footnote)
                        Spacer(minLength: 0)
                        Button("Reopen") { Task { await setResolved(false) } }
                            .font(Typo.footnote)
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("thread.reopen")
                    }
                    .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                }
            }
            .padding(.horizontal, Space.m).padding(.top, Space.s)
        }
    }

    private func setResolved(_ resolved: Bool) async {
        do {
            try await ProjectThreads.resolve(store.rpc, sessionId: sessionId, resolved: resolved)
            await load()
        } catch { store.report(error) }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Space.s) {
            TextField("Steer this thread…", text: $text, axis: .vertical)
                .lineLimit(1...5)
                .textFieldStyle(.plain)
                .font(Typo.body)
                .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .onSubmit { Task { await send() } }
                .accessibilityIdentifier("thread.steer")
            Button { Task { await send() } } label: {
                Group {
                    if sending { ProgressView().controlSize(.small) } else {
                        Image(systemName: "arrow.up").font(.scaled(size: 13, weight: .semibold))
                    }
                }
                .foregroundStyle(Theme.onAccent)
                .frame(width: 32, height: 32)
                .background(canSend ? Theme.accent : Theme.idle, in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .accessibilityLabel("Send to the thread")
            .accessibilityIdentifier("thread.steer.send")
        }
        .padding(Space.m)
    }

    private func load() async {
        do {
            let d = try await ProjectThreads.thread(store.rpc, sessionId: sessionId)
            if d != detail { detail = d }
            error = nil
        } catch {
            // Keep what was shown; say why only when nothing was ever read.
            if detail == nil {
                if let known { detail = ThreadDetail(thread: known, running: known.state == .working, messages: []) }
                else { self.error = error.localizedDescription }
            }
        }
    }

    private func send() async {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !sending else { return }
        sending = true
        defer { sending = false }
        do {
            try await ProjectThreads.message(store.rpc, sessionId: sessionId, text: t)
            text = ""
            await load()
        } catch { store.report(error) }
    }
}

// MARK: - Pull requests

/// A thread's pull requests, as Claude's list: the PR icon in its state's color, #number, the
/// title, the state on the right (Open, Draft, Merged, Closed) and an × that takes it off the thread.
struct ThreadPullList: View {
    var pulls: [ThreadPullRequest]
    var remove: (ThreadPullRequest) -> Void
    @Environment(\.openURL) private var openURL

    static func style(_ state: String) -> (label: String, color: Color)? {
        switch state {
        case "open": ("Open", Color(red: 0.102, green: 0.498, blue: 0.216))
        case "draft": ("Draft", Color(red: 0.463, green: 0.514, blue: 0.565))
        case "merged": ("Merged", Color(red: 0.537, green: 0.341, blue: 0.898))
        case "closed": ("Closed", Color(red: 0.812, green: 0.133, blue: 0.180))
        default: nil
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(pulls) { pr in
                let st = Self.style(pr.state)
                let strong = pr.state == "merged" || pr.state == "closed"
                HStack(spacing: Space.s) {
                    Button { if let url = pr.url { openURL(url) } } label: {
                        HStack(spacing: Space.s) {
                            Image(systemName: "arrow.triangle.pull").font(.scaled(size: 12, weight: .medium))
                                .foregroundStyle(st?.color ?? Theme.secondary)
                            Text("#\(pr.number)").font(Typo.callout).foregroundStyle(strong ? (st?.color ?? Theme.secondary) : Theme.secondary)
                            Text(pr.title.isEmpty ? pr.repo : pr.title).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(1)
                            Spacer(minLength: Space.s)
                            if let st {
                                HStack(spacing: 6) {
                                    if !strong { Circle().fill(st.color).frame(width: 6, height: 6) }
                                    Text(st.label).font(Typo.callout).foregroundStyle(strong ? st.color : Theme.secondary)
                                }
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    Button { remove(pr) } label: {
                        Image(systemName: "xmark").font(.scaled(size: 11, weight: .semibold))
                            .foregroundStyle(strong ? (st?.color ?? Theme.ink) : Theme.ink)
                            .frame(width: 24, height: 24).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove #\(pr.number) from this thread")
                }
                .padding(.horizontal, Space.s).padding(.vertical, 6)
                .accessibilityIdentifier("thread.pr.\(pr.number)")
            }
        }
        .padding(Space.s)
        .frame(minWidth: 300, idealWidth: 460, maxWidth: 560)
    }
}

// MARK: - Context

/// The project's context, as Claude's Context tab: an "All files" bar (add, search, sort), the
/// Instructions card, a Pinned zone (files given to every chat; drag a file there to pin it), then
/// a Name / Edited list of the linked repositories and folders, the memory and the files.
struct ProjectContextView: View {
    var project: HarnessProject
    var files: [ProjectFile]
    var openFile: (ProjectFile) -> Void
    var editDetails: () -> Void
    var editInstructions: () -> Void
    var openMemories: () -> Void
    /// A file's menu: pin it to the chats or unpin it, remove it (none without these).
    var setInContext: ((ProjectFile, Bool) -> Void)? = nil
    var removeFile: ((ProjectFile) -> Void)? = nil
    /// The bar's +: pick files to add to the project (no + without it).
    var addFiles: (() -> Void)? = nil
    /// More of the project under the list (the Mac's New chat box, code and sessions).
    var footer: AnyView? = nil

    @Environment(HarnessStore.self) private var store
    @State private var memories: Int?
    @State private var review: Int?
    @State private var linked: [LinkedPlace] = []
    @State private var query: String?
    @State private var byName = false
    @State private var dropping = false
    @FocusState private var searchFocused: Bool

    /// A linked repository or folder, shown as a row with its place ("GitHub", "Mac mini").
    struct LinkedPlace: Identifiable, Hashable {
        var id: String { kind + ":" + where_ + ":" + name }
        var name: String
        var where_: String
        var kind: String // "repo" | "folder"
    }

    var body: some View {
        VStack(spacing: 0) {
            bar
            Divider().overlay(Theme.hairline)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    instructionsCard
                    Text("Pinned").font(Typo.footnote).foregroundStyle(Theme.secondary)
                        .padding(.top, Space.l).padding(.bottom, Space.s)
                    pinnedZone
                    HStack {
                        Button { byName = true } label: { Text("Name") }.buttonStyle(.plain)
                        Spacer()
                        Button { byName = false } label: { Text(byName ? "Edited" : "Edited ↓") }.buttonStyle(.plain)
                            .accessibilityIdentifier("project.context.sort")
                    }
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    .padding(.top, Space.l).padding(.bottom, Space.s).padding(.horizontal, 2)
                    Divider().overlay(Theme.hairline)
                    ForEach(shownLinked) { place in
                        row(icon: place.kind == "repo" ? "folder.badge.gearshape" : "folder", tint: Theme.brand,
                            name: place.name, chip: place.where_, sub: place.kind == "repo" ? "Linked repository" : "Linked folder", when: nil)
                            .accessibilityIdentifier("project.context.linked")
                        Divider().overlay(Theme.hairline)
                    }
                    if showMemory {
                        Button(action: openMemories) {
                            row(icon: "lightbulb", tint: Theme.secondary, name: "Memory", chip: nil, sub: memoryLine, when: nil)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("project.context.memories")
                        Divider().overlay(Theme.hairline)
                    }
                    ForEach(listed) { f in
                        fileRow(f)
                        Divider().overlay(Theme.hairline)
                    }
                    if listed.isEmpty && pinned.isEmpty && query == nil {
                        Text("No files yet. Add files with +, or the threads' saved reports show here.")
                            .font(Typo.footnote).foregroundStyle(Theme.tertiary).padding(.top, Space.m)
                    }
                    if let footer { footer.padding(.top, Space.l) }
                }
                .padding(Space.l)
            }
        }
        .task(id: project.id) { await loadContext() }
    }

    /// A finger's size on a touch screen.
    #if os(macOS)
    private static let barTarget: CGFloat = 30
    #else
    private static let barTarget: CGFloat = 44
    #endif

    // The bar: "All files" or the search field, then +, search and sort.
    private var bar: some View {
        HStack(spacing: Self.barTarget > 30 ? 0 : Space.xs) {
            if query != nil {
                TextField("Search files", text: Binding(get: { query ?? "" }, set: { query = $0 }))
                    .textFieldStyle(.plain).font(Typo.callout).focused($searchFocused)
                    .onAppear { searchFocused = true }
                    .accessibilityIdentifier("project.context.search")
            } else {
                Text("All files").font(Typo.calloutStrong).foregroundStyle(Theme.ink)
            }
            Spacer(minLength: Space.s)
            if let addFiles {
                barButton("plus", "Add files", action: addFiles).accessibilityIdentifier("project.context.add")
            }
            barButton(query == nil ? "magnifyingglass" : "xmark", query == nil ? "Search" : "Close search") {
                query = query == nil ? "" : nil
            }
            Menu {
                Picker("Sort by", selection: $byName) {
                    Text("Last edited").tag(false)
                    Text("Name").tag(true)
                }
                Divider()
                Button("Edit details", systemImage: "pencil", action: editDetails)
            } label: {
                Image(systemName: "line.3.horizontal.decrease").font(.scaled(size: Self.barTarget > 30 ? 17 : 14, weight: .medium))
                    .foregroundStyle(Theme.ink).frame(width: Self.barTarget, height: Self.barTarget).contentShape(Rectangle())
            }
            .menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("Sort and options")
        }
        .padding(.leading, Space.l).padding(.trailing, Space.s).frame(height: 44)
    }

    private func barButton(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.scaled(size: Self.barTarget > 30 ? 17 : 14, weight: .medium)).foregroundStyle(Theme.ink)
                .frame(width: Self.barTarget, height: Self.barTarget).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(label).help(label)
    }

    // A white card with a hairline: no grey tray.
    private var instructionsCard: some View {
        Button(action: editInstructions) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Instructions").font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                Text(project.instructions.isEmpty ? "Tell the project chat and its threads how to work in this project." : project.instructions)
                    .font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Space.m + 2)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md + 2, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md + 2, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("project.context.instructions")
    }

    /// There is nothing to drag a file from on a phone.
    private static var pinHint: String {
        #if os(iOS)
        if UIDevice.current.userInterfaceIdiom == .phone { return "Pin a file from its menu to give it to every chat" }
        #endif
        return "Drag a file here to pin it"
    }

    // Files given to every chat; a file dragged here is pinned.
    private var pinnedZone: some View {
        VStack(spacing: 0) {
            if pinned.isEmpty {
                Text(Self.pinHint).font(Typo.footnote).foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity).padding(.vertical, Space.l)
            } else {
                ForEach(pinned) { f in fileRow(f) }
            }
        }
        .padding(.horizontal, Space.xs)
        .background(dropping ? Theme.brand.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
            .strokeBorder(dropping ? Theme.brand : Theme.hairline, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])))
        .dropDestination(for: String.self) { ids, _ in
            guard let setInContext else { return false }
            let hits = files.filter { ids.contains($0.id) && $0.readable && !$0.inContext }
            hits.forEach { setInContext($0, true) }
            return !hits.isEmpty
        } isTargeted: { dropping = $0 }
        .accessibilityIdentifier("project.context.pinned")
    }

    @ViewBuilder private func fileRow(_ f: ProjectFile) -> some View {
        let r = Button { openFile(f) } label: {
            row(icon: ArtifactCard.symbol(f), tint: Theme.secondary, name: f.title, chip: nil,
                sub: f.filename.isEmpty ? f.typeLabel : (URL(fileURLWithPath: f.filename).pathExtension.uppercased() + " file"),
                when: f.updatedAt)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("project.context.file.\(f.filename)")
        .contextMenu { fileMenu(f) }
        if f.readable && setInContext != nil && !f.inContext { r.draggable(f.id) } else { r }
    }

    private func row(icon: String, tint: Color, name: String, chip: String?, sub: String, when: Date?) -> some View {
        HStack(spacing: Space.m) {
            Image(systemName: icon).font(.scaled(size: 15)).foregroundStyle(tint).frame(width: 22)
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                    Text(name).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                    if let chip, !chip.isEmpty { Text(chip).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1) }
                }
                Text(sub).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            Spacer(minLength: Space.s)
            if let when { Text(when, format: .relative(presentation: .named)).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1) }
        }
        .padding(.vertical, Space.s + 2).padding(.horizontal, Space.xs)
        .contentShape(Rectangle())
    }

    @ViewBuilder private func fileMenu(_ f: ProjectFile) -> some View {
        Button("Open", systemImage: "arrow.up.right") { openFile(f) }
        if let setInContext, f.readable {
            Button(f.inContext ? "Unpin" : "Pin", systemImage: f.inContext ? "pin.slash" : "pin") {
                setInContext(f, !f.inContext)
            }
        }
        if let removeFile {
            Button("Remove", systemImage: "trash", role: .destructive) { removeFile(f) }
        }
    }

    private func matches(_ s: String) -> Bool {
        guard let q = query?.trimmingCharacters(in: .whitespaces), !q.isEmpty else { return true }
        return s.localizedCaseInsensitiveContains(q)
    }
    private func sorted(_ list: [ProjectFile]) -> [ProjectFile] {
        byName ? list.sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
               : list.sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }
    private var pinned: [ProjectFile] { sorted(files.filter { $0.inContext && matches($0.title) }) }
    private var listed: [ProjectFile] { sorted(files.filter { !$0.inContext && matches($0.title) }) }
    private var shownLinked: [LinkedPlace] { linked.filter { matches($0.name) } }
    private var showMemory: Bool { matches("Memory") }

    /// "12 memories kept · 2 to review".
    private var memoryLine: String {
        guard let memories else { return "Memories" }
        var line = memories == 1 ? "1 memory kept" : "\(memories) memories kept"
        if let review, review > 0 { line += " · \(review) to review" }
        return line
    }

    private func loadContext() async {
        var places: [LinkedPlace] = []
        if !project.repo.isEmpty { places.append(LinkedPlace(name: project.repo, where_: "GitHub", kind: "repo")) }
        linked = places
        #if DEBUG
        if Demo.isOn { return }
        #endif
        let content = store.projectIndex.content(project.id)
        await content.loadOverview(store.rpc)
        memories = content.overview.value?.memories
        review = content.overview.value?.review
        // The linked repositories and folders of the project's settings (none when that is off).
        if let s = try? await store.rpc.http("GET", "api/project-settings/state", query: ["projectId": project.id]),
           let settings = s["settings"] {
            for r in settings["repos"]?.array ?? [] {
                let name = r.string ?? r["repo"]?.string ?? r["name"]?.string ?? ""
                if !name.isEmpty && !places.contains(where: { $0.kind == "repo" && $0.name == name }) {
                    places.append(LinkedPlace(name: name, where_: "GitHub", kind: "repo"))
                }
            }
            if settings["computer"]?["on"]?.bool != false {
                for f in settings["computer"]?["folders"]?.array ?? [] {
                    guard let path = f["path"]?.string, !path.isEmpty else { continue }
                    let name = path.split(separator: "/").last.map(String.init) ?? path
                    places.append(LinkedPlace(name: name, where_: f["deviceName"]?.string ?? "This computer", kind: "folder"))
                }
            }
            linked = places
        }
    }
}

// MARK: - Scheduled

/// The project's scheduled tasks: each run is a thread. Run now, Pause or Resume, Delete, and New.
struct ProjectScheduledView: View {
    var projectId: String
    var openThread: (String) -> Void

    @Environment(HarnessStore.self) private var store
    @State private var tasks: [ProjectScheduledTask] = []
    @State private var available = true
    @State private var loaded = false
    @State private var creating = false
    @State private var deleting: ProjectScheduledTask?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Scheduled tasks").font(Typo.calloutStrong).foregroundStyle(Theme.tertiary)
                Spacer()
                Button { creating = true } label: { Label("New", systemImage: "plus").font(Typo.calloutStrong) }
                    .buttonStyle(.borderless)
                    .disabled(!available)
                    .accessibilityIdentifier("scheduled.new")
            }
            .padding(.horizontal, Space.l).padding(.vertical, Space.s)
            List {
                ForEach(tasks) { t in
                    row(t)
                        .listRowBackground(Color.clear)
                        .contextMenu { menu(t) }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .overlay {
                if !available {
                    EmptyState("Scheduled tasks are off", systemImage: "calendar.badge.clock",
                                           description: Text("Turn on Automations on the server to schedule work for this project."))
                } else if loaded && tasks.isEmpty {
                    EmptyState("Nothing scheduled", systemImage: "calendar.badge.clock",
                                           description: Text("A scheduled task starts a thread of this project each time it runs."))
                }
            }
        }
        // Sheets and confirmations hang on the page, never inside a List section.
        .sheet(isPresented: $creating) {
            NewScheduledTaskSheet(projectId: projectId) { Task { await load() } }
                #if os(iOS)
                .presentationDetents([.large])
                .dsSheet()
                #endif
        }
        .confirmationDialog("Delete \(deleting?.name ?? "this task")?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            Button("Delete task", role: .destructive) {
                if let t = deleting { Task { await change(t, "delete") } }
                deleting = nil
            }
        } message: { Text("It stops running. The threads it started stay.") }
        .task(id: projectId) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    private func row(_ t: ProjectScheduledTask) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                if t.running { RingSpinner(size: 12, color: Theme.brand) }
                Text(t.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer(minLength: Space.s)
                Menu { menu(t) } label: {
                    Image(systemName: "ellipsis").foregroundStyle(Theme.secondary).frame(width: 28, height: 28)
                }
                .menuIndicator(.hidden)
                .fixedSize()
                .accessibilityLabel("Task menu")
            }
            Text(detailLine(t)).font(Typo.footnote).foregroundStyle(t.paused ? Theme.warnText : Theme.tertiary).lineLimit(2)
            if !t.runs.isEmpty {
                HStack(spacing: Space.xs) {
                    ForEach(t.runs.prefix(4)) { r in
                        Button { if let sid = r.sessionId { openThread(sid) } } label: {
                            Text(r.startedAt.map { $0.formatted(date: .abbreviated, time: .shortened) } ?? r.status)
                                .font(Typo.caption).foregroundStyle(Theme.secondary)
                                .padding(.horizontal, Space.s).padding(.vertical, 3)
                                .background(Theme.sunken, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(r.sessionId == nil)
                        .accessibilityLabel("Open the run's thread")
                    }
                }
            }
        }
        .padding(.vertical, Space.xs)
        .accessibilityIdentifier("scheduled.row.\(t.id)")
    }

    /// "Every day at 9:00 · Next run Dec 7, 9:00", or "Paused".
    private func detailLine(_ t: ProjectScheduledTask) -> String {
        var parts = [t.label].filter { !$0.isEmpty }
        if t.paused { parts.append("Paused") }
        else if let n = t.nextRunAt { parts.append("Next run " + n.formatted(date: .abbreviated, time: .shortened)) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private func menu(_ t: ProjectScheduledTask) -> some View {
        Button("Run now", systemImage: "play") { Task { await change(t, "run") } }
            .disabled(t.running)
        if t.paused {
            Button("Resume", systemImage: "playpause") { Task { await change(t, "resume") } }
        } else {
            Button("Pause", systemImage: "pause") { Task { await change(t, "pause") } }
        }
        Divider()
        Button("Delete", systemImage: "trash", role: .destructive) { deleting = t }
    }

    private func load() async {
        do {
            if let list = try await ProjectThreads.scheduled(store.rpc, projectId: projectId) {
                if list != tasks { tasks = list }
                available = true
            } else {
                available = false
            }
        } catch {
            // A failed poll keeps the list it had.
        }
        loaded = true
    }

    private func change(_ t: ProjectScheduledTask, _ action: String) async {
        do {
            try await ProjectThreads.changeScheduled(store.rpc, projectId: projectId, id: t.id, action: action)
            await load()
        } catch { store.report(error) }
    }
}

/// New scheduled task: name, instructions, how often and when, in the device's time zone.
struct NewScheduledTaskSheet: View {
    var projectId: String
    var created: () -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var prompt = ""
    @State private var kind: ProjectScheduledTask.Kind = .daily
    @State private var time = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now
    /// Monday 1 ... Sunday 7.
    @State private var weekday = 1
    @State private var day = 1
    @State private var date = Date.now.addingTimeInterval(86400)
    @State private var busy = false
    @State private var error: String?

    private var canCreate: Bool {
        !busy && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Monday 1 ... Sunday 7, as the schedule counts them (the calendar's symbols start on Sunday).
    private func weekdayName(_ d: Int) -> String {
        let symbols = Calendar.current.weekdaySymbols
        return symbols[d % 7]
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.m) {
                HStack {
                    Text("New scheduled task").font(Typo.title)
                    Spacer()
                    Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                }
                TextField("Name", text: $name)
                    .font(Typo.body)
                    .padding(Space.m)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .textFieldStyle(.plain)
                    .accessibilityIdentifier("scheduled.name")
                TextField("What each run should do", text: $prompt, axis: .vertical)
                    .lineLimit(4...10)
                    .font(Typo.body)
                    .padding(Space.m)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .textFieldStyle(.plain)
                    .accessibilityIdentifier("scheduled.prompt")
                Picker("How often", selection: $kind) {
                    ForEach(ProjectScheduledTask.Kind.allCases) { k in Text(k.title).tag(k) }
                }
                .accessibilityIdentifier("scheduled.kind")
                DatePicker(kind == .hourly ? "Minute past the hour" : "Time", selection: $time, displayedComponents: .hourAndMinute)
                if kind == .weekly {
                    Picker("Weekday", selection: $weekday) {
                        ForEach(1...7, id: \.self) { d in Text(weekdayName(d)).tag(d) }
                    }
                }
                if kind == .monthly {
                    Picker("Day of the month", selection: $day) {
                        ForEach(1...31, id: \.self) { d in Text("\(d)").tag(d) }
                    }
                }
                if kind == .once {
                    DatePicker("Date", selection: $date, in: Date.now..., displayedComponents: .date)
                }
                Text("Time zone: \(TimeZone.current.identifier)").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                Button { Task { await create() } } label: {
                    HStack {
                        if busy { ProgressView() }
                        Text("Create task")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.ds(.primary))
                .disabled(!canCreate)
                .keyboardShortcut(.defaultAction)
                .accessibilityIdentifier("scheduled.create")
            }
            .padding(Space.xl)
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 440)
        #endif
    }

    private func create() async {
        busy = true
        defer { busy = false }
        let schedule = ProjectScheduledTask.schedule(kind: kind, time: time, weekday: weekday, day: day, date: date)
        do {
            try await ProjectThreads.createScheduled(store.rpc, projectId: projectId,
                                                     name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                                                     prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines),
                                                     schedule: schedule)
            dismiss()
            created()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
