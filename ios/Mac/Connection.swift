import Foundation
import Observation

/// The settings the Mac app adds on top of the shared ones, all in UserDefaults
/// so the Settings window binds to them with `@AppStorage`.
enum MacSettings {
    static var d: UserDefaults { .standard }

    /// Keys of the removed Local mode (a dsh and a Steel container on this Mac), and of the
    /// built-in server and Steel addresses: the server is now the one the person connected
    /// to (`Config.server`), and the Steel viewer is what that server announces.
    static let retired = ["mac.mode", "mac.localPort", "mac.dshCommand", "mac.dshVersion", "mac.localFolder", "mac.localEnv",
                          "mac.steelEnabled", "mac.steelImage", "mac.steelPort", "mac.steelStopOnQuit",
                          "mac.cloudURL", "mac.cloudSteelURL"]
}

/// Owns the store for the current mode and swaps it when the mode changes, so
/// sessions, cookies and streams of one harness never mix with the other's.
@MainActor
@Observable
final class Connection {
    private(set) var store: HarnessStore
    /// Runs Mac-environment sessions' commands and files here (Settings > Runner).
    let runner = MacRunner()

    init() {
        // A Mac that had a server typed in Settings keeps it; one signed in keeps that one.
        if !Config.hasServer, let typed = MacSettings.d.string(forKey: "mac.cloudURL"), let url = ServerAddress.parse(typed) {
            Config.setServer(url)
        }
        // Offline demos and layout tests have no use for a saved sign-in.
        if !Demo.isOn { Config.adoptSignedInServer() }
        // Local mode is gone: the Mac is a runner and client of the one harness.
        for key in MacSettings.retired { MacSettings.d.removeObject(forKey: key) }
        #if DEBUG
        // UI tests pick the sidebar's Chat / Code mode with -HarnessDemoMacMode chat|code. A
        // -mac.sessionMode argument would stay in the argument domain, above every write of the switch.
        if Demo.isOn, let m = MacSettings.d.string(forKey: "HarnessDemoMacMode") { MacSettings.d.set(m, forKey: MacMode.key) }
        #endif
        store = HarnessStore()
    }

    /// This Mac serves sessions (runner on and signed in): the app stays open
    /// with no window, so closing the window does not stop the runner.
    /// Not while another app instance has this Mac (this one then serves nothing), nor
    /// on a harness without the Runners & environments plugin (nothing to serve).
    var serving: Bool {
        runner.enabled && store.auth.state == .signedIn && !Demo.isOn && !runner.isBlocked
            && FeatureAvailability.shared.offers(.runners)
    }

    /// Sign out, or change server: the runner stops first, while the sign-in
    /// can still post the last events of its running ops.
    func signOut() async {
        await runner.stop().value
        await store.auth.signOut()
    }

    /// The Steel viewer the server announces, if any: the browser panel's Open Steel Viewer.
    var steelURL: URL? { store.account?.steelViewer ?? ServerLinks.steelViewer }

    /// Whether the window offers the browser panel (the header's globe, ⌥⌘B):
    /// the harness's own Steel panel when it offers it (SteelAvailability).
    var browserOffered: Bool { SteelAvailability.offered(store) }

    /// Restore the saved sign-in.
    func connect() async {
        #if DEBUG
        if MacSnapshot.isOn, !Demo.isOn {
            store.auth.snapshotSignedOut()
            return
        }
        #endif
        await store.auth.restore()
    }
}
