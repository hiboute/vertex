import AuthenticationServices
import SwiftUI

// The mcp-connectors plugin's routes beyond the list, and the iPhone/iPad pages
// that use them: a connector's page (status, tools, per-tool permissions,
// refresh, sign-in), the connectors marketplace (curated lists and the public
// MCP registry) and the marketplaces it reads. The web's client.js is the model.

/// The plugin's Fetch routes under `api/mcp-connectors`.
@MainActor
enum ConnectorAPI {
    nonisolated static let base = "api/mcp-connectors"

    static func list(_ rpc: RPCClient) async throws -> [Connector] {
        #if DEBUG
        if Demo.isOn { return Demo.connectors.compactMap(Connector.init) }
        #endif
        return (try await rpc.http("GET", "\(base)/connectors")["connectors"]?.array ?? []).compactMap(Connector.init)
    }

    /// Create or update; the stored connector as the host describes it.
    static func save(_ rpc: RPCClient, _ d: ConnectorDraft) async throws -> Connector? {
        #if DEBUG
        if Demo.isOn { return nil }
        #endif
        let v: JSONValue
        if let id = d.id {
            v = try await rpc.http("POST", "\(base)/connectors/update", query: ["id": id], json: d.payload)
        } else {
            v = try await rpc.http("POST", "\(base)/connectors", json: d.payload)
        }
        return v["connector"].flatMap(Connector.init)
    }

    static func toggle(_ rpc: RPCClient, _ id: String, _ on: Bool) async throws -> Connector? {
        let v = try await rpc.http("POST", "\(base)/connectors/toggle", query: ["id": id], json: ["enabled": .bool(on)])
        return v["connector"].flatMap(Connector.init)
    }

    static func delete(_ rpc: RPCClient, _ id: String) async throws {
        _ = try await rpc.http("POST", "\(base)/connectors/delete", query: ["id": id])
    }

    /// Read the server's tools again (their hints too); the list updates in the background.
    static func refresh(_ rpc: RPCClient, _ id: String) async throws -> Connector? {
        let v = try await rpc.http("POST", "\(base)/connectors/refresh", query: ["id": id])
        return v["connector"].flatMap(Connector.init)
    }

    /// `{ tool, policy }` for one tool (a nil policy clears it), `{ toolPolicy }` for several,
    /// `{ defaultPolicy }` for tools without their own.
    static func policy(_ rpc: RPCClient, _ id: String, _ body: JSONValue) async throws -> Connector? {
        let v = try await rpc.http("POST", "\(base)/connectors/policy", query: ["id": id], json: body)
        return v["connector"].flatMap(Connector.init)
    }

    static func disconnect(_ rpc: RPCClient, _ id: String) async throws -> Connector? {
        let v = try await rpc.http("POST", "\(base)/oauth/disconnect", query: ["id": id])
        return v["connector"].flatMap(Connector.init)
    }

    /// What a server URL asks for before the connector exists.
    static func detect(_ rpc: RPCClient, url: String) async throws -> ConnectorDetection {
        #if DEBUG
        if Demo.isOn { return ConnectorDetection(Demo.connectorDetection) }
        #endif
        return ConnectorDetection(try await rpc.http("POST", "\(base)/detect", json: ["url": .string(url)], timeout: 30))
    }

    static func marketplaces(_ rpc: RPCClient, fresh: Bool = false) async throws -> [ConnectorMarketplace] {
        #if DEBUG
        if Demo.isOn { return ConnectorMarketplace.parse(Demo.connectorMarketplaces) }
        #endif
        return ConnectorMarketplace.parse(try await rpc.http("GET", "\(base)/marketplace", query: fresh ? ["fresh": "1"] : [:], timeout: 40))
    }

    static func addMarketplace(_ rpc: RPCClient, url: String, ref: String, name: String) async throws {
        _ = try await rpc.http("POST", "\(base)/marketplace", json: ["url": .string(url), "ref": .string(ref), "name": .string(name)], timeout: 40)
    }

    static func removeMarketplace(_ rpc: RPCClient, url: String, ref: String) async throws {
        _ = try await rpc.http("POST", "\(base)/marketplace/delete", json: ["url": .string(url), "ref": .string(ref)])
    }

