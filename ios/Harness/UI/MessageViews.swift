import SwiftUI

struct UserBubble: View {
    var text: String
    var images: [UserImage]
    var controller: SessionController

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !images.isEmpty {
                HStack(spacing: 6) {
                    ForEach(Array(images.enumerated()), id: \.offset) { _, img in
                        AttachmentThumb(image: img, controller: controller)
                    }
                }
            }
            if !text.isEmpty {
                #if os(macOS)
                SelectableText(text: MacMarkdown.plain(text, font: .systemFont(ofSize: Theme.scale(Typo.bodySize)),
                                                       color: Theme.ink, lineSpacing: Size.replyLineSpacing / 2),
                               source: text)
                    .padding(.horizontal, Size.bubblePaddingH).padding(.vertical, Size.bubblePaddingV)
                    .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Size.bubbleRadius, style: .continuous))
                #else
                Text(text).font(Typo.body).lineSpacing(Size.replyLineSpacing / 2)
                    .padding(.horizontal, Size.bubblePaddingH).padding(.vertical, Size.bubblePaddingV)
                    .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Size.bubbleRadius, style: .continuous))
                    .textSelection(.enabled)
                #endif
            }
        }
        // At most 85% of the row, right-aligned.
        #if os(macOS)
        // The scroll view is wider than the Mac's content column: size to the column.
        .frame(maxWidth: MacLayout.bubble, alignment: .trailing)
        #else
        .modifier(BubbleWidth())
        #endif
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

struct AttachmentThumb: View {
    var image: UserImage
    var controller: SessionController
    @State private var data: Data?
    /// Small enough for the tile: the full picture was decoded again on every redraw of the chat.
    @State private var thumb: UIImage?
    @State private var full = false

    var body: some View {
        Group {
            if let ui = thumb {
                Image(uiImage: ui).resizable().scaledToFill()
            } else {
                Theme.sunken.overlay { Image(systemName: "photo").foregroundStyle(Theme.secondary) }
            }
        }
        .frame(width: 84, height: 84)
        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.borderSoft))
        .contentShape(Rectangle())
        .onTapGesture { if thumb != nil { full = true } }
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens the image full screen")
        .fullScreenCover(isPresented: $full) {
            if let data, let ui = UIImage(data: data) { ImageViewerScreen(image: ui, name: image.name ?? "Image") }
        }
        .task {
            if data == nil, let ref = image.attachment { data = await controller.imageData(ref) }
            if thumb == nil, let data { thumb = await ImageResize.thumbnail(data, maxSide: 252) }
        }
        .accessibilityLabel(image.name ?? "Image")
    }
}

/// "Thought for 9 s, ran 2 commands, edited 2 files", expandable to rows.
struct ActivityView: View {
    var group: ActivityGroup
    var live = false
    /// The last work group of the transcript (Collapse "On next message" keeps it open).
    var latest = false
    @State private var expanded = false
    @State private var touched = false
    @Environment(\.openSubagent) private var openSubagent
    @Environment(HarnessStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { touched = true; withAnimation(Motion.standard) { expanded.toggle() } } label: {
                HStack(spacing: 6) {
                    if live { RingSpinner(size: 12) }
                    Text(group.summary.isEmpty ? "Working" : group.summary)
                    Image(systemName: "chevron.right").font(.scaled(size: 10, weight: .semibold))
                        .rotationEffect(.degrees(expanded ? 90 : 0))
                }
                .font(Typo.callout)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .foregroundStyle(Theme.secondary)

            if expanded {
                // Thoughts and tool calls in the order they happened, as the web lists them.
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(group.orderedEntries) { e in
                        switch e {
                        case .thought(let i):
                            if group.reasoning.indices.contains(i) { ThoughtRow(text: group.reasoning[i]) }
                        case .tool(let id):
                            if let t = group.tools.first(where: { $0.id == id }) { ToolRowView(tool: t) }
                        }
                    }
                }
                .padding(.leading, 2)
            }

            // Artifacts stay visible as cards, collapsed or not, as Claude shows them under the reply.
            let artifacts = ChatArtifact.of(group.tools)
            if !artifacts.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(artifacts) { ArtifactChatCard(artifact: $0) }
                }
                .padding(.vertical, 2)
            }

            // Delegations stay visible as thread chips, collapsed or not.
            let spawns = group.tools.compactMap(Subagents.spawn)
            if !spawns.isEmpty, let openSubagent {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(spawns.enumerated()), id: \.offset) { _, s in
                        ThreadChip(title: s.label, running: s.childId.map { store.running.contains($0) } ?? false) { openSubagent(s) }
                    }
                }
                .padding(.vertical, 2)
            }
        }
        // Settings > General > Work details and When to collapse, as the web applies them.
        .onAppear { if !touched { expanded = AppPrefs.expanded(live: live, latest: latest) } }
        .onChange(of: live) { if !touched { withAnimation(Motion.standard) { expanded = AppPrefs.expanded(live: live, latest: latest) } } }
        .onChange(of: latest) { if !touched { withAnimation(Motion.standard) { expanded = AppPrefs.expanded(live: live, latest: latest) } } }
    }
}

