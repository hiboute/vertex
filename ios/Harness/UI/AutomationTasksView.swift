import SwiftUI

/// Automation tasks, as the web page (vertex-harness#21): the list with status,
/// triggers and next run; a task's detail with its runs (each opens its session),
/// webhook URL and secret; and the form, from scratch or from a one-sentence
/// description. Polls every 15 s, every 5 s while a run is going. A harness
/// without the page (404) shows the chat reminders screen instead.
struct AutomationTasksView: View {
    var onOpen: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var state: Automations.State?
    @State private var unavailable = false
    @State private var error: String?
    @State private var notice: String?
    @State private var filter = "all"
    @State private var query = ""
    @State private var form: FormTarget?
    @State private var describing = false
    @State private var showReminders = false

    struct FormTarget: Identifiable { var draft: Automations.Draft; var id: String { draft.id ?? "new" } }

    var body: some View {
        if unavailable {
            // The page arrives with a deploy: look again now and then, and switch when it answers.
            AutomationView(onOpen: onOpen)
                .task {
                    while !Task.isCancelled && unavailable {
                        try? await Task.sleep(for: .seconds(30))
                        if let s = try? await Automations.state(store.rpc) { state = s; unavailable = false }
                    }
                }
        } else {
            NavigationStack {
                PageList {
                    Group {
                        if let error { Text(error).foregroundStyle(Theme.danger) }
                        if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success).accessibilityIdentifier("auto.notice") }
                        if let s = state {
                            if s.options.reminders > 0 {
                                Button { showReminders = true } label: {
                                    HStack {
                                        Text(s.options.reminders == 1 ? "1 reminder set up from a chat" : "\(s.options.reminders) reminders set up from chats")
                                            .foregroundStyle(Theme.secondary)
                                        Spacer()
                                        Text("Show").foregroundStyle(Theme.accentText)
                                    }
                                    .font(Typo.footnote)
                                }
                                .accessibilityIdentifier("auto.reminders")
                            }
                            let shown = filtered(s.tasks)
                            if s.tasks.isEmpty {
                                #if os(macOS)
                                MacEmptyState(icon: "clock.badge.checkmark", title: "No automation tasks yet",
                                              message: "A task runs your instructions on a schedule, a GitHub event or an API call, in a fresh session each time, and keeps every run.") {
                                    Button("New task") { form = FormTarget(draft: .init(timeZone: TimeZone.current.identifier)) }
                                        .buttonStyle(.ds(.primary))
                                }
                                #else
                                EmptyState {
                                    Label("No automation tasks yet.", systemImage: "clock.badge.checkmark")
                                } description: {
                                    Text("A task runs your instructions on a schedule, a GitHub event or an API call, in a fresh session each time, and keeps every run.")
                                }
                                .listRowBackground(Color.clear)
                                #endif
                            } else if shown.isEmpty {
                                Text("No task matches.").foregroundStyle(Theme.secondary)
                            }
                            Section {
                                ForEach(shown) { t in
                                    NavigationLink {
                                        AutomationDetail(taskId: t.id, state: $state, onOpen: onOpen, edit: { form = FormTarget(draft: .init($0)) },
                                                         act: { await act($0) })
                                    } label: { card(t) }
                                    .accessibilityIdentifier("auto.task.\(t.id)")
                                }
                            }
                        }
                    }
                    .dsRows()
                }
                .dsGroupedList()
                .safeAreaInset(edge: .top) {
                    Segmented(options: [("all", "All"), ("active", "Active"), ("paused", "Paused"), ("off", "Off")], selection: $filter)
                        .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
                        .macFilterRow()
                        .accessibilityIdentifier("auto.filter")
                }
                #if os(iOS)
                .pageSearchable(text: $query, prompt: "Search tasks")
                #endif
                .overlay { if state == nil && error == nil { ProgressView() } }
                .refreshable { await load() }
                .navigationTitle("Automation tasks").navigationBarTitleDisplayMode(.inline)
                #if os(iOS)
                .toolbar { DoneToolbarItem() }
                .pageActions(refresh: { await load() }) {
                    Menu {
                        Button("Describe it", systemImage: "sparkles") { describing = true }
                        Button("Set up manually", systemImage: "square.and.pencil") {
                            form = FormTarget(draft: .init(timeZone: state?.options.timeZone ?? TimeZone.current.identifier))
                        }
                    } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New task").accessibilityIdentifier("auto.new")
                }
                #endif
                .macPageHeader("Automation tasks",
                               subtitle: "Run your instructions on a schedule, a GitHub event or an API call.",
                               search: $query, prompt: "Search tasks") {
                    Menu {
                        Button("Describe it", systemImage: "sparkles") { describing = true }
                        Button("Set up manually", systemImage: "square.and.pencil") {
                            form = FormTarget(draft: .init(timeZone: state?.options.timeZone ?? TimeZone.current.identifier))
                        }
                    } label: { Label("New task", systemImage: "plus") }
                    .menuStyle(.button).buttonStyle(.dsPrimary).fixedSize()
                }
                .task {
                    while !Task.isCancelled {
                        await load()
                        try? await Task.sleep(for: .seconds(state?.anyRunning == true ? 5 : 15))
                    }
                }
                .sheet(item: $form) { f in
                    AutomationForm(draft: f.draft, options: state?.options ?? Automations.Options(.null)) { d in
                        await act(d.id == nil ? .create(d) : .update(d), done: "Saved “\(d.name)”.")
                    }
                    .dsSheet()
                }
                .sheet(isPresented: $describing) {
                    DescribeSheet(timeZone: state?.options.timeZone ?? TimeZone.current.identifier) { draft in
                        describing = false
                        form = FormTarget(draft: draft)
                    }
                    .dsSheet()
                }
                .sheet(isPresented: $showReminders) { AutomationView(onOpen: onOpen).dsSheet() }
            }
        }
    }

    private func filtered(_ tasks: [Automations.Task]) -> [Automations.Task] {
        tasks.filter { t in
            let f: Bool = switch filter {
            case "active": t.status == "active"
            case "paused": t.status == "paused"
            case "off": t.status == "ended" || t.status == "disabled"
            default: true
            }
            return f && (query.isEmpty || t.name.localizedCaseInsensitiveContains(query) || t.prompt.localizedCaseInsensitiveContains(query))
        }
    }

    private func card(_ t: Automations.Task) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                if t.running { RingSpinner(size: 12).accessibilityLabel("Running") }
                Text(t.name).font(Typo.bodyStrong).lineLimit(1)
                Spacer(minLength: Space.xs)
                AutomationStatusBadge(status: t.status, name: t.statusName)
            }
            Text(t.prompt).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
            HStack(spacing: 6) {
                Text(t.triggerLabels.joined(separator: " · "))
                if let n = t.nextRunAt, t.status == "active" { Text("·"); Text("Next \(Automations.until(n))") }
            }
            .font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
        }
        .padding(.vertical, 2)
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            if state == nil {
                state = Automations.State(Demo.automations)
                #if DEBUG
                // Screenshots: the empty page, or the New task sheet open.
                if UserDefaults.standard.bool(forKey: "HarnessDemoNoAutomations") { state?.tasks = [] }
                if UserDefaults.standard.bool(forKey: "HarnessDemoNewTask") {
                    form = FormTarget(draft: .init(timeZone: TimeZone.current.identifier))
                }
                #endif
            }
            return
        }
        #endif
        do {
            state = try await Automations.state(store.rpc)
            error = nil
        } catch HarnessError.remote(let code, let message) where code == "http-404" {
            // Without the Automations plugin the page closes (FeatureAvailability).
            FeatureAvailability.shared.note(HarnessError.remote(code: code, message: message), for: .automations)
            unavailable = true
        } catch let e { if state == nil { error = "Could not load the tasks: \(e.localizedDescription)" } }
    }

    /// One action; nil on success, else the host's message.
    @discardableResult
    private func act(_ a: Automations.Action, done: String? = nil) async -> String? {
        #if DEBUG
        if Demo.isOn { applyDemo(a); notice = done ?? Self.done(a, state: state); return nil }
        #endif
        do {
            try await Automations.act(store.rpc, a)
            notice = done ?? Self.done(a, state: state)
            error = nil
            await load()
            return nil
        } catch let e { return e.localizedDescription }
    }

    private func act(_ a: Automations.Action) async -> String? { await act(a, done: nil) }

    static func done(_ a: Automations.Action, state: Automations.State?) -> String? {
        func name(_ id: String) -> String { state?.tasks.first { $0.id == id }?.name ?? "" }
        return switch a {
        case .run(let id, _): "Started “\(name(id))”."
        case .pause(let id): "Paused “\(name(id))”."
        case .resume(let id): "Resumed “\(name(id))”."
        case .delete(let id): "Deleted “\(name(id))”."
        case .rotate: "New secret made. Update the webhook or script."
        case .verify(let id, _): "Checked “\(name(id))” again."
        case .create(let d), .update(let d): "Saved “\(d.name)”."
        }
    }

    #if DEBUG
    /// The demo applies actions locally, so the screens show them.
    private func applyDemo(_ a: Automations.Action) {
        guard var s = state else { return }
        func edit(_ id: String, _ f: (inout [String: JSONValue]) -> Void) {
            guard let i = s.tasks.firstIndex(where: { $0.id == id }), var o = s.tasks[i].raw.object else { return }
            f(&o)
            if let t = Automations.Task(.object(o)) { s.tasks[i] = t }
        }
        switch a {
        case .pause(let id): edit(id) { $0["status"] = "paused" }
        case .resume(let id): edit(id) { $0["status"] = "active"; $0["disabledReason"] = nil }
        case .rotate(let id): edit(id) { $0["secret"] = "rotated-demo-secret" }
        case .delete(let id): s.tasks.removeAll { $0.id == id }
        case .run(let id, _): edit(id) { $0["running"] = true }
        case .create(let d):
            var o = d.task.object ?? [:]
            o["id"] = .string("t\(s.tasks.count + 1)"); o["status"] = "active"; o["runs"] = []; o["secret"] = "new-demo-secret"
            o["hookPath"] = .string("/__hooks/alex-m/t\(s.tasks.count + 1)")
            if let t = Automations.Task(.object(o)) { s.tasks.insert(t, at: 0) }
        case .update(let d): edit(d.id ?? "") { o in for (k, v) in d.task.object ?? [:] { o[k] = v } }
        case .verify: break
        }
        state = s
    }
    #endif
}

