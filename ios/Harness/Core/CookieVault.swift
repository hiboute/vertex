import Foundation
import Security

/// A cookie the app keeps itself (from the native sign-in handoff), outside
/// the WebKit store the system sheet cannot write to.
struct StoredCookie: Codable, Equatable {
    var name: String
    var value: String
    var expires: Date?

    func isLive(at now: Date) -> Bool { expires.map { $0 > now } ?? true }
}

/// Pure helpers for the handoff cookies, so they can be tested without a Keychain.
enum SessionCookies {
    /// `CF_Authorization` from the Access JWT, expiring with the token's `exp`.
    static func access(jwt: String) -> StoredCookie {
        StoredCookie(name: "CF_Authorization", value: jwt, expires: jwtExpiry(jwt))
    }

    static func jwtExpiry(_ jwt: String) -> Date? {
        let parts = jwt.split(separator: ".")
        guard parts.count >= 2, let data = Base64URL.decode(String(parts[1])),
              let claims = try? JSONValue.parse(data), let exp = claims["exp"]?.double else { return nil }
        return Date(timeIntervalSince1970: exp)
    }

    /// The `dsh-auth-*` cookies from a response's Set-Cookie headers.
    static func dshCookies(from headers: [String: String], url: URL) -> [StoredCookie] {
        HTTPCookie.cookies(withResponseHeaderFields: headers, for: url)
            .filter { $0.name.hasPrefix("dsh-auth") }
            .map { StoredCookie(name: $0.name, value: $0.value, expires: $0.expiresDate) }
    }

    /// Later cookies replace earlier ones with the same name; expired ones drop out.
    static func merge(_ lists: [StoredCookie]..., now: Date = .now) -> [StoredCookie] {
        var byName: [String: StoredCookie] = [:]
        var order: [String] = []
        for list in lists {
            for c in list {
                if byName[c.name] == nil { order.append(c.name) }
                byName[c.name] = c
            }
        }
        return order.compactMap { byName[$0] }.filter { $0.isLive(at: now) }
    }

    /// The gate's own sign-in (GitHub), sent on every request and upgrade.
    static let harnessSession = "harness_session"

    static func harness(session hs: String) -> StoredCookie { StoredCookie(name: harnessSession, value: hs, expires: nil) }

    /// Cookies from a v1 handoff (Access, no harness session) on a gate that
    /// now has its own sign-in: the person has to sign in again.
    static func isPreHarnessSignIn(_ cookies: [StoredCookie]) -> Bool {
        cookies.contains { $0.name == "CF_Authorization" } && !cookies.contains { $0.name == harnessSession }
    }

    static func header(_ cookies: [StoredCookie]) -> String? {
        cookies.isEmpty ? nil : cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }
}

/// Keychain service names. The released apps (iPhone/iPad and Mac) share the
/// base names; any other bundle id, such as a CI test host or a local test build,
/// gets its own items, so it never reads the released app's sign-in and macOS
/// never asks for the login keychain password on its behalf.
enum KeychainScope {
    static let releasedBundleIDs: Set<String> = ["dev.vertex.harness", "dev.vertex.mac"]

    static func service(_ base: String, bundleID: String? = Bundle.main.bundleIdentifier) -> String {
        guard let bundleID, !releasedBundleIDs.contains(bundleID) else { return base }
        return "\(base).\(bundleID)"
    }
}

/// Keychain storage for the handoff cookies, one item per server host.
enum CookieVault {
    private static let service = KeychainScope.service("dev.vertex.harness.session")

    static func load(host: String) -> [StoredCookie] {
        var q = query(host)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
              let cookies = try? JSONDecoder().decode([StoredCookie].self, from: data) else { return [] }
        return cookies
    }

    static func save(_ cookies: [StoredCookie], host: String) {
        guard let data = try? JSONEncoder().encode(cookies) else { return }
        let q = query(host)
        let attrs: [String: Any] = [kSecValueData as String: data,
                                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        if SecItemUpdate(q as CFDictionary, attrs as CFDictionary) == errSecItemNotFound {
            SecItemAdd(q.merging(attrs) { $1 } as CFDictionary, nil)
        }
    }

    static func clear(host: String) {
        SecItemDelete(query(host) as CFDictionary)
    }

    /// Every server host with a saved sign-in.
    static func hosts() -> [String] {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecReturnAttributes as String: true,
                                kSecMatchLimit as String: kSecMatchLimitAll]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return [] }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }.filter { !$0.isEmpty }
    }

    private static func query(_ host: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: host]
    }
}
