import SwiftUI

extension Notification.Name {
    /// ⌘K (VertexCommands): MacRootView shows or hides the command palette.
    static let vertexCommandPalette = Notification.Name("vertex.commandPalette")
}

/// The web's ⌘K palette (workbench/client.js `createPalette`), native: a
/// floating panel near the top of the window that searches actions, pages,
/// sessions, what needs you, knowledge and missions. Titles match at once on
/// this Mac; with two characters or more the server's searches join in after a
/// short pause. Every server search is optional: one that fails (404 without
/// its plugin) only leaves its rows out.
struct CommandPalette: View {
    /// The sidebar's closures: a web-only page, a native page, the sidebar toggle.
    var openPanel: (String) -> Void
    var show: (RootView.Sheet) -> Void
    var toggleSidebar: () -> Void
    /// Back to the chat from a page, before a session opens.
    var leavePage: () -> Void
    var close: () -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    @State private var query = ""
    /// The highlighted row, by id: rows arriving from the server later do not move it to another one.
    @State private var selectedId: String?
    /// Bumped by the arrow keys only: the list scrolls to follow them, never
    /// to follow the pointer.
    @State private var keyMoves = 0
    /// Where the pointer last was, in window coordinates: rows that move under
    /// a still pointer (results arriving, the list scrolling) do not take the
    /// highlight; only a pointer that moved does.
    @State private var pointer: CGPoint?
    @State private var remote = PaletteRemote()
    @State private var searching = false
    @State private var missions: [MissionRow] = []
    @State private var attention: [AttentionRow] = []
    @FocusState private var focused: Bool

    private static let shortRowHeight: CGFloat = 34
    private static let tallRowHeight: CGFloat = 46
    private static let headerHeight: CGFloat = 26
    private static let maxListHeight: CGFloat = 420

    var body: some View {
        let rows = items
        ZStack(alignment: .top) {
            // A soft scrim: a click outside the panel closes it.
            Color.black.opacity(0.16)
                .contentShape(Rectangle())
                .onTapGesture { close() }
                .accessibilityHidden(true)
            panel(rows)
                .padding(.top, 64)
                .padding(.horizontal, 24)
        }
        .task { await loadOnce() }
        .task(id: query) { await search() }
        .onAppear { DispatchQueue.main.async { focused = true } }
        .onChange(of: query) { _, _ in selectedId = nil }
    }

    // MARK: Pieces