struct AutomationStatusBadge: View {
    var status: String
    var name: String

    var body: some View {
        DSBadge(text: name, tone: status == "active" ? .info : status == "disabled" ? .danger : .neutral)
    }
}

// MARK: Detail

struct AutomationDetail: View {
    var taskId: String
    @Binding var state: Automations.State?
    var onOpen: (String) -> Void
    var edit: (Automations.Task) -> Void
    var act: (Automations.Action) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var showSecret = false
    @State private var copied: String?
    @State private var confirmDelete = false
    @State private var confirmRotate = false
    @State private var askInput = false
    @State private var input = ""
    /// The run being checked again.
    @State private var verifying: String?

    private var task: Automations.Task? { state?.tasks.first { $0.id == taskId } }

    var body: some View {
        PageForm {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if let t = task {
                    Section {
                        HStack {
                            AutomationStatusBadge(status: t.status, name: t.statusName)
                            if t.running { HStack(spacing: 4) { RingSpinner(size: 11); Text("Running") }.font(Typo.caption).foregroundStyle(Theme.secondary) }
                        }
                        if let r = t.disabledReason, t.status == "disabled" { Text(r).font(Typo.footnote).foregroundStyle(Theme.danger) }
                        HStack(spacing: Space.m) {
                            Button("Run now") { askInput = true }.accessibilityIdentifier("auto.run")
                            if t.status == "active" {
                                Button("Pause") { Task { await run(.pause(t.id)) } }.accessibilityIdentifier("auto.pause")
                            } else if t.status != "ended" {
                                Button("Resume") { Task { await run(.resume(t.id)) } }.accessibilityIdentifier("auto.resume")
                            }
                            Button("Edit") { edit(t) }.accessibilityIdentifier("auto.edit")
                        }
                        .buttonStyle(.borderless).font(Typo.calloutStrong)
                    }
                    Section {
                        ForEach(t.triggerLabels, id: \.self) { LabeledContent("Trigger", value: $0) }
                        if let n = t.nextRunAt, t.status == "active" {
                            LabeledContent("Next run", value: n.formatted(date: .abbreviated, time: .shortened))
                        }
                        LabeledContent("Model", value: modelName(t))
                        LabeledContent("Permissions", value: permissionName(t))
                        LabeledContent("Workspace", value: workspaceName(t))
                        if let c = t.connectors { LabeledContent("Connectors", value: c.isEmpty ? "None" : c.joined(separator: ", ")) }
                        if t.notifyMode != "never" { LabeledContent("Notify", value: t.notifyMode == "failure" ? "When a run fails" : "After every run") }
                        if let p = t.capabilityProfileId { LabeledContent("Capability profile", value: profileName(p)) }
                        LabeledContent("Acceptance checks", value: checksSummary(t))
                    }
                    if t.github != nil || t.api { webhook(t) }
                    Section("Instructions") {
                        Text(t.prompt).font(Typo.callout).textSelection(.enabled)
                    }
                    Section("Recent runs") {
                        if t.runs.isEmpty { Text("No run yet.").foregroundStyle(Theme.secondary) }
                        ForEach(t.runs.prefix(20)) { r in
                            runRow(r)
                            #if os(iOS)
                            if let receipt = r.receipt { ReceiptView(receipt: receipt) }
                            #endif
                            if canVerify(t, r) {
                                Button(verifying == r.id ? "Checking…" : "Check again", systemImage: "checkmark.seal") {
                                    verifying = r.id
                                    Task { await run(.verify(t.id, runId: r.id)); verifying = nil }
                                }
                                .disabled(verifying != nil)
                                .font(Typo.callout)
                                .accessibilityIdentifier("auto.verify.\(r.id)")
                            }
                        }
                    }
                    Section {
                        Button("Delete", role: .destructive) { confirmDelete = true }.accessibilityIdentifier("auto.delete")
                    }
                } else {
                    Text("This task is gone.").foregroundStyle(Theme.secondary)
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        #if os(macOS)
        .macPageForm()
        #endif
        .navigationTitle(task?.name ?? "Task").navigationBarTitleDisplayMode(.inline)
        .macBackHeader("Automation tasks", task?.name ?? "Task")
        .confirmationDialog("Delete “\(task?.name ?? "")”? Its past sessions stay.", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { if await run(.delete(taskId)) { dismiss() } } }
        }
        .confirmationDialog("Make a new secret? Webhooks and scripts using the old one stop working.", isPresented: $confirmRotate, titleVisibility: .visible) {
            Button("New secret", role: .destructive) { Task { await run(.rotate(taskId)) } }
        }
        .alert("Run now", isPresented: $askInput) {
            TextField("Input for this run (optional)", text: $input)
            Button("Cancel", role: .cancel) { input = "" }
            Button("Run now") { let i = input; input = ""; Task { await run(.run(taskId, input: i)) } }
        } message: { Text("Optional text is added to the instructions for this run, as an API call's input.") }
    }

    @discardableResult
    private func run(_ a: Automations.Action) async -> Bool {
        error = await act(a)
        return error == nil
    }

    private func webhook(_ t: Automations.Task) -> some View {
        let url = t.hookURL(base: Config.baseURL)
        return Section {
            copyRow("Payload URL", value: url, shown: url)
            if t.github != nil { LabeledContent("Content type", value: "application/json") }
            copyRow(t.github != nil ? "Secret" : "Token", value: t.secret, shown: showSecret ? t.secret : String(repeating: "•", count: 12))
            HStack(spacing: Space.m) {
                Button(showSecret ? "Hide" : "Show") { showSecret.toggle() }.accessibilityIdentifier("auto.secret.toggle")
                Button("New secret") { confirmRotate = true }.accessibilityIdentifier("auto.rotate")
            }
            .buttonStyle(.borderless).font(Typo.calloutStrong)
        } header: { Text("Webhook") } footer: {
            Text(t.github != nil
                 ? "In the repository: Settings → Webhooks → Add webhook. Use the URL and secret above, content type application/json, and pick the events this task listens to."
                 : "POST to the URL with the token. A JSON body {\"input\": \"...\"} (or plain text) is added to the instructions for that run.")
        }
    }

    private func copyRow(_ title: String, value: String, shown: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Typo.caption).foregroundStyle(Theme.secondary)
                Text(shown).font(Typo.codeSmall).lineLimit(2).truncationMode(.middle)
            }
            Spacer()
            Button(copied == title ? "Copied." : "Copy") {
                UIPasteboard.general.string = value
                copied = title
                Haptics.send()
            }
            .buttonStyle(.borderless).font(Typo.calloutStrong)
            .accessibilityIdentifier("auto.copy.\(title.lowercased().replacingOccurrences(of: " ", with: "-"))")
        }
    }

    private func runRow(_ r: Automations.Run) -> some View {
        HStack(alignment: .top, spacing: Space.m) {
            StatusDot(color: Self.dot(r.status))
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(r.statusName) · \(r.triggerName)").font(Typo.callout)
                if let d = r.startedAt { Text(d.formatted(date: .abbreviated, time: .shortened)).font(Typo.caption).foregroundStyle(Theme.secondary) }
                if let e = r.error { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(3) }
            }
            Spacer()
            if let sid = r.sessionId {
                Button("Open session") { onOpen(sid) }.buttonStyle(.borderless).font(Typo.calloutStrong)
                    .accessibilityIdentifier("auto.open.\(r.id)")
            }
        }
        .padding(.vertical, 2)
    }

    static func dot(_ status: String) -> Color {
        switch status {
        case "failed", "uncertain": Theme.danger
        case "done", "verified": Theme.success
        case "running", "starting": Theme.brand
        case "unverified": Theme.warnText
        default: Theme.tertiary
        }
    }

    /// The web's rule: a finished run with a session, not being followed, checked again on request.
    private func canVerify(_ t: Automations.Task, _ r: Automations.Run) -> Bool {
        guard r.sessionId != nil, !["running", "starting"].contains(r.status) else { return false }
        return r.checksCount > 0 || r.receipt != nil || !t.checks.isEmpty
    }

    private func checksSummary(_ t: Automations.Task) -> String {
        guard !t.checks.isEmpty else { return "None: the outcome stays unverified" }
        return t.checks.map { $0["label"]?.string ?? $0["kind"]?.string ?? "Check" }.joined(separator: ", ")
    }

    private func profileName(_ id: String) -> String {
        state?.options.capabilityProfiles.first { $0.id == id }?.name ?? id
    }

    private func modelName(_ t: Automations.Task) -> String {
        guard let m = t.model else { return "Default model" }
        return state?.options.models.first { $0.provider == m.provider && $0.model == m.model }?.name ?? m.model
    }

    private func permissionName(_ t: Automations.Task) -> String {
        guard let p = t.permission else { return "Default permissions" }
        return state?.options.permissions.first { $0.value == p }?.name ?? p
    }

    private func workspaceName(_ t: Automations.Task) -> String {
        guard let w = t.workspaceId else { return "Home workspace" }
        return state?.options.workspaces.first { $0.id == w }?.title ?? w
    }
}

