import Foundation
import Observation

/// The web Settings dialog, natively: the same server settings (`settings/describe`,
/// `settings/mutate`, `settings/update`), the same lists (permission presets,
/// agent presets, model providers, credentials), so a change on either side shows
/// on the other. Values the web keeps in a browser (shortcuts, Notify me, Message
/// Edit) have app equivalents instead.
enum WebSettings {
    /// One RPC: method and args. `RPCClient.call` in the app, a stub in tests and the demo.
    typealias Call = @MainActor (String, JSONValue) async throws -> JSONValue

    // MARK: General (ns and field per row, as the web's settings-general)

    enum Key {
        static let permission = ("permission", "defaultPreset")
        static let language = ("locale", "preference")
        static let appearance = ("ui-theme", "preference")
        static let fontSize = ("ui-theme", "fontSize")
        static let codeFontSize = ("ui-theme", "codeFontSize")
        static let terminalFontSize = ("ui-theme", "terminalFontSize")
        static let textFont = ("ui-theme", "textFontFamily")
        static let codeFont = ("ui-theme", "codeFontFamily")
        static let terminalFont = ("ui-theme", "terminalFontFamily")
        static let transcriptView = ("ui-chat", "transcriptView")
        static let collapseTiming = ("ui-chat", "collapseTiming")
        static let linkOpening = ("ui-chat", "linkOpening")
        static let performanceUsage = ("ui-chat", "performanceUsage")
        static let codingView = ("ui-settings", "enabled")
        static let busyEnter = ("ui-conversation", "busyEnter")
        static let sessionLog = ("session-log-deepseek", "enabled")
    }

    struct Option: Equatable, Hashable, Identifiable {
        var value: String
        var label: String
        var id: String { value }
    }

    static let languages = [Option(value: "en", label: "English"), Option(value: "zh", label: "中文")]
    static let appearances = [Option(value: "light", label: "Light"), Option(value: "dark", label: "Dark"), Option(value: "system", label: "System")]
    static let transcriptViews = [Option(value: "compact", label: "Compact"), Option(value: "standard", label: "Standard"),
                                  Option(value: "detailed", label: "Detailed"), Option(value: "verbose", label: "Verbose")]
    static let collapseTimings = [Option(value: "completion", label: "On completion"), Option(value: "next-input", label: "On next message")]
    static let busyEnters = [Option(value: "queue", label: "Queue"), Option(value: "steer", label: "Steer")]
    static let performanceUsages = [Option(value: "compact", label: "Compact"), Option(value: "detailed", label: "Detailed")]

    /// Legacy stored values the web reads as Detailed.
    static func transcriptView(_ raw: String?) -> String {
        switch raw {
        case "normal", "expanded": "detailed"
        case let v? where transcriptViews.contains { $0.value == v }: v
        default: "detailed"
        }
    }

    // MARK: Permission presets (`permissionPresets/catalog`)

    struct PermissionCatalog: Equatable {
        var defaultPreset: String?
        var options: [Option]

        init(_ v: JSONValue) {
            defaultPreset = v["defaultPreset"]?.string
            options = (v["defaultOptions"]?.array ?? []).compactMap { o in
                guard let id = o.string ?? o["id"]?.string ?? o["name"]?.string else { return nil }
                return Option(value: id, label: o["label"]?.string ?? PermissionCatalog.label(id))
            }
        }

        /// The web's names; any other preset in Title Case.
        static func label(_ id: String) -> String {
            switch id {
            case "read-only": "Read Only"
            case "workspace-write": "Workspace Write"
            case "danger-full-access": "Full access"
            default: id.split(separator: "-").map { $0.capitalized }.joined(separator: " ")
            }
        }
    }

    // MARK: Agent presets (`agentPresets/list`)

    struct Preset: Equatable, Identifiable {
        var id: String
        var isDefault: Bool
        var name: String?
        var description: String?
        var broken: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            isDefault = v["isDefault"]?.bool ?? false
            name = v["name"]?.string
            description = v["description"]?.string
            broken = v["broken"]?.string ?? (v["broken"]?.bool == true ? "Failed to load" : nil)
        }

