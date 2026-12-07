import Foundation

/// What `session/control` projects about one session beyond its title:
/// todos, plan mode, goal, token usage, context pressure and queued prompts.
struct SessionStatus: Equatable {
    struct Todo: Equatable, Identifiable {
        enum State: String { case pending, inProgress = "in_progress", completed }
        var id: Int
        var content: String
        var state: State
    }

    struct Goal: Equatable {
        var objective: String
        var phase: String          // active | paused | blocked | complete
        var blockedReason: String?
        var roundsStarted: Int
        var maxRounds: Int?
    }

    struct Tokens: Equatable {
        var input = 0, output = 0, cacheRead = 0, cacheWrite = 0
        var total: Int { input + output + cacheRead + cacheWrite }
    }

    struct Context: Equatable {
        var used: Int?
        var window: Int?
        var system: Int?
        var tools: Int?
        var messages: Int?
        /// 0...1 when both the used tokens and the window are known.
        var fraction: Double? {
            guard let used, let window, window > 0 else { return nil }
            return min(1, Double(used) / Double(window))
        }
    }

    struct Queued: Equatable, Identifiable {
        var id: String          // message id, the `itemId` for session/updateQueue
        var text: String
        var target: String      // next-turn | next-step
        var hasAttachments: Bool
    }

    var todos: [Todo] = []
    var planActive = false
    var planPending = false
    var goal: Goal?
    var tokens: Tokens?
    var context = Context()
    var queue: [Queued] = []
    /// The web's Session statistics popover (sessionStats projection).
    var timing = Timing()
    /// The agent preset ("standard", "agent-team"...), for the header chip.
    var agentPreset: String?

    struct Timing: Equatable {
        var llmMs = 0.0, toolMs = 0.0, ttftMs = 0.0, ttftSteps = 0, decodeMs = 0.0, decodeTokens = 0
        var avgTTFT: Double? { ttftSteps > 0 ? ttftMs / Double(ttftSteps) / 1000 : nil }
        var tokensPerSecond: Double? { decodeMs > 0 && decodeTokens > 0 ? Double(decodeTokens) / (decodeMs / 1000) : nil }
    }

    init() {}

    /// `values` is `projections[sessionId]`; `fallbackWindow` is the selected
    /// model's context window when the host does not project one.
    init(_ values: [String: JSONValue], fallbackWindow: Int? = nil) {
        todos = (values["todos"]?.array ?? []).enumerated().compactMap { i, t in
            guard let c = t["content"]?.string else { return nil }
            return Todo(id: i, content: c, state: Todo.State(rawValue: t["status"]?.string ?? "") ?? .pending)
        }
        planActive = values["plan"]?["active"]?.bool ?? false
        planPending = values["plan"]?["pending"]?.bool ?? false

        if let g = values["goal"], let snap = g["goal"], let objective = snap["objective"]?.string {
            goal = Goal(objective: objective, phase: snap["phase"]?.string ?? "active",
                        blockedReason: snap.at("blockedReason.message")?.string ?? snap.at("blockedReason.code")?.string,
                        roundsStarted: g["roundsStarted"]?.int ?? 0, maxRounds: snap["maxGoalRounds"]?.int)
        }

        if let u = values["tokenUsage"], u.object != nil {
            tokens = Tokens(input: u["uncachedInputTokens"]?.int ?? 0, output: u["outputTokens"]?.int ?? 0,
                            cacheRead: u["cacheReadTokens"]?.int ?? 0, cacheWrite: u["cacheWriteTokens"]?.int ?? 0)
        }
        let p = values["contextPressure"]
        context.used = p?["pressureTokens"]?.int ?? p?["projectedTokens"]?.int
        context.window = p?["contextWindow"]?.int ?? fallbackWindow
        if let b = values["contextBreakdown"] {
            context.system = b["systemTokens"]?.int
            context.tools = b["toolsTokens"]?.int
            context.messages = b["messageTokens"]?.int
        }

        if let st = values["sessionStats"] {
            timing = Timing(llmMs: st["llmMs"]?.double ?? 0, toolMs: st["toolMs"]?.double ?? 0,
                            ttftMs: st["ttftMs"]?.double ?? 0, ttftSteps: st["ttftSteps"]?.int ?? 0,
                            decodeMs: st["decodeMs"]?.double ?? 0, decodeTokens: st["decodeTokens"]?.int ?? 0)
        }
        agentPreset = values["agentPreset"]?.string

        // InboxWireState: {"next-turn": [UserMessage], "next-step": [UserMessage]}
        for target in ["next-step", "next-turn"] {
            for m in values["inbox"]?[target]?.array ?? [] {
                guard let id = m["id"]?.string else { continue }
                let blocks = m["content"]?.array ?? []
                let text = blocks.compactMap { $0["type"]?.string == "text" ? $0["text"]?.string : nil }.joined(separator: "\n")
                queue.append(Queued(id: id, text: text, target: target,
                                    hasAttachments: blocks.contains { $0["type"]?.string != "text" }))
            }
        }
    }

    var hasPanel: Bool { !todos.isEmpty || planActive || planPending || goal != nil }
    var doneCount: Int { todos.filter { $0.state == .completed }.count }
    var activeTodo: Todo? { todos.first { $0.state == .inProgress } }

    /// "12.3k" style counts for the small indicator.
    static func compact(_ n: Int) -> String {
        switch n {
        case ..<1000: "\(n)"
        case ..<10_000: String(format: "%.1fk", Double(n) / 1000)
        case ..<1_000_000: "\(n / 1000)k"
        default: String(format: "%.1fM", Double(n) / 1_000_000)
        }
    }
}

extension SessionController {
    /// Edit replaces a queued prompt's text; remove drops it; steer moves it into the running turn.
    enum QueueAction { case edit(String), remove, steer }
}
