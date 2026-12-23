#if os(iOS)
import SwiftUI
import UniformTypeIdentifiers

// The Knowledge page's evidence library and its Import / export (web: project-memory client.js,
// the Artifacts and Import / export tabs): artifacts captured from the project's folder in
// versions (download, new version, remove), a portable task package (export with a choice of
// memories and artifacts, import as proposals) and everything as one Markdown file.

/// A file made here, to hand to the share sheet.
private struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

// MARK: - evidence library

/// The project's evidence artifacts, newest first; a tap opens one.
struct KnowledgeEvidenceList: View {
    let state: KnowledgeState
    /// One act on the current project; gives back why it failed, nil when it worked (then the page reloads).
    let act: ([String: JSONValue]) async -> String?

    @State private var query = ""
    @State private var capturing = false

    private var shown: [KnowledgeArtifact] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return state.artifacts
            .filter { q.isEmpty || $0.title.localizedCaseInsensitiveContains(q) || $0.description.localizedCaseInsensitiveContains(q) }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }

    var body: some View {
        PageList {
            Group {
                Section {
                    if shown.isEmpty {
                        Text(query.isEmpty ? "Capture reports, screenshots, patches and other evidence from this project." : "No artifacts match this search.")
                            .font(Typo.callout).foregroundStyle(Theme.tertiary)
                    }
                    ForEach(shown) { a in
                        NavigationLink {
                            KnowledgeArtifactDetail(artifactId: a.id, state: state, act: act)
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(a.title).font(Typo.body).lineLimit(2)
                                if !a.description.isEmpty {
                                    Text(a.description).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
                                }
                                Text(a.meta).font(Typo.caption).foregroundStyle(Theme.tertiary)
                            }
                            .padding(.vertical, 2)
                        }
                        .accessibilityIdentifier("knowledge.artifact.\(a.title)")
                    }
                } footer: {
                    Text("Each artifact is a private, immutable copy of a file of the project, kept in versions with their checksums.")
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .pageSearchable(text: $query, prompt: "Search artifacts")
        .navigationTitle("Evidence")
        .navigationBarTitleDisplayMode(.inline)
        .pageActions {
            Button { capturing = true } label: { Image(systemName: "plus") }
                .disabled(state.project == nil)
                .accessibilityLabel("Add evidence artifact")
                .accessibilityIdentifier("knowledge.artifact.add")
        }
        .sheet(isPresented: $capturing) {
            EvidenceCaptureSheet(existing: nil, save: act).dsSheet()
        }
    }
}

/// One artifact: what it establishes, its source, its versions (each downloads), New version and Remove.
struct KnowledgeArtifactDetail: View {
    let artifactId: String
    let state: KnowledgeState
    let act: ([String: JSONValue]) async -> String?

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var newVersion = false
    @State private var confirmRemove = false
    @State private var working: String?
    @State private var error: String?
    @State private var shared: SharedFile?

    private var artifact: KnowledgeArtifact? { state.artifacts.first { $0.id == artifactId } }

    var body: some View {
        PageForm {
            Group {
                if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                if let a = artifact {
                    Section {
                        VStack(alignment: .leading, spacing: Space.s) {
                            Text(a.title).font(Typo.xl)
                            if !a.description.isEmpty { Text(a.description).font(Typo.body).textSelection(.enabled) }
                        }
                        .padding(.vertical, Space.xs)
                    }
                    Section {
                        LabeledContent("Kind", value: a.kind == "knowledge" ? "Project file" : a.kind.capitalized)
                        if !a.sourceValue.isEmpty { LabeledContent("Source", value: "\(a.sourceType): \(a.sourceValue)") }
                        if let s = a.sessionId, !s.isEmpty { LabeledContent("Session", value: s) }
                        if let t = a.taskId, !t.isEmpty { LabeledContent("Task", value: t) }
                        if !a.importedFrom.isEmpty { LabeledContent("Imported from", value: a.importedFrom) }
                    }
                    Section {
                        ForEach(a.versions.reversed()) { v in versionRow(a, v) }
                    } header: {
                        Text(a.versions.count == 1 ? "1 version" : "\(a.versions.count) versions")
                    }
                    Section {
                        if a.kind != "knowledge" {
                            Button("New version", systemImage: "arrow.triangle.2.circlepath") { newVersion = true }
                                .accessibilityIdentifier("knowledge.artifact.version")
                        }
                        Button("Remove from the library", systemImage: "trash", role: .destructive) { confirmRemove = true }
                            .accessibilityIdentifier("knowledge.artifact.remove")
                    }
                    .disabled(working != nil)
                } else {
                    Text("This artifact is gone.").foregroundStyle(Theme.secondary)
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(artifact?.kind.capitalized ?? "Artifact")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Remove this artifact from the library?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { remove() }
        } message: { Text("Its versions go with it. The original files in the project stay.") }
        .sheet(isPresented: $newVersion) {
            EvidenceCaptureSheet(existing: artifact, save: act).dsSheet()
        }
        .sheet(item: $shared) { ShareSheet(items: [$0.url]) }
    }

    private func versionRow(_ a: KnowledgeArtifact, _ v: KnowledgeArtifact.Version) -> some View {
        HStack(alignment: .top, spacing: Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Version \(v.number) \u{00B7} \(v.filename)").font(Typo.callout)
                Text([v.createdAt.map { $0.formatted(date: .abbreviated, time: .shortened) }, KnowledgeEvidence.size(v.size)]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "))
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                if !v.sha256.isEmpty {
                    Text("SHA-256 \(String(v.sha256.prefix(12)))").font(Typo.codeSmall).foregroundStyle(Theme.tertiary)
                        .textSelection(.enabled)
                }
            }
            Spacer()
            if !v.available {
                Text("Metadata only").font(Typo.caption).foregroundStyle(Theme.tertiary)
            } else if working == v.id {
                ProgressView()
            } else {
                Button("Download") { download(a, v) }
                    .buttonStyle(.borderless).font(Typo.calloutStrong)
                    .disabled(working != nil)
                    .accessibilityIdentifier("knowledge.artifact.download.\(v.number)")
            }
        }
        .padding(.vertical, 2)
    }

    private func download(_ a: KnowledgeArtifact, _ v: KnowledgeArtifact.Version) {
        guard let projectId = state.project?.id else { return }
        working = v.id
        Task {
            do { shared = SharedFile(url: try await KnowledgeEvidence.download(store.rpc, projectId: projectId, artifact: a, version: v)); error = nil }
            catch { self.error = error.localizedDescription }
            working = nil
        }
    }

    private func remove() {
        guard let a = artifact else { return }
        working = "remove"
        Task {
            let why = await act(["action": "artifact.remove", "id": .string(a.id), "revision": .number(Double(a.revision))])
            working = nil
            if let why { error = why } else { dismiss() }
        }
    }
}

/// "Add evidence artifact", or "Capture a new version" of one.
struct EvidenceCaptureSheet: View {
    let existing: KnowledgeArtifact?
    let save: ([String: JSONValue]) async -> String?

    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var path = ""
    @State private var description = ""
    @State private var kind = "report"
    @State private var sessionId = ""
    @State private var taskId = ""
    @State private var saving = false
    @State private var failure: String?

    private var valid: Bool {
        let t = title.trimmingCharacters(in: .whitespaces)
        return !t.isEmpty && t.count <= 160 && !path.trimmingCharacters(in: .whitespaces).isEmpty && description.count <= 4000
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if let failure { Text(failure).font(Typo.footnote).foregroundStyle(Theme.danger).accessibilityIdentifier("evidence.error") }
                    Section {
                        TextField("Title", text: $title).accessibilityIdentifier("evidence.title")
                        TextField("reports/checks.md", text: $path)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("evidence.path")
                    } footer: {
                        Text("A private, immutable copy of the file, relative to the project folder, is kept. The original stays as it is. At most 8 MiB; remove credentials first.")
                    }
                    Section("What this evidence establishes") {
                        TextField("What it shows", text: $description, axis: .vertical).lineLimit(3...10)
                    }
                    Section {
                        Picker("Kind", selection: $kind) { ForEach(KnowledgeArtifact.kinds, id: \.self) { Text($0.capitalized).tag($0) } }
                        TextField("Session ID (optional)", text: $sessionId).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Task ID (optional)", text: $taskId).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle(existing == nil ? "Add evidence" : "New version")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Capture") { Task { await submit() } }.disabled(!valid).accessibilityIdentifier("evidence.save")
                    }
                }
            }
            .onAppear {
                guard let a = existing else { return }
                title = a.title; description = a.description; kind = KnowledgeArtifact.kinds.contains(a.kind) ? a.kind : "file"
                sessionId = a.sessionId ?? ""; taskId = a.taskId ?? ""
                if a.sourceType == "file" { path = a.sourceValue }
            }
        }
    }

    private func submit() async {
        saving = true
        defer { saving = false }
        failure = nil
        let body = KnowledgeEvidence.captureBody(title: title, description: description, kind: kind, path: path,
                                                 sessionId: sessionId, taskId: taskId, existing: existing)
        if let why = await save(body) { failure = why } else { dismiss() }
    }
}