    private func panel(_ rows: [PaletteItem]) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").font(.system(size: 15)).foregroundStyle(Theme.tertiary)
                TextField("Search sessions, pages, actions\u{2026}", text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 16))
                    .focused($focused)
                    .onSubmit { activate(at: selectedIndex(in: rows), in: rows) }
                    .onKeyPress(.upArrow) { move(-1, in: rows); return .handled }
                    .onKeyPress(.downArrow) { move(1, in: rows); return .handled }
                    .onExitCommand { close() }
                    .accessibilityIdentifier("palette.field")
                if searching { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 16)
            .frame(height: 50)

            Rectangle().fill(Theme.hairline).frame(height: 1)

            if rows.isEmpty {
                Text(query.trimmingCharacters(in: .whitespaces).isEmpty ? "Type to search" : "Nothing matches \u{201C}\(query)\u{201D}")
                    .font(.system(size: 13)).foregroundStyle(Theme.tertiary)
                    .frame(maxWidth: .infinity).frame(height: 56)
            } else {
                list(rows)
            }
        }
        .frame(maxWidth: 640)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.22), radius: 28, y: 12)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Command palette")
        .accessibilityIdentifier("palette")
    }

    private func list(_ rows: [PaletteItem]) -> some View {
        let groups = CommandPaletteSearch.sections(rows)
        let current = rows.indices.contains(selectedIndex(in: rows)) ? rows[selectedIndex(in: rows)].id : nil
        let height = rows.reduce(CGFloat(groups.count) * Self.headerHeight + 12) { $0 + rowHeight($1) }
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(groups) { g in
                        Text(g.section.title)
                            .font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, 10).padding(.top, 8)
                            .frame(maxWidth: .infinity, minHeight: Self.headerHeight, maxHeight: Self.headerHeight, alignment: .bottomLeading)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(g.items) { item in
                            row(item, selected: item.id == current) { at in
                                // The first position only records where the pointer rests.
                                guard let last = pointer else { pointer = at; return }
                                guard at != last else { return }
                                pointer = at
                                selectedId = item.id
                            }
                        }
                    }
                }
                .padding(.horizontal, 6).padding(.vertical, 6)
            }
            .scrollIndicators(.automatic)
            .frame(height: min(Self.maxListHeight, height))
            .onChange(of: keyMoves) { _, _ in
                guard let id = selectedId else { return }
                proxy.scrollTo(id)
            }
        }
    }

    private func rowHeight(_ item: PaletteItem) -> CGFloat {
        (item.subtitle ?? "").isEmpty ? Self.shortRowHeight : Self.tallRowHeight
    }

    private func row(_ item: PaletteItem, selected: Bool, hover: @escaping (CGPoint) -> Void) -> some View {
        HStack(spacing: 10) {
            Image(systemName: item.icon).font(.system(size: 13))
                .frame(width: 18)
                .foregroundStyle(selected ? Theme.ink : Theme.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.system(size: 13.5)).foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.tail)
                if let s = item.subtitle, !s.isEmpty {
                    Text(s).font(.system(size: 11.5)).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.tail)
                }
            }
            Spacer(minLength: 8)
            if selected {
                Image(systemName: "return").font(.system(size: 11)).foregroundStyle(Theme.tertiary)
            }
        }
        .padding(.horizontal, 10)
        .frame(height: rowHeight(item))
        .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .contentShape(Rectangle())
        .onContinuousHover(coordinateSpace: .global) { phase in
            if case .active(let at) = phase { hover(at) }
        }
        .onTapGesture { activate(item) }
        .id(item.id)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("palette." + item.id)
    }

    // MARK: Rows

    private var items: [PaletteItem] {
        CommandPaletteSearch.build(query: query, actions: actions, needsYou: needsYou, pages: pages,
                                   sessions: sessions, missions: missions, remote: remote)
    }

    private var actions: [PaletteItem] {
        var out: [PaletteItem] = []
        if ChatModeAvailability.shared.offered {
            out.append(PaletteItem(id: "action:new-chat", section: .actions, title: "New chat", subtitle: "\u{2325}\u{2318}N",
                                   icon: MacMode.chat.icon, keywords: "start conversation", target: .newChat))
        }
        out.append(PaletteItem(id: "action:new-code", section: .actions, title: "New code session", subtitle: "\u{21E7}\u{2318}N",
                               icon: MacMode.code.icon, keywords: "start session", target: .newCode))
        // The hand-off is written by the workbench plugin.
        if store.current != nil, FeatureAvailability.shared.offers(.workbench) {
            out.append(PaletteItem(id: "action:handoff", section: .actions, title: "Continue this chat in a new one",
                                   subtitle: "hand-off", icon: "arrow.triangle.branch", keywords: "handoff continue", target: .handoff))
        }
        out.append(PaletteItem(id: "action:settings", section: .actions, title: "Settings", subtitle: "\u{2318},",
                               icon: "gearshape", keywords: "preferences", target: .settings))
        out.append(PaletteItem(id: "action:sidebar", section: .actions, title: "Toggle sidebar", subtitle: "\u{2303}\u{2318}S",
                               icon: "sidebar.left", keywords: "show hide", target: .toggleSidebar))
        if connection.browserOffered {
            out.append(PaletteItem(id: "action:browser", section: .actions, title: "Toggle browser", subtitle: "\u{2325}\u{2318}B",
                                   icon: "globe", keywords: "show hide steel", target: .toggleBrowser))
        }
        return out
    }

    private var pages: [PaletteItem] {
        CommandPaletteSearch.pages(nav: store.navEntries, more: store.moreEntries)
    }

    /// What the agent waits on (this Mac's stream), then the workbench's attention items.
    private var needsYou: [PaletteItem] {
        var seen = Set<String>()
        var out: [PaletteItem] = []
        for p in store.pending {
            guard seen.insert(p.sessionId).inserted else { continue }
            let title = store.sessions[p.sessionId]?.displayTitle ?? "Untitled"
            let what: String
            switch p.kind {
            case .approval(let tool, _, _): what = "Approve " + tool
            case .questions: what = "Answer a question"
            }
            out.append(PaletteItem(id: "needs:" + p.sessionId, section: .needsYou, title: title, subtitle: what,
                                   icon: "exclamationmark.circle", target: .session(p.sessionId)))
        }
        for a in attention {
            if let sid = a.sessionId, seen.contains(sid) { continue }
            if let sid = a.sessionId { seen.insert(sid) }
            let target: PaletteItem.Target = a.sessionId.map { PaletteItem.Target.session($0) } ?? CommandPaletteSearch.panel("Today", in: pages)
            out.append(PaletteItem(id: "attention:" + a.id, section: .needsYou, title: a.title, subtitle: a.message,
                                   icon: "bell", target: target))
        }
        return out
    }

    /// Sessions newest first: no blanks or subagents.
    private var sessions: [PaletteSession] {
        store.sessions.values
            .filter { !$0.blank && !$0.isChild }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
            .map { s in
                PaletteSession(id: s.id, title: s.displayTitle, updatedAt: s.updatedAt,
                               running: store.running.contains(s.id), archived: store.archived.contains(s.id),
                               detail: store.workspace(for: s.id)?.title)
            }
    }

    // MARK: Keys and opening

    /// The highlighted row's place: the first row until one is picked, or when the picked one is gone.
    private func selectedIndex(in rows: [PaletteItem]) -> Int {
        selectedId.flatMap { id in rows.firstIndex { $0.id == id } } ?? 0
    }

    private func move(_ delta: Int, in rows: [PaletteItem]) {
        guard !rows.isEmpty else { return }
        let count = rows.count
        selectedId = rows[(selectedIndex(in: rows) + delta + count) % count].id
        keyMoves += 1
    }

    private func activate(at index: Int, in rows: [PaletteItem]) {
        guard rows.indices.contains(index) else { return }
        activate(rows[index])
    }

    /// The same closures the sidebar and the menu bar use.
    private func activate(_ item: PaletteItem) {
        close()
        switch item.target {
        case .newChat: newIn(.chat)
        case .newCode: newIn(.code)
        case .settings: show(.settings)
        case .toggleSidebar: toggleSidebar()
        case .toggleBrowser: toggleBrowser()
        case .handoff: Task { await handoff() }
        case .sheet(let s): show(s)
        case .web(let label): openPanel(label)
        case .session(let id):
            leavePage()
            store.open(id)
        }
    }

    /// As the menu bar's New Chat and New Code Session: the switch moves, then the new-session screen shows.
    private func newIn(_ mode: MacMode) {
        UserDefaults.standard.set(mode.rawValue, forKey: MacMode.key)
        leavePage()
        store.closeCurrent()
    }

    /// As the menu bar's Toggle Browser: the Session Log panel closes when the browser opens.
    private func toggleBrowser() {
        let d = UserDefaults.standard
        let open = !(d.object(forKey: "mac.browserOpen") as? Bool ?? false)
        withAnimation(Motion.standard) {
            d.set(open, forKey: "mac.browserOpen")
            if open { d.set(false, forKey: "mac.logOpen") }
        }
    }

    /// The web's "Continue this chat in a new one": the server writes the
    /// hand-off (`POST /api/workbench/act` `{action: "handoff", sessionId}` answers
    /// `{title, text}`), a new session of the same workspace and preset opens
    /// with it in the composer, and nothing is sent.
    private func handoff() async {
        guard let from = store.current?.catalogRoot else { return }
        do {
            let v = try await store.rpc.http("POST", "api/workbench/act",
                                              json: ["action": "handoff", "sessionId": .string(from)],
                                              headers: ["x-harness": "1"])
            guard let text = v["text"]?.string, !text.isEmpty else { throw HarnessError.badResponse("handoff") }
            guard let workspace = store.workspace(for: from)?.id ?? store.defaultWorkspaceId else {
                store.lastError = "Add a workspace first."
                return
            }
            let sid = try await store.createSession(in: workspace, agentPreset: store.sessions[from]?.agentPreset)
            store.drafts[sid] = text
            leavePage()
            store.open(sid)
        } catch {
            store.report(error)
        }
    }

    // MARK: Server

    /// Missions and attention items, once per opening; each is optional.
    private func loadOnce() async {
        if Demo.isOn { return }
        async let m = PaletteFetch.missions(store.rpc)
        async let a = PaletteFetch.attention(store.rpc)
        let (missionRows, attentionRows) = await (m, a)
        if let missionRows { missions = missionRows }
        if let attentionRows { attention = attentionRows }
    }

    /// The server's searches for the text, about 200 ms after the last
    /// keystroke. `.task(id: query)` cancels the search of an earlier text.
    private func search() async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= CommandPaletteSearch.minRemoteQuery, !Demo.isOn else {
            remote = PaletteRemote(query: q)
            searching = false
            return
        }
        try? await Task.sleep(for: .milliseconds(200))
        guard !Task.isCancelled else { return }
        searching = true
        async let hits = PaletteFetch.sessionHits(store, q)
        async let chats = PaletteFetch.chats(store.rpc, q)
        async let knowledge = PaletteFetch.knowledge(store.rpc, q)
        let (h, c, k) = await (hits, chats, knowledge)
        guard !Task.isCancelled else { return }
        remote = PaletteRemote(query: q, hits: h ?? [], chats: c, knowledge: k)
        searching = false
    }
}

