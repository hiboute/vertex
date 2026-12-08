import SwiftUI
import UniformTypeIdentifiers

/// A project's settings, natively on the iPhone, the iPad and the Mac, as Claude's project
/// settings: General, Memory, Environment, Usage and Advanced. On the iPhone a list of the five
/// opens each page; on the iPad and the Mac the five stay on the left of the page, as the
/// Claude desktop dialog. The data is `ProjectSettingsAPI` (Core/ProjectSettings.swift).
enum ProjectSettingsTab: String, CaseIterable, Identifiable, Hashable {
    case general, memory, environment, usage, advanced
    var id: String { rawValue }

    var title: String {
        switch self {
        case .general: "General"
        case .memory: "Memory"
        case .environment: "Environment"
        case .usage: "Usage"
        case .advanced: "Advanced"
        }
    }

    var icon: String {
        switch self {
        case .general: "gearshape"
        case .memory: "brain"
        case .environment: "cloud"
        case .usage: "chart.bar"
        case .advanced: "slider.horizontal.3"
        }
    }
}

/// What the settings pages share: the project's settings, its threads, environments and Macs.
@MainActor
@Observable
final class ProjectSettingsModel {
    let projectId: String
    var state: ProjectSettingsState?
    var loadError: String?
    var threads: [ProjectThread] = []
    var coordinatorId: String?
    var environments: [HarnessEnvironment] = []
    var devices: [HarnessDevice] = []
    /// The project as last saved, for the page that opened the settings.
    var changed: ((HarnessProject?) -> Void)?

    init(projectId: String) { self.projectId = projectId }

    func load(_ store: HarnessStore) async {
        do {
            state = try await ProjectSettingsAPI.state(store.rpc, projectId: projectId)
            loadError = nil
        } catch {
            if state == nil { loadError = error.localizedDescription }
        }
        if let page = try? await ProjectThreads.project(store.rpc, projectId: projectId) {
            threads = page.threads
            coordinatorId = page.coordinatorId
        }
    }

    func loadPlaces(_ store: HarnessStore) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        guard FeatureAvailability.shared.offers(.runners) else { environments = []; devices = []; return }
        environments = (try? await HarnessEnvironments.list(store.rpc)) ?? environments
        devices = (try? await HarnessEnvironments.devices(store.rpc)) ?? devices
    }

    /// Saves project details (project-memory's project.update).
    func saveProject(_ store: HarnessStore, _ fields: [String: JSONValue]) async throws {
        guard let p = state?.project else { return }
        if let saved = try await Projects.update(store.rpc, project: p, fields) {
            state?.project = saved
            changed?(saved)
        } else {
            await load(store)
        }
    }

    func archive(_ store: HarnessStore, _ archived: Bool) async throws {
        if let saved = try await Projects.archive(store.rpc, projectId: projectId, archived: archived) {
            state?.project = saved
            changed?(saved)
        } else {
            state?.project.archivedAt = archived ? .now : nil
        }
    }

    func saveSettings(_ store: HarnessStore, _ fields: [String: JSONValue]) async throws {
        state?.settings = try await ProjectSettingsAPI.update(store.rpc, projectId: projectId, fields)
    }

    /// The project chat's session, made the first time (the memory box writes to it).
    func coordinator(_ store: HarnessStore) async throws -> String {
        if let coordinatorId { return coordinatorId }
        let id = try await ProjectThreads.ensureCoordinator(store.rpc, projectId: projectId)
        coordinatorId = id
        return id
    }
}

struct ProjectSettingsView: View {
    var start: ProjectSettingsTab
    @State private var model: ProjectSettingsModel
    @State private var tab: ProjectSettingsTab

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    /// `changed` gets the project as saved, or nil once it is deleted.
    init(projectId: String, start: ProjectSettingsTab = .general, changed: @escaping (HarnessProject?) -> Void = { _ in }) {
        self.start = start
        let m = ProjectSettingsModel(projectId: projectId)
        m.changed = changed
        _model = State(initialValue: m)
        _tab = State(initialValue: start)
    }

    var body: some View {
        // The width decides, not the size class: an iPad sheet can be narrow or wide.
        GeometryReader { g in
            if g.size.width < 640 { phone } else { wide }
        }
        .background(Theme.bg)
        .environment(model)
        .task { await model.load(store) }
        .task { await model.loadPlaces(store) }
    }

    // MARK: iPhone: the five as a list, each opens its page

    private var phone: some View {
        NavigationStack {
            List {
                if let p = model.state?.project {
                    HStack(spacing: Space.m) {
                        ProjectTile(project: p, size: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                            if p.archivedAt != nil { Text("Archived").font(Typo.footnote).foregroundStyle(Theme.tertiary) }
                        }
                    }
                    .listRowBackground(Color.clear)
                }
                Section {
                    ForEach(ProjectSettingsTab.allCases) { t in
                        NavigationLink(value: t) {
                            Label(t.title, systemImage: t.icon).foregroundStyle(Theme.ink)
                        }
                        .accessibilityIdentifier("projectSettings.tab.\(t.rawValue)")
                    }
                }
            }
            .navigationDestination(for: ProjectSettingsTab.self) { t in
                page(t).navigationTitle(t.title)
                    #if os(iOS)
                    .navigationBarTitleDisplayMode(.inline)
                    #endif
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Project settings")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .overlay { loadingOverlay }
        }
    }

    // MARK: iPad and Mac: the five on the left, the page on the right

    private var wide: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Project settings").font(Typo.title).foregroundStyle(Theme.ink)
                    .padding(.horizontal, Space.m).padding(.bottom, Space.m)
                ForEach(ProjectSettingsTab.allCases) { t in
                    Button { tab = t } label: {
                        Label(t.title, systemImage: t.icon)
                            .font(Typo.callout)
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                            .background(tab == t ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 8))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("projectSettings.tab.\(t.rawValue)")
                    .accessibilityAddTraits(tab == t ? .isSelected : [])
                }
                Spacer()
            }
            .padding(Space.l)
            .frame(width: 210)
            .background(Theme.sunken.opacity(0.5))
            Rectangle().fill(Theme.hairline).frame(width: 1)
            NavigationStack {
                page(tab)
                    .navigationTitle(tab.title)
                    #if os(iOS)
                    .navigationBarTitleDisplayMode(.inline)
                    #endif
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            }
            .id(tab)
            .overlay { loadingOverlay }
        }
        #if os(macOS)
        .frame(minWidth: 860, minHeight: 620)
        #endif
    }

    @ViewBuilder private var loadingOverlay: some View {
        if model.state == nil {
            if let e = model.loadError {
                ContentUnavailableView {
                    Label("Settings did not open", systemImage: "exclamationmark.triangle")
                } description: { Text(e) } actions: {
                    Button("Try again") { Task { await model.load(store) } }
                }
                .background(Theme.bg)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.bg)
            }
        }
    }

    @ViewBuilder private func page(_ t: ProjectSettingsTab) -> some View {
        if model.state != nil {
            switch t {
            case .general: ProjectGeneralPage(close: { dismiss() })
            case .memory: ProjectMemoryPage()
            case .environment: ProjectEnvironmentPage()
            case .usage: ProjectUsagePage()
            case .advanced: ProjectAdvancedPage(close: { dismiss() })
            }
        } else {
            Color.clear
        }
    }
}

