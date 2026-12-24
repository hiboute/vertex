import SwiftUI

/// The web's line under a user message: the time it was sent and Copy.
struct UserMessageFooter: View {
    var text: String
    var time: Date?
    /// The message-edit plugin's Retry and Edit (each makes a new branch).
    var onRetry: (() -> Void)? = nil
    var onEdit: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: Space.m) {
            if let time { Text(time, format: .dateTime.hour().minute()).monospacedDigit() }
            if let onRetry { icon("arrow.clockwise", "Retry", onRetry) }
            if let onEdit { icon("pencil", "Edit", onEdit) }
            CopyIconButton(text: text)
        }
        .font(Typo.caption)
        .foregroundStyle(Theme.tertiary)
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

private func icon(_ name: String, _ label: String, _ act: @escaping () -> Void) -> some View {
    Button(action: act) {
        Image(systemName: name).font(.scaled(size: 12))
            .frame(width: 24, height: 24).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help(label)
    .accessibilityLabel(label)
}

/// The web's row under the last reply of a turn: Copy, how long the turn
/// took, the tokens it used and the time.
struct ReplyFooter: View {
    var text: String
    var meta: Transcript.ItemMeta
    /// "Branch into a new conversation" from this reply.
    var onBranch: (() -> Void)? = nil
    /// The recorded rating ("positive"/"negative") and how to change it; nil hides the thumbs.
    var rating: String? = nil
    var onRate: ((String) -> Void)? = nil
    /// Read aloud (the Voice plugin): the session and this reply's message.
    var readAloud: (sessionId: String, messageId: String)? = nil
    @Environment(HarnessStore.self) private var store

    var body: some View {
        layout
            .labelStyle(.titleAndIcon)
            .font(Typo.caption)
            .foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var layout: some View {
        #if os(iOS)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Space.l) { actions; details }
            VStack(alignment: .leading, spacing: Space.s) {
                actions
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Space.m) { details }
                    VStack(alignment: .leading, spacing: Space.xs) { details }
                }
            }
        }
        #else
        HStack(spacing: Space.l) { actions; details }
        #endif
    }

    private var actions: some View {
        HStack(spacing: Space.l) {
            CopyIconButton(text: text)
            if let r = readAloud, store.readAloud.available {
                let mine = store.readAloud.key == r.sessionId + "/" + r.messageId
                Button { store.readAloud.toggle(store.rpc, sessionId: r.sessionId, messageId: r.messageId) } label: {
                    Image(systemName: mine ? "stop.fill" : "speaker.wave.2").font(.scaled(size: 12))
                        .foregroundStyle(mine ? Theme.ink : Theme.tertiary)
                        .frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(mine ? "Stop reading" : "Read aloud")
                .accessibilityLabel(mine ? "Stop reading" : "Read aloud")
                .accessibilityIdentifier("reply.readAloud")
            }
            // The workbench's bookmark on this answer (Today lists the bookmarks).
            if let r = readAloud { BookmarkIconButton(sessionId: r.sessionId, messageId: r.messageId) }
            if let onRate {
                thumb("positive", "hand.thumbsup", "Good response", onRate)
                thumb("negative", "hand.thumbsdown", "Bad response", onRate)
            }
            if let onBranch {
                Button(action: onBranch) {
                    Image(systemName: "arrow.triangle.branch").font(.scaled(size: 12))
                        .frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Branch into a new conversation")
                .accessibilityLabel("Branch into a new conversation")
            }
        }
    }

    @ViewBuilder private var details: some View {
        if let s = meta.turnSeconds {
            Label("Completed in \(Self.duration(s))", systemImage: "checkmark.circle")
        }
        if let t = meta.turnTokens {
            Label("Usage \(Self.tokens(t)) tok", systemImage: "cylinder.split.1x2")
        }
        if let time = meta.time {
            Text(time, format: .dateTime.hour().minute()).monospacedDigit()
                .accessibilityIdentifier("reply.time")
        }
    }

    private func thumb(_ value: String, _ icon: String, _ label: String, _ act: @escaping (String) -> Void) -> some View {
        let on = rating == value
        return Button { act(value) } label: {
            Image(systemName: on ? icon + ".fill" : icon).font(.scaled(size: 12))
                .foregroundStyle(on ? Theme.accentText : Theme.tertiary)
                .frame(width: 24, height: 24).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(on ? label + " (click to remove)" : label)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    static func duration(_ s: Double) -> String {
        let n = Int(s.rounded())
        if n < 60 { return "\(n)s" }
        if n < 3600 { return "\(n / 60)m \(n % 60)s" }
        return "\(n / 3600)h \(n / 60 % 60)m"
    }

    static func tokens(_ n: Int) -> String {
        switch n {
        case ..<1000: String(n)
        case ..<1_000_000: String(format: n < 10_000 ? "%.1fK" : "%.0fK", Double(n) / 1000)
        default: String(format: "%.1fM", Double(n) / 1_000_000)
        }
    }
}

/// A small Copy glyph that turns into a check for a moment.
struct CopyIconButton: View {
    var text: String
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            copied = true
            Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
        } label: {
            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                .font(.scaled(size: 12))
                .frame(width: 24, height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Copy")
        .accessibilityLabel(copied ? "Copied" : "Copy")
    }
}

/// "Working for 1m 12s": the turn's running time, as the web's live label.
struct ElapsedWorkingLabel: View {
    var text: String
    var icon = "sparkle"
    var since: Date?

    var body: some View {
        if let since {
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                WorkingLabel(text: "\(text) for \(ReplyFooter.duration(max(0, ctx.date.timeIntervalSince(since))))", icon: icon)
            }
        } else {
            WorkingLabel(text: text, icon: icon)
        }
    }
}

/// The web's line under the composer: turns and steps with the model's
/// speed, the session's tokens with the cache hit rate, and the context used.
/// Each one opens its details, as the web's pills do.
struct SessionStatsLine: View {
    var stats: Transcript.Stats
    var status: SessionStatus
    @State private var open: Pill?

    enum Pill: Hashable { case stats, tokens, context }

    var body: some View {
        HStack(spacing: Space.s) {
            if stats.turns > 0 {
                pill(.stats) {
                    Label {
                        Text("\(stats.turns) \(stats.turns == 1 ? "turn" : "turns") \(stats.steps) \(stats.steps == 1 ? "step" : "steps")"
                             + (speed.map { " · \(Int($0.rounded())) tok/s" } ?? ""))
                    } icon: { Image(systemName: "gauge.with.dots.needle.33percent") }
                } detail: { statsDetail }
            }
            if let t = status.tokens, t.total > 0 {
                pill(.tokens) {
                    Label("\(ReplyFooter.tokens(t.total)) tok · Cache hit \(Self.hit(t))%", systemImage: "cylinder.split.1x2")
                } detail: { tokensDetail(t) }
            }
            if let f = status.context.fraction {
                pill(.context) {
                    Label("\(Int((f * 100).rounded()))%", systemImage: "circle.dashed")
                } detail: { contextDetail(f) }
            }
        }
        .labelStyle(.titleAndIcon)
        .font(Typo.caption).monospacedDigit()
        .foregroundStyle(Theme.tertiary)
        .lineLimit(1)
        .frame(maxWidth: .infinity)
    }

    private var speed: Double? { status.timing.tokensPerSecond ?? stats.tokensPerSecond }

    static func hit(_ t: SessionStatus.Tokens) -> Int {
        let prompt = t.input + t.cacheRead + t.cacheWrite
        return prompt > 0 ? Int((Double(t.cacheRead) / Double(prompt) * 100).rounded()) : 0
    }

    private func pill<L: View, D: View>(_ p: Pill, @ViewBuilder label: () -> L, @ViewBuilder detail: @escaping () -> D) -> some View {
        Button { open = open == p ? nil : p } label: {
            label().padding(.horizontal, 6).padding(.vertical, 3)
                .background(open == p ? Theme.hairline : .clear, in: RoundedRectangle(cornerRadius: 5))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .popover(isPresented: Binding(get: { open == p }, set: { if !$0, open == p { open = nil } }), arrowEdge: .top) {
            detail().padding(Space.l).frame(width: 280).font(Typo.callout).foregroundStyle(Theme.ink)
        }
    }

    private func row(_ k: String, _ v: String, dot: Color? = nil) -> some View {
        HStack(spacing: 6) {
            if let dot { RoundedRectangle(cornerRadius: 2).fill(dot).frame(width: 8, height: 8) }
            Text(k).foregroundStyle(Theme.secondary)
            Spacer()
            Text(v).monospacedDigit()
        }
    }

    private func header(_ title: String, _ icon: String, _ value: String? = nil) -> some View {
        VStack(spacing: Space.s) {
            HStack {
                Label(title, systemImage: icon).font(Typo.calloutStrong)
                Spacer()
                if let value { Text(value).font(Typo.calloutStrong).monospacedDigit() }
            }
            Divider()
        }
    }

    private var statsDetail: some View {
        let t = status.timing
        return VStack(alignment: .leading, spacing: 8) {
            header("Session statistics", "gauge.with.dots.needle.33percent")
            if t.llmMs > 0 { row("LLM time", ReplyFooter.duration(t.llmMs / 1000)) }
            if t.toolMs > 0 { row("Tool time", ReplyFooter.duration(t.toolMs / 1000)) }
            if let a = t.avgTTFT { row("Avg time to first token (TTFT)", String(format: "%.1fs", a)) }
            if let s = speed { row("Tokens per second (TPS)", "\(Int(s.rounded())) tok/s") }
            row("Turns", String(stats.turns))
            row("Steps", String(stats.steps))
        }
    }

    private func tokensDetail(_ t: SessionStatus.Tokens) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            header("Token usage", "cylinder.split.1x2", "\(t.total.formatted()) tok")
            row("Cache hit", "\(Self.hit(t))%")
            row("Uncached input", "\(t.input.formatted()) tok")
            row("Cached input", "\(t.cacheRead.formatted()) tok")
            if t.cacheWrite > 0 { row("Cache write", "\(t.cacheWrite.formatted()) tok") }
            row("Output", "\(t.output.formatted()) tok")
        }
    }

    private func contextDetail(_ f: Double) -> some View {
        let c = status.context
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("\(Int((f * 100).rounded()))%").font(Typo.calloutStrong) + Text(" of context used").foregroundStyle(Theme.secondary)
                Spacer()
                if let u = c.used, let w = c.window {
                    Text("~\(ReplyFooter.tokens(u)) / \(ReplyFooter.tokens(w))").font(Typo.calloutStrong).monospacedDigit()
                }
            }
            ProgressView(value: f).tint(Theme.brand)
            if let s = c.system { row("System prompt", "~" + ReplyFooter.tokens(s), dot: Theme.tertiary) }
            if let t = c.tools { row("Tool definitions", "~" + ReplyFooter.tokens(t), dot: .purple) }
            if let m = c.messages { row("Messages", "~" + ReplyFooter.tokens(m), dot: Theme.brand) }
        }
    }
}