// MARK: Describe it

struct DescribeSheet: View {
    var timeZone: String
    var drafted: (Automations.Draft) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        #if os(macOS)
        MacSheet(title: "Describe the task", confirm: busy ? "Drafting…" : "Draft it", confirmDisabled: busy || text.trimmingCharacters(in: .whitespaces).isEmpty,
                 onCancel: { dismiss() }, onConfirm: { Task { await draft() } }) {
            fields
        }
        #else
        phoneBody
        #endif
    }

    /// The form's sections, shared by the Mac sheet and the phone screen.
    @ViewBuilder private var fields: some View {
                    Section {
                        #if os(macOS)
                        MacTextEditor(text: $text, placeholder: "What should happen, and when")
                            .accessibilityIdentifier("auto.describe")
                        #else
                        TextField("What should happen, and when", text: $text, axis: .vertical).lineLimit(3...8)
                            .accessibilityIdentifier("auto.describe")
                        #endif
                    } footer: {
                        Text("What should happen, and when. For example: “Every weekday at 8:30, check the infra repo for failing CI and summarise it.”")
                    }
                    if let error { Text(error).foregroundStyle(Theme.danger) }
    }

    private var phoneBody: some View {
        NavigationStack {
            Form {
                Group {
                    fields
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Describe the task").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Drafting…" : "Draft it") { Task { await draft() } }
                        .disabled(busy || text.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("auto.draftIt")
                }
            }
        }
    }

    private func draft() async {
        busy = true
        defer { busy = false }
        #if DEBUG
        if Demo.isOn {
            drafted(.init(draft: ["name": "Weekday CI check", "prompt": .string(text), "schedule": ["kind": "weekdays", "time": "08:30", "timeZone": .string(timeZone)]], timeZone: timeZone))
            return
        }
        #endif
        do { drafted(.init(draft: try await Automations.draft(store.rpc, description: text, timeZone: timeZone), timeZone: timeZone)) }
        catch let e { error = e.localizedDescription }
    }
}

