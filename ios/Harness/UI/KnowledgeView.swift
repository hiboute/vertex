import SwiftUI

/// The Knowledge page as a native screen (web: project-memory, "Knowledge"): a project's
/// memories to review, accept, pin, correct or remove, a new memory, the project brief, and
/// the settings that decide how memories come and stay (proposals from chats, recheck delay).
struct KnowledgeView: View {
    /// The project to open on; nil picks the first one.
    var projectId: String? = nil
    /// Told of the project each time the page reads it, so a page that opened this one
    /// keeps the project's current revision after a settings change here.
    var onProject: ((HarnessProject) -> Void)? = nil

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var state = KnowledgeState()
    @State private var picked: String?
    @State private var loaded = false
    @State private var filter: KnowledgeState.Filter = .all
    @State private var query = ""
    @State private var busy = false
    @State private var error: String?
    @State private var editing: MemoryEdit?
    @State private var showBrief = false
    @State private var notice: String?
    @State private var askVaultId = false
    @State private var vaultIdDraft = ""

    struct MemoryEdit: Identifiable { var id = UUID(); var memory: ProjectMemory? }

    /// True while another project is chosen but its memories are not read yet: nothing
    /// may be written then, or it would land on the project still shown.
    private var switching: Bool { picked != nil && state.project != nil && state.project?.id != picked }

    private var shown: [ProjectMemory] { KnowledgeState.filtered(state.memories, filter: filter, query: query) }