    /// One page of the public MCP registry (remote servers only) and the next page's cursor.
    static func registry(_ rpc: RPCClient, query: String, cursor: String?) async throws -> (items: [ConnectorMarketItem], next: String?) {
        #if DEBUG
        if Demo.isOn {
            let v = Demo.connectorRegistry
            return ((v["items"]?.array ?? []).compactMap(ConnectorMarketItem.init), cursor == nil ? v["nextCursor"]?.string : nil)
        }
        #endif
        var q = ["q": query]
        if let cursor { q["cursor"] = cursor }
        let v = try await rpc.http("GET", "\(base)/registry", query: q, timeout: 30)
        return ((v["items"]?.array ?? []).compactMap(ConnectorMarketItem.init), v["nextCursor"]?.string)
    }

    /// The web's flow: `POST /oauth/start {origin, appReturn}` gives the provider's
    /// page; the host exchanges the code in its own callback route and redirects to
    /// `harness://mcp-oauth`. The page opens in the system sign-in sheet with
    /// Safari's cookies: a Cloudflare Access or Google session already there is
    /// reused, and Google signs in (it refuses embedded web views). If Safari has
    /// no harness session, the gate asks for GitHub once on the way. The tokens
    /// stay on the host. Returns the failure to show, or nil.
    static func signIn(_ c: Connector, rpc: RPCClient, webAuth: WebAuthenticationSession) async -> String? {
        #if DEBUG
        if Demo.isOn { return nil }
        #endif
        do {
            let v = try await rpc.http("POST", "\(base)/oauth/start", query: ["id": c.id], json: Connector.oauthStartBody(base: Config.baseURL))
            guard let s = v["authorizationUrl"]?.string, let url = URL(string: s) else {
                return "Could not start authorization: the host sent no authorization URL."
            }
            do {
                let back = try await webAuth.authenticate(using: url, callbackURLScheme: Connector.appReturnScheme,
                                                          preferredBrowserSession: .shared)
                return Connector.oauthFailure(back)
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
                // A host without the app return shows its own page and the sheet is
                // closed by hand; the sign-in may still have landed.
                return nil
            }
        } catch let e { return "Could not start authorization: \(e.localizedDescription)" }
    }
}

extension Connector {
    /// The web's status pill: a sign-in or key the server waits for comes before the state.
    var stateLabel: (text: String, tone: DSBadge.Tone)? {
        guard enabled else { return nil }
        switch authState {
        case "required": return ("Sign-in needed", .warn)
        case "expired": return ("Sign-in expired", .warn)
        case "rejected": return ("Key rejected", .danger)
        default: break
        }
        switch state {
        case "ready": return (tools == 1 ? "1 tool" : "\(tools) tools", .info)
        case "error": return ("Error", .danger)
        case "connecting": return ("Connecting", .neutral)
        case "configured": return ("Starting", .neutral)
        default: return nil
        }
    }
}

/// The connector editor sheet with what follows a save: a new OAuth connector
/// opens its sign-in once the sheet is gone, as the web form does.
struct ConnectorEditing: ViewModifier {
    @Binding var editing: ConnectorDraft?
    /// The other connectors: free tool namespaces, and the name of one in use.
    var taken: [Connector]
    /// After a save (with the stored connector) and after the sign-in that follows.
    var saved: (Connector?) async -> Void
    /// A failed sign-in after the save.
    var failed: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var signInAfter: Connector?

    func body(content: Content) -> some View {
        content.sheet(item: $editing, onDismiss: {
            guard let c = signInAfter else { return }
            signInAfter = nil
            Task {
                if let e = await ConnectorAPI.signIn(c, rpc: store.rpc, webAuth: webAuth) { failed(e) }
                await saved(c)
            }
        }) { d in
            ConnectorEditor(draft: d, taken: taken, detect: { url in try await ConnectorAPI.detect(store.rpc, url: url) }) { draft in
                do {
                    let c = try await ConnectorAPI.save(store.rpc, draft)
                    if draft.isNew, let c, c.oauth { signInAfter = c }
                    await saved(c)
                    return nil
                } catch let e { return e.localizedDescription }
            }
            .dsSheet()
        }
    }
}

extension View {
    func connectorEditing(_ editing: Binding<ConnectorDraft?>, taken: [Connector],
                          saved: @escaping (Connector?) async -> Void, failed: @escaping (String) -> Void) -> some View {
        modifier(ConnectorEditing(editing: editing, taken: taken, saved: saved, failed: failed))
    }
}

