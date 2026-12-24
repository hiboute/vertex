import SwiftUI

/// The Plugins page's Discover tab, as the web's: pick one of the profile's
/// plugin indexes, search its plugins, and install one (turned on once
/// installed). Sections for the page's list.
struct MarketDiscoverSections: View {
    @Environment(HarnessStore.self) private var store
    /// After an install: the page reads its plugins again.
    var installed: () async -> Void
    var showUpdates: () -> Void

    @State private var indexes: [PluginMarket.Index] = []
    @State private var selected: String?
    @State private var query = ""
    @State private var entries: [PluginMarket.Entry] = []
    @State private var nextOffset: Int?
    @State private var pages = 0
    @State private var searchID = UUID()
    @State private var loading = true
    @State private var error: String?
    @State private var notice: String?
    @State private var installing: String?
    @State private var confirming: PluginMarket.Entry?

    var body: some View {
        Group {
            Section {
                if indexes.count > 1 {
                    Picker("Market", selection: Binding(get: { selected ?? "" }, set: { selected = $0 })) {
                        ForEach(indexes) { Text($0.label).tag($0.url) }
                    }
                    .accessibilityIdentifier("plugins.market.index")
                }
                HStack(spacing: Space.s) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
                    TextField("Search plugins", text: $query).autocorrectionDisabled().font(Typo.body)
                        .accessibilityIdentifier("plugins.market.search")
                }
                #if os(macOS)
                .textFieldStyle(.plain)
                .padding(.horizontal, 10).frame(height: 32)
                .background(Theme.bg, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.hairline))
                #endif
            } footer: {
                if let i = indexes.first(where: { $0.url == selected }), let e = i.error { Text(e).foregroundStyle(Theme.danger) }
            }
            if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            if let notice { Section { Label(notice, systemImage: "info.circle").font(Typo.footnote).foregroundStyle(Theme.warnText) } }
            Section {
                if loading && entries.isEmpty {
                    HStack { Spacer(); ProgressView(); Spacer() }
                } else if indexes.isEmpty {
                    Text("No plugin market is set up for your profile yet.")
                        .foregroundStyle(Theme.secondary)
                } else if entries.isEmpty {
                    Text(query.isEmpty ? "This market lists no plugins." : "No plugin matches \u{201C}\(query)\u{201D}.")
                        .foregroundStyle(Theme.secondary)
                }
                ForEach(entries) { e in row(e).macCard() }
                if let nextOffset {
                    Button("Show more") { Task { await search(offset: nextOffset) } }
                        .disabled(loading || installing != nil)
                        .accessibilityIdentifier("plugins.market.more")
                }
            }
        }
        .task { await loadIndexes() }
        .task(id: "\(selected ?? "")|\(query)") {
            guard selected != nil else { return }
            searchID = UUID()
            entries = []
            nextOffset = nil
            loading = true
            // Typing settles before each search.
            if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            await search()
        }
    }

    private func row(_ e: PluginMarket.Entry) -> some View {
        HStack(alignment: .center, spacing: Space.m) {
            MarketIcon(icon: e.icon)
            VStack(alignment: .leading, spacing: 2) {
                #if os(macOS)
                Text(e.title).font(.ui(size: 14, weight: .medium)).lineLimit(1)
                #else
                Text(e.title).font(.scaled(size: 17, weight: .medium)).lineLimit(1)
                #endif
                if let s = e.summary, !s.isEmpty { Text(s).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
                Text([e.version, e.author].compactMap { $0 }.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
            Spacer(minLength: Space.s)
            action(e)
        }
        .padding(.vertical, 2)
        .accessibilityIdentifier("plugins.market.\(e.name)")
    }

    @ViewBuilder private func action(_ e: PluginMarket.Entry) -> some View {
        if installing == e.name {
            ProgressView()
        } else if e.isInstalled {
            if e.status == "update-available" {
                Button("View updates", action: showUpdates)
                    #if os(macOS)
                    .buttonStyle(.dsOutline)
                    #else
                    .buttonStyle(.bordered).controlSize(.small)
                    #endif
                    .disabled(installing != nil)
                    .accessibilityIdentifier("plugins.market.updates.\(e.name)")
            } else {
                Text("Installed").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        } else if !e.installable || e.spec?.isEmpty != false {
            Text("Not compatible").font(Typo.footnote).foregroundStyle(Theme.tertiary)
        } else {
            Button("Install") { confirming = e }
                #if os(macOS)
                .buttonStyle(.dsPrimary)
                #else
                .buttonStyle(.bordered).controlSize(.small)
                #endif
                .disabled(installing != nil)
                .accessibilityIdentifier("plugins.market.install.\(e.name)")
                // On the button itself, so the iPad and iPhone popover points at the Install that was tapped.
                .confirmationDialog("Install \(e.title)?", isPresented: Binding(get: { confirming?.name == e.name }, set: { if !$0 { confirming = nil } }),
                                    titleVisibility: .visible) {
                    Button("Install") { Task { await install(e) } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Version \(e.version ?? "?") from \(e.author ?? "its author"). A plugin runs with your account's access on the server: install only plugins you trust.")
                }
        }
    }

    private func loadIndexes() async {
        #if DEBUG
        if Demo.isOn {
            indexes = [PluginMarket.Index(url: "demo", title: "Vertex")]
            selected = indexes.first?.url
            return
        }
        #endif
        do {
            indexes = PluginMarket.Index.parse(try await store.rpc.call("pluginMarket/listIndexes"))
            if selected == nil || !indexes.contains(where: { $0.url == selected }) { selected = indexes.first?.url }
            if indexes.isEmpty { loading = false }
            error = nil
        } catch let e { error = e.localizedDescription; loading = false }
    }

    private func search(offset: Int = 0) async {
        guard let url = selected else { return }
        let text = query, id = UUID(), count = offset == 0 ? 1 : pages + 1
        searchID = id
        loading = true
        defer { if id == searchID { loading = false } }
        do {
            #if DEBUG && os(iOS)
            if Demo.isOn {
                entries = [
                    ["name": "@local/studio", "title": "Studio", "description": "Images and videos on your GPUs.", "author": "Vertex",
                     "versions": [["version": "2.1.0", "compatibility": ["compatible": true], "install": ["spec": "@local/studio@2.1.0"]]]],
                    ["name": "@local/mcp-connectors", "title": "MCP connectors", "description": "Connect remote and local MCP servers.", "author": "Vertex",
                     "installation": ["status": "update-available", "installedVersion": "1.2.0"],
                     "versions": [["version": "1.3.0", "compatibility": ["compatible": true], "install": ["spec": "@local/mcp-connectors@1.3.0"]]]],
                ].compactMap(PluginMarket.Entry.parse).filter { text.isEmpty || $0.title.localizedCaseInsensitiveContains(text) }
                return
            }
            #endif
            #if DEBUG && os(macOS)
            if Demo.isOn {
                entries = Demo.desktopBundles.compactMap(PluginBundle.init).filter {
                    !$0.official && (text.isEmpty || $0.title.localizedCaseInsensitiveContains(text))
                }.compactMap {
                    PluginMarket.Entry.parse(["name": .string($0.name), "title": .string($0.title),
                                              "description": .string($0.summary ?? ""), "installation": ["status": "installed"]])
                }
                return
            }
            #endif
            let page = try await store.rpc.call("pluginMarket/search", PluginMarket.searchArgs(url: url, text: text, offset: offset))
            guard id == searchID, url == selected, text == query, !Task.isCancelled else { return }
            nextOffset = try PluginMarket.nextOffset(page, after: offset, pageCount: count)
            pages = count
            if offset == 0 { entries = [] }
            var seen = Set(entries.map(\.name))
            entries += PluginMarket.entries(page).filter { seen.insert($0.name).inserted }
            error = nil
        } catch let e {
            if id == searchID, url == selected, text == query, !Task.isCancelled { error = e.localizedDescription }
        }
    }

    private func install(_ e: PluginMarket.Entry) async {
        guard let args = PluginMarket.installArgs(e) else { return }
        installing = e.name
        error = nil
        notice = nil
        defer { installing = nil }
        do {
            let change = try PluginMarket.installResult(await store.rpc.call("pluginManager/installBundle", args))
            if change.application == "failed" || change.application == "cancelled" {
                error = change.message
                return
            }
            notice = change.message ?? "\(e.title) is installed and on."
            await search()
            await installed()
            // A plugin with a tab or page shows it now.
            await FeatureAvailability.shared.check(store, force: true)
            store.loadWebSidebar()
        } catch let err { error = err.localizedDescription }
    }
}

/// An index entry's icon: a data URL as is; an http(s) URL is read first (SVGRaster draws data URLs).
struct MarketIcon: View {
    var icon: String?
    @State private var dataURL: String?

    var body: some View {
        PluginArtwork(source: .manifest(dataURL))
            .task(id: icon) {
                dataURL = nil
                guard let icon else { return }
                if icon.hasPrefix("data:") { dataURL = icon; return }
                guard let url = URL(string: icon), ["http", "https"].contains(url.scheme ?? ""),
                      let (data, response) = try? await URLSession.shared.data(from: url) else { return }
                let type = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type")?.split(separator: ";").first.map(String.init)
                    ?? (url.pathExtension.lowercased() == "svg" ? "image/svg+xml" : "image/png")
                let mime = type.contains("svg") || url.pathExtension.lowercased() == "svg" ? "image/svg+xml" : type
                dataURL = "data:\(mime);base64,\(data.base64EncodedString())"
            }
    }
}