    var body: some View {
        NavigationStack {
            List {
                if loaded && state.projects.isEmpty {
                    EmptyState("No project yet", systemImage: "brain",
                                           description: Text("Make a project in Projects: what you decide in its chats is kept here."))
                        .listRowBackground(Color.clear)
                } else {
                    header
                    if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                    if let notice {
                        Section { Label(notice, systemImage: "checkmark.circle").font(Typo.footnote).foregroundStyle(Theme.success) }
                    }
                    Section {
                        #if os(macOS)
                        Segmented(options: KnowledgeState.Filter.allCases.map { f in
                            (f.rawValue, f == .review ? "\(f.rawValue) (\(state.memories.filter(\.needsReview).count))" : f.rawValue)
                        }, selection: Binding(get: { filter.rawValue }, set: { filter = KnowledgeState.Filter(rawValue: $0) ?? .all }))
                        #else
                        Picker("Show", selection: $filter) {
                            ForEach(KnowledgeState.Filter.allCases) { f in
                                Text(f == .review ? "\(f.rawValue) (\(state.memories.filter(\.needsReview).count))" : f.rawValue).tag(f)
                            }
                        }
                        .pickerStyle(.segmented)
                        .listRowBackground(Color.clear)
                        #endif
                        if shown.isEmpty && loaded {
                            Text(query.isEmpty && filter == .all
                                 ? "Record a decision, constraint, procedure, question or lesson, with its source."
                                 : "No memories match.")
                                .font(Typo.callout).foregroundStyle(Theme.tertiary)
                        }
                        if switching { ProgressView() }
                        ForEach(switching ? [] : shown) { m in
                            NavigationLink {
                                MemoryDetailView(memory: m, act: act, edit: { editing = MemoryEdit(memory: m) })
                            } label: { MemoryRow(memory: m) }
                            .swipeActions(edge: .leading) {
                                if m.status == "proposed" {
                                    Button("Accept", systemImage: "checkmark") { Task { await act(["action": "memory.accept", "id": .string(m.id), "revision": .number(Double(m.revision))]) } }
                                        .tint(Theme.brand)
                                }
                                Button(m.pinned ? "Unpin" : "Pin", systemImage: m.pinned ? "pin.slash" : "pin") {
                                    Task { await act(["action": "memory.pin", "id": .string(m.id), "revision": .number(Double(m.revision)), "pinned": .bool(!m.pinned)]) }
                                }
                            }
                        }
                    } header: { Text("Memories") }
                    settings
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            #if os(macOS)
            .macPageForm()
            .macPageHeader("Knowledge", search: $query, prompt: "Search memories", onlyInPage: true) {
                Button { editing = MemoryEdit(memory: nil) } label: { Label("Add memory", systemImage: "plus") }
                    .buttonStyle(.dsPrimary).disabled(state.project == nil || busy || switching)
                    .accessibilityIdentifier("knowledge.add")
            }
            #else
            .pageSearchable(text: $query, prompt: "Search memories")
            #endif
            .navigationTitle("Knowledge")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                // A project's knowledge is a sheet (Done); the menu's own Knowledge is a page (none).
                if projectId == nil {
                    DoneToolbarItem(placement: .cancellationAction)
                } else {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                }
            }
            .pageActions(refresh: { await load() }) {
                Button { editing = MemoryEdit(memory: nil) } label: { Image(systemName: "plus") }
                    .disabled(state.project == nil || busy || switching)
                    .accessibilityLabel("Add memory")
                    .accessibilityIdentifier("knowledge.add")
            }
            .refreshable { await load() }
            .task(id: picked) { await load() }
            .sheet(item: $editing) { e in
                MemoryEditorSheet(memory: e.memory) { body in await attempt(body) }
                    .dsSheet()
            }
            .sheet(isPresented: $showBrief) {
                NavigationStack {
                    ScrollView {
                        Text(LocalizedStringKey(state.briefMarkdown.isEmpty ? "No recorded items." : state.briefMarkdown))
                            .font(Typo.body).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(Space.l)
                    }
                    .background(Theme.bg)
                    .navigationTitle("Project brief")
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { showBrief = false } }
                        ToolbarItem(placement: .primaryAction) { ShareLink(item: state.briefMarkdown) }
                    }
                }
                .dsSheet()
            }
        }
    }

    @ViewBuilder private var header: some View {
        Section {
            if state.projects.count > 1 {
                Picker("Project", selection: Binding(get: { picked ?? state.project?.id ?? "" }, set: { picked = $0 })) {
                    ForEach(state.projects) { p in Text(p.name).tag(p.id) }
                }
                .accessibilityIdentifier("knowledge.project")
            } else if let p = state.project {
                LabeledContent("Project", value: p.name)
            }
            Button { showBrief = true } label: { Label("Project brief", systemImage: "doc.richtext") }
                .disabled(state.project == nil)
            #if os(iOS)
            if state.project != nil && !switching {
                NavigationLink {
                    KnowledgeEvidenceList(state: state, act: attempt)
                } label: {
                    LabeledContent { Text("\(state.artifacts.count)") } label: { Label("Evidence", systemImage: "archivebox") }
                }
                .accessibilityIdentifier("knowledge.evidence")
                NavigationLink {
                    KnowledgeTransferView(state: state, reload: load)
                } label: { Label("Import and export", systemImage: "arrow.up.arrow.down") }
                .accessibilityIdentifier("knowledge.transfer")
            }
            #endif
        } footer: {
            Text("Accepted memories are given to the project's chats when relevant; pinned ones always.")
        }
    }

    @ViewBuilder private var settings: some View {
        Section {
            if let proposing = state.proposing {
                Toggle("Propose memories from finished chats", isOn: Binding(get: { proposing }, set: { on in
                    Task { await act(["action": "propose.set", "enabled": .bool(on)]) }
                }))
                .disabled(busy)
            }
            if let p = state.project {
                Picker("Ask if still true after", selection: Binding(get: { state.staleAfterDays }, set: { days in
                    Task { await act(["action": "project.update", "projectId": .string(p.id), "revision": .number(Double(p.revision)), "staleAfterDays": .number(Double(days))]) }
                })) {
                    ForEach(Array(Set([30, 60, 90, 180, 365, state.staleAfterDays])).filter { $0 > 0 }.sorted(), id: \.self) { Text("\($0) days").tag($0) }
                    Text("Never").tag(0)
                }
                .disabled(busy || switching)
            }
            if state.vaultConnected == true {
                Button {
                    Task { await sendToVault() }
                } label: {
                    LabeledContent("Send to the Obsidian vault", value: state.vaultWaiting == 0 ? "Up to date" : "\(state.vaultWaiting) waiting")
                }
                .disabled(busy || state.vaultWaiting == 0)
                .accessibilityIdentifier("knowledge.vault.send")
                Button {
                    vaultIdDraft = state.vaultId
                    askVaultId = true
                } label: {
                    LabeledContent("Vault", value: state.vaultId.isEmpty ? "Not set" : state.vaultId)
                }
                .disabled(busy)
                .accessibilityIdentifier("knowledge.vault.id")
            } else if state.vaultConnected == false {
                Text("Obsidian vault: not connected. Add the Obsidian connector in Settings, Connectors, to send what you accept here to your vault.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        } header: {
            Text("Settings")
        } footer: {
            VStack(alignment: .leading, spacing: Space.xs) {
                if let _ = state.proposing {
                    Text("A chat quiet for \(state.proposingIdleMinutes) minutes is read once in the background; what was decided is proposed here, never accepted without you.")
                }
                if state.vaultConnected == true {
                    Text("Sending writes one new note in inbox/ with what was accepted since the last one and the project brief; no note there is changed."
                         + (state.vaultConnector.isEmpty ? "" : " Through the \(state.vaultConnector) connector.")
                         + (state.vaultLastPath.isEmpty ? "" : " Last note: \(state.vaultLastPath)."))
                }
            }
        }
        .alert("Vault", isPresented: $askVaultId) {
            TextField("Vault id", text: $vaultIdDraft)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let id = vaultIdDraft.trimmingCharacters(in: .whitespaces)
                guard !id.isEmpty else { return }
                Task { await act(["action": "vault.set", "vaultId": .string(id)]) }
            }
        } message: { Text("The vault the notes are written to, as the Obsidian connector names it.") }
    }

    /// Sends what was accepted to the vault, and says where the note went.
    private func sendToVault() async {
        if switching { return }
        busy = true
        defer { busy = false }
        notice = nil
        var input: [String: JSONValue] = ["action": "vault.send"]
        if let id = state.project?.id { input["projectId"] = .string(id) }
        do {
            let out = try await Knowledge.act(store.rpc, input)
            error = nil
            #if DEBUG
            if Demo.isOn { notice = "Sent to the vault: inbox/\(state.project?.name ?? "Project") update.md"; return }
            #endif
            notice = out["sent"]?["path"]?.string.map { "Sent to the vault: \($0)" } ?? "Sent to the vault."
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func load() async {
        do {
            let next = try await Knowledge.state(store.rpc, projectId: picked ?? projectId)
            if picked == nil, projectId == nil, next.project == nil, let first = next.projects.first {
                picked = first.id
                return
            }
            state = next
            if picked == nil { picked = next.project?.id }
            if let p = next.project { onProject?(p) }
            error = nil
        } catch HarnessError.remote(let code, let message) where code == "http-404" {
            FeatureAvailability.shared.note(HarnessError.remote(code: code, message: message), for: .projects)
            error = "Update the server to get project knowledge."
        } catch {
            self.error = error.localizedDescription
            // The other project could not be read: go back to the one shown.
            if let shownId = state.project?.id, picked != shownId { picked = shownId }
        }
        loaded = true
    }

    /// Runs one act on the current project, then reads the page again. False when it failed.
    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> Bool {
        await attempt(body) == nil
    }

    /// Like act, but gives back why it failed (nil when it worked), for the editor to show.
    private func attempt(_ body: [String: JSONValue]) async -> String? {
        if switching { return "The project is still loading. Try again in a moment." }
        busy = true
        defer { busy = false }
        var input = body
        if input["projectId"] == nil, let id = state.project?.id { input["projectId"] = .string(id) }
        do {
            try await Knowledge.act(store.rpc, input)
            error = nil
            await load()
            return nil
        } catch {
            self.error = error.localizedDescription
            return error.localizedDescription
        }
    }
}

struct MemoryRow: View {
    var memory: ProjectMemory
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: Space.xs) {
                if memory.pinned { Image(systemName: "pin.fill").font(Typo.caption).foregroundStyle(Theme.brand) }
                Text(memory.title).font(Typo.body).lineLimit(2)
            }
            Text(memory.text).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
            HStack(spacing: Space.xs) {
                Text(memory.kind.capitalized)
                Text("·")
                Text(memory.statusLabel).foregroundStyle(memory.needsReview ? Theme.warnText : Theme.tertiary)
            }
            .font(Typo.caption).foregroundStyle(Theme.tertiary)
        }
        .padding(.vertical, 2)
        .accessibilityIdentifier("knowledge.memory.\(memory.title)")
    }
}

