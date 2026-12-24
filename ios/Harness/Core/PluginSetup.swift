import Foundation

/// "Plugins setup" (vertex-onboarding's "Choose your plugins"): the default
/// indexes' plugins grouped by plugin (`vertex-plugin:<id>` keyword), their
/// dependencies, and the install order. Matches vertex-onboarding/client.js `logic`.
enum PluginSetup {
    static let keyword = "vertex-plugin:"
    static let depends: [String: [String]] = ["artifacts": ["projects"], "coder": ["runners"]]
    static let groupTitles: [String: [String: String]] = [
        "projects": ["en": "Projects", "fr": "Projets"],
        "runners": ["en": "Runners & environments", "fr": "Runners et environnements"],
    ]
    static let statePath = "api/vertex-onboarding/state"
    static let coderPath = "api/vertex-onboarding/coder"
    static let namespace = "vertex-onboarding"

    /// One index entry, as the setup reads it.
    struct Bundle: Equatable {
        var name: String
        var title: String
        var summary: String?
        var icon: String?
        var labels: [String]
        var plugin: String
        var installed: Bool
        var version: String?
        var spec: String?
        var registry: String?

        init?(_ v: JSONValue) {
            guard let name = v["name"]?.string else { return nil }
            self.name = name
            title = PluginMarket.text(v["title"]) ?? name
            summary = PluginMarket.text(v["description"])
            icon = v["icon"]?.string
            labels = v.at("metadata.labels")?.array?.compactMap(\.string) ?? []
            let k = v.at("metadata.keywords")?.array?.compactMap(\.string).first { $0.hasPrefix(PluginSetup.keyword) && $0.count > PluginSetup.keyword.count }
            plugin = k.map { String($0.dropFirst(PluginSetup.keyword.count)) } ?? name
            installed = (v.at("installation.status")?.string ?? "not-installed") != "not-installed"
            let chosen = (v["versions"]?.array ?? []).first { $0["version"]?.string == v["defaultVersion"]?.string }
            version = chosen?["version"]?.string
            spec = chosen?.at("install.spec")?.string
            registry = chosen?.at("install.registry")?.string
        }

        /// `pluginManager/installBundle`, pinned to the offered package and version as Discover does; nil when no version fits.
        var installArgs: JSONValue? {
            guard let spec, !spec.isEmpty, let version else { return nil }
            var options: [String: JSONValue] = ["enabled": true, "requestId": .string(UUID().uuidString.lowercased()),
                                                "expected": ["name": .string(name), "version": .string(version)]]
            if let registry { options["registry"] = .string(registry) }
            return ["spec": .string(spec), "options": .object(options)]
        }
    }

    struct Group: Identifiable, Equatable {
        var id: String
        var title: String
        var summary: String?
        var icon: String?
        var labels: [String]
        var bundles: [Bundle]
        var needs: [String]
        /// all | some | none
        var installed: String
    }

    static func groups(_ bundles: [Bundle], language: String = Locale.current.language.languageCode?.identifier ?? "en") -> [Group] {
        var order: [String] = []
        var by: [String: [Bundle]] = [:]
        for b in bundles {
            if by[b.plugin] == nil { order.append(b.plugin) }
            by[b.plugin, default: []].append(b)
        }
        return order.map { id in
            let items = by[id] ?? []
            let titles = items.map(\.title)
            let title: String
            if let named = groupTitles[id] { title = named[language] ?? named["en"] ?? id }
            else if items.count == 1 { title = titles[0] }
            else {
                let prefixes = titles.map { t in t.firstIndex(of: ":").map { String(t[..<$0]).trimmingCharacters(in: .whitespaces) } }
                title = prefixes.allSatisfy({ $0 != nil && $0 == prefixes[0] }) ? prefixes[0]! : titles.joined(separator: " + ")
            }
            let count = items.filter(\.installed).count
            var labels: [String] = []
            for l in items.flatMap(\.labels) where !labels.contains(l) { labels.append(l) }
            return Group(id: id, title: title, summary: items.compactMap(\.summary).first, icon: items.compactMap(\.icon).first,
                         labels: labels, bundles: items, needs: depends[id] ?? [],
                         installed: count == 0 ? "none" : count == items.count ? "all" : "some")
        }
    }

    /// For each selected plugin, the dependencies neither selected nor installed.
    static func missing(_ selected: Set<String>, _ groups: [Group]) -> [String: [String]] {
        let by = Dictionary(uniqueKeysWithValues: groups.map { ($0.id, $0) })
        var out: [String: [String]] = [:]
        for id in selected {
            guard let g = by[id] else { continue }
            let m = g.needs.filter { !selected.contains($0) && by[$0]?.installed != "all" }
            if !m.isEmpty { out[id] = m }
        }
        return out
    }

    /// The selection with `id` and its missing dependencies (and theirs).
    static func withDependencies(_ selected: Set<String>, _ id: String, _ groups: [Group]) -> Set<String> {
        let by = Dictionary(uniqueKeysWithValues: groups.map { ($0.id, $0) })
        var out = selected
        var seen = Set<String>()
        func add(_ p: String) {
            guard seen.insert(p).inserted else { return }
            out.insert(p)
            for d in by[p]?.needs ?? [] where by[d] != nil && by[d]?.installed != "all" { add(d) }
        }
        add(id)
        return out.filter { by[$0] != nil }
    }

    /// Selected plugins in install order: a dependency before the plugin needing it, else index order.
    static func installOrder(_ selected: Set<String>, _ groups: [Group]) -> [String] {
        let position = Dictionary(uniqueKeysWithValues: groups.enumerated().map { ($1.id, $0) })
        let by = Dictionary(uniqueKeysWithValues: groups.map { ($0.id, $0) })
        let chosen = selected.filter { by[$0] != nil }.sorted { position[$0]! < position[$1]! }
        var out: [String] = []
        func visit(_ id: String, _ path: Set<String>) {
            guard !out.contains(id), !path.contains(id) else { return }
            for d in by[id]?.needs ?? [] where chosen.contains(d) { visit(d, path.union([id])) }
            out.append(id)
        }
        for id in chosen { visit(id, []) }
        return out
    }

    /// Coder's page for personal tokens, from its address.
    static func coderTokensURL(_ address: String) -> URL? {
        var v = address.trimmingCharacters(in: .whitespacesAndNewlines)
        while v.hasSuffix("/") { v.removeLast() }
        guard v.hasPrefix("https://") || v.hasPrefix("http://"), !v.contains(" ") else { return nil }
        return URL(string: v + "/settings/tokens")
    }
}

extension HarnessStore {
    /// The web's Settings > Plugins setup is there: a signed-in person and vertex-onboarding in their profile.
    var offersPluginSetup: Bool {
        account != nil && settingsModel.has(PluginSetup.namespace)
    }
}
