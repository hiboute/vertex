import SwiftUI

/// Settings, as the web dialog: one row per pane (General, Models, Built-in
/// plugins, MCP connectors, Agent presets, Notify me, Message Edit), each a
/// native page on the same server settings, then the app's own: the server it
/// talks to and the DGX console.
struct SettingsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @AppStorage("displayName") private var displayName = ""
    /// Pages pushed by name: only the demo screens push one at launch.
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            Form {
                Group {
                    AccountSection { Task { await store.auth.signOut(); dismiss() } }
                    if store.account == nil {
                        Section("You") { TextField("Display name", text: $displayName) }
                    }
                    Section {
                        pane("General", "gearshape", id: "general") { GeneralPane(model: store.settingsModel) }
                        pane("Models", "cpu", id: "models") { ModelsPane(model: store.settingsModel) }
                        pane("Built-in plugins", "puzzlepiece.extension", id: "plugins") { PluginsView(embedded: true) }
                        pane("MCP connectors", "powerplug", id: "connectors") { ConnectorsView(embedded: true) }
                        pane("Agent presets", "person.2.badge.gearshape", id: "presets") { AgentPresetsPane(model: store.settingsModel) }
                        pane("Notify me", "bell.badge", id: "notify") { NotifyMePane() }
                        pane("Message Edit", "pencil.and.list.clipboard", id: "messageEdit") { MessageEditPane() }
                    } header: {
                        Text("Vertex")
                    } footer: {
                        Text("The same settings as the web app's: a change here shows there, and the other way round.")
                    }
                    #if os(iOS)
                    // The Mac has these in its own Settings window.
                    if store.offersPluginSetup || store.account?.isAdmin == true {
                        Section {
                            if store.offersPluginSetup {
                                pane("Plugins setup", "checklist", id: "vertex-onboarding") { PluginSetupView() }
                            }
                            if store.account?.isAdmin == true {
                                pane("Plugins for everyone", "shippingbox", id: "harness-plugin-versions") { PluginVersionsView() }
                                pane("Theme for everyone", "paintpalette", id: "harness-theme") { ThemeForEveryoneView() }
                                pane("Brand", "seal", id: "harness-brand") { BrandView() }
                            }
                        } header: {
                            Text("Plugins")
                        } footer: {
                            if store.account?.isAdmin == true { Text("Plugins for everyone, Theme for everyone and Brand change every person's Vertex.") }
                        }
                    }
                    #endif
                    Section {
                        NavigationLink("All server settings") { HarnessSettingsView() }
                        GitHubAccountRow()
                    } header: {
                        Text("Advanced")
                    } footer: {
                        Text("Every configurable plugin of the host, field by field.")
                    }
                    Section {
                        LabeledContent("Address", value: Config.baseURL.host() ?? "")
                        LabeledContent("Connection", value: connection)
                        LabeledContent("Host home", value: store.home ?? "unknown")
                        Button("Change server", role: .destructive) {
                            Task {
                                await store.auth.signOut()
                                Config.setServer(nil)
                                dismiss()
                            }
                        }
                        .accessibilityIdentifier("settings.changeServer")
                    } header: {
                        Text("Server")
                    } footer: {
                        Text("Changing server signs you out here; you connect and sign in again.")
                    }
                    if DGXConsole.isAvailable { DGXSettingsSection() }
                    Section {
                        LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .navigationDestination(for: String.self) { page in
                switch page {
                case "plugin-setup": PluginSetupView()
                case "plugin-versions": PluginVersionsView()
                case "brand": BrandView()
                default: ThemeForEveryoneView()
                }
            }
            #endif
            #if os(iOS) && DEBUG
            .onAppear { if Demo.isOn, path.isEmpty, ["plugin-setup", "plugin-versions", "theme-everyone", "brand"].contains(Demo.screen ?? "") { path = [Demo.screen ?? ""] } }
            #endif
            .toolbar { DoneToolbarItem() }
            .task { if store.settingsModel.settings == nil { await store.settingsModel.load() } }
        }
    }

    private func pane<D: View>(_ title: String, _ icon: String, id: String, @ViewBuilder _ destination: @escaping () -> D) -> some View {
        NavigationLink { destination() } label: { Label(title, systemImage: icon) }
            .accessibilityIdentifier("settings.\(id)")
    }

    private var connection: String {
        switch store.mux.status {
        case .connected: "Connected"
        case .connecting: "Connecting"
        case .waiting: "Reconnecting"
        case .idle: "Offline"
        }
    }
}

