import Foundation
import Observation

/// Whether this harness offers its Steel panel to the signed-in account:
/// `GET /api/steel-browser/state` (SteelWebPanel.probeAnswer). Asked once per
/// server and account, and again on Retry or when the panel finds no Steel tab.
/// Not through RPCClient.http: the gate's 503 for "Steel not configured" would
/// read as a cold start there and be retried for a minute.
@MainActor @Observable
final class SteelAvailability {
    static let shared = SteelAvailability()
    private(set) var status: SteelWebPanel.Availability = .unknown
    private(set) var checking = false
    @ObservationIgnored private var checkedKey: String?
    @ObservationIgnored private var askedKey: String?

    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 15
        return URLSession(configuration: cfg, delegate: SteelNoRedirects(), delegateQueue: nil)
    }()

    /// Whether a window offers the panel (the Mac header's globe, the iPhone
    /// chat's): SteelWebPanel.offersPanel for this store.
    static func offered(_ store: HarnessStore) -> Bool {
        SteelWebPanel.offersPanel(demo: Demo.isOn, signedIn: store.auth.state == .signedIn,
                                  availability: shared.status, isAdmin: store.account?.isAdmin,
                                  hasViewer: (store.account?.steelViewer ?? ServerLinks.steelViewer) != nil)
    }

    func check(_ store: HarnessStore, force: Bool = false) async {
        if Demo.isOn { status = .available; return }
        guard store.auth.state == .signedIn else { return }
        let key = Config.baseURL.absoluteString + "|" + (store.account?.login ?? "")
        if askedKey != key {
            // Another server or account: the last answer was not about it.
            askedKey = key
            checkedKey = nil
            status = .unknown
        }
        guard force || checkedKey != key, !checking else { return }
        checking = true
        defer { checking = false }
        var req = URLRequest(url: Config.baseURL.appending(path: SteelWebPanel.statePath))
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let cookie = store.auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        let data: Data, response: URLResponse
        do { (data, response) = try await Self.session.data(for: req) } catch {
            // Offline: keep what is known, ask again on Retry.
            return
        }
        guard let http = response as? HTTPURLResponse, askedKey == key else { return }
        switch SteelWebPanel.probeAnswer(status: http.statusCode, contentType: http.value(forHTTPHeaderField: "Content-Type"),
                                         body: data, retryAfter: http.value(forHTTPHeaderField: "Retry-After")) {
        case .availability(let a):
            status = a
            if a != .unknown { checkedKey = key }
        case .signedOut:
            // Never sign the app out from here: the app's own calls notice a real
            // expiry. A probe answer that reads like one (a cold start's page, a
            // redirect, dsh's 401 while it restarts) only leaves the panel unsure.
            status = .unknown
        }
    }
}

/// A redirect from the gate or Access means the session ended: never follow it.
private final class SteelNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