struct MemoryDetailView: View {
    var memory: ProjectMemory
    var act: ([String: JSONValue]) async -> Bool
    var edit: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var confirmRemove = false
    @State private var working = false

    private var ref: [String: JSONValue] { ["id": .string(memory.id), "revision": .number(Double(memory.revision))] }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: Space.s) {
                    Text(memory.title).font(Typo.xl)
                    Text(memory.text).font(Typo.body).textSelection(.enabled)
                }
                .padding(.vertical, Space.xs)
            }
            Section {
                LabeledContent("Kind", value: memory.kind.capitalized)
                LabeledContent("Status", value: memory.statusLabel)
                LabeledContent("Source", value: "\(memory.sourceType): \(memory.sourceValue)")
                if let d = memory.verifiedAt { LabeledContent("Verified", value: d.formatted(date: .abbreviated, time: .shortened)) }
                if let d = memory.expiresAt { LabeledContent("Recheck", value: d.formatted(date: .abbreviated, time: .omitted)) }
            } footer: {
                if memory.stale {
                    Text(memory.staleReasons.joined(separator: "; ") + (memory.blocked
                        ? ". Chats do not get it until it is confirmed."
                        : ". Chats still get it, marked as possibly out of date. Is it still true?"))
                }
            }
            Section {
                if memory.status == "proposed" {
                    Button("Accept", systemImage: "checkmark.circle") { run(["action": "memory.accept"]) }
                } else {
                    Button(memory.stale ? "Still true" : "Reverify", systemImage: "checkmark.seal") {
                        var b: [String: JSONValue] = ["action": "memory.verify"]
                        if let e = memory.expiresAt, e <= .now { b["expiresAt"] = .null }
                        run(b)
                    }
                }
                Button(memory.pinned ? "Unpin" : "Pin", systemImage: memory.pinned ? "pin.slash" : "pin") {
                    run(["action": "memory.pin", "pinned": .bool(!memory.pinned)])
                }
                Button(memory.stale ? "Edit" : "Correct", systemImage: "pencil", action: edit)
                Button("Remove", systemImage: "trash", role: .destructive) { confirmRemove = true }
            }
            .disabled(working)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        #if os(macOS)
        .macPageForm()
        .macBackHeader("Knowledge", memory.kind.capitalized)
        #endif
        .navigationTitle(memory.kind.capitalized)
        .confirmationDialog("Remove this memory?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { run(["action": "memory.remove"]) }
        }
    }

    private func run(_ body: [String: JSONValue]) {
        working = true
        Task {
            let ok = await act(ref.merging(body) { _, new in new })
            working = false
            if ok { dismiss() }
        }
    }
}

