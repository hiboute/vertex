#if os(iOS)
import SwiftUI

/// The comments of a page (web: the viewer's Comments column): the open threads, change requests
/// first, each with its spots, its messages, Reply, Resolve, Change request, Ask Vertex and
/// Delete; a new comment on the whole page; "Fix with Vertex" for the open change requests; and
/// the resolved ones on request. Pinning a comment to a spot is done in the web viewer.
struct ArtifactCommentsSheet: View {
    let artifactId: String
    let title: String
    /// The version shown, which a new comment is written on.
    let version: Int?

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var comments: [ArtifactComment] = []
    @State private var loaded = false
    @State private var showResolved = false
    @State private var text = ""
    @State private var asksChange = false
    @State private var replies: [String: String] = [:]
    @State private var busy = false
    @State private var error: String?
    @State private var notice: String?

    private var open: [ArtifactComment] {
        comments.filter { !$0.resolved }.sorted { ($0.request ? 0 : 1, $0.n) < ($1.request ? 0 : 1, $1.n) }
    }
    private var done: [ArtifactComment] { comments.filter(\.resolved).sorted { $0.n < $1.n } }
    private var requests: Int { open.filter(\.request).count }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger).accessibilityIdentifier("comments.error") }
                    if let notice { Label(notice, systemImage: "checkmark.circle").font(Typo.footnote).foregroundStyle(Theme.success).accessibilityIdentifier("comments.notice") }
                    if requests > 0 {
                        Section {
                            Button(requests == 1 ? "Fix with Vertex" : "Fix \(requests) requests with Vertex", systemImage: "wand.and.stars") { Task { await fix(nil) } }
                                .disabled(busy)
                                .accessibilityIdentifier("comments.fix")
                        } footer: {
                            Text("The chat that made the page reads the change requests, makes a new version and answers in each comment.")
                        }
                    }
                    newComment
                    Section {
                        if loaded && open.isEmpty {
                            Text(done.isEmpty ? "Ask for a change or note something about the page. Vertex reads the comments and can fix what you ask." : "No open comments.")
                                .font(Typo.callout).foregroundStyle(Theme.tertiary)
                        }
                        ForEach(open) { thread($0) }
                    } header: {
                        Text(open.isEmpty ? "Open" : "Open (\(open.count))")
                    }
                    if !done.isEmpty {
                        Section {
                            MissionToggleRow(label: "Show resolved (\(done.count))", isOn: $showResolved)
                            if showResolved { ForEach(done) { thread($0) } }
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .disabled(busy && !loaded)
            .overlay { if !loaded && error == nil { ProgressView() } }
            .navigationTitle("Comments")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .refreshable { await load() }
            .task {
                await load()
                // The agent answers while the sheet is open: read again now and then.
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(8))
                    if !busy { await load() }
                }
            }
        }
    }

    private var newComment: some View {
        Section {
            TextField("Add a comment", text: $text, axis: .vertical)
                .lineLimit(2...8)
                .accessibilityIdentifier("comments.text")
            MissionToggleRow(label: "Change request", isOn: $asksChange)
            Button("Post", systemImage: "paperplane") { Task { await post() } }
                .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("comments.post")
        } header: {
            Text("New comment")
        } footer: {
            Text("On the whole page\(version.map { ", version \($0)" } ?? ""). A change request is something Vertex can fix.")
        }
    }

    @ViewBuilder private func thread(_ c: ArtifactComment) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.xs) {
                Text("#\(c.n)").font(Typo.calloutStrong)
                if c.request && !c.resolved { DSBadge(text: "Change request", tone: .warn) }
                if c.resolved { DSBadge(text: "Resolved", tone: .neutral) }
                Spacer()
                if let v = c.version { Text("Version \(v)").font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
            if !c.spots.isEmpty {
                Label(c.spots.map(\.name).joined(separator: ", "), systemImage: "mappin")
                    .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2)
            }
            ForEach(c.messages) { m in
                VStack(alignment: .leading, spacing: 2) {
                    Text([m.fromAgent ? "Vertex" : (m.name.isEmpty ? "You" : m.name), m.at.map { Ago.text($0) }].compactMap { $0 }.joined(separator: " \u{00B7} "))
                        .font(Typo.caption).foregroundStyle(m.fromAgent ? Theme.brand : Theme.tertiary)
                    Text(m.text).font(Typo.callout).textSelection(.enabled)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityIdentifier("comments.thread.\(c.n)")
        if c.resolved {
            HStack(spacing: Space.l) {
                Button("Reopen") { Task { await act(["action": "reopen", "comment": .string(c.id)]) } }
                Button("Delete", role: .destructive) { Task { await act(["action": "delete", "comment": .string(c.id)]) } }
            }
            .buttonStyle(.borderless).font(Typo.calloutStrong).disabled(busy)
        } else {
            TextField("Reply", text: Binding(get: { replies[c.id] ?? "" }, set: { replies[c.id] = $0 }), axis: .vertical)
                .lineLimit(1...6)
            HStack(spacing: Space.l) {
                let reply = (replies[c.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !reply.isEmpty {
                    Button("Reply") { Task { await answer(c, resolve: false) } }
                }
                Button("Resolve") {
                    Task { if reply.isEmpty { await act(["action": "resolve", "comment": .string(c.id)]) } else { await answer(c, resolve: true) } }
                }
                Menu {
                    Button(c.request ? "Not a change request" : "Change request", systemImage: "wand.and.stars") {
                        Task { await act(["action": "request", "comment": .string(c.id), "request": .bool(!c.request)]) }
                    }
                    Button("Ask Vertex", systemImage: "bubble.left.and.text.bubble.right") { Task { await fix(c.id) } }
                    Button("Delete", systemImage: "trash", role: .destructive) { Task { await act(["action": "delete", "comment": .string(c.id)]) } }
                } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel("More for comment \(c.n)")
            }
            .buttonStyle(.borderless).font(Typo.calloutStrong).disabled(busy)
        }
    }

    private func load() async {
        do { comments = try await ArtifactComments.list(store.rpc, id: artifactId); error = nil }
        catch { if !loaded { self.error = error.localizedDescription } }
        loaded = true
    }

    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> Bool {
        busy = true
        defer { busy = false }
        notice = nil
        do { comments = try await ArtifactComments.act(store.rpc, id: artifactId, body); error = nil; return true }
        catch { self.error = error.localizedDescription; return false }
    }

    private func post() async {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: JSONValue] = ["action": "add", "text": .string(t), "anchors": [], "request": .bool(asksChange)]
        if let version { body["version"] = .number(Double(version)) }
        if await act(body) { text = ""; asksChange = false }
    }

    private func answer(_ c: ArtifactComment, resolve: Bool) async {
        let t = (replies[c.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: JSONValue] = ["action": "reply", "comment": .string(c.id), "text": .string(t)]
        if resolve { body["resolve"] = true }
        if await act(body) { replies[c.id] = nil }
    }

    private func fix(_ comment: String?) async {
        busy = true
        defer { busy = false }
        do {
            let n = try await ArtifactComments.fix(store.rpc, id: artifactId, comment: comment)
            error = nil
            notice = n > 1 ? "Asked Vertex to make the \(n) changes. It answers in each comment." : "Asked Vertex to make the change. It answers in the comment."
        } catch { self.error = error.localizedDescription }
    }
}
#endif
