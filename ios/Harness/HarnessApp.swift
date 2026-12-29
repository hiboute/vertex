#if os(iOS)
import BackgroundTasks
import SwiftUI

@main
struct HarnessApp: App {
    @State private var store = HarnessStore()
    @Environment(\.scenePhase) private var phase
    @AppStorage("appearance") private var appearance = "system"
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The Vertex keyboard's microphone opened the app (`harness://dictate`).
    @State private var dictating = false

    init() {
        CrashReporting.start()
        #if DEBUG
        // Keyboard tests: hand the keyboard a stand-in server (`-KeyboardTestServer http://127.0.0.1:8765`).
        if let s = UserDefaults.standard.string(forKey: "KeyboardTestServer"), let url = URL(string: s) {
            KeyboardLink.publish(server: url, cookie: "keyboard-test=1", force: true)
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            Group {
                switch store.auth.state {
                case .checking:
                    Theme.bg.ignoresSafeArea().overlay { HarnessMark(size: 64) }
                case .signedOut(let reason):
                    SignInView(reason: reason)
                case .signedIn:
                    // Fonts are sized from UIFontMetrics; rebuild when the text size changes.
                    // A server theme (ServerTheme) changes colors and fonts: rebuild then too.
                    RootView().id("\(typeSize)|\(ServerTheme.shared.revision)")
                        // Text with no font of its own (rows, buttons, menus) in the theme's face too.
                        .font(ServerTheme.shared.isActive ? .scaled(size: 17) : nil)
                        .overlay { ThemeGlow() }
                }
            }
            .onOpenURL { url in
                if url.scheme == AppHandoff.callbackScheme, url.host() == "dictate" { dictating = true }
            }
            .sheet(isPresented: $dictating) { DictateForKeyboardView().tint(Theme.accent) }
            .environment(store)
            .tint(Theme.accent)
            .toggleStyle(DSToggleStyle())
            .preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
            .task {
                Config.adoptSignedInServer()
                await store.auth.restore()
            }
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
                guard store.auth.state == .signedIn else { return }
                switch p {
                case .active:
                    endBackgroundTime()
                    store.resume()
                case .background:
                    keepAliveBriefly()
                    Self.scheduleRefresh()
                default: break
                }
            }
        }
        .backgroundTask(.appRefresh(Self.refreshTask)) {
            Self.scheduleRefresh()
            await store.backgroundRefresh()
        }
    }

    nonisolated static let refreshTask = "dev.vertex.harness.refresh"

    /// Ask iOS for a refresh in about 15 minutes; it decides when. Nonisolated:
    /// the background task calls it off the main actor, and submit is thread-safe.
    nonisolated static func scheduleRefresh() {
        let r = BGAppRefreshTaskRequest(identifier: refreshTask)
        r.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(r)
    }

    @State private var backgroundTime: UIBackgroundTaskIdentifier = .invalid

    /// Keep the socket for the time iOS grants after leaving the app, so an
    /// approval that arrives right away still becomes a notification.
    private func keepAliveBriefly() {
        endBackgroundTime()
        backgroundTime = UIApplication.shared.beginBackgroundTask(withName: "socket") { endBackgroundTime() }
    }

    private func endBackgroundTime() {
        guard backgroundTime != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTime)
        backgroundTime = .invalid
    }
}
#endif
