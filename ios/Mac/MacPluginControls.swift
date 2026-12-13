import SwiftUI

struct MacPluginLabel: View {
    var artwork: PluginArtwork.Source
    var title: String
    var summary: String?
    var experimental = false
    var problem = false

    var body: some View {
        HStack(spacing: 14) {
            PluginArtwork(source: artwork)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(title).font(.ui(size: 14, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    if experimental { badge("Experimental", Theme.accentText) }
                    if problem { badge("Problem", Theme.danger) }
                }
                if let summary, !summary.isEmpty {
                    Text(summary).font(.ui(size: 13)).foregroundStyle(Theme.tertiary).lineLimit(1).help(summary)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func badge(_ text: String, _ color: Color) -> some View {
        Text(text).font(.ui(size: 10)).foregroundStyle(color)
            .padding(.horizontal, 7).frame(height: 18).background(color.opacity(0.13), in: Capsule()).fixedSize()
    }
}

struct MacAddPluginButton: View {
    let compact: Bool
    let add: () -> Void
    let menu: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: add) {
                HStack(spacing: 6) {
                    Image(systemName: "plus").font(.ui(size: 12))
                    if !compact { Text("Add plugin").font(.ui(size: 14)) }
                }.padding(.horizontal, 12).frame(height: 32).contentShape(Rectangle())
            }
            .accessibilityLabel("Add plugin").accessibilityIdentifier("plugins.add")
            Rectangle().fill(.white.opacity(0.28)).frame(width: 1, height: 22)
            Button(action: menu) {
                Image(systemName: "chevron.down").font(.ui(size: 9))
                    .frame(width: 31, height: 32).contentShape(Rectangle())
            }.accessibilityLabel("More plugin actions").accessibilityIdentifier("plugins.add.menu")
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.usesBrandGradient ? Color.white : Theme.onAccent)
        .background(Theme.primaryFill, in: RoundedRectangle(cornerRadius: 6))
    }
}

struct MacAddPlugin: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var spec = ""
    @State private var installing = false
    @State private var error: String?
    let installed: (String?) async -> Void

    private var package: String { spec.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Add plugin").font(.vertexHeading(22))
            TextField("Package name or install spec", text: $spec).textFieldStyle(.roundedBorder).disabled(installing)
            Text("Only install plugins you trust. The plugin will be enabled and can run with your account’s access on the server.")
                .foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            if let error { Text(error).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(.dsOutline).keyboardShortcut(.cancelAction).disabled(installing)
                Button(installing ? "Installing…" : "Install and enable") { Task { await install() } }
                    .buttonStyle(.dsPrimary).disabled(installing || package.isEmpty)
            }
        }
        .font(.ui(size: 14)).padding(24).frame(width: 460).background(Theme.bg)
        .interactiveDismissDisabled(installing)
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
        } catch { self.error = error.localizedDescription }
    }
}

#if DEBUG
extension Demo {
    static var desktopBundles: [JSONValue] {
        func plugin(_ name: String, _ title: String, _ summary: String, on: Bool = false) -> JSONValue {
            ["name": .string("@deepseek-ai/dsh-" + name), "official": true, "enabled": .bool(on),
             "meta": ["title": .string(title), "description": .string(summary)]]
        }
        return bundles.filter { $0["official"]?.bool != true } + [
            plugin("experimental-voice-input-bundle", "Voice input", "Dictate with DeepSeek cloud recognition through a DeepSeek account or API key, or download the local SenseVoice model."),
            plugin("read-aloud-bundle", "Read aloud", "Read assistant replies aloud with DeepSeek cloud speech synthesis through a DeepSeek account or API key. Synthesis is billed per character."),
            plugin("experimental-plugin-market-bundle", "Custom plugin indexes", "Adds a Discover tab to Plugins, where you browse and install plugins from plugin indexes you add.", on: true),
            plugin("experimental-auto-review", "Auto authorization review", "A model checks each tool call against what you asked for and holds others for approval."),
            plugin("experimental-forge-bundle", "Change requests & worktrees", "Review changes and follow checks alongside your conversation."),
            plugin("client-ui-connectors", "Connectors", "View and install official connectors in Plugins."),
            plugin("experimental-session-titles-bundle", "Conversation-following titles", "Update a session’s title when the main task changes.", on: true),
            plugin("session-auto-resume", "Session auto-resume", "Continue active sessions after a restart.", on: true),
            plugin("experimental-inspector-profile", "Developer tools", "Inspect sessions, events and plugin state."),
            ["name": "@local/vertex-skills", "installed": true, "enabled": true, "meta": ["title": "Skills"]]
        ]
    }
}
#endif