/// The palette's server calls. Each answers nil on any error, so a harness
/// without the plugin (404) or offline only loses that section.
enum PaletteFetch {
    @MainActor static func sessionHits(_ store: HarnessStore, _ q: String) async -> [SearchHit]? {
        try? await store.search(q)
    }

    /// `GET /api/workbench/search?q=`
    @MainActor static func chats(_ rpc: RPCClient, _ q: String) async -> [WorkbenchHit]? {
        guard FeatureAvailability.shared.offers(.workbench), let v = try? await rpc.http("GET", "api/workbench/search", query: ["q": q]) else { return nil }
        return WorkbenchHit.parse(v)
    }

    /// `GET /api/project-memory/search?q=`
    @MainActor static func knowledge(_ rpc: RPCClient, _ q: String) async -> [KnowledgeHit]? {
        guard FeatureAvailability.shared.offers(.projects), let v = try? await rpc.http("GET", "api/project-memory/search", query: ["q": q]) else { return nil }
        return KnowledgeHit.parse(v)
    }

    /// `GET /api/missions/state`
    @MainActor static func missions(_ rpc: RPCClient) async -> [MissionRow]? {
        guard let v = try? await rpc.http("GET", "api/missions/state") else { return nil }
        return MissionRow.parse(v)
    }

    /// `GET /api/workbench/state`
    @MainActor static func attention(_ rpc: RPCClient) async -> [AttentionRow]? {
        guard FeatureAvailability.shared.offers(.workbench), let v = try? await rpc.http("GET", "api/workbench/state") else { return nil }
        return AttentionRow.parse(v)
    }
}
