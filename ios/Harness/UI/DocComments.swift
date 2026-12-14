import SwiftUI

/// The comments of a doc, as Claude Docs' margin: threads with the text they are about, their
/// messages, Reply, Resolve, Reopen and Delete, and a new comment on the selected block.
/// "@Vertex" in a comment makes the agent answer in the thread (server side).
struct DocCommentsPanel: View {
    var model: DocEditorModel
    var editing: Bool

    @State private var showResolved = false
    @State private var draftText = ""
    @State private var replies: [String: String] = [:]
    @State private var busy = false
    @State private var deleting: DocComment?

    private var shown: [DocComment] {
        let order = Dictionary(model.allBlocks.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { a, _ in a })
        return model.comments.filter { showResolved || !$0.resolved }
            .sorted { (order[$0.blockId] ?? Int.max, $0.createdAt ?? .distantPast) < (order[$1.blockId] ?? Int.max, $1.createdAt ?? .distantPast) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Comments").font(.headline)
                    Spacer()
                    if model.comments.contains(where: { $0.resolved }) {
                        Button(showResolved ? "Hide resolved" : "Show resolved") { showResolved.toggle() }
                            .font(.caption).buttonStyle(.borderless)
                    }
                }
                if let draft = model.draft { draftCard(draft) }
                if shown.isEmpty && model.draft == nil {
                    Text(editing ? "Select text and tap Comment to start a thread. Write @Vertex to ask the agent."
                                 : "No comments yet.")
                        .font(.callout).foregroundStyle(Theme.tertiary)
                }
                ForEach(shown) { c in card(c) }
            }
            .padding(16)
        }
        .background(Theme.bg)
        .confirmationDialog("Delete this comment thread?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            presenting: deleting) { c in
            Button("Delete thread", role: .destructive) { Task { await model.comment(["action": "delete", "comment": .string(c.id)]) } }
        }
    }

    private func quote(_ text: String) -> some View {
        Text("re: " + text).font(.caption).foregroundStyle(Theme.secondary).lineLimit(3)
            .padding(.leading, 8)
            .overlay(alignment: .leading) { Rectangle().fill(Theme.warn).frame(width: 2) }
    }

    private func draftCard(_ draft: DocDraft) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !draft.quote.isEmpty { quote(draft.quote) }
            TextField("Comment, or @Vertex to ask the agent", text: $draftText, axis: .vertical)
                .lineLimit(1...6)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("doc.comment.draft")
            HStack {
                Spacer()
                Button("Cancel") { model.draft = nil; draftText = "" }.buttonStyle(.borderless)
                Button("Comment") {
                    let text = draftText
                    Task {
                        busy = true
                        let ok = await model.comment(["action": "add", "blockId": .string(draft.blockId), "quote": .string(draft.quote), "text": .string(text)])
                        busy = false
                        if ok { model.draft = nil; draftText = "" }
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy || draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.brand, lineWidth: 1))
    }

    private func card(_ c: DocComment) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.hasTabs, let t = model.tab(holding: c.blockId), t.id != model.tabId {
                Button { model.openTab(t.id) } label: {
                    Label("In \(t.name)", systemImage: "rectangle.stack").font(.caption)
                }
                .buttonStyle(.borderless)
                .help("Open the tab")
            }
            if !c.quote.isEmpty { quote(c.quote) }
            ForEach(c.messages) { m in message(m) }
            if model.waiting?.commentId == c.id {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text("Vertex is working on it...").font(.caption).foregroundStyle(Theme.secondary)
                }
            }
            if c.resolved {
                HStack {
                    Text("Resolved").font(.caption).foregroundStyle(Theme.tertiary)
                    Spacer()
                    Button("Reopen") { Task { await model.comment(["action": "reopen", "comment": .string(c.id)]) } }
                        .font(.caption).buttonStyle(.borderless)
                }
            } else {
                HStack(spacing: 8) {
                    TextField("Reply", text: Binding(get: { replies[c.id] ?? "" }, set: { replies[c.id] = $0 }), axis: .vertical)
                        .lineLimit(1...5)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { send(c) }
                    Button { send(c) } label: { Image(systemName: "arrow.up.circle.fill").font(.title3) }
                        .buttonStyle(.borderless)
                        .disabled((replies[c.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityLabel("Send reply")
                }
                HStack {
                    Button("Resolve", systemImage: "checkmark") { Task { await model.comment(["action": "resolve", "comment": .string(c.id)]) } }
                    Spacer()
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = c }
                }
                .font(.caption)
                .buttonStyle(.borderless)
            }
        }
        .padding(12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .accessibilityIdentifier("doc.comment.\(c.id)")
    }

    private func message(_ m: DocMessage) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                ZStack {
                    Circle().fill(m.isAgent ? Theme.brand : Theme.sunken)
                    if m.isAgent {
                        Image(systemName: "sparkle").font(.ui(size: 10, weight: .bold)).foregroundStyle(.white)
                    } else {
                        Text(String((m.name.isEmpty ? "You" : m.name).prefix(1)).uppercased()).font(.ui(size: 10, weight: .semibold))
                    }
                }
                .frame(width: 20, height: 20)
                Text(m.isAgent ? "Vertex" : (m.name.isEmpty ? "You" : m.name)).font(.caption.weight(.semibold))
                Text(Ago.text(m.at)).font(.caption2).foregroundStyle(Theme.tertiary)
            }
            Text(m.text).font(.callout).textSelection(.enabled)
        }
    }

    private func send(_ c: DocComment) {
        let text = (replies[c.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        Task {
            if await model.comment(["action": "reply", "comment": .string(c.id), "text": .string(text)]) { replies[c.id] = "" }
        }
    }
}
