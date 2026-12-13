import ServiceManagement
import SwiftUI

/// Settings (⌘, and the account menu), laid out like the Claude desktop app's:
/// a source list on the left, the selected pane on the right. The harness's
/// panes are the same server settings as the web app; the Vertex panes are this
/// Mac's (the harness and Steel addresses, the runner).
struct MacSettingsView: View {
    @Environment(HarnessStore.self) private var store
    @AppStorage("mac.settingsPane") private var selected = Pane.account.rawValue
    @State private var serverSection: MacServerSection?

    enum Pane: String, CaseIterable, Identifiable {
        case account, general, models, plugins, connectors, presets, notify, messageEdit, advanced
        case interface, runner, updates
        var id: String { rawValue }
        var title: String {
            switch self {
            case .account: "Account"
            case .general: "General"
            case .models: "Models"
            case .plugins: "Plugins"
            case .connectors: "MCP connectors"
            case .presets: "Agent presets"
            case .notify: "Notifications"
            case .messageEdit: "Message edit"
            case .advanced: "Advanced"
            case .interface: "Interface"
            case .runner: "Runner"
            case .updates: "Updates"
            }
        }
        var icon: String {
            switch self {
            case .account: "person.crop.circle"
            case .general: "gearshape"
            case .models: "cpu"
            case .plugins: "puzzlepiece.extension"
            case .connectors: "powerplug"
            case .presets: "person.2.badge.gearshape"
            case .notify: "bell.badge"
            case .messageEdit: "pencil.and.list.clipboard"
            case .advanced: "slider.horizontal.3"
            case .interface: "macwindow"
            case .runner: "terminal"
            case .updates: "arrow.down.circle"
            }
        }
        static let harness: [Pane] = [.account, .general, .models, .plugins, .connectors, .presets, .notify, .messageEdit, .advanced]
        static let vertex: [Pane] = [.interface, .runner, .updates]

        /// The optional plugin behind a pane: MCP connectors, and Runner (this Mac serves Runners & environments).
        var feature: ServerFeature? {
            switch self {
            case .connectors: .connectors
            case .runner: .runners
            default: nil
            }
        }

        /// Whether the pane is listed: not when its plugin is known missing.
        @MainActor func isOffered(_ availability: FeatureAvailability) -> Bool {
            feature.map { availability.offers($0) } ?? true
        }
    }

    private var pane: Pane {
        let p = Pane(rawValue: selected) ?? .account
        return p.isOffered(FeatureAvailability.shared) ? p : .account
    }

    /// About 980 x 900, smaller on a small screen.
    static var size: CGSize {
        let v = NSScreen.main?.visibleFrame.size ?? CGSize(width: 1280, height: 800)
        return CGSize(width: min(980, v.width - 120), height: min(900, v.height - 80))
    }

    var body: some View {
        HStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(Pane.harness.filter { $0.isOffered(FeatureAvailability.shared) }) { p in
                        row(p)
                        if p == .plugins && store.offersPluginSetup { serverRow(.setup) }
                    }
                    if store.account?.isAdmin == true {
                        Text("Administration").font(.ui(size: 11, weight: .medium)).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 4)
                        serverRow(.users)
                        serverRow(.brand)
                        serverRow(.versions)
                    }
                    Text("Vertex for Mac").font(.ui(size: 11, weight: .medium)).foregroundStyle(Theme.tertiary)
                        .padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 4)
                    ForEach(Pane.vertex.filter { $0.isOffered(FeatureAvailability.shared) }) { row($0) }
                }
                .padding(10)
            }
            .frame(width: 210)
            .background(Theme.drawerScrim)
            .overlay(alignment: .trailing) { Rectangle().fill(Theme.hairline).frame(width: 1) }
            NavigationStack {
                VStack(alignment: .leading, spacing: 0) {
                    Text(pane.title).font(.vertexHeading()).tracking(-0.28).accessibilityAddTraits(.isHeader).foregroundStyle(Theme.ink)
                        .padding(.horizontal, pane == .plugins || pane == .connectors ? MacLayout.gutter : 32).padding(.top, 18).padding(.bottom, 2)
                    detail
                }
                .navigationTitle("Settings")
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(Theme.bg)
            }
            .id(pane)
        }
        // Use the screen: tall enough that panes show whole, resizable from there.
        .frame(minWidth: 820, idealWidth: Self.size.width, minHeight: 560, idealHeight: Self.size.height)
        .tint(Theme.accent)
        .font(Typo.body)
        .foregroundStyle(Theme.ink)
        .toggleStyle(DSToggleStyle())
        .scrollIndicators(.never)
        .overlay { ThemeGlow() }
        .task { if store.settingsModel.settings == nil { await store.settingsModel.load() } }
        .sheet(item: $serverSection) { section in MacServerSheet(section: section) }
    }

    private func serverRow(_ section: MacServerSection) -> some View {
        SidebarRow(icon: section.icon, title: section.title, selected: serverSection == section) {
            serverSection = section
        }
        .accessibilityIdentifier("settings.\(section.id)")
    }

    private func row(_ p: Pane) -> some View {
        SidebarRow(icon: p.icon, title: p.title, selected: p == pane) { selected = p.rawValue }
    }

    @ViewBuilder private var detail: some View {
        switch pane {
        case .account: AccountPane()
        case .general: GeneralPane(model: store.settingsModel)
        case .models: ModelsPane(model: store.settingsModel)
        case .plugins: PluginsView(embedded: true)
        case .connectors: ConnectorsView(embedded: true)
        case .presets: AgentPresetsPane(model: store.settingsModel)
        case .notify: NotifyMePane()
        case .messageEdit: MessageEditPane()
        case .advanced: HarnessSettingsView()
        case .interface: InterfacePane()
        case .runner: RunnerPane()
        case .updates: UpdatesPane()
        }
    }
}

