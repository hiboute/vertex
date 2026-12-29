import Foundation
import Observation
import WebKit

/// Holds the cookies the harness needs: Cloudflare `CF_Authorization`, the
/// gate's own GitHub sign-in `harness_session`, and dsh's `dsh-auth-*`.
/// They come from one of two sign-ins:
/// - the native handoff (system sheet, `AppHandoff`), whose cookies live in the
///   Keychain (`CookieVault`): the default for an https server;
/// - the in-app web view, whose cookies live in the persistent WebKit store:
///   local http servers (the pasted `/?token=` link) and gates without
///   `/__app/auth`.
/// Keychain cookies win over WebKit ones with the same name.
@MainActor
@Observable
final class AuthStore {
    enum State: Equatable { case checking, signedOut(HarnessError?), signedIn }

    private(set) var state: State = .checking {
        didSet { if state == .signedIn { move = nil } }
    }
    private(set) var cookieHeader: String?
    /// The gate answered 503 while this person's dsh starts: shown as "Starting your harness".
    var starting: Bool {
        get { gateStarting || demoStarting }
        set { gateStarting = newValue }
    }
    private var gateStarting = false
    private var demoStarting = false

    /// The old address of a server that moved, once the app switched to the new one
    /// (`followMove`): the sign-in screen says so.
    var movedFrom: String? { move.flatMap { $0.to == Config.server ? $0.from.host() : nil } }
    private var move: (from: URL, to: URL)?

    private var host: String { Config.baseURL.host() ?? "" }

    #if DEBUG
    /// Mac screenshots only: a signed-out state without touching saved cookies.
    func setSnapshotState(_ s: State) { state = s }
    #endif

    /// Load cookies saved by an earlier sign-in.
    func restore() async {
        if Demo.isOn {
            state = .signedIn
            // Demo of a cold start: the gate's 503 while the person's dsh starts.
            demoStarting = UserDefaults.standard.bool(forKey: "HarnessDemoStarting")
            return
        }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HarnessSignOut") { await signOut(); return }
        #endif
        await reloadCookies()
        if Config.baseURL.scheme == "https", SessionCookies.isPreHarnessSignIn(CookieVault.load(host: host)) {
            // A v1 handoff: the gate now wants its own sign-in first.
            CookieVault.clear(host: host)
            await reloadCookies()
            state = .signedOut(.harnessSignInRequired)
            return
        }
        state = hasDshCookie ? .signedIn : .signedOut(nil)
    }

    /// A server that moved redirects every call for good. The app never follows a
    /// redirect with its cookies, so it would only see an expired sign-in, and signing in
    /// again at the old address could not finish. Signed out, switch to the new address.
    func followMove(session: URLSession = .shared) async {
        guard state != .signedIn, !Demo.isOn, let old = Config.server, old.scheme == "https",
              let new = await ServerProbe.moved(from: old, session: session),
              // The person may have changed the server, or signed in, meanwhile.
              Config.server == old, state != .signedIn else { return }
        Config.setServer(new)
        move = (old, new)
        await reloadCookies()
    }

    /// Called by the sign-in web view whenever a page finishes loading.
    /// Returns true once both cookies are present.
    @discardableResult
    func captureFromWebView() async -> Bool {
        await reloadCookies()
        if hasDshCookie, hasAccessCookieOrLocal {
            state = .signedIn
            return true
        }
        return false
    }

    func markExpired(_ reason: HarnessError) {
        guard state == .signedIn, !Demo.isOn else { return }
        state = .signedOut(reason)
    }

    /// The gate no longer knows this person (401 `Sign in at /__harness/login`,
    /// or a WebSocket 401): drop the stored session and show the sign-in screen.
    func gateSignedOut() {
        guard !Demo.isOn else { return }
        let kept = CookieVault.load(host: host).filter { $0.name != SessionCookies.harnessSession && !$0.name.hasPrefix("dsh-auth") }
        CookieVault.save(kept, host: host)
        Task { await reloadCookies() }
        if state == .signedIn { state = .signedOut(.harnessSignedOut) }
    }

