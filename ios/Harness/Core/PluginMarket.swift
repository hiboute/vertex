import Foundation

/// dsh's plugin markets (`pluginMarket` remote, the "Custom plugin markets"
/// bundle): the indexes the profile lists and one page of an index's plugins,
/// as the web's Discover tab reads them. Installing goes through
/// `pluginManager/installBundle` with the version's install spec.
enum PluginMarket {
    /// One configured index: `pluginMarket/listIndexes`.
    struct Index: Identifiable, Equatable {
        var url: String
        var title: String?
        var error: String?
        var id: String { url }

        /// The index's title, else its address without the scheme.
        var label: String { title ?? url.replacingOccurrences(of: "git+https://", with: "").replacingOccurrences(of: "https://", with: "") }

        static func parse(_ v: JSONValue) -> [Index] {
            (v.array ?? []).compactMap { i in
                i["url"]?.string.map { Index(url: $0, title: PluginMarket.text(i["title"]), error: i["error"]?.string) }
            }
        }
    }

    /// One plugin of a search page, at the version Discover offers (its default, else its newest).
    struct Entry: Identifiable, Equatable {
        var name: String
        var title: String
        var summary: String?
        var icon: String?
        var author: String?
        /// not-installed | installed | update-available | different-version | provided
        var status: String
        var installedVersion: String?
        var version: String?
        var spec: String?
        var registry: String?
        /// The running dsh accepts the version (`engines.dsh`), or the profile exempts it.
        var installable: Bool
        var id: String { name }

        var isInstalled: Bool { status != "not-installed" }

        static func parse(_ v: JSONValue) -> Entry? {
            guard let name = v["name"]?.string else { return nil }
            let versions = v["versions"]?.array ?? []
            let chosen = v["defaultVersion"]?.string.flatMap { d in versions.first { $0["version"]?.string == d } } ?? versions.first
            let compat = chosen?["compatibility"]
            let installable = compat?["compatible"]?.bool == true || compat?["exempted"]?.bool == true
            return Entry(
                name: name,
                title: PluginMarket.text(v["title"]) ?? name,
                summary: PluginMarket.text(v["description"]),
                icon: v["icon"]?.string,
                author: v["author"]?.string,
                status: v.at("installation.status")?.string ?? "not-installed",
                installedVersion: v.at("installation.installedVersion")?.string,
                version: chosen?["version"]?.string,
                spec: chosen?.at("install.spec")?.string,
                registry: chosen?.at("install.registry")?.string,
                installable: chosen != nil && installable
            )
        }
    }

    /// `pluginMarket/search`: one page of `url`'s plugins, in the index's order or by relevance to `text`.
    static func searchArgs(url: String, text: String, limit: Int = 100, offset: Int = 0, refresh: Bool = false) -> JSONValue {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var query: [String: JSONValue] = [
            "sort": ["kind": .string(trimmed.isEmpty ? "index" : "relevance")],
            "offset": .number(Double(offset)), "limit": .number(Double(limit)),
        ]
        if refresh && offset == 0 { query["refresh"] = true }
        if !trimmed.isEmpty { query["text"] = .string(trimmed) }
        return ["url": .string(url), "query": .object(query)]
    }

    /// The web's nextIndexOffset. Never present a partial index as a complete result.
    static func nextOffset(_ page: JSONValue, after offset: Int, pageCount: Int) throws -> Int? {
        let incomplete = HarnessError.badResponse("The plugin index returned an incomplete list.")
        guard page["entries"]?.array != nil else { throw incomplete }
        guard let next = page["nextOffset"], !next.isNull else { return nil }
        guard let number = next.double, let value = Int(exactly: number), value > offset,
              value <= 9_007_199_254_740_991, pageCount < 100 else { throw incomplete }
        return value
    }

    static func entries(_ v: JSONValue) -> [Entry] {
        (v["entries"]?.array ?? []).compactMap(Entry.parse)
    }

    /// `pluginManager/installBundle` for an entry's offered version, turned on once installed.
    static func installArgs(_ e: Entry, requestId: String = UUID().uuidString.lowercased()) -> JSONValue? {
        guard e.installable, !e.isInstalled, let spec = e.spec, !spec.isEmpty else { return nil }
        var options: [String: JSONValue] = ["enabled": .bool(true), "requestId": .string(requestId)]
        if let r = e.registry { options["registry"] = .string(r) }
        return ["spec": .string(spec), "options": .object(options)]
    }

    static func installResult(_ value: JSONValue) throws -> PluginChange {
        switch value["application"]?.string {
        case "applied", "overridden", "restart-required", "failed", "cancelled": return PluginChange(value)
        default: throw HarnessError.badResponse("The server didn't confirm the plugin installation.")
        }
    }

    /// A LocalizedText: a string, or `{en, <locale>...}` (the device's language when the index has it).
    static func text(_ v: JSONValue?) -> String? {
        if let s = v?.string { return s }
        guard let o = v?.object else { return nil }
        let lang = Locale.current.language.languageCode?.identifier ?? "en"
        return o[lang]?.string ?? o["en"]?.string ?? o.values.compactMap(\.string).first
    }
}
