import Foundation

/// The harness's own Steel panel (the web app's right-sidebar "Steel browser"
/// tab, steel-browser bundle), as the iPad and the Mac show it beside the chat.
/// It goes through the harness gate with the app's harness session, so there is
/// no second sign-in (steel.example.com's Access only offers Google, which
/// refuses embedded web views). Live video, Take control, inbox and comments
/// are the web panel's own.
///
/// How: the web app restores the session saved under `dsh.sessions.current`,
/// so the panel writes the chat's id there before the page loads, then clicks
/// the session header's Steel tool (sidebar-tools, `data-sidebar-tool`) and
/// puts the right sidebar full screen, its tab strip hidden (`openScript`).
///
/// Everything here is plain logic (scripts, answers, decisions); the web views
/// are PadBrowserPanel (iPad) and SteelPanel (Mac).
enum SteelWebPanel {
    /// The steel-browser bundle's right-sidebar tab kind.
    static let toolKind = "steel-browser"
    /// `GET` answers `{enabled}` through the gate: 403 `{error}` for an account
    /// that is not a Steel human (admins only), 503 `{error}` when the harness
    /// has no Steel set up, 404 without the plugin.
    static let statePath = "api/steel-browser/state"

    // MARK: Scripts

    /// Before the web app boots: select the chat, as if it was the last one opened.
    static func selectScript(_ sessionId: String) -> String {
        let value = (try? String(decoding: JSONValue.string(sessionId).encoded(), as: UTF8.self)) ?? "\"\""
        return "try { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: \(value) })); } catch (e) {}"
    }

    /// The panel shows the Steel tab alone: the right sidebar's tab strip (tab
    /// title, close, new tab, full screen and collapse buttons) is hidden, so
    /// the panel cannot be put back beside the web app's own chat.
    static let styleId = "vertex-app-steel-only"
    static let onlySteelStyle = "[data-sidebar-right-panel] [data-dockkit-strip] { display: none !important; }"

    /// "ready" once the Steel tab shows over the whole page, "wait" while the
    /// page is still coming, "missing" when the header's tools are there
    /// without Steel (not an admin, or Steel not set up on the harness).
    ///
    /// The web's right sidebar covers the page by itself only under 768 pt; a
    /// wider panel (an iPhone on its side, the open iPhone Duo, a wide Mac
    /// panel) would show the web app's sidebar and chat beside a small Steel
    /// tab. So the script also switches the sidebar to full screen with its own
    /// button (dsh saves that per chat, in this web view's storage only).
    static let openScript = """
    (() => {
      for (const d of document.querySelectorAll('[role="dialog"]')) {
        if (/Preview Notice/.test(d.textContent || '')) [...d.querySelectorAll('button')].find(x => /Continue/.test(x.textContent || ''))?.click();
      }
      if (!document.getElementById('\(styleId)')) {
        const s = document.createElement('style');
        s.id = '\(styleId)';
        s.textContent = '\(onlySteelStyle)';
        (document.head || document.documentElement).append(s);
      }
      const b = document.querySelector('button[data-sidebar-tool="\(toolKind)"]');
      if (!b) return document.querySelector('button[data-sidebar-tool]') ? 'missing' : 'wait';
      if (b.getAttribute('aria-pressed') !== 'true') { b.click(); return 'wait'; }
      const panel = [...document.querySelectorAll('[data-sidebar-right-panel][data-sidebar-right-open]')].find(p => !p.closest('[hidden]'));
      if (panel && panel.getAttribute('data-sidebar-right-panel') !== 'fullscreen') {
        const full = panel.querySelector('button[data-sidebar-right-mode="fullscreen"]');
        if (full) { full.click(); return 'wait'; }
      }
      return 'ready';
    })()
    """

    // MARK: Opening the tab

    enum Outcome: Equatable { case ready, missing, timedOut, cancelled }

    /// Runs `openScript` until the Steel tab shows. The bundles load after the
    /// shell, and Steel registers its tab only once its state answers: up to
    /// `attempts` tries (60 x 500 ms = 30 s), and "missing" `missingLimit` times
    /// (20 s of a header without Steel) means it is not there. The tab waits for
    /// the web panel's own state probe, which retries after 2 s and then 4 s.
    static let missingLimit = 40

    @MainActor
    static func open(attempts: Int = 60, missingLimit: Int = SteelWebPanel.missingLimit,
                     evaluate: () async -> String?, pause: () async -> Void) async -> Outcome {
        var missing = 0
        for _ in 0..<attempts {
            await pause()
            if Task.isCancelled { return .cancelled }
            switch await evaluate() {
            case "ready": return .ready
            case "missing":
                missing += 1
                if missing >= missingLimit { return .missing }
            default: break
            }
        }
        return .timedOut
    }

    /// What a panel shows for one load of the web app.
    enum LoadState: Equatable {
        case loading, ready
        /// The header's tools came without Steel's.
        case missing
        /// The page never showed the header's tools (a slow or starting harness).
        case timedOut
        /// The page went to a sign-in (the gate's, or Access): the harness session ended.
        case signedOut
        case failed(String)

        init?(_ outcome: Outcome) {
            switch outcome {
            case .ready: self = .ready
            case .missing: self = .missing
            case .timedOut: self = .timedOut
            case .cancelled: return nil
            }
        }
    }

    // MARK: Navigation in the panel

    enum Navigation: Equatable {
        case allow
        /// A link out of the harness: the person's browser opens it.
        case openOutside
        /// A redirect to a sign-in page, which cannot complete in the panel.
        case signedOut
        /// Anything else (file:, smb:, an app's own scheme): never handed to the system.
        case block
    }