// MARK: - Small parts

/// A text saved with its own Save button once changed, with the count Claude shows under it.
private struct SavedTextField: View {
    var placeholder: String
    var value: String
    var max: Int
    var lines: ClosedRange<Int> = 3...10
    var identifier: String
    var save: (String) async throws -> Void

    @State private var text = ""
    @State private var saving = false
    @State private var error: String?
    @State private var saved = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            TextField(placeholder, text: $text, axis: .vertical)
                .lineLimit(lines)
                .accessibilityIdentifier(identifier)
                .onChange(of: text) { _, v in if v.count > max { text = String(v.prefix(max)) } }
            HStack(spacing: Space.s) {
                Text("\(text.count.formatted())/\(max.formatted())").font(Typo.caption).foregroundStyle(Theme.tertiary)
                if saved { Text("Saved").font(Typo.caption).foregroundStyle(Theme.success) }
                if let error { Text(error).font(Typo.caption).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                if text != value {
                    Button("Revert") { text = value }.font(Typo.callout).buttonStyle(.borderless)
                    if saving { ProgressView().controlSize(.small) } else {
                        Button("Save") { Task { await run() } }
                            .font(Typo.calloutStrong).buttonStyle(.borderless)
                            .accessibilityIdentifier(identifier + ".save")
                    }
                }
            }
        }
        .onAppear { text = value }
        .onChange(of: value) { _, v in text = v }
    }

    private func run() async {
        saving = true; error = nil
        do { try await save(text); saved = true; try? await Task.sleep(for: .seconds(2)); saved = false }
        catch { self.error = error.localizedDescription }
        saving = false
    }
}

/// A model menu: the models, then the efforts of the one shown, then Use default.
private struct SettingsModelMenu: View {
    var state: ProjectSettingsState
    var pick: ModelRef?
    var effort: String?
    var withEffort = false
    var identifier: String
    var onPick: (ModelRef?, String?) -> Void

    var body: some View {
        let shown = state.shown(pick)
        Menu {
            Section("Model") {
                ForEach(state.models) { m in
                    Button {
                        onPick(m.ref, m.efforts.contains(effort ?? "") ? effort : nil)
                    } label: {
                        if (pick ?? state.defaultModel) == m.ref { Label("\(m.name) · \(m.providerName)", systemImage: "checkmark") }
                        else { Text("\(m.name) · \(m.providerName)") }
                    }
                }
            }
            if withEffort, !shown.efforts.isEmpty {
                Section("Effort") {
                    Button { onPick(pick, nil) } label: {
                        if effort == nil { Label("Default", systemImage: "checkmark") } else { Text("Default") }
                    }
                    ForEach(shown.efforts, id: \.self) { e in
                        Button { onPick(pick ?? state.defaultModel, e) } label: {
                            if effort == e { Label(ProjectSettingsText.capitalized(e), systemImage: "checkmark") }
                            else { Text(ProjectSettingsText.capitalized(e)) }
                        }
                    }
                }
            }
            if pick != nil || effort != nil {
                Divider()
                Button("Use default") { onPick(nil, nil) }
            }
        } label: {
            HStack(spacing: 6) {
                Text(shown.name).foregroundStyle(Theme.ink)
                if withEffort, let effort { Text(ProjectSettingsText.capitalized(effort)).foregroundStyle(Theme.tertiary) }
                Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(Theme.tertiary)
            }
            .font(Typo.callout)
        }
        #if os(macOS)
        .menuStyle(.borderlessButton).fixedSize()
        #endif
        .accessibilityIdentifier(identifier)
    }
}

private struct ErrorRow: View {
    var text: String?
    var body: some View {
        if let text {
            Section { Text(text).font(Typo.footnote).foregroundStyle(Theme.danger) }
        }
    }
}

private struct Badge: View {
    var text: String
    var amber = true
    var body: some View {
        Text(text).font(Typo.captionStrong)
            .foregroundStyle(amber ? Theme.warnText : Theme.secondary)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(amber ? Theme.warnTint : Theme.sunken, in: Capsule())
    }
}

private extension View {
    /// The look of every settings page: grouped, on the app's background.
    func settingsPage() -> some View {
        self.formStyle(.grouped).scrollContentBackground(.hidden).background(Theme.bg)
    }
}

// MARK: - General

