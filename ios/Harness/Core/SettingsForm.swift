import Foundation

/// `settings/describe`: `{writable, hasDocument, namespaces:[SettingsNamespaceView]}`.
struct HarnessSettings: Equatable {
    var writable = false
    var namespaces: [SettingsNamespace] = []

    init() {}
    init(_ v: JSONValue) {
        writable = v["writable"]?.bool ?? false
        namespaces = (v["namespaces"]?.array ?? []).compactMap(SettingsNamespace.init)
            .sorted { $0.ns.localizedStandardCompare($1.ns) == .orderedAscending }
    }
}

/// One profile entry: its schemastery schema, redacted value and revision.
struct SettingsNamespace: Identifiable, Equatable {
    var ns: String
    var schema: JSONValue
    var value: JSONValue
    var user: JSONValue?
    var revision: Int?
    var secrets: [[String]: Bool]   // path -> set
    var autoGenerate: Bool
    var id: String { ns }

    init?(_ v: JSONValue) {
        guard let ns = v["ns"]?.string else { return nil }
        self.ns = ns
        schema = v["schema"] ?? .null
        value = v["value"] ?? .null
        user = v["user"]
        revision = v["revision"]?.int
        autoGenerate = v["autoGenerate"]?.bool ?? true
        var s: [[String]: Bool] = [:]
        for e in v["secrets"]?.array ?? [] {
            if let p = e["path"]?.array?.compactMap(\.string) { s[p] = e["set"]?.bool ?? false }
        }
        secrets = s
    }

    var fields: [SettingsField] { SettingsField.flatten(schema: schema, value: value, secrets: secrets, user: user) }

    /// Display name: `llm-deepseek` becomes `LLM DeepSeek`.
    var title: String { Self.title(ns) }

    static let words = ["llm": "LLM", "ui": "UI", "ai": "AI", "api": "API", "pi": "Pi", "deepseek": "DeepSeek", "mcp": "MCP"]

    static func title(_ ns: String) -> String {
        ns.split(separator: "-").map { w in words[String(w)] ?? w.capitalized }.joined(separator: " ")
    }
}

/// One editable leaf of a namespace form.
struct SettingsField: Identifiable, Equatable {
    enum Kind: Equatable {
        case toggle
        case number(min: Double?, max: Double?, step: Double?, integer: Bool)
        case text(multiline: Bool)
        case secret(isSet: Bool)
        case choice([Option])
        /// Lists, dictionaries and mixed unions: shown read-only as JSON.
        case readOnly(String)
    }

    struct Option: Equatable { var label: String; var value: JSONValue }

    var path: [String]
    var section: String?
    var label: String
    var help: String?
    var kind: Kind
    var value: JSONValue?
    var defaultValue: JSONValue?
    var overridden: Bool
    var id: String { path.joined(separator: ".") }

    /// Walk the schema, emitting leaves in declaration order. Nested objects
    /// become sections named after their key path.
    static func flatten(schema: JSONValue, value: JSONValue, secrets: [[String]: Bool], user: JSONValue?) -> [SettingsField] {
        let r = Resolver(root: schema)
        var out: [SettingsField] = []
        func walk(_ node: JSONValue?, _ path: [String]) {
            guard let node = r.resolve(node) else { return }
            if node.at("meta.hidden")?.bool == true { return }
            let type = node["type"]?.string ?? "any"
            switch type {
            case "object":
                for (k, child) in r.dict(node) { walk(child, path + [k]) }
            case "intersect":
                for child in r.list(node) { walk(child, path) }
            default:
                guard !path.isEmpty else { return }
                out.append(leaf(node, type: type, path: path))
            }
        }
        func leaf(_ node: JSONValue, type: String, path: [String]) -> SettingsField {
            let meta = node["meta"]
            let kind: Kind
            if let isSet = secrets[path] {
                kind = .secret(isSet: isSet)
            } else {
                kind = r.kind(node, type: type)
            }
            return SettingsField(
                path: path, section: path.count > 1 ? path.dropLast().joined(separator: " › ") : nil,
                label: path.last ?? "", help: Localized.text(meta?["description"]),
                kind: kind, value: value.at(path), defaultValue: meta?["default"],
                overridden: user?.at(path) != nil)
        }
        walk(schema, [])
        return out
    }