// MARK: General

/// Settings > General: every row of the web's General, on the same namespaces.
/// A pick saves at once, as on the web.
struct GeneralPane: View {
    var model: SettingsModel
    @Environment(HarnessStore.self) private var store
    @State private var catalog: WebSettings.PermissionCatalog?
    @State private var error: String?
    @State private var confirmFullAccess = false
    @State private var moreFonts = false

    var body: some View {
        Form {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("general.error") }
                if let e = model.error, model.settings == nil { Text(e).foregroundStyle(Theme.danger) }
                if model.settings != nil && !model.writable {
                    Label("This deployment stores settings read-only.", systemImage: "lock").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                Section {
                    if model.has("permission") {
                        Picker("Permission", selection: permission) {
                            ForEach(catalog?.options ?? []) { Text($0.label).tag($0.value) }
                        }
                        .accessibilityIdentifier("general.permission")
                    } else {
                        LabeledContent("Permission", value: "Unavailable")
                    }
                } footer: { Text("Choose the default permission mode for new sessions") }

                Section {
                    Picker("Language", selection: string(WebSettings.Key.language, fallback: "en")) {
                        ForEach(WebSettings.languages) { Text($0.label).tag($0.value) }
                    }
                    Picker("Appearance", selection: string(WebSettings.Key.appearance, fallback: "system")) {
                        ForEach(WebSettings.appearances) { Text($0.label).tag($0.value) }
                    }
                    .accessibilityIdentifier("general.appearance")
                } footer: { Text("Language applies to the web app; this app is in English.") }

                Section {
                    Stepper(value: int(WebSettings.Key.fontSize, fallback: 14), in: 10...22) {
                        LabeledContent("Font size", value: "\(model.int(WebSettings.Key.fontSize) ?? 14) px")
                    }
                    .accessibilityIdentifier("general.fontSize")
                    DisclosureGroup("More font settings", isExpanded: $moreFonts) {
                        Stepper(value: int(WebSettings.Key.codeFontSize, fallback: 11), in: 10...16) {
                            LabeledContent("Code font size", value: "\(model.int(WebSettings.Key.codeFontSize) ?? 11) px")
                        }
                        Stepper(value: int(WebSettings.Key.terminalFontSize, fallback: 13), in: 10...20) {
                            LabeledContent("Terminal font size", value: "\(model.int(WebSettings.Key.terminalFontSize) ?? 13) px")
                        }
                        FontField(title: "Text font", key: WebSettings.Key.textFont, model: model, error: $error)
                        FontField(title: "Code font", key: WebSettings.Key.codeFont, model: model, error: $error)
                        FontField(title: "Terminal font", key: WebSettings.Key.terminalFont, model: model, error: $error)
                    }
                    .accessibilityIdentifier("general.moreFonts")
                } footer: {
                    Text("Only affects conversation content. Code size applies to code blocks and tool output; fonts and the terminal apply to the web app.")
                }

                Section {
                    Picker("Work details", selection: Binding(
                        get: { WebSettings.transcriptView(model.string(WebSettings.Key.transcriptView)) },
                        set: { v in save(WebSettings.Key.transcriptView, .string(v)) })) {
                        ForEach(WebSettings.transcriptViews) { Text($0.label).tag($0.value) }
                    }
                    .accessibilityIdentifier("general.workDetails")
                    Picker("When to Collapse Work Details", selection: string(WebSettings.Key.collapseTiming, fallback: "completion")) {
                        ForEach(WebSettings.collapseTimings) { Text($0.label).tag($0.value) }
                    }
                } footer: { Text("Choose how much detail to show for tool calls, and when to automatically collapse it.") }

                Section {
                    Toggle("Show coding view", isOn: bool(WebSettings.Key.codingView, fallback: true))
                        .accessibilityIdentifier("general.codingView")
                } footer: { Text("Shows trajectory, code diffs, and all Agent presets") }

                Section {
                    Picker("Send behavior while busy", selection: string(WebSettings.Key.busyEnter, fallback: "queue")) {
                        ForEach(WebSettings.busyEnters) { Text($0.label).tag($0.value) }
                    }
                    .accessibilityIdentifier("general.busyEnter")
                } footer: {
                    #if os(macOS)
                    Text("What Return does while the agent is running. ⌘Return does the other one.")
                    #else
                    Text("What Send does while the agent is running. Touch and hold Send for the other behavior.")
                    #endif
                }

                Section {
                    Picker("Performance & usage", selection: string(WebSettings.Key.performanceUsage, fallback: "detailed")) {
                        ForEach(WebSettings.performanceUsages) { Text($0.label).tag($0.value) }
                    }
                } footer: { Text("Choose how much performance and usage information to show") }

                if model.has("session-log-deepseek") {
                    Section {
                        Toggle("Upload Session Log when using the official model API", isOn: bool(WebSettings.Key.sessionLog, fallback: true))
                    } footer: { Text("Help improve DeepSeek models and products.") }
                }

                Section {
                    LabeledContent("Keyboard shortcuts", value: "Web app")
                } footer: {
                    Text("Shortcuts are kept per browser: edit them in the web app's Settings. A hardware keyboard uses the app's own.")
                }
            }
            .dsRows()
            .disabled(!model.writable)
        }
        .dsGroupedList()
        .overlay { if model.settings == nil && model.error == nil { ProgressView() } }
        .navigationTitle("General").navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task { await reload() }
        .alert("Enable Full access?", isPresented: $confirmFullAccess) {
            Button("Cancel", role: .cancel) {}
            Button("Enable Full access", role: .destructive) { save(WebSettings.Key.permission, "danger-full-access") }
        } message: {
            Text("Full access lets new sessions reduce confirmation steps and perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust subsequent tasks.")
        }
    }

    private func reload() async {
        await model.load()
        catalog = (try? await model.call("permissionPresets/catalog", .object([:]))).map(WebSettings.PermissionCatalog.init)
    }

    private var permission: Binding<String> {
        Binding(get: { model.string(WebSettings.Key.permission) ?? catalog?.defaultPreset ?? "" }, set: { v in
            if v == "danger-full-access" { confirmFullAccess = true } else { save(WebSettings.Key.permission, .string(v)) }
        })
    }

    private func string(_ key: (String, String), fallback: String) -> Binding<String> {
        Binding(get: { model.string(key) ?? fallback }, set: { save(key, .string($0)) })
    }

    private func int(_ key: (String, String), fallback: Int) -> Binding<Int> {
        Binding(get: { model.int(key) ?? fallback }, set: { save(key, .number(Double($0))) })
    }

    private func bool(_ key: (String, String), fallback: Bool) -> Binding<Bool> {
        Binding(get: { model.bool(key) ?? fallback }, set: { save(key, .bool($0)) })
    }

    private func save(_ key: (String, String), _ value: JSONValue) {
        Task { error = await model.set(key, value) }
    }
}