// MARK: Form

struct AutomationForm: View {
    @State var draft: Automations.Draft
    var options: Automations.Options
    var save: (Automations.Draft) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var saving = false
    @State private var advanced = false

    var body: some View {
        #if os(macOS)
        macBody
        #else
        phoneBody
        #endif
    }

    private func submit() {
        if let p = draft.problem { error = p; return }
        saving = true
        Task {
            error = await save(draft)
            saving = false
            if error == nil { dismiss() }
        }
    }

    private var phoneBody: some View {
        NavigationStack {
            Form {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("auto.form.error") }
                    Section {
                        LabeledField(title: "Name") {
                            TextField("Daily briefing", text: $draft.name).accessibilityIdentifier("auto.form.name")
                        }
                        LabeledField(title: "Instructions") {
                            TextField("Give instructions for how you want this task to go", text: $draft.prompt, axis: .vertical)
                                .lineLimit(4...12).accessibilityIdentifier("auto.form.prompt")
                        }
                        Picker("Model", selection: $draft.model) {
                            Text("Default model").tag(String?.none)
                            ForEach(options.models) { m in Text(m.name).tag(Optional(m.id)) }
                        }
                        Picker("Permissions", selection: $draft.permission) {
                            Text("Default permissions").tag(String?.none)
                            ForEach(options.permissions) { p in Text(p.name).tag(Optional(p.value)) }
                        }
                    } header: { Text("Name and instructions") } footer: {
                        let asks = options.permissions.first { $0.value == (draft.permission ?? options.defaultPermission) }?.asks ?? true
                        Text(asks ? "A run that needs an approval waits in its session until you answer it."
                             : "For this task, the agent works and uses tools without pausing for approval. Keep the instructions specific.")
                    }

                    if draft.schedule != nil { scheduleSection }
                    if draft.github != nil { githubSection }
                    if draft.api {
                        Section {
                            HStack {
                                Label("API", systemImage: "chevron.left.forwardslash.chevron.right")
                                Spacer()
                                removeButton { draft.api = false }
                            }
                        } footer: { Text("Called with a secret token. The URL and token appear on the task once it is saved.") }
                    }
                    Section {
                        if draft.schedule == nil {
                            Button { draft.schedule = .init(timeZone: options.timeZone) } label: { Label("Add a schedule", systemImage: "clock") }
                                .accessibilityIdentifier("auto.trigger.schedule")
                        }
                        if draft.github == nil {
                            Button { draft.github = .init() } label: { Label("Add a GitHub event", systemImage: "arrow.triangle.branch") }
                                .accessibilityIdentifier("auto.trigger.github")
                        }
                        if !draft.api {
                            Button { draft.api = true } label: { Label("Add an API call", systemImage: "chevron.left.forwardslash.chevron.right") }
                                .accessibilityIdentifier("auto.trigger.api")
                        }
                    } header: { Text("Add a trigger") } footer: { if !draft.hasTrigger { Text("Add at least one trigger.") } }

                    #if os(iOS)
                    if !options.capabilityProfiles.isEmpty || draft.capabilityProfileId != nil {
                        Section {
                            Picker("Capability profile", selection: $draft.capabilityProfileId) {
                                Text("Session defaults").tag(String?.none)
                                ForEach(options.capabilityProfiles) { p in Text(p.name).tag(Optional(p.id)) }
                                if let id = draft.capabilityProfileId, !options.capabilityProfiles.contains(where: { $0.id == id }) {
                                    Text(id).tag(Optional(id))
                                }
                            }
                            .accessibilityIdentifier("auto.form.profile")
                        } footer: {
                            Text("The tools each run's session may use. A run cannot start when the profile cannot be applied.")
                        }
                    }
                    MissionChecksEditor(checks: $draft.checks)
                    #endif

                    DisclosureGroup("Advanced settings", isExpanded: $advanced) {
                        Picker("Workspace", selection: $draft.workspaceId) {
                            Text("Home workspace").tag(String?.none)
                            ForEach(options.workspaces) { w in Text(w.title).tag(Optional(w.id)) }
                        }
                        // MCP connectors is a plugin of its own.
                        if FeatureAvailability.shared.offers(.connectors) {
                            Toggle("All connectors", isOn: Binding(get: { draft.connectors == nil }, set: { draft.connectors = $0 ? nil : [] }))
                            if let picked = draft.connectors {
                                if options.connectors.isEmpty {
                                    Text("No MCP connector is registered. Add one in Settings → MCP connectors.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                                }
                                ForEach(options.connectors) { c in
                                    Toggle(c.enabled ? c.name : "\(c.name) (disabled)", isOn: Binding(
                                        get: { picked.contains(c.name) },
                                        set: { on in draft.connectors = on ? picked + [c.name] : picked.filter { $0 != c.name } }))
                                }
                                Text("The run is told to use only the ones ticked. This is an instruction, not a lock.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                            }
                        }
                        Picker("Notify", selection: $draft.notifyMode) {
                            Text("Only in the sidebar").tag("never")
                            Text("When a run fails").tag("failure")
                            Text("After every run").tag("always")
                        }
                        if draft.notifyMode != "never" {
                            TextField("Webhook URL", text: $draft.notifyURL).keyboardType(.URL)
                                .autocorrectionDisabled().textInputAutocapitalization(.never)
                        }
                    }
                    .accessibilityIdentifier("auto.form.advanced")
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle(draft.id == nil ? "New automation task" : "Edit task").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : (draft.id == nil ? "Create" : "Save")) {
                        if let p = draft.problem { error = p; return }
                        saving = true
                        Task {
                            error = await save(draft)
                            saving = false
                            if error == nil { dismiss() }
                        }
                    }
                    .disabled(saving)
                    .accessibilityIdentifier("auto.form.save")
                }
            }
        }
    }

    private var scheduleSection: some View {
        Section {
            HStack {
                Label("Schedule", systemImage: "clock")
                Spacer()
                removeButton { draft.schedule = nil }
            }
            // A safe binding: removing the trigger must not leave its controls on a nil value.
            let s = Binding(get: { draft.schedule ?? .init(timeZone: options.timeZone) }, set: { if draft.schedule != nil { draft.schedule = $0 } })
            Group {
                Picker("Repeat", selection: s.kind) { ForEach(Automations.Schedule.Kind.allCases) { Text($0.label).tag($0) } }
                    .accessibilityIdentifier("auto.form.kind")
                switch s.wrappedValue.kind {
                case .hourly:
                    Stepper("At minute :\(String(format: "%02d", s.wrappedValue.minute))", value: s.minute, in: 0...59)
                case .weekly:
                    timeRow(s)
                    HStack(spacing: 6) {
                        ForEach(1...7, id: \.self) { d in
                            let on = s.wrappedValue.weekdays.contains(d)
                            Button(Automations.Schedule.dayNames[d] ?? "") {
                                s.wrappedValue.weekdays = on ? s.wrappedValue.weekdays.filter { $0 != d } : s.wrappedValue.weekdays + [d]
                            }
                            .font(Typo.caption).frame(maxWidth: .infinity, minHeight: 30)
                            .foregroundStyle(on ? Theme.onAccent : Theme.secondary)
                            .background(on ? Theme.accent : Theme.sunken, in: Capsule())
                            .buttonStyle(.borderless)
                        }
                    }
                case .monthly:
                    timeRow(s)
                    Stepper("On day \(s.wrappedValue.day)", value: s.day, in: 1...31)
                case .once:
                    DatePicker("Date", selection: Binding(
                        get: { Self.dateFormatter.date(from: s.wrappedValue.date) ?? .now },
                        set: { s.wrappedValue.date = Self.dateFormatter.string(from: $0) }), displayedComponents: .date)
                    .onAppear { if s.wrappedValue.date.isEmpty { s.wrappedValue.date = Self.dateFormatter.string(from: .now) } }
                    timeRow(s)
                default:
                    timeRow(s)
                }
                LabeledContent("Time zone") {
                    TextField("Europe/Paris", text: s.timeZone).multilineTextAlignment(.trailing)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                }
            }
        } footer: { Text("Run on a recurring schedule") }
    }

    private func timeRow(_ s: Binding<Automations.Schedule>) -> some View {
        DatePicker("At", selection: Binding(
            get: { Self.timeFormatter.date(from: s.wrappedValue.time) ?? .now },
            set: { s.wrappedValue.time = Self.timeFormatter.string(from: $0) }), displayedComponents: .hourAndMinute)
    }

    private var githubSection: some View {
        Section {
            HStack {
                Label("GitHub event", systemImage: "arrow.triangle.branch")
                Spacer()
                removeButton { draft.github = nil }
            }
            let g = Binding(get: { draft.github ?? .init() }, set: { if draft.github != nil { draft.github = $0 } })
            Group {
                ForEach(options.githubEvents.isEmpty ? ["push", "pull_request", "issues"] : options.githubEvents, id: \.self) { e in
                    Toggle(e, isOn: Binding(get: { g.wrappedValue.events.contains(e) }, set: { on in
                        g.wrappedValue.events = on ? g.wrappedValue.events + [e] : g.wrappedValue.events.filter { $0 != e }
                    }))
                    .font(Typo.codeSmall)
                }
                TextField("owner/name (any repository when empty)", text: g.repo)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                TextField("opened, synchronize (any when empty)", text: Binding(
                    get: { g.wrappedValue.actions.joined(separator: ", ") },
                    set: { g.wrappedValue.actions = $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }))
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
            }
        } footer: { Text("Run when a GitHub webhook event fires") }
    }

    private func removeButton(_ remove: @escaping () -> Void) -> some View {
        Button(role: .destructive, action: remove) { Image(systemName: "minus.circle") }
            .buttonStyle(.borderless).accessibilityLabel("Remove this trigger")
    }

    static let timeFormatter: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "HH:mm"; f.locale = Locale(identifier: "en_US_POSIX"); return f
    }()
    static let dateFormatter: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX"); return f
    }()
}

