#if os(iOS)
import SwiftUI

/// Settings > Plugins setup on iPhone and iPad, as the web's "Choose your
/// plugins" window: the default indexes' plugins, one row per plugin with what
/// it does, nothing ticked; a plugin that needs another offers to tick it;
/// Install selected installs them one after the other, dependencies first, and
/// shows each one's progress; then the Coder step when Coder was picked.
struct PluginSetupView: View {
    @Environment(HarnessStore.self) private var store
    @State private var groups: [PluginSetup.Group]?
    @State private var selected: Set<String> = []
    @State private var progress: [String: String] = [:]   // waiting | installing | done | restart | already | failed
    @State private var problems: [String: String] = [:]
    @State private var installing = false
    @State private var finished = false
    @State private var coder: JSONValue?
    @State private var coderURL = ""
    @State private var coderToken = ""
    @State private var coderSaved = false
    @State private var error: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        PageList {
            Group {
                Section {
                    Text("Pick the plugins you want. Each one adds features to Vertex; you can turn them off or remove them later in Plugins.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let groups {
                    if groups.isEmpty { Section { Text("The default plugin indexes list no plugins.").foregroundStyle(Theme.secondary) } }
                    let missing = PluginSetup.missing(selected, groups)
                    Section {
                        ForEach(groups) { g in row(g, missing: missing[g.id] ?? [], all: groups) }
                    }
                    if finished { Section { Text(summary).foregroundStyle(Theme.secondary) } }
                    if finished && showsCoder { coderSection }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Plugins setup").navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            if let groups, !groups.isEmpty, !finished || !selected.isEmpty {
                Button {
                    Task { await install() }
                } label: {
                    Text(installing ? "Installing…" : selected.isEmpty ? "Choose plugins to install" : "Install selected (\(selected.count))")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.dsPrimary)
                .disabled(installing || selected.isEmpty)
                .padding(.horizontal, Space.l).padding(.vertical, Space.s)
                .background(Theme.groupedBg)
                .accessibilityIdentifier("setup.install")
            }
        }
        .task { await load() }
        .onDisappear { Task { await markDone() } }
    }

    private func row(_ g: PluginSetup.Group, missing: [String], all: [PluginSetup.Group]) -> some View {
        let done = g.installed == "all"
        return VStack(alignment: .leading, spacing: Space.s) {
            HStack(alignment: .top, spacing: Space.m) {
                MarketIcon(icon: g.icon)
                VStack(alignment: .leading, spacing: 3) {
                    Text(g.title).font(Typo.bodyStrong)
                    if let s = g.summary, !s.isEmpty { Text(s).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    if !g.labels.isEmpty { Text(g.labels.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                    if let p = progress[g.id] { status(p, g.id) }
                }
                Spacer(minLength: Space.s)
                if done {
                    Text("Installed").font(Typo.footnote).foregroundStyle(Theme.secondary)
                } else {
                    Toggle(isOn: Binding(get: { selected.contains(g.id) }, set: { on in
                        if on { selected.insert(g.id) } else { selected.remove(g.id) }
                    })) { EmptyView() }
                    .accessibilityLabel(g.title).fixedSize().disabled(installing)
                    .accessibilityIdentifier("setup.pick.\(g.id)")
                }
            }
            if !missing.isEmpty {
                let names = missing.compactMap { m in all.first { $0.id == m }?.title }.joined(separator: ", ")
                Button("Needs \(names): tick it") { selected = PluginSetup.withDependencies(selected, g.id, all) }
                    .font(Typo.footnote).disabled(installing)
            }
        }
        .padding(.vertical, 2)
    }

    @ViewBuilder private func status(_ p: String, _ id: String) -> some View {
        switch p {
        case "installing": Label("Installing…", systemImage: "arrow.down.circle").font(Typo.caption).foregroundStyle(Theme.accent)
        case "done": Label("Installed", systemImage: "checkmark.circle.fill").font(Typo.caption).foregroundStyle(Theme.success)
        case "restart": Label("Installed, loads after a restart", systemImage: "clock").font(Typo.caption).foregroundStyle(Theme.warnText)
        case "already": Label("Already installed", systemImage: "checkmark.circle").font(Typo.caption).foregroundStyle(Theme.secondary)
        case "failed": Text(problems[id] ?? "Not installed").font(Typo.caption).foregroundStyle(Theme.danger)
        default: Text("Waiting").font(Typo.caption).foregroundStyle(Theme.tertiary)
        }
    }

    private var summary: String {
        let values = progress.values
        if values.contains("failed") { return "Some plugins were not installed. Try again here, or install them from Plugins, Discover." }
        if values.contains("restart") { return "Some plugins load only after your Vertex restarts." }
        if values.contains("done") { return "You are all set. Your new plugins are in the menu." }
        return "Nothing was installed."
    }

    private var showsCoder: Bool {
        coder?["available"]?.bool == true && ["done", "restart", "already"].contains(progress["coder"] ?? "")
    }

    private var coderSection: some View {
        Section {
            TextField("https://coder.example.com", text: $coderURL).keyboardType(.URL)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
            SecureField(coder?["tokenSet"]?.bool == true ? "Token (saved; enter a new one to replace it)" : "Your Coder token", text: $coderToken)
            if let url = PluginSetup.coderTokensURL(coderURL) {
                Button("Get a token in Coder", systemImage: "arrow.up.right.square") { openURL(url) }
            }
            Button(coderSaved ? "Saved" : "Save") { Task { await saveCoder() } }
                .disabled(coderURL.isEmpty || coderToken.isEmpty || coderSaved)
        } header: {
            Text("Coder dev box")
        } footer: {
            Text("The Coder dev box works in workspaces of your own Coder account. Vertex saves the address and token in the plugin's settings.")
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            func e(_ n: String, _ t: String, _ d: String, _ k: String) -> JSONValue {
                ["name": .string(n), "title": .string(t), "description": .string(d), "metadata": ["keywords": [.string("vertex-plugin:" + k)]],
                 "defaultVersion": "1.0.0", "versions": [["version": "1.0.0", "install": ["spec": .string(n + "@1.0.0")]]]]
            }
            groups = PluginSetup.groups([e("@local/projects", "Projects", "Projects with memory, threads and settings.", "projects"),
                                         e("@local/artifacts", "Artifacts", "Docs, sheets, slides and pages you make with the agent.", "artifacts"),
                                         e("@local/skills", "Skills", "Create and install skills.", "skills")].compactMap(PluginSetup.Bundle.init))
            selected = ["artifacts"]
            return
        }
        #endif
        do {
            let state = try await store.rpc.http("GET", PluginSetup.statePath)
            coder = state["coder"]
            coderURL = state.at("coder.url")?.string.flatMap { $0.isEmpty ? nil : $0 } ?? state.at("coder.suggestedUrl")?.string ?? ""
            let wanted = Set(state["indexes"]?.array?.compactMap(\.string) ?? [])
            let listed = PluginMarket.Index.parse(try await store.rpc.call("pluginMarket/listIndexes")).map(\.url).filter { wanted.contains($0) }
            var bundles: [PluginSetup.Bundle] = []
            var seen = Set<String>()
            for url in listed {
                var offset = 0
                for pageCount in 1...100 {
                    let page = try await store.rpc.call("pluginMarket/search", PluginMarket.searchArgs(url: url, text: "", offset: offset))
                    for e in page["entries"]?.array ?? [] {
                        if let b = PluginSetup.Bundle(e), seen.insert(b.name).inserted { bundles.append(b) }
                    }
                    guard let next = try PluginMarket.nextOffset(page, after: offset, pageCount: pageCount) else { break }
                    offset = next
                }
            }
            groups = PluginSetup.groups(bundles)
            error = nil
        } catch let e { error = e.localizedDescription; if groups == nil { groups = [] } }
    }

    private func install() async {
        guard let groups else { return }
        installing = true
        defer { installing = false }
        let order = PluginSetup.installOrder(selected, groups)
        for id in order { progress[id] = "waiting" }
        var failedPlugins = Set<String>()
        for id in order {
            guard let g = groups.first(where: { $0.id == id }) else { continue }
            if g.needs.contains(where: failedPlugins.contains) {
                progress[id] = "failed"; problems[id] = "Not installed: a plugin it needs failed."; failedPlugins.insert(id); continue
            }
            progress[id] = "installing"
            var restart = false, failure: String?
            let steps = g.bundles.filter { !$0.installed }
            if steps.isEmpty { progress[id] = "already"; continue }
            for b in steps {
                guard let args = b.installArgs else { failure = "No version of \(b.title) works with this Vertex."; break }
                do {
                    let change = try PluginMarket.installResult(await store.rpc.call("pluginManager/installBundle", args))
                    switch change.application {
                    case "restart-required": restart = true
                    case "failed", "cancelled": failure = change.message
                    default: break
                    }
                } catch let e { failure = e.localizedDescription }
                if failure != nil { break }
            }
            if let failure { progress[id] = "failed"; problems[id] = failure; failedPlugins.insert(id) }
            else { progress[id] = restart ? "restart" : "done" }
        }
        selected = selected.filter { progress[$0] == "failed" }
        finished = true
        await markDone()
        await store.refreshPluginNavigation()
        await load()
    }

    private func saveCoder() async {
        do {
            _ = try await store.rpc.http("POST", PluginSetup.coderPath, json: ["url": .string(coderURL), "token": .string(coderToken)])
            coderSaved = true
            coderToken = ""
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    /// Seen once: the web's window no longer opens by itself.
    private func markDone() async {
        guard store.settingsModel.has(PluginSetup.namespace), store.settingsModel.bool((PluginSetup.namespace, "done")) != true else { return }
        await store.settingsModel.set((PluginSetup.namespace, "done"), true)
    }
}
#endif