/// The server owns these settings, including first-run installation, private
/// plugin distribution and automatic updates. Use the same session as User access.
enum MacServerSection: String, Identifiable {
    case setup = "vertex-onboarding"
    case users = "harness-users"
    case brand = "harness-brand"
    case versions = "harness-plugin-versions"
    var id: String { rawValue }
    func isOffered(to account: HarnessAccount?, hasSetup: Bool) -> Bool {
        guard let account else { return false }
        return self == .setup ? hasSetup : account.isAdmin
    }
    var title: String {
        switch self {
        case .setup: "Plugins setup"
        case .users: "User access"
        case .brand: "Brand"
        case .versions: "Plugins for everyone"
        }
    }
    var icon: String {
        switch self {
        case .setup: "checklist"
        case .users: "person.2"
        case .brand: "paintpalette"
        case .versions: "shippingbox"
        }
    }
}

extension HarnessStore {
    var offersPluginSetup: Bool {
        account != nil && settingsModel.has(MacServerSection.setup.id)
    }
}

struct MacServerSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let section: MacServerSection

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label(section.title, systemImage: section.icon).font(Typo.bodyStrong)
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }.padding()
            Divider()
            if section.isOffered(to: store.account, hasSetup: store.offersPluginSetup) {
                HarnessPageView(path: "", query: [URLQueryItem(name: "settings", value: section.id)])
            }
        }
        .frame(width: min(960, MacSettingsView.size.width), height: min(740, MacSettingsView.size.height))
        .background(Theme.bg)
        .onDisappear {
            if section == .setup || section == .versions {
                Task { await store.refreshPluginNavigation() }
            }
        }
    }
}

/// The signed-in person, the harness, GitHub and the DGX console.
private struct AccountPane: View {
    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    @AppStorage("displayName") private var displayName = ""

    var body: some View {
        Form {
            AccountSection { Task { await connection.signOut() } }
            if store.account == nil {
                Section("You") { MacField("Display name", text: $displayName) }
            }
            Section {
                LabeledContent("Server", value: Config.baseURL.host() ?? "")
                LabeledContent("Connection", value: status)
                LabeledContent("Host home", value: store.home ?? "unknown")
                if let steel = connection.steelURL { LabeledContent("Browser", value: steel.host() ?? "") }
                Button("Change Server…") {
                    Task {
                        await connection.signOut()
                        Config.setServer(nil)
                    }
                }
            } header: {
                Text("Server")
            } footer: {
                Text("Changing server signs you out here; you connect and sign in again.")
            }
            Section("GitHub") { GitHubAccountRow() }
            if DGXConsole.isAvailable { DGXSettingsSection() }
            Section {
                LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
            }
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
    }

    private var status: String {
        switch store.mux.status {
        case .connected: "Connected"
        case .connecting: "Connecting"
        case .waiting: "Reconnecting"
        case .idle: "Offline"
        }
    }
}

/// Settings > Runner: this Mac runs the commands and files of Mac-environment
/// sessions, each in the folder picked for it.
private struct RunnerPane: View {
    @Environment(Connection.self) private var connection
    @State private var confirmReset = false
    @State private var loginItem = RunnerSystem.LoginItem.status
    @State private var loginError: String?

