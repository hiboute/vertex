import AppKit
import Observation
import SwiftUI

/// The real app, or a windowless one when XCTest hosts the unit tests in it:
/// a test run then opens no window and no Dock icon.
@main
enum VertexMacMain {
    static func main() {
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            VertexMacTestHost.main()
        } else {
            VertexMacApp.main()
        }
    }
}

/// The unit-test host: no window, no Dock icon, no sign-in, no runner.
struct VertexMacTestHost: App {
    init() { NSApplication.shared.setActivationPolicy(.prohibited) }
    var body: some Scene { Settings { EmptyView() } }
}

struct VertexMacApp: App {
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var delegate
    /// The app delegate's: it signs in and serves with no window open.
    @MainActor private var connection: Connection { MacAppDelegate.shared }
    @State private var updater = AppUpdater()
    @AppStorage("appearance") private var appearance = "system"

    var body: some Scene {
        WindowGroup("Vertex") {
            MacContent()
                .environment(connection)
                .environment(connection.store)
                .tint(Theme.accent)
                .toggleStyle(DSToggleStyle())
                .preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
                // The app-wide appearance: Settings, sheets, menus and popovers follow it too.
                .onChange(of: appearance, initial: true) { _, a in MacAppearance.apply(a) }
                .frame(minWidth: 860, minHeight: 540)
                .onAppear {
                    updater.cookies = { [connection] in connection.store.auth.cookieHeader }
                    #if DEBUG
                    MacSnapshot.run(connection: connection)
                    MacE2E.run(connection: connection)
                    MacE2EParity.run(connection: connection)
                    #endif
                }
        }
        .windowStyle(.hiddenTitleBar)
        .commands { VertexCommands(connection: connection, updater: updater) }

        Settings {
            MacSettingsView()
                .onChange(of: appearance, initial: true) { _, a in MacAppearance.apply(a) }
                .environment(connection)
                .environment(updater)
                .environment(connection.store)
                .tint(Theme.accent)
        }
        .windowResizability(.contentMinSize)
        .defaultSize(MacSettingsView.size)
        // One compact title bar for every pane: no per-pane title, and a pane's
        // toolbar items (search, +) sit on the traffic lights' row, so the
        // header keeps its height from pane to pane.
        .windowToolbarStyle(.unifiedCompact(showsTitle: false))
    }
}

final class MacAppDelegate: NSObject, NSApplicationDelegate {
    /// The one connection (store and runner), made on first use.
    @MainActor static let shared = Connection()
    @MainActor var connection: Connection? { Self.shared }

    /// Signs in and starts the runner here, not in a window's `.task`: at login
    /// (Settings > Runner > Open at login) or after every window closed, the
    /// Mac still serves.
    func applicationDidFinishLaunching(_ notification: Notification) {
        MainActor.assumeIsolated {
            // As a unit-test host the app stays offline: no keychain.
            guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return }
            CrashReporting.start()
            let connection = Self.shared
            Task { await connection.connect() }
            Self.followSignIn(connection)
        }
    }

    /// The runner follows the store, its sign-in (and its cookies: a refreshed
    /// Access cookie moves the expiry reminders) and its setting: `update` runs
    /// now and again after each change of one of them (it is idempotent: a
    /// call that changes nothing starts or stops nothing).
    @MainActor private static func followSignIn(_ connection: Connection) {
        let (store, signedIn) = withObservationTracking { () -> (HarnessStore, Bool) in
            _ = connection.runner.enabled
            _ = connection.store.auth.cookieHeader
            return (connection.store, connection.store.auth.state == .signedIn)
        } onChange: {
            Task { @MainActor in MacAppDelegate.followSignIn(connection) }
        }
        connection.runner.update(store: store, signedIn: signedIn)
    }

    /// Closing the last window quits, unless this Mac serves sessions: then
    /// the app (and its runner) keeps going, and the Dock icon brings a window back.
    /// Also while the runner still polls with the window's sign-in marked expired
    /// (its own poll confirms that first), and while it is paused and looks again
    /// by itself (an admin switch, another app's 409s).
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        MainActor.assumeIsolated {
            guard let connection else { return true }
            // Without Runners & environments the runner's loop only looks for the plugin now and then.
            return !Self.keepsRunning(serving: connection.serving,
                                      polling: connection.runner.isServing && FeatureAvailability.shared.offers(.runners),
                                      paused: connection.runner.isPaused)
        }
    }

    /// Whether the app stays open with no window.
    nonisolated static func keepsRunning(serving: Bool, polling: Bool, paused: Bool) -> Bool {
        serving || polling || paused
    }

    /// With no window open (closed while serving), answering true lets SwiftUI
    /// open a new main window, as for any WindowGroup app.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { true }

    /// Quitting while serving: every job and terminal is cancelled and their
    /// final events posted (at most about 3 s), then the app quits.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let later = MainActor.assumeIsolated { () -> Bool in
            guard let runner = connection?.runner, runner.isServing else { return false }
            let flushed = runner.stop(budget: 3)
            Task { @MainActor in
                await flushed.value
                NSApp.reply(toApplicationShouldTerminate: true)
            }
            return true
        }
        return later ? .terminateLater : .terminateNow
    }
}

