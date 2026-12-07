import Foundation

/// `LocalizedText`: a plain string or `{en, <locale>...}`.
enum Localized {
    static func text(_ v: JSONValue?) -> String? {
        if let s = v?.string { return s }
        guard let o = v?.object else { return nil }
        let lang = Locale.current.language.languageCode?.identifier ?? "en"
        return o[lang]?.string ?? o["en"]?.string ?? o.values.first?.string
    }
}

/// `pluginInventory/list`: `{managementAvailable?, entries:[{entryId, moduleName, meta, enabled, fiberPhase}]}`.
struct PluginInventory: Equatable {
    struct Entry: Identifiable, Equatable {
        var id: String          // entryId, the `id` for pluginManager/setPluginEnabled
        var moduleName: String
        var title: String
        var summary: String?
        var enabled: Bool
        var phase: String?      // pending | loading | active | failed | unloading
        var error: String?
    }

    var managementAvailable = false
    var entries: [Entry] = []

    init() {}

    init(_ v: JSONValue) {
        managementAvailable = v["managementAvailable"]?.bool ?? false
        entries = (v["entries"]?.array ?? []).compactMap { e in
            guard let id = e["entryId"]?.string else { return nil }
            let module = e["moduleName"]?.string ?? id
            // Many entries use their package name as the title; show it short.
            let title = Localized.text(e.at("meta.title")).map { $0.hasPrefix("@") ? Self.shortName($0) : $0 } ?? Self.shortName(module)
            return Entry(id: id, moduleName: module,
                         title: title,
                         summary: Localized.text(e.at("meta.description")),
                         enabled: e["enabled"]?.bool ?? false, phase: e["fiberPhase"]?.string,
                         error: e.at("meta.error")?.string)
        }
        .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }

    /// `@deepseek-ai/dsh-tool-bash` reads better as `tool bash`.
    static func shortName(_ module: String) -> String {
        let last = module.split(separator: "/").last.map(String.init) ?? module
        return last.replacingOccurrences(of: "dsh-", with: "").replacingOccurrences(of: "-", with: " ")
    }
}

/// `pluginManager/setPluginEnabled` answers a `ChangeResult`.
struct PluginChange: Equatable {
    var changed: Bool
    var application: String     // applied | restart-required | overridden | failed | cancelled
    var enabled: Bool?
    var error: String?

    init(_ v: JSONValue) {
        changed = v["changed"]?.bool ?? false
        application = v["application"]?.string ?? "applied"
        enabled = v["enabled"]?.bool
        error = v.at("error.diagnostic")?.string ?? v.at("error.code")?.string
    }

    /// A sentence for the user, or nil when it simply worked.
    var message: String? {
        switch application {
        case "applied": nil
        case "restart-required": "Saved. The harness applies it after a restart."
        case "overridden": "Saved, but the running profile overrides this plugin."
        case "cancelled": "The change was cancelled."
        default: error.map { "The change failed: \($0)" } ?? "The change failed."
        }
    }
}

/// `skills/list`: `{skills:[{name, description, path?}]}`.
struct SkillInfo: Identifiable, Equatable {
    var name: String
    var summary: String
    var path: String?
    var id: String { path ?? name }

    static func parse(_ v: JSONValue) -> [SkillInfo] {
        (v["skills"]?.array ?? v.array ?? []).compactMap { s in
            s["name"]?.string.map { SkillInfo(name: $0, summary: s["description"]?.string ?? "", path: s["path"]?.string) }
        }
    }
}