    /// Schemastery's toJSON either inlines children or writes `{uid, refs}`
    /// with children as numeric references; both are accepted.
    struct Resolver {
        var refs: [String: JSONValue]

        init(root: JSONValue) { refs = root["refs"]?.object ?? [:] }

        func resolve(_ v: JSONValue?) -> JSONValue? {
            guard let v else { return nil }
            if let n = v.int, v.double != nil { return refs[String(n)] }
            if v["type"] == nil, let uid = v["uid"]?.int { return refs[String(uid)] }
            return v
        }

        func dict(_ node: JSONValue) -> [(String, JSONValue)] {
            // Object key order is lost in JSONValue; keep a stable alphabetical order.
            (node["dict"]?.object ?? [:]).sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
        }

        func list(_ node: JSONValue) -> [JSONValue] { node["list"]?.array ?? [] }

        func kind(_ node: JSONValue, type: String) -> Kind {
            let meta = node["meta"]
            switch type {
            case "boolean": return .toggle
            case "number", "natural", "percent":
                return .number(min: meta?["min"]?.double ?? (type == "natural" ? 0 : type == "percent" ? 0 : nil),
                               max: meta?["max"]?.double ?? (type == "percent" ? 1 : nil),
                               step: meta?["step"]?.double ?? (type == "natural" ? 1 : nil),
                               integer: type == "natural")
            case "string":
                let role = meta?["role"]?.string
                if role == "secret" { return .secret(isSet: false) }
                return .text(multiline: role == "textarea")
            case "union":
                let items = list(node).compactMap(resolve)
                let consts = items.filter { $0["type"]?.string == "const" }
                let others = items.filter { $0["type"]?.string != "const" }
                if !consts.isEmpty, others.isEmpty {
                    return .choice(consts.map { c in
                        let v = c["value"] ?? .null
                        return Option(label: Localized.text(c.at("meta.description")) ?? Self.label(v), value: v)
                    })
                }
                // `X | null` style optionals edit as X.
                if others.count == 1, consts.allSatisfy({ $0["value"]?.isNull ?? true }), let only = others.first {
                    return kind(only, type: only["type"]?.string ?? "any")
                }
                return .readOnly("one of several shapes")
            default:
                return .readOnly(type)
            }
        }

        static func label(_ v: JSONValue) -> String {
            switch v {
            case .string(let s): s
            case .number(let n): n.rounded() == n ? String(Int(n)) : String(n)
            case .bool(let b): b ? "On" : "Off"
            case .null: "None"
            default: (try? String(decoding: v.encoded(), as: UTF8.self)) ?? "?"
            }
        }
    }
}

extension JSONValue {
    func at(_ path: [String]) -> JSONValue? {
        var cur: JSONValue? = self
        for p in path { cur = cur?[p] }
        return cur
    }

    var displayString: String {
        switch self {
        case .string(let s): return s
        case .null: return ""
        default: return SettingsField.Resolver.label(self)
        }
    }
}

/// Pending edits for one namespace, sent as `settings/mutate` path ops.
struct SettingsEdits: Equatable {
    var changes: [[String]: JSONValue?] = [:]   // nil value = unset (back to default)

    var isEmpty: Bool { changes.isEmpty }

    var ops: [JSONValue] {
        changes.sorted { $0.key.joined(separator: ".") < $1.key.joined(separator: ".") }.map { path, value in
            let p = JSONValue.array(path.map(JSONValue.string))
            if let value { return ["op": "set", "path": p, "value": value] }
            return ["op": "unset", "path": p]
        }
    }
}