    /// Finish the native handoff: keep the Access JWT as `CF_Authorization`,
    /// trade dsh's launch token for its `dsh-auth-*` cookie, and store both.
    func completeHandoff(_ s: AppHandoff.Session) async throws {
        var cookies: [StoredCookie] = []
        if let cf = s.cf, !cf.isEmpty { cookies.append(SessionCookies.access(jwt: cf)) }
        if let hs = s.hs, !hs.isEmpty { cookies.append(SessionCookies.harness(session: hs)) }
        var c = URLComponents(url: Config.baseURL, resolvingAgainstBaseURL: false)!
        c.path = "/"
        c.queryItems = [URLQueryItem(name: "token", value: s.dsh)]
        var req = URLRequest(url: c.url!)
        if let h = SessionCookies.header(cookies) { req.setValue(h, forHTTPHeaderField: "Cookie") }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        let session = URLSession(configuration: cfg, delegate: HandoffNoRedirects(), delegateQueue: nil)
        // The person's own dsh may still be starting: the gate answers 503 with retry-after.
        var http: HTTPURLResponse
        let deadline = Date().addingTimeInterval(HarnessGate.startBudget)
        while true {
            let resp: URLResponse
            do { (_, resp) = try await session.data(for: req) } catch { starting = false; throw HarnessError.offline }
            guard let h = resp as? HTTPURLResponse else { throw HarnessError.badResponse("no HTTP response") }
            http = h
            if let wait = HarnessGate.retryAfter(status: h.statusCode, header: h.value(forHTTPHeaderField: "Retry-After")),
               Date().addingTimeInterval(wait) < deadline {
                starting = true
                try await Task.sleep(for: .seconds(wait))
                continue
            }
            starting = false
            break
        }
        let headers = http.allHeaderFields.reduce(into: [String: String]()) { d, kv in
            if let k = kv.key as? String, let v = kv.value as? String { d[k] = v }
        }
        let dsh = SessionCookies.dshCookies(from: headers, url: c.url!)
        guard !dsh.isEmpty else {
            throw Self.handoffFailure(status: http.statusCode, cfMitigated: http.value(forHTTPHeaderField: "cf-mitigated") != nil)
        }
        CookieVault.save(SessionCookies.merge(cookies, dsh), host: host)
        await reloadCookies()
        state = .signedIn
    }

    /// Why the last step of the handoff (`/?token=`) set no dsh cookie. Cloudflare marks a challenge it put in
    /// front of the server with `cf-mitigated`: a browser solves it, the app's own requests cannot, so the
    /// person is told so instead of hearing that the server misbehaved.
    nonisolated static func handoffFailure(status: Int, cfMitigated: Bool) -> HarnessError {
        if cfMitigated {
            return .remote(code: "cloudflare-challenge", message: "Cloudflare stopped the app with a challenge (HTTP \(status)), so the sign-in could not finish. "
                + "This happens when a firewall rule challenges your country or network: the server's admin can let the app through.")
        }
        return .badResponse("the server did not set its session cookie (HTTP \(status))")
    }

    func signOut() async {
        // End the harness session on the gate too (it checks the Origin on this POST).
        if cookieHeader?.contains(SessionCookies.harnessSession + "=") == true {
            var req = URLRequest(url: Config.baseURL.appending(path: "__harness/logout"))
            req.httpMethod = "POST"
            req.setValue(HarnessGate.origin(Config.baseURL), forHTTPHeaderField: "Origin")
            req.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
            let cfg = URLSessionConfiguration.ephemeral
            cfg.httpShouldSetCookies = false
            cfg.timeoutIntervalForRequest = 10
            _ = try? await URLSession(configuration: cfg, delegate: HandoffNoRedirects(), delegateQueue: nil).data(for: req)
        }
        CookieVault.clear(host: host)
        let store = WKWebsiteDataStore.default()
        let records = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
        await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: records)
        // And the web panels' own store (Steel, web-only pages, the sidebar reader):
        // its harness cookies and local storage must not outlive the sign-in.
        let panels = WKWebsiteDataStore(forIdentifier: WebSession.storeId)
        let panelRecords = await panels.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
        await panels.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: panelRecords)
        cookieHeader = nil
        KeyboardLink.publish(server: Config.server, cookie: nil)
        state = .signedOut(nil)
    }

    private var names: [String] = []
    private var hasDshCookie: Bool { names.contains { $0.hasPrefix("dsh-auth") } }
    /// A local dsh without Access only needs its own cookie.
    private var hasAccessCookieOrLocal: Bool {
        names.contains("CF_Authorization") || Config.baseURL.scheme == "http"
    }

    private func reloadCookies() async {
        let all = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        let now = Date()
        let mine = all.filter { c in
            let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
            return (host == d || host.hasSuffix("." + d)) && (c.expiresDate.map { $0 > now } ?? true)
        }
        let web = mine.map { StoredCookie(name: $0.name, value: $0.value, expires: $0.expiresDate) }
        let merged = SessionCookies.merge(web, CookieVault.load(host: host), now: now)
        names = merged.map(\.name)
        cookieHeader = SessionCookies.header(merged)
        // The Vertex keyboard signs in with the same cookies (no-op without the shared group: the Mac).
        KeyboardLink.publish(server: Config.server, cookie: hasDshCookie ? cookieHeader : nil)
    }
}

/// `/?token=` answers with a redirect to `/` that sets the cookie; read it
/// from that response instead of following it.
private final class HandoffNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
