import AuthenticationServices
import SwiftUI
import WebKit

// Native pages for the web sidebar entries the host's plugins add. The web
// keeps these pages in client state, not in a URL, so a web view could not
// open them directly; these screens read the same server data.

// MARK: Connectors (mcp-connectors plugin)

struct ConnectorsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var connectors: [Connector] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var busy: Set<String> = []
    @State private var editing: ConnectorDraft?
    @State private var deleting: Connector?
    #if os(iOS)
    /// The pushed page: a connector's page, the marketplace, its marketplaces.
    @State private var route: ConnectorRoute?
    /// The built-in marketplace's first group, shown under your connectors as the web's list.
    @State private var picks: (title: String, items: [ConnectorMarketItem])?
    #endif

    private static let base = "api/mcp-connectors"

    /// Pushed from Settings: no stack or Done of its own.
    var embedded = false
    #if os(macOS)
    var pluginTab = false
    #endif

    var body: some View {
        MaybeNavigationStack(embedded: embedded) {
            PageList {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger) }
                    if loaded && connectors.isEmpty && error == nil {
                        EmptyState("No connectors yet.", systemImage: "powerplug",
                                               description: Text("Add one from the marketplace or with its server URL, to give sessions its tools."))
                            .listRowBackground(Color.clear)
                    }
                    Section {
                        ForEach(connectors) { c in
                            row(c)
                                // In Settings, a card per server like the other panes' grouped rows.
                                .modifier(MacCardIf(on: embedded))
                                .contentShape(Rectangle())
                                .swipeActions(edge: .trailing) {
                                    Button("Delete", role: .destructive) { deleting = c }
                                    Button("Edit") { editing = ConnectorDraft(c.raw) }.tint(Theme.brand)
                                }
                                .contextMenu {
                                    #if os(iOS)
                                    Button("Tools and permissions", systemImage: "list.bullet") { route = .detail(c.id) }
                                    #endif
                                    Button("Edit", systemImage: "pencil") { editing = ConnectorDraft(c.raw) }
                                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = c }
                                }
                        }
                    } header: {
                        if embedded {
                            #if os(macOS)
                            if pluginTab {
                                HStack {
                                    Text("MCP servers").font(Typo.bodyStrong)
                                    Spacer()
                                    Button { editing = .custom() } label: { Label("Add server", systemImage: "plus") }
                                        .buttonStyle(.dsPrimary).accessibilityIdentifier("connectors.add")
                                }
                            }
                            #endif
                            Text("Register Model Context Protocol servers. Enabled servers expose their tools to every agent session as mcp__<name>__<tool>.")
                                .textCase(nil)
                        }
                    } footer: {
                        if !connectors.isEmpty { Text("Saving a connector restarts it immediately; disabling or deleting stops it.") }
                    }
                    #if os(iOS)
                    marketPicks
                    #endif
                }
                .dsRows()
            }
            .dsGroupedList()
            .overlay { if !loaded { ProgressView() } }
            .refreshable { await load() }
            .navigationTitle(embedded ? "MCP connectors" : "Connectors").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !embedded { DoneToolbarItem() }
                #if os(macOS)
                // The Mac page has its own header; the Settings pane keeps the toolbar button.
                if embedded && !pluginTab {
                    ToolbarItem(placement: .primaryAction) {
                        Button { editing = .custom() } label: { Image(systemName: "plus") }
                            .accessibilityLabel("Add server").accessibilityIdentifier("connectors.add")
                    }
                }
                #endif
            }
            #if os(iOS)
            .pageActions(refresh: { await load() }) {
                Menu {
                    Button("Browse marketplace", systemImage: "square.grid.2x2") { route = .market }
                    Button("Add marketplace", systemImage: "building.columns") { route = .marketplaces(adding: true) }
                    Button("Manage marketplaces", systemImage: "list.bullet") { route = .marketplaces(adding: false) }
                } label: { Image(systemName: "square.grid.2x2") }
                    .accessibilityLabel("Connectors marketplace").accessibilityIdentifier("connectors.market")
                Button { editing = .custom() } label: { Image(systemName: "plus") }
                    .accessibilityLabel("Add custom connector").accessibilityIdentifier("connectors.add")
            }
            .connectorDestinations($route)
            #endif
            #if os(macOS)
            .macPageHeader("Connectors", subtitle: "MCP servers the agent can use.", onlyInPage: true) {
                Button { editing = .custom() } label: { Label("Add server", systemImage: "plus") }
                    .buttonStyle(.dsPrimary).accessibilityIdentifier("connectors.add")
            }
            #endif
            .connectorEditing($editing, taken: connectors, saved: { _ in await load() }, failed: { error = $0 })
            .confirmationDialog("Delete \(deleting?.displayTitle ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { c in
                Button("Delete", role: .destructive) { Task { await delete(c) } }
            } message: { _ in Text("Deleting stops the server, removes its tools from every session, and deletes its sign-in and keys.") }
            .task {
                // The web polls every 3 s while the page is open, so states (connecting, ready, error) stay current.
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(3))
                }
            }
            #if os(iOS)
            .task { await loadPicks() }
            #endif
        }
    }

    private func row(_ c: Connector) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            #if os(iOS)
            // The name opens the connector's page (status, tools, permissions); the switch turns it on or off.
            HStack(spacing: Space.m) {
                Button { route = .detail(c.id) } label: {
                    HStack(spacing: Space.m) {
                        ConnectorIcon(icon: c.icon, title: c.displayTitle)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(c.displayTitle).font(.scaled(size: 17, weight: .medium)).lineLimit(1)
                                badge(c)
                            }
                            Text(c.subtitle).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(c.displayTitle), \(c.stateLabel?.text ?? "Off")")
                .accessibilityHint("Shows its tools and permissions")
                .accessibilityIdentifier("connector.open.\(c.id)")
                Toggle(isOn: Binding(get: { c.enabled }, set: { on in Task { await toggle(c, on) } })) { EmptyView() }
                    .accessibilityLabel("Turn \(c.displayTitle) on").fixedSize()
                    .disabled(busy.contains(c.id))
            }
            #else
            Toggle(isOn: Binding(get: { c.enabled }, set: { on in Task { await toggle(c, on) } })) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(c.displayTitle).font(.scaled(size: 17, weight: .medium))
                        badge(c)
                    }
                    Text(c.target).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                }
            }
            .disabled(busy.contains(c.id))
            #endif
            // Without a sign-in the server's error only repeats the line below.
            if let e = c.error, c.state == "error", !c.needsAuthorization {
                Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(3)
            }
            if c.retrying && c.attempts > 0 {
                Text("Retrying (attempt \(c.attempts))").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            if let status = c.oauthStatus {
                Text(status).font(Typo.caption).foregroundStyle(c.oauthConnected ? Theme.secondary : Theme.warnText)
                    .accessibilityIdentifier("connector.oauth.\(c.id)")
            }
            // The web card's actions: Authorize / Reconnect / Disconnect for OAuth; Retry for a failed server.
            HStack(spacing: Space.l) {
                if c.oauth && c.enabled {
                    Button(c.oauthConnected ? "Reconnect" : "Authorize") { Task { await authorize(c) } }
                        .disabled(busy.contains(c.id))
                        .accessibilityIdentifier(c.oauthConnected ? "connector.reconnect.\(c.id)" : "connector.authorize.\(c.id)")
                    if c.oauthConnected {
                        Button("Disconnect") { Task { await disconnect(c) } }
                            .disabled(busy.contains(c.id))
                            .accessibilityIdentifier("connector.disconnect.\(c.id)")
                    }
                } else if c.enabled && c.state == "error" {
                    Button(busy.contains(c.id) ? "Retrying…" : "Retry") { Task { await retry(c) } }
                        .disabled(busy.contains(c.id))
                        .accessibilityIdentifier("connector.retry.\(c.id)")
                }
                Spacer(minLength: 0)
                Menu {
                    #if os(iOS)
                    Button("Tools and permissions", systemImage: "list.bullet") { route = .detail(c.id) }
                    if c.enabled {
                        Button("Refresh tools list", systemImage: "arrow.triangle.2.circlepath") { Task { await refresh(c) } }
                    }
                    #endif
                    Button("Edit", systemImage: "pencil") { editing = ConnectorDraft(c.raw) }
                    if c.enabled && c.state == "error" {
                        Button("Retry", systemImage: "arrow.clockwise") { Task { await retry(c) } }
                    }
                    if c.oauth && c.oauthConnected {
                        Button("Disconnect", systemImage: "bolt.horizontal.circle") { Task { await disconnect(c) } }
                    }
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = c }
                } label: {
                    Image(systemName: "ellipsis").font(.scaled(size: 17, weight: .semibold)).foregroundStyle(Theme.secondary)
                        .frame(width: 36, height: 28).contentShape(Rectangle())
                }
                .menuStyle(.button).buttonStyle(.borderless)
                .accessibilityLabel("More for \(c.displayTitle)")
                .accessibilityIdentifier("connector.menu.\(c.id)")
            }
            .font(Typo.calloutStrong).foregroundStyle(Theme.brand)
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("connector.\(c.id)")
    }

    @ViewBuilder private func badge(_ c: Connector) -> some View {
        if let s = c.stateLabel { DSBadge(text: s.text, tone: s.tone) }
    }

    #if os(iOS)
    /// A few connectors from the built-in marketplace, as the web's list shows under yours.
    @ViewBuilder private var marketPicks: some View {
        if let picks, !picks.items.isEmpty {
            Section {
                ForEach(picks.items) { item in
                    ConnectorMarketRow(item: item, added: connectors.contains { $0.matches(item) }) {
                        editing = ConnectorDraft(item: item, taken: connectors)
                    }
                }
            } header: {
                HStack {
                    Text(picks.title)
                    Spacer()
                    Button("Show all") { route = .market }
                        .font(Typo.footnoteStrong).foregroundStyle(Theme.brand).textCase(nil)
                        .accessibilityIdentifier("connectors.market.all")
                }
            }
        }
    }

    private func loadPicks() async {
        guard let markets = try? await ConnectorAPI.marketplaces(store.rpc) else { return }
        guard let m = markets.first(where: { $0.builtin && !$0.items.isEmpty }) ?? markets.first(where: { !$0.items.isEmpty }) else { return }
        let ids = m.groups.first?.items ?? m.items.map(\.itemId)
        picks = (m.groups.first?.title ?? "Browse marketplace", Array(ids.compactMap(m.item).prefix(6)))
    }
    #endif

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            connectors = Demo.connectors.compactMap(Connector.init); loaded = true
            if UserDefaults.standard.bool(forKey: "HarnessDemoEditConnector"), editing == nil, let c = connectors.first { editing = ConnectorDraft(c.raw) }
            #if os(iOS)
            openDemoPage()
            #endif
            return
        }
        #endif
        do {
            connectors = try await ConnectorAPI.list(store.rpc)
            error = nil
        } catch let e {
            // No MCP connectors plugin (any more): its pages and entries go away.
            if !FeatureAvailability.shared.note(e, for: .connectors) { error = e.localizedDescription }
        }
        loaded = true
    }

    #if DEBUG && os(iOS)
    @State private var demoPageOpened = false
    /// `-HarnessDemoConnectorPage`: open the page it names once.
    private func openDemoPage() {
        guard !demoPageOpened, let page = Demo.connectorPage else { return }
        demoPageOpened = true
        switch page {
        case "detail": route = .detail(connectors.first?.id ?? "github")
        case "market", "registry": route = .market
        case "marketplaces": route = .marketplaces(adding: false)
        case "add":
            var d = ConnectorDraft.custom()
            d.url = "https://mcp.example.com/mcp"
            d.apply(ConnectorDetection(Demo.connectorDetection), taken: connectors)
            editing = d
        default: break
        }
    }
    #endif

    private func toggle(_ c: Connector, _ on: Bool) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        busy.insert(c.id)
        defer { busy.remove(c.id) }
        do {
            _ = try await ConnectorAPI.toggle(store.rpc, c.id, on)
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func delete(_ c: Connector) async {
        #if DEBUG
        if Demo.isOn { connectors.removeAll { $0.id == c.id }; return }
        #endif
        do {
            try await ConnectorAPI.delete(store.rpc, c.id)
            await load()
        } catch let e { error = e.localizedDescription }
    }

    /// Restart a failed server: saving a connector restarts it, with its masked
    /// secrets sent back unchanged (they keep their stored values).
    private func retry(_ c: Connector) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        busy.insert(c.id)
        defer { busy.remove(c.id) }
        do {
            _ = try await store.rpc.http("POST", "\(Self.base)/connectors/update", query: ["id": c.id], json: ConnectorDraft(c.raw).payload)
            await load()
        } catch let e { error = "Could not restart \(c.displayTitle): \(e.localizedDescription)" }
    }

    /// Read the server's tools again, with their hints.
    private func refresh(_ c: Connector) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        busy.insert(c.id)
        defer { busy.remove(c.id) }
        do {
            _ = try await ConnectorAPI.refresh(store.rpc, c.id)
            await load()
        } catch let e { error = "Could not refresh \(c.displayTitle): \(e.localizedDescription)" }
    }

    private func disconnect(_ c: Connector) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            _ = try await ConnectorAPI.disconnect(store.rpc, c.id)
            await load()
        } catch let e { error = e.localizedDescription }
    }

    /// Sign in (`ConnectorAPI.signIn`), then watch the list until it shows as authorized.
    private func authorize(_ c: Connector) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        busy.insert(c.id)
        defer { busy.remove(c.id) }
        error = nil
        if let failure = await ConnectorAPI.signIn(c, rpc: store.rpc, webAuth: webAuth) {
            error = failure
            if failure.hasPrefix("Could not start") { return }
        }
        await watchAuthorization(c.id)
    }

    /// After the sign-in page closes: look every 2 s for a minute, until it is authorized.
    private func watchAuthorization(_ id: String) async {
        for _ in 0..<30 {
            await load()
            if connectors.first(where: { $0.id == id })?.oauthConnected == true { return }
            try? await Task.sleep(for: .seconds(2))
        }
    }
}

