import SwiftUI

/// Delete project, as the Claude app's: what goes and what stays, a choice for its chats and threads,
/// its folder only when ticked (and only a folder the harness made), and the name typed to confirm.
/// The same sheet on iPhone, iPad and Mac; the web has the same dialog (project-memory client.js).
struct DeleteProjectSheet: View {
    var projectId: String
    /// The project as the opener has it; the sheet reads it again for fresh counts and revision.
    var initial: HarnessProject?
    /// Called once the project is gone (`true`) or archived instead (`false`).
    var done: (Bool) -> Void

    init(project: HarnessProject, done: @escaping (Bool) -> Void) { projectId = project.id; initial = project; self.done = done }
    init(projectId: String, done: @escaping (Bool) -> Void) { self.projectId = projectId; initial = nil; self.done = done }

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var current: HarnessProject?
    @State private var archiveChats = false
    @State private var deleteFolder = false
    @State private var typed = ""
    @State private var busy = false
    @State private var error: String?

    private var confirmed: Bool { (current ?? initial).map { typed.trimmingCharacters(in: .whitespaces) == $0.name.trimmingCharacters(in: .whitespaces) } ?? false }

    var body: some View {
        NavigationStack {
            Group {
                if let p = current ?? initial { form(p) } else if let error { Text(error).foregroundStyle(Theme.danger).padding() } else { ProgressView() }
            }
            .navigationTitle("Delete project?")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) } }
            .task {
                do {
                    if let f = try await Projects.fresh(store.rpc, projectId: projectId) { current = f } else if initial == nil { error = "This project is already gone." }
                } catch { if initial == nil { self.error = error.localizedDescription } }
            }
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 560)
        #endif
    }

    private func form(_ p: HarnessProject) -> some View {
            Form {
                Section {
                    Text("This deletes “\(p.name)” from the harness. It can’t be undone.")
                } footer: { EmptyView() }
                Section("Deleted") {
                    Label("Its instructions, \(Self.plural(p.fileCount, "file", "files")) and \(Self.plural(p.memoryCount, "memory", "memories"))", systemImage: "doc.text")
                    Label("Its project chat, scheduled tasks and settings", systemImage: "bubble.left.and.bubble.right")
                }
                if p.sessionCount > 0 {
                    Section {
                        Picker("Its chats and threads", selection: Binding(get: { archiveChats || deleteFolder }, set: { archiveChats = $0 })) {
                            Text("Keep them as ordinary chats").tag(false)
                            Text("Archive them too").tag(true)
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                        .disabled(deleteFolder)
                        .accessibilityIdentifier("deleteProject.chats")
                    } header: {
                        Text("Its \(Self.plural(p.sessionCount, "chat and thread", "chats and threads"))")
                    } footer: {
                        Text(archiveChats || deleteFolder ? "Running work stops. You can bring them back from the archive."
                                                          : "They stay in the menu, without the project’s instructions and files.")
                    }
                }
                Section {
                    if p.owned {
                        Toggle("Also delete its folder from disk", isOn: $deleteFolder)
                            .tint(Theme.danger)
                            .accessibilityIdentifier("deleteProject.folder")
                    }
                } footer: {
                    if p.owned {
                        Text(deleteFolder ? "\(p.root) and every file in it are deleted. Its chats are archived with it." : "Off: \(p.root) stays on disk.")
                    } else {
                        Text("Its folder \(p.root) stays on disk: only folders the harness made for a project can be deleted from here.")
                    }
                }
                Section {
                    TextField(p.name, text: $typed)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .accessibilityIdentifier("deleteProject.name")
                } header: { Text("Type \(p.name) to confirm") }
                if let error {
                    Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
                Section {
                    Button(role: .destructive) { Task { await delete(p) } } label: {
                        HStack { Spacer(); if busy { ProgressView() } else { Text("Delete project").bold() }; Spacer() }
                    }
                    .disabled(!confirmed || busy)
                    .accessibilityIdentifier("deleteProject.confirm")
                    if p.archivedAt == nil {
                        Button { Task { await archiveInstead(p) } } label: { HStack { Spacer(); Text("Archive instead"); Spacer() } }
                            .disabled(busy)
                            .accessibilityIdentifier("deleteProject.archive")
                    }
                } footer: {
                    if p.archivedAt == nil { Text("Archive keeps everything and takes it out of the list and the menu.") }
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
    }

    static func plural(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }

    private func delete(_ p: HarnessProject) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            try await Projects.remove(store.rpc, project: p, archiveChats: archiveChats, deleteFolder: deleteFolder)
            await ProjectIndex.shared.load(store, force: true)
            dismiss(); done(true)
        } catch { self.error = error.localizedDescription }
    }

    private func archiveInstead(_ p: HarnessProject) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            _ = try await Projects.archive(store.rpc, projectId: p.id, archived: true)
            await ProjectIndex.shared.load(store, force: true)
            dismiss(); done(false)
        } catch { self.error = error.localizedDescription }
    }
}