#if os(iOS)
/// Where the connectors page leads: a connector's page, the marketplace, its marketplaces.
enum ConnectorRoute: Hashable {
    case detail(String)
    case market
    case marketplaces(adding: Bool)
}

extension View {
    /// The connectors page's pushed pages.
    func connectorDestinations(_ route: Binding<ConnectorRoute?>) -> some View {
        navigationDestination(item: route) { r in
            switch r {
            case .detail(let id): ConnectorDetailView(id: id)
            case .market: ConnectorMarketView()
            case .marketplaces(let adding): ConnectorMarketplacesView(adding: adding)
            }
        }
    }
}

/// A connector's or a marketplace entry's icon: its image (data URL or https),
/// else the first letter of its title, in the web's rounded tile.
struct ConnectorIcon: View {
    var icon: String
    var title: String
    var size: CGFloat = 40
    @State private var rendered: UIImage?
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            if let rendered {
                Image(uiImage: rendered).resizable().scaledToFit().padding(size * 0.15)
            } else if icon.hasPrefix("https://"), let url = URL(string: icon) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFit().padding(size * 0.15) } else { letter }
                }
            } else {
                letter
            }
        }
        .frame(width: size, height: size)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .task(id: "\(scheme)|\(icon)") {
            guard icon.hasPrefix("data:image/") else { rendered = nil; return }
            rendered = await SVGRaster.shared.image(icon, size: size * 0.7, dark: scheme == .dark)
        }
        .accessibilityHidden(true)
    }

    private var letter: some View {
        let first = title.trimmingCharacters(in: .whitespaces).prefix(1).uppercased()
        return Text(first.isEmpty ? "?" : first)
            .font(.scaled(size: size * 0.4, weight: .semibold)).foregroundStyle(Theme.secondary)
    }
}

/// One marketplace entry: icon, title, description, publisher and sign-in, then Add (or Added).
struct ConnectorMarketRow: View {
    var item: ConnectorMarketItem
    var added: Bool
    var add: () -> Void

    var body: some View {
        HStack(spacing: Space.m) {
            ConnectorIcon(icon: item.icon, title: item.title)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(Typo.bodyStrong).lineLimit(2)
                Text(item.description.isEmpty ? item.url : item.description)
                    .font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
                Text(item.meta).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            Spacer(minLength: Space.s)
            if added {
                Text("Added").font(Typo.footnote).foregroundStyle(Theme.secondary)
            } else {
                Button("Add", action: add)
                    .buttonStyle(.bordered).controlSize(.small)
                    .accessibilityLabel("Add \(item.title)")
                    .accessibilityIdentifier("connectors.market.add.\(item.itemId)")
            }
        }
        .accessibilityElement(children: .contain)
    }
}

// MARK: A connector's page

/// A connector's page, as the web's: status, where it runs, sign-in, the last
/// error; Connect, Refresh tools list, Edit, Disconnect, Remove; then its tools,
/// split into read-only and write tools by their hints, each with how it may run.
struct ConnectorDetailView: View {
    let id: String
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var connector: Connector?
    @State private var all: [Connector] = []
    @State private var loaded = false
    @State private var busy = false
    @State private var note: String?
    @State private var editing: ConnectorDraft?
    @State private var removing = false