// MARK: Automation tasks (schedule plugin)

struct AutomationView: View {
    var onOpen: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var tasks: [ScheduleTask] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var filter = "all"
    @State private var query = ""

    private var shown: [ScheduleTask] {
        tasks.filter { t in
            (filter == "all" || (filter == "enabled") == t.active)
                && (query.isEmpty || t.title.localizedCaseInsensitiveContains(query) || t.prompt.localizedCaseInsensitiveContains(query))
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger) }
                    if loaded && shown.isEmpty && error == nil {
                        EmptyState("No automation tasks", systemImage: "clock",
                                               description: Text("Ask the agent in a session to run something on a schedule."))
                            .listRowBackground(Color.clear)
                    }
                    ForEach(shown) { t in
                        NavigationLink { ScheduleDetail(task: t, onOpen: onOpen, onDeleted: { Task { await load() } }).macBackHeader("Reminders", t.title) } label: { row(t) }
                            .accessibilityIdentifier("schedule.\(t.id)")
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .safeAreaInset(edge: .top) {
                Segmented(options: [("all", "All"), ("enabled", "Enabled"), ("inactive", "Inactive")], selection: $filter)
                    .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
            }
            .searchable(text: $query)
            .overlay { if !loaded { ProgressView() } }
            .refreshable { await load() }
            .navigationTitle("Automation tasks").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
            .task { await load() }
        }
    }

    private func row(_ t: ScheduleTask) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Text(t.title).font(.scaled(size: 17, weight: .medium)).lineLimit(1)
                if !t.active { DSBadge(text: "Inactive", tone: .neutral) }
            }
            Text(t.rule).font(Typo.footnote).foregroundStyle(Theme.secondary)
            if t.active, let next = t.nextRun {
                Text("Next \(next, format: .relative(presentation: .named))").font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
        }
        .padding(.vertical, 2)
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { tasks = Demo.schedules.compactMap(ScheduleTask.init); loaded = true; return }
        #endif
        do {
            let v = try await store.rpc.call("schedule/catalog")
            tasks = (v.array ?? v["records"]?.array ?? []).compactMap(ScheduleTask.init)
                .sorted { ($0.nextRun ?? .distantFuture) < ($1.nextRun ?? .distantFuture) }
            error = nil
        } catch let e { error = e.localizedDescription }
        loaded = true
    }
}

