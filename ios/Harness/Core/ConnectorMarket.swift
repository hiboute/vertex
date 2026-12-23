import Foundation

// The mcp-connectors plugin's parts beyond the connector list: tools with their
// permissions, the server check before adding (`POST detect`), and the
// connectors marketplace (curated lists and the public MCP registry).

/// One tool of a connector, from `status.tools`: its hints decide whether it
/// counts as read-only, and `policy` is how it may run.
struct ConnectorTool: Identifiable, Equatable {
    /// The server's own tool name, which policies are keyed by.
    var raw: String
    /// The registered name, `mcp__<namespace>__<tool>`.
    var fullName: String
    var title: String
    var description: String
    var readOnly: Bool
    var destructive: Bool
    var hasHints: Bool
    var policy: String
    var id: String { raw }

    init?(_ v: JSONValue) {
        guard let raw = v["raw"]?.string ?? v["name"]?.string else { return nil }
        self.raw = raw
        fullName = v["name"]?.string ?? raw
        title = v["title"]?.string ?? ""
        description = v["description"]?.string ?? ""
        readOnly = v["readOnly"]?.bool ?? false
        destructive = v["destructive"]?.bool ?? false
        hasHints = v["hasHints"]?.bool ?? false
        policy = v["policy"]?.string ?? "auto"
    }

    var displayTitle: String { title.isEmpty ? raw : title }
}

/// How a connector's tool may run (`POST connectors/policy`).
enum ConnectorPolicy {
    /// `auto` follows the session's access mode; the others override it.
    static let all = ["auto", "always", "ask", "block"]

    static func label(_ policy: String) -> String {
        switch policy {
        case "always": "Always allow"
        case "ask": "Needs approval"
        case "block": "Blocked"
        default: "Session rules"
        }
    }

    static func symbol(_ policy: String) -> String {
        switch policy {
        case "always": "checkmark.circle"
        case "ask": "hand.raised"
        case "block": "nosign"
        default: "slider.horizontal.3"
        }
    }
}

/// What `POST detect` found at a server URL before the connector exists.
struct ConnectorDetection: Equatable {
    /// none | oauth | key (a 401/403 without OAuth metadata) | unknown
    var auth: String
    var status: Int
    var error: String?
    /// The server's own name for itself, from `serverInfo`.
    var serverTitle: String
    var dynamicRegistration: Bool
    var clientIdMetadata: Bool

    init(_ v: JSONValue) {
        auth = v["auth"]?.string ?? "unknown"
        status = v["status"]?.int ?? 0
        error = v["error"]?.string
        let t = v.at("serverInfo.title")?.string ?? ""
        serverTitle = t.isEmpty ? (v.at("serverInfo.name")?.string ?? "") : t
        dynamicRegistration = v.at("oauth.dynamicRegistration")?.bool ?? false
        clientIdMetadata = v.at("oauth.clientIdMetadata")?.bool ?? false
    }

    /// A check that could not run: the request itself failed.
    init(failure: String) {
        auth = "unknown"; status = 0; error = failure; serverTitle = ""
        dynamicRegistration = false; clientIdMetadata = false
    }

    /// The web's line under the URL.
    var summary: String {
        switch auth {
        case "none": "The server answers without sign-in."
        case "oauth": "The server signs you in with OAuth."
        case "key": "The server needs a key (it answered \(status))."
        default: "The server could not be checked: \(error ?? "no answer")"
        }
    }

    /// "This server supports: automatic registration, client ID documents.", or nil.
    var supports: String? {
        let list = [dynamicRegistration ? "automatic registration" : nil, clientIdMetadata ? "client ID documents" : nil].compactMap { $0 }
        return list.isEmpty ? nil : "This server supports: \(list.joined(separator: ", "))."
    }
}