private struct ProjectGeneralPage: View {
    var close: () -> Void
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var name = ""
    @State private var icon = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        if let s = model.state {
            Form {
                Section("Name and icon") {
                    HStack(spacing: Space.m) {
                        TextField("", text: $icon)
                            .multilineTextAlignment(.center)
                            .frame(width: 44)
                            .onChange(of: icon) { _, v in if v.count > 1, let last = v.last { icon = String(last) } }
                            .accessibilityLabel("Icon")
                        TextField("Project name", text: $name)
                            .accessibilityIdentifier("projectSettings.name")
                            .onSubmit { saveName() }
                        if name != s.project.name || icon != s.project.icon {
                            Button("Save") { saveName() }.buttonStyle(.borderless).font(Typo.calloutStrong)
                                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                }
                Section("What do you want to work on?") {
                    SavedTextField(placeholder: "Redesign onboarding so more new users finish setup", value: s.project.description,
                                   max: 8000, identifier: "projectSettings.description") { v in
                        try await model.saveProject(store, ["description": .string(v)])
                    }
                }
                Section {
                    LabeledContent {
                        SettingsModelMenu(state: s, pick: s.settings.coordinatorModel, identifier: "projectSettings.coordinatorModel") { m, _ in
                            act { try await model.saveSettings(store, ["coordinatorModel": m?.json ?? .null]) }
                        }
                    } label: { Text("Coordinator") }
                    LabeledContent {
                        SettingsModelMenu(state: s, pick: s.settings.threadModel, effort: s.settings.threadEffort, withEffort: true,
                                  identifier: "projectSettings.threadModel") { m, e in
                            act { try await model.saveSettings(store, ["threadModel": m?.json ?? .null, "threadEffort": e.map(JSONValue.string) ?? .null]) }
                        }
                    } label: { Text("Threads") }
                } header: { Text("Models") } footer: {
                    Text("New threads use the threads model. A coordinator change applies to a new project chat: Restart the coordinator in Advanced.")
                }
                Section {
                    Toggle("Continue threads automatically when usage limits reset", isOn: Binding(
                        get: { s.settings.continueOnReset },
                        set: { v in act { try await model.saveSettings(store, ["continueOnReset": .bool(v)]) } }))
                    Button {
                        act { try await model.archive(store, s.project.archivedAt == nil) }
                    } label: {
                        Label(s.project.archivedAt == nil ? "Archive project" : "Unarchive project", systemImage: "archivebox")
                    }
                    .accessibilityIdentifier("projectSettings.archive")
                } footer: {
                    if s.project.archivedAt != nil { Text("Archived: it is out of the project list and the side menu.") }
                }
                ErrorRow(text: error)
            }
            .settingsPage()
            .disabled(busy)
            .onAppear { name = s.project.name; icon = s.project.icon }
        }
    }

    private func saveName() {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        act { try await model.saveProject(store, ["name": .string(n), "icon": .string(icon)]) }
    }

    private func act(_ fn: @escaping () async throws -> Void) {
        Task {
            busy = true; error = nil
            do { try await fn() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

// MARK: - Memory

/// "Tell the coordinator what to change or remove": sent to the project chat.
private struct MemoryAskBar: View {
    @Binding var text: String
    var placeholder: String
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var sending = false
    @State private var note: String?
    @FocusState private var focused: Bool
    var focus: Binding<Bool>?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let note { Text(note).font(Typo.caption).foregroundStyle(Theme.secondary).padding(.horizontal, Space.s) }
            HStack(spacing: Space.s) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .lineLimit(1...4)
                    .focused($focused)
                    .accessibilityIdentifier("projectSettings.memoryAsk")
                Button { Task { await send() } } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.onAccent)
                        .frame(width: 30, height: 30)
                        .background(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Theme.caption : Theme.accent, in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Send")
            }
            .padding(.leading, Space.m).padding(.trailing, Space.s).padding(.vertical, Space.s)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(Theme.hairline, lineWidth: 1))
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s)
        .background(Theme.bg)
        .onChange(of: focus?.wrappedValue ?? false) { _, v in if v { focused = true; focus?.wrappedValue = false } }
    }

    private func send() async {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        sending = true; defer { sending = false }
        do {
            let id = try await model.coordinator(store)
            try await ProjectSettingsAPI.askMemory(store.rpc, projectId: model.projectId, coordinatorId: id, text: t)
            text = ""
            note = "Sent to the project chat. It proposes the changes there for you to accept."
        } catch { note = error.localizedDescription }
    }
}

private struct ProjectMemoryPage: View {
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var ask = ""
    @State private var importing = false
    @State private var exported: URL?
    @State private var busy = false
    @State private var note: String?
    @State private var error: String?

