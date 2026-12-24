import SwiftUI

/// Which sessions the drawer's Recents lists: the iPhone tab it was opened from.
enum DrawerMode { case all, chat, code }

struct DrawerView: View {
    var open: (String) -> Void
    var newSession: () -> Void
    /// Open a web panel the app has no native screen for.
    var openPanel: (String) -> Void = { _ in }
    /// Close the drawer once a session the drawer started opens.
    var newSessionClose: () -> Void = {}
    var show: (RootView.Sheet) -> Void
    /// The iPhone with tabs: Pinned and Recents, then the app's pages as rows under More.
    /// The regular iPad also uses this layout. A non-tabbed drawer keeps its Menu.
    var tabbed = false
    /// The iPhone's tab: Code lists code sessions outside any project in Recents, Chat the chats.
    var mode: DrawerMode = .all
    /// Open a pinned project (its page, where its sessions are).
    var openProject: (String) -> Void = { _ in }
    /// The open Duo: a sidebar button beside the logo puts the menu away (nil elsewhere).
    var hideSidebar: (() -> Void)? = nil
    #if os(iOS)
    /// The app's tabs as the side menu's first rows (as the Claude app's side menu), on the iPad
    /// sidebar and the phone and Duo drawer: the one on screen highlighted (none while a page or
    /// conversation is open), and what a tap does.
    var padTabs = false
    var padTab: PhoneTab? = nil
    var selectTab: (PhoneTab) -> Void = { _ in }
    #endif

    @Environment(HarnessStore.self) private var store
    private var index: ProjectIndex { store.projectIndex }
    /// Each project chat with the threads it started, nested under it in the lists.
    private var tree: ProjectThreadTree { index.tree }
    @State private var query = ""
    /// Device and SSH environments, to say where each workspace runs.
    @State private var environments: [HarnessEnvironment] = []
    @FocusState private var searchFocused: Bool
    /// More > Customize sidebar (plugins/sidebar-more).
    @State private var customizing = false

    /// The web's sidebar and More rows, as the person's Short sidebar choice puts them.
    private var arranged: (nav: [NavEntry], more: [NavEntry]) {
        SidebarMore.shared.arrange(nav: store.navEntries, more: store.moreEntries)
    }

