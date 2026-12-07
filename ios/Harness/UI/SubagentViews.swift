import SwiftUI

/// Header button, as the threads button in chat apps: a checklist glyph, with a
/// blue dot while a subagent is running.
struct SubagentsButton: View {
    var count: Int
    var running: Int
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            RoundIcon(systemName: "checklist")
                .overlay(alignment: .topTrailing) {
                    if running > 0 {
                        Circle().fill(Theme.brand).frame(width: 9, height: 9)
                            .overlay(Circle().stroke(Theme.surface, lineWidth: 1.5))
                            .offset(x: -9, y: 9)
                    }
                }
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel(count == 1 ? "1 subagent" : "\(count) subagents")
        .accessibilityValue(running > 0 ? "\(running) running" : "")
        .accessibilityIdentifier("chat.subagents")
    }
}

/// The overview page the button opens: the main conversation, then subagents
/// grouped Running and Stopped, each with its age, tokens and active time.
struct SubagentsOverview: View {
    var root: String
    var current: String
    var onOpenMain: () -> Void
    var onOpen: (SubagentLink) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var searching = false
    @State private var query = ""
    @FocusState private var searchFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            if searching { searchField }
            // Ticks once a second so running durations count up.
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                let rows = store.subagentRows(of: root, now: ctx.date).filter(matches)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if query.isEmpty {
                            section("Main conversation", count: nil)
                            Button { close(then: onOpenMain) } label: {
                                line(title: store.sessions[root]?.displayTitle ?? store.projections[root]?["title"]?.string ?? "Main",
                                     detail: store.running.contains(root) ? "running" : nil, selected: current == root, running: store.running.contains(root))
                            }
                            .accessibilityIdentifier("subagents.main")
                        }
                        group("Running", rows.filter(\.running), now: ctx.date)
                        group("Stopped", rows.filter { !$0.running }, now: ctx.date)
                        if rows.isEmpty && !query.isEmpty {
                            Text("No subagents match \u{201C}\(query)\u{201D}").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                                .padding(.top, Space.xl)
                        }
                    }
                    .padding(.horizontal, Space.xl).padding(.bottom, Space.xl)
                }
                .scrollDismissesKeyboard(.immediately)
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .task {
            // Live while open: catalog and child progress.
            while !Task.isCancelled {
                await store.refreshSubagents(of: root)
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    /// Switching replaces the chat behind this page, so close first, then switch.
    private func close(then action: @escaping () -> Void) {
        dismiss()
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(350))
            action()
        }
    }

    private var header: some View {
        HStack {
            IconButton(systemName: "chevron.left", label: "Back") { dismiss() }
            Spacer()
            Text("Overview").font(Typo.bodyStrong).accessibilityAddTraits(.isHeader)
            Spacer()
            IconButton(systemName: searching ? "xmark" : "magnifyingglass", label: searching ? "Close search" : "Search") {
                withAnimation(Motion.standard) { searching.toggle() }
                if !searching { query = "" }
                searchFocused = searching
            }
            .accessibilityIdentifier("subagents.searchToggle")
        }
        .padding(.horizontal, Space.l).padding(.top, Space.xs).padding(.bottom, Space.s)
    }

    private var searchField: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
            TextField("Search subagents", text: $query).font(Typo.body).textInputAutocapitalization(.never)
                .focused($searchFocused).accessibilityIdentifier("subagents.search")
        }
        .padding(.horizontal, Space.l).frame(height: Size.composerButton + Space.s)
        .background(Theme.sunken, in: Capsule())
        .padding(.horizontal, Space.l).padding(.bottom, Space.s)
        .transition(.move(edge: .top).combined(with: .opacity))
    }

    private func matches(_ r: SubagentRow) -> Bool {
        query.isEmpty || r.entry.title.localizedCaseInsensitiveContains(query) || (r.preview ?? "").localizedCaseInsensitiveContains(query)
    }

    @ViewBuilder private func group(_ title: String, _ rows: [SubagentRow], now: Date) -> some View {
        if !rows.isEmpty {
            section(title, count: rows.count)
            ForEach(rows) { r in
                Button { let link = r.entry.link(parent: root); close { onOpen(link) } } label: {
                    line(title: r.entry.title, detail: detail(r, now: now), selected: current == r.id, running: r.running)
                }
                .disabled(!r.entry.canOpen)
                .accessibilityIdentifier("subagents.\(r.id)")
            }
        }
    }

    private func detail(_ r: SubagentRow, now: Date) -> String {
        [Subagents.age(r.lastActive, running: r.running, now: now),
         r.tokens.map { "\(Subagents.formatTokens($0)) tok" },
         r.duration.map(Subagents.formatDuration)].compactMap { $0 }.joined(separator: " · ")
    }

    /// "Running (1)" with a hairline to the right.
    private func section(_ title: String, count: Int?) -> some View {
        HStack(spacing: Space.m) {
            Text(count.map { "\(title) (\($0))" } ?? title).font(Typo.callout).foregroundStyle(Theme.secondary)
            Rectangle().fill(Theme.hairline).frame(height: 1)
        }
        .padding(.top, Space.xl).padding(.bottom, Space.s)
        .accessibilityAddTraits(.isHeader)
    }

    private func line(title: String, detail: String?, selected: Bool, running: Bool) -> some View {
        HStack(spacing: Space.m) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Typo.body).lineLimit(2).multilineTextAlignment(.leading)
                if let detail, !detail.isEmpty {
                    Text(detail).font(Typo.footnote).monospacedDigit().foregroundStyle(running ? Theme.brand : Theme.tertiary)
                }
            }
            Spacer(minLength: 0)
            if selected { Image(systemName: "checkmark").font(Typo.calloutStrong).foregroundStyle(Theme.ink) }
        }
        .padding(.vertical, Space.m)
        .contentShape(Rectangle())
        .foregroundStyle(Theme.ink)
        .accessibilityElement(children: .combine)
    }
}

