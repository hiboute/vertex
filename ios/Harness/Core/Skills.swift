import Foundation

/// The vertex-skills plugin's routes (`api/vertex-skills/...`), as the web's
/// Plugins > Skills tab reads them: the person's skills, the other skills dsh
/// sees, the skill marketplaces and their offers.
enum VertexSkills {
    static let base = "api/vertex-skills/"

    /// One of the person's skills (`GET list`'s `skills`, `GET skill`).
    struct Skill: Identifiable, Equatable {
        var name: String
        var title: String
        var summary: String
        var enabled: Bool
        var version: Int
        var categories: [String]
        /// you | upload | marketplace
        var sourceKind: String
        var publisher: String?
        var id: String { name }

        init?(_ v: JSONValue) {
            guard let name = v["name"]?.string ?? v["id"]?.string else { return nil }
            self.name = name
            title = v["title"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? name
            summary = v["description"]?.string ?? ""
            enabled = v["enabled"]?.bool ?? true
            version = v["version"]?.double.map(Int.init) ?? 1
            categories = v["categories"]?.array?.compactMap(\.string) ?? []
            sourceKind = v.at("source.kind")?.string ?? "you"
            publisher = v.at("source.publisher")?.string ?? v["publisher"]?.string
        }

        /// The web's filter: All, On or Off, then the search words over title, name and description.
        func matches(_ query: String, _ filter: String) -> Bool {
            (filter == "all" || (filter == "on") == enabled) &&
                (query.isEmpty || "\(title) \(name) \(summary)".localizedCaseInsensitiveContains(query))
        }
    }

    /// `GET skill?name=`: the skill with its files, saved versions and instructions.
    struct Detail: Equatable {
        struct File: Identifiable, Equatable { var path: String; var size: Int; var id: String { path } }
        struct Version: Identifiable, Equatable { var v: Int; var at: Date?; var note: String; var id: Int { v } }
        var skill: Skill
        var files: [File]
        var versions: [Version]
        var body: String

        init?(_ v: JSONValue) {
            guard let skill = Skill(v) else { return nil }
            self.skill = skill
            files = (v["files"]?.array ?? []).compactMap { f in
                f["path"]?.string.map { File(path: $0, size: f["size"]?.double.map(Int.init) ?? 0) }
            }
            versions = (v["versions"]?.array ?? []).compactMap { x in
                x["v"]?.double.map { Version(v: Int($0), at: x["at"]?.string.flatMap(ISO8601.parse), note: x["note"]?.string ?? "") }
            }
            body = v["body"]?.string ?? ""
        }
    }

    /// A skill another root holds (dsh's built-in or project skills): listed, not managed here.
    struct Other: Identifiable, Equatable {
        var name: String
        var summary: String
        var source: String
        var id: String { "\(source)#\(name)" }

        static func parse(_ v: JSONValue) -> [Other] {
            (v["others"]?.array ?? []).compactMap { o in
                o["name"]?.string.map { Other(name: $0, summary: o["description"]?.string ?? "", source: o["source"]?.string ?? "") }
            }
        }
    }

    /// One skill a marketplace offers (`GET market`).
    struct Offer: Identifiable, Equatable {
        var skill: Skill
        var market: String
        var marketName: String
        var ref: String?
        var update: Bool
        var installedAs: String?
        var id: String { "\(market)@\(ref ?? "")#\(skill.name)" }

        static func parse(_ v: JSONValue) -> [Offer] {
            (v["marketplaces"]?.array ?? []).flatMap { m -> [Offer] in
                guard let url = m["url"]?.string else { return [] }
                let name = m["name"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? url
                return (m["items"]?.array ?? []).compactMap { item in
                    guard let skill = Skill(item) else { return nil }
                    return Offer(skill: skill, market: url, marketName: name, ref: m["ref"]?.string,
                                 update: item["update"]?.bool == true, installedAs: item["installed"]?.string)
                }
            }
        }

        /// `POST install`'s body: install, or update the copy installed from the same folder.
        var installRequest: JSONValue {
            var args: [String: JSONValue] = ["marketplace": .string(market), "id": .string(skill.name)]
            if let ref { args["ref"] = .string(ref) }
            return .object(args)
        }
    }

    /// One configured marketplace (`GET marketplaces`); the built-in one cannot be removed.
    struct Marketplace: Identifiable, Equatable {
        var url: String
        var ref: String
        var name: String
        var builtIn: Bool
        var id: String { "\(url)@\(ref)" }

        static func parse(_ v: JSONValue) -> [Marketplace] {
            (v["marketplaces"]?.array ?? []).compactMap { m in
                m["url"]?.string.map {
                    Marketplace(url: $0, ref: m["ref"]?.string ?? "", name: m["name"]?.string ?? "", builtIn: m["builtIn"]?.bool == true)
                }
            }
        }

        var label: String {
            let address = url.replacingOccurrences(of: "https://github.com/", with: "")
            return name.isEmpty ? address : name
        }
    }

    /// `POST upload`'s body: a .zip, .skill or .md file, as base64.
    static func uploadRequest(filename: String, data: Data) -> JSONValue {
        ["filename": .string(filename), "data": .string(data.base64EncodedString())]
    }
}

private enum ISO8601 {
    static func parse(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }
}
