import Foundation

/// The gate's admin settings the web shows in Settings (harness-account's
/// sections): "Plugins for everyone" with automatic updates, and "Theme for
/// everyone". Admins only; every change sends `x-harness: 1`.
enum ServerAdmin {
    static let headers = UserAccess.headers
    static let versionsPath = "__harness/api/plugin-versions"
    static let autoUpdatePath = "__harness/api/plugin-auto-update"
    static let themePath = "__harness/api/brand/theme"

    // MARK: Plugins for everyone

    /// each: each person chooses (`off`); same: your version, for people who have it; everyone: installed for everyone.
    enum Mode: String, CaseIterable, Identifiable {
        case off, same, everyone
        var id: String { rawValue }
        var label: String {
            switch self {
            case .off: "Each person chooses"
            case .same: "Your version, for people who have it"
            case .everyone: "Installed for everyone, your version"
            }
        }
    }

    /// `GET plugin-versions`.
    struct Versions: Equatable {
        struct Managed: Identifiable, Equatable { var name: String; var mode: Mode; var version: String?; var id: String { name } }
        struct Installed: Identifiable, Equatable { var name: String; var version: String?; var description: String; var mode: Mode; var id: String { name } }
        struct Change: Identifiable, Equatable { var login: String; var text: String; var failed: Bool; var id: String { "\(login)#\(text)" } }
        var managed: [Managed]
        var installed: [Installed]
        var by: String?
        var at: Date?
        /// After a POST: what changed for whom, and what failed.
        var changes: [Change]

        init(_ v: JSONValue) {
            managed = (v["managed"]?.array ?? []).compactMap { m in
                m["name"]?.string.map { Managed(name: $0, mode: Mode(rawValue: m["mode"]?.string ?? "") ?? .same, version: m["version"]?.string) }
            }
            installed = (v["installed"]?.array ?? []).compactMap { p in
                p["name"]?.string.map {
                    Installed(name: $0, version: p["version"]?.string, description: p["description"]?.string ?? "",
                              mode: Mode(rawValue: p["mode"]?.string ?? "") ?? .off)
                }
            }
            by = v["by"]?.string
            at = v["at"].flatMap(ServerAdmin.date)
            var changes: [Change] = []
            for d in v.at("people.done")?.array ?? [] {
                guard let login = d["login"]?.string else { continue }
                let plugins = (d["plugins"]?.array ?? []).compactMap { p in p["name"]?.string.map { "\(PluginBundle.shortName($0)) \(p["version"]?.string ?? "")" } }
                changes.append(Change(login: login, text: plugins.joined(separator: ", "), failed: false))
            }
            for f in v.at("people.failed")?.array ?? [] {
                guard let login = f["login"]?.string else { continue }
                changes.append(Change(login: login, text: "\(PluginBundle.shortName(f["name"]?.string ?? "")): \(f["why"]?.string ?? "failed")", failed: true))
            }
            self.changes = changes
        }

        /// Managed plugins the admin no longer has installed: only "Stop managing" is left for them.
        var orphans: [Managed] { managed.filter { m in !installed.contains { $0.name == m.name } } }

        /// The admin's version vs what is managed for everyone.
        func state(_ p: Installed) -> String? {
            guard let m = managed.first(where: { $0.name == p.name }) else { return nil }
            if let v = m.version, v != p.version { return "Everyone on \(v), you have \(p.version ?? "another version")" }
            return "Everyone on \(m.version ?? p.version ?? "your version")"
        }
    }

    /// POST body: `{plugins: {name: 'same' | 'everyone' | null}}`.
    static func versionsRequest(_ modes: [String: Mode]) -> JSONValue {
        ["plugins": .object(modes.mapValues { $0 == .off ? .null : .string($0.rawValue) })]
    }

    // MARK: Automatic updates

    /// `GET plugin-auto-update`.
    struct AutoUpdate: Equatable {
        struct Line: Identifiable, Equatable { var text: String; var failed: Bool; var id: String { text } }
        var on: Bool
        var everyHours: Int
        var people: Bool
        var by: String?
        var running: Bool
        var lastAt: Date?
        var last: [Line]

        init(_ v: JSONValue) {
            on = v["on"]?.bool ?? false
            everyHours = v["everyHours"]?.double.map(Int.init) ?? 24
            people = v["people"]?.bool ?? false
            by = v["by"]?.string
            running = v["running"]?.bool ?? false
            lastAt = v.at("last.at").flatMap(ServerAdmin.date)
            var lines: [Line] = []
            for d in v.at("last.done")?.array ?? [] {
                lines.append(Line(text: "@\(d["login"]?.string ?? "?"): \(PluginBundle.shortName(d["name"]?.string ?? "")) \(d["from"]?.string ?? "") → \(d["to"]?.string ?? "")", failed: false))
            }
            for f in v.at("last.failed")?.array ?? [] {
                lines.append(Line(text: "@\(f["login"]?.string ?? "?"): \(PluginBundle.shortName(f["name"]?.string ?? "")): \(f["why"]?.string ?? "failed")", failed: true))
            }
            last = lines
        }
    }

    // MARK: Theme for everyone

    /// `GET brand/theme`.
    struct Theme: Equatable {
        struct Applied: Equatable { var name: String; var version: String?; var by: String?; var at: Date? }
        struct Installed: Identifiable, Equatable { var name: String; var version: String?; var description: String; var problem: String?; var id: String { name } }
        var applied: Applied?
        var installed: [Installed]
        /// After a change: profiles that could not be linked again.
        var failed: [String]

        init(_ v: JSONValue) {
            if let a = v["applied"], let name = a["name"]?.string {
                applied = Applied(name: name, version: a["version"]?.string, by: a["by"]?.string, at: a["at"].flatMap(ServerAdmin.date))
            }
            installed = (v["installed"]?.array ?? []).compactMap { t in
                t["name"]?.string.map { Installed(name: $0, version: t["version"]?.string, description: t["description"]?.string ?? "", problem: t["problem"]?.string) }
            }
            failed = (v["failed"]?.array ?? []).compactMap { $0.string ?? $0["login"]?.string }
        }
    }

    static func date(_ v: JSONValue) -> Date? {
        if let n = v.double { return Date(timeIntervalSince1970: n > 1e12 ? n / 1000 : n) }
        guard let s = v.string else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }
}