/// A new memory, or a correction (which goes back to review).
struct MemoryEditorSheet: View {
    var memory: ProjectMemory?
    /// Saves; gives back why it failed, nil when it worked.
    var save: ([String: JSONValue]) async -> String?

    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var text = ""
    @State private var kind = "decision"
    @State private var sourceType = "note"
    @State private var sourceValue = ""
    @State private var recheck = false
    @State private var expiresAt = Date().addingTimeInterval(90 * 86400)
    @State private var propose = true
    @State private var saving = false
    @State private var failure: String?

    private var valid: Bool {
        !title.trimmingCharacters(in: .whitespaces).isEmpty && title.count <= 160 && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !sourceValue.trimmingCharacters(in: .whitespaces).isEmpty && text.count <= 8000
    }

    var body: some View {
        NavigationStack {
            Form {
                if let failure {
                    Section { Text(failure).font(Typo.footnote).foregroundStyle(Theme.danger).accessibilityIdentifier("memory.error") }
                }
                Section("Title") { TextField("Deployments follow main", text: $title).accessibilityIdentifier("memory.title") }
                Section("Memory") {
                    TextField("The specific fact and enough context to apply it", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .accessibilityIdentifier("memory.text")
                    Picker("Kind", selection: $kind) { ForEach(ProjectMemory.kinds, id: \.self) { Text($0.capitalized).tag($0) } }
                }
                Section {
                    Picker("Type", selection: $sourceType) {
                        ForEach(ProjectMemory.sourceTypes, id: \.self) { Text($0 == "vault" ? "Vault note" : $0 == "url" ? "URL" : $0.capitalized).tag($0) }
                    }
                    TextField(sourceType == "file" ? "README.md" : sourceType == "url" ? "https://…" : "Where this was established", text: $sourceValue)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .accessibilityIdentifier("memory.source")
                } header: { Text("Source") }
                Section {
                    Toggle("Recheck on a date", isOn: $recheck)
                    if recheck { DatePicker("Recheck after", selection: $expiresAt, in: Date()..., displayedComponents: .date) }
                    if memory == nil { Toggle("Propose for review before chats use it", isOn: $propose) }
                } footer: {
                    if memory != nil { Text("A correction goes back to review: the previous verification no longer applies.") }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(memory == nil ? "New memory" : "Correct memory")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Save") { Task { await submit() } }.disabled(!valid).accessibilityIdentifier("memory.save")
                    }
                }
            }
            .onAppear {
                guard let m = memory else { return }
                title = m.title; text = m.text; kind = m.kind; sourceType = m.sourceType; sourceValue = m.sourceValue
                if let e = m.expiresAt { recheck = true; expiresAt = e }
            }
        }
    }

    private func submit() async {
        saving = true
        defer { saving = false }
        let body = Knowledge.memoryBody(title: title.trimmingCharacters(in: .whitespaces), text: text, kind: kind,
                                        sourceType: sourceType, sourceValue: sourceValue.trimmingCharacters(in: .whitespaces),
                                        expiresAt: recheck ? expiresAt : nil)
        var input: [String: JSONValue] = ["memory": body]
        if let m = memory {
            input["memory"] = Knowledge.keepTracking(body, from: m.raw)
            input["action"] = "memory.correct"; input["id"] = .string(m.id); input["revision"] = .number(Double(m.revision))
        } else {
            input["action"] = .string(propose ? "memory.propose" : "memory.create")
        }
        failure = nil
        if let why = await save(input) { failure = why } else { dismiss() }
    }
}