/// One connector a marketplace or the public MCP registry offers.
struct ConnectorMarketItem: Identifiable, Equatable {
    /// `<marketplace>#<id>`: unique across marketplaces.
    var key: String
    var itemId: String
    var title: String
    var description: String
    var publisher: String
    var icon: String
    var homepage: String
    var url: String
    /// oauth | bearer | header | none
    var auth: String
    var headerName: String
    /// The entry's preferred tool namespace, often empty.
    var name: String
    var version: String
    var id: String { key }
    /// The marketplace part of `key`, as a connector's `source.marketplace`.
    var marketplace: String { key.split(separator: "#", maxSplits: 1).first.map(String.init) ?? key }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, let url = v["url"]?.string, !url.isEmpty else { return nil }
        itemId = id
        key = v["key"]?.string ?? id
        self.url = url
        title = v["title"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? id
        description = v["description"]?.string ?? ""
        publisher = v["publisher"]?.string ?? ""
        icon = v["icon"]?.string ?? ""
        homepage = v["homepage"]?.string ?? ""
        auth = v["auth"]?.string ?? "oauth"
        headerName = v["headerName"]?.string ?? ""
        name = v["name"]?.string ?? ""
        version = v["version"]?.string ?? ""
    }

    /// "By Linear · Sign-in", as the web's row.
    var meta: String {
        let by = publisher.isEmpty ? (URL(string: url)?.host() ?? url) : "By \(publisher)"
        let how = switch auth {
        case "oauth": "Sign-in"
        case "bearer", "header": "API key"
        default: "No sign-in"
        }
        return "\(by) · \(how)"
    }

    func matches(_ query: String) -> Bool {
        query.isEmpty || "\(title) \(description) \(publisher) \(url)".localizedCaseInsensitiveContains(query)
    }
}

/// One connectors marketplace from `GET marketplace`: the built-in Vertex list
/// first, then the ones added by address (shared with Skills).
struct ConnectorMarketplace: Identifiable, Equatable {
    struct Group: Identifiable, Equatable { var id: String; var title: String; var items: [String] }

    var url: String
    var ref: String
    var name: String
    var builtin: Bool
    var items: [ConnectorMarketItem]
    var groups: [Group]
    var error: String?
    /// The marketplace has no connectors index.
    var empty: Bool
    var id: String { "\(url)@\(ref)" }

    init?(_ v: JSONValue) {
        guard let url = v["url"]?.string else { return nil }
        self.url = url
        ref = v["ref"]?.string ?? ""
        name = v["name"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? url
        builtin = v["builtin"]?.bool ?? false
        items = (v["items"]?.array ?? []).compactMap(ConnectorMarketItem.init)
        groups = (v["groups"]?.array ?? []).compactMap { g in
            guard let id = g["id"]?.string else { return nil }
            return Group(id: id, title: g["title"]?.string ?? "Connectors", items: (g["items"]?.array ?? []).compactMap(\.string))
        }
        error = v["error"]?.string
        empty = v["empty"]?.bool ?? false
    }

    static func parse(_ v: JSONValue) -> [ConnectorMarketplace] {
        (v["marketplaces"]?.array ?? []).compactMap(ConnectorMarketplace.init)
    }

    func item(_ id: String) -> ConnectorMarketItem? { items.first { $0.itemId == id } }

    /// "12 connectors", "No connectors here", or the error.
    var summary: String {
        if let error { return error }
        if empty { return "No connectors here" }
        return items.count == 1 ? "1 connector" : "\(items.count) connectors"
    }
}

/// Tool namespaces for new connectors, as the web form derives them.
enum ConnectorNames {
    static let pattern = "^[A-Za-z0-9_-]{1,32}$"

    /// Lowercase letters and digits joined by "-", at most 32 characters.
    static func slug(_ text: String) -> String {
        let folded = text.decomposedStringWithCompatibilityMapping.lowercased()
        let dashed = folded.replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let cut = String(dashed.prefix(32))
        return cut.isEmpty ? "connector" : cut
    }

    /// The slug of `base`, with "-2", "-3"… until no other connector uses it.
    static func unique(_ base: String, taken: [Connector], own: String?) -> String {
        let root = slug(base)
        var name = root
        var n = 2
        while taken.contains(where: { $0.name == name && $0.id != own }) {
            let suffix = "-\(n)"
            n += 1
            name = String(root.prefix(32 - suffix.count)) + suffix
        }
        return name
    }

    /// `preferred` when it is a valid, free namespace, else a free slug of it or of `fallback`.
    static func free(_ preferred: String, fallback: String, taken: [Connector], own: String?) -> String {
        if preferred.range(of: pattern, options: .regularExpression) != nil,
           !taken.contains(where: { $0.name == preferred && $0.id != own }) { return preferred }
        return unique(preferred.isEmpty ? (fallback.isEmpty ? "connector" : fallback) : preferred, taken: taken, own: own)
    }
}
