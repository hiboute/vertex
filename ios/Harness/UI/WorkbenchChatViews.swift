import SwiftUI

/// The workbench plugin inside a chat, as the web's `workbench/client.js`: the
/// bookmark under each answer, the row above a new chat's composer that starts
/// it from a template, the chips of what the panels hold about the chat and its
/// sub-agents, and the chat menu's Continue in a new chat, Share with a link,
/// Download as Markdown and Remind me of this chat.

// MARK: Bookmark on an answer

/// The bookmark button in the row under a finished answer (web: `BookmarkAction`).
struct BookmarkIconButton: View {
    var sessionId: String
    var messageId: String
    @Environment(HarnessStore.self) private var store

    var body: some View {
        if FeatureAvailability.shared.offers(.workbench) {
            let marks = WorkbenchMarks.shared
            let on = marks.isOn(sessionId, messageId)
            let label = on ? "Remove the bookmark" : "Bookmark this answer"
            Button {
                Task {
                    do { try await marks.toggle(store.rpc, sessionId: sessionId, messageId: messageId) }
                    catch { store.report(error) }
                }
            } label: {
                Image(systemName: on ? "bookmark.fill" : "bookmark").font(.scaled(size: 12))
                    .foregroundStyle(on ? Theme.ink : Theme.tertiary)
                    .frame(width: 24, height: 24).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(marks.busy.contains(sessionId + "/" + messageId))
            .help(label)
            .accessibilityLabel(label)
            .accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("reply.bookmark")
            .task { await marks.ensure(store.rpc) }
        }
    }
}

// MARK: The dock above the composer

/// Above the composer: the chips of the chat (its missions, the knowledge its last
/// turn was given, the artifacts captured from it, its sub-agents), and in a new
/// chat the templates to start from. Nothing when there is nothing to show.
struct WorkbenchChatDock: View {
    var controller: SessionController
    @Binding var text: String
    @Environment(HarnessStore.self) private var store

    @State private var links: [Workbench.SessionLink] = []
    @State private var children: [Workbench.Child] = []
    @State private var childrenOpen = false
    @State private var templates: [Workbench.Template] = []
    @State private var asking: Workbench.Template?
    @State private var note: String?
    @State private var page: Workbench.SessionLink?

    private var sessionId: String { controller.sessionId }
    private var blank: Bool {
        controller.loaded && controller.transcript.items.isEmpty && controller.transcript.live == nil && !controller.isRunning
    }

