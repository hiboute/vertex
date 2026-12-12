import Foundation
import WebKit

/// Loads the web app in a hidden web view, with this app's cookies, and reads
/// its sidebar entries (`WebSidebar.readScript`).
@MainActor
final class WebSidebarLoader {
    private var web: WKWebView?

    func load(cookieHeader: String?) async -> [WebPanel]? {
        let web = WebSession.makeWebView(cookieHeader: cookieHeader, frame: CGRect(x: 0, y: 0, width: 1280, height: 800))
        self.web = web
        defer { self.web = nil }
        await WebSession.prepare(web, cookieHeader: cookieHeader)
        web.load(URLRequest(url: Config.baseURL))
        // The web app renders its sidebar once its client plugins have loaded.
        for _ in 0..<60 {
            try? await Task.sleep(for: .milliseconds(500))
            if Task.isCancelled { return nil }
            if let panels = WebSidebar.parse(try? await web.evaluateJavaScript(WebSidebar.readScript)) {
                // Then the More menu's rows (Shortcut Extensions lives there since the sidebar trim).
                for _ in 0..<10 {
                    let raw = try? await web.evaluateJavaScript(WebSidebar.moreScript)
                    if let text = raw as? String {
                        let more = (try? JSONDecoder().decode([WebPanel].self, from: Data(text.utf8))) ?? []
                        return panels + more.map { var p = $0; p.more = true; return p }
                    }
                    try? await Task.sleep(for: .milliseconds(300))
                }
                return panels
            }
        }
        return nil
    }
}

/// Web views that act as this app's signed-in browser: one store of their own
/// (the web app's local settings, such as its dismissed preview notice, persist
/// there), seeded with the app's cookies (Access, harness session, dsh).
enum WebSession {
    /// Fixed so the store survives launches; separate from the sign-in web view's.
    static let storeId = UUID(uuidString: "6F1C2B0E-4A55-4E6B-9C39-2E7D51A0B7C4")!

    @MainActor static func makeWebView(cookieHeader: String?, frame: CGRect = .zero) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = WKWebsiteDataStore(forIdentifier: storeId)
        let web = WKWebView(frame: frame, configuration: cfg)
        #if os(iOS)
        web.isOpaque = false
        web.backgroundColor = .clear
        #else
        web.makeTransparent()
        #endif
        return web
    }

    @MainActor static func prepare(_ web: WKWebView, cookieHeader: String?) async {
        let store = web.configuration.websiteDataStore.httpCookieStore
        let wanted = cookies(cookieHeader, url: Config.baseURL)
        guard !wanted.isEmpty else { return }
        let existing = await store.allCookies()
        // An older copy under another domain form (".host", set by the gate on
        // a page load) would be sent next to the new one, and the gate may read
        // the stale one first: a signed-in app whose panel lands on a sign-in.
        for c in stale(wanted, existing: existing) {
            await store.deleteCookie(c)
        }
        for c in toSeed(wanted, existing: existing) {
            await store.setCookie(c)
        }
    }

    /// Forget every cookie the store holds for the harness: the next `prepare`
    /// seeds the app's own sign-in from scratch.
    @MainActor static func reset() async {
        let store = WKWebsiteDataStore(forIdentifier: storeId).httpCookieStore
        let host = (Config.baseURL.host() ?? "").lowercased()
        for c in await store.allCookies() where matches(c.domain, host: host) {
            await store.deleteCookie(c)
        }
    }

    /// The store's cookies for the app's own names with another value, under
    /// any domain form of the harness host.
    static func stale(_ wanted: [HTTPCookie], existing: [HTTPCookie]) -> [HTTPCookie] {
        existing.filter { e in
            wanted.contains { w in
                w.name == e.name && matches(e.domain, host: w.domain.lowercased())
                    && !(e.value == w.value && e.path == w.path && bare(e.domain) == w.domain.lowercased())
            }
        }
    }

    private static func bare(_ domain: String) -> String {
        domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
    }

    /// A cookie domain the harness host receives: the host itself, or a parent
    /// domain (".example.com").
    static func matches(_ domain: String, host: String) -> Bool {
        let d = bare(domain)
        return !d.isEmpty && (host == d || host.hasSuffix("." + d))
    }

    /// The app's cookies this store lacks or holds with another value (a new
    /// sign-in). One it already has with the same value is left alone, with the
    /// expiry the gate slid forward on a page load (the app's copy has none).
    static func toSeed(_ wanted: [HTTPCookie], existing: [HTTPCookie]) -> [HTTPCookie] {
        wanted.filter { w in
            !existing.contains { e in
                e.name == w.name && e.value == w.value && e.path == w.path
                    && e.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased() == w.domain.lowercased()
            }
        }
    }

    static func cookies(_ header: String?, url: URL) -> [HTTPCookie] {
        (header ?? "").split(separator: ";").compactMap { pair in
            let kv = pair.trimmingCharacters(in: .whitespaces).split(separator: "=", maxSplits: 1).map(String.init)
            guard kv.count == 2 else { return nil }
            return HTTPCookie(properties: [.name: kv[0], .value: kv[1], .domain: url.host() ?? "", .path: "/",
                                           .secure: url.scheme == "https" ? "TRUE" : "FALSE"])
        }
    }
}