struct ToolRowView: View {
    var tool: ToolRow
    @State private var open = false
    @Environment(\.openFile) private var openFile
    @Environment(\.openJob) private var openJob

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { open.toggle() } label: {
                HStack(spacing: 8) {
                    Image(systemName: icon).font(.scaled(size: 12)).frame(width: 16)
                    Text(verb).foregroundStyle(Theme.ink)
                    Text("·").foregroundStyle(Theme.caption)
                    Text(subtitle)
                        .font(usesMono ? Typo.codeSmall : Typo.callout)
                        .lineLimit(1)
                    Spacer(minLength: 6)
                    trailing
                }
                .font(Typo.callout)
                .frame(minHeight: 30).contentShape(Rectangle())
            }
            .foregroundStyle(Theme.secondary)
            if let a = tool.approval {
                Text(a).font(Typo.caption).foregroundStyle(a == "Rejected" ? Theme.danger : Theme.warnText)
                    .padding(.leading, 24)
            }
            if open, let path = tool.arguments["file_path"]?.string, let openFile {
                Button { openFile(path) } label: {
                    Label(path, systemImage: "doc.text.magnifyingglass")
                        .font(Typo.codeSmall).lineLimit(1).truncationMode(.head)
                        .frame(minHeight: 32)
                }
                .foregroundStyle(Theme.accentText)
                .padding(.leading, 24)
                .accessibilityLabel("Open \((path as NSString).lastPathComponent)")
            }
            if let jobId = tool.jobId, let openJob, open || tool.isRunning {
                Button { openJob(jobId) } label: {
                    Label(tool.isRunning ? "Watch live output" : "Show job output", systemImage: "text.alignleft")
                        .font(Typo.caption).frame(minHeight: 32)
                }
                .foregroundStyle(Theme.accentText)
                .padding(.leading, 24)
            }
            if open, let shown = expandedArguments {
                CodeBox(text: shown, label: "IN")
            }
            if open, tool.name == "edit", let old = tool.arguments["old_string"]?.string,
               let new = tool.arguments["new_string"]?.string {
                DiffView(diff: UnifiedDiff(old: old, new: new))
            }
            if open, let r = tool.result, !r.isEmpty, tool.name != "edit" {
                CodeBox(text: r, label: "OUT")
            }
        }
    }

    /// What the expanded row shows above the result: the full command of a
    /// shell call, or every argument of a tool the row cannot summarise.
    private var expandedArguments: String? {
        switch tool.kind {
        case .command: tool.arguments["command"]?.string
        case .other: tool.argumentsJSON
        default: nil
        }
    }

    /// "Bash", "Read", "Edit": the tool's name as the web app shows it.
    private var verb: String {
        switch tool.name {
        case "bash": "Bash"
        case "job_output": "Job output"
        case "job_kill": "Stop job"
        case "read", "read_image": "Read"
        case "edit": "Edit"
        case "write": "Write"
        case "grep": "Search"
        case "glob": "Find files"
        case "web_fetch": "Fetch"
        case "web_search": "Web search"
        case "subagent", "subagent_fork": "Subagent"
        case "send_message": "Message agent"
        case "workflow": "Workflow"
        default: tool.name.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// The model's own description of a command when it gave one, else the title.
    private var subtitle: String {
        if tool.kind == .command, let d = tool.arguments["description"]?.string, !d.isEmpty { return d }
        return tool.kind == .other ? tool.argumentSummary : tool.title
    }

    private var usesMono: Bool {
        tool.kind == .command && (tool.arguments["description"]?.string ?? "").isEmpty || tool.kind == .search
            || tool.kind == .other && tool.arguments["description"]?.string == nil && tool.arguments["title"]?.string == nil
                && ["command", "cmd", "script", "code"].contains { tool.arguments[$0]?.string != nil }
    }

    private var icon: String {
        switch tool.kind {
        case .command: "chevron.right"
        case .read: "doc.text"
        case .edit: "pencil"
        case .search: "magnifyingglass"
        case .web: "globe"
        case .agent: "person.2"
        case .other: "wrench.and.screwdriver"
        }
    }

    @ViewBuilder private var trailing: some View {
        if tool.isRunning {
            RingSpinner(size: 12, color: Theme.brand)
        } else if let d = tool.lineDelta {
            HStack(spacing: 4) {
                Text("+\(d.added)").foregroundStyle(Theme.success)
                Text("−\(d.removed)").foregroundStyle(Theme.danger)
            }
            .font(Typo.codeSmall)
        } else if let code = tool.exitCode, code != 0 {
            StatusChip(text: "exit code \(code)", color: Theme.danger)
        } else if tool.isError {
            StatusChip(text: "failed", color: Theme.danger)
        }
    }
}

/// Tool input or output in a code box: scrolls sideways, at most 240 pt tall,
/// selectable (on the Mac with Copy Message for the full text).
private struct CodeBox: View {
    var text: String
    /// "IN" or "OUT" in the left gutter, as the web's expanded tool call.
    var label: String? = nil

    var body: some View {
        let shown = text.count > 4000 ? String(text.prefix(4000)) + "\n…" : text
        HStack(alignment: .top, spacing: 0) {
            if let label {
                Text(label).font(.system(size: 10, weight: .medium, design: .monospaced)).foregroundStyle(Theme.tertiary)
                    .frame(width: 34, alignment: .leading).padding(.leading, Space.m).padding(.top, Space.m + 1)
            }
            box(shown)
        }
        .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.borderSoft))
    }

    private func box(_ shown: String) -> some View {
        ScrollView(.horizontal) {
            #if os(macOS)
            SelectableText(text: MacMarkdown.plain(shown, font: MacMarkdown.codeFont, color: Theme.codeInk, lineSpacing: 0),
                           source: text, wraps: false)
                .padding(Space.m)
            #else
            Text(shown)
                .font(Typo.codeSmall).foregroundStyle(Theme.codeInk)
                .fixedSize(horizontal: true, vertical: false).padding(Space.m)
                .textSelection(.enabled)
            #endif
        }
        .frame(maxHeight: 240)
    }
}