#if os(macOS)
extension AutomationForm {
    /// The Mac editor: a 600 pt sheet, labels on the left, fixed-width controls on
    /// the right, the schedule on one row, triggers as removable rows.
    var macBody: some View {
        MacSheet(title: draft.id == nil ? "New automation task" : "Edit task",
                 confirm: saving ? "Saving…" : (draft.id == nil ? "Create" : "Save"),
                 confirmDisabled: saving,
                 onCancel: { dismiss() }, onConfirm: submit) {
            if let error {
                Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("auto.form.error")
            }
            Section {
                LabeledContent("Name") {
                    TextField("", text: $draft.name, prompt: Text("Daily briefing"))
                        .textFieldStyle(.roundedBorder).multilineTextAlignment(.leading).frame(width: 340)
                        .accessibilityIdentifier("auto.form.name")
                }
                LabeledContent("Instructions") {
                    MacTextEditor(text: $draft.prompt, placeholder: "Give instructions for how you want this task to go", minHeight: 72)
                        .frame(width: 340)
                        .accessibilityIdentifier("auto.form.prompt")
                }
                Picker("Model", selection: $draft.model) {
                    Text("Default model").tag(String?.none)
                    ForEach(options.models) { m in Text(m.name).tag(Optional(m.id)) }
                }
                .pickerStyle(.menu)
                Picker("Permissions", selection: $draft.permission) {
                    Text("Default permissions").tag(String?.none)
                    ForEach(options.permissions) { p in Text(p.name).tag(Optional(p.value)) }
                }
                .pickerStyle(.menu)
            } footer: {
                let asks = options.permissions.first { $0.value == (draft.permission ?? options.defaultPermission) }?.asks ?? true
                Text(asks ? "A run that needs an approval waits in its session until you answer it."
                     : "The agent works and uses tools without pausing for approval. Keep the instructions specific.")
            }

            Section {
                if draft.schedule != nil { macSchedule }
                if draft.github != nil { macGitHub }
                if draft.api {
                    triggerHeader("API call", icon: "chevron.left.forwardslash.chevron.right") { draft.api = false }
                    Text("Called with a secret token. The URL and token appear on the task once it is saved.")
                        .font(.ui(size: 12)).foregroundStyle(Theme.secondary)
                }
                HStack(spacing: 8) {
                    if draft.schedule == nil {
                        Button { draft.schedule = .init(timeZone: TimeZone.current.identifier) } label: { Label("Add schedule", systemImage: "clock") }
                            .accessibilityIdentifier("auto.trigger.schedule")
                    }
                    if draft.github == nil {
                        Button { draft.github = .init() } label: { Label("Add GitHub event", systemImage: "arrow.triangle.branch") }
                            .accessibilityIdentifier("auto.trigger.github")
                    }
                    if !draft.api {
                        Button { draft.api = true } label: { Label("Add API call", systemImage: "chevron.left.forwardslash.chevron.right") }
                            .accessibilityIdentifier("auto.trigger.api")
                    }
                }
                .buttonStyle(.bordered).controlSize(.small)
            } header: { Text("Triggers") } footer: { if !draft.hasTrigger { Text("Add at least one trigger.") } }

            Section {
                DisclosureGroup("Advanced settings", isExpanded: $advanced) {
                    Picker("Workspace", selection: $draft.workspaceId) {
                        Text("Home workspace").tag(String?.none)
                        ForEach(options.workspaces) { w in Text(w.title).tag(Optional(w.id)) }
                    }
                    .pickerStyle(.menu)
                    if FeatureAvailability.shared.offers(.connectors) {
                        Toggle("All connectors", isOn: Binding(get: { draft.connectors == nil }, set: { draft.connectors = $0 ? nil : [] }))
                            .toggleStyle(.switch)
                        if let picked = draft.connectors {
                            ForEach(options.connectors) { c in
                                Toggle(c.enabled ? c.name : "\(c.name) (disabled)", isOn: Binding(
                                    get: { picked.contains(c.name) },
                                    set: { on in draft.connectors = on ? picked + [c.name] : picked.filter { $0 != c.name } }))
                                .toggleStyle(.checkbox)
                            }
                        }
                    }
                    Picker("Notify", selection: $draft.notifyMode) {
                        Text("Only in the sidebar").tag("never")
                        Text("When a run fails").tag("failure")
                        Text("After every run").tag("always")
                    }
                    .pickerStyle(.menu)
                    if draft.notifyMode != "never" {
                        LabeledContent("Webhook URL") {
                            TextField("", text: $draft.notifyURL).textFieldStyle(.roundedBorder).multilineTextAlignment(.leading).frame(width: 340)
                        }
                    }
                }
                .accessibilityIdentifier("auto.form.advanced")
            }
        }
        .toggleStyle(.switch)
    }

