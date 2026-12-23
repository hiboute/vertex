import SwiftUI

/// Keep navigation and account links in view while sessions scroll.
struct MacSidebar: View {
    var openPanel: (String) -> Void
    var show: (RootView.Sheet) -> Void
    var toggleSidebar: () -> Void
    /// The page shown in the main area, highlighted here; leaving it shows the chat.
    var page: RootView.Sheet? = nil
    var webPage: String? = nil
    var leavePage: () -> Void = {}
    /// The sidebar's width: the list is laid out at exactly this width, so a long
    /// title truncates instead of widening the list past the sidebar's edge.
    var width: CGFloat = MacChrome.sidebarWidth

    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    private var index: ProjectIndex { store.projectIndex }
    /// Each project chat with the threads it started, nested under it in the tree.
    private var tree: ProjectThreadTree { index.tree }
    @AppStorage("mac.pinnedOpen") private var pinnedOpen = true
    @State private var query = ""
    @State private var searching = false
    private enum ChatFilter: String, CaseIterable { case all = "All chats", unread = "Unread", running = "Running" }
    @State private var chatFilter: ChatFilter = .all
    @State private var hits: [SearchHit] = []
    /// Lists showing all their sessions (past the first few).
    @State private var expanded: Set<String> = []
    @State private var environments: [HarnessEnvironment] = []
    @FocusState private var searchFocused: Bool
    @AppStorage("mac.collapsedWorkspaces") private var collapsedRaw = ""
    @AppStorage(MacMode.key) private var mode: MacMode = .code
    private var chatOffered: Bool { ChatModeAvailability.shared.offered }
    /// Chat mode only where the harness offers it.
    private var inChat: Bool { chatOffered && mode == .chat }

    var body: some View {
        VStack(spacing: 0) {
            // A drag strip for window controls. The sidebar action belongs beside the mode switch.
            MacTitlebarArea().frame(height: 22)
            VStack(spacing: 0) {
                brand
                NewSessionButton(title: inChat ? MacMode.chat.newTitle : MacMode.code.newTitle) { leavePage(); store.closeCurrent() }
                    .accessibilityIdentifier("drawer.newSession")
            }
            .padding(.horizontal, 10).padding(.bottom, 8)
            if searching { searchField }

            GeometryReader { space in
                VStack(spacing: 0) {
                    sessionList
                    panelLinks(height: space.size.height)
                }
            }
            MacAccountRow(show: show)
        }
        .frame(maxHeight: .infinity)
        .background(Theme.drawerScrim)
        .overlay(alignment: .trailing) { Rectangle().fill(Theme.hairline).frame(width: 1) }
        .task { store.loadWebSidebar() }
        .task { await ChatModeAvailability.shared.check(store) }
        .task(id: query) { await runSearch() }
    }

    // MARK: Pieces

