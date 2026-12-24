import SwiftUI

struct PluginUpdateSections: View {
    @Environment(HarnessStore.self) private var store
    let model: PluginUpdates
    let installed: () -> Void
    let changed: () async -> Void
    @State private var selection: [MarketUpdate] = []

    private var call: WebSettings.Call {
        { [store, model] method, args in
            guard store.pluginUpdates === model, store.auth.state == .signedIn else { throw HarnessError.harnessSignedOut }
            return try await store.rpc.call(method, args)
        }
    }

    #if os(macOS)
    private var content: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                if model.reading || model.running { ProgressView().controlSize(.small) }
                Text(headline).font(Typo.bodyStrong)
                Spacer()
                Button {
                    Task { await model.load(fresh: true, call: call) }
                } label: {
                    Label("Check again", systemImage: "arrow.clockwise")
                }
                .buttonStyle(.dsOutline)
                .disabled(model.reading || model.running)
                .accessibilityIdentifier("plugins.updates.check")
                if !model.reading && !model.running && model.items.count > 1 {
                    Button("Update all (\(model.items.count))") { selection = model.items }
                        .buttonStyle(.dsPrimary)
                        .accessibilityIdentifier("plugins.updates.all")
                }
            }
            if let error = model.error { Text(error).foregroundStyle(Theme.danger) }
            if !model.warnings.isEmpty {
                Text(model.warnings.joined(separator: "\n")).font(Typo.footnote).foregroundStyle(Theme.warnText)
            }
            if !model.lastRun.isEmpty {
                if !model.running {
                    let count = model.results.values.filter(\.succeeded).count
                    Text("Last run · \(count) of \(model.lastRun.count) updated").macSectionTitle()
                }
                ForEach(model.lastRun) { item in resultRow(item) }
            }
            if !model.reading && !model.running {
                ForEach(model.items) { item in
                    HStack(spacing: Space.m) {
                        MarketIcon(icon: item.icon)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.title).font(Typo.bodyStrong)
                            Text("\(item.from) → \(item.to)").font(Typo.footnote)
                            Text(item.index).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                        Spacer()
                        Button(model.results[item.name] == nil ? "Update" : "Retry") { selection = [item] }
                            .buttonStyle(.dsOutline)
                            .accessibilityIdentifier("plugins.updates.update.\(item.name)")
                    }
                    .macCard()
                }
            }
        }
    }
    #else
    /// Sections of the Plugins page's list.
    @ViewBuilder private var content: some View {
        Section {
            HStack(spacing: Space.s) {
                if model.reading || model.running { ProgressView() }
                Text(headline).font(Typo.bodyStrong)
                Spacer(minLength: Space.s)
            }
            if let error = model.error { Text(error).foregroundStyle(Theme.danger) }
            if !model.warnings.isEmpty {
                Text(model.warnings.joined(separator: "\n")).font(Typo.footnote).foregroundStyle(Theme.warnText)
            }
            if !model.reading && !model.running && model.items.count > 1 {
                Button("Update all (\(model.items.count))") { selection = model.items }
                    .accessibilityIdentifier("plugins.updates.all")
            }
            Button {
                Task { await model.load(fresh: true, call: call) }
            } label: {
                Label("Check again", systemImage: "arrow.clockwise")
            }
            .disabled(model.reading || model.running)
            .accessibilityIdentifier("plugins.updates.check")
        }
        if !model.lastRun.isEmpty {
            Section(model.running ? "Updating" : "Last run · \(model.results.values.filter(\.succeeded).count) of \(model.lastRun.count) updated") {
                ForEach(model.lastRun) { item in resultRow(item) }
            }
        }
        if !model.reading && !model.running && !model.items.isEmpty {
            Section("Available updates") {
                ForEach(model.items) { item in
                    HStack(spacing: Space.m) {
                        MarketIcon(icon: item.icon)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.title).font(Typo.bodyStrong)
                            Text("\(item.from) → \(item.to)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                            Text(item.index).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                        }
                        Spacer(minLength: Space.s)
                        Button(model.results[item.name] == nil ? "Update" : "Retry") { selection = [item] }
                            .buttonStyle(.bordered).controlSize(.small)
                            .accessibilityIdentifier("plugins.updates.update.\(item.name)")
                    }
                }
            }
        }
    }
    #endif

    var body: some View {
        content
        .task(id: model.revision) { if !Demo.isOn { await model.load(call: call) } }
        .alert(selection.count == 1 ? "Update \(selection.first?.title ?? "plugin")?" : "Update \(selection.count) plugins?",
               isPresented: Binding(get: { !selection.isEmpty }, set: { if !$0 { selection = [] } }),
               presenting: selection) { items in
            Button("Update") {
                Task {
                    await model.run(items, call: call)
                    guard store.pluginUpdates === model else { return }
                    await changed()
                    await store.refreshPluginNavigation()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { items in
            Text(items.count == 1
                 ? "Install version \(items[0].to) from \(items[0].index)? Plugins run with your account’s access on the server."
                 : "Vertex will update one plugin at a time, starting with dependencies. Plugins run with your account’s access on the server.")
        }
    }

    private var headline: String {
        if model.running { return "Updating \(min(model.results.count + 1, model.lastRun.count)) of \(model.lastRun.count)…" }
        if model.reading { return "Looking for updates…" }
        if model.error != nil { return "Couldn’t check for updates" }
        if model.results.values.contains(where: {
            switch $0 {
            case .broken, .unknown: return true
            default: return false
            }
        }) { return "Update stopped" }
        if model.noIndexes { return "No plugin indexes configured" }
        if model.items.isEmpty { return model.warnings.isEmpty ? "Your plugins are up to date" : "Some indexes couldn’t be checked" }
        return model.items.count == 1 ? "1 update available" : "\(model.items.count) updates available"
    }

    private func resultRow(_ item: MarketUpdate) -> some View {
        let result = model.results[item.name]
        let current = model.lastRun.first { model.results[$0.name] == nil }?.name == item.name
        return HStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(item.title).font(Typo.bodyStrong)
                Text(detail(item, result, current)).font(Typo.footnote)
                    .foregroundStyle(result?.succeeded == false ? Theme.danger : Theme.secondary)
            }
            Spacer()
            if case .broken = result { Button("Show installed", action: installed) }
            if result?.succeeded == true { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent) }
        }
        .accessibilityElement(children: .contain)
    }

    private func detail(_ item: MarketUpdate, _ result: MarketUpdateResult?, _ current: Bool) -> String {
        switch result {
        case .updated: return "Updated to \(item.to)"
        case .restart: return "Updated to \(item.to). Takes effect after the server restarts."
        case .failed(let reason, let restored): return (restored ? "Previous version restored. " : "Update failed. ") + reason
        case .broken(let reason): return "Stopped. The previous version couldn’t be restored. " + reason
        case .unknown(let reason): return "Stopped. The server didn’t confirm the update. " + reason
        case .skipped(let name): return "Skipped because \(name) didn’t update."
        case .stopped: return "Not started"
        case nil:
            guard current else { return "Waiting" }
            switch model.step {
            case "removing": return "Removing \(item.from)…"
            case "installing": return "Installing \(item.to)…"
            case "restoring": return "Restoring \(item.from)…"
            default: return "Checking \(item.to)…"
            }
        }
    }
}

extension HarnessStore {
    func refreshPluginNavigation() async {
        await FeatureAvailability.shared.check(self, force: true)
        await loadNav()
        loadWebSidebar()
    }
}