    var body: some View {
        if let s = model.state {
            Form {
                Section {
                    SavedTextField(placeholder: "Think step by step and show reasoning for complex problems. Use specific examples.",
                                   value: s.project.instructions, max: 16_000, lines: 4...14,
                                   identifier: "projectSettings.instructions") { v in
                        try await model.saveProject(store, ["instructions": .string(v)])
                    }
                } header: { Text("Project instructions") } footer: {
                    Text("Instructions and rules you write that every new thread reads and follows.")
                }
                Section {
                    HStack(spacing: Space.s) {
                        Menu {
                            Button("Markdown (MEMORY.md and notes)") { export(json: false) }
                            Button("Harness package (JSON)") { export(json: true) }
                        } label: { Label("Export", systemImage: "square.and.arrow.down") }
                        #if os(macOS)
                        .menuStyle(.borderlessButton).fixedSize()
                        #endif
                        .accessibilityIdentifier("projectSettings.memoryExport")
                        Spacer()
                        Button { importing = true } label: { Label("Import", systemImage: "square.and.arrow.up.on.square") }
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("projectSettings.memoryImport")
                    }
                    .disabled(busy)
                    if let exported {
                        ShareLink(item: exported) { Label("Share \(exported.lastPathComponent)", systemImage: "square.and.arrow.up") }
                    }
                    if busy { ProgressView() }
                    if let note { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                } header: { Text("Auto memory") } footer: {
                    Text("Notes the coordinator and threads write as they work in this project.")
                }
                Section("Read every thread") {
                    NavigationLink {
                        MemoryDocPage(noteId: nil, ask: $ask)
                    } label: {
                        HStack {
                            Text("MEMORY.md").foregroundStyle(Theme.ink)
                            Spacer()
                            if s.memory.overLimit { Badge(text: "Over limit") }
                            else { Text(ProjectSettingsText.plural(s.memory.pinned.count, "note", "notes")).foregroundStyle(Theme.tertiary) }
                        }
                        .font(Typo.callout)
                    }
                    .accessibilityIdentifier("projectSettings.memoryIndex")
                }
                Section("Memory files") {
                    if s.memory.files.isEmpty {
                        Text("No memory yet. The coordinator and the threads propose notes as they work; you can also import them.")
                            .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                    }
                    ForEach(s.memory.files) { m in
                        NavigationLink {
                            MemoryDocPage(noteId: m.id, ask: $ask)
                        } label: {
                            HStack(spacing: Space.s) {
                                Text(m.fileName).foregroundStyle(Theme.ink).lineLimit(1)
                                Spacer(minLength: Space.s)
                                if m.status == "proposed" { Badge(text: "Needs review") } else if m.stale { Badge(text: "Check it") }
                                Text(ProjectSettingsText.updated(m.updatedAt).replacingOccurrences(of: "Updated ", with: ""))
                                    .foregroundStyle(Theme.tertiary).lineLimit(1)
                            }
                            .font(Typo.callout)
                        }
                    }
                }
                ErrorRow(text: error)
            }
            .settingsPage()
            .safeAreaInset(edge: .bottom) { MemoryAskBar(text: $ask, placeholder: "Tell the coordinator what to change or remove") }
            .fileImporter(isPresented: $importing, allowedContentTypes: Self.importTypes, allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                Task { await importFiles(urls) }
            }
        }
    }

    static var importTypes: [UTType] {
        [.plainText, .json, UTType(filenameExtension: "md") ?? .plainText, UTType(filenameExtension: "markdown") ?? .plainText]
    }

    private func export(json: Bool) {
        guard let p = model.state?.project else { return }
        Task {
            busy = true; error = nil; defer { busy = false }
            do { exported = try await ProjectSettingsAPI.export(store.rpc, project: p, json: json) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func importFiles(_ urls: [URL]) async {
        busy = true; error = nil; note = nil
        defer { busy = false }
        var imported = 0, pinned = 0, review = 0
        var failed: [String] = []
        for url in urls.prefix(50) {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let text = try String(contentsOf: url, encoding: .utf8)
                let r = try await ProjectSettingsAPI.importMemory(store.rpc, projectId: model.projectId, filename: url.lastPathComponent, text: text)
                imported += r.imported; pinned += r.pinned
                if r.review { review += r.imported }
                failed += r.failed
            } catch {
                failed.append("\(url.lastPathComponent): \(error.localizedDescription)")
            }
        }
        await model.load(store)
        var line = "Imported \(ProjectSettingsText.plural(imported, "note", "notes"))"
        if pinned > 0 { line += ", \(pinned) read by every thread" }
        if review > 0 { line += "; \(review) wait for your review in Knowledge" }
        note = line + "."
        if !failed.isEmpty { error = failed.prefix(10).joined(separator: "\n") }
    }
}

/// MEMORY.md (the notes every thread reads) or one memory file, as Claude's memory file page:
/// its name, when it changed, the size bar, the text, and the warning when it is over its limit.
private struct MemoryDocPage: View {
    /// nil: MEMORY.md.
    var noteId: String?
    @Binding var ask: String
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error: String?
    @State private var focusAsk = false
    @State private var confirmRemove = false

    static let draft = "MEMORY.md is over its limit. Keep in it only what every thread needs; move logs, finished work and details a thread rarely needs into separate memories that are not read by every thread."

    var body: some View {
        if let s = model.state {
            let note = noteId.flatMap { s.memory.note($0) }
            let chars = note?.text.count ?? s.memory.characters
            let limit = note == nil ? s.memory.charLimit : 8000
            let over = note == nil && s.memory.overLimit
            ScrollView {
                VStack(alignment: .leading, spacing: Space.l) {
                    VStack(alignment: .leading, spacing: Space.s) {
                        Text(note?.fileName ?? "MEMORY.md").font(Typo.title).foregroundStyle(Theme.ink)
                        HStack(spacing: Space.m) {
                            Text(ProjectSettingsText.updated(note?.updatedAt ?? s.memory.indexUpdatedAt))
                                .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                            SizeBar(fraction: Double(chars) / Double(max(1, limit)), over: over)
                            Text("\(ProjectSettingsText.kb(chars)) of \(ProjectSettingsText.kb(limit))")
                                .font(Typo.footnote).foregroundStyle(over ? Theme.warnText : Theme.tertiary)
                        }
                        if note == nil {
                            Text("\(s.memory.pinned.count) of \(s.memory.limit) notes").font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                    }
                    if let note {
                        Text(Self.inline(note.text)).font(Typo.callout).foregroundStyle(Theme.ink).textSelection(.enabled)
                        if let source = note.source {
                            Text("Source: \(source)").font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                        HStack(spacing: Space.m) {
                            Button(note.pinned ? "Stop reading in every thread" : "Read in every thread") { pin(note) }
                                .buttonStyle(.bordered)
                            Button(role: .destructive) { confirmRemove = true } label: { Label("Remove", systemImage: "trash") }
                                .buttonStyle(.bordered)
                        }
                        .disabled(busy)
                        .font(Typo.callout)
                    } else if s.memory.pinned.isEmpty {
                        Text("Nothing is read by every thread yet. Open a memory file and choose Read in every thread.")
                            .font(Typo.callout).foregroundStyle(Theme.tertiary)
                    } else {
                        VStack(alignment: .leading, spacing: Space.s) {
                            ForEach(s.memory.pinned) { m in
                                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                                    Text("•").foregroundStyle(Theme.tertiary)
                                    Text(Self.inline("**\(m.title)**: \(m.text)"))
                                }
                                .font(Typo.callout).foregroundStyle(Theme.ink)
                            }
                        }
                        .textSelection(.enabled)
                    }
                    if over {
                        VStack(alignment: .leading, spacing: Space.s) {
                            Label("This file is over its limit", systemImage: "exclamationmark.triangle")
                                .font(Typo.calloutStrong).foregroundStyle(Theme.warnText)
                            Text("Past \(ProjectSettingsText.kb(s.memory.charLimit)) or \(s.memory.limit) notes, threads skip the rest of it. The coordinator can make room by moving notes a thread rarely needs, like logs and finished work, out of it.")
                                .font(Typo.footnote).foregroundStyle(Theme.secondary)
                            Button("Draft request to the coordinator") { ask = Self.draft; focusAsk = true }
                                .font(Typo.calloutStrong).buttonStyle(.borderless)
                                .accessibilityIdentifier("projectSettings.memoryDraft")
                        }
                        .padding(Space.l)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.warnTint, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.warnBorder, lineWidth: 1))
                    }
                    if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
                .padding(Space.l)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.bg)
            .navigationTitle(note == nil ? "MEMORY.md" : "Memory file")
            .safeAreaInset(edge: .bottom) {
                MemoryAskBar(text: $ask, placeholder: "Note that releases go out on Tuesdays", focus: $focusAsk)
            }
            .confirmationDialog("Remove \(note?.fileName ?? "this note")?", isPresented: $confirmRemove, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { if let note { remove(note) } }
            } message: { Text("Threads no longer read it.") }
        }
    }

    /// Markdown's inline parts (`code`, **bold**) only.
    static func inline(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }

    private func pin(_ note: ProjectMemoryNote) {
        Task {
            busy = true; error = nil; defer { busy = false }
            do { try await ProjectSettingsAPI.pinMemory(store.rpc, projectId: model.projectId, note: note, pinned: !note.pinned); await model.load(store) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func remove(_ note: ProjectMemoryNote) {
        Task {
            busy = true; error = nil; defer { busy = false }
            do { try await ProjectSettingsAPI.removeMemory(store.rpc, projectId: model.projectId, note: note); await model.load(store); dismiss() }
            catch { self.error = error.localizedDescription }
        }
    }
}

/// The size bar of a memory file: green-grey up to its limit, amber past it.
private struct SizeBar: View {
    var fraction: Double
    var over: Bool
    var body: some View {
        ZStack(alignment: .leading) {
            Capsule().fill(Theme.sunken)
            Capsule().fill(over ? Theme.warn : Theme.tertiary)
                .frame(width: 64 * min(1, max(0.04, fraction)))
        }
        .frame(width: 64, height: 5)
        .accessibilityHidden(true)
    }
}

// MARK: - Environment

private struct EnvironmentTarget: Identifiable {
    var env: HarnessEnvironment
    var id: String { env.id.isEmpty ? "new" : env.id }
}

private struct ProjectEnvironmentPage: View {
    private var runnersOn: Bool { FeatureAvailability.shared.offers(.runners) }
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var adding = false
    @State private var repo = ""
    @State private var folder: ComputerFolder?
    @State private var editing: EnvironmentTarget?
    @State private var error: String?

    var body: some View {
        if let s = model.state {
            let env = model.environments.first { $0.id == s.project.environmentId }
            let repos = (s.project.repo.isEmpty ? [] : [s.project.repo]) + s.settings.repos.filter { $0.lowercased() != s.project.repo.lowercased() }
            Form {
                // Saved environments and Macs come with Runners & environments.
                if runnersOn {
                Section {
                    LabeledContent {
                        HStack(spacing: Space.s) {
                            Menu {
                                Button { act { try await model.saveProject(store, ["environmentId": .null]) } } label: {
                                    if env == nil { Label("Default", systemImage: "checkmark") } else { Text("Default") }
                                }
                                ForEach(model.environments) { e in
                                    Button { act { try await model.saveProject(store, ["environmentId": .string(e.id)]) } } label: {
                                        if e.id == env?.id { Label(e.name, systemImage: "checkmark") } else { Text(e.name) }
                                    }
                                }
                            } label: {
                                HStack(spacing: 6) {
                                    Text(env?.name ?? "Default").foregroundStyle(Theme.ink)
                                    Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(Theme.tertiary)
                                }
                            }
                            #if os(macOS)
                            .menuStyle(.borderlessButton).fixedSize()
                            #endif
                            .accessibilityIdentifier("projectSettings.environment")
                            Button(env == nil ? "New" : "Edit") { editing = EnvironmentTarget(env: env ?? HarnessEnvironment(kind: "repos")) }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("projectSettings.environmentEdit")
                        }
                    } label: { Text("Cloud environment") }
                } footer: {
                    Text("Where the threads of this project run: the default server folder, or an environment you set up (folders, repositories, a Coder dev box).")
                }
                }
                Section {
                    if repos.isEmpty {
                        Text("No repository yet: threads work in the project’s folder.").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                    }
                    ForEach(repos, id: \.self) { r in
                        HStack(spacing: Space.s) {
                            Image(systemName: "arrow.triangle.branch").foregroundStyle(Theme.tertiary)
                            Text(r).font(Typo.callout).foregroundStyle(Theme.ink)
                            Spacer()
                            Button { removeRepo(r, s) } label: { Image(systemName: "xmark").foregroundStyle(Theme.tertiary) }
                                .buttonStyle(.borderless)
                                .accessibilityLabel("Remove \(r)")
                        }
                    }
                    if adding {
                        HStack {
                            TextField("owner/name, like acme/infra", text: $repo)
                                #if os(iOS)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                                #endif
                                .onSubmit { addRepo(s) }
                            Button("Add") { addRepo(s) }.buttonStyle(.borderless)
                                .disabled(repo.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    } else {
                        Button { adding = true } label: { Label("Add repository", systemImage: "plus") }
                            .accessibilityIdentifier("projectSettings.repoAdd")
                    }
                } header: { Text("Repositories in every thread") } footer: {
                    Text("Threads find and add other repositories as needed. Each code thread clones every repository added here, so too many can slow threads down.")
                }
                if runnersOn {
                Section {
                    Picker("Your computer", selection: Binding(get: { s.settings.computerOn }, set: { v in
                        act { try await model.saveSettings(store, ["computerOn": .bool(v)]) }
                    })) {
                        Text("On").tag(true)
                        Text("Off").tag(false)
                    }
                    .accessibilityIdentifier("projectSettings.computer")
                    if s.settings.computerOn {
                        ForEach(s.settings.folders) { f in
                            HStack(spacing: Space.s) {
                                Image(systemName: "folder").foregroundStyle(Theme.tertiary)
                                Text(f.path).font(Theme.mono).foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.middle)
                                Spacer()
                                if let n = f.deviceName { Text(n).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                                Button { removeFolder(f, s) } label: { Image(systemName: "xmark").foregroundStyle(Theme.tertiary) }
                                    .buttonStyle(.borderless)
                                    .accessibilityLabel("Remove \(f.path)")
                            }
                        }
                        if let f = folder {
                            HStack {
                                Text(f.deviceName ?? f.deviceId).font(Typo.caption).foregroundStyle(Theme.tertiary)
                                TextField("~/GIT/infra", text: Binding(get: { folder?.path ?? "" }, set: { folder?.path = $0 }))
                                    .font(Theme.mono)
                                    #if os(iOS)
                                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                                    #endif
                                Button("Add") { addFolder(s) }.buttonStyle(.borderless)
                                Button("Cancel") { folder = nil }.buttonStyle(.borderless).foregroundStyle(Theme.secondary)
                            }
                        } else {
                            Menu {
                                if model.devices.isEmpty {
                                    Text("No computer yet. Sign in from Vertex for Mac and it shows here.")
                                }
                                ForEach(model.devices) { d in
                                    Button {
                                        folder = ComputerFolder(deviceId: d.id, path: (d.home ?? "~") + "/", deviceName: d.name)
                                    } label: {
                                        Label(d.online ? d.name : "\(d.name) (offline)", systemImage: "laptopcomputer")
                                    }
                                }
                            } label: { Label("Add folder", systemImage: "plus") }
                            #if os(macOS)
                            .menuStyle(.borderlessButton).fixedSize()
                            #endif
                            .accessibilityIdentifier("projectSettings.folderAdd")
                        }
                    }
                } footer: {
                    Text(s.settings.computerOn ? "Folders threads can use without asking." : "Threads don’t use your computer.")
                }
                }
                ErrorRow(text: error)
            }
            .settingsPage()
            .sheet(item: $editing) { t in
                EnvironmentEditor(initial: t.env) { saved in
                    Task {
                        await model.loadPlaces(store)
                        if let saved, t.env.id.isEmpty { try? await model.saveProject(store, ["environmentId": .string(saved.id)]) }
                    }
                }
            }
        }
    }

    private func addRepo(_ s: ProjectSettingsState) {
        let r = repo.trimmingCharacters(in: .whitespaces)
        guard !r.isEmpty else { return }
        act {
            if s.project.repo.isEmpty { try await model.saveProject(store, ["repo": .string(r)]) }
            else { try await model.saveSettings(store, ["repos": .array((s.settings.repos + [r]).map(JSONValue.string))]) }
            repo = ""; adding = false
        }
    }

    private func removeRepo(_ r: String, _ s: ProjectSettingsState) {
        act {
            if r == s.project.repo { try await model.saveProject(store, ["repo": ""]) }
            else { try await model.saveSettings(store, ["repos": .array(s.settings.repos.filter { $0 != r }.map(JSONValue.string))]) }
        }
    }

    private func addFolder(_ s: ProjectSettingsState) {
        guard let f = folder else { return }
        act {
            try await model.saveSettings(store, ["folders": .array((s.settings.folders + [f]).map(\.json))])
            folder = nil
        }
    }

    private func removeFolder(_ f: ComputerFolder, _ s: ProjectSettingsState) {
        act { try await model.saveSettings(store, ["folders": .array(s.settings.folders.filter { $0 != f }.map(\.json))]) }
    }

    private func act(_ fn: @escaping () async throws -> Void) {
        Task {
            error = nil
            do { try await fn() } catch { self.error = error.localizedDescription }
        }
    }
}

// MARK: - Usage

/// The Usage tab's numbers, worked out once per render.
private struct UsageNumbers {
    var threads: [ProjectThread]
    var coordinatorId: String?
    var tokens: [String: SessionTokens]?
    var recurring: [ProjectRecurring]
    var artifacts: Int

    init(threads: [ProjectThread], coordinatorId: String?, tokens: [String: SessionTokens]?, recurring: [ProjectRecurring], artifacts: Int) {
        self.threads = threads
        self.coordinatorId = coordinatorId
        self.tokens = tokens
        self.recurring = recurring
        var made = artifacts
        for t in threads { made += t.artifacts }
        self.artifacts = made
    }

    func of(_ id: String?) -> SessionTokens? {
        guard let id, let tokens else { return nil }
        return tokens[id]
    }

    func spent(_ id: String) -> Int { of(id)?.total ?? 0 }
    func spent(_ r: ProjectRecurring) -> Int { r.runSessions.reduce(0) { $0 + (of($1)?.total ?? 0) } }

    var totals: TokenTotals {
        var list: [SessionTokens] = []
        for t in threads { if let x = of(t.id) { list.append(x) } }
        if let x = of(coordinatorId) { list.append(x) }
        for r in recurring { for id in r.runSessions { if let x = of(id) { list.append(x) } } }
        return TokenTotals.of(list)
    }

    var done: Int { threads.filter { $0.state == .done }.count }
    /// Each pull request once, however many threads linked it.
    var prs: Int { Set(threads.flatMap(\.pullRequests).map { "\($0.repo.lowercased())#\($0.number)" }).count }

    var rows: [ProjectThread] {
        threads.sorted { a, b in
            let ta = spent(a.id), tb = spent(b.id)
            if ta != tb { return ta > tb }
            return (a.updatedAt ?? .distantPast) > (b.updatedAt ?? .distantPast)
        }
    }

    func share(_ n: Int) -> String {
        let total = totals.total
        guard total > 0 else { return "-" }
        return "\(Int((100 * Double(n) / Double(total)).rounded()))%"
    }

    func line(_ label: String, tokens n: Int) -> String {
        var parts: [String] = []
        if !label.isEmpty { parts.append(label) }
        if n > 0 { parts.append("\(ProjectSettingsText.short(n)) tokens"); parts.append(share(n)) }
        return parts.joined(separator: " · ")
    }
}

private struct ProjectUsagePage: View {
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var tokens: [String: SessionTokens]?
    @State private var changes: (additions: Int, deletions: Int)?
    @State private var recurring: [ProjectRecurring]?
    @State private var all = false
    @State private var copied = false
    @State private var error: String?

    static let shown = 8
    static let colors: [(String, Color)] = [("Input", Color(red: 0.23, green: 0.45, blue: 0.90)), ("Output", Color(red: 0.85, green: 0.45, blue: 0.23)),
                                            ("Cache write", Color(red: 0.23, green: 0.63, blue: 0.54)), ("Cache read", Color(red: 0.79, green: 0.58, blue: 0.18))]

    var body: some View {
        if let s = model.state {
            let u = UsageNumbers(threads: model.threads, coordinatorId: model.coordinatorId, tokens: tokens,
                                 recurring: recurring ?? [], artifacts: s.memory.artifacts)
            let threads = u.threads
            let totals = u.totals
            let done = u.done
            let prs = u.prs
            let artifacts = u.artifacts
            let rows = u.rows
            Form {
                Section {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: Space.s)], spacing: Space.s) {
                        tile("\(done)", "Threads done")
                        tile("\(prs)\(threads.contains { $0.pullRequests.count >= 3 } ? "+" : "")", "Pull requests")
                        tile(changes.map { "+\(ProjectSettingsText.short($0.additions)) −\(ProjectSettingsText.short($0.deletions))" } ?? "…", "Code changes")
                        tile("\(artifacts)", "Artifacts")
                        tile("\(s.memory.knowledge)", "Files")
                    }
                    .padding(.vertical, Space.xs)
                    .accessibilityIdentifier("projectSettings.activity")
                } header: {
                    HStack {
                        Text("Activity")
                        Spacer()
                        Button { copy(s, done: done, prs: prs, artifacts: artifacts, total: totals.total) } label: {
                            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Copy the numbers")
                    }
                }
                Section {
                    VStack(alignment: .leading, spacing: Space.m) {
                        GeometryReader { g in
                            HStack(spacing: 2) {
                                let parts = [totals.input, totals.output, totals.cacheWrite, totals.cacheRead]
                                ForEach(0..<4, id: \.self) { i in
                                    if parts[i] > 0 && totals.total > 0 {
                                        Rectangle().fill(Self.colors[i].1)
                                            .frame(width: max(3, (g.size.width - 6) * Double(parts[i]) / Double(totals.total)))
                                    }
                                }
                                if totals.total == 0 { Rectangle().fill(Theme.sunken) }
                            }
                            .clipShape(Capsule())
                        }
                        .frame(height: 10)
                        let parts = [totals.input, totals.output, totals.cacheWrite, totals.cacheRead]
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), alignment: .leading)], alignment: .leading, spacing: Space.s) {
                            ForEach(0..<4, id: \.self) { i in
                                HStack(spacing: 6) {
                                    Circle().fill(Self.colors[i].1).frame(width: 8, height: 8)
                                    Text(Self.colors[i].0).foregroundStyle(Theme.secondary)
                                    Text(ProjectSettingsText.short(parts[i])).foregroundStyle(Theme.ink)
                                }
                                .font(Typo.footnote)
                            }
                        }
                    }
                    .padding(.vertical, Space.xs)
                } header: {
                    HStack { Text("Tokens"); Spacer(); Text(tokens == nil ? "…" : ProjectSettingsText.short(totals.total)) }
                }
                // Recurring tasks are automations: only with that plugin.
                if FeatureAvailability.shared.offers(.automations) {
                    Section("Recurring") {
                        if let recurring {
                            if recurring.isEmpty {
                                Text("No recurring task in this project. Ask the coordinator to schedule one.")
                                    .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                            }
                            ForEach(recurring) { r in
                                let n = u.spent(r)
                                Toggle(isOn: Binding(get: { r.active }, set: { v in toggle(r, v) })) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(r.name).font(Typo.callout).foregroundStyle(Theme.ink)
                                        Text(u.line(r.label, tokens: n))
                                            .font(Typo.caption).foregroundStyle(Theme.tertiary)
                                    }
                                }
                            }
                        } else {
                            ProgressView()
                        }
                    }
                }
                Section("Threads") {
                    if rows.isEmpty { Text("No thread yet.").font(Typo.footnote).foregroundStyle(Theme.tertiary) }
                    ForEach(all ? rows : Array(rows.prefix(Self.shown))) { t in
                        let n = u.spent(t.id)
                        HStack(spacing: Space.s) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t.title).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                                let made = [t.pullRequests.isEmpty ? "" : ProjectSettingsText.plural(t.pullRequests.count, "pull request", "pull requests"),
                                            t.artifacts > 0 ? ProjectSettingsText.plural(t.artifacts, "artifact", "artifacts") : ""].filter { !$0.isEmpty }
                                if !made.isEmpty { Text(made.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                            }
                            Spacer(minLength: Space.s)
                            Text(n > 0 ? ProjectSettingsText.short(n) : "-").font(Typo.footnote).foregroundStyle(Theme.ink)
                            Text(n > 0 ? u.share(n) : "-").font(Typo.footnote).foregroundStyle(Theme.tertiary).frame(minWidth: 36, alignment: .trailing)
                        }
                    }
                    if rows.count > Self.shown {
                        Button(all ? "Show fewer" : "Show \(rows.count - Self.shown) more") { all.toggle() }
                    }
                }
                Section {
                    EmptyView()
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Tokens count every model request of the project chat, its threads and its recurring runs on this harness.")
                        Text("Cache write is counted since 6 Dec 2026; earlier cache writes are in Input.")
                        Text("Pull requests and code changes cover the last pull requests each thread linked.")
                    }
                }
                ErrorRow(text: error)
            }
            .settingsPage()
            .task(id: model.threads.map(\.id)) { await load() }
        }
    }

    private func tile(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.6)
            Text(label).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Space.m)
        .background(Theme.sunken.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
    }

    private func load() async {
        let threads = model.threads
        let rec = await ProjectSettingsAPI.recurring(store.rpc, projectId: model.projectId)
        recurring = rec
        let ids = threads.map(\.id) + [model.coordinatorId].compactMap { $0 } + rec.flatMap(\.runSessions)
        tokens = await ProjectSettingsAPI.tokens(store.rpc, sessionIds: ids)
        changes = await ProjectSettingsAPI.changes(store.rpc, pulls: threads.flatMap(\.pullRequests))
    }

    private func toggle(_ r: ProjectRecurring, _ on: Bool) {
        Task {
            error = nil
            do {
                try await ProjectSettingsAPI.setRecurring(store.rpc, id: r.id, active: on)
                recurring = await ProjectSettingsAPI.recurring(store.rpc, projectId: model.projectId)
                #if DEBUG
                if Demo.isOn { recurring = recurring?.map { var x = $0; if x.id == r.id { x.active = on }; return x } }
                #endif
            } catch { self.error = error.localizedDescription }
        }
    }

    private func copy(_ s: ProjectSettingsState, done: Int, prs: Int, artifacts: Int, total: Int) {
        let text = "\(s.project.name) usage: \(done) threads done, \(prs) pull requests, +\(changes?.additions ?? 0) -\(changes?.deletions ?? 0) lines, \(artifacts) artifacts, \(s.memory.knowledge) files, \(ProjectSettingsText.short(total)) tokens."
        #if os(iOS)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
        copied = true
        Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
    }
}

