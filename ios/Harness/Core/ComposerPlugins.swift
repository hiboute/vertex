import Foundation

/// Sub-agent models (plugins/subagent-models): the composer's Sub-agents chip.
/// Per chat, off by default: on, the main agent may hand self-contained tasks
/// to sub-agents on another model the person picks.
///
///   GET  api/subagent-models/state?sessionId=  -> {routes, parent, choice, readOnly, fixed}
///   POST api/subagent-models/act {sessionId, enabled, provider?, model?} -> the same
///
/// The routes are every model of the LLM runtime except the chat's own. A
/// sub-agent's own chat shows its root chat's choice, read-only.
enum SubagentModels {
    struct Route: Identifiable, Equatable, Hashable {
        var provider: String
        var model: String
        var name: String
        var providerName: String
        /// False when the chat's fixed list of sub-agent models leaves it out.
        var allowed: Bool
        var id: String { provider + "\u{0}" + model }

        init?(_ v: JSONValue) {
            guard let p = v["provider"]?.string, let m = v["model"]?.string else { return nil }
            provider = p
            model = m
            name = v["name"]?.string ?? m
            providerName = v["providerName"]?.string ?? p
            allowed = v["allowed"]?.bool ?? true
        }

        init(provider: String, model: String, name: String, providerName: String, allowed: Bool = true) {
            self.provider = provider
            self.model = model
            self.name = name
            self.providerName = providerName
            self.allowed = allowed
        }
    }

    struct State: Equatable {
        var routes: [Route] = []
        var enabled = false
        var provider: String?
        var model: String?
        var readOnly = false

        init() {}
        init(_ v: JSONValue) {
            routes = (v["routes"]?.array ?? []).compactMap(Route.init)
            enabled = v.at("choice.enabled")?.bool ?? false
            provider = v.at("choice.provider")?.string
            model = v.at("choice.model")?.string
            readOnly = v["readOnly"]?.bool ?? false
        }

        /// The chip shows only when there is a model to pick, or one is picked.
        var shown: Bool { !routes.isEmpty || enabled }

        var current: Route? {
            guard enabled else { return nil }
            return routes.first { $0.provider == provider && $0.model == model }
        }

        func isPicked(_ r: Route) -> Bool { enabled && r.provider == provider && r.model == model }

        /// "Sub-agents: Off" or "Sub-agents: Qwen3 Coder".
        var label: String { enabled ? "Sub-agents: \(current?.name ?? model ?? "")" : "Sub-agents: Off" }

        /// The routes by provider, in the order they come.
        var groups: [ProviderGroup] {
            var out: [ProviderGroup] = []
            for r in routes {
                if let i = out.firstIndex(where: { $0.id == r.provider }) { out[i].routes.append(r) }
                else { out.append(ProviderGroup(id: r.provider, name: r.providerName, routes: [r])) }
            }
            return out
        }

        /// The same state with `choice` picked (nil: Off), for a pick not saved yet.
        func picking(_ choice: Route?) -> State {
            var s = self
            s.enabled = choice != nil
            s.provider = choice?.provider
            s.model = choice?.model
            return s
        }
    }

    /// One provider's models in the menu.
    struct ProviderGroup: Identifiable, Equatable {
        var id: String
        var name: String
        var routes: [Route]
    }

    static let hint = "The main agent keeps quick steps and may hand self-contained tasks (research, a scoped change, a review) to a sub-agent on this model."
    static let offHint = "Sub-agents still run, on this chat's model."
    static let readOnlyHint = "Set by the chat that started this sub-agent."

    @MainActor static func state(_ rpc: RPCClient, sessionId: String) async throws -> State {
        State(try await rpc.http("GET", "api/subagent-models/state", query: ["sessionId": sessionId]))
    }

    /// Off (`route` nil) or on with `route`; answers the new state.
    @MainActor static func pick(_ rpc: RPCClient, sessionId: String, route: Route?) async throws -> State {
        var body: [String: JSONValue] = ["sessionId": .string(sessionId), "enabled": .bool(route != nil)]
        if let route {
            body["provider"] = .string(route.provider)
            body["model"] = .string(route.model)
        }
        return State(try await rpc.http("POST", "api/subagent-models/act", json: .object(body), headers: ["x-harness": "1"]))
    }

    #if DEBUG
    static var demo: State {
        var s = State()
        s.routes = [
            Route(provider: "deepseek", model: "deepseek-reasoner", name: "DeepSeek Reasoner", providerName: "DeepSeek"),
            Route(provider: "deepseek", model: "deepseek-chat", name: "DeepSeek Chat", providerName: "DeepSeek"),
            Route(provider: "litellm", model: "qwen3-coder", name: "Qwen3 Coder", providerName: "Sparks"),
        ]
        s.enabled = true
        s.provider = "litellm"
        s.model = "qwen3-coder"
        return s
    }
    #endif
}

/// Harness adapter (plugins/harness-adapter): the composer's Adapter switch,
/// shown while this chat's Spark model has a harness adapter (a LoRA tuned for
/// coding agents) served beside it. On, the chat's next requests go to the
/// model with the adapter; off, back to the plain model.
///
///   GET  api/harness-adapter/state?sessionId=  -> {available, on, spark, base, adapter: {model, name}}
///   POST api/harness-adapter/set {sessionId, on} -> the same
enum HarnessAdapter {
    struct State: Equatable {
        var available = false
        var on = false
        var base: String?
        var adapterModel: String?
        var adapterName: String?

        init() {}
        init(_ v: JSONValue) {
            available = v["available"]?.bool ?? false
            on = v["on"]?.bool ?? false
            base = v["base"]?.string
            adapterModel = v.at("adapter.model")?.string
            adapterName = v.at("adapter.name")?.string
        }

        var name: String { adapterName ?? "Harness adapter" }

        /// What the switch does, as the web's tooltip.
        var detail: String {
            let model = adapterModel ?? "the adapter's model"
            return on
                ? "This chat uses \(model), the model tuned for agent work. Switch off to go back to \(base ?? "the plain model")."
                : "Switch this chat to \(model), the same model tuned for agent work (fewer steps, fewer tokens)."
        }
    }

    @MainActor static func state(_ rpc: RPCClient, sessionId: String) async throws -> State {
        State(try await rpc.http("GET", "api/harness-adapter/state", query: ["sessionId": sessionId]))
    }

    @MainActor static func set(_ rpc: RPCClient, sessionId: String, on: Bool) async throws -> State {
        var s = State(try await rpc.http("POST", "api/harness-adapter/set",
                                         json: ["sessionId": .string(sessionId), "on": .bool(on)], headers: ["x-harness": "1"]))
        s.on = on
        return s
    }

    #if DEBUG
    static var demo: State {
        var s = State()
        s.available = true
        s.on = false
        s.base = "spark"
        s.adapterModel = "spark-adapter"
        s.adapterName = "Qwen3.8 27B super-adapter"
        return s
    }
    #endif
}