struct ScheduleDetail: View {
    var task: ScheduleTask
    var onOpen: (String) -> Void
    var onDeleted: () -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var records: [(at: Date, id: String)] = []
    @State private var confirmDelete = false
    @State private var error: String?

    var body: some View {
        List {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger) }
                Section("Rule") {
                    LabeledContent("Runs", value: task.rule)
                    if task.active, let next = task.nextRun {
                        LabeledContent("Next run") { Text(next, format: .dateTime.weekday().day().month().hour().minute()) }
                    }
                    LabeledContent("Status", value: task.active ? "Enabled" : "Inactive")
                }
                Section("Instruction") {
                    Text(task.prompt.isEmpty ? "None" : task.prompt).font(Typo.body).textSelection(.enabled)
                }
                Section("Records") {
                    if records.isEmpty { Text("No runs yet").foregroundStyle(Theme.secondary) }
                    ForEach(records, id: \.id) { r in
                        Text(r.at, format: .dateTime.weekday().day().month().hour().minute())
                    }
                }
                Section {
                    if let sid = task.sessionId {
                        Button("Open session", systemImage: "bubble.left") { onOpen(sid) }
                    }
                    Button("Delete task", systemImage: "trash", role: .destructive) { confirmDelete = true }
                } footer: {
                    Text("Edit the name, instruction or time in the web app, or ask the agent in its session.")
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(task.title).navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Delete \u{201C}\(task.title)\u{201D}?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await delete() } }
        } message: { Text("It will not run again.") }
        .task { await loadHistory() }
    }

    private func loadHistory() async {
        guard !Demo.isOn else { return }
        let req: [String: JSONValue] = ["id": .string(task.id), "limit": 20]
        guard let v = try? await store.rpc.call("schedule/history", ["request": .object(req)]) else { return }
        records = (v["records"]?.array ?? []).compactMap { r in
            Dates.parse(r["deliveredAt"]).map { ($0, r["messageId"]?.string ?? UUID().uuidString) }
        }
    }

    private func delete() async {
        do {
            // dsh 0.2.2-rc.5 and later have no `schedule/delete`: a delete is a `schedule/edit` action.
            if let refusal = ScheduleTask.deleteRefusal(try await store.rpc.call("schedule/edit", task.deleteRequest)) {
                error = refusal
                return
            }
            onDeleted()
            dismiss()
        } catch let e { error = e.localizedDescription }
    }
}