    var body: some View {
        // A stack even when empty, so its tasks run.
        VStack(spacing: 0) {
            if FeatureAvailability.shared.offers(.workbench), !(links.isEmpty && children.isEmpty && (!blank || templates.isEmpty) && note == nil) {
                VStack(alignment: .leading, spacing: Space.s) {
                    if !links.isEmpty || !children.isEmpty { chips }
                    if childrenOpen && !children.isEmpty { childList }
                    if blank && !templates.isEmpty { templateRow }
                    if let note {
                        Text(note).font(Typo.caption).foregroundStyle(Theme.secondary)
                            .accessibilityIdentifier("workbench.dock.note")
                    }
                }
                .padding(.horizontal, Space.l)
                .padding(.bottom, Space.xs)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .task(id: "\(sessionId)|\(controller.isRunning)") { await poll() }
        .task(id: "\(sessionId)|\(blank)") { await loadTemplates() }
        .onChange(of: sessionId) { _, _ in childrenOpen = false; note = nil; asking = nil; links = []; children = [] }
        .sheet(item: $asking) { t in
            TemplateBlanksSheet(template: t) { values in Task { await fill(t, values) } }
                .presentationDetents([.medium, .large])
        }
        .sheet(item: $page) { l in linkPage(l).dsSheet() }
    }

    // MARK: chips

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.s) {
                ForEach(links) { l in
                    Button { open(l) } label: {
                        chip { Text(l.label).fontWeight(.semibold).foregroundStyle(Theme.ink) + Text(" " + l.text + (l.note.map { " · " + $0 } ?? "")) }
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(l.panel == .missions ? "Opens Missions" : "Opens Knowledge")
                }
                if !children.isEmpty {
                    let busy = children.filter(\.running).count
                    Button { withAnimation(Motion.standard) { childrenOpen.toggle() } } label: {
                        chip { Text("Sub-agents").fontWeight(.semibold).foregroundStyle(Theme.ink) + Text(" \(children.count)" + (busy > 0 ? " · \(busy) running" : "")) }
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(childrenOpen ? "Shown" : "Hidden")
                    .accessibilityIdentifier("workbench.subagents")
                }
            }
        }
    }

    private func chip(_ content: () -> Text) -> some View {
        content()
            .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
            .padding(.horizontal, Space.s + 1).padding(.vertical, Space.xxs + 1)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
    }

    private var childList: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            ForEach(children) { c in
                HStack(spacing: Space.s) {
                    Text(c.title).font(Typo.caption).foregroundStyle(Theme.ink).lineLimit(1)
                        .padding(.leading, CGFloat(c.depth - 1) * 14)
                    Spacer(minLength: Space.s)
                    Text(c.running ? "Running" : "Finished").font(Typo.caption).foregroundStyle(Theme.secondary)
                    Button("Open") { store.open(c.id) }.buttonStyle(DSButtonStyle(kind: .outline, height: 24))
                    if c.running {
                        Button("Stop") { Task { await stop(c) } }.buttonStyle(DSButtonStyle(kind: .outline, height: 24))
                    }
                }
            }
        }
        .padding(Space.s)
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    private var templateRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.s) {
                Text("Start from").font(Typo.caption).foregroundStyle(Theme.secondary)
                ForEach(templates.prefix(8)) { t in
                    Button { start(t) } label: { chip { Text(t.name).foregroundStyle(Theme.ink) } }
                        .buttonStyle(.plain)
                        .help(String(t.prompt.prefix(300)))
                        .accessibilityIdentifier("workbench.template.\(t.id)")
                }
            }
        }
    }

    @ViewBuilder private func linkPage(_ l: Workbench.SessionLink) -> some View {
        switch l.panel {
        case .missions:
            #if os(iOS)
            NavigationStack { MissionsView(onOpen: { sid in page = nil; store.open(sid) }) }
            #else
            EmptyView()
            #endif
        case .knowledge:
            NavigationStack { KnowledgeView(projectId: l.projectId) }
        }
    }

    private func open(_ l: Workbench.SessionLink) {
        #if os(macOS)
        NotificationCenter.default.post(name: .vertexShowSheet, object: l.panel == .missions ? RootView.Sheet.missions : RootView.Sheet.knowledge)
        #else
        page = l
        #endif
    }

    // MARK: loading and actions

    private func poll() async {
        guard controller.subagent == nil else { return }
        #if DEBUG
        if Demo.isOn {
            if sessionId == Demo.chatId { links = Demo.workbenchLinks; children = Demo.workbenchChildren }
            return
        }
        #endif
        guard FeatureAvailability.shared.offers(.workbench) else { return }
        var round = 0
        while !Task.isCancelled {
            if let c = try? await Workbench.children(store.rpc, of: sessionId) { children = c }
            // The panels' links change slowly: once a minute.
            if round % (controller.isRunning ? 8 : 1) == 0 { links = await Workbench.sessionLinks(store.rpc, sessionId: sessionId) }
            round += 1
            try? await Task.sleep(for: .seconds(controller.isRunning ? 8 : 60))
        }
    }

    private func loadTemplates() async {
        guard blank, controller.subagent == nil else { return }
        #if DEBUG
        if Demo.isOn { templates = Workbench.Template.list(.object(["templates": .array(Demo.workbenchTemplates)])); return }
        #endif
        guard FeatureAvailability.shared.offers(.workbench) else { return }
        if let s = try? await store.rpc.http("GET", "api/workbench/state") { templates = Workbench.Template.list(s) }
    }

    private func stop(_ c: Workbench.Child) async {
        note = nil
        do {
            try await Workbench.stop(store.rpc, child: c.id, parent: sessionId)
            if let i = children.firstIndex(where: { $0.id == c.id }) { children[i].running = false }
        } catch { note = error.localizedDescription }
    }

    private func start(_ t: Workbench.Template) {
        note = nil
        if t.blanks.isEmpty { Task { await use(t, prompt: t.prompt, left: []) } } else { asking = t }
    }

    private func fill(_ t: Workbench.Template, _ values: [String: String]) async {
        #if DEBUG
        if Demo.isOn {
            var p = t.prompt
            for (k, v) in values { p = p.replacingOccurrences(of: "{{\(k)}}", with: v) }
            await use(t, prompt: p, left: t.left); return
        }
        #endif
        do {
            let filled = try await Workbench.fill(store.rpc, template: t.id, values: values)
            await use(t, prompt: filled.text, left: filled.left)
        } catch { note = error.localizedDescription }
    }

    /// The prompt goes into the composer (nothing is sent), then the template's environment and profile are set.
    private func use(_ t: Workbench.Template, prompt: String, left: [String]) async {
        text = prompt
        var failed: [String] = []
        #if DEBUG
        if Demo.isOn { note = "\"\(t.name)\" is in the composer. Edit it, then send."; return }
        #endif
        if let env = t.environmentId {
            do { try await store.rpc.http("POST", "api/environments/bind", json: .object(["sessionId": .string(sessionId), "id": .string(env)])) }
            catch { failed.append("the environment") }
        }
        if let p = t.profileId {
            do {
                try await store.rpc.http("POST", "api/capability-profiles/act",
                                         json: .object(["action": "session.bind", "sessionId": .string(sessionId), "profileId": .string(p)]),
                                         headers: Workbench.headers)
            } catch { failed.append("the capability profile") }
        }
        note = failed.isEmpty
            ? "\"\(t.name)\" is in the composer. Edit it, then send." + (left.isEmpty ? "" : " " + Workbench.leftNote(left))
            : "\"\(t.name)\": could not set \(failed.joined(separator: " and "))."
    }
}

