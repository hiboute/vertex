#if os(iOS)
import SwiftUI

/// One plugin's page on iPhone and iPad, as the web's plugin detail: its switch,
/// version and source, the plugins it adds, its settings forms, and Uninstall.
struct PluginBundleDetail: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let bundle: PluginBundle
    let settings: HarnessSettings
    let manageable: Bool
    /// After a change: the Plugins page reads its plugins again (and shows the message).
    let changed: (String?) async -> Void
    @State private var enabled: Bool?
    @State private var busy = false
    @State private var error: String?
    @State private var notice: String?
    @State private var removing = false

    private var namespaces: [SettingsNamespace] { settings.namespaces.filter { bundle.entryIDs.contains($0.ns) } }

    var body: some View {
        PageList {
            Group {
                Section {
                    PluginRowLabel(artwork: .manifest(bundle.iconDataURL), title: bundle.title, summary: nil,
                                   experimental: bundle.isExperimental, problem: bundle.error)
                    if let summary = bundle.summary, !summary.isEmpty { Text(summary).textSelection(.enabled) }
                    Toggle("On", isOn: Binding(get: { enabled ?? bundle.enabled }, set: { on in Task { await set(on) } }))
                        .disabled(!manageable || !bundle.canToggle || busy)
                        .accessibilityIdentifier("plugins.detail.enabled")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let notice { Section { Label(notice, systemImage: "info.circle").font(Typo.footnote).foregroundStyle(Theme.warnText) } }
                if let problem = bundle.error { Section("Problem") { Text(problem).foregroundStyle(Theme.danger).textSelection(.enabled) } }
                if let reason = bundle.readOnlyReason { Section { Text(reason).foregroundStyle(Theme.secondary) } }
                if CoderConnectionSection.handles(bundle), enabled ?? bundle.enabled { CoderConnectionSection() }
                if !namespaces.isEmpty {
                    Section("Settings") {
                        ForEach(namespaces) { ns in
                            NavigationLink(ns.title) {
                                NamespaceForm(namespace: ns, writable: settings.writable) { await changed(nil) }
                            }
                        }
                    }
                }
                if !bundle.rowTitles.isEmpty {
                    Section("Adds") {
                        ForEach(Array(bundle.rowTitles.enumerated()), id: \.offset) { _, title in Text(title) }
                    }
                }
                Section("About") {
                    LabeledContent("Package", value: bundle.name)
                    if let v = bundle.version { LabeledContent("Version", value: v) }
                    if let s = bundle.source { LabeledContent("Source") { Text(s).lineLimit(3).textSelection(.enabled) } }
                }
                if bundle.removable && manageable {
                    Section {
                        Button("Uninstall", systemImage: "trash", role: .destructive) { removing = true }
                            .disabled(busy)
                            .accessibilityIdentifier("plugins.detail.uninstall")
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(bundle.title).navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Uninstall \(bundle.title)?", isPresented: $removing, titleVisibility: .visible) {
            Button("Uninstall", role: .destructive) { Task { await uninstall() } }
        } message: {
            Text("It is removed from your profile. You can install it again from Discover.")
        }
    }

    private func set(_ on: Bool) async {
        busy = true
        defer { busy = false }
        do {
            let change = PluginChange(try await store.rpc.call("pluginManager/setBundleEnabled", ["name": .string(bundle.name), "enabled": .bool(on)]))
            if change.application == "failed" || change.application == "cancelled" {
                error = change.message
            } else {
                enabled = on
                notice = change.message
                error = nil
            }
            await changed(change.message)
        } catch let e { error = e.localizedDescription }
    }

    private func uninstall() async {
        busy = true
        defer { busy = false }
        do {
            let change = PluginChange(try await store.rpc.call("pluginManager/removeBundle", ["name": .string(bundle.name)]))
            if change.application == "failed" || change.application == "cancelled" { error = change.message; return }
            await changed(change.message ?? "Uninstalled \(bundle.title).")
            await store.refreshPluginNavigation()
            dismiss()
        } catch let e { error = e.localizedDescription }
    }
}

/// "Add from a package": install a plugin by its package name or install spec
/// (`pluginManager/installBundle`), turned on once installed.
struct AddPluginSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var spec = ""
    @State private var installing = false
    @State private var error: String?
    let installed: (String?) async -> Void

    private var package: String { spec.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Package name or install spec", text: $spec)
                        .autocorrectionDisabled().textInputAutocapitalization(.never).disabled(installing)
                        .accessibilityIdentifier("plugins.add.spec")
                } footer: {
                    Text("Only install plugins you trust. The plugin will be enabled and can run with your account’s access on the server.")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .navigationTitle("Add plugin").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(installing) }
                ToolbarItem(placement: .confirmationAction) {
                    if installing { ProgressView() } else {
                        Button("Install") { Task { await install() } }.disabled(package.isEmpty)
                            .accessibilityIdentifier("plugins.add.install")
                    }
                }
            }
            .interactiveDismissDisabled(installing)
        }
        .presentationDetents([.medium, .large])
    }

    private func install() async {
        installing = true
        defer { installing = false }
        do {
            let args: JSONValue = ["spec": .string(package), "options": ["enabled": true, "requestId": .string(UUID().uuidString.lowercased())]]
            let result = try PluginMarket.installResult(await store.rpc.call("pluginManager/installBundle", args))
            if ["failed", "cancelled"].contains(result.application) { error = result.message; return }
            await installed(result.message ?? "Installed \(package).")
            dismiss()
        } catch let e { error = e.localizedDescription }
    }
}
#endif