// MARK: Plugins page

/// The web Plugins page: built-in settings cards, experimental plugins, installed plugins.
struct PluginsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var page: PluginsPage?
    @State private var settings = HarnessSettings()
    @State private var manageable = true
    #if DEBUG && os(macOS)
    @State private var tab = UserDefaults.standard.string(forKey: "VertexSnapshotPluginTab") ?? "installed"
    #else
    @State private var tab = "installed"
    #endif
    #if os(macOS)
    @State private var setupOpen = false
    #endif
    @State private var error: String?
    @State private var notice: String?
    @State private var busy: Set<String> = []
    /// Bumped when the plugin indexes change: Discover reads them again.
    @State private var indexRevision = 0

    /// Pushed from Settings: no stack or Done of its own.
    var embedded = false

    #if os(macOS)
    @State private var modules: Set<String> = []
    @State private var adding = false
    @State private var refreshing = false
    @State private var refreshID = UUID()
    private var tabs: [(String, String)] { page?.tabs(activeModules: modules) ?? [] }

    var body: some View {
        MaybeNavigationStack(embedded: embedded) {
            VStack(spacing: 0) {
                if !embedded {
                    MacPageHeader(title: "Plugins", subtitle: "Install, enable, and configure plugins", search: nil,
                                  actions: { pluginActions }, help: "Plugins run with your account’s access on the server.")
                }
                if tabs.count > 1 || embedded {
                    HStack {
                        if tabs.count > 1 { Segmented(options: tabs, selection: $tab) }
                        if embedded { Spacer(minLength: 0); pluginActions }
                    }.macPageRail().padding(.top, 8).padding(.bottom, 16)
                }
                if let error { Text(error).foregroundStyle(Theme.danger).macPageRail() }
                if let notice { Label(notice, systemImage: "info.circle").foregroundStyle(Theme.warnText).macPageRail() }
                if !manageable {
                    Text("Plugins cannot be installed or switched on this server.").foregroundStyle(Theme.secondary).macPageRail()
                }
                if let page {
                    tabContent(page).id(refreshID)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.bg)
            .sheet(isPresented: $setupOpen, onDismiss: { Task { await load() } }) {
                MacServerSheet(section: .setup)
            }
            .sheet(isPresented: $adding) {
                MacAddPlugin { message in
                    notice = message
                    tab = "installed"
                    await load()
                    await store.refreshPluginNavigation()
                }
            }
            .task(id: store.pluginUpdates.revision) { await load() }
        }
    }

    private var pluginActions: some View {
        HStack(spacing: 16) {
            Button {
                Task {
                    refreshing = true
                    await load()
                    refreshID = UUID()
                    refreshing = false
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.clockwise").font(.ui(size: 12))
                    if !embedded { Text("Refresh") }
                }
            }
            .buttonStyle(.dsOutline).disabled(refreshing)
            .accessibilityLabel("Refresh").accessibilityIdentifier("plugins.refresh")
            if manageable && page != nil {
                MacAddPluginButton(compact: embedded, add: { adding = true }) {
                    var items: [NativeMenu.Item] = []
                    if page?.discoverAvailable == true {
                        items.append(.action("Discover plugins", symbol: "magnifyingglass") { tab = "discover" })
                    }
                    if store.offersPluginSetup {
                        items.append(.action("Choose plugins…", symbol: "checklist") { setupOpen = true })
                    }
                    items.append(.action("Create your plugin", symbol: "plus") { Task { await store.startPluginSession() } })
                    NativeMenu.popUp(items)
                }
            }
        }
    }

    @ViewBuilder private func tabContent(_ page: PluginsPage) -> some View {
        switch tab {
        case "connectors": ConnectorsView(embedded: true, pluginTab: true).environment(\.macPageClose, nil)
        case "skills": MacSkillsView()
        case "discover": PageList { discover }
        case "updates":
            PageList {
                PluginUpdateSections(model: store.pluginUpdates, installed: { tab = "installed" }, changed: { await load() })
            }
        default:
            PageList {
                VStack(alignment: .leading, spacing: 44) {
                    if !page.builtIn.isEmpty {
                        VStack(alignment: .leading, spacing: 18) {
                            sectionTitle("Built-in plugin settings")
                            ForEach(page.builtIn) { card in
                                NavigationLink { builtInPage(card).macBackHeader("Plugins", card.title) } label: {
                                    MacPluginLabel(artwork: .asset(card.artwork), title: card.title, summary: card.summary)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("plugins.builtin.\(card.id)")
                            }
                        }
                    }
                    if !page.experimentalAll.isEmpty {
                        VStack(alignment: .leading, spacing: 18) {
                            HStack {
                                sectionTitle("Experimental plugins")
                                Spacer()
                                if page.experimentalAll.count > page.experimental.count {
                                    NavigationLink { experimentalMore.macBackHeader("Plugins", "Experimental plugins") } label: {
                                        HStack(spacing: 8) {
                                            Text("More").font(.ui(size: 14))
                                            Image(systemName: "chevron.right").font(.ui(size: 10))
                                        }.foregroundStyle(Theme.secondary)
                                    }.buttonStyle(.plain)
                                }
                            }
                            ForEach(page.experimental) { bundleRow($0) }
                        }
                    }
                    VStack(alignment: .leading, spacing: 18) {
                        sectionTitle("Installed plugins")
                        if page.installed.isEmpty { Text("No plugins are installed yet.").foregroundStyle(Theme.secondary) }
                        ForEach(page.installed) { bundleRow($0) }
                    }
                    NavigationLink("Plugin inventory") { PluginInventoryView().macBackHeader("Plugins", "Plugin inventory") }
                        .buttonStyle(.dsOutline)
                }
            }
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text).font(.ui(size: 14, weight: .medium)).frame(minHeight: 20).accessibilityAddTraits(.isHeader)
    }

    private func bundleRow(_ b: PluginBundle) -> some View {
        let namespaces = settings.namespaces.filter { b.entryIDs.contains($0.ns) }
        return HStack(spacing: 24) {
            NavigationLink {
                if namespaces.count == 1, let ns = namespaces.first {
                    NamespaceForm(namespace: ns, writable: settings.writable) { await load() }
                        .macBackHeader("Plugins", b.title)
                } else {
                    PageList {
                        Text(b.name).font(Typo.footnote).foregroundStyle(Theme.tertiary)
                        if let summary = b.summary { Text(summary).textSelection(.enabled) }
                        if let problem = b.error { Text(problem).foregroundStyle(Theme.danger) }
                        if let reason = b.readOnlyReason { Text(reason).foregroundStyle(Theme.secondary) }
                        ForEach(namespaces) { ns in
                            NavigationLink(ns.title) {
                                NamespaceForm(namespace: ns, writable: settings.writable) { await load() }.macBackHeader(b.title, ns.title)
                            }.buttonStyle(.dsOutline)
                        }
                    }.macBackHeader("Plugins", b.title)
                }
            } label: {
                MacPluginLabel(artwork: .manifest(b.iconDataURL), title: b.title, summary: b.summary,
                               experimental: b.isExperimental, problem: b.error != nil)
            }
            .buttonStyle(.plain)
            Toggle(isOn: Binding(get: { b.enabled }, set: { on in Task { await set(b, on) } })) { EmptyView() }
                .accessibilityLabel(b.title).toggleStyle(DSToggleStyle()).fixedSize()
                .disabled(!manageable || !b.canToggle || busy.contains(b.name))
                .accessibilityIdentifier("plugins.bundle.\(PluginBundle.shortName(b.name))")
        }
    }
    #else
    @State private var modules: Set<String> = []
    @State private var adding = false
    @State private var managingIndexes = false
    private var tabs: [(String, String)] { page?.tabs(activeModules: modules) ?? [] }

    var body: some View {
        MaybeNavigationStack(embedded: embedded) {
            Group {
                switch tab {
                case "connectors": ConnectorsView(embedded: true)
                case "skills": SkillsView()
                default: list
                }
            }
            .safeAreaInset(edge: .top) {
                if tabs.count > 1 {
                    Segmented(options: tabs, selection: $tab)
                        .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
                        .accessibilityIdentifier("plugins.tabs")
                }
            }
            .navigationTitle(embedded ? "Built-in plugins" : "Plugins").navigationBarTitleDisplayMode(.inline)
            .toolbar { if !embedded { DoneToolbarItem() } }
            .pageActions(refresh: { await load() }) {
                if manageable && page != nil && tab != "connectors" && tab != "skills" {
                    Menu {
                        Button("Add from a package", systemImage: "shippingbox") { adding = true }
                        if page?.discoverAvailable == true {
                            Button("Discover plugins", systemImage: "magnifyingglass") { tab = "discover" }
                            Button("Look for updates", systemImage: "arrow.triangle.2.circlepath") { tab = "updates" }
                            if tab == "discover" {
                                Button("Plugin indexes", systemImage: "list.bullet.rectangle") { managingIndexes = true }
                                    .accessibilityIdentifier("plugins.indexes")
                            }
                        }
                        Button("Create your plugin", systemImage: "hammer") { Task { await store.startPluginSession() } }
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("Add plugin").accessibilityIdentifier("plugins.add")
                }
            }
            .sheet(isPresented: $managingIndexes) {
                PluginIndexesSheet { indexRevision += 1 }
            }
            .sheet(isPresented: $adding) {
                AddPluginSheet { message in
                    notice = message
                    tab = "installed"
                    await load()
                    await store.refreshPluginNavigation()
                }
            }
            .task(id: store.pluginUpdates.revision) { await load() }
        }
    }

    private var list: some View {
        PageList {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if let notice { Label(notice, systemImage: "info.circle").font(Typo.footnote).foregroundStyle(Theme.warnText) }
                if !manageable {
                    Text("This deployment runs without a manageable profile, so plugins cannot be installed or switched here.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                if let page {
                    switch tab {
                    case "discover" where page.discoverAvailable: discover
                    case "updates" where page.discoverAvailable:
                        PluginUpdateSections(model: store.pluginUpdates, installed: { tab = "installed" }, changed: { await load() })
                    default: installed(page)
                    }
                }
                if tab == "installed" {
                    Section {
                        NavigationLink("Plugin inventory") { PluginInventoryView().macBackHeader("Plugins", "Plugin inventory") }
                    } footer: {
                        Text("Every loader entry and the skills of the open session.")
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if page == nil && error == nil { ProgressView() } }
        .refreshable { await load() }
    }

    @ViewBuilder private func installed(_ page: PluginsPage) -> some View {
        if !page.builtIn.isEmpty {
            Section("Built-in plugin settings") {
                ForEach(page.builtIn) { card in
                    NavigationLink { builtInPage(card).macBackHeader("Plugins", card.title) } label: {
                        PluginRowLabel(artwork: .asset(card.artwork), title: card.title, summary: card.summary, experimental: false, problem: nil)
                    }
                    .accessibilityIdentifier("plugins.builtin.\(card.id)")
                    .modifier(MacCardIf(on: embedded))
                }
            }
        }
        if !page.experimental.isEmpty {
            Section {
                ForEach(page.experimental) { b in bundleRow(b).modifier(MacCardIf(on: embedded)) }
            } header: {
                HStack {
                    Text("Experimental plugins")
                    Spacer()
                    if page.experimentalAll.count > page.experimental.count {
                        NavigationLink("More") { experimentalMore.macBackHeader("Plugins", "More") }.font(Typo.footnote).textCase(nil)
                    }
                }
            }
        }
        Section("Installed plugins") {
            if page.installed.isEmpty { Text("No plugins are installed yet.").foregroundStyle(Theme.secondary) }
            ForEach(page.installed) { b in bundleRow(b).modifier(MacCardIf(on: embedded)) }
        }
    }

    #endif

    private var experimentalMore: some View {
        PageList {
            #if os(macOS)
            VStack(alignment: .leading, spacing: 18) { ForEach(page?.experimentalAll ?? []) { bundleRow($0) } }
            #else
            Group { ForEach(page?.experimentalAll ?? []) { b in bundleRow(b) } }.dsRows()
            #endif
        }
        .dsGroupedList()
        .navigationTitle("Experimental plugins").navigationBarTitleDisplayMode(.inline)
    }

    private var discover: some View {
        MarketDiscoverSections(installed: { await load(); await store.loadNav() }, showUpdates: { tab = "updates" })
            .id(indexRevision)
    }

    /// A card's settings: its one served namespace as a form, or the list when several are served.
    @ViewBuilder private func builtInPage(_ card: BuiltInSettingsCard) -> some View {
        let served = settings.namespaces.filter { card.namespaces.contains($0.ns) }
        if served.count == 1, let n = served.first {
            NamespaceForm(namespace: n, writable: settings.writable) { await load() }
        } else {
            PageList {
                Group {
                    ForEach(served) { n in
                        NavigationLink(n.title) { NamespaceForm(namespace: n, writable: settings.writable) { await load() }.macBackHeader("Plugins", n.title) }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle(card.title).navigationBarTitleDisplayMode(.inline)
        }
    }

    #if os(iOS)
    private func bundleRow(_ b: PluginBundle) -> some View {
        HStack(spacing: Space.m) {
            NavigationLink {
                PluginBundleDetail(bundle: b, settings: settings, manageable: manageable) { message in
                    if let message { notice = message }
                    await load()
                    await store.loadNav()
                }
            } label: {
                PluginRowLabel(artwork: .manifest(b.iconDataURL), title: b.title, summary: b.summary,
                               experimental: b.isExperimental, problem: b.error)
            }
            .accessibilityIdentifier("plugins.detail.\(PluginBundle.shortName(b.name))")
            Toggle(isOn: Binding(get: { b.enabled }, set: { on in Task { await set(b, on) } })) { EmptyView() }
                .accessibilityLabel(b.title).fixedSize()
                .disabled(!manageable || !b.canToggle || busy.contains(b.name))
                .accessibilityIdentifier("plugins.bundle.\(PluginBundle.shortName(b.name))")
        }
    }

    #endif

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            #if os(macOS)
            modules = ["@local/vertex-skills", "@local/mcp-connectors"]
            settings = HarnessSettings(["namespaces": [["ns": "agent-loop"], ["ns": "bash-sandbox"], ["ns": "subagent"], ["ns": "web"]]])
            page = PluginsPage(bundles: Demo.desktopBundles.compactMap(PluginBundle.init), servedNamespaces: Set(settings.namespaces.map(\.ns)))
            #else
            modules = ["@local/vertex-skills", "@local/mcp-connectors"]
            let extra: [JSONValue] = [
                ["name": .string(PluginsPage.marketBundle), "official": true, "enabled": true,
                 "meta": ["title": "Custom plugin indexes", "description": "Adds a Discover tab to Plugins."]],
                ["name": "@local/vertex-skills", "installed": true, "enabled": true, "version": "1.4.0", "removable": true,
                 "source": "@local/vertex-skills@1.4.0", "meta": ["title": "Skills", "description": "Create, upload and install skills."],
                 "rows": [["rowId": "vertex-skills", "moduleName": "@local/vertex-skills", "meta": ["title": "Skills"]]]],
                // Its page shows the Coder connection (CoderConnectionSection).
                ["name": "@local/coder-devbox", "installed": true, "enabled": true, "version": "2.2.0", "removable": true,
                 "source": "@local/coder-devbox@2.2.0", "meta": ["title": "Coder", "description": "Sessions and project workspaces in your Coder."],
                 "rows": [["rowId": "coder-devbox", "moduleName": "@local/coder-devbox", "meta": ["title": "Coder"]]]],
            ]
            page = PluginsPage(bundles: (Demo.bundles + extra).compactMap(PluginBundle.init), servedNamespaces: ["agent-loop", "bash-sandbox", "subagent"])
            if let t = UserDefaults.standard.string(forKey: "HarnessDemoPluginTab") { tab = t }
            #endif
            return
        }
        #endif
        do {
            let inv = try await store.rpc.call("pluginInventory/list")
            manageable = inv["managementAvailable"]?.bool == true
            let bundles = manageable ? try await store.rpc.call("pluginManager/listBundles") : .array([])
            let described = try? await store.rpc.call("settings/describe")
            settings = described.map(HarnessSettings.init) ?? HarnessSettings()
            page = PluginsPage(bundles: (bundles.array ?? []).compactMap(PluginBundle.init),
                               servedNamespaces: Set(settings.namespaces.map(\.ns)))
            modules = NavEntry.activeModules(inv)
            if !tabs.contains(where: { $0.0 == tab }) { tab = "installed" }
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func set(_ b: PluginBundle, _ on: Bool) async {
        busy.insert(b.name)
        defer { busy.remove(b.name) }
        do {
            let change = PluginChange(try await store.rpc.call("pluginManager/setBundleEnabled", ["name": .string(b.name), "enabled": .bool(on)]))
            notice = change.message
            await load()
            #if os(macOS)
            await store.refreshPluginNavigation()
            #else
            await store.loadNav()
            #endif
        } catch let e { error = e.localizedDescription }
    }
}

struct PluginRowLabel: View {
    var artwork: PluginArtwork.Source
    var title: String
    var summary: String?
    var experimental: Bool
    var problem: String?

    var body: some View {
        HStack(alignment: .top, spacing: Space.m) {
            PluginArtwork(source: artwork)
            VStack(alignment: .leading, spacing: 2) {
                // The web's inline pill, or under the title when both do not fit: a phone cut the name.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 6) {
                        name.lineLimit(1).fixedSize()
                        badges
                    }
                    VStack(alignment: .leading, spacing: Space.xs) {
                        name
                        HStack(spacing: 6) { badges }
                    }
                }
                if let summary, !summary.isEmpty {
                    Text(summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var name: some View {
        Text(title).font(.scaled(size: 17, weight: .medium)).truncationMode(.tail)
    }

    @ViewBuilder private var badges: some View {
        if experimental { DSBadge(text: "Experimental", tone: .info).fixedSize() }
        if problem != nil { DSBadge(text: "Problem", tone: .danger).fixedSize() }
    }
}

/// A screen shown as a sheet has its own stack; pushed, it uses its parent's.
struct MaybeNavigationStack<Content: View>: View {
    var embedded: Bool
    @ViewBuilder var content: () -> Content

    var body: some View {
        if embedded { content() } else { NavigationStack { content() } }
    }
}

/// New server / Edit server, as the web's connector form: a custom connector
/// starts with its server URL, which `detect` checks to fill in the sign-in
/// method and a name; then the name, sign-in (OAuth with its client choice, an
/// API key, or none), headers, and under Advanced the tool namespace and a
/// local command instead.
struct ConnectorEditor: View {
    @State var draft: ConnectorDraft
    /// The other connectors: a new connector's namespace must be free.
    var taken: [Connector] = []
    /// `POST detect` for a server URL; nil skips the check.
    var detect: ((String) async throws -> ConnectorDetection)?
    var save: (ConnectorDraft) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var saving = false

    private var checking: Bool { draft.stage == .url }
    private var confirmTitle: String {
        if checking { return saving ? "Checking…" : "Continue" }
        return saving ? "Saving…" : "Save"
    }

    var body: some View {
        #if os(macOS)
        MacSheet(title: draft.isNew ? "New server" : "Edit server", confirm: confirmTitle, confirmDisabled: saving,
                 onCancel: { dismiss() }, onConfirm: { confirm() }) {
            fields
        }
        #else
        phoneBody
        #endif
    }

    /// The form's sections, shared by the Mac sheet and the phone screen.
    @ViewBuilder private var fields: some View {
        if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("connector.error") }
        if checking { urlStep } else { details }
    }

    /// The custom connector's first step: its address, checked before the details.
    @ViewBuilder private var urlStep: some View {
        Section {
            FormTextField("Server URL", text: $draft.url, prompt: "https://mcp.example.com/mcp", monospaced: true)
                .keyboardType(.URL).autocorrectionDisabled().textInputAutocapitalization(.never)
                .onSubmit { confirm() }
                .accessibilityIdentifier("connector.url")
        } footer: { Text("The MCP endpoint, for example https://mcp.example.com/mcp. Continue checks what it needs to sign in.") }
        Section {
            Button("Run a local command instead") {
                draft.stage = .details
                draft.transport = "stdio"
                draft.auth = "none"
                error = nil
            }
            .accessibilityIdentifier("connector.local")
        }
    }

    @ViewBuilder private var details: some View {
        if let found = draft.detected {
            Section { Text(found.summary).font(Typo.footnote).foregroundStyle(found.auth == "unknown" ? Theme.warnText : Theme.secondary) }
        }
        Section {
            FormTextField("Name", text: $draft.title).accessibilityIdentifier("connector.name")
                .onChange(of: draft.title) { _, _ in draft.titleChanged(taken: taken) }
        } footer: { Text("Shown in Plugins.") }
        if draft.isHTTP { httpFields } else { localFields }
        Section {
            FormTextField("Tool namespace", text: Binding(get: { draft.name }, set: { draft.name = $0; draft.nameTouched = true }), monospaced: true)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .accessibilityIdentifier("connector.namespace")
            if draft.isNew {
                Toggle("Run a local command instead (stdio)", isOn: Binding(get: { !draft.isHTTP }, set: { local in
                    draft.transport = local ? "stdio" : "streamable-http"
                    if local { draft.auth = draft.isGitHub ? "github" : "none" } else if draft.auth == "none" { draft.auth = "oauth" }
                }))
            } else if !["stdio", "streamable-http"].contains(draft.transport) {
                // A transport this app has no name for still shows (and is kept).
                LabeledContent("Transport", value: draft.transport)
            }
            Stepper(value: $draft.timeoutMs, in: 1000...600_000, step: 5000) {
                LabeledContent("Tool call timeout", value: "\(draft.timeoutMs) ms")
            }
            Toggle("Enabled", isOn: $draft.enabled)
        } header: {
            Text("Advanced")
        } footer: {
            Text("Tools are named mcp__<namespace>__<tool>: 1 to 32 letters, digits, \"_\" or \"-\". Changing it renames the tools. An enabled server starts at once and keeps running.")
        }
    }

    @ViewBuilder private var httpFields: some View {
        Section {
            FormTextField("Server URL", text: $draft.url, monospaced: true)
                .keyboardType(.URL).autocorrectionDisabled().textInputAutocapitalization(.never)
                .onChange(of: draft.url) { _, _ in draft.detected = nil }
            Picker("Sign-in method", selection: $draft.auth) {
                ForEach(draft.methods, id: \.self) { Text(ConnectorDraft.methodLabel($0)).tag($0) }
                // A sign-in this app has no name for still shows (and is kept).
                if !draft.methods.contains(draft.auth) { Text(draft.auth).tag(draft.auth) }
            }
            .disabled(draft.isGitHub)
            .accessibilityIdentifier("connector.method")
        } footer: { Text("The MCP endpoint; http:// or https://.") }
        if draft.asksForKey {
            Section {
                if draft.auth == "header" {
                    FormTextField("Header name", text: $draft.headerName, prompt: "X-API-Key", monospaced: true)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                }
                SecureField("API key", text: $draft.key).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .accessibilityIdentifier("connector.key")
            } footer: { Text("Stored on the Host and never sent back to this app.") }
        }
        if draft.auth == "oauth" {
            Section {
                Picker("OAuth client", selection: $draft.clientMode) {
                    ForEach(["auto", "dcr", "cimd", "custom"], id: \.self) { Text(ConnectorDraft.clientLabel($0)).tag($0) }
                }
                .accessibilityIdentifier("connector.client")
                if draft.clientMode == "custom" {
                    FormTextField("Client ID", text: $draft.clientId, monospaced: true)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                    SecureField("Client secret (optional)", text: $draft.clientSecret)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                }
                FormTextField("Scopes (optional)", text: $draft.scopes, monospaced: true)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
            } header: {
                Text("OAuth")
            } footer: {
                Text(oauthFooter)
            }
        }
        pairs("Extra headers", $draft.headers, footer: "Sent with every request. Values stay on the Host and never come back to this app.")
    }

    private var oauthFooter: String {
        var lines: [String] = []
        if let s = draft.detected?.supports { lines.append(s) }
        lines.append(draft.clientHint(origin: HarnessGate.origin(Config.baseURL)))
        lines.append("Scopes are space separated; empty asks for the scopes the server lists.")
        if draft.isNew { lines.append("After adding, a sign-in window opens.") }
        return lines.joined(separator: " ")
    }

    @ViewBuilder private var localFields: some View {
        Section {
            FormTextField("Command", text: $draft.command, prompt: "npx", monospaced: true)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .accessibilityIdentifier("connector.command")
            FormTextField("Arguments, one per line", text: $draft.args, multiline: true, monospaced: true)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
            FormTextField("Working directory", text: $draft.cwd).autocorrectionDisabled().textInputAutocapitalization(.never)
        } footer: { Text("Executable to spawn; arguments one per line. No shell is involved. A leading \"~\" in the folder expands to the Host home directory.") }
        pairs("Environment variables", $draft.env, footer: "Extra variables for the child process. Values are stored on the Host and never sent to this app.")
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
            .navigationTitle(draft.isNew ? "New server" : "Edit server").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(confirmTitle) { confirm() }
                        .disabled(saving)
                        .accessibilityIdentifier("connector.save")
                }
            }
        }
    }

    /// Continue (check the URL) on the first step, else Save with the web's checks.
    private func confirm() {
        guard !saving else { return }
        if checking { Task { await check() }; return }
        if draft.title.trimmingCharacters(in: .whitespaces).isEmpty { error = "Enter a name."; return }
        if let holder = draft.holder(in: taken) {
            let used = draft.name
            let free = ConnectorNames.unique(used, taken: taken, own: draft.id)
            draft.name = free
            draft.nameTouched = true
            error = "Your connector \"\(holder.displayTitle)\" already uses the tool namespace \"\(used)\". \"\(free)\" is free and is now filled in under Advanced: press Save to use it, or change it."
            return
        }
        if let p = draft.problem { error = p; return }
        saving = true
        Task {
            error = await save(draft)
            saving = false
            if error == nil { dismiss() }
        }
    }

    private func check() async {
        let text = draft.url.trimmingCharacters(in: .whitespaces)
        guard let u = URL(string: text), ["http", "https"].contains(u.scheme?.lowercased() ?? ""), u.host() != nil else {
            error = "Enter an http:// or https:// address."
            return
        }
        draft.url = u.absoluteString
        error = nil
        guard let detect else { draft.stage = .details; draft.titleChanged(taken: taken); return }
        saving = true
        defer { saving = false }
        do {
            draft.apply(try await detect(u.absoluteString), taken: taken)
        } catch let e {
            draft.apply(ConnectorDetection(failure: e.localizedDescription), taken: taken)
        }
    }

    private func pairs(_ title: String, _ list: Binding<[ConnectorDraft.Pair]>, footer: String) -> some View {
        Section {
            ForEach(list) { $p in
                HStack {
                    TextField("Key", text: $p.key).autocorrectionDisabled().textInputAutocapitalization(.never).font(Typo.codeSmall)
                    TextField("Value", text: $p.value).autocorrectionDisabled().textInputAutocapitalization(.never).font(Typo.codeSmall)
                }
            }
            .onDelete { list.wrappedValue.remove(atOffsets: $0) }
            Button("Add row") { list.wrappedValue.append(.init(key: "", value: "")) }
        } header: { Text(title) } footer: { Text(footer) }
    }
}

/// `.macCard()` only when asked (no-op on the phone).
struct MacCardIf: ViewModifier {
    var on: Bool
    func body(content: Content) -> some View {
        if on { content.macCard() } else { content }
    }
}
