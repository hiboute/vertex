#if os(iOS)
import SwiftUI

/// A project's Code tab, first group: the project chat, then the threads it started, nested
/// under it with their state, as one foldable section (his pick, option A, 2026-12-07).
struct ProjectChatGroupSection: View {
    var groups: ProjectCodeGroups
    var open: (String) -> Void
    /// Past this many threads the rest fold behind "Show N more".
    static let shownThreads = 6

    @State private var expanded = true
    @State private var showAll = false

    var body: some View {
        Section {
            if expanded {
                if let chat = groups.projectChat {
                    Button { open(chat.id) } label: {
                        HStack(spacing: Space.m) {
                            Image(systemName: "bubble.left.and.bubble.right")
                                .foregroundStyle(Theme.secondary)
                                .frame(width: 22)
                                .accessibilityHidden(true)
                            Text(chat.title).lineLimit(1)
                            Spacer(minLength: Space.s)
                            if chat.running { RingSpinner(size: 12, color: Theme.brand) }
                            Text(Ago.text(chat.updatedAt)).font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                    }
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("code.projectChat")
                }
                let list = showAll ? groups.threads : Array(groups.threads.prefix(Self.shownThreads))
                ForEach(Array(list.enumerated()), id: \.element.id) { i, t in
                    Button { open(t.id) } label: {
                        HStack(spacing: Space.s) {
                            ThreadTreeLine(last: i == list.count - 1 && groups.earlierChats.isEmpty)
                            ThreadStateIcon(state: t.state, size: 15)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(t.title).lineLimit(1)
                                if let line = Self.subline(t) {
                                    Text(line).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                                }
                            }
                            Spacer(minLength: Space.s)
                            Text(Ago.text(t.updatedAt)).font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                    }
                    .foregroundStyle(Theme.ink)
                    .listRowSeparatorTint(Theme.hairline)
                    .accessibilityLabel("\(t.title), thread, \(t.state.title)")
                    .accessibilityIdentifier("code.thread.\(t.id)")
                }
                if groups.threads.count > Self.shownThreads {
                    Button(showAll ? "Show fewer" : "Show \(groups.threads.count - Self.shownThreads) more") {
                        withAnimation(Motion.standard) { showAll.toggle() }
                    }
                    .font(Typo.footnote)
                    .foregroundStyle(Theme.secondary)
                    .padding(.leading, 34)
                }
                ForEach(Array(groups.earlierChats.enumerated()), id: \.element.id) { i, c in
                    Button { open(c.id) } label: {
                        HStack(spacing: Space.s) {
                            ThreadTreeLine(last: i == groups.earlierChats.count - 1)
                            Image(systemName: "bubble.left.and.bubble.right").font(.system(size: 13))
                                .foregroundStyle(Theme.tertiary).frame(width: 19)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(c.title).lineLimit(1)
                                Text("Earlier project chat").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                            }
                            Spacer(minLength: Space.s)
                            Text(Ago.text(c.updatedAt)).font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                    }
                    .foregroundStyle(Theme.secondary)
                }
            }
        } header: {
            Button { withAnimation(Motion.standard) { expanded.toggle() } } label: {
                HStack(spacing: Space.s) {
                    Text("Project chat and threads")
                    if groups.blocked > 0 {
                        Text("\(groups.blocked) waiting").font(Typo.caption).foregroundStyle(Theme.warnText)
                    }
                    if groups.working > 0 {
                        Text("\(groups.working) working").font(Typo.caption)
                            .foregroundStyle(Theme.accentText)
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(Theme.accentText.opacity(0.1), in: Capsule())
                    }
                    if !expanded && groups.working == 0 && groups.blocked == 0 && !groups.threads.isEmpty {
                        Text(groups.threads.count == 1 ? "1 thread" : "\(groups.threads.count) threads").font(Typo.caption)
                    }
                    Spacer()
                    Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(expanded ? 0 : -90))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(expanded ? "Fold the project chat and threads" : "Show the project chat and threads")
            .accessibilityIdentifier("code.groupToggle")
        }
    }

    /// "2/5 · Split the deploy workflow", or the thread's grey line when it has no steps.
    static func subline(_ t: ProjectThread) -> String? {
        if let p = t.progress {
            return [p.count, p.current ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        let s = t.statusLine
        return s.isEmpty || s == t.state.title ? nil : s
    }
}

/// The line that ties a thread to the project chat above it.
private struct ThreadTreeLine: View {
    var last: Bool
    var body: some View {
        GeometryReader { g in
            Path { p in
                let x: CGFloat = 4
                p.move(to: CGPoint(x: x, y: -g.size.height))
                p.addLine(to: CGPoint(x: x, y: last ? g.size.height / 2 : g.size.height * 2))
                p.move(to: CGPoint(x: x, y: g.size.height / 2))
                p.addLine(to: CGPoint(x: g.size.width, y: g.size.height / 2))
            }
            .stroke(Theme.hairline, lineWidth: 1.5)
        }
        .frame(width: 14)
        .accessibilityHidden(true)
    }
}

/// One of the person's own chats or code sessions in the Code tab.
struct ProjectSessionRowView: View {
    var session: ProjectSessionRow
    var open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack {
                Image(systemName: session.code ? "chevron.left.forwardslash.chevron.right" : "bubble.left")
                    .foregroundStyle(Theme.secondary)
                    .accessibilityLabel(session.code ? "Code session" : "Chat")
                Text(session.title).lineLimit(1)
                Spacer()
                if session.running { RingSpinner(size: 12, color: Theme.brand) }
                Text(Ago.text(session.updatedAt)).font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
        }
        .foregroundStyle(Theme.ink)
    }
}
#endif
