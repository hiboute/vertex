import SwiftUI

/// The project threads' pieces of a chat (ProjectThreads): the steps card at the end of a thread,
/// the thread links and reactions of a project chat, its thread reports, and the coordinator's
/// "Started a thread" cards.

/// Where a project's home (iPhone, iPad) or page (Mac) opens a thread, and how a thread goes
/// back to its project chat. Without one, a chat opens the session as any other.
struct ProjectThreadNavigation {
    var openThread: (String) -> Void
    var openProjectChat: (() -> Void)?
}

private struct ProjectThreadNavigationKey: EnvironmentKey { static let defaultValue: ProjectThreadNavigation? = nil }

extension EnvironmentValues {
    var projectThreadNavigation: ProjectThreadNavigation? {
        get { self[ProjectThreadNavigationKey.self] }
        set { self[ProjectThreadNavigationKey.self] = newValue }
    }
}

/// A thread's steps, as Claude's: a quiet card at the end of its conversation. Done steps are
/// struck through and grey, the step in progress sits on a dotted circle, the next ones on an
/// empty one. Past five steps, the done ones fold behind "Show N more" except the last one.
struct ThreadStepsCard: View {
    var progress: ThreadProgress
    @State private var unfolded = false

    var body: some View {
        let shown = ThreadStepsFold.shown(progress.steps, unfolded: unfolded)
        VStack(alignment: .leading, spacing: 0) {
            if !progress.title.isEmpty {
                Text(progress.title).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(2)
                    .padding(.bottom, Space.s)
            }
            if shown.hidden > 0 {
                Button { withAnimation(Motion.standard) { unfolded = true } } label: {
                    Text("Show \(shown.hidden) more").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                        .padding(.vertical, 5)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("thread.steps.more")
            }
            ForEach(shown.steps) { step in
                HStack(alignment: .top, spacing: Space.m) {
                    ThreadStepIcon(state: step.state)
                    Text(step.text)
                        .font(Typo.callout)
                        .foregroundStyle(step.state == .done ? Theme.tertiary : Theme.ink)
                        .strikethrough(step.state == .done, color: Theme.tertiary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 5)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(step.text), \(step.state == .done ? "done" : step.state == .doing ? "in progress" : "not started")")
            }
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .accessibilityIdentifier("thread.steps")
    }
}

/// The circle in front of a step.
struct ThreadStepIcon: View {
    var state: ThreadProgress.StepState

    var body: some View {
        Group {
            switch state {
            case .done:
                Image(systemName: "checkmark").font(.scaled(size: 9, weight: .bold)).foregroundStyle(Theme.tertiary)
                    .frame(width: 16, height: 16)
                    .overlay(Circle().stroke(Theme.tertiary, lineWidth: 1.2))
            case .doing:
                Circle().stroke(Theme.ink, style: StrokeStyle(lineWidth: 1.4, dash: [2, 2.4])).frame(width: 16, height: 16)
            case .todo:
                Circle().stroke(Theme.tertiary, lineWidth: 1.2).frame(width: 16, height: 16)
            }
        }
        .frame(width: 20, height: 20)
    }
}

/// A thread link under a reply of the project chat: its state and title. A tap opens the thread;
/// a long press (iPhone, iPad) or the pointer resting on it (Mac) shows its steps card.
struct ThreadLinkRow: View {
    var link: ThreadLink
    var open: (String) -> Void
    @State private var hovering = false

    var body: some View {
        Button { open(link.id) } label: {
            HStack(spacing: Space.s) {
                ThreadStateIcon(state: link.state, size: 12)
                Text(link.title).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                if let p = link.progress {
                    Text(p.count).font(Typo.footnote).foregroundStyle(Theme.tertiary).monospacedDigit()
                }
                Image(systemName: "chevron.right").font(.scaled(size: 10, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, Space.m).padding(.vertical, 6)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("thread.link.\(link.id)")
        #if os(macOS)
        .onHover { inside in
            guard link.progress != nil else { return }
            hovering = inside
        }
        .popover(isPresented: $hovering, arrowEdge: .bottom) {
            if let p = link.progress { ThreadStepsCard(progress: p).frame(width: 320).padding(Space.s) }
        }
        #else
        .contextMenu {
            Button { open(link.id) } label: { Label("Open thread", systemImage: "arrow.up.right") }
        } preview: {
            if let p = link.progress {
                VStack(alignment: .leading, spacing: Space.s) {
                    Text(link.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(2)
                    ThreadStepsCard(progress: p)
                }
                .padding(Space.m).frame(width: 320)
                .background(Theme.bg)
            } else {
                Text(link.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).padding(Space.m).background(Theme.bg)
            }
        }
        #endif
    }
}

/// The coordinator's emoji under one of the person's messages.
struct ReactionChip: View {
    var emoji: String

    var body: some View {
        Text(emoji)
            .font(.scaled(size: 14))
            .padding(.horizontal, Space.s).padding(.vertical, 3)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
            .accessibilityLabel("Reaction \(emoji)")
            .accessibilityIdentifier("thread.reaction")
    }
}

/// A "[Thread report]" notice: one centered line that shows the whole report on tap.
struct ThreadReportRow: View {
    var report: ThreadReport
    @State private var open = false

    var body: some View {
        VStack(spacing: Space.s) {
            Button { withAnimation(Motion.standard) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "tray.and.arrow.down").font(.scaled(size: 12, weight: .medium))
                    Text(report.title).lineLimit(1)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.scaled(size: 10, weight: .semibold))
                }
                .font(Typo.footnote)
                .foregroundStyle(Theme.tertiary)
                .padding(.horizontal, Space.m).padding(.vertical, 6)
                .background(Theme.sunken, in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the report" : "Shows the report")
            .accessibilityIdentifier("thread.report")
            if open {
                Text(report.text)
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Space.m)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// The coordinator's start_thread call: kind, title, the thread's state when the lists know it.
struct ThreadStartedCard: View {
    @Environment(HarnessStore.self) private var store
    var start: ThreadStart
    var open: (String) -> Void

    private var known: ProjectThread? { start.sessionId.flatMap { store.projectIndex.threadCards.threads[$0] } }

    var body: some View {
        Button { if let sid = start.sessionId { open(sid) } } label: {
            HStack(spacing: Space.m) {
                Image(systemName: start.kind == .chat ? "bubble.left.and.bubble.right" : "chevron.left.forwardslash.chevron.right")
                    .font(.scaled(size: 15, weight: .medium))
                    .foregroundStyle(Theme.brand)
                    .frame(width: 40, height: 40)
                    .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(header).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                    Text(known?.title ?? start.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                        .lineLimit(2).multilineTextAlignment(.leading)
                    stateLine
                }
                Spacer(minLength: 0)
                if start.sessionId != nil {
                    Image(systemName: "chevron.right").font(.scaled(size: 13, weight: .semibold)).foregroundStyle(Theme.tertiary)
                }
            }
            .padding(Space.m)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(start.sessionId == nil)
        .accessibilityIdentifier("thread.started.\(start.id)")
    }

    /// "Started a thread · Code · vertex-harness".
    private var header: String {
        var parts = ["Started a thread", start.kind == .chat ? "Chat" : "Code"]
        if let repo = known?.repo ?? start.repo { parts.append(repo.split(separator: "/").last.map(String.init) ?? repo) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private var stateLine: some View {
        if start.failed {
            Label("Could not start", systemImage: "exclamationmark.circle").font(Typo.footnote).foregroundStyle(Theme.danger)
        } else if start.sessionId == nil {
            HStack(spacing: 6) { RingSpinner(size: 12, color: Theme.brand); Text("Starting") }
                .font(Typo.footnote).foregroundStyle(Theme.accentText)
        } else if let t = known {
            HStack(spacing: 6) {
                ThreadStateIcon(state: t.state, size: 12)
                Text(t.state.title)
            }
            .font(Typo.footnote).foregroundStyle(ThreadStateIcon.tint(t.state))
        }
    }
}

/// One of the coordinator's messages the person answers (Reply).
struct CoordinatorMessageTarget: Identifiable, Equatable {
    var text: String
    var id: String { ThreadReactions.replyKey(text) }
}

/// A coordinator message in a project chat, as Claude's: a hover toolbar (add reaction, reply, copy,
/// more) with a pointer, the same actions on a long press, the person's emoji under it and a line per
/// reply they sent to it.
struct CoordinatorMessage: View {
    static let emoji = ["\u{1F44D}", "\u{2764}\u{FE0F}", "\u{1F602}", "\u{1F389}", "\u{1F440}", "\u{2705}", "\u{1F64F}", "\u{1F525}"]
    var text: String
    var marks: MessageMarks
    var react: (String) -> Void
    var reply: () -> Void
    @State private var hovering = false
    @State private var picking = false

    private var key: String { ThreadReactions.replyKey(text) }

    var body: some View {
        let mine = marks.mine[key] ?? []
        let replies = marks.replies[key] ?? []
        VStack(alignment: .leading, spacing: Space.s) {
            MarkdownView(text: text)
            if !mine.isEmpty {
                HStack(spacing: Space.xs) {
                    ForEach(mine, id: \.self) { e in
                        Button { react(e) } label: {
                            HStack(spacing: 4) {
                                Text(e).font(.scaled(size: 14))
                                Text("1").font(Typo.caption).foregroundStyle(Theme.secondary)
                            }
                            .padding(.horizontal, Space.s).padding(.vertical, 3)
                            .background(Theme.brand.opacity(0.08), in: Capsule())
                            .overlay(Capsule().stroke(Theme.brand, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Your reaction \(e). Remove it.")
                    }
                }
                .accessibilityIdentifier("message.reactions")
            }
            ForEach(Array(replies.enumerated()), id: \.offset) { _, r in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "arrow.turn.down.right").font(.scaled(size: 11)).foregroundStyle(Theme.tertiary)
                    Text("You replied: \(r)").font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                .accessibilityIdentifier("message.reply")
            }
        }
        .padding(Space.s)
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
            .stroke(hovering || picking ? Theme.brand : .clear, lineWidth: 1))
        .overlay(alignment: .topTrailing) {
            if hovering || picking { toolbar.offset(y: -18) }
        }
        .padding(-Space.s)
        .onHover { hovering = $0 }
        .contentShape(Rectangle())
        .contextMenu {
            Menu("Add reaction", systemImage: "face.smiling") {
                ForEach(Self.emoji, id: \.self) { e in
                    Button(mine.contains(e) ? "\(e)  ✓" : e) { react(e) }
                }
            }
            Button("Reply", systemImage: "arrowshape.turn.up.left", action: reply)
            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
        }
        .accessibilityIdentifier("message.coordinator")
    }

    private var toolbar: some View {
        HStack(spacing: 2) {
            tool("face.smiling", "Add reaction") { picking.toggle() }
                .popover(isPresented: $picking) {
                    HStack(spacing: 2) {
                        ForEach(Self.emoji, id: \.self) { e in
                            Button { picking = false; react(e) } label: { Text(e).font(.scaled(size: 20)).frame(width: 34, height: 34) }
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(Space.xs)
                    .presentationCompactAdaptation(.popover)
                }
            tool("arrowshape.turn.up.left", "Reply", action: reply)
            tool("doc.on.doc", "Copy") { UIPasteboard.general.string = text }
            Menu {
                Button("Reply to this message", action: reply)
                Button("Copy text") { UIPasteboard.general.string = text }
            } label: {
                Image(systemName: "ellipsis").font(.scaled(size: 12, weight: .medium)).foregroundStyle(Theme.ink).frame(width: 26, height: 26)
            }
            .menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("More")
        }
        .padding(3)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.sm + 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.sm + 2, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.06), radius: 4, y: 1)
        .padding(.trailing, Space.s)
    }

    private func tool(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.scaled(size: 12, weight: .medium)).foregroundStyle(Theme.ink).frame(width: 26, height: 26).contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(label).accessibilityLabel(label)
    }
}
