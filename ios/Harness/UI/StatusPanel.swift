import SwiftUI

/// Compact, collapsible strip under the top bar: goal, plan mode and todos.
struct StatusPanel: View {
    var status: SessionStatus
    /// Runs a slash command ("/goal pause", "/plan off"); nil hides the actions.
    var run: ((String) -> Void)? = nil
    @AppStorage("statusPanelOpen") private var wanted = false
    /// The phone's keyboard is up: with the panel open too, one line of the chat was left.
    @State private var typing = false

    private var open: Bool { wanted && !typing }

    var body: some View {
        if status.hasPanel {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    let show = !open
                    UIApplication.dismissKeyboard()
                    withAnimation(.snappy(duration: 0.2)) { wanted = show; typing = false }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: icon).foregroundStyle(Theme.accentText)
                        Text(headline).lineLimit(1)
                        Spacer(minLength: 4)
                        if !status.todos.isEmpty {
                            Text("\(status.doneCount)/\(status.todos.count)").monospacedDigit().foregroundStyle(Theme.secondary)
                        }
                        Image(systemName: open ? "chevron.up" : "chevron.down").font(.scaled(size: 11, weight: .bold))
                            .foregroundStyle(Theme.secondary)
                    }
                    .font(.scaled(size: 15))
                    .frame(minHeight: 36).contentShape(Rectangle())
                }
                .foregroundStyle(Theme.ink)
                .accessibilityHint(open ? "Hides the session status" : "Shows goal, plan and tasks")

                if open {
                    #if os(iOS)
                    // A long task list scrolls in its card: open, it left a phone no room for the chat.
                    CappedHeight(max: 200) {
                        ScrollView { details }.scrollBounceBehavior(.basedOnSize)
                    }
                    #else
                    details
                    #endif
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 4)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Size.cardRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Size.cardRadius, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            .padding(.horizontal, 12).padding(.bottom, 6)
            #if os(iOS)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
                // A real keyboard only: rotating the open iPhone Duo announces one that never appears.
                let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
                guard UIDevice.current.userInterfaceIdiom == .phone, end.height > 120 else { return }
                withAnimation(Motion.standard) { typing = true }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
                withAnimation(Motion.standard) { typing = false }
            }
            #endif
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let g = status.goal { goalView(g) }
            if status.planActive || status.planPending {
                Label(status.planPending ? "Plan mode starting" : "Plan mode: the agent plans before it edits",
                      systemImage: "list.bullet.clipboard")
                    .font(.scaled(size: 15)).foregroundStyle(Theme.secondary)
                if let run, status.planActive {
                    Button("Turn off plan mode") { run("/plan off") }
                        .buttonStyle(.borderless).font(Typo.caption)
                }
            }
            if !status.todos.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(status.todos) { t in todoRow(t) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var icon: String {
        if status.goal != nil { return "scope" }
        if !status.todos.isEmpty { return "checklist" }
        return "list.bullet.clipboard"
    }

    private var headline: String {
        if let t = status.activeTodo { return t.content }
        if let g = status.goal { return g.objective }
        if !status.todos.isEmpty { return status.doneCount == status.todos.count ? "All tasks done" : "Tasks" }
        return "Plan mode"
    }

    private func goalView(_ g: SessionStatus.Goal) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text("Goal").font(Typo.captionStrong).foregroundStyle(Theme.secondary)
                Text(g.phase.capitalized).font(Typo.captionStrong)
                    .foregroundStyle(g.phase == "blocked" ? Theme.warnText : g.phase == "complete" ? Theme.success : Theme.secondary)
                if let m = g.maxRounds { Text("round \(g.roundsStarted) of \(m)").font(Typo.caption).foregroundStyle(Theme.secondary) }
            }
            Text(g.objective).font(.scaled(size: 15))
            if let r = g.blockedReason { Text(r).font(Typo.footnote).foregroundStyle(Theme.warnText) }
            if let run, g.phase != "complete" {
                HStack(spacing: Space.l) {
                    if g.phase == "paused" {
                        Button("Resume", systemImage: "play.fill") { run("/goal resume") }
                    } else {
                        Button("Pause", systemImage: "pause.fill") { run("/goal pause") }
                    }
                    Button("Clear", systemImage: "xmark", role: .destructive) { run("/goal clear") }
                }
                .buttonStyle(.borderless).labelStyle(.titleAndIcon).font(Typo.caption)
                .padding(.top, 2)
            }
        }
    }

    private func todoRow(_ t: SessionStatus.Todo) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: t.state == .completed ? "checkmark.circle.fill" : t.state == .inProgress ? "circle.dotted.circle" : "circle")
                .foregroundStyle(t.state == .completed ? Theme.success : t.state == .inProgress ? Theme.ink : Theme.secondary)
            Text(t.content).font(.scaled(size: 15))
                .strikethrough(t.state == .completed, color: Theme.secondary)
                .foregroundStyle(t.state == .completed ? Theme.secondary : Theme.ink)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(t.state == .completed ? "done" : t.state == .inProgress ? "in progress" : "to do")
    }
}

