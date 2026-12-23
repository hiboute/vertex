import SwiftUI

#if os(iOS)
/// The plugin chips over the composer, as the web's composer toolbar
/// (`conversation.input.left`): the Sub-agents chip (plugins/subagent-models)
/// and the Adapter switch (plugins/harness-adapter). Each shows only while its
/// plugin answers (FeatureAvailability) and has something to offer this chat.
struct ComposerPluginChips: View {
    /// The chat the chips act on.
    var sessionId: String
    /// The chat is working: the Adapter switch waits for the turn to end.
    var running: Bool

    @Environment(HarnessStore.self) private var store
    @State private var subagents: SubagentModels.State?
    @State private var adapter: HarnessAdapter.State?
    @State private var busy = false
    @State private var failure: String?

    private var subagentsOn: Bool { FeatureAvailability.shared.offers(.subagentModels) }
    private var adapterOn: Bool { FeatureAvailability.shared.offers(.harnessAdapter) }
    private var showsSubagents: Bool { subagentsOn && subagents?.shown == true }
    private var showsAdapter: Bool { adapterOn && adapter?.available == true }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if showsSubagents || showsAdapter {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if showsSubagents, let subagents {
                            SubagentModelsChip(state: subagents, busy: busy) { route in pick(route) }
                        }
                        if showsAdapter, let adapter { adapterChip(adapter) }
                    }
                    .padding(.horizontal, Space.l)
                }
            }
            if let failure {
                Text(failure).font(Typo.footnote).foregroundStyle(Theme.danger)
                    .padding(.horizontal, Space.l)
                    .accessibilityIdentifier("composer.pluginChips.error")
            }
        }
        .task(id: sessionId) {
            subagents = nil; adapter = nil; failure = nil
            await load()
            // The Sparks may load another recipe: the switch is asked again every 20 s.
            while !Task.isCancelled, adapterOn {
                try? await Task.sleep(for: .seconds(20))
                if !Task.isCancelled { await loadAdapter() }
            }
        }
        .onChange(of: running) { _, now in
            // A turn may have moved the chat to another model.
            if !now { Task { await loadAdapter() } }
        }
    }

    private func adapterChip(_ a: HarnessAdapter.State) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "bolt.horizontal.circle").foregroundStyle(a.on ? Theme.success : Theme.secondary)
            Text("Adapter").font(Typo.callout).foregroundStyle(a.on ? Theme.ink : Theme.secondary)
            Toggle(isOn: Binding(get: { a.on }, set: { toggleAdapter($0) })) { EmptyView() }
                .accessibilityLabel(a.name)
                .accessibilityHint(a.detail)
                .fixedSize()
                .scaleEffect(0.75)
                .frame(width: 40, height: 24)
                .disabled(busy || running)
                .accessibilityIdentifier("composer.adapter")
        }
        .padding(.leading, Space.m).padding(.trailing, Space.xs).frame(height: 34)
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
    }

    // MARK: Calls

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            subagents = SubagentModels.demo
            adapter = HarnessAdapter.demo
            return
        }
        #endif
        async let s: Void = loadSubagents()
        async let a: Void = loadAdapter()
        _ = await (s, a)
    }

    private func loadSubagents() async {
        guard subagentsOn else { return }
        do { subagents = try await SubagentModels.state(store.rpc, sessionId: sessionId) }
        catch { FeatureAvailability.shared.note(error, for: .subagentModels) }
    }

    private func loadAdapter() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        guard adapterOn else { return }
        do { adapter = try await HarnessAdapter.state(store.rpc, sessionId: sessionId) }
        catch {
            if !FeatureAvailability.shared.note(error, for: .harnessAdapter) { adapter = nil }
        }
    }

    private func pick(_ route: SubagentModels.Route?) {
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            #if DEBUG
            if Demo.isOn {
                subagents?.enabled = route != nil
                subagents?.provider = route?.provider
                subagents?.model = route?.model
                return
            }
            #endif
            do { subagents = try await SubagentModels.pick(store.rpc, sessionId: sessionId, route: route) }
            catch { failure = "Could not save: \(error.localizedDescription)" }
        }
    }

    private func toggleAdapter(_ on: Bool) {
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            #if DEBUG
            if Demo.isOn { adapter?.on = on; return }
            #endif
            do { adapter = try await HarnessAdapter.set(store.rpc, sessionId: sessionId, on: on) }
            catch { failure = error.localizedDescription }
        }
    }
}