/// A subagent named in the transcript, as a tappable thread chip.
struct ThreadChip: View {
    var title: String
    var running: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "bubble.left").font(.scaled(size: 13, weight: .medium))
                Text(title).font(Typo.callout).lineLimit(1)
                if running { RingSpinner(size: 11, color: Theme.brand) }
            }
            .padding(.horizontal, Space.m).frame(minHeight: 32)
            .foregroundStyle(Theme.brand)
            .background(Theme.accentTint, in: Capsule())
        }
        .accessibilityLabel("Open subagent \(title)")
        .accessibilityIdentifier("thread.chip")
    }
}

/// Opens a subagent named in the transcript.
struct OpenSubagentAction {
    var open: (Subagents.Spawn) -> Void
    func callAsFunction(_ s: Subagents.Spawn) { open(s) }
}

private struct OpenSubagentKey: EnvironmentKey { static let defaultValue: OpenSubagentAction? = nil }

extension EnvironmentValues {
    var openSubagent: OpenSubagentAction? {
        get { self[OpenSubagentKey.self] }
        set { self[OpenSubagentKey.self] = newValue }
    }
}

/// Under the header of a subagent chat: whose child it is, and the way back.
struct SubagentBanner: View {
    var parentTitle: String
    var mode: String
    var back: () -> Void

    var body: some View {
        Button(action: back) {
            HStack(spacing: Space.s) {
                Image(systemName: "chevron.left").font(.scaled(size: 13, weight: .semibold))
                Text("Main conversation").font(Typo.calloutStrong)
                Text(parentTitle).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(1)
                Spacer(minLength: 0)
                DSBadge(text: mode, tone: .neutral)
            }
            .padding(.horizontal, Space.l).frame(minHeight: 40)
            .background(Theme.sunken)
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Back to the main conversation, \(parentTitle)")
        .accessibilityIdentifier("subagent.back")
    }
}

/// Replaces the composer on a subagent that does not take messages, as on the web.
struct ReadOnlyNotice: View {
    var title: String
    var message: String

    var body: some View {
        VStack(spacing: 2) {
            Text(title).font(Typo.calloutStrong).foregroundStyle(Theme.ink)
            Text(message).font(Typo.footnote).foregroundStyle(Theme.tertiary).multilineTextAlignment(.center)
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.m)
        .frame(maxWidth: .infinity, minHeight: Size.composerHeight)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .padding(.horizontal, Space.l).padding(.bottom, Space.s)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("subagent.readOnly")
    }
}