/// Small ring for context pressure; tap for token usage and the breakdown.
/// Context pressure and token usage, shown as a sheet from the session menu.
struct ContextDetails: View {
    var status: SessionStatus

    var body: some View {
        details
            .presentationDetents([.medium])
            .presentationBackground(Theme.surface)
    }

    /// "64% of context used" for the menu item, nil when unknown.
    static func menuTitle(_ status: SessionStatus) -> String {
        if let f = status.context.fraction { return "Context: \(Int((f * 100).rounded()))% used" }
        return "Context and tokens"
    }

    private var color: Color {
        let f = status.context.fraction ?? 0
        return f > 0.85 ? Theme.danger : f > 0.6 ? Theme.warn : Theme.brand
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Context").font(Typo.title)
            let c = status.context
            if let used = c.used {
                row("Used", c.window.map { "\(SessionStatus.compact(used)) of \(SessionStatus.compact($0))" } ?? SessionStatus.compact(used))
            }
            if let f = c.fraction { ProgressView(value: f).tint(color) }
            if let s = c.system { row("System", SessionStatus.compact(s)) }
            if let t = c.tools { row("Tools", SessionStatus.compact(t)) }
            if let m = c.messages { row("Messages", SessionStatus.compact(m)) }
            if let t = status.tokens {
                Divider()
                Text("Tokens this session").font(Typo.title)
                row("Input", SessionStatus.compact(t.input))
                row("Output", SessionStatus.compact(t.output))
                row("Cache read", SessionStatus.compact(t.cacheRead))
                row("Cache write", SessionStatus.compact(t.cacheWrite))
            }
        }
        .font(.scaled(size: 15))
        .padding(.horizontal, 20).padding(.top, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .foregroundStyle(Theme.ink)
    }

    private func row(_ k: String, _ v: String) -> some View {
        HStack { Text(k).foregroundStyle(Theme.secondary); Spacer(); Text(v).monospacedDigit() }
    }
}

/// Prompts waiting for the next turn or step, above the composer.
struct QueueDock: View {
    var queue: [SessionStatus.Queued]
    var running: Bool
    var update: (String, SessionController.QueueAction) -> Void
    @State private var editing: SessionStatus.Queued?
    @State private var draft = ""

    var body: some View {
        if !queue.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(queue.count == 1 ? "1 queued message" : "\(queue.count) queued messages")
                    .font(Typo.captionStrong).foregroundStyle(Theme.secondary)
                ForEach(queue) { q in
                    HStack(spacing: 8) {
                        Image(systemName: q.target == "next-step" ? "arrow.turn.down.right" : "clock")
                            .font(.scaled(size: 13)).foregroundStyle(Theme.secondary)
                        Text(q.text.isEmpty ? (q.hasAttachments ? "Attachment" : "Empty") : q.text)
                            .font(.scaled(size: 15)).lineLimit(2)
                        Spacer(minLength: 4)
                        Menu {
                            if !q.hasAttachments {
                                Button("Edit", systemImage: "pencil") { draft = q.text; editing = q }
                            }
                            if running && q.target == "next-turn" {
                                Button("Send now", systemImage: "arrow.up.circle") { update(q.id, .steer) }
                            }
                            Button("Remove", systemImage: "trash", role: .destructive) { update(q.id, .remove) }
                        } label: {
                            Image(systemName: "ellipsis").frame(width: 36, height: 36).contentShape(Rectangle())
                        }
                        .accessibilityLabel("Queued message actions")
                        .foregroundStyle(Theme.secondary)
                    }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Size.cardRadius, style: .continuous))
            .padding(.horizontal, 12).padding(.bottom, 6)
            .alert("Edit queued message", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
                TextField("Message", text: $draft, axis: .vertical)
                Button("Cancel", role: .cancel) {}
                Button("Save") {
                    let t = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                    if let q = editing, !t.isEmpty { update(q.id, .edit(t)) }
                }
            }
        }
    }
}

/// As tall as its content (a scroll view: its rows), up to `max`.
private struct CappedHeight: Layout {
    var max: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        let whole = view.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
        return CGSize(width: proposal.width ?? whole.width, height: Swift.min(whole.height, max))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}