    var body: some View {
        PageList {
            Group {
                if let c = connector { content(c) } else if let note {
                    Text(note).foregroundStyle(Theme.danger)
                } else if loaded {
                    Text("This connector is not registered any more.").foregroundStyle(Theme.secondary)
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .navigationTitle(connector?.displayTitle ?? "Connector").navigationBarTitleDisplayMode(.inline)
        .pageActions(refresh: { await load() })
        .connectorEditing($editing, taken: all, saved: { c in if let c { connector = c }; await load() }, failed: { note = $0 })
        .confirmationDialog("Remove \(connector?.displayTitle ?? "")?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { Task { await remove() } }
        } message: { Text("Its sign-in and keys are deleted too.") }
        .task {
            // As the web's page: the list is read every 3 s while it is open.
            while !Task.isCancelled {
                await load()
                #if DEBUG
                if Demo.isOn { return }
                #endif
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    @ViewBuilder private func content(_ c: Connector) -> some View {
        Section {
            HStack(spacing: Space.m) {
                ConnectorIcon(icon: c.icon, title: c.displayTitle, size: 56)
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.displayTitle).font(Typo.title).lineLimit(2)
                    Text(c.subtitle).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2).truncationMode(.middle)
                }
                Spacer(minLength: Space.s)
                Toggle(isOn: Binding(get: { c.enabled }, set: { on in run { try await ConnectorAPI.toggle(store.rpc, c.id, on) } })) { EmptyView() }
                    .accessibilityLabel("Turn \(c.displayTitle) on").fixedSize().disabled(busy)
                    .accessibilityIdentifier("connector.detail.enabled")
            }
            if let note { Text(note).font(Typo.footnote).foregroundStyle(Theme.danger) }
        }
        Section {
            LabeledContent("Status") {
                if let s = c.stateLabel { DSBadge(text: s.text, tone: s.tone) } else { Text("Off").foregroundStyle(Theme.secondary) }
            }
            if c.retrying, let at = c.nextRetryAt {
                Text("Trying again at \(at.formatted(date: .omitted, time: .shortened)) (attempt \(c.attempts))")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            LabeledContent(c.isLocal ? "Command" : "Server URL") {
                Text(c.target).font(Typo.codeSmall).foregroundStyle(Theme.secondary).lineLimit(3).truncationMode(.middle)
                    .textSelection(.enabled)
            }
            LabeledContent("Sign-in") {
                Text(c.signInText).foregroundStyle(Theme.secondary).multilineTextAlignment(.trailing)
            }
            .accessibilityIdentifier("connector.detail.signin")
            if let e = c.error {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Last error").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).textSelection(.enabled)
                }
            }
        } header: {
            Text("Overview")
        } footer: {
            Text("Tool names: mcp__\(c.name)__…")
        }
        Section {
            if c.oauth {
                Button(c.oauthConnected ? "Reconnect" : "Connect", systemImage: "person.badge.key") { Task { await signIn(c) } }
                    .disabled(busy).accessibilityIdentifier("connector.detail.connect")
            }
            Button("Refresh tools list", systemImage: "arrow.clockwise") { run { try await ConnectorAPI.refresh(store.rpc, c.id) } }
                .disabled(busy || !c.enabled).accessibilityIdentifier("connector.detail.refresh")
            Button("Edit", systemImage: "pencil") { editing = ConnectorDraft(c.raw) }
                .disabled(busy).accessibilityIdentifier("connector.detail.edit")
            if c.oauth && c.oauthConnected {
                Button("Disconnect", systemImage: "bolt.horizontal.circle") { run { try await ConnectorAPI.disconnect(store.rpc, c.id) } }
                    .disabled(busy).accessibilityIdentifier("connector.detail.disconnect")
            }
            Button("Remove", systemImage: "trash", role: .destructive) { removing = true }
                .disabled(busy).accessibilityIdentifier("connector.detail.remove")
        }
        Section {
            Picker("Tools without their own choice", selection: Binding(get: { c.defaultPolicy }, set: { p in
                setPolicy(c, ["defaultPolicy": .string(p)]) { $0.defaultPolicy = p }
            })) {
                ForEach(ConnectorPolicy.all, id: \.self) { Text(ConnectorPolicy.label($0)).tag($0) }
            }
            .pickerStyle(.menu).disabled(busy)
            .accessibilityIdentifier("connector.policy.default")
        } header: {
            Text("Permissions")
        } footer: {
            Text("Choose how each tool may run. Session rules follows the session's own access mode.")
        }
        tools(c)
    }

    @ViewBuilder private func tools(_ c: Connector) -> some View {
        if c.toolList.isEmpty {
            Section("Tools") {
                Text("No tools yet. They appear once the connector is connected.").foregroundStyle(Theme.secondary)
            }
        } else {
            if let e = c.toolsError {
                Section { Text("Tool details unavailable: \(e)").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
            if c.toolList.contains(where: \.hasHints) {
                toolGroup(c, "Read-only tools", c.toolList.filter(\.readOnly))
                toolGroup(c, "Write and delete tools", c.toolList.filter { !$0.readOnly }, last: true)
            } else {
                toolGroup(c, "Tools", c.toolList, last: true)
            }
        }
    }

    @ViewBuilder private func toolGroup(_ c: Connector, _ title: String, _ list: [ConnectorTool], last: Bool = false) -> some View {
        if !list.isEmpty {
            Section {
                ForEach(list) { tool in
                    Picker(selection: Binding(get: { tool.policy }, set: { p in
                        setPolicy(c, ["tool": .string(tool.raw), "policy": .string(p)]) { local in
                            if let i = local.toolList.firstIndex(where: { $0.raw == tool.raw }) { local.toolList[i].policy = p }
                        }
                    })) {
                        ForEach(ConnectorPolicy.all, id: \.self) { Text(ConnectorPolicy.label($0)).tag($0) }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tool.displayTitle).font(Typo.bodyStrong).lineLimit(2)
                            if !tool.title.isEmpty { Text(tool.raw).font(Typo.codeSmall).foregroundStyle(Theme.tertiary).lineLimit(1) }
                            if !tool.description.isEmpty {
                                Text(tool.description).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
                            }
                        }
                    }
                    .pickerStyle(.menu).disabled(busy)
                    .accessibilityIdentifier("connector.tool.\(tool.raw)")
                }
            } header: {
                HStack {
                    Text("\(title) (\(list.count))")
                    Spacer()
                    Menu {
                        ForEach(ConnectorPolicy.all, id: \.self) { p in
                            Button(ConnectorPolicy.label(p), systemImage: ConnectorPolicy.symbol(p)) {
                                let body = JSONValue.object(Dictionary(list.map { ($0.raw, JSONValue.string(p)) }, uniquingKeysWith: { a, _ in a }))
                                let raws = Set(list.map(\.raw))
                                setPolicy(c, ["toolPolicy": body]) { local in
                                    for i in local.toolList.indices where raws.contains(local.toolList[i].raw) { local.toolList[i].policy = p }
                                }
                            }
                        }
                    } label: {
                        Text("Set all").font(Typo.footnoteStrong).foregroundStyle(Theme.brand)
                    }
                    .textCase(nil).disabled(busy)
                    .accessibilityLabel("Set all \(title.lowercased())")
                }
            } footer: {
                if last { Text("Read-only and write tools come from the server's own hints; a tool without hints counts as write.") }
            }
        }
    }

    private func load() async {
        do {
            all = try await ConnectorAPI.list(store.rpc)
            #if DEBUG
            // The demo keeps the choices made on the page.
            if Demo.isOn, connector != nil { loaded = true; return }
            #endif
            connector = all.first { $0.id == id }
        } catch let e {
            if !FeatureAvailability.shared.note(e, for: .connectors) { note = e.localizedDescription }
        }
        loaded = true
    }

    /// One action; the host's answer replaces the page's copy, then the list is read again.
    private func run(_ work: @escaping @MainActor () async throws -> Connector?) {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        Task {
            busy = true
            defer { busy = false }
            note = nil
            do {
                if let c = try await work() { connector = c }
                await load()
            } catch let e { note = "That did not work: \(e.localizedDescription)" }
        }
    }

    /// A policy change shows at once; a failure puts the page back as the host has it.
    private func setPolicy(_ c: Connector, _ body: JSONValue, local: (inout Connector) -> Void) {
        var next = c
        local(&next)
        connector = next
        run { try await ConnectorAPI.policy(store.rpc, c.id, body) }
    }

    private func signIn(_ c: Connector) async {
        busy = true
        defer { busy = false }
        note = await ConnectorAPI.signIn(c, rpc: store.rpc, webAuth: webAuth)
        // After the sign-in sheet closes: look every 2 s for a minute, until it is authorized.
        for _ in 0..<30 {
            await load()
            if connector?.oauthConnected == true { return }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private func remove() async {
        #if DEBUG
        if Demo.isOn { dismiss(); return }
        #endif
        busy = true
        defer { busy = false }
        do {
            try await ConnectorAPI.delete(store.rpc, id)
            dismiss()
        } catch let e { note = "That did not work: \(e.localizedDescription)" }
    }
}

// MARK: The connectors marketplace

/// The web's marketplace: ready-made connectors from the built-in list (its
/// groups first) and the marketplaces added by address, then a search of the
/// public MCP registry. Add opens the connector form, filled in, to check first.
struct ConnectorMarketView: View {
    @Environment(HarnessStore.self) private var store
    @State private var markets: [ConnectorMarketplace]?
    @State private var connectors: [Connector] = []
    @State private var error: String?
    @State private var query = ""
    @State private var registry: [ConnectorMarketItem] = []
    @State private var registryNext: String?
    @State private var registryState = RegistryState.idle
    @State private var registryError: String?
    @State private var editing: ConnectorDraft?

    enum RegistryState { case idle, loading, ready }

    private var q: String { query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        PageList {
            Group {
                Section {
                    HStack(spacing: Space.s) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
                        TextField("Search connectors", text: $query).autocorrectionDisabled().textInputAutocapitalization(.never)
                            .font(Typo.body).accessibilityIdentifier("connectors.market.search")
                    }
                } footer: {
                    Text("Ready-made connectors. Adding one opens its form so you can check it first.")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let markets { lists(markets) } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
                registrySection
                Section {
                    NavigationLink { ConnectorMarketplacesView(adding: false) } label: {
                        Label("Manage marketplaces", systemImage: "building.columns")
                    }
                    .accessibilityIdentifier("connectors.market.manage")
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Connectors marketplace").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load(fresh: true) }
        .pageActions(refresh: { await load(fresh: true) })
        .connectorEditing($editing, taken: connectors, saved: { _ in await loadConnectors() }, failed: { error = $0 })
        .task { await load(fresh: false) }
        .task(id: q) { await search() }
        .onAppear {
            #if DEBUG
            if Demo.isOn, Demo.connectorPage == "registry", query.isEmpty { query = "maps" }
            #endif
        }
    }

    @ViewBuilder private func lists(_ markets: [ConnectorMarketplace]) -> some View {
        let lower = q.lowercased()
        ForEach(markets) { m in
            if let e = m.error {
                Section { Text("\(m.name) cannot be read: \(e)").font(Typo.footnote).foregroundStyle(Theme.danger) }
            } else {
                let groups = lower.isEmpty ? m.groups : []
                ForEach(groups) { g in
                    let items = g.items.compactMap(m.item)
                    if !items.isEmpty {
                        Section(m.builtin ? g.title : "\(m.name) · \(g.title)") { ForEach(items) { row($0) } }
                    }
                }
                let grouped = Set(groups.flatMap(\.items))
                let rest = m.items.filter { !grouped.contains($0.itemId) && $0.matches(q) }
                if !rest.isEmpty {
                    Section(lower.isEmpty && !groups.isEmpty ? "\(m.name) · Show all" : m.name) { ForEach(rest) { row($0) } }
                }
            }
        }
        if !lower.isEmpty && !markets.contains(where: { $0.error == nil && $0.items.contains { $0.matches(q) } }) {
            Section { Text("No connector matches.").foregroundStyle(Theme.secondary) }
        }
    }

    @ViewBuilder private var registrySection: some View {
        Section {
            switch registryState {
            case .idle:
                Text("Type to search the public MCP registry too.").font(Typo.footnote).foregroundStyle(Theme.secondary)
            case .loading where registry.isEmpty:
                HStack { Spacer(); ProgressView(); Spacer() }
            default:
                if registry.isEmpty && registryError == nil {
                    Text("Nothing found in the public MCP registry.").foregroundStyle(Theme.secondary)
                }
                ForEach(registry) { row($0) }
                if registryNext != nil {
                    Button(registryState == .loading ? "Loading…" : "More results") { Task { await more() } }
                        .disabled(registryState == .loading)
                        .accessibilityIdentifier("connectors.registry.more")
                }
            }
            if let registryError { Text(registryError).font(Typo.footnote).foregroundStyle(Theme.danger) }
        } header: {
            Text("Public MCP registry")
        }
    }

    private func row(_ item: ConnectorMarketItem) -> some View {
        ConnectorMarketRow(item: item, added: connectors.contains { $0.matches(item) }) {
            editing = ConnectorDraft(item: item, taken: connectors)
        }
    }

    private func load(fresh: Bool) async {
        await loadConnectors()
        do {
            markets = try await ConnectorAPI.marketplaces(store.rpc, fresh: fresh)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func loadConnectors() async {
        if let list = try? await ConnectorAPI.list(store.rpc) { connectors = list }
    }

    /// As the web: from two characters, 350 ms after the last key.
    private func search() async {
        registryError = nil
        guard q.count >= 2 else {
            registry = []; registryNext = nil; registryState = .idle
            return
        }
        try? await Task.sleep(for: .milliseconds(350))
        if Task.isCancelled { return }
        registryState = .loading
        do {
            let page = try await ConnectorAPI.registry(store.rpc, query: q, cursor: nil)
            if Task.isCancelled { return }
            registry = page.items; registryNext = page.next
        } catch let e {
            if Task.isCancelled { return }
            registry = []; registryNext = nil; registryError = e.localizedDescription
        }
        registryState = .ready
    }

    private func more() async {
        guard let cursor = registryNext else { return }
        registryState = .loading
        defer { registryState = .ready }
        do {
            let page = try await ConnectorAPI.registry(store.rpc, query: q, cursor: cursor)
            let seen = Set(registry.map(\.key))
            registry += page.items.filter { !seen.contains($0.key) }
            registryNext = page.next
        } catch let e { registryError = e.localizedDescription }
    }
}

/// The marketplaces the connectors marketplace reads: the built-in Vertex list
/// and the ones added by address. The list is shared with Skills.
struct ConnectorMarketplacesView: View {
    var adding = false
    @Environment(HarnessStore.self) private var store
    @State private var markets: [ConnectorMarketplace]?
    @State private var url = ""
    @State private var ref = ""
    @State private var name = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var urlFocused: Bool

    var body: some View {
        PageList {
            Group {
                Section {
                    ForEach(markets ?? []) { m in
                        HStack(spacing: Space.m) {
                            ConnectorIcon(icon: "", title: m.name)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.name).font(Typo.bodyStrong).lineLimit(1)
                                Text(m.ref.isEmpty ? m.url : "\(m.url) @ \(m.ref)").font(Typo.caption).foregroundStyle(Theme.tertiary)
                                    .lineLimit(1).truncationMode(.middle)
                                Text(m.summary).font(Typo.footnote).foregroundStyle(m.error == nil ? Theme.secondary : Theme.danger).lineLimit(2)
                            }
                            Spacer(minLength: Space.s)
                            if m.builtin {
                                DSBadge(text: "Built in", tone: .neutral)
                            }
                        }
                        .swipeActions {
                            if !m.builtin {
                                Button("Remove", role: .destructive) { Task { await remove(m) } }
                            }
                        }
                        .contextMenu {
                            if !m.builtin {
                                Button("Remove", systemImage: "trash", role: .destructive) { Task { await remove(m) } }
                            }
                        }
                    }
                    if markets == nil && error == nil { HStack { Spacer(); ProgressView(); Spacer() } }
                } header: {
                    Text("Marketplaces")
                } footer: {
                    Text("Marketplaces are lists of connectors. The Vertex list is built in. Swipe a marketplace to remove it.")
                }
                Section {
                    TextField("https://github.com/owner/repo", text: $url).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .keyboardType(.URL).font(Typo.codeSmall).focused($urlFocused)
                        .accessibilityIdentifier("connectors.marketplaces.url")
                    TextField("Branch or tag (optional)", text: $ref).autocorrectionDisabled().textInputAutocapitalization(.never)
                    TextField("Name (optional)", text: $name)
                    Button(busy ? "Adding…" : "Add marketplace") { Task { await add() } }
                        .disabled(busy || url.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("connectors.marketplaces.add")
                } header: {
                    Text("Add a marketplace")
                } footer: {
                    Text("A GitHub repository with marketplace/connectors.json, or the address of such a file.")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Manage marketplaces").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load(fresh: true) }
        .pageActions(refresh: { await load(fresh: true) })
        .task {
            await load(fresh: false)
            if adding { urlFocused = true }
        }
    }

    private func load(fresh: Bool) async {
        do {
            markets = try await ConnectorAPI.marketplaces(store.rpc, fresh: fresh)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func add() async {
        #if DEBUG
        if Demo.isOn { url = ""; ref = ""; name = ""; return }
        #endif
        busy = true
        defer { busy = false }
        do {
            try await ConnectorAPI.addMarketplace(store.rpc, url: url.trimmingCharacters(in: .whitespaces),
                                                  ref: ref.trimmingCharacters(in: .whitespaces), name: name.trimmingCharacters(in: .whitespaces))
            url = ""; ref = ""; name = ""; error = nil
            await load(fresh: true)
        } catch let e { error = e.localizedDescription }
    }

    private func remove(_ m: ConnectorMarketplace) async {
        #if DEBUG
        if Demo.isOn { markets?.removeAll { $0.id == m.id }; return }
        #endif
        busy = true
        defer { busy = false }
        do {
            try await ConnectorAPI.removeMarketplace(store.rpc, url: m.url, ref: m.ref)
            await load(fresh: true)
        } catch let e { error = e.localizedDescription }
    }
}
#endif