    var body: some View {
        VStack(spacing: 0) {
            // Large title with round actions, as in iOS chat apps.
            HStack(spacing: 12) {
                // The wordmark fills the width up to the search button; a server
                // theme's logo (ServerTheme) takes its place.
                Group {
                    if ServerTheme.shared.file?.logo != nil {
                        ThemeLogo(height: 30)
                            .frame(maxWidth: .infinity, maxHeight: 40, alignment: .leading)
                            .clipped()
                    } else {
                        Image("VertexWordmark").resizable().aspectRatio(1028.0 / 248.0, contentMode: .fit)
                            .frame(maxWidth: .infinity, maxHeight: 40, alignment: .leading)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Vertex")
                    }
                }
                .clearsWindowControls(sizeToFit: true)
                .accessibilityAddTraits(.isHeader)
                if let hideSidebar {
                    IconButton(systemName: "sidebar.left", label: "Hide sidebar", action: hideSidebar)
                        .accessibilityIdentifier("drawer.hideSidebar")
                }
            }
            .padding(.leading, Space.xl).padding(.trailing, Space.l)

            List {
                #if os(iOS)
                if query.isEmpty && padTabs && PhoneTab.showsBar(FeatureAvailability.shared) {
                    ForEach(PhoneTab.offered(FeatureAvailability.shared)) { t in tabRow(t) }
                }
                #endif
                if query.isEmpty && !tabbed {
                    // The web sidebar's entries, in its order (WebSidebar), then More.
                    ForEach(arranged.nav) { e in navEntry(e) { open(e) } }
                    moreRow
                }
                let needs = needsYou
                if !needs.isEmpty {
                    header("Needs you")
                    ForEach(needs) { n in
                        row(n.session, highlighted: n.request.isApproval, badge: n.request.isApproval ? "Approve" : "Answer", dot: Theme.warn)
                    }
                }

                if query.isEmpty && !tabbed { pinnedSection(needs: needs) }

                if query.isEmpty && tabbed && !showAll {
                    // As the Claude app: Pinned (projects, then sessions), then Recents with View all.
                    pinnedSection(needs: needs)
                    let shownRecents = recentList.filter { s in !needs.contains { $0.id == s.id } }
                    let recentNest = tree.nesting(visible: Set(shownRecents.map(\.id)))
                    let recents = shownRecents.filter { !recentNest.nestedIds.contains($0.id) }
                    if !recents.isEmpty {
                        HStack {
                            Text("Recents").font(Typo.callout).foregroundStyle(Theme.secondary)
                            Spacer()
                            Button { withAnimation(Motion.standard) { showAll = true } } label: {
                                HStack(spacing: 4) {
                                    Text("View all").font(Typo.callout)
                                    Image(systemName: "chevron.right").font(.scaled(size: 12, weight: .semibold))
                                }
                            }
                            .foregroundStyle(Theme.ink)
                            .accessibilityIdentifier("drawer.viewAll")
                        }
                        .padding(.horizontal, Space.m).padding(.top, Size.sectionTop).padding(.bottom, Space.xs)
                        .accessibilityAddTraits(.isHeader)
                        .drawerRow()
                        ForEach(recents) { s in
                            recentRow(s, icon: false)
                            nestedThreads(recentNest[s.id] ?? [], key: "r:" + s.id, inset: Space.m + 4)
                        }
                    }
                    moreSection
                } else {
                    if query.isEmpty && tabbed {
                        Button { withAnimation(Motion.standard) { showAll = false } } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left").font(.scaled(size: 12, weight: .semibold))
                                Text("Recents").font(Typo.callout)
                                Spacer()
                            }
                            .padding(.horizontal, Space.m).padding(.top, Space.s).padding(.bottom, Space.xs)
                            .contentShape(Rectangle())
                        }
                        .foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("drawer.showLess")
                        .drawerRow()
                    }
                    // Every session: each workspace as a folder in the host's order,
                    // its sessions under it (pinned first), then Ungrouped.
                    if !store.workspaces.isEmpty || !store.ungroupedSessions().isEmpty { header(tabbed ? "All sessions" : "Workspaces") }
                    // A project chat's threads leave their own folder and sit under it (not while searching).
                    let nest = query.isEmpty ? tree.nesting(visible: treeVisible(needs: needs)) : [:]
                    let moved = nest.nestedIds
                    ForEach(store.workspaces) { w in
                        let list = store.sessions(in: w, matching: query).filter { s in !needs.contains { $0.id == s.id } && !hiddenInProject(s) && !moved.contains(s.id) }
                        if query.isEmpty || !list.isEmpty {
                            folder(w.id, w.title, current: store.current.flatMap { store.workspace(for: $0.catalogRoot)?.id } == w.id)
                            if !collapsed.contains(w.id) {
                                ForEach(list) { s in
                                    sessionRow(s)
                                    nestedThreads(nest[s.id] ?? [], key: "w:" + s.id, inset: Space.m + Size.rowIcon + Size.rowIconGap)
                                }
                            }
                        }
                    }
                    let loose = store.ungroupedSessions(matching: query).filter { s in !needs.contains { $0.id == s.id } && !hiddenInProject(s) && !moved.contains(s.id) }
                    if !loose.isEmpty {
                        folder("", "Ungrouped", current: false)
                        if !collapsed.contains("") {
                            ForEach(loose) { s in
                                sessionRow(s)
                                nestedThreads(nest[s.id] ?? [], key: "w:" + s.id, inset: Space.m + Size.rowIcon + Size.rowIconGap)
                            }
                        }
                    }
                }

                if !query.isEmpty { searchSection }
            }
            .accessibilityIdentifier("drawer.list")
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .padding(.horizontal, Space.s)
            .padding(.top, Space.s)
            // Room for the floating footer, so the last row scrolls clear of it.
            .safeAreaInset(edge: .bottom) { Color.clear.frame(height: Size.drawerFooterHeight - Space.l) }
            .scrollIndicators(.hidden)
            .task(id: query) { await runSearch() }
            .refreshable { await store.refresh() }
            .task { store.loadWebSidebar() }
            .task(id: FeatureAvailability.shared.offers(.sidebarMore)) {
                await SidebarMore.shared.load(store.rpc)
                #if DEBUG && os(iOS)
                if Demo.isOn, SidebarMore.demoMode == "customize" { customizing = true }
                #endif
            }
            #if os(iOS)
            .sheet(isPresented: $customizing) {
                let rows = arranged
                SidebarCustomizeSheet(entries: rows.nav + rows.more)
            }
            #endif
            // Pinned projects and which sessions are in a project; again when sessions come and go.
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
            // Which threads each project chat started; again as sessions start and stop.
            .task(id: "\(store.sessions.count)-\(store.running.count)|\(FeatureAvailability.shared.offers(.projects))") { await tree.load(store) }
            .task(id: "\(store.workspaces.count)|\(FeatureAvailability.shared.offers(.runners))") { await loadEnvironments() }
            .overlay {
                if query.isEmpty && store.sessions.values.allSatisfy(\.blank) && store.pending.isEmpty {
                    EmptyState("No sessions yet", systemImage: "bubble.left.and.text.bubble.right",
                                           description: Text("Start one with New session."))
                        .padding(.top, 200)
                }
            }

        }
        .overlay(alignment: .bottom) { footer }
        .padding(.top, Space.s)
        .background(Theme.drawerScrim.ignoresSafeArea())
        .foregroundStyle(Theme.ink)
        // The drawer is 332 pt wide; past this size titles would be a word each.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    @State private var collapsed: Set<String> = []
    /// Recents' View all: every session by workspace, as before the tabs.
    @State private var showAll = false

    @AppStorage("drawer.pinnedOpen") private var pinnedOpen = true
    @State private var pinnedAll = false
    private static let pinnedShown = 5

    enum PinnedItem: Identifiable {
        case project(HarnessProject), session(SessionSummary)
        var id: String { switch self { case .project(let p): "p:" + p.id; case .session(let s): "s:" + s.id } }
    }

    /// The iPad sidebar's tree leaves a project's code sessions in the project (pinned on top);
    /// a search still finds them. The iPhone's View all lists every session.
    private func hiddenInProject(_ s: SessionSummary) -> Bool {
        !tabbed && query.isEmpty && store.kind(of: s) == .code && index.isInPinnedProject(s.id)
    }

    /// Recents for the tab: Code, the code sessions outside any project (a project's stay in it);
    /// Chat, the chats; elsewhere both, a project's code sessions left out.
    private var recentList: [SessionSummary] {
        let list = store.recentSessions(limit: 60).filter { s in
            let code = store.kind(of: s) == .code
            switch mode {
            case .code: return code && !index.isInPinnedProject(s.id)
            case .chat: return !code
            case .all: return !(code && index.isInPinnedProject(s.id))
            }
        }
        return Array(list.prefix(12))
    }

    /// "Pinned", as the Claude app: a header that folds, pinned projects (each with its tile),
    /// then pinned sessions on the iPhone, five shown before Show more.
    @ViewBuilder private func pinnedSection(needs: [NeedsRow]) -> some View {
        let sessions = tabbed ? store.pinnedIds.compactMap { store.sessions[$0] }
            .filter { s in !store.archived.contains(s.id) && !needs.contains(where: { $0.id == s.id }) } : []
        let items: [PinnedItem] = index.pinned.map { .project($0) } + sessions.map { .session($0) }
        if !items.isEmpty {
            Button { withAnimation(Motion.standard) { pinnedOpen.toggle() } } label: {
                HStack {
                    Text("Pinned").font(Typo.callout).foregroundStyle(Theme.secondary)
                    Spacer()
                    Image(systemName: pinnedOpen ? "chevron.up" : "chevron.down").font(.scaled(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.secondary)
                }
                .padding(.horizontal, Space.m).padding(.top, Size.sectionTop).padding(.bottom, Space.xs)
                .contentShape(Rectangle())
            }
            .foregroundStyle(Theme.ink)
            .accessibilityAddTraits(.isHeader)
            .accessibilityValue(pinnedOpen ? "expanded" : "collapsed")
            .accessibilityIdentifier("drawer.pinned")
            .drawerRow()
            if pinnedOpen {
                let all = pinnedAll || items.count <= Self.pinnedShown + 1
                ForEach(all ? items : Array(items.prefix(Self.pinnedShown))) { item in
                    switch item {
                    case .project(let p): projectRow(p)
                    case .session(let s): recentRow(s)
                    }
                }
                if items.count > Self.pinnedShown + 1 {
                    Button { withAnimation(Motion.standard) { pinnedAll.toggle() } } label: {
                        Text(pinnedAll ? "Show less" : "Show more").font(Typo.callout).foregroundStyle(Theme.secondary)
                            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight - 8, alignment: .leading)
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("drawer.pinnedMore")
                    .drawerRow()
                }
            }
        }
    }

    /// A pinned project: its tile, its name, a spinner while one of its sessions runs.
    private func projectRow(_ p: HarnessProject) -> some View {
        let running = p.sessionIds.contains { store.running.contains($0) }
        let unread = p.sessionIds.contains { id in store.sessions[id].map(store.hasUnread) ?? false }
        return Button { openProject(p.id) } label: {
            HStack(spacing: Size.rowIconGap) {
                ProjectTile(project: p, size: Size.rowIcon + 4)
                    .frame(width: Size.rowIcon, height: Size.rowIcon)
                Text(p.name).font(Typo.body).lineLimit(1)
                Spacer(minLength: 4)
                // As Claude's: a dot while a thread of the project waits on the person.
                if let n = index.waiting[p.id], n > 0 {
                    WaitBadge(count: n)
                } else if running { RingSpinner(size: 12, color: Theme.brand) }
                else if unread { Circle().fill(Theme.brand).frame(width: 8, height: 8).accessibilityLabel("unread") }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight)
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Project \(p.name)")
        .accessibilityValue([running ? "running" : nil, "pinned"].compactMap { $0 }.joined(separator: ", "))
        .accessibilityIdentifier("drawer.project.\(p.name)")
        .drawerRow()
        .swipeActions(edge: .leading) {
            Button { Task { await index.setPinned(p, false, store: store) } } label: { Label("Unpin", systemImage: "pin.slash") }
                .tint(Theme.brand)
        }
        .contextMenu {
            Button("Open project", systemImage: "tray.full") { openProject(p.id) }
            Button("Unpin", systemImage: "pin.slash") { Task { await index.setPinned(p, false, store: store) } }
        }
    }

    /// The sessions the workspace tree shows (folded folders left out): a project chat among
    /// them takes its threads under it.
    private func treeVisible(needs: [NeedsRow]) -> Set<String> {
        var ids = Set<String>()
        for w in store.workspaces where !collapsed.contains(w.id) {
            for s in store.sessions(in: w, matching: "") where !hiddenInProject(s) { ids.insert(s.id) }
        }
        if !collapsed.contains("") { for s in store.ungroupedSessions(matching: "") where !hiddenInProject(s) { ids.insert(s.id) } }
        return ids.subtracting(needs.map(\.id))
    }

    @State private var nestUnfolded: Set<String> = []
    private static let nestShown = 6

    /// The threads a project chat started, under its row: a line on the left, each with its state.
    @ViewBuilder private func nestedThreads(_ list: [ProjectThreadTree.Thread], key: String, inset: CGFloat) -> some View {
        if !list.isEmpty {
            let all = nestUnfolded.contains(key) || list.count <= Self.nestShown + 1
            ForEach(all ? list : Array(list.prefix(Self.nestShown))) { t in
                let selected = store.current?.catalogRoot == t.id
                Button { open(t.id) } label: {
                    HStack(spacing: Space.s) {
                        Rectangle().fill(Theme.hairline).frame(width: 1.5).frame(maxHeight: .infinity)
                        ThreadStateIcon(state: t.state, size: 13)
                        Text(store.sessions[t.id]?.displayTitle ?? t.title).font(Typo.callout).lineLimit(1)
                            .foregroundStyle(t.state == .done ? Theme.secondary : Theme.ink)
                        Spacer(minLength: 4)
                        Text([t.steps, t.updatedAt.map { Self.age($0) }].compactMap { $0 }.joined(separator: " · "))
                            .font(Typo.caption).foregroundStyle(Theme.tertiary)
                    }
                    .padding(.leading, inset).padding(.trailing, Space.m)
                    .frame(minHeight: Size.rowHeight - 8)
                    .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityLabel("\(t.title), thread of the project chat, \(t.state.title)")
                .accessibilityIdentifier("drawer.thread.\(t.id)")
                .drawerRow()
                .contextMenu { if let s = store.sessions[t.id] { SessionMenu(session: s) } }
            }
            if list.count > Self.nestShown + 1 {
                Button {
                    withAnimation(Motion.standard) { if nestUnfolded.contains(key) { nestUnfolded.remove(key) } else { nestUnfolded.insert(key) } }
                } label: {
                    Text(nestUnfolded.contains(key) ? "Show fewer threads" : "Show \(list.count - Self.nestShown) more threads")
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                        .padding(.leading, inset + Space.l).frame(minHeight: Size.rowHeight - 12, alignment: .leading)
                        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .drawerRow()
            }
        }
    }

    /// A Recents or Pinned row. Recents, as the Claude app: the title only, a dot when unread
    /// and a spinner while running. Pinned sessions keep their kind's icon, in line with the projects.
    private func recentRow(_ s: SessionSummary, icon: Bool = true) -> some View {
        let selected = store.current?.catalogRoot == s.id
        let isRunning = store.running.contains(s.id)
        let isPinned = store.pinned.contains(s.id)
        return Button { open(s.id) } label: {
            HStack(spacing: Size.rowIconGap) {
                if icon {
                    Image(systemName: store.kind(of: s) == .chat ? "bubble.left" : "chevron.left.forwardslash.chevron.right")
                        .font(.scaled(size: Size.rowIcon - 3))
                        .foregroundStyle(Theme.secondary)
                        .frame(width: Size.rowIcon, height: Size.rowIcon)
                }
                Text(s.displayTitle).font(Typo.body).lineLimit(1)
                Spacer(minLength: 4)
                if isRunning { RingSpinner(size: 12, color: Theme.brand) }
                else if store.hasUnread(s) { Circle().fill(Theme.brand).frame(width: 8, height: 8).accessibilityLabel("unread") }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight)
            .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityValue([isRunning ? "running" : nil, isPinned ? "pinned" : nil, store.hasUnread(s) ? "unread" : nil]
            .compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint("Swipe right to pin, left to archive")
        .drawerRow()
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { Task { await store.archive(s.id) } } label: { Label("Archive", systemImage: "archivebox") }
                .tint(Theme.secondary)
        }
        .swipeActions(edge: .leading) {
            Button { Task { await store.setPinned(s.id, !isPinned) } } label: {
                Label(isPinned ? "Unpin" : "Pin", systemImage: isPinned ? "pin.slash" : "pin")
            }
            .tint(Theme.brand)
        }
        .contextMenu { SessionMenu(session: s) }
    }

    private func loadEnvironments() async {
        #if DEBUG
        if Demo.isOn { environments = Demo.environments; return }
        #endif
        // Without Runners & environments every workspace is on the server: no place to label.
        guard FeatureAvailability.shared.offers(.runners) else { environments = []; return }
        if let list = try? await HarnessEnvironments.places(store.rpc) { environments = list }
    }

    /// A workspace folder: tap to fold its sessions away. After the name, where
    /// it runs, as Claude's sidebar: a cloud for the harness server, "· ~/parent"
    /// and a laptop for a folder on a Mac, "· user@host" and a terminal for SSH.
    private func folder(_ id: String, _ title: String, current: Bool) -> some View {
        let w = store.workspaces.first { $0.id == id }
        let place = w.map { WorkspacePlace.of(path: $0.path, title: $0.title, environments: environments, localHarness: false) }
        return Button {
            withAnimation(Motion.standard) { if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) } }
        } label: {
            HStack(spacing: 6) {
                Text(place?.title ?? title).font(Typo.bodyStrong).lineLimit(1).layoutPriority(1)
                    .foregroundStyle(current ? Theme.brand : Theme.ink)
                if let d = place?.detail {
                    Text("· " + d).font(Typo.body).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.head)
                }
                if let icon = place.flatMap(\.icon) {
                    Image(systemName: icon).font(.scaled(size: 12)).foregroundStyle(Theme.tertiary)
                }
                Image(systemName: collapsed.contains(id) ? "chevron.right" : "chevron.down")
                    .font(.scaled(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight - 4).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Workspace \(title)")
        .accessibilityValue(collapsed.contains(id) ? "collapsed" : "expanded")
        .accessibilityIdentifier("drawer.folder.\(title)")
        .drawerRow()
    }

    /// A session under its folder: indented to the folder title, age and pin on the right.
    private func sessionRow(_ s: SessionSummary) -> some View {
        let selected = store.current?.catalogRoot == s.id
        let isRunning = store.running.contains(s.id)
        let isPinned = store.pinned.contains(s.id)
        return Button { open(s.id) } label: {
            HStack(spacing: Space.s) {
                Text(s.displayTitle).font(Typo.body).lineLimit(1)
                Spacer(minLength: 4)
                if isRunning { RingSpinner(size: 12, color: Theme.brand) }
                if let d = s.updatedAt { Text(Self.age(d)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                if isPinned { Image(systemName: "pin.fill").font(.scaled(size: 11)).foregroundStyle(Theme.tertiary) }
            }
            .padding(.leading, Space.m + Size.rowIcon + Size.rowIconGap).padding(.trailing, Space.m)
            .frame(minHeight: Size.rowHeight - 4)
            .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityValue([isRunning ? "running" : nil, isPinned ? "pinned" : nil].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint("Swipe right to pin, left to archive")
        .drawerRow()
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { Task { await store.archive(s.id) } } label: { Label("Archive", systemImage: "archivebox") }
                .tint(Theme.secondary)
        }
        .swipeActions(edge: .leading) {
            Button { Task { await store.setPinned(s.id, !isPinned) } } label: {
                Label(isPinned ? "Unpin" : "Pin", systemImage: isPinned ? "pin.slash" : "pin")
            }
            .tint(Theme.brand)
        }
        .contextMenu { SessionMenu(session: s) }
    }

    struct NeedsRow: Identifiable { var session: SessionSummary; var request: PendingRequest; var id: String { session.id } }

    private var needsYou: [NeedsRow] {
        var seen = Set<String>()
        return store.pending.compactMap { p in
            guard !seen.contains(p.sessionId) else { return nil }
            seen.insert(p.sessionId)
            let s = store.sessions[p.sessionId] ?? SessionSummary(["sessionId": .string(p.sessionId)])!
            return NeedsRow(session: s, request: p)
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
        case .missions: show(.missions)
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

    /// The harness's own pages (Sparks, Automations, plugins, connectors, the web's panels),
    /// Workspaces, Jobs and Archived: rows under More after Recents, as the Claude app lists them.
    @ViewBuilder private var moreSection: some View {
        header("More")
        let rows = arranged
        ForEach(rows.nav) { e in navEntry(e) { open(e) } }
        ForEach(rows.more) { e in
            navEntry(e, prefix: "drawer.more") { open(e) }
        }
        #if os(iOS)
        if SidebarMore.shared.active {
            actionRow("Customize sidebar…", id: "customizeSidebar", icon: "slider.horizontal.3") { customizing = true }
        }
        #endif
        actionRow("Workspaces", id: "workspaces", icon: "folder") { show(.workspaces) }
        actionRow("Jobs", id: "jobs", icon: "terminal", detail: runningJobs) { show(.jobs) }
        actionRow("Archived", id: "archived", icon: "archivebox", detail: store.archived.isEmpty ? nil : "\(store.archived.count)") { show(.archived) }
        actionRow("Browse other plugins", id: "browsePlugins", icon: "puzzlepiece.extension") { show(.plugins) }
        actionRow("Create your plugin", id: "createPlugin", icon: "plus") { Task { await store.startPluginSession() }; newSessionClose() }
    }

    /// A row of the More section: an icon in the nav column, a title, an optional count.
    private func actionRow(_ title: String, id: String, icon: String, detail: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Size.rowIconGap) {
                // A fixed column, so wide symbols (folder, terminal) keep the titles in line.
                Image(systemName: icon).font(.scaled(size: Size.rowIcon - 2)).frame(width: Size.rowIcon)
                    .accessibilityHidden(true)
                Text(title).font(Typo.body)
                Spacer()
                if let detail { Text(detail).font(Typo.callout).foregroundStyle(Theme.tertiary) }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight).contentShape(Rectangle())
        }
        .accessibilityElement(children: .combine)
        .foregroundStyle(Theme.ink)
        .accessibilityIdentifier("drawer.more.\(id)")
        .drawerRow()
    }

    /// "More": the web's two plugin actions, then the pages the web keeps elsewhere.
    private var moreRow: some View {
        Menu {
            Section {
                Button("Browse other plugins", systemImage: "puzzlepiece.extension") { show(.plugins) }
                Button("Create your plugin", systemImage: "plus") { Task { await store.startPluginSession() }; newSessionClose() }
            }
            // The web's own More rows (Shortcut Extensions since the sidebar trim).
            let more = arranged.more
            if !more.isEmpty {
                Section {
                    ForEach(more) { e in
                        Button(e.title, systemImage: e.icon) { open(e) }
                            .accessibilityIdentifier("drawer.more.\(e.identifier)")
                    }
                }
            }
            Section {
                Button("Workspaces", systemImage: "folder") { show(.workspaces) }
                Button(runningJobs.map { "Jobs (\($0))" } ?? "Jobs", systemImage: "terminal") { show(.jobs) }
                Button(store.archived.isEmpty ? "Archived" : "Archived (\(store.archived.count))", systemImage: "archivebox") { show(.archived) }
            }
            #if os(iOS)
            if SidebarMore.shared.active {
                Section {
                    Button("Customize sidebar…", systemImage: "slider.horizontal.3") { customizing = true }
                        .accessibilityIdentifier("drawer.more.customizeSidebar")
                }
            }
            #endif
        } label: {
            HStack(spacing: Size.rowIconGap) {
                Image(systemName: "square.grid.2x2").font(.scaled(size: Size.rowIcon - 2)).frame(minWidth: Size.rowIcon)
                Text("More").font(Typo.body)
                Spacer()
                if let runningJobs { Text(runningJobs).font(Typo.callout).foregroundStyle(Theme.tertiary) }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityIdentifier("drawer.more")
        .drawerRow()
    }

    private var runningJobs: String? {
        // Subagents count under their parent's overview, not here.
        let n = store.running.filter { store.sessions[$0]?.isChild != true }.count
        return n > 0 ? "\(n) running" : nil
    }

    @State private var hits: [SearchHit] = []
    @State private var searching = false

    private func matches(_ s: SessionSummary) -> Bool {
        query.isEmpty || s.displayTitle.localizedCaseInsensitiveContains(query)
    }

    /// Server hits for sessions whose title did not already match, with the matching snippet.
    @ViewBuilder private var searchSection: some View {
        let shown = Set(store.sessions.values.filter { matches($0) && !$0.blank }.map(\.id))
        let extra = hits.filter { !shown.contains($0.id) }
        if searching || !extra.isEmpty { header(searching && extra.isEmpty ? "Searching…" : "In conversations") }
        ForEach(extra) { h in
            let s = store.sessions[h.id] ?? SessionSummary(["sessionId": .string(h.id)])!
            Button { open(h.id) } label: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(s.displayTitle).font(Typo.content).lineLimit(1)
                    Text(h.snippet).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(2)
                }
                .padding(.horizontal, Space.m).padding(.vertical, Space.s).frame(maxWidth: .infinity, minHeight: Size.rowHeight, alignment: .leading)
                .contentShape(Rectangle())
            }
            .foregroundStyle(Theme.ink)
            .drawerRow()
        }
        if !searching && query.count >= 2 && extra.isEmpty && shown.isEmpty {
            Text("No sessions match \u{201C}\(query)\u{201D}").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                .padding(.horizontal, 10).padding(.top, 16).drawerRow()
        }
    }

    private func runSearch() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard q.count >= 2 else { hits = []; return }
        searching = true
        // Debounce typing; a new query cancels this task.
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        let found = (try? await store.search(q)) ?? []
        guard !Task.isCancelled else { return }
        hits = found
        searching = false
    }


    private func navEntry(_ e: NavEntry, prefix: String = "drawer", action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Size.rowIconGap) {
                NavIcon(entry: e, size: Size.rowIcon - 2).frame(minWidth: Size.rowIcon)
                    .accessibilityHidden(true)
                Text(e.title).font(Typo.body)
                Spacer()
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight).contentShape(Rectangle())
        }
        .accessibilityElement(children: .combine)
        .foregroundStyle(Theme.ink)
        // On the button itself, before the list-row modifiers, so UI tests hit the button.
        .accessibilityIdentifier("\(prefix).\(e.identifier)")
        .drawerRow()
    }

    #if os(iOS)
    /// A tab of the side menu (iPad sidebar, phone and Duo drawer): its icon and name, highlighted while on screen.
    private func tabRow(_ t: PhoneTab) -> some View {
        let selected = padTab == t
        return Button { selectTab(t) } label: {
            HStack(spacing: Size.rowIconGap) {
                Image(systemName: t.icon).font(.scaled(size: Size.rowIcon - 2)).frame(width: Size.rowIcon)
                Text(t.title).font(selected ? Typo.bodyStrong : Typo.body)
                Spacer()
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight)
            .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel(t.title)
        .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
        .accessibilityIdentifier("sidebar.tab.\(t.rawValue)")
        .drawerRow()
    }
    #endif

    private func nav(_ icon: String, _ title: String, trailing: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Size.rowIconGap) {
                Image(systemName: icon).font(.scaled(size: Size.rowIcon - 2)).frame(minWidth: Size.rowIcon)
                Text(title).font(Typo.body)
                Spacer()
                if let trailing { Text(trailing).font(Typo.callout).foregroundStyle(Theme.tertiary) }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .drawerRow()
    }

    private func header(_ t: String) -> some View {
        Text(t).font(Typo.callout).foregroundStyle(Theme.secondary)
            .padding(.horizontal, Space.m).padding(.top, Size.sectionTop).padding(.bottom, Space.xs)
            .accessibilityAddTraits(.isHeader)
            .drawerRow()
    }

    private func row(_ s: SessionSummary, highlighted: Bool, badge: String?, dot: Color?) -> some View {
        Button { open(s.id) } label: {
            HStack(spacing: Size.rowIconGap) {
                // Every row has its icon in the nav column, so titles line up;
                // a running session shows the spinner there instead.
                Group {
                    if let dot, badge == nil { RingSpinner(size: Size.rowIcon - 4, color: dot) }
                    else if let dot { Image(systemName: "exclamationmark.bubble").foregroundStyle(dot) }
                    else { Image(systemName: store.pinned.contains(s.id) ? "pin" : "bubble.left") }
                }
                .font(.scaled(size: Size.rowIcon - 2))
                .frame(width: Size.rowIcon, height: Size.rowIcon)
                Text(s.displayTitle).font(Typo.body).lineLimit(1)
                Spacer(minLength: 4)
                if let badge { DSBadge(text: badge, tone: .warn) }
                else if let d = s.updatedAt { Text(Self.age(d)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
            .padding(.horizontal, Space.m).frame(minHeight: Size.rowHeight)
            .background(highlighted ? (badge != nil ? Theme.warnTint : Theme.selected) : .clear,
                        in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityValue([badge.map { "needs you: \($0)" }, store.running.contains(s.id) ? "running" : nil,
                             store.pinned.contains(s.id) ? "pinned" : nil].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint("Swipe right to pin, left to archive")
        .drawerRow()
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { Task { await store.archive(s.id) } } label: { Label("Archive", systemImage: "archivebox") }
                .tint(Theme.secondary)
        }
        .swipeActions(edge: .leading) {
            let isPinned = store.pinned.contains(s.id)
            Button { Task { await store.setPinned(s.id, !isPinned) } } label: {
                Label(isPinned ? "Unpin" : "Pin", systemImage: isPinned ? "pin.slash" : "pin")
            }
            .tint(Theme.brand)
        }
        .contextMenu { SessionMenu(session: s) }
    }

    /// "34min", "5h", "3d": the compact age the web sidebar shows.
    static func age(_ d: Date, now: Date = .now) -> String {
        let s = max(0, now.timeIntervalSince(d))
        if s < 60 { return "now" }
        if s < 3600 { return "\(Int(s / 60))min" }
        if s < 86400 { return "\(Int(s / 3600))h" }
        return "\(Int(s / 86400))d"
    }

    /// The footer, as the Claude app's menu: Settings, the Search field, and New session.
    private var footer: some View {
        HStack(spacing: Space.s) {
            Button { show(.settings) } label: {
                Image(systemName: "gearshape").font(.scaled(size: 19))
                    .frame(width: Size.drawerFooterButton, height: Size.drawerFooterButton)
                    .background(Theme.sunken, in: Circle())
                    .contentShape(Circle())
            }
            .foregroundStyle(Theme.ink)
            .accessibilityLabel("Settings")
            .accessibilityValue(store.account.map { "\($0.name)\($0.isAdmin ? ", admin" : "")" } ?? displayName)
            .accessibilityHint("On \(Config.baseURL.host() ?? "the server")")
            .accessibilityIdentifier("drawer.account")
            // Search, as the Claude app's menu: typing filters the lists above.
            HStack(spacing: Space.s) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
                TextField("Search", text: $query).font(Typo.body)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .focused($searchFocused)
                    .submitLabel(.search)
                    .accessibilityIdentifier("drawer.search")
                if !query.isEmpty {
                    Button { query = ""; searchFocused = false } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.tertiary) }
                        .accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, Space.l)
            .frame(height: Size.drawerFooterButton)
            .background(Theme.sunken, in: Capsule())
            Button(action: newSession) {
                Image(systemName: "square.and.pencil").font(.scaled(size: 19, weight: .medium))
                    .frame(width: Size.drawerFooterButton, height: Size.drawerFooterButton)
                    .foregroundStyle(Theme.bg)
                    .background(Theme.ink, in: Circle())
                    .contentShape(Circle())
            }
            .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
            .accessibilityLabel(mode == .chat ? "New chat" : "New session")
            .accessibilityIdentifier("drawer.newSession")
        }
        .padding(.horizontal, Space.l).padding(.bottom, Space.s)
        .frame(height: Size.drawerFooterHeight, alignment: .bottom)
        // Rows fade out over the top third, then the band is solid under the buttons.
        .background {
            VStack(spacing: 0) {
                LinearGradient(colors: [Theme.drawerScrim.opacity(0), Theme.drawerScrim], startPoint: .top, endPoint: .bottom)
                    .frame(height: Size.drawerFooterHeight / 3)
                Theme.drawerScrim
            }
            .ignoresSafeArea(edges: .bottom)
            .allowsHitTesting(false)
        }
    }

    private var displayName: String {
        UserDefaults.standard.string(forKey: "displayName")
            ?? (store.home.map { ($0 as NSString).lastPathComponent }.flatMap { $0.isEmpty ? nil : $0.capitalized } ?? "Vertex")
    }
}

/// The actions shared by drawer rows and the chat title.
struct SessionMenu: View {
    var session: SessionSummary
    var onArchive: (() -> Void)?
    @Environment(HarnessStore.self) private var store

    var body: some View {
        let pinned = store.pinned.contains(session.id)
        Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") {
            Task { await store.setPinned(session.id, !pinned) }
        }
        Button("Fork", systemImage: "arrow.triangle.branch") { Task { await store.fork(session.id) } }
        Button("Copy Session ID", systemImage: "number") { UIPasteboard.general.string = session.id }
        if store.archived.contains(session.id) {
            Button("Unarchive", systemImage: "tray.and.arrow.up") { Task { await store.unarchive(session.id) } }
        } else {
            Button("Archive", systemImage: "archivebox") {
                Task { await store.archive(session.id); onArchive?() }
            }
        }
    }
}

extension View {
    /// Plain list rows that look like the original stacked drawer.
    func drawerRow() -> some View {
        #if os(iOS)
        // The iPad pointer highlights the row it is over.
        hoverEffect(.highlight)
            .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        #else
        listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        #endif
    }
}