/// The Sub-agents chip: a menu with Off, then the models by provider, a check on
/// the current one, and the web's hint. Read-only in a sub-agent's own chat.
struct SubagentModelsChip: View {
    var state: SubagentModels.State
    var busy = false
    /// The pick: nil for Off.
    var pick: (SubagentModels.Route?) -> Void

    var body: some View {
        Menu {
            Button { pick(nil) } label: {
                if state.enabled { Text("Off") } else { Label("Off", systemImage: "checkmark") }
                Text(SubagentModels.offHint)
            }
            ForEach(state.groups) { group in
                Section(group.name) {
                    ForEach(group.routes) { r in
                        Button { pick(r) } label: {
                            if state.isPicked(r) { Label(r.name, systemImage: "checkmark") } else { Text(r.name) }
                            if !r.allowed { Text("Not available in this chat: start a new chat to use it") }
                            else if r.name != r.model { Text(r.model) }
                        }
                        .disabled(!r.allowed)
                    }
                }
            }
            Section { Text(SubagentModels.hint) }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "point.3.connected.trianglepath.dotted")
                    .foregroundStyle(state.enabled ? Theme.brand : Theme.secondary)
                Text(state.label).font(Typo.callout).lineLimit(1)
                    .foregroundStyle(state.enabled ? Theme.ink : Theme.secondary)
                if !state.readOnly {
                    Image(systemName: "chevron.down").font(.scaled(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
                }
            }
            .padding(.horizontal, Space.m).frame(height: 34)
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .disabled(state.readOnly || busy)
        .accessibilityLabel(state.label)
        .accessibilityHint(state.readOnly ? SubagentModels.readOnlyHint : "Custom sub-agents run on another model you pick.")
        .accessibilityIdentifier("composer.subagents")
    }
}

/// The new-session screen's Sub-agents chip: the pick waits on this screen and
/// is saved for the session once it is made, before its first message.
struct PendingSubagentModelsChip: View {
    @Binding var choice: SubagentModels.Route?
    /// On a row of its own: the screen's side margins and a gap under it, only while shown.
    var ownRow = false
    @Environment(HarnessStore.self) private var store
    @State private var state: SubagentModels.State?
    /// Asks the plugin for the routes with a session id no chat has yet.
    @State private var probeId = "draft-" + UUID().uuidString.lowercased()

    var body: some View {
        Group {
            if FeatureAvailability.shared.offers(.subagentModels), let s = state, s.shown {
                if ownRow {
                    SubagentModelsChip(state: s.picking(choice)) { choice = $0 }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Space.l).padding(.bottom, Space.s)
                } else {
                    SubagentModelsChip(state: s.picking(choice)) { choice = $0 }
                }
            }
        }
        .task {
            #if DEBUG
            if Demo.isOn { var s = SubagentModels.demo; s.enabled = false; state = s; return }
            #endif
            guard FeatureAvailability.shared.offers(.subagentModels) else { return }
            do { state = try await SubagentModels.state(store.rpc, sessionId: probeId) }
            catch { FeatureAvailability.shared.note(error, for: .subagentModels) }
        }
    }

    /// Saves the pick for the new session (nothing when Off).
    @MainActor static func apply(_ choice: SubagentModels.Route?, sessionId: String, store: HarnessStore) async {
        guard let choice else { return }
        do { _ = try await SubagentModels.pick(store.rpc, sessionId: sessionId, route: choice) }
        catch { store.report(error) }
    }
}
#endif