/// A font list: saved when editing ends; empty is the default.
private struct FontField: View {
    var title: String
    var key: (String, String)
    var model: SettingsModel
    @Binding var error: String?
    @State private var text = ""

    var body: some View {
        LabeledContent(title) {
            TextField("Default", text: $text)
                .multilineTextAlignment(.trailing).autocorrectionDisabled().textInputAutocapitalization(.never)
                .onSubmit { Task { error = await model.set(key, .string(text.trimmingCharacters(in: .whitespaces))) } }
        }
        .onAppear { text = model.string(key) ?? "" }
    }
}

// MARK: Agent presets

/// Settings > Agent presets: the roster, the new task default, and each preset's configuration.
struct AgentPresetsPane: View {
    var model: SettingsModel
    @State private var presets: [WebSettings.Preset]?
    @State private var error: String?
    @State private var viewing: PresetConfig?

    struct PresetConfig: Identifiable { var id: String; var title: String; var content: String }

    var body: some View {
        PaneList {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if let presets {
                    let coding = model.bool(WebSettings.Key.codingView) ?? true
                    let shown = presets.filter { coding || !$0.isCodingOnly }
                    let builtIn = shown.filter(\.isBuiltIn), custom = shown.filter { !$0.isBuiltIn }
                    if !builtIn.isEmpty { Section("Built-in") { ForEach(builtIn) { row($0) } } }
                    if !custom.isEmpty { Section("Custom") { ForEach(custom) { row($0) } } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .safeAreaInset(edge: .top) {
            Text("Choose the agent's tools and how it works. Use Standard mode for everyday tasks, or Creator mode to add capabilities to DSH.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
        }
        .overlay { if presets == nil && error == nil { ProgressView() } }
        .navigationTitle("Agent presets").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $viewing) { c in
            #if os(macOS)
            MacViewerSheet(title: "View configuration · \(c.title)", close: { viewing = nil }) { Text(c.content) }
            #else
            NavigationStack {
                ScrollView {
                    Text(c.content).font(Typo.codeSmall).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(Space.l)
                }
                .navigationTitle("View configuration · \(c.title)").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Close") { viewing = nil } } }
            }
            .dsSheet()
            #endif
        }
    }

    private func row(_ p: WebSettings.Preset) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                Text(p.title).font(Typo.bodyStrong)
                if p.isDefault { DSBadge(text: "New task default", tone: .info) }
                if p.broken != nil { DSBadge(text: "Failed to load", tone: .danger) }
            }
            Text(p.detail).font(Typo.footnote).foregroundStyle(Theme.secondary)
            if let b = p.broken { Text(b).font(Typo.footnote).foregroundStyle(Theme.danger) }
            HStack(spacing: Space.m) {
                Button(p.isDefault ? "New task default" : "Set as new task default") { Task { await makeDefault(p) } }
                    .disabled(p.isDefault || p.broken != nil || !model.writable)
                    .accessibilityIdentifier("preset.default.\(p.id)")
                Button("View configuration") { Task { await view(p) } }
                    .accessibilityIdentifier("preset.view.\(p.id)")
            }
            .font(Typo.calloutStrong).buttonStyle(.borderless)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("preset.\(p.id)")
    }

    private func load() async {
        if model.settings == nil { await model.load() }
        do { presets = WebSettings.presets(try await model.call("agentPresets/list", .object([:]))); error = nil }
        catch let e { error = WebSettings.message(e) }
    }

    private func makeDefault(_ p: WebSettings.Preset) async {
        error = await model.update("agent-preset-registry", patch: ["selectedDefault": .string(p.id)])
        await load()
    }

    private func view(_ p: WebSettings.Preset) async {
        do {
            let v = try await model.call("agentPresets/read", ["agentPreset": .string(p.id)])
            viewing = PresetConfig(id: p.id, title: v["name"]?.string ?? p.title, content: v["content"]?.string ?? "")
        } catch let e { error = WebSettings.message(e) }
    }
}

// MARK: Notify me, Message Edit (per browser on the web)

/// Settings > Notify me: the web plugin keeps its options per browser. The app's
/// equivalent is the system's notifications for approvals, questions and finished turns.
struct NotifyMePane: View {
    @AppStorage("notifications") private var notifications = true
    #if os(macOS)
    private static let system = "macOS"
    #else
    private static let system = "iOS"
    #endif

