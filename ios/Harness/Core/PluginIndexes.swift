import Foundation

/// The plugin indexes Discover reads (`pluginMarket/listIndexes`), added and
/// removed as the web's Discover sources do: the whole list goes back through
/// `pluginMarket/setIndexes {urls}`, which dsh saves in Settings. dsh checks and
/// normalizes a new address; an address already listed is kept as written.
extension PluginMarket {
    /// Whether `address` names a Git repository (`git+https://…`, `ssh://…`,
    /// `git@github.com:owner/repo`, a GitHub repository page, a `.git` address),
    /// as the web's `isGitMarketIndexSourceAddress`. Other addresses are an index file.
    static func isGitIndexAddress(_ input: String) -> Bool {
        let address = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if address.hasPrefix("git+https://") || address.hasPrefix("git+ssh://") || address.hasPrefix("ssh://") { return true }
        if address.range(of: #"^git@github\.com:[^\s?#]+$"#, options: [.regularExpression, .caseInsensitive]) != nil { return true }
        guard let url = URL(string: address), url.scheme == "https", let host = url.host, host != "raw.githubusercontent.com" else { return false }
        if host == "github.com" {
            return url.path.range(of: #"^/[\w.-]+/[\w.-]+/?$"#, options: .regularExpression) != nil
        }
        return url.path.range(of: #"\.git/?$"#, options: .regularExpression) != nil
    }

    /// The index address to save for what was typed: a Git repository as
    /// `git+<remote>` with its index file (`path`) and branch or commit (`ref`)
    /// when given; anything else as typed. dsh makes the final form, or refuses it.
    static func indexAddress(_ input: String, path: String = "", ref: String = "") -> String? {
        let address = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !address.isEmpty else { return nil }
        guard isGitIndexAddress(address) else { return address }
        var remote = address.hasPrefix("git+") ? String(address.dropFirst(4)) : address
        if remote.lowercased().hasPrefix("git@github.com:") { remote = "ssh://git@github.com/" + remote.dropFirst("git@github.com:".count) }
        guard var c = URLComponents(string: remote) else { return nil }
        var items = (c.queryItems ?? []).filter { $0.name != "path" && $0.name != "ref" }
        let p = path.trimmingCharacters(in: .whitespaces), r = ref.trimmingCharacters(in: .whitespaces)
        if let kept = c.queryItems?.first(where: { $0.name == "path" }), p.isEmpty { items.append(kept) }
        if let kept = c.queryItems?.first(where: { $0.name == "ref" }), r.isEmpty { items.append(kept) }
        if !p.isEmpty { items.append(URLQueryItem(name: "path", value: p)) }
        if !r.isEmpty { items.append(URLQueryItem(name: "ref", value: r)) }
        c.queryItems = items.isEmpty ? nil : items
        guard let s = c.string else { return nil }
        return "git+" + s
    }

    @MainActor static func indexes(_ rpc: RPCClient) async throws -> [Index] {
        Index.parse(try await rpc.call("pluginMarket/listIndexes"))
    }

    /// Saves the list, in display order.
    @MainActor static func setIndexes(_ rpc: RPCClient, _ urls: [String]) async throws {
        _ = try await rpc.call("pluginMarket/setIndexes", ["urls": .array(urls.map { JSONValue.string($0) })])
    }
}