/// One thought: "Think · its first line", a click shows all of it.
private struct ThoughtRow: View {
    var text: String
    /// Open on the Mac, as the web shows each thought's text: selectable without a click first.
    #if os(macOS)
    @State private var open = true
    #else
    @State private var open = false
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button { open.toggle() } label: {
                HStack(spacing: 8) {
                    Image(systemName: "brain").font(.scaled(size: 12)).frame(width: 16)
                    Text("Think").foregroundStyle(Theme.ink)
                    Text("·").foregroundStyle(Theme.caption)
                    Text(firstLine).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .font(Typo.callout).frame(minHeight: 30).contentShape(Rectangle())
            }
            .foregroundStyle(Theme.secondary)
            if open {
                #if os(macOS)
                SelectableText(text: MacMarkdown.plain(text, font: .systemFont(ofSize: Theme.scale(12)),
                                                       color: Theme.secondary, lineSpacing: 2),
                               source: text)
                    .padding(.leading, 24).padding(.vertical, 4)
                #else
                Text(text).font(Typo.footnote).foregroundStyle(Theme.secondary).lineSpacing(2)
                    .textSelection(.enabled).padding(.leading, 24).padding(.vertical, 4)
                #endif
            }
        }
    }

    private var firstLine: String {
        text.split(whereSeparator: \.isNewline).first.map { String($0).trimmingCharacters(in: .whitespaces) } ?? ""
    }
}

