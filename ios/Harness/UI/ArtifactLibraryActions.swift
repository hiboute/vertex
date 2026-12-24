import SwiftUI

// The Artifacts page's Rename and Delete (web: artifacts client.js ArtifactsPage, its ⋯ on each
// card; POST /api/artifacts/act {action: rename | remove}), and its filter by project.

extension ArtifactLibrary {
    /// Renames an artifact; the title the server kept.
    @MainActor @discardableResult
    static func rename(_ rpc: RPCClient, id: String, title: String) async throws -> String {
        #if DEBUG
        if Demo.isOn { return title }
        #endif
        let v = try await rpc.http("POST", "api/artifacts/act", json: ["action": "rename", "id": .string(id), "title": .string(title)])
        return v["artifact"]?["title"]?.string ?? title
    }

    /// Deletes an artifact and all its versions (its comments and page data go with it).
    @MainActor static func remove(_ rpc: RPCClient, id: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        try await rpc.http("POST", "api/artifacts/act", json: ["action": "remove", "id": .string(id)])
    }

    /// The project a file is filed under in the filter: its id and its name (one name per id on a
    /// harness; both, so files that share an id under other names still keep apart).
    static func projectKey(_ f: ProjectFile) -> String { f.projectId + "\n" + projectName(f) }

    static func projectName(_ f: ProjectFile) -> String { f.projectName.isEmpty ? "No project" : f.projectName }

    struct ProjectChoice: Identifiable, Equatable { var key: String; var name: String; var id: String { key } }

    /// The projects the artifacts are in, as the web's filter lists them, by name.
    static func projects(_ files: [ProjectFile]) -> [ProjectChoice] {
        var seen: [String: String] = [:]
        for f in files where f.kind != "knowledge" { seen[projectKey(f)] = projectName(f) }
        return seen.map { ProjectChoice(key: $0.key, name: $0.value) }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The project id of a filter's key ("" for no project).
    static func projectId(ofKey key: String) -> String { String(key.split(separator: "\n", omittingEmptySubsequences: false).first ?? "") }
}

/// Rename and Delete on a library card: a long press opens them; Rename asks for the new title,
/// Delete asks first. `changed` is told of the new title, or nil once the artifact is gone.
struct ArtifactLibraryActions: ViewModifier {
    let file: ProjectFile
    let changed: (String?) -> Void

    @Environment(HarnessStore.self) private var store
    @State private var renaming = false
    @State private var title = ""
    @State private var confirmDelete = false

    func body(content: Content) -> some View {
        content
            .contextMenu {
                Button("Rename", systemImage: "pencil") { title = file.title; renaming = true }
                    .accessibilityIdentifier("artifacts.rename")
                Button("Delete", systemImage: "trash", role: .destructive) { confirmDelete = true }
                    .accessibilityIdentifier("artifacts.delete")
            }
            .alert("Rename artifact", isPresented: $renaming) {
                TextField("Title", text: $title)
                Button("Cancel", role: .cancel) {}
                Button("Rename") { rename() }
            }
            .confirmationDialog("Delete “\(file.title)” and all its versions?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { remove() }
            } message: { Text("This cannot be undone.") }
    }

    private func rename() {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, t != file.title else { return }
        Task {
            do { changed(try await ArtifactLibrary.rename(store.rpc, id: file.id, title: t)) }
            catch { store.report(error) }
        }
    }

    private func remove() {
        Task {
            do { try await ArtifactLibrary.remove(store.rpc, id: file.id); changed(nil) }
            catch { store.report(error) }
        }
    }
}

extension View {
    /// Rename and Delete on an artifact card of the library.
    func artifactLibraryActions(_ file: ProjectFile, changed: @escaping (String?) -> Void) -> some View {
        modifier(ArtifactLibraryActions(file: file, changed: changed))
    }
}

/// The filter by project of the Artifacts page: all projects, or one (its artifacts only).
struct ArtifactProjectFilterMenu: View {
    let files: [ProjectFile]
    /// nil: all projects; otherwise a key of `ArtifactLibrary.projectKey`.
    @Binding var project: String?

    var body: some View {
        let projects = ArtifactLibrary.projects(files)
        if projects.count > 1 || project != nil {
            Picker("Project", selection: $project) {
                Text("All projects").tag(String?.none)
                ForEach(projects) { p in Text(p.name).tag(Optional(p.key)) }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("artifacts.project")
        }
    }
}