        static let builtInNames: [String: (String, String)] = [
            "standard": ("Standard mode", "Work with code, files, and information. Suitable for most tasks, with search, editing, terminal commands, and other tools available as needed."),
            "ptc": ("PTC mode", "Includes all Standard mode capabilities. Better suited to tasks that call tools in batches and then filter, organize, deduplicate, count, or summarize the results."),
            "minimal": ("Minimal mode", "The agent uses a terminal and image reading, with context compaction. Useful for testing and comparing its basic performance."),
            "cordis": ("Creator mode", "Customize DSH through conversation. Let the agent write plugins that add features or UI, or combine tools and prompts to create your own mode."),
        ]

        /// A preset with no name and a known id is built in.
        var isBuiltIn: Bool { name == nil && Self.builtInNames[id] != nil }
        var title: String { name ?? Self.builtInNames[id]?.0 ?? id }
        var detail: String { description ?? Self.builtInNames[id]?.1 ?? "No description." }
        /// Hidden while "Show coding view" is off.
        var isCodingOnly: Bool { id == "ptc" || id == "minimal" }
    }

    static func presets(_ v: JSONValue) -> [Preset] { (v["presets"]?.array ?? []).compactMap(Preset.init) }

    // MARK: Model providers (`llm/listConfigurableProviders` + `settings/describe` + `credentials/describe`)

    struct Provider: Equatable, Identifiable {
        var provider: String
        var displayName: String
        var settingsNs: String
        var settingsPath: [String]
        var defaultBaseURL: String?
        var error: String?
        var id: String { provider }

        init?(_ v: JSONValue) {
            guard let p = v["provider"]?.string, let ns = v["settingsNs"]?.string else { return nil }
            provider = p
            displayName = v["displayName"]?.string ?? p
            settingsNs = ns
            settingsPath = (v["settingsPath"]?.array ?? []).compactMap(\.string)
            defaultBaseURL = v["defaultBaseURL"]?.string
            error = v["error"]?.string
        }

        /// `<PROVIDER>_API_KEY`, unless the profile names one (`apiKeyEnv`).
        func keyRef(profile: JSONValue?) -> String {
            if let env = profile?["apiKeyEnv"]?.string, !env.isEmpty { return env }
            return Self.derivedRef(provider)
        }

        static func derivedRef(_ provider: String) -> String {
            var out = ""
            var gap = false
            for ch in provider.uppercased() {
                if ch.isASCII && (ch.isLetter || ch.isNumber) { out.append(ch); gap = false }
                else if !gap { out.append("_"); gap = true }
            }
            return out + "_API_KEY"
        }
    }

    /// One model of a provider's catalog (`models[i]`).
    struct Model: Equatable {
        /// The row's identity in the editor (the model id can be empty or change).
        let uid = UUID()
        var id: String
        var name: String = ""
        var contextWindow: Int?
        var maxTokens: Int?
        var image = false
        /// Fields the form does not show (reasoning levels, compat), kept as they were.
        var extra: [String: JSONValue] = [:]

        init(id: String) { self.id = id }

        init?(_ v: JSONValue, inputKey: String) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? ""
            contextWindow = v["contextWindow"]?.int
            maxTokens = v["maxTokens"]?.int
            image = (v[inputKey]?.array ?? []).contains { $0.string == "image" }
            var e = v.object ?? [:]
            for k in ["id", "name", "contextWindow", "maxTokens", inputKey] { e[k] = nil }
            extra = e
        }

        static func == (a: Model, b: Model) -> Bool {
            a.id == b.id && a.name == b.name && a.contextWindow == b.contextWindow && a.maxTokens == b.maxTokens
                && a.image == b.image && a.extra == b.extra
        }

        func json(inputKey: String) -> JSONValue {
            var o = extra
            o["id"] = .string(id)
            if !name.isEmpty { o["name"] = .string(name) }
            if let contextWindow { o["contextWindow"] = .number(Double(contextWindow)) }
            if let maxTokens { o["maxTokens"] = .number(Double(maxTokens)) }
            o[inputKey] = .array(image ? ["text", "image"] : ["text"])
            return .object(o)
        }

        /// "131072", "256K", "1M" (the web's accepted forms).
        static func count(_ text: String) -> Int? {
            let t = text.trimmingCharacters(in: .whitespaces).uppercased()
            guard !t.isEmpty else { return nil }
            let mult: Double = t.hasSuffix("K") ? 1024 : t.hasSuffix("M") ? 1024 * 1024 : 1
            let num = Double(mult == 1 ? t : String(t.dropLast()))
            guard let n = num, n > 0 else { return nil }
            return Int((n * mult).rounded())
        }
    }

    /// `llm-deepseek` lists inputs as `inputModalities`; the pi-ai providers as `input`.
    static func inputKey(ns: String) -> String { ns == "llm-deepseek" ? "inputModalities" : "input" }

    // MARK: Errors

    /// The web's messages for the settings errors.
    static func message(_ error: Error) -> String {
        if case HarnessError.remote(let code, let message) = error {
            if code.contains("conflict") { return "These settings changed elsewhere. Try again." }
            if code.contains("rejected") { return "The deployment did not accept these values; they were left for you to correct." }
            return message
        }
        return error.localizedDescription
    }
}