    /// The only links the panel hands to the person's browser or mail app: a
    /// page can never make it launch a file, a share or another app.
    static func opensOutside(_ url: URL) -> Bool {
        ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "")
    }

    /// Where a navigation of the panel's web view may go. Only the harness's
    /// own pages load in the panel; the harness only leaves its host for a
    /// sign-in (Access, GitHub), so a redirect away means the session ended.
    static func navigation(to url: URL?, base: URL, mainFrame: Bool, userClicked: Bool) -> Navigation {
        guard let url, mainFrame else { return .allow }
        let scheme = url.scheme?.lowercased() ?? ""
        guard scheme == "http" || scheme == "https" else {
            // about:blank, data: and blob: stay in the page; a clicked mailto: goes
            // to the mail app; nothing else leaves WebKit.
            if ["about", "data", "blob"].contains(scheme) { return .allow }
            return userClicked && opensOutside(url) ? .openOutside : .block
        }
        let sameHost = url.host()?.lowercased() == base.host()?.lowercased() && url.port == base.port
        if sameHost {
            let path = url.path
            if path.hasPrefix("/__harness/login") || path.hasPrefix("/cdn-cgi/access/login") { return .signedOut }
            return .allow
        }
        // The gate refreshes a stale GitHub link with a silent hop through
        // GitHub's OAuth (it comes straight back, or asks for one click).
        if isGitHubSignIn(url) { return .allow }
        return userClicked ? .openOutside : .signedOut
    }

    /// GitHub's sign-in and OAuth pages, which the gate sends a page through.
    static func isGitHubSignIn(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.host()?.lowercased() == "github.com" else { return false }
        let path = url.path
        return ["/login", "/session", "/sessions"].contains { path == $0 || path.hasPrefix($0 + "/") }
    }

    /// The page's own HTTP answer, for the main frame: nil when it may show.
    static func pageAnswer(status: Int) -> LoadState? {
        switch status {
        case 401, 403: return .signedOut
        // 503 is the gate's cold start: its page comes back by itself.
        case 503: return nil
        case 500...599: return .failed("The server answered HTTP \(status).")
        default: return nil
        }
    }

    // MARK: Availability

    /// Why the harness offers no Steel panel to this account.
    enum Unavailable: Equatable {
        case notAdmin(String?)
        case notSetUp(String?)
        case notInstalled

        var title: String {
            switch self {
            case .notAdmin: "No Steel browser for this account"
            case .notSetUp: "Steel is not set up"
            case .notInstalled: "No Steel browser on this server"
            }
        }

        var detail: String {
            switch self {
            case .notAdmin(let m): return m ?? "The Steel browser is for the server's admins."
            case .notSetUp(let m): return m ?? "The server has no Steel browser configured."
            case .notInstalled: return "This server does not have the Steel browser plugin."
            }
        }
    }

    enum Availability: Equatable {
        /// Not asked yet, or no clear answer (offline, a cold start): the panel may try.
        case unknown
        case available
        case unavailable(Unavailable)
    }

    /// What `GET statePath` answered.
    enum ProbeAnswer: Equatable {
        case availability(Availability)
        /// The session ended: `.harnessSignedOut` (the gate's 401), `.unauthorized`
        /// (dsh's 401) or `.accessExpired` (a bare 403, a redirect, a sign-in page),
        /// as the app's other calls read them.
        case signedOut(HarnessError)
    }

    static func probeAnswer(status: Int, contentType: String?, body: Data?, retryAfter: String?) -> ProbeAnswer {
        if HarnessGate.isSignedOut(status: status, body: body) { return .signedOut(.harnessSignedOut) }
        let json = body.flatMap { try? JSONValue.parse($0) }
        let message = RPCClient.errorMessage(json)
        switch status {
        case 200..<300:
            if let enabled = json?["enabled"]?.bool {
                return .availability(enabled ? .available : .unavailable(.notSetUp(nil)))
            }
            if (contentType ?? "").contains("html") { return .signedOut(.accessExpired) }
            return .availability(.unknown)
        case 300..<400: return .signedOut(.accessExpired)
        case 401: return .signedOut(.unauthorized)
        case 403: return message.map { .availability(.unavailable(.notAdmin($0))) } ?? .signedOut(.accessExpired)
        case 404: return .availability(.unavailable(.notInstalled))
        case 503:
            // With retry-after: the person's dsh is starting; ask again later.
            if retryAfter != nil { return .availability(.unknown) }
            return message.map { .availability(.unavailable(.notSetUp($0))) } ?? .availability(.unknown)
        default: return .availability(.unknown)
        }
    }

    /// After the panel landed on a sign-in while the app holds a sign-in:
    /// retry once with the panel's cookies wiped and seeded again.
    static func retriesSignIn(appSignedIn: Bool, alreadyRetried: Bool) -> Bool {
        appSignedIn && !alreadyRetried
    }

    /// After a load found no Steel tab and a fresh availability check says the
    /// harness does offer it (its state probe was slow): reload once, never twice
    /// in a row for the same chat and sign-in.
    static func reloadsAfterMissing(availability: Availability, alreadyReloaded: Bool) -> Bool {
        availability == .available && !alreadyReloaded
    }

    /// Whether the window offers the browser panel (the Mac header's globe).
    /// Steel is for admins only, so a known non-admin never sees it flicker in;
    /// an unclear answer lets the panel try and say why it cannot. A server that
    /// announces its old Steel viewer keeps the panel, for its Open Steel viewer.
    static func offersPanel(demo: Bool, signedIn: Bool, availability: Availability,
                            isAdmin: Bool?, hasViewer: Bool) -> Bool {
        if demo { return true }
        guard signedIn else { return false }
        switch availability {
        case .available: return true
        case .unavailable: return hasViewer
        case .unknown: return (isAdmin ?? true) || hasViewer
        }
    }
}
