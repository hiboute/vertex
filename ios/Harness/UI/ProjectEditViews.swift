import SwiftUI
import UniformTypeIdentifiers

/// Editing a project natively on the iPhone and the iPad (never the web page): its details
/// (name, emoji, colour, description), its instructions, and its files.

/// Name, emoji, tile colour and description, saved in one project.update.
struct ProjectDetailsSheet: View {
    var project: HarnessProject
    var saved: (HarnessProject) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var icon = ""
    @State private var color = ""
    @State private var description = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        Spacer()
                        ProjectTile(project: preview, size: 72)
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                }
                Section("Name") {
                    TextField("Project name", text: $name)
                        .accessibilityIdentifier("projectEdit.name")
                }
                Section {
                    TextField("One emoji or character", text: $icon)
                        .accessibilityIdentifier("projectEdit.icon")
                        .onChange(of: icon) { _, v in
                            // One character: the last one typed or picked from the emoji keyboard.
                            if v.count > 1, let last = v.last { icon = String(last) }
                        }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Space.m) {
                            ForEach(Projects.colors, id: \.self) { hex in
                                Button { color = hex } label: {
                                    Circle().fill(Color(hex: hex) ?? Theme.sunken)
                                        .frame(width: 30, height: 30)
                                        .overlay(Circle().stroke(color == hex ? Theme.ink : Theme.hairline, lineWidth: color == hex ? 2 : 0.5))
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Colour \(hex)")
                                .accessibilityAddTraits(color == hex ? .isSelected : [])
                            }
                        }
                        .padding(.vertical, 2)
                    }
                } header: { Text("Icon and colour") }
                Section("Description") {
                    TextField("What this project is about", text: $description, axis: .vertical)
                        .lineLimit(2...5)
                        .accessibilityIdentifier("projectEdit.description")
                }
                if let error {
                    Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Edit project")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Save") { Task { await save() } }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                            .accessibilityIdentifier("projectEdit.save")
                    }
                }
            }
            .onAppear {
                name = project.name; icon = project.icon; color = project.color ?? ""; description = project.description
            }
        }
    }

    private var preview: HarnessProject {
        var p = project
        p.name = name.isEmpty ? project.name : name
        p.icon = icon.trimmingCharacters(in: .whitespaces)
        p.color = color.isEmpty ? project.color : color
        return p
    }

    private func save() async {
        saving = true
        defer { saving = false }
        var fields: [String: JSONValue] = [:]
        let n = name.trimmingCharacters(in: .whitespaces)
        let i = icon.trimmingCharacters(in: .whitespaces)
        let d = description.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        if n != project.name { fields["name"] = .string(n) }
        if i != project.icon { fields["icon"] = .string(i) }
        if !color.isEmpty && color != (project.color ?? "") { fields["color"] = .string(color) }
        if d != project.description { fields["description"] = .string(d) }
        guard !fields.isEmpty else { dismiss(); return }
        do {
            if let p = try await Projects.update(store.rpc, project: project, fields) { saved(p) }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// The project's instructions: the person's own words, given to every chat of the project.
struct ProjectInstructionsSheet: View {
    var project: HarnessProject
    var saved: (HarnessProject) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    /// project-memory MAX_INSTRUCTIONS.
    static let limit = 16_000

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: Space.s) {
                TextEditor(text: $text)
                    .focused($focused)
                    .font(Typo.body)
                    .scrollContentBackground(.hidden)
                    .padding(Space.s)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                    .accessibilityIdentifier("projectEdit.instructions")
                HStack {
                    Text("Given to every chat in this project.")
                    Spacer()
                    Text("\(text.count) / \(Self.limit)").monospacedDigit()
                        .foregroundStyle(text.count > Self.limit ? Theme.danger : Theme.tertiary)
                }
                .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
            }
            .padding(Space.l)
            .background(Theme.bg)
            .navigationTitle("Instructions")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Save") { Task { await save() } }
                            .disabled(text.count > Self.limit)
                            .accessibilityIdentifier("projectEdit.saveInstructions")
                    }
                }
            }
            .onAppear { text = project.instructions; focused = true }
        }
    }

    private func save() async {
        guard text != project.instructions else { dismiss(); return }
        saving = true
        defer { saving = false }
        do {
            if let p = try await Projects.update(store.rpc, project: project, ["instructions": .string(text)]) { saved(p) }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// The project's instructions on its page: the first lines, and Add or Edit.
struct ProjectInstructionsSection: View {
    var project: HarnessProject
    var edit: () -> Void

    var body: some View {
        Section {
            Button(action: edit) {
                HStack(alignment: .top, spacing: Space.s) {
                    Image(systemName: "text.alignleft").foregroundStyle(Theme.secondary)
                    Text(project.instructions.isEmpty ? "Tell the chats how to work in this project." : project.instructions)
                        .font(Typo.callout)
                        .foregroundStyle(project.instructions.isEmpty ? Theme.tertiary : Theme.ink)
                        .lineLimit(4)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Text(project.instructions.isEmpty ? "Add" : "Edit").font(Typo.calloutStrong).foregroundStyle(Theme.brand)
                }
                .contentShape(Rectangle())
            }
            .foregroundStyle(Theme.ink)
            .accessibilityIdentifier("project.instructions")
        } header: { Text("Instructions") }
    }
}

/// The project's files: open, give to the chats or not, remove, and Add files. The file picker
/// and the remove confirmation are presented by the page (ProjectDetailView), never from inside
/// the List, where a redraw drops them.
struct ProjectFilesSection: View {
    var files: [ProjectFile]
    var busy: Bool
    var error: String?
    var open: (ProjectFile) -> Void
    var addFiles: () -> Void
    var setContext: (ProjectFile, Bool) -> Void
    var remove: (ProjectFile) -> Void

    var body: some View {
        Section {
            ForEach(files) { f in
                Button { open(f) } label: {
                    HStack {
                        Image(systemName: ArtifactCard.symbol(f)).foregroundStyle(Theme.secondary)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.title).lineLimit(1)
                            if f.kind == "knowledge" || f.inContext {
                                Text(f.inContext ? "Given to the chats" : "Not given to the chats")
                                    .font(Typo.caption).foregroundStyle(Theme.tertiary)
                            }
                        }
                        Spacer()
                        Text(f.typeLabel).font(Typo.caption).foregroundStyle(Theme.tertiary)
                    }
                }
                .foregroundStyle(Theme.ink)
                .contextMenu {
                    Button("Open", systemImage: "doc.text.magnifyingglass") { open(f) }
                    if f.readable {
                        Button(f.inContext ? "Leave out of the chats" : "Give to the chats", systemImage: f.inContext ? "eye.slash" : "eye") {
                            setContext(f, !f.inContext)
                        }
                    }
                    Button("Remove", systemImage: "trash", role: .destructive) { remove(f) }
                }
                .swipeActions(edge: .trailing) {
                    Button("Remove", systemImage: "trash", role: .destructive) { remove(f) }
                }
                .swipeActions(edge: .leading) {
                    if f.readable {
                        Button(f.inContext ? "Leave out" : "Give to chats", systemImage: f.inContext ? "eye.slash" : "eye") {
                            setContext(f, !f.inContext)
                        }
                        .tint(Theme.brand)
                    }
                }
            }
            Button(action: addFiles) {
                HStack {
                    Label("Add files", systemImage: "plus")
                    Spacer()
                    if busy { RingSpinner(size: 14, color: Theme.brand) }
                }
            }
            .disabled(busy)
            .accessibilityIdentifier("project.addFiles")
            if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
        } header: {
            Text("Files")
        } footer: {
            Text("Files given to the chats are read by every chat in this project. At most 8 MB a file.")
        }
    }
}

/// What the Files section does, run by the page.
@MainActor
enum ProjectFileActions {
    /// project-memory MAX_FILE.
    static let maxBytes = 8 * 1024 * 1024

    /// Adds each picked file; answers the failures, one line each ("" when none).
    static func add(_ urls: [URL], projectId: String, rpc: RPCClient) async -> String {
        var failed: [String] = []
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                // The size first: a large video would otherwise be read whole into memory.
                if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes {
                    failed.append("\(url.lastPathComponent) is over 8 MB"); continue
                }
                let data = try Data(contentsOf: url, options: .mappedIfSafe)
                guard data.count <= maxBytes else { failed.append("\(url.lastPathComponent) is over 8 MB"); continue }
                let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
                try await Projects.upload(rpc, projectId: projectId, name: url.lastPathComponent, mime: mime, data: data)
            } catch {
                failed.append("\(url.lastPathComponent): \(error.localizedDescription)")
            }
        }
        return failed.joined(separator: "\n")
    }
}