/// The server settings the panes read and write, kept in one place so every pane
/// sees the same revision. Writes go through `settings/mutate` with the
/// namespace's revision; a conflict re-reads once and retries.
@MainActor @Observable
final class SettingsModel {
    private(set) var settings: HarnessSettings?
    var error: String?
    let call: WebSettings.Call

    init(call: @escaping WebSettings.Call) { self.call = call }

    func load() async {
        do {
            settings = HarnessSettings(try await call("settings/describe", .object([:])))
            error = nil
            AppPrefs.sync(from: self)
        } catch let e { error = WebSettings.message(e) }
    }

    func namespace(_ ns: String) -> SettingsNamespace? { settings?.namespaces.first { $0.ns == ns } }
    func has(_ ns: String) -> Bool { namespace(ns) != nil }
    var writable: Bool { settings?.writable ?? false }

    func value(_ key: (String, String)) -> JSONValue? { namespace(key.0)?.value[key.1] }
    func string(_ key: (String, String)) -> String? { value(key)?.string }
    func int(_ key: (String, String)) -> Int? { value(key)?.int }
    func bool(_ key: (String, String)) -> Bool? { value(key)?.bool }

    /// Sets one field (nil unsets it, back to the inherited value). Nil on success, else the message.
    @discardableResult
    func set(_ key: (String, String), _ value: JSONValue?) async -> String? {
        await mutate(key.0, ops: [value.map { ["op": "set", "path": [.string(key.1)], "value": $0] }
                                  ?? ["op": "unset", "path": [.string(key.1)]]])
    }

    func mutate(_ ns: String, ops: [JSONValue], retry: Bool = true) async -> String? {
        var args: [String: JSONValue] = ["ns": .string(ns), "ops": .array(ops)]
        if let r = namespace(ns)?.revision { args["expectedRevision"] = .number(Double(r)) }
        do {
            let v = try await call("settings/mutate", .object(args))
            replace(v, ns: ns)
            AppPrefs.sync(from: self)
            return nil
        } catch HarnessError.remote(let code, _) where retry && code.contains("conflict") {
            await load()
            return await mutate(ns, ops: ops, retry: false)
        } catch let e { return WebSettings.message(e) }
    }

    /// `settings/update` (deep merge), as the Agent presets pane writes.
    func update(_ ns: String, patch: JSONValue) async -> String? {
        do {
            let v = try await call("settings/update", ["ns": .string(ns), "patch": patch])
            replace(v, ns: ns)
            return nil
        } catch let e { return WebSettings.message(e) }
    }

