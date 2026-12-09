import SwiftUI

/// A project's code, on the project page of the iPhone, the iPad and the Mac: the GitHub
/// repository the project is linked to (a project that is a folder of its own), and New code
/// session, which starts from that repository in a sandbox of its own: a Coder workspace named
/// after the repository (`infra-5c9ce5d0`). A project that is a repository's folder (added from
/// Knowledge on the web) starts its code sessions in that folder.
struct ProjectCodeSection: View {
    var project: HarnessProject
    var newCode: (ProjectCodeStart) -> Void
    /// Opens the repository picker. The sheet is presented by the page, not from inside the List:
    /// a sheet attached to a List section is dropped when the list redraws (it opened and closed at once).
    var pickRepo: () -> Void
    var saving: Bool
    var error: String?

    var body: some View {
        Section {
            if project.isRepository {
                Label("This project is a repository's folder: its code sessions start there.", systemImage: "folder")
                    .font(Typo.callout).foregroundStyle(Theme.secondary)
            } else {
                Button(action: pickRepo) { repoRow }
                    .foregroundStyle(Theme.ink)
                    .disabled(saving)
                    .accessibilityIdentifier("project.repo")
            }
            if let start = ProjectCodeStart(project) {
                Button { newCode(start) } label: {
                    Label("New code session", systemImage: "chevron.left.forwardslash.chevron.right").frame(maxWidth: .infinity)
                }
                .buttonStyle(.ds(.secondary))
                .accessibilityIdentifier("project.newCode")
            }
            if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
        } header: {
            Text("Code sessions")
        } footer: {
            if !project.isRepository {
                Text(project.repo.isEmpty
                     ? "Link a GitHub repository to start code sessions from it, each in a Coder workspace named after it."
                     : "Code sessions start from \(project.repo) in a Coder workspace of their own, named after it.")
            }
        }
    }

    private var repoRow: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "book.closed").foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text("Code sessions").font(Typo.body)
                Text(project.repo.isEmpty ? "None linked" : project.repo)
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            Spacer(minLength: 0)
            if saving { RingSpinner(size: 14, color: Theme.brand) }
            else { Text(project.repo.isEmpty ? "Link" : "Change").font(Typo.calloutStrong).foregroundStyle(Theme.brand) }
        }
        .contentShape(Rectangle())
    }
}

/// Picks one repository of the harness's GitHub account (or none) for a project.
struct RepoLinkSheet: View {
    var current: String
    var done: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            RepoPicker(picked: Binding(
                get: { current.isEmpty ? [] : [current] },
                set: { next in done(next.last(where: { $0 != current }) ?? (next.isEmpty ? "" : current)) }
            ))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .navigationTitle("Link a repository")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        #if os(iOS)
        .presentationDetents([.medium, .large])
        #else
        .frame(minWidth: 380, minHeight: 440)
        #endif
    }
}