    var body: some View {
        Form {
            Group {
                Section {
                    Toggle("Enable reminders", isOn: $notifications)
                        .accessibilityIdentifier("notify.enabled")
                    Button("Open \(Self.system) notification settings") {
                        if let u = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(u) }
                    }
                } footer: {
                    Text("Get told when the agent needs your input (an approval or a question), or when a reply finishes in the background. Sound, banners and focus modes follow \(Self.system) settings.")
                }
                Section {
                    Text("The web app's Notify me options (sounds, toasts, webhooks) are kept per browser, so they are set in each browser and do not change the app.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Notify me").navigationBarTitleDisplayMode(.inline)
    }
}

/// Settings > Message Edit: the web plugin's edit buttons and their style, per browser.
struct MessageEditPane: View {
    var body: some View {
        Form {
            Group {
                Section {
                    LabeledContent("Edit interface style", value: "Claude")
                    LabeledContent("Remember the version I was viewing", value: "On")
                    LabeledContent("Stop the running reply when I edit", value: "On")
                } footer: {
                    #if os(macOS)
                    Text("Defaults on this deployment. Message Edit keeps its options per browser: change them in the web app's Settings. Here, Edit and Retry are under your own messages.")
                    #else
                    Text("Defaults on this deployment. Message Edit keeps its options per browser: change them in the web app's Settings. They apply to the web's edit and retry buttons, which the app does not have.")
                    #endif
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Message Edit").navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("messageEdit")
    }
}