    /// The answer is the namespace's new view; an older host answers nothing useful: re-read.
    private func replace(_ v: JSONValue, ns: String) {
        if let n = SettingsNamespace(v), n.ns == ns, var s = settings, let i = s.namespaces.firstIndex(where: { $0.ns == ns }) {
            s.namespaces[i] = n
            settings = s
        } else {
            Task { await load() }
        }
    }
}

/// What the app applies from the server's General settings, kept on the device so
/// it holds before the first read: theme, content and code font sizes, how much
/// work detail the transcript shows, when it folds, and Send while a turn runs.
enum AppPrefs {
    static let appearance = "appearance"          // light | dark | system (the app's own key)
    static let fontSize = "ui.fontSize"           // px, the web's conversation font size
    static let codeFontSize = "ui.codeFontSize"
    static let transcriptView = "ui.transcriptView"
    static let collapseTiming = "ui.collapseTiming"
    static let busyEnter = "ui.busyEnter"
    /// A project chat shows its tool lines, notices and stats (off: as Claude's, replies only).
    static let projectChatDetails = "project.chatDetails"

    private static var d: UserDefaults { .standard }

    @MainActor static func sync(from m: SettingsModel) {
        if let v = m.string(WebSettings.Key.appearance) { d.set(v, forKey: appearance) }
        if let v = m.int(WebSettings.Key.fontSize) { d.set(v, forKey: fontSize) }
        if let v = m.int(WebSettings.Key.codeFontSize) { d.set(v, forKey: codeFontSize) }
        if m.has("ui-chat") { d.set(WebSettings.transcriptView(m.string(WebSettings.Key.transcriptView)), forKey: transcriptView) }
        if let v = m.string(WebSettings.Key.collapseTiming) { d.set(v, forKey: collapseTiming) }
        if let v = m.string(WebSettings.Key.busyEnter) { d.set(v, forKey: busyEnter) }
    }

    /// Replies scale with the web's font size (14 px is the app's 18 pt body).
    static var contentScale: CGFloat {
        let px = d.integer(forKey: fontSize)
        return px == 0 ? 1 : CGFloat(min(max(px, 10), 22)) / 14
    }

    /// Code blocks and tool output (11 px on the web is the app's 14 pt).
    static var codeScale: CGFloat {
        let px = d.integer(forKey: codeFontSize)
        return px == 0 ? 1 : CGFloat(min(max(px, 10), 16)) / 11
    }

    /// nil until the server was read: the app keeps its own look (folded, tap to open).
    static var workDetails: String? { d.string(forKey: transcriptView) }
    static var collapseOnNextMessage: Bool { d.string(forKey: collapseTiming) == "next-input" }
    static var steerWhileBusy: Bool { d.string(forKey: busyEnter) == "steer" }

    /// Whether a work group starts open, as the web's presentation policy:
    /// Verbose never folds; Detailed and Standard show it while it runs, Detailed
    /// keeps it until the next message when asked to; Compact stays folded.
    static func expanded(live: Bool, latest: Bool) -> Bool {
        switch workDetails {
        case "verbose": true
        case "detailed": live || (latest && collapseOnNextMessage)
        case "standard": live
        default: false
        }
    }
}

extension WebSettings {
    /// A provider being edited or created, as the web's provider card. Only the
    /// fields that changed are written, each at its own path, so the rest of the
    /// profile (compat, timeouts, reasoning levels) stays as it is.
    struct ProviderDraft: Equatable, Identifiable {
        static let apis = [Option(value: "openai-completions", label: "OpenAI Chat Completions"),
                           Option(value: "openai-responses", label: "OpenAI Responses"),
                           Option(value: "anthropic-messages", label: "Anthropic Messages")]

        var provider: String
        var ns: String
        var path: [String]
        var isNew: Bool
        /// A custom provider: the id is typed, the protocol picked.
        var isCustom: Bool
        var displayName = ""
        var baseURL = ""
        var api = ""
        var models: [Model] = []
        var customModels = false
        var apiKey = ""
        var keyRef: String
        var hadKeyEnv: Bool
        var original: JSONValue
        var id: String { provider + (isNew ? "+" : "") }