/// The reply that is streaming now.
struct LiveReplyView: View {
    var live: LiveAssistant
    /// When the turn started, for the elapsed time in the label.
    var since: Date? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if live.isThinking || live.runningTool != nil || live.text.isEmpty {
                ElapsedWorkingLabel(text: live.runningTool.map { "Running \($0)" } ?? (live.isThinking ? "Deep diving" : "Working"),
                                    icon: live.runningTool == nil ? "sparkle" : "chevron.right", since: since)
                    .frame(minHeight: 28)
            }
            if !live.text.isEmpty {
                MarkdownView(text: live.text, streaming: true)
            }
        }
    }
}

struct NoticeView: View {
    var text: String
    var isError: Bool
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: isError ? "exclamationmark.triangle" : "stop.circle")
            Text(text)
        }
        .font(Typo.callout)
        .foregroundStyle(isError ? Theme.danger : Theme.tertiary)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Full-screen photo with zoom, share and close.
struct ImageViewerScreen: View {
    var image: UIImage
    var name: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZoomableImage(image: image)
            .ignoresSafeArea()
            .overlay(alignment: .top) {
                HStack {
                    Button { dismiss() } label: {
                        Image(systemName: "xmark").font(.scaled(size: 17, weight: .semibold))
                            .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
                    }
                    .accessibilityLabel("Close")
                    Spacer()
                    ShareLink(item: Image(uiImage: image), preview: SharePreview(name, image: Image(uiImage: image))) {
                        Image(systemName: "square.and.arrow.up").font(.scaled(size: 17, weight: .semibold))
                            .frame(width: 44, height: 44).background(.ultraThinMaterial, in: Circle())
                    }
                    .accessibilityLabel("Share image")
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
            }
            .statusBarHidden()
    }
}

#if os(iOS)
/// A user bubble takes at most 85% of the row: of the screen on the phone, of
/// the readable column on the iPad (the scroll view there is wider than the column).
private struct BubbleWidth: ViewModifier {
    @Environment(\.padLayout) private var pad
    @Environment(\.duoRail) private var rail
    func body(content: Content) -> some View {
        if pad {
            content.frame(maxWidth: PadLayout.column * Size.bubbleMaxWidthRatio, alignment: .trailing)
        } else if rail != nil {
            // The iPhone Duo: the chat is a page beside the drawer and the side strip,
            // narrower than the scroll view's container, so take 85% of the row itself.
            FractionOfRow(ratio: Size.bubbleMaxWidthRatio) { content }
        } else {
            content.containerRelativeFrame(.horizontal, alignment: .trailing) { w, _ in w * Size.bubbleMaxWidthRatio }
        }
    }
}
#endif

#if os(iOS)
/// Proposes its content a fraction of the width it is offered and hugs the result.
private struct FractionOfRow: Layout {
    var ratio: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let s = subviews.first else { return .zero }
        return s.sizeThatFits(ProposedViewSize(width: proposal.width.map { $0 * ratio }, height: proposal.height))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: CGPoint(x: bounds.maxX, y: bounds.minY), anchor: .topTrailing,
                              proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}
#endif