// MARK: - import and export

/// Import / export: a portable task package of chosen memories and artifacts, everything as one
/// Markdown file, and a package imported into this project as proposals.
struct KnowledgeTransferView: View {
    let state: KnowledgeState
    /// Reads the page again after an import.
    let reload: () async -> Void

    @Environment(HarnessStore.self) private var store
    @State private var memoryIds: Set<String> = []
    @State private var artifactIds: Set<String> = []
    @State private var seeded = false
    @State private var includeData = false
    @State private var reviewed = false
    @State private var withTask = false
    @State private var task = KnowledgeEvidence.TaskManifest()
    @State private var busy: String?
    @State private var error: String?
    @State private var notice: String?
    @State private var shared: SharedFile?
    @State private var importing = false
    @State private var pending: KnowledgeEvidence.Package?

    var body: some View {
        PageForm {
            Group {
                if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger).accessibilityIdentifier("transfer.error") }
                if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success).accessibilityIdentifier("transfer.notice") }
                exportSections
                Section {
                    Button(busy == "markdown" ? "Preparing…" : "Download all knowledge (.md)", systemImage: "doc.plaintext") { markdown() }
                        .disabled(busy != nil || state.project == nil)
                        .accessibilityIdentifier("transfer.markdown")
                } header: {
                    Text("Everything as one Markdown file")
                } footer: {
                    Text("Every memory by kind with its dates and source, the brief, and the list of artifacts (names and checksums, not the files). Text that looks like a credential is removed. It cannot be imported back: use a package for that.")
                }
                importSection
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Import and export")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            guard !seeded else { return }
            seeded = true
            memoryIds = Set(state.memories.map(\.id))
            artifactIds = Set(state.artifacts.map(\.id))
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json], allowsMultipleSelection: false) { result in
            switch result {
            case .success(let urls): if let url = urls.first { read(url) }
            case .failure(let e): error = e.localizedDescription
            }
        }
        .sheet(item: $shared) { ShareSheet(items: [$0.url]) }
    }

    @ViewBuilder private var exportSections: some View {
        Section {
            if state.memories.isEmpty { Text("No memories yet.").foregroundStyle(Theme.tertiary) }
            ForEach(state.memories) { m in
                pick(m.title, on: memoryIds.contains(m.id)) { on in if on { memoryIds.insert(m.id) } else { memoryIds.remove(m.id) } }
            }
        } header: {
            Text("Export a portable task package")
        } footer: {
            Text("Memories: \(memoryIds.count) of \(state.memories.count). Packages carry the chosen notes and evidence metadata; file data is optional. Project folder paths and acceptance status are not carried. Keep credential references, not values.")
        }
        if !state.artifacts.isEmpty {
            Section("Artifacts") {
                ForEach(state.artifacts) { a in
                    pick(a.title, on: artifactIds.contains(a.id)) { on in if on { artifactIds.insert(a.id) } else { artifactIds.remove(a.id) } }
                }
            }
        }
        Section {
            MissionToggleRow(label: "Include artifact file data", isOn: $includeData)
            if includeData {
                MissionToggleRow(label: "I reviewed these artifacts and removed sensitive content", isOn: $reviewed)
            }
            MissionToggleRow(label: "Include task instructions and environment needs", isOn: $withTask)
            if withTask {
                TextField("Task title", text: $task.title)
                TextField("Task instructions", text: $task.instructions, axis: .vertical).lineLimit(3...10)
                TextField("Environment name, such as Mac runner", text: $task.environment)
                TextField("Required tools, one per line", text: $task.requirements, axis: .vertical).lineLimit(2...6)
                TextField("Workflow ID", text: $task.workflowId).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Workflow version", text: $task.workflowVersion).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Button(busy == "export" ? "Exporting…" : "Export package", systemImage: "square.and.arrow.up") { export() }
                .disabled(busy != nil || state.project == nil || (includeData && !reviewed))
                .accessibilityIdentifier("transfer.export")
        } footer: {
            Text(includeData ? "A package is at most 12 MiB." : "Without file data, imported artifacts are metadata only.")
        }
    }

    @ViewBuilder private var importSection: some View {
        Section {
            Button("Choose a package", systemImage: "square.and.arrow.down") { importing = true }
                .disabled(busy != nil || state.project == nil)
                .accessibilityIdentifier("transfer.choose")
            if let p = pending {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("From \(p.projectName): \(p.memories == 1 ? "1 memory" : "\(p.memories) memories") and \(p.artifacts == 1 ? "1 artifact" : "\(p.artifacts) artifacts").")
                        .font(Typo.callout)
                    if let t = p.taskTitle { Text("Task: \(t). Its instructions are proposed for review.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                }
                Button(busy == "import" ? "Importing…" : "Import as proposals", systemImage: "tray.and.arrow.down") { importPending(p) }
                    .disabled(busy != nil)
                    .accessibilityIdentifier("transfer.import")
            }
        } header: {
            Text("Import into this project")
        } footer: {
            Text("Imported notes become proposals for you to review. Artifact checksums are verified before any data is saved. Packages run no setup scripts and restore no credentials.")
        }
    }

    private func pick(_ title: String, on: Bool, set: @escaping (Bool) -> Void) -> some View {
        Button { set(!on) } label: {
            HStack {
                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Theme.brand : Theme.tertiary)
                Text(title).foregroundStyle(Theme.ink).lineLimit(2)
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func export() {
        guard let projectId = state.project?.id else { return }
        busy = "export"; error = nil; notice = nil
        // Kept in the page's order, as the web sends them.
        let mems = state.memories.map(\.id).filter(memoryIds.contains)
        let arts = state.artifacts.map(\.id).filter(artifactIds.contains)
        Task {
            do {
                let url = try await KnowledgeEvidence.exportPackage(store.rpc, projectId: projectId, memoryIds: mems, artifactIds: arts,
                                                                    includeData: includeData, reviewed: reviewed,
                                                                    task: withTask ? task : .init())
                shared = SharedFile(url: url)
            } catch { self.error = error.localizedDescription }
            busy = nil
        }
    }

    private func markdown() {
        guard let p = state.project else { return }
        busy = "markdown"; error = nil; notice = nil
        Task {
            do { shared = SharedFile(url: try await KnowledgeEvidence.markdown(store.rpc, projectId: p.id, projectName: p.name, brief: state.briefMarkdown)) }
            catch { self.error = error.localizedDescription }
            busy = nil
        }
    }

    private func read(_ url: URL) {
        error = nil; notice = nil; pending = nil
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            if size > KnowledgeEvidence.maxPackageBytes { throw KnowledgeEvidence.Problem(errorDescription: "Package exceeds 12 MiB.") }
            pending = try KnowledgeEvidence.Package(data: try Data(contentsOf: url))
        } catch { self.error = error.localizedDescription }
    }

    private func importPending(_ p: KnowledgeEvidence.Package) {
        guard let projectId = state.project?.id else { return }
        busy = "import"; error = nil; notice = nil
        Task {
            do {
                let out = try await Knowledge.act(store.rpc, ["action": "package.import", "projectId": .string(projectId), "package": p.value])
                let memories = out["imported"]?["memories"]?.int ?? p.memories
                let artifacts = out["imported"]?["artifacts"]?.int ?? p.artifacts
                notice = "Imported \(memories == 1 ? "1 memory proposal" : "\(memories) memory proposals") and \(artifacts == 1 ? "1 artifact" : "\(artifacts) artifacts")."
                pending = nil
                await reload()
            } catch { self.error = error.localizedDescription }
            busy = nil
        }
    }
}
#endif