// MARK: - Advanced

private struct ProjectAdvancedPage: View {
    var close: () -> Void
    @Environment(ProjectSettingsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    @State private var link = ""
    @State private var days = 7
    @State private var note: String?
    @State private var error: String?
    @State private var busy = false
    @State private var confirmRestart = false
    @State private var deleting = false

    var body: some View {
        if let s = model.state {
            Form {
                Section {
                    Button {
                        act { try await model.saveSettings(store, ["paused": .bool(!s.settings.paused)]) }
                    } label: {
                        Label(s.settings.paused ? "Resume project" : "Pause project", systemImage: s.settings.paused ? "play" : "moon")
                    }
                    .accessibilityIdentifier("projectSettings.pause")
                } footer: {
                    if s.settings.paused {
                        Text("Paused \(ProjectSettingsText.updated(s.settings.pausedAt).replacingOccurrences(of: "Updated ", with: "")). The coordinator starts no thread here until you resume.")
                    } else {
                        Text("Take a break or save usage. The coordinator stops starting threads here until you resume.")
                    }
                }
                Section {
                    Button { confirmRestart = true } label: { Label("Restart the coordinator", systemImage: "arrow.clockwise") }
                        .accessibilityIdentifier("projectSettings.restart")
                } footer: {
                    Text("Starts the project chat over in a new chat with the project’s memory. Threads keep running.")
                }
                Section {
                    TextField("Paste the link of another project", text: $link)
                        #if os(iOS)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        #endif
                        .accessibilityIdentifier("projectSettings.debugLink")
                    Picker("For", selection: $days) {
                        Text("1 day").tag(1)
                        Text("7 days").tag(7)
                        Text("30 days").tag(30)
                    }
                    Button("Grant access") {
                        act {
                            let l = link.trimmingCharacters(in: .whitespacesAndNewlines)
                            model.state?.settings = try await ProjectSettingsAPI.grantDebug(store.rpc, projectId: model.projectId, link: l, days: days)
                            link = ""
                            note = "Its coordinator can read this project’s chat and threads for \(days == 1 ? "1 day" : "\(days) days")."
                        }
                    }
                    .disabled(link.trimmingCharacters(in: .whitespaces).isEmpty)
                    ForEach(s.settings.debugAccess) { d in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(ProjectIndex.shared.projects.first { $0.id == d.projectId }?.name ?? d.projectId)
                                    .font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                                if let u = d.until {
                                    Text("Until \(u.formatted(date: .abbreviated, time: .shortened))").font(Typo.caption).foregroundStyle(Theme.tertiary)
                                }
                            }
                            Spacer()
                            Button("Revoke", role: .destructive) {
                                act { model.state?.settings = try await ProjectSettingsAPI.revokeDebug(store.rpc, projectId: model.projectId, readerId: d.projectId) }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                } header: { Text("Debug access") } footer: {
                    Text("Let the coordinator of another project read this project’s chat and threads, to find out why something went wrong here.")
                }
                Section {
                    Button(role: .destructive) { deleting = true } label: { Label("Delete project", systemImage: "trash") }
                        .accessibilityIdentifier("projectSettings.delete")
                } footer: {
                    Text("Deletes its instructions, files, memories, project chat and scheduled tasks. You choose what happens to its chats and threads; its folder stays on disk unless you tick it. This can’t be undone.")
                }
                if let note { Section { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
                ErrorRow(text: error)
            }
            .settingsPage()
            .disabled(busy)
            .sheet(isPresented: $deleting) {
                DeleteProjectSheet(projectId: model.projectId) { gone in
                    if gone { model.changed?(nil) } else { Task { await model.load(store) } }
                    close()
                }
                .dsSheet()
            }
            .confirmationDialog("Restart the coordinator?", isPresented: $confirmRestart, titleVisibility: .visible) {
                Button("Restart") {
                    act {
                        try await ProjectSettingsAPI.restartCoordinator(store.rpc, projectId: model.projectId)
                        model.coordinatorId = nil
                        await model.load(store)
                        note = "The coordinator restarted in a new project chat."
                    }
                }
            } message: { Text("The project chat starts over; its threads keep running.") }
        }
    }

    private func act(_ fn: @escaping () async throws -> Void) {
        Task {
            busy = true; error = nil; note = nil
            do { try await fn() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}
