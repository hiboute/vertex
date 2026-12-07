import Foundation

enum Config {
    /// UserDefaults key of the server the person connected to.
    static let serverKey = "baseURL"

    /// The Vertex server this app talks to, set on the "Connect to your server"
    /// screen (`ServerConnectView`). Nil on a fresh install: no address is built in.
    /// A debug build can still be pointed at a local dsh with `-baseURL http://…`.
    static var server: URL? {
        guard let s = UserDefaults.standard.string(forKey: serverKey) else { return nil }
        return ServerAddress.parse(s)
    }

    static var hasServer: Bool { server != nil }

    /// Server root. Only used once a server is set: the screens that talk to it
    /// are not shown before. The placeholder never resolves (RFC 6761 `.invalid`).
    static var baseURL: URL { server ?? URL(string: "https://server.invalid")! }

    /// Remember a server (after `ServerProbe` accepted it), or forget it.
    static func setServer(_ url: URL?) {
        if let url { UserDefaults.standard.set(url.absoluteString, forKey: serverKey) }
        else { UserDefaults.standard.removeObject(forKey: serverKey) }
    }

    /// Installs from before the server screen had the address only in the
    /// build: keep the server they are signed in to, so an update asks nothing.
    static func adoptSignedInServer() {
        guard !hasServer else { return }
        // Only a harness sign-in counts (the DGX console's Access cookie is kept in the same place).
        let signedIn = CookieVault.hosts().sorted().filter { host in
            CookieVault.load(host: host).contains { $0.name == SessionCookies.harnessSession || $0.name.hasPrefix("dsh-auth") }
        }
        if let host = signedIn.first, let url = URL(string: "https://\(host)") { setServer(url) }
    }

    static var muxURL: URL {
        var c = URLComponents(url: baseURL.appending(path: "api/remote.mux"), resolvingAgainstBaseURL: false)!
        c.scheme = (c.scheme == "http") ? "ws" : "wss"
        return c.url!
    }

    static var timeZone: String { TimeZone.current.identifier }
}

/// What a person types as a server address, made into the server root:
/// `vertex.example.com`, `https://vertex.example.com/`, `vertex.example.com:8443`,
/// `http://192.168.1.10:8080`. No scheme means https.
enum ServerAddress {
    static func parse(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, !s.contains(" ") else { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard var c = URLComponents(string: s), let scheme = c.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = c.host, !host.isEmpty, host.contains(".") || host == "localhost" || host.contains(":") else { return nil }
        c.scheme = scheme
        c.host = host.lowercased()
        c.path = ""
        c.query = nil
        c.fragment = nil
        c.user = nil
        c.password = nil
        return c.url
    }
}