    private var sessionList: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 1) {
                let needs = needsYou
                if !needs.isEmpty {
                    header("Needs you")
                    ForEach(needs, id: \.id) { s in sessionRow(s, needsYou: true, badge: badge(for: s.id)) }
                }

                // In the order they were pinned, archived ones left out (the iPhone drawer's rule).
                // Pinned, as the Claude app: pinned projects (a click opens the project, where its
                // sessions are), then pinned sessions; the header folds them.
                let pinned = store.pinnedSessions.filter { !$0.isChild && inMode($0) && matches($0) }
                let pinnedProjects = query.isEmpty ? index.pinned : index.pinned.filter { $0.name.localizedCaseInsensitiveContains(query) }
                if !pinned.isEmpty || !pinnedProjects.isEmpty {
                    GroupHeader(title: "Pinned", plain: true, open: pinnedOpen) { withAnimation(Motion.standard) { pinnedOpen.toggle() } }
                        .accessibilityIdentifier("drawer.pinned")
                    if pinnedOpen || !query.isEmpty {
                        let items = pinnedProjects.map { MacPinned.project($0) } + pinned.map { MacPinned.session($0) }
                        let all = !query.isEmpty || expanded.contains("pinned") || items.count <= Self.shown + 1
                        ForEach(all ? items : Array(items.prefix(Self.shown))) { item in
                            switch item {
                            case .project(let p): projectRow(p)
                            case .session(let s): sessionRow(s)
                            }
                        }
                        if !all {
                            Button { withAnimation(Motion.standard) { _ = expanded.insert("pinned") } } label: {
                                Text("Show more").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                                    .padding(.leading, 34).frame(height: 26).frame(maxWidth: .infinity, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                if inChat {
                    // Chat: the chats only, newest first, wherever they live (the Chats space or a project).
                    let chats = store.chatSessions(matching: query)
                        .filter { s in !store.pinned.contains(s.id) && !needs.contains(where: { $0.id == s.id }) }
                        .filter { s in
                            switch chatFilter {
                            case .all: true
                            case .unread: store.hasUnread(s)
                            case .running: store.running.contains(s.id)
                            }
                        }
                    listHeader("Chats")
                    if !chats.isEmpty { limited("chats", chats) }
                    else if query.isEmpty && pinned.isEmpty {
                        Text(chatFilter == .all ? "No chats yet" : "No matching chats").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, 4).padding(.top, 12)
                    }
                } else {
                    // Code: the session tree without the chats; a workspace holding only chats (the Chats space) is left out.
                    listHeader("Workspaces")
                    // A project chat's threads leave their own folder and sit under it (not while searching).
                    let nest = query.isEmpty ? tree.nesting(visible: treeVisible(needs: needs)) : [:]
                    let moved = nest.nestedIds
                    ForEach(store.workspaces) { w in
                        let all = store.sessions(in: w, matching: query)
                        // Without Chat mode (switched off), chats already started stay in the tree.
                        let list = all.filter { s in inMode(s) && !inProject(s) && !needs.contains(where: { $0.id == s.id }) && !moved.contains(s.id) }
                        if (query.isEmpty && !(chatOffered && onlyChats(w))) || !list.isEmpty { group(w.id, w.title, list, nest: nest) }
                    }
                    let loose = store.ungroupedSessions(matching: query)
                        .filter { s in inMode(s) && !inProject(s) && !needs.contains(where: { $0.id == s.id }) && !moved.contains(s.id) }
                    if !loose.isEmpty { group("", "Ungrouped", loose, nest: nest) }
                }

                if !query.isEmpty { searchResults }
            }
            .padding(.horizontal, 8).padding(.bottom, 8)
            // Long names truncate within the resized sidebar.
            .frame(width: width, alignment: .leading)
        }
        .scrollIndicators(.never)
        // New device / SSH workspaces appear with new sessions: reload then.
        .task(id: "\(store.workspaces.count)|\(FeatureAvailability.shared.offers(.runners))") { await loadEnvironments() }
        // Pinned projects and which sessions are in one; again when sessions come and go.
        .task(id: "\(store.sessions.count)|\(FeatureAvailability.shared.offers(.projects))") {
            await index.load(store)
            index.warmRecent(store)
            await index.loadWaiting(store)
        }
        .task {
            // A thread can start waiting on the person at any time: the dot follows.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                await index.loadWaiting(store)
            }
        }
        .task(id: "\(store.sessions.count)-\(store.running.count)|\(FeatureAvailability.shared.offers(.projects))") { await tree.load(store) }
    }

    private func panelLinks(height: CGFloat) -> some View {
        let entries = MacChrome.footerEntries(store.navEntries, inChat: inChat,
                                              projects: FeatureAvailability.shared.offers(.projects),
                                              artifacts: FeatureAvailability.shared.offers(.artifacts))
        let count = MacChrome.panelCapacity(height: height)
        return VStack(spacing: MacChrome.panelSpacing) {
            ForEach(entries.prefix(count)) { e in
                SidebarRow(entry: e, selected: isOpen(e)) { open(e) }
                    .accessibilityIdentifier("drawer.\(e.identifier)")
            }
            moreMenu(overflow: entries.dropFirst(count))
        }
        .padding(.horizontal, 8).padding(.top, 8).padding(.bottom, 4)
        .fixedSize(horizontal: false, vertical: true)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.horizontal, 7) }
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
            TextField("Search sessions", text: $query).textFieldStyle(.plain).font(.ui(size: 13))
                .focused($searchFocused)
                .onExitCommand { query = ""; searching = false }
        }
        .padding(.horizontal, 8).frame(height: 28)
        .background(Theme.bg, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.hairline, lineWidth: 1))
        .padding(.horizontal, 12).padding(.bottom, 8)
    }

    /// The product's mark and name over the list, as the web sidebar's header.
    /// The logo row, as the web's: the wordmark, then the Chat/Code switch at its right end.
    private var brand: some View {
        HStack(spacing: 0) {
            HarnessWordmark(size: 18.5, shrinks: true)
                .layoutPriority(1)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Vertex")
            Spacer(minLength: 8)
            if chatOffered {
                MacModeSwitch(mode: $mode) { _ in leavePage(); store.closeCurrent() }
            }
            MacIconButton("sidebar.left", help: "Hide sidebar (⌃⌘S)", action: toggleSidebar)
                .padding(.leading, 8)
        }
        .padding(.leading, 5).frame(height: 30).padding(.bottom, 14)
    }

    private func header(_ t: String) -> some View {
        Text(t).font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
            .padding(.horizontal, 6).padding(.top, 14).padding(.bottom, 4)
            .accessibilityAddTraits(.isHeader)
    }

    private var collapsed: Set<String> { Set(collapsedRaw.split(separator: "\n").map(String.init)) }

    private func toggle(_ id: String) {
        var c = collapsed
        if c.contains(id) { c.remove(id) } else { c.insert(id) }
        collapsedRaw = c.sorted().joined(separator: "\n")
    }

    /// A quiet group: a small header that folds its sessions.
    @ViewBuilder private func group(_ id: String, _ title: String, _ list: [SessionSummary], nest: [String: [ProjectThreadTree.Thread]] = [:]) -> some View {
        let open = !query.isEmpty || !collapsed.contains(id)
        let place = store.workspaces.first { $0.id == id }.map(place(of:))
        GroupHeader(title: place?.title ?? title, detail: place?.detail, icon: place.flatMap(\.icon), open: open) { withAnimation(Motion.standard) { toggle(id) } }
            .accessibilityIdentifier("drawer.folder.\(title)")
        if open { limited(id, list, nest: nest) }
    }

    /// The first few sessions of a list, then "Show N more sessions", as the web's sidebar.
    @ViewBuilder private func limited(_ key: String, _ list: [SessionSummary], nest: [String: [ProjectThreadTree.Thread]] = [:]) -> some View {
        let all = !query.isEmpty || expanded.contains(key) || list.count <= Self.shown + 1
        ForEach(all ? list : Array(list.prefix(Self.shown))) { s in
            sessionRow(s)
            if let threads = nest[s.id] { nestedThreads(threads, key: s.id) }
        }
        if !all {
            Button { withAnimation(Motion.standard) { _ = expanded.insert(key) } } label: {
                Text("Show \(list.count - Self.shown) more sessions").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                    .padding(.leading, 34).frame(height: 26).frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }

    private static let shown = 5

    /// The sessions the tree shows (folded folders left out): a project chat among them takes
    /// its threads under it. A project chat past "Show N more" keeps its threads in their folder.
    private func treeVisible(needs: [SessionSummary]) -> Set<String> {
        var ids = Set<String>()
        let shownOf = { (key: String, list: [SessionSummary]) in
            (self.expanded.contains(key) || list.count <= Self.shown + 1) ? list : Array(list.prefix(Self.shown))
        }
        for w in store.workspaces where !collapsed.contains(w.id) {
            let list = store.sessions(in: w, matching: "").filter { s in inMode(s) && !inProject(s) && !needs.contains(where: { $0.id == s.id }) }
            for s in shownOf(w.id, list) { ids.insert(s.id) }
        }
        if !collapsed.contains("") {
            let loose = store.ungroupedSessions(matching: "").filter { s in inMode(s) && !inProject(s) && !needs.contains(where: { $0.id == s.id }) }
            for s in shownOf("", loose) { ids.insert(s.id) }
        }
        return ids
    }

    @State private var nestUnfolded: Set<String> = []

    /// The threads a project chat started, under its row, a line on their left.
    @ViewBuilder private func nestedThreads(_ list: [ProjectThreadTree.Thread], key: String) -> some View {
        let all = nestUnfolded.contains(key) || list.count <= Self.shown + 2
        VStack(spacing: 0) {
            ForEach(all ? list : Array(list.prefix(Self.shown + 1))) { t in
                SidebarSessionRow(title: store.sessions[t.id]?.displayTitle ?? t.title, updated: t.updatedAt,
                                  selected: page == nil && webPage == nil && store.current?.catalogRoot == t.id,
                                  running: false, needsYou: t.state == .blocked,
                                  unread: store.sessions[t.id].map(store.hasUnread) ?? false,
                                  leading: AnyView(ThreadStateIcon(state: t.state, size: 11)), indent: 46) { leavePage(); store.open(t.id) }
                    .contextMenu { if let s = store.sessions[t.id] { SessionMenu(session: s) } }
                    .accessibilityIdentifier("sidebar.thread.\(t.id)")
            }
            if !all || nestUnfolded.contains(key) && list.count > Self.shown + 2 {
                Button { withAnimation(Motion.standard) { if nestUnfolded.contains(key) { nestUnfolded.remove(key) } else { nestUnfolded.insert(key) } } } label: {
                    Text(nestUnfolded.contains(key) ? "Show fewer threads" : "Show \(list.count - Self.shown - 1) more threads")
                        .font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                        .padding(.leading, 64).frame(height: 24).frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .overlay(alignment: .leading) {
            Rectangle().fill(Theme.hairline).frame(width: 1.5).padding(.leading, 38).padding(.vertical, 4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Threads of this project chat")
    }

    /// "Chats" or "Workspaces" with the web's tools at the right: search, and a new folder.
    private func listHeader(_ t: String) -> some View {
        HStack(spacing: 2) {
            Text(t).font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
            Spacer(minLength: 0)
            SidebarHeaderButton("magnifyingglass", help: "Search sessions") {
                searching.toggle(); searchFocused = searching
                if !searching { query = "" }
            }
            if inChat {
                SidebarHeaderButton(chatFilter == .all ? "slider.horizontal.3" : "line.3.horizontal.decrease.circle.fill",
                                    help: "Filter chats · " + chatFilter.rawValue) {
                    NativeMenu.popUp(ChatFilter.allCases.map { filter in
                        .action(filter.rawValue, checked: chatFilter == filter) { chatFilter = filter }
                    })
                }
            }
            SidebarHeaderButton("folder.badge.plus", help: inChat ? "New project" : "Add a workspace") {
                show(inChat ? .projects : .workspaces)
            }
        }
        .padding(.leading, 9).padding(.trailing, 5).padding(.top, 10).padding(.bottom, 10)
        .accessibilityElement(children: .contain)
    }

    /// Where a workspace's sessions run, as Claude's sidebar: a Mac folder is
    /// "name · ~/parent" with a laptop, SSH "name · user@host" with a terminal,
    /// the harness server the name with a cloud. Matched by the environment's
    /// controlPath, never by the workspace title.
    private func place(of w: Workspace) -> (title: String, detail: String?, icon: String?) {
        WorkspacePlace.of(path: w.path, title: w.title, environments: environments, localHarness: false)
    }

    /// The device and SSH environments, to label their workspaces.
    private func loadEnvironments() async {
        #if DEBUG
        if Demo.isOn {
            environments = Demo.environments
            return
        }
        #endif
        // Without Runners & environments every workspace is on the server: no place to label.
        guard FeatureAvailability.shared.offers(.runners) else { environments = []; return }
        if let list = try? await HarnessEnvironments.places(store.rpc) { environments = list }
    }

    private func sessionRow(_ s: SessionSummary, needsYou: Bool = false, badge: String? = nil) -> some View {
        SidebarSessionRow(title: s.displayTitle,
                          updated: s.updatedAt,
                          selected: page == nil && webPage == nil && store.current?.catalogRoot == s.id,
                          running: store.running.contains(s.id),
                          needsYou: needsYou, unread: store.hasUnread(s), badge: badge) { leavePage(); store.open(s.id) }
            .contextMenu {
                SessionMenu(session: s)
            }
    }

    /// "Approve" or "Answer", as the iPhone drawer's Needs you rows.
    private func badge(for sessionId: String) -> String? {
        guard let p = store.pending.first(where: { $0.sessionId == sessionId }) else { return nil }
        return p.isApproval ? "Approve" : "Answer"
    }

    /// "3 running", subagents counted under their parent.
    private var runningJobs: String? {
        let n = store.running.filter { store.sessions[$0]?.isChild != true }.count
        return n > 0 ? "\(n) running" : nil
    }

    private var needsYou: [SessionSummary] {
        var seen = Set<String>()
        return store.pending.compactMap { p in
            guard seen.insert(p.sessionId).inserted else { return nil }
            return store.sessions[p.sessionId] ?? SessionSummary(["sessionId": .string(p.sessionId)])
        }
    }

    /// A code session that belongs to a project: listed in the project, not in the Code tree
    /// (only while searching does it show, so it can still be found here).
    private func inProject(_ s: SessionSummary) -> Bool {
        query.isEmpty && store.kind(of: s) == .code && index.isInPinnedProject(s.id)
    }

    enum MacPinned: Identifiable {
        case project(HarnessProject), session(SessionSummary)
        var id: String { switch self { case .project(let p): "p:" + p.id; case .session(let s): "s:" + s.id } }
    }

    /// A pinned project: its tile and name; a click opens it on the Projects page.
    private func projectRow(_ p: HarnessProject) -> some View {
        let running = p.sessionIds.contains { store.running.contains($0) }
        return Button {
            leavePage(); index.openRequest = p.id; show(.projects)
        } label: {
            HStack(spacing: 10) {
                ProjectTile(project: p, size: 18)
                Text(p.name).font(.ui(size: 13)).lineLimit(1)
                Spacer(minLength: 0)
                if let n = index.waiting[p.id], n > 0 { WaitBadge(count: n) }
                else if running { RingSpinner(size: 10, color: Theme.brand) }
            }
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 6).frame(height: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Project \(p.name)")
        .accessibilityIdentifier("drawer.project.\(p.name)")
        .contextMenu {
            Button("Open project") { leavePage(); index.openRequest = p.id; show(.projects) }
            Button("Unpin from the sidebar") { Task { await index.setPinned(p, false, store: store) } }
        }
    }

    /// Whether a session belongs in the sidebar's current mode.
    private func inMode(_ s: SessionSummary) -> Bool { !chatOffered || MacMode(store.kind(of: s)) == mode }

    /// A workspace whose sessions are all chats (the Chats space, a chat-only project).
    private func onlyChats(_ w: Workspace) -> Bool {
        let list = store.members(of: w).filter { !$0.blank && !$0.isChild }
        return !list.isEmpty && list.allSatisfy { store.kind(of: $0) == .chat }
    }

    private func matches(_ s: SessionSummary) -> Bool { query.isEmpty || s.displayTitle.localizedCaseInsensitiveContains(query) }

    private func isOpen(_ e: NavEntry) -> Bool {
        if case .web(let label) = e.kind { return label == webPage }
        return page != nil && page == sheet(for: e)
    }

    private func sheet(for e: NavEntry) -> RootView.Sheet? {
        switch e.kind {
        case .plugins: .plugins
        case .connectors: .connectors
        case .automation: .automation
        case .sparks: .sparks
        case .studio: .studio
        case .voice: .voice
        case .train: .train
        case .projects: .projects
        case .knowledge: .knowledge
        case .redteam: .redteam
        // Missions is native on iOS only: the Mac opens its web panel (WebSidebar.native).
        case .missions: nil
        case .compute: .compute
        case .today: .today
        case .investigations: .investigations
        case .nod: .nod
        case .openbot: .openbot
        case .computer: .computer
        case .capabilities: .capabilities
        case .runners: .runners
        case .artifacts: .artifacts
        case .web: nil
        }
    }

    private func open(_ e: NavEntry) {
        switch e.kind {
        case .plugins: show(.plugins)
        case .connectors: show(.connectors)
        case .automation: show(.automation)
        case .sparks: show(.sparks)
        case .studio: show(.studio)
        case .voice: show(.voice)
        case .train: show(.train)
        case .projects: show(.projects)
        case .knowledge: show(.knowledge)
        case .redteam: show(.redteam)
        case .missions: openPanel(e.title)
        case .compute: show(.compute)
        case .today: show(.today)
        case .investigations: show(.investigations)
        case .nod: show(.nod)
        case .openbot: show(.openbot)
        case .computer: show(.computer)
        case .capabilities: show(.capabilities)
        case .runners: show(.runners)
        case .artifacts: show(.artifacts)
        case .web(let label): openPanel(label)
        }
    }

    private func moreMenu(overflow: ArraySlice<NavEntry>) -> some View {
        SidebarRow(icon: "ellipsis.circle", title: "More", selected: overflow.contains(where: isOpen)) {
            var items: [NativeMenu.Item] = overflow.map { e in
                .action(e.title, symbol: e.icon) { open(e) }
            }
            if !items.isEmpty { items.append(.separator) }
            items += [
                .action("Browse other plugins", symbol: "puzzlepiece.extension") { show(.plugins) },
                .action("Create your plugin", symbol: "plus") { Task { await store.startPluginSession() } },
            ]
            let more = store.moreEntries.filter { item in
                !inChat || (item.kind != .projects && item.kind != .artifacts)
            }
            if !more.isEmpty { items.append(.separator); items += more.map { e in .action(e.title, symbol: e.icon) { open(e) } } }
            items += [.separator,
                      .action("Workspaces", symbol: "folder") { show(.workspaces) },
                      .action(runningJobs.map { "Jobs (\($0))" } ?? "Jobs", symbol: "terminal") { show(.jobs) },
                      .action(store.archived.isEmpty ? "Archived" : "Archived (\(store.archived.count))", symbol: "archivebox") { show(.archived) }]
            NativeMenu.popUp(items)
        }
        .accessibilityIdentifier("drawer.more")
    }

    @ViewBuilder private var searchResults: some View {
        // What the lists above show: the current mode's sessions only.
        let shown = Set(store.sessions.values.filter { !$0.blank && !$0.isChild && !store.archived.contains($0.id) && inMode($0) && matches($0) }.map(\.id))
        let extra = hits.filter { !shown.contains($0.id) }
        if !extra.isEmpty {
            header("In conversations")
            ForEach(extra) { h in
                let s = store.sessions[h.id] ?? SessionSummary(["sessionId": .string(h.id)])!
                SidebarSessionRow(title: s.displayTitle, subtitle: h.snippet, selected: false, running: false, needsYou: false) { store.open(h.id) }
            }
        } else if query.count >= 2 && shown.isEmpty {
            Text("No sessions match \u{201C}\(query)\u{201D}").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                .padding(.horizontal, 4).padding(.top, 12)
        }
    }

    private func runSearch() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { hits = []; return }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        let found = (try? await store.search(q)) ?? []
        guard !Task.isCancelled else { return }
        hits = found
    }
}

/// Layout constants for the Mac window chrome.
enum MacChrome {
    static let panelRowHeight: CGFloat = 32
    static let panelSpacing: CGFloat = 1

    /// Reserve half the space between the header and account for sessions.
    /// The footer always includes More, with 8 pt above and 4 pt below.
    static func panelCapacity(height: CGFloat) -> Int {
        let available = height / 2 - 12 - panelRowHeight
        return max(0, Int(available / (panelRowHeight + panelSpacing)))
    }

    /// Room the traffic lights take at the left of the top row.
    static let trafficLights: CGFloat = 72
    /// The top row, level with the traffic lights: sidebar toggle, session title, panel toggle.
    static let header: CGFloat = 30
    /// Space under the top row before content.
    static let headerGap: CGFloat = 10
    /// The sidebar's width until it is dragged.
    static let sidebarWidth: CGFloat = 278
    /// How far the sidebar's edge drags: the window's 860 pt minimum keeps
    /// 480 pt for the main area at the widest.
    static let sidebarRange: ClosedRange<Double> = 220...380
    /// Where the dragged width is kept (UserDefaults).
    static let sidebarWidthKey = "mac.sidebarWidth.webLayout"

    /// Put project tools in the pinned navigation area for both modes. When Chat
    /// offers them independently of the panel list, keep the server-provided icons.
    static func footerEntries(_ rows: [NavEntry], inChat: Bool, projects: Bool, artifacts: Bool) -> [NavEntry] {
        guard inChat else { return rows }
        var result: [NavEntry] = []
        if projects {
            result.append(rows.first { $0.kind == .projects } ??
                NavEntry(kind: .projects, title: "Projects", icon: "folder", order: 0))
        }
        if artifacts {
            result.append(rows.first { $0.kind == .artifacts } ??
                NavEntry(kind: .artifacts, title: "Artifacts", icon: "square.on.square", order: 1))
        }
        return result + rows.filter { $0.kind != .projects && $0.kind != .artifacts }
    }

    /// A stored width back in range (an older build, or a defaults write).
    static func clampSidebar(_ width: Double) -> CGFloat {
        guard width.isFinite else { return sidebarWidth }
        return CGFloat(min(sidebarRange.upperBound, max(sidebarRange.lowerBound, width)))
    }
}

/// A 28 pt borderless glyph button with a soft hover fill.
struct MacIconButton: View {
    var systemName: String
    var help: String
    var action: () -> Void
    @State private var hovered = false

    init(_ systemName: String, help: String, action: @escaping () -> Void) {
        self.systemName = systemName; self.help = help; self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName).font(.ui(size: 14))
                .foregroundStyle(Theme.secondary)
                .frame(width: 28, height: 28)
                .background(hovered ? Theme.selected.opacity(0.7) : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(help)
        .accessibilityLabel(help)
    }
}

/// The look of a sidebar row: icon, title, soft fill when hovered or selected.
struct SidebarRowLabel: View {
    var icon: String?
    var entry: NavEntry? = nil
    var title: String
    var selected: Bool
    var hovered: Bool

    var body: some View {
        HStack(spacing: 8) {
            Group {
                if let entry { NavIcon(entry: entry, size: 15) }
                else if let icon { Image(systemName: icon).font(.ui(size: 14)) }
            }
            .frame(width: 16).foregroundStyle(Theme.ink)
            Text(title).font(.ui(size: 14)).lineLimit(1)
            Spacer(minLength: 0)
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 10).frame(height: MacChrome.panelRowHeight)
        .background(selected ? Theme.selected : hovered ? Theme.hover : .clear,
                    in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .contentShape(Rectangle())
    }
}

struct SidebarRow: View {
    var icon: String? = nil
    var entry: NavEntry? = nil
    var title: String
    var selected: Bool = false
    var action: () -> Void
    @State private var hovered = false

    init(icon: String, title: String, selected: Bool, action: @escaping () -> Void) {
        self.icon = icon; self.title = title; self.selected = selected; self.action = action
    }
    init(entry: NavEntry, selected: Bool = false, action: @escaping () -> Void) {
        self.entry = entry; self.title = entry.title; self.selected = selected; self.action = action
    }

    var body: some View {
        Button { hovered = false; action() } label: { SidebarRowLabel(icon: icon, entry: entry, title: title, selected: selected, hovered: hovered) }
            .buttonStyle(.plain)
            // Continuous hover ends reliably when the pointer leaves fast or the
            // content under it changes (onHover could leave a second row lit).
            .onContinuousHover { phase in
                if case .active = phase { hovered = true } else { hovered = false }
            }
    }
}

/// A single-line session title; running shows a small spinner, needs-you a dot.
struct SidebarSessionRow: View {
    var title: String
    var subtitle: String? = nil
    /// When it last changed: a short age at the right of an idle row ("5m", "2d").
    var updated: Date? = nil
    var selected: Bool
    var running: Bool
    var needsYou: Bool
    /// Something happened since it was last open on this Mac.
    var unread: Bool = false
    /// "Approve" or "Answer" on a Needs you row.
    var badge: String? = nil
    /// Before the title: a nested thread's state.
    var leading: AnyView? = nil
    /// Where the title starts (a nested thread sits further right).
    var indent: CGFloat = 34
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let leading { leading }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.ui(size: 14)).lineLimit(1).truncationMode(.tail)
                    if let subtitle { Text(subtitle).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if let badge {
                    Text(badge).font(.ui(size: 11, weight: .medium)).foregroundStyle(Theme.warnText)
                        .padding(.horizontal, 6).frame(height: 18)
                        .background(Theme.warn.opacity(0.16), in: Capsule())
                } else if needsYou { Circle().fill(Theme.warn).frame(width: 7, height: 7) }
                else if running { ProgressView().controlSize(.mini) }
                else if let updated, !hovered && !selected {
                    Text(SidebarAge.short(updated)).font(.ui(size: 11)).monospacedDigit().foregroundStyle(Theme.caption)
                }
            }
            .foregroundStyle(Theme.ink)
            // Titles line up with the nav rows' labels, as on the web.
            .padding(.leading, indent).padding(.trailing, 10).frame(minHeight: 33)
            .overlay(alignment: .leading) {
                if unread && !needsYou && !running {
                    Circle().fill(Theme.success).frame(width: 6, height: 6).padding(.leading, 15)
                }
            }
            .background(selected ? Theme.selected : hovered ? Theme.hover : .clear,
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityValue([running ? "running" : nil, needsYou ? "needs you" : nil, unread ? "unread" : nil].compactMap { $0 }.joined(separator: ", "))
    }
}

/// A workspace group's header: a quiet folder icon, the name, and the
/// disclosure chevron (always shown when folded, on hover when open).
private struct GroupHeader: View {
    var title: String
    /// A section header (Pinned): no folder icon, quieter text.
    var plain = false
    var detail: String? = nil
    /// Where the group runs (cloud, laptop, terminal), after the name.
    var icon: String? = nil
    var open: Bool
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if !plain {
                    Image(systemName: open ? "folder" : "folder.fill").font(.ui(size: 12)).foregroundStyle(Theme.secondary)
                        .frame(width: 18)
                }
                Text(title).font(.ui(size: plain ? 12 : 13)).foregroundStyle(plain ? Theme.tertiary : Theme.ink).lineLimit(1)
                    .layoutPriority(1)
                if let detail {
                    Text("· " + detail).font(.ui(size: 11)).foregroundStyle(Theme.caption).lineLimit(1).truncationMode(.head)
                }
                if let icon { Image(systemName: icon).font(.ui(size: 10)).foregroundStyle(Theme.tertiary) }
                // Always shown, as Claude's sidebar: down when open.
                Image(systemName: open ? "chevron.down" : "chevron.right")
                    .font(.ui(size: 8, weight: .semibold)).foregroundStyle(Theme.tertiary)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 6).frame(height: 32).padding(.top, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityLabel(plain ? title : "Workspace \(title)")
        .accessibilityValue(open ? "expanded" : "collapsed")
    }
}

/// The account row: avatar, name, where Vertex runs with a status dot; its menu
/// has Settings, Cloud or Local, and Sign out.
struct MacAccountRow: View {
    var show: (RootView.Sheet) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        Button { popUp() } label: {
            HStack(spacing: 10) {
                AccountAvatar(account: store.account, fallback: initials, size: 22)
                Text(store.account.map { "@" + $0.login } ?? displayName).font(.ui(size: 14)).lineLimit(1)
                Spacer(minLength: 0)
                if connection.runner.status == .connected {
                    Image(systemName: "terminal").font(.ui(size: 11)).foregroundStyle(Theme.success)
                        .help("This Mac runs sessions’ commands")
                }
                if store.mux.status != .connected {
                    Circle().fill(Theme.warn).frame(width: 6, height: 6).accessibilityLabel("Connecting")
                }
            }
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 8).frame(height: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help((store.account?.name ?? displayName) + " · " + where_)
        .padding(.horizontal, 6).padding(.bottom, 10).padding(.top, 4)
        .accessibilityIdentifier("drawer.account")
    }

    /// A native menu: Settings, Sign out.
    private func popUp() {
        NativeMenu.popUp([
            .header(store.account?.name ?? displayName),
            .header(where_),
            .action("Settings…", symbol: "gearshape") { openSettings() },
            .separator,
            .action("Sign out", symbol: "rectangle.portrait.and.arrow.right") { Task { await connection.signOut() } },
        ])
    }

    private var where_: String { Config.baseURL.host() ?? "" }

    private var displayName: String {
        UserDefaults.standard.string(forKey: "displayName")
            ?? (store.home.map { ($0 as NSString).lastPathComponent }.flatMap { $0.isEmpty ? nil : $0.capitalized } ?? "Vertex")
    }

    private var initials: String {
        String(displayName.split(whereSeparator: { $0 == " " || $0 == "-" }).prefix(2).compactMap(\.first)).uppercased()
    }
}

/// The plain New session row at the top of the sidebar.
struct NewSessionButton: View {
    var title: String
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "plus.circle").font(.ui(size: 15)).frame(width: 16)
                Text(title).font(.ui(size: 14))
            }
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 9)
            .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
            .background(hovered ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help("\(title) (⌘N)")
        .accessibilityLabel(title)
    }
}

/// A session's age in the sidebar: "now", "5m", "3h", "2d", "4w", or a short date.
enum SidebarAge {
    static func short(_ date: Date, now: Date = Date()) -> String {
        let s = max(0, now.timeIntervalSince(date))
        switch s {
        case ..<60: return "now"
        case ..<3600: return "\(Int(s / 60))m"
        case ..<86_400: return "\(Int(s / 3600))h"
        case ..<(7 * 86_400): return "\(Int(s / 86_400))d"
        case ..<(5 * 7 * 86_400): return "\(Int(s / (7 * 86_400)))w"
        default: return date.formatted(.dateTime.month(.abbreviated).day())
        }
    }
}

/// A small glyph button in a sidebar list header.
struct SidebarHeaderButton: View {
    var systemName: String
    var help: String
    var action: () -> Void
    @State private var hovered = false

    init(_ systemName: String, help: String, action: @escaping () -> Void) {
        self.systemName = systemName; self.help = help; self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName).font(.ui(size: 11))
                .foregroundStyle(hovered ? Theme.ink : Theme.tertiary)
                .frame(width: 22, height: 22)
                .background(hovered ? Theme.selected.opacity(0.7) : .clear, in: RoundedRectangle(cornerRadius: 5))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(help)
        .accessibilityLabel(help)
    }
}