    private func triggerHeader(_ title: String, icon: String, remove: @escaping () -> Void) -> some View {
        HStack {
            Label(title, systemImage: icon).font(.ui(size: 13, weight: .medium))
            Spacer()
            Button("Remove", role: .destructive, action: remove)
                .buttonStyle(.borderless).font(.ui(size: 12))
                .accessibilityLabel("Remove this trigger")
        }
    }

    /// "Repeat [Daily ⌄] at [9:00]", the extra field the kind needs, and one time zone picker.
    @ViewBuilder private var macSchedule: some View {
        let s = Binding(get: { draft.schedule ?? .init(timeZone: TimeZone.current.identifier) },
                        set: { if draft.schedule != nil { draft.schedule = $0 } })
        triggerHeader("Schedule", icon: "clock") { draft.schedule = nil }
        LabeledContent("Repeat") {
            HStack(spacing: 8) {
                Picker("Repeat", selection: s.kind) { ForEach(Automations.Schedule.Kind.allCases) { Text($0.label).tag($0) } }
                    .labelsHidden().pickerStyle(.menu).fixedSize()
                    .accessibilityIdentifier("auto.form.kind")
                if s.wrappedValue.kind == .hourly {
                    Text("at minute").foregroundStyle(Theme.secondary)
                    Picker("Minute", selection: s.minute) { ForEach(Array(stride(from: 0, through: 55, by: 5)), id: \.self) { Text(String(format: ":%02d", $0)).tag($0) } }
                        .labelsHidden().pickerStyle(.menu).fixedSize()
                } else {
                    Text("at").foregroundStyle(Theme.secondary)
                    DatePicker("At", selection: Binding(
                        get: { Self.timeFormatter.date(from: s.wrappedValue.time) ?? .now },
                        set: { s.wrappedValue.time = Self.timeFormatter.string(from: $0) }), displayedComponents: .hourAndMinute)
                        .labelsHidden().datePickerStyle(.field).fixedSize()
                }
            }
        }
        switch s.wrappedValue.kind {
        case .weekly:
            LabeledContent("On") {
                HStack(spacing: 4) {
                    ForEach(1...7, id: \.self) { d in
                        let on = s.wrappedValue.weekdays.contains(d)
                        Toggle(Automations.Schedule.dayNames[d] ?? "", isOn: Binding(get: { on }, set: { v in
                            s.wrappedValue.weekdays = v ? s.wrappedValue.weekdays + [d] : s.wrappedValue.weekdays.filter { $0 != d }
                        }))
                        .toggleStyle(.button).controlSize(.small)
                    }
                }
            }
        case .monthly:
            LabeledContent("On day") {
                Picker("Day", selection: s.day) { ForEach(1...31, id: \.self) { Text("\($0)").tag($0) } }
                    .labelsHidden().pickerStyle(.menu).fixedSize()
            }
        case .once:
            LabeledContent("Date") {
                DatePicker("Date", selection: Binding(
                    get: { Self.dateFormatter.date(from: s.wrappedValue.date) ?? .now },
                    set: { s.wrappedValue.date = Self.dateFormatter.string(from: $0) }), displayedComponents: .date)
                    .labelsHidden().datePickerStyle(.field).fixedSize()
                    .onAppear { if s.wrappedValue.date.isEmpty { s.wrappedValue.date = Self.dateFormatter.string(from: .now) } }
            }
        default: EmptyView()
        }
        Picker("Time zone", selection: s.timeZone) {
            let zones = TimeZone.knownTimeZoneIdentifiers
            if !zones.contains(s.wrappedValue.timeZone) { Text(s.wrappedValue.timeZone).tag(s.wrappedValue.timeZone) }
            ForEach(zones, id: \.self) { Text($0.replacingOccurrences(of: "_", with: " ")).tag($0) }
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder private var macGitHub: some View {
        let g = Binding(get: { draft.github ?? .init() }, set: { if draft.github != nil { draft.github = $0 } })
        triggerHeader("GitHub event", icon: "arrow.triangle.branch") { draft.github = nil }
        LabeledContent("Events") {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(options.githubEvents.isEmpty ? ["push", "pull_request", "issues"] : options.githubEvents, id: \.self) { e in
                    Toggle(e, isOn: Binding(get: { g.wrappedValue.events.contains(e) }, set: { on in
                        g.wrappedValue.events = on ? g.wrappedValue.events + [e] : g.wrappedValue.events.filter { $0 != e }
                    }))
                    .toggleStyle(.checkbox).font(.system(size: 12, design: .monospaced))
                }
            }
        }
        LabeledContent("Repository") {
            TextField("", text: g.repo, prompt: Text("owner/name, any when empty")).textFieldStyle(.roundedBorder).multilineTextAlignment(.leading).frame(width: 340)
        }
        LabeledContent("Actions") {
            TextField("", text: Binding(
                get: { g.wrappedValue.actions.joined(separator: ", ") },
                set: { g.wrappedValue.actions = $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }),
                prompt: Text("opened, synchronize, any when empty"))
                .textFieldStyle(.roundedBorder).multilineTextAlignment(.leading).frame(width: 340)
        }
    }
}
#endif