/// The small form of a template with blanks: one field per blank, its default already in it.
struct TemplateBlanksSheet: View {
    var template: Workbench.Template
    var onFill: ([String: String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var values: [String: String] = [:]

    private var ready: Bool {
        template.blanks.allSatisfy { $0.defaultValue != nil || !(values[$0.name] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(template.blanks, id: \.name) { b in
                        TextField(b.name + (b.defaultValue == nil ? "" : " (optional)"),
                                  text: Binding(get: { values[b.name] ?? "" }, set: { values[b.name] = String($0.prefix(2000)) }),
                                  axis: .vertical)
                    }
                } header: { Text("Fill in \(template.name)") } footer: {
                    if !template.left.isEmpty { Text(Workbench.leftNote(template.left)) }
                }
                Section {
                    Button("Put in the composer") { onFill(values); dismiss() }
                        .buttonStyle(.dsPrimary)
                        .disabled(!ready)
                }
            }
            .dsGroupedList()
            .navigationTitle(template.name)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .onAppear { values = Dictionary(uniqueKeysWithValues: template.blanks.map { ($0.name, $0.defaultValue ?? "") }) }
    }
}

// MARK: The chat menu's workbench rows

/// What a row of the chat menu asks for; the chat answers with `.workbenchChat`.
enum WorkbenchChatRequest: String, Identifiable, Hashable {
    case handoff, share, export, remind
    var id: String { rawValue }
}

/// "Continue this chat in a new one", "Share this chat with a link", "Download as Markdown"
/// and "Remind me of this chat", as the web's palette and chat menu.
struct WorkbenchChatMenuItems: View {
    @Binding var request: WorkbenchChatRequest?

    var body: some View {
        if FeatureAvailability.shared.offers(.workbench) {
            Button("Continue in a new chat", systemImage: "arrow.turn.down.right") { request = .handoff }
            Button("Share with a link…", systemImage: "link") { request = .share }
            Button("Download as Markdown", systemImage: "doc.richtext") { request = .export }
            Button("Remind me of this chat…", systemImage: "bell") { request = .remind }
        }
    }
}

extension View {
    /// Answers the chat menu's workbench rows for this chat.
    func workbenchChat(_ request: Binding<WorkbenchChatRequest?>, sessionId: String, title: String) -> some View {
        modifier(WorkbenchChatActions(request: request, sessionId: sessionId, title: title))
    }
}

private struct WorkbenchChatActions: ViewModifier {
    @Binding var request: WorkbenchChatRequest?
    var sessionId: String
    var title: String
    @Environment(HarnessStore.self) private var store
    @State private var working: String?
    @State private var exported: URL?
    @State private var notice: (title: String, text: String)?

    private var sheet: Binding<WorkbenchChatRequest?> {
        Binding(get: { request == .share || request == .remind ? request : nil }, set: { if $0 == nil { request = nil } })
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: request) { _, r in
                switch r {
                case .handoff?: request = nil; Task { await handoff() }
                case .export?: request = nil; Task { await export() }
                default: break
                }
            }
            .sheet(item: sheet) { r in
                Group {
                    if r == .remind {
                        RemindChatSheet(sessionId: sessionId, title: title) { notice = ("Reminder set", $0) }
                    } else {
                        ShareChatSheet(sessionId: sessionId)
                    }
                }
                .dsSheet()
            }
            .sheet(item: Binding(get: { exported.map(ExportedFile.init) }, set: { if $0 == nil { exported = nil } })) { f in
                ShareSheet(items: [f.url]).presentationDetents([.medium, .large])
            }
            .overlay {
                if let working { ProgressView(working).padding(20).dsCard() }
            }
            .alert(notice?.title ?? "", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(notice?.text ?? "") }
    }

    /// The server writes the hand-off; a new chat of the same workspace and preset opens with it in the composer. Nothing is sent.
    private func handoff() async {
        working = "Writing the hand-off…"
        defer { working = nil }
        do {
            #if DEBUG
            if Demo.isOn {
                notice = ("A new chat would open", "Its composer holds the hand-off of \"\(title)\". Say what you want next, then send.")
                return
            }
            #endif
            let text = try await Workbench.handoff(store.rpc, sessionId: sessionId).text
            guard let workspace = store.workspace(for: sessionId)?.id ?? store.defaultWorkspaceId else {
                store.lastError = "Add a workspace first."
                return
            }
            let sid = try await store.createSession(in: workspace, agentPreset: store.sessions[sessionId]?.agentPreset)
            store.drafts[sid] = text
            store.open(sid)
        } catch { store.report(error) }
    }

    private func export() async {
        working = "Preparing the file…"
        defer { working = nil }
        do {
            #if DEBUG
            if Demo.isOn { exported = try Workbench.write("# \(title)\n\nA demo chat.\n", named: "chat.md"); return }
            #endif
            exported = try await Workbench.exportChat(store.rpc, sessionId: sessionId)
        } catch { store.report(error) }
    }
}

/// The chat's text, read by the person, then made into a read-only link (Today's Links).
private struct ShareChatSheet: View {
    var sessionId: String
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var draft: TodayLinksView.Draft?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                if let draft {
                    TodayLinksView(draft: draft)
                } else if let error {
                    List { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle("Share with a link")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .task {
            #if DEBUG
            if Demo.isOn { draft = .init(kind: "session", title: "Fix Safari export button", text: "You: The export button does nothing in Safari.\n\nAnswer: The click handler ran before the file was ready. It now waits for it."); return }
            #endif
            do {
                let t = try await Workbench.shareText(store.rpc, sessionId: sessionId)
                draft = .init(kind: "session", title: t.title, text: t.text)
            } catch let e { error = e.localizedDescription }
        }
    }
}

/// "Remind me of this chat": in an hour, tomorrow morning, next week, or a time picked here,
/// with an optional note and a repeat. One reminder per chat: set again, it moves.
struct RemindChatSheet: View {
    var sessionId: String
    var title: String
    var onSet: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""
    @State private var repeatRule = ""
    @State private var at = Calendar.current.date(byAdding: .hour, value: 2, to: Date()) ?? Date()
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(title.isEmpty ? "You get a notification at the time you choose, and Today lists it." : title)
                        .font(Typo.callout).foregroundStyle(Theme.secondary)
                    TextField("A note for then (optional)", text: $note).onChange(of: note) { _, n in if n.count > 200 { note = String(n.prefix(200)) } }
                    Picker("Repeat", selection: $repeatRule) {
                        ForEach(Workbench.repeatChoices, id: \.0) { Text($0.1).tag($0.0) }
                    }
                }
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                Section {
                    ForEach(Workbench.remindChoices, id: \.0) { when, label in
                        Button(label) { Task { await set(when, nil) } }.disabled(busy)
                    }
                } footer: { Text("Morning is 09:00 on your clock. Next week is Monday.") }
                Section {
                    DatePicker("Date and time", selection: $at, in: Date()...)
                    Button("At this time") { Task { await set("at", at) } }.disabled(busy)
                }
            }
            .dsGroupedList()
            .navigationTitle("Remind me of this chat")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func set(_ when: String, _ at: Date?) async {
        busy = true; error = nil
        defer { busy = false }
        #if DEBUG
        if Demo.isOn { dismiss(); onSet("You will be reminded tomorrow at 09:00. Today lists your reminders."); return }
        #endif
        do {
            let due = try await Workbench.remind(store.rpc, sessionId: sessionId, when: when, at: at, note: note,
                                                 repeatRule: repeatRule.isEmpty ? nil : repeatRule)
            dismiss()
            onSet("You will be reminded on \(due?.formatted(date: .abbreviated, time: .shortened) ?? "the time you chose"). Today lists your reminders.")
        } catch let e { error = e.localizedDescription }
    }
}
