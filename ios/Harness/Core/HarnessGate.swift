import Foundation

/// What the gate in front of dsh answers (gate.mjs in this repository).
enum HarnessGate {
    /// `401 {"error": "Sign in at /__harness/login"}` (or `signed out` on its own
    /// routes): the harness session is gone, not just dsh's cookie.
    static func isSignedOut(status: Int, body: Data?) -> Bool {
        guard status == 401, let body, let v = try? JSONValue.parse(body), let e = v["error"]?.string else { return false }
        return e.contains("/__harness/login") || e == "signed out"
    }

    /// `503` with `retry-after` while the person's dsh starts: seconds to wait, else nil.
    static func retryAfter(status: Int, header: String?) -> TimeInterval? {
        guard status == 503 else { return nil }
        guard let header, let s = TimeInterval(header.trimmingCharacters(in: .whitespaces)) else { return 5 }
        return min(max(s, 1), 15)
    }

    /// How long a cold start may take before the app reports it as an error.
    static let startBudget: TimeInterval = 60

    /// The origin the gate checks on POST /__harness/logout.
    static func origin(_ base: URL) -> String {
        var c = URLComponents()
        c.scheme = base.scheme
        c.host = base.host()
        c.port = base.port
        return c.url?.absoluteString ?? ""
    }
}

/// `GET /__harness/api/me`: `{login, name, avatar, role}`.
struct HarnessAccount: Equatable {
    var login: String
    var name: String
    var avatar: URL?
    var isAdmin: Bool
    /// Pages of this server the app may open itself (`links`), nil when the server has none.
    var steelViewer: URL?
    var sparkConsole: URL?

    init?(_ v: JSONValue) {
        guard let login = v["login"]?.string, !login.isEmpty else { return nil }
        self.login = login
        name = v["name"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? login
        avatar = v["avatar"]?.string.flatMap(URL.init(string:))
        isAdmin = v["role"]?.string == "admin"
        steelViewer = v["links"]?["steelViewer"]?.string.flatMap(URL.init(string:))
        sparkConsole = v["links"]?["sparkConsole"]?.string.flatMap(URL.init(string:))
    }

    var initials: String {
        let parts = name.split(whereSeparator: { $0 == " " || $0 == "-" })
        return String(parts.prefix(2).compactMap(\.first)).uppercased()
    }
}

/// The optional pages the signed-in server announced, kept for the server they
/// came from so that changing server never shows another server's links.
enum ServerLinks {
    private static func key(_ name: String) -> String { "server.\(Config.baseURL.host() ?? "").\(name)" }
    static var steelViewer: URL? { UserDefaults.standard.url(forKey: key("steelViewer")) }
    static var sparkConsole: URL? { UserDefaults.standard.url(forKey: key("sparkConsole")) }

    static func save(_ account: HarnessAccount) {
        let d = UserDefaults.standard
        if let u = account.steelViewer { d.set(u, forKey: key("steelViewer")) } else { d.removeObject(forKey: key("steelViewer")) }
        if let u = account.sparkConsole { d.set(u, forKey: key("sparkConsole")) } else { d.removeObject(forKey: key("sparkConsole")) }
    }
}