    var body: some View {
        @Bindable var runner = connection.runner
        Form {
            Section {
                Toggle("Run sessions on this Mac", isOn: $runner.enabled).toggleStyle(.switch)
                LabeledContent("Status") {
                    HStack(spacing: 6) {
                        Circle().fill(color).frame(width: 7, height: 7)
                        Text(status).foregroundStyle(Theme.secondary).lineLimit(2)
                    }
                }
            } footer: {
                Text("Pick This Mac as the environment of a new session: its commands and files run here, in the folder you pick for it, and the session itself on the server. System locations are refused, and so are paths and symlinks that lead out of the session's folder.")
            }
            Section {
                Toggle("Open at login", isOn: Binding(
                    get: { RunnerSystem.LoginItem.isOn(loginItem) },
                    set: { on in
                        loginError = RunnerSystem.LoginItem.set(on)
                        loginItem = RunnerSystem.LoginItem.status
                    })).toggleStyle(.switch)
                Text(loginError ?? RunnerSystem.LoginItem.label(loginItem))
                    .font(.ui(size: 11)).foregroundStyle(loginError == nil ? Theme.secondary : Theme.danger)
            } footer: {
                Text("While it serves, Vertex keeps this Mac from idle sleep when a command runs, a terminal is open, or work arrived in the last 10 minutes. Closing the lid still puts the Mac to sleep, and it serves again when it wakes.")
            }
            Section {
                LabeledContent("This Mac", value: MacRunner.macName)
                LabeledContent("Device ID") { Text(runner.deviceId).font(.system(size: 11, design: .monospaced)).textSelection(.enabled) }
                LabeledContent("Runner id") {
                    Button("Reset runner id…") { confirmReset = true }
                        .disabled(runner.refusedAccount == nil)
                }
            } footer: {
                Text(runner.refusedAccount != nil
                     ? "The server says another Vertex app uses this Mac's id (a copy of this Mac's settings, or a second app). Reset it to serve again under a new id."
                     : "Reset is available when the server says another Vertex app uses this Mac's id: this Mac then gets a new id and a new key.")
            }
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .onAppear { loginItem = RunnerSystem.LoginItem.status }
        .confirmationDialog("Reset this Mac's runner id?", isPresented: $confirmReset) {
            Button("Reset runner id", role: .destructive) { connection.runner.resetDeviceId() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This Mac gets a new id and a new key, and serving starts again with them. Sessions that picked this Mac under its old id no longer reach it: pick This Mac again for them.")
        }
    }

    private var status: String {
        let runner = connection.runner
        var text: String
        switch runner.status {
        case .off: text = runner.enabled ? "Waiting for sign-in" : "Off"
        case .connecting: text = "Connecting…"
        case .connected: text = runner.running > 0 ? "Connected, running \(runner.running)" : "Connected"
        case .waiting(let e): text = "Reconnecting: \(e)"
        case .blocked(let e), .paused(let e): text = e
        }
        if runner.undelivered > 0 {
            text += ". \(runner.undelivered) event\(runner.undelivered == 1 ? "" : "s") could not be delivered"
        }
        return text
    }

    private var color: Color {
        switch connection.runner.status {
        case .connected: Theme.success
        case .connecting: Theme.warn
        case .waiting, .blocked, .paused: Theme.danger
        case .off: Theme.tertiary
        }
    }
}

/// Settings > Updates: this app's version, the daily check and the beta
/// channel (AppUpdater). Sparkle keeps the two automatic settings itself.
private struct UpdatesPane: View {
    @Environment(AppUpdater.self) private var updater

    var body: some View {
        @Bindable var updater = updater
        Form {
            Section {
                LabeledContent("Version", value: AppUpdater.version)
                LabeledContent("Last checked", value: updater.lastCheck.map { $0.formatted(date: .abbreviated, time: .shortened) } ?? "Never")
                Button("Check for Updates…") { updater.checkForUpdates() }
                    .disabled(!updater.isAvailable || !updater.canCheck)
            } footer: {
                if !updater.isAvailable {
                    Text("This build cannot update itself: it was not made by the release workflow.")
                }
            }
            Section {
                Toggle("Check for updates automatically", isOn: $updater.automaticChecks).toggleStyle(.switch)
                Toggle("Download and install updates automatically", isOn: $updater.automaticDownloads).toggleStyle(.switch)
                    .disabled(!updater.automaticChecks)
                Toggle("Include beta versions", isOn: $updater.beta).toggleStyle(.switch)
            } footer: {
                Text("Releases come from GitHub through your Vertex server, so checking needs you signed in. Beta versions are the pre-releases (for example 0.3.0-rc.1).")
            }
            .disabled(!updater.isAvailable)
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
    }
}

private struct InterfacePane: View {
    @AppStorage("appearance") private var appearance = "system"

    var body: some View {
        Form {
            // The control on the label's row, as every other settings row.
            LabeledContent("Appearance") {
                Picker("Appearance", selection: $appearance) {
                    Text("System").tag("system"); Text("Light").tag("light"); Text("Dark").tag("dark")
                }
                .labelsHidden().pickerStyle(.segmented).frame(width: 240)
            }
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
    }
}

/// A Mac settings field: label on the left, a fixed-width rounded field on the right.
struct MacField: View {
    var label: String
    @Binding var text: String
    var prompt: String? = nil
    var monospaced = false

    init(_ label: String, text: Binding<String>, prompt: String? = nil, monospaced: Bool = false) {
        self.label = label; _text = text; self.prompt = prompt; self.monospaced = monospaced
    }

    var body: some View {
        LabeledContent(label) {
            TextField("", text: $text, prompt: prompt.map { Text($0) })
                .textFieldStyle(.roundedBorder)
                .multilineTextAlignment(.leading)
                .font(monospaced ? .system(size: 12, design: .monospaced) : .system(size: 13))
                .frame(width: 320)
        }
    }
}

/// A number in the same style.
struct MacNumberField: View {
    var label: String
    @Binding var value: Int
    var body: some View {
        LabeledContent(label) {
            TextField("", value: $value, format: .number.grouping(.never))
                .textFieldStyle(.roundedBorder).frame(width: 100)
        }
    }
}