        init(_ p: Provider, profile: JSONValue?) {
            provider = p.provider
            ns = p.settingsNs
            path = p.settingsPath
            isNew = profile == nil
            isCustom = false
            let v = profile ?? .null
            displayName = v["displayName"]?.string ?? ""
            baseURL = v["baseURL"]?.string ?? ""
            api = v["api"]?.string ?? ""
            let key = WebSettings.inputKey(ns: p.settingsNs)
            customModels = v["models"]?.array != nil
            models = (v["models"]?.array ?? []).compactMap { Model($0, inputKey: key) }
            keyRef = p.keyRef(profile: profile)
            hadKeyEnv = (v["apiKeyEnv"]?.string ?? "").isEmpty == false
            original = v
        }

        /// A custom model API (`llm-pi-ai`, `providers.<id>`).
        init(custom id: String = "") {
            provider = id
            ns = "llm-pi-ai"
            path = ["providers", id]
            isNew = true
            isCustom = true
            api = ProviderDraft.apis[0].value
            customModels = true
            keyRef = id.isEmpty ? "" : Provider.derivedRef(id)
            hadKeyEnv = false
            original = .null
        }

        var isPiAI: Bool { ns == "llm-pi-ai" }

        var problem: String? {
            if isCustom {
                if provider.range(of: "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$", options: .regularExpression) == nil {
                    return "Start with a lowercase letter; then lowercase letters, digits, and dashes."
                }
                guard let u = URL(string: baseURL), ["http", "https"].contains(u.scheme ?? "") else { return "Enter a valid HTTP or HTTPS URL." }
                if models.isEmpty { return "A custom provider needs at least one model." }
            }
            if customModels {
                if models.contains(where: { $0.id.trimmingCharacters(in: .whitespaces).isEmpty }) { return "Model ID is required." }
                if Set(models.map(\.id)).count != models.count { return "Model ID must be unique." }
            }
            return nil
        }

        /// `settings/mutate` ops: a new custom provider in one set; otherwise per changed field.
        var ops: [JSONValue] {
            let key = WebSettings.inputKey(ns: ns)
            let fullPath = isCustom ? ["providers", provider] : path
            func p(_ f: String) -> JSONValue { .array((fullPath + [f]).map(JSONValue.string)) }
            if isCustom {
                var o: [String: JSONValue] = ["api": .string(api), "baseURL": .string(baseURL),
                                              "models": .array(models.map { $0.json(inputKey: key) })]
                if !displayName.isEmpty { o["displayName"] = .string(displayName) }
                if !apiKey.isEmpty { o["apiKeyEnv"] = .string(Provider.derivedRef(provider)) }
                return [["op": "set", "path": .array(fullPath.map(JSONValue.string)), "value": .object(o)]]
            }
            var out: [JSONValue] = []
            func text(_ f: String, _ v: String) {
                let was = original[f]?.string ?? ""
                guard v != was else { return }
                out.append(v.isEmpty ? ["op": "unset", "path": p(f)] : ["op": "set", "path": p(f), "value": .string(v)])
            }
            text("displayName", displayName)
            text("baseURL", baseURL)
            if isPiAI { text("api", api) }
            let was = (original["models"]?.array ?? []).compactMap { Model($0, inputKey: key) }
            if !customModels, original["models"] != nil {
                out.append(["op": "unset", "path": p("models")])
            } else if customModels, models != was || original["models"] == nil {
                out.append(["op": "set", "path": p("models"), "value": .array(models.map { $0.json(inputKey: key) })])
            }
            // A typed key on a pi-ai provider with no key variable names the derived one.
            if isPiAI, !apiKey.isEmpty, !hadKeyEnv {
                out.append(["op": "set", "path": p("apiKeyEnv"), "value": .string(keyRef)])
            }
            return out
        }
    }
}