/// Sign-in or start screen until the harness answers, then the window.
struct MacContent: View {
    @Environment(Connection.self) private var connection
    @Environment(HarnessStore.self) private var store
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Group {
            switch store.auth.state {
            case .signedIn:
                // A server theme (ServerTheme) changes colors and fonts: rebuild when it does.
                MacRootView().id(ServerTheme.shared.revision)
                    .overlay { ThemeGlow() }
            case .checking:
                MacWelcomeView()
            case .signedOut(let reason):
                MacWelcomeView(reason: reason)
            }
        }
        // Sign-in restore and the runner live in MacAppDelegate (they run with no window).
        .onChange(of: store.auth.state) { _, s in
            if s == .signedIn {
                store.start()
                Task { await store.notifier.requestPermissionIfNeeded() }
            } else {
                store.stopStreams(); store.mux.stop()
                // The server theme belonged to that account.
                if case .signedOut = s { ServerTheme.shared.signedOut() }
            }
        }
        .onChange(of: phase) { _, p in
            store.notifier.isActive = p == .active
            if p == .active, store.auth.state == .signedIn { store.resume() }
        }
    }
}

/// The menu bar: new session, the sidebar's screens and browser.
struct VertexCommands: Commands {
    let connection: Connection
    let updater: AppUpdater

    /// A new chat or code session: the switch moves, then the new-session screen shows.
    /// The window leaves any page (Projects, Artifacts, a project's new chat) first.
    private func newIn(_ mode: MacMode?) {
        if let mode { UserDefaults.standard.set(mode.rawValue, forKey: MacMode.key) }
        NotificationCenter.default.post(name: .vertexNewSession, object: nil)
        connection.store.closeCurrent()
    }

    var body: some Commands {
        // Under "About Vertex", as in every Mac app that updates itself (AppUpdater).
        CommandGroup(after: .appInfo) {
            Button("Check for Updates…") { updater.checkForUpdates() }
                .disabled(!updater.isAvailable || !updater.canCheck)
        }
        CommandGroup(replacing: .newItem) {
            // ⌘N starts one in the sidebar's mode; the two below pick the mode too.
            Button("New") { newIn(nil) }.keyboardShortcut("n")
            // Chat mode comes with the chat plugin.
            if FeatureAvailability.shared.offers(.chatMode) {
                Button("New Chat") { newIn(.chat) }.keyboardShortcut("n", modifiers: [.command, .option])
            }
            Button("New Code Session") { newIn(.code) }.keyboardShortcut("n", modifiers: [.command, .shift])
        }
        CommandGroup(before: .toolbar) {
            // The web's ⌘K: search sessions, pages and actions (CommandPalette).
            Button("Command Palette…") { NotificationCenter.default.post(name: .vertexCommandPalette, object: nil) }
                .keyboardShortcut("k")
            Divider()
            Button("Toggle Sidebar") { flip("mac.sidebarOpen", default: true) }.keyboardShortcut("s", modifiers: [.command, .control])
            Button("Toggle Browser") { flip("mac.browserOpen", default: false); off("mac.logOpen") }.keyboardShortcut("b", modifiers: [.command, .option])
            Button("Toggle Session Log") { flip("mac.logOpen", default: false); off("mac.browserOpen") }.keyboardShortcut("l", modifiers: [.command, .option])
            Divider()
            Button("Bigger Text") { TextSize.change(by: 1, store: connection.store) }.keyboardShortcut("+")
            Button("Smaller Text") { TextSize.change(by: -1, store: connection.store) }.keyboardShortcut("-")
            Button("Actual Size") { TextSize.change(by: 0, store: connection.store) }.keyboardShortcut("0")
            Divider()
        }
        // The web's session shortcuts.
        SwiftUI.CommandMenu("Session") {
            let store = connection.store
            let current = store.current?.sessionId
            Button("Fork Session") { if let current { Task { await store.fork(current) } } }
                .keyboardShortcut("f", modifiers: [.command, .option]).disabled(current == nil)
            Button("Archive Session") { if let current { Task { await store.archive(current); store.closeCurrent() } } }
                .keyboardShortcut("a", modifiers: [.command, .shift]).disabled(current == nil)
            Button("Copy Session ID") {
                if let current { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(current, forType: .string) }
            }
            .disabled(current == nil)
        }
        SwiftUI.CommandMenu("Server") {
            Button("Workspaces…") { show(.workspaces) }
            Button("Jobs…") { show(.jobs) }
            Button("Plugins…") { show(.plugins) }
            // The iPad's shortcuts for the same two pages.
            if FeatureAvailability.shared.offers(.automations) {
                Button("Automation Tasks…") { show(.automation) }.keyboardShortcut("1", modifiers: [.command, .shift])
            }
            Button("Archived Sessions…") { show(.archived) }.keyboardShortcut("2", modifiers: [.command, .shift])
            Divider()
            // The iPhone's pull to refresh: sessions, workspaces and the sidebar read again.
            Button("Refresh") { Task { await connection.store.refresh() } }.keyboardShortcut("r")
            Button("Server Settings…") { show(.settings) }
        }
    }

    private func off(_ key: String) { UserDefaults.standard.set(false, forKey: key) }

    private func flip(_ key: String, default value: Bool) {
        let d = UserDefaults.standard
        d.set(!(d.object(forKey: key) as? Bool ?? value), forKey: key)
    }

    private func show(_ s: RootView.Sheet) { NotificationCenter.default.post(name: .vertexShowSheet, object: s) }
}

/// Light, Dark or System (Settings > Appearance) for every window of the app:
/// the main window's preferredColorScheme does not reach the Settings window.
enum MacAppearance {
    static func name(_ setting: String) -> NSAppearance.Name? {
        switch setting {
        case "light": .aqua
        case "dark": .darkAqua
        default: nil
        }
    }

    @MainActor static func apply(_ setting: String) {
        NSApp.appearance = name(setting).flatMap(NSAppearance.init(named:))
    }
}
