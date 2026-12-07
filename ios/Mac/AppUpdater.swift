import AppKit
import Observation
import Sparkle

/// Updates of the Mac app itself, with Sparkle: a check in the background
/// (once a day, Sparkle's default), "Check for Updates…" in the app menu and
/// Settings > Updates. A found update shows its release notes, downloads,
/// installs and relaunches the app.
///
/// The releases are GitHub Releases of a private repository, so the feed is
/// the harness the app is signed in to: it relays them (gate/app-updates.mjs)
/// at /__harness/api/apps/mac/appcast.xml, and the app's session cookie goes
/// with Sparkle's requests. Every update is also checked against the EdDSA
/// public key in Info.plist (SUPublicEDKey) and must be signed by the same
/// Developer ID as this app, so the relay cannot hand over anything else.
@MainActor @Observable
final class AppUpdater: NSObject {
    nonisolated static let feedPath = "__harness/api/apps/mac/appcast.xml"
    /// Pre-releases (apps-vX.Y.Z-suffix) are on the "beta" channel.
    nonisolated static let betaKey = "updates.beta"
    /// For tests on a Mac: another appcast, e.g. http://127.0.0.1:8089/appcast.xml,
    /// with the cookie to send to it and a background check at launch
    /// (-VertexUpdateFeedURL … -VertexUpdateFeedCookie … -VertexUpdateCheckNow YES).
    nonisolated static let feedOverrideKey = "VertexUpdateFeedURL"
    nonisolated static let feedCookieKey = "VertexUpdateFeedCookie"
    nonisolated static let checkNowKey = "VertexUpdateCheckNow"

    /// The signed-in session's cookies, read before each check.
    @ObservationIgnored var cookies: () -> String? = { nil }

    private(set) var canCheck = false
    private(set) var lastCheck: Date?
    /// Off in unit tests, the offline demo and snapshots, and in a build with no update key.
    let isAvailable: Bool

    var automaticChecks: Bool {
        get { access(keyPath: \.automaticChecks); return controller?.updater.automaticallyChecksForUpdates ?? false }
        set { withMutation(keyPath: \.automaticChecks) { controller?.updater.automaticallyChecksForUpdates = newValue } }
    }

    var automaticDownloads: Bool {
        get { access(keyPath: \.automaticDownloads); return controller?.updater.automaticallyDownloadsUpdates ?? false }
        set { withMutation(keyPath: \.automaticDownloads) { controller?.updater.automaticallyDownloadsUpdates = newValue } }
    }

    var beta: Bool {
        get { access(keyPath: \.beta); return UserDefaults.standard.bool(forKey: Self.betaKey) }
        set {
            withMutation(keyPath: \.beta) { UserDefaults.standard.set(newValue, forKey: Self.betaKey) }
            // The channel list is read at each check: the next one follows the switch.
            controller?.updater.resetUpdateCycleAfterShortDelay()
        }
    }

    static var version: String {
        let i = Bundle.main.infoDictionary ?? [:]
        let short = i["CFBundleShortVersionString"] as? String ?? "?"
        let build = i["CFBundleVersion"] as? String ?? "?"
        return "\(short) (\(build))"
    }

    @ObservationIgnored private var controller: SPUStandardUpdaterController?
    @ObservationIgnored private var observers: [NSKeyValueObservation] = []

    override init() {
        let env = ProcessInfo.processInfo.environment
        let key = (Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String ?? "").trimmingCharacters(in: .whitespaces)
        isAvailable = env["XCTestConfigurationFilePath"] == nil && !Demo.isOn && !key.isEmpty
        super.init()
        guard isAvailable else { return }
        let c = SPUStandardUpdaterController(startingUpdater: false, updaterDelegate: self, userDriverDelegate: nil)
        controller = c
        observers = [
            c.updater.observe(\.canCheckForUpdates, options: [.initial, .new]) { [weak self] u, _ in
                let can = u.canCheckForUpdates
                Task { @MainActor in self?.canCheck = can }
            },
            c.updater.observe(\.lastUpdateCheckDate, options: [.initial, .new]) { [weak self] u, _ in
                let date = u.lastUpdateCheckDate
                Task { @MainActor in self?.lastCheck = date }
            },
        ]
        c.startUpdater()
        if UserDefaults.standard.string(forKey: Self.feedOverrideKey) != nil, UserDefaults.standard.bool(forKey: Self.checkNowKey) {
            c.updater.checkForUpdatesInBackground()
        }
    }

    /// The menu item and the Settings button: Sparkle's own window shows the progress and the result.
    func checkForUpdates() {
        controller?.checkForUpdates(nil)
    }

    /// The feed: an override (tests), else the signed-in harness's relay.
    nonisolated static func feedURL() -> URL? {
        if let s = UserDefaults.standard.string(forKey: feedOverrideKey), let u = URL(string: s), u.scheme != nil { return u }
        guard Config.hasServer else { return nil }
        return Config.baseURL.appending(path: feedPath)
    }
}

extension AppUpdater: SPUUpdaterDelegate {
    nonisolated func feedURLString(for updater: SPUUpdater) -> String? {
        Self.feedURL()?.absoluteString
    }

    nonisolated func allowedChannels(for updater: SPUUpdater) -> Set<String> {
        UserDefaults.standard.bool(forKey: Self.betaKey) ? ["beta"] : []
    }

    /// Before every check: the current session's cookies on the feed and the
    /// download (both go to the harness), or no check while signed out.
    nonisolated func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        let overridden = UserDefaults.standard.string(forKey: Self.feedOverrideKey) != nil
        let cookies = overridden ? UserDefaults.standard.string(forKey: Self.feedCookieKey) : MainActor.assumeIsolated { self.cookies() }
        if let cookies, !cookies.isEmpty {
            updater.httpHeaders = ["Cookie": cookies]
        } else if !overridden {
            updater.httpHeaders = nil
            throw NSError(domain: SUSparkleErrorDomain, code: Int(SUError.noUpdateError.rawValue),
                          userInfo: [NSLocalizedDescriptionKey: "Sign in to your harness to check for updates of Vertex."])
        }
    }
}
