import SwiftUI

/// Investigations as a native screen (web: the reverse-engineer plugin's investigation-lab).
/// Evidence notebooks: sourced claims (observations, inferences), unresolved questions,
/// the evidence each REA session retained, and the notebook's revisions.
/// Routes: /api/investigation-lab/state, act, evidence, export.
struct InvestigationsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var data: JSONValue?
    @State private var id = ""
    @State private var error: String?
    @State private var busy = false
    @State private var tab = Tab.claims
    @State private var confirmDelete = false
    @State private var exported: URL?
    @State private var evidence: Shown?
    @State private var revision = ""
    // forms
    @State private var title = ""
    @State private var sessionId = ""
    @State private var kind = "observation"
    @State private var claim = ""
    @State private var sources = ""
    @State private var limitations = ""
    @State private var question = ""
    @State private var wouldResolve = ""
    @State private var resolveSource: [String: String] = [:]

    enum Tab: String, CaseIterable { case claims = "Claims", unknowns = "Unknowns", evidence = "Evidence", history = "History" }
    struct Shown: Identifiable { var id: String; var text: String }

    private var notebooks: [JSONValue] { data?["notebooks"]?.array ?? [] }
    private var notebook: JSONValue? { id.isEmpty ? nil : data?["notebook"] }
    private var recentSessions: [SessionSummary] {
        store.sessions.values.filter { !$0.isChild }.sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }.prefix(20).map { $0 }
    }

    var body: some View {
        NavigationStack {
            PageForm {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                Section {
                    Picker("Investigation", selection: $id) {
                        Text("New investigation").tag("")
                        ForEach(notebooks.compactMap { n in n["id"]?.string.map { ($0, n["title"]?.string ?? $0) } }, id: \.0) { nid, t in
                            Text(t).tag(nid)
                        }
                    }
                    Button("Start investigation") { Task { await start() } }
                } footer: {
                    Text("Evidence, observations, inferences, and unresolved questions. Each REA session has its own analysis worker.")
                }
                if id.isEmpty {
                    createSection
                } else if let n = notebook, n["id"]?.string == id {
                    notebookSections(n)
                } else {
                    Section { ProgressView() }
                }
            }
            .navigationTitle("Investigations")
            .toolbar { DoneToolbarItem(placement: .cancellationAction, action: close) }
            .refreshable { await load() }
            .pageActions(refresh: { await load() })
            .task(id: id) {
                #if DEBUG
                if Demo.isOn { data = Demo.investigations; return }
                #endif
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
            .onChange(of: id) { _, _ in evidence = nil; revision = ""; exported = nil }
            .confirmationDialog("Delete this notebook and retained evidence?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete notebook", role: .destructive) { Task { await act("delete") } }
            } message: { Text("Export it first if needed.") }
            .sheet(item: $evidence) { e in
                NavigationStack {
                    ScrollView {
                        Text(e.text).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(Space.l)
                    }
                    .navigationTitle("Evidence")
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { evidence = nil } } }
                }
                .dsSheet()
            }
        }
    }

    // MARK: sections

    @ViewBuilder private var createSection: some View {
        Section {
            TextField("Investigation title", text: $title)
            Picker("Owning chat session", selection: $sessionId) {
                Text("Choose").tag("")
                ForEach(recentSessions) { s in Text(s.title ?? s.id).lineLimit(1).tag(s.id) }
            }
            TextField("Or paste a session id", text: $sessionId).autocorrectionDisabled()
            Button(busy ? "Creating…" : "Create notebook") {
                Task { await act("create", ["title": .string(title), "sessionId": .string(sessionId)]) }
            }
            .disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty || sessionId.isEmpty)
        } header: { Text("New notebook") }
    }

    @ViewBuilder private func notebookSections(_ n: JSONValue) -> some View {
        let owner = n["sessionId"]?.string ?? ""
        Section {
            Text(n["title"]?.string ?? "").font(Typo.bodyStrong)
            Text("Session \(owner) · revision \(n["revision"]?.int ?? 0)").font(Typo.caption).foregroundStyle(Theme.secondary)
            Button("Open owning chat") { close(); store.open(owner) }.disabled(owner.isEmpty)
            if let exported {
                ShareLink(item: exported) { Label("Share exported notebook", systemImage: "square.and.arrow.up") }
            } else {
                Button("Export evidence notebook") { Task { await export() } }.disabled(busy)
            }
            Button("Delete notebook", role: .destructive) { confirmDelete = true }.disabled(busy)
        }
        Section {
            #if os(macOS)
            Segmented(options: Tab.allCases.map { ($0.rawValue, $0.rawValue) },
                      selection: Binding(get: { tab.rawValue }, set: { tab = Tab(rawValue: $0) ?? .claims }))
            #else
            Picker("Show", selection: $tab) {
                ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            #endif
        }
        switch tab {
        case .claims: claims(n)
        case .unknowns: unknowns(n)
        case .evidence: evidenceList(n)
        case .history: history(n)
        }
    }

    @ViewBuilder private func claims(_ n: JSONValue) -> some View {
        Section {
            let list = n["claims"]?.array ?? []
            if list.isEmpty { Text("No claims yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(list.enumerated()), id: \.offset) { _, c in
                VStack(alignment: .leading, spacing: 4) {
                    Text(c["kind"]?.string == "observation" ? "Observation" : "Inference").font(Typo.captionStrong).foregroundStyle(Theme.brand)
                    Text(c["text"]?.string ?? "").font(Typo.callout).textSelection(.enabled)
                    Text(c["limitations"]?.string ?? "No limitations recorded.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    ForEach(c["sources"]?.array?.compactMap(\.string) ?? [], id: \.self) { s in
                        if let u = URL(string: s), ["http", "https"].contains(u.scheme ?? "") {
                            Button(s) { openURL(u) }.font(Typo.caption).buttonStyle(.plain).foregroundStyle(Theme.brand)
                        } else {
                            Text(s).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled)
                        }
                    }
                }
                .swipeActions {
                    Button("Remove", role: .destructive) { Task { await act("claim.remove", ["itemId": c["id"] ?? .null]) } }
                }
                .contextMenu {
                    Button("Remove claim", role: .destructive) { Task { await act("claim.remove", ["itemId": c["id"] ?? .null]) } }
                }
            }
        } header: { Text("Claims") }
        Section {
            Picker("Claim type", selection: $kind) {
                Text("Observation").tag("observation")
                Text("Inference").tag("inference")
            }
            TextField("Claim", text: $claim, axis: .vertical).lineLimit(2...6)
            TextField("Sources, one per line: evidence:<ID>, session:<ID>, file:<path>, or https://", text: $sources, axis: .vertical)
                .lineLimit(2...6).autocorrectionDisabled()
            TextField("Limitations", text: $limitations, axis: .vertical).lineLimit(1...4)
            Button("Add sourced claim") {
                Task {
                    let list = sources.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                    if await act("claim.add", ["kind": .string(kind), "text": .string(claim), "sources": .array(list.map { .string($0) }),
                                               "limitations": .string(limitations)]) {
                        claim = ""; sources = ""; limitations = ""
                    }
                }
            }
            .disabled(busy || claim.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: { Text("Add a claim") }
    }

    @ViewBuilder private func unknowns(_ n: JSONValue) -> some View {
        Section {
            let list = n["unknowns"]?.array ?? []
            if list.isEmpty { Text("No open questions.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(list.enumerated()), id: \.offset) { _, u in
                let uid = u["id"]?.string ?? ""
                VStack(alignment: .leading, spacing: 4) {
                    Text(u["question"]?.string ?? "").font(Typo.calloutStrong)
                    if let w = u["wouldResolve"]?.string { Text(w).font(Typo.footnote) }
                    Text(u["status"]?.string ?? "").font(Typo.caption).foregroundStyle(Theme.secondary)
                    if u["status"]?.string == "open" {
                        TextField("evidence:<ID> or https://…", text: Binding(get: { resolveSource[uid] ?? "" }, set: { resolveSource[uid] = $0 }))
                            .autocorrectionDisabled().font(Typo.footnote)
                        Button("Resolve with evidence") {
                            Task {
                                if await act("unknown.resolve", ["itemId": .string(uid), "source": .string(resolveSource[uid] ?? "")]) {
                                    resolveSource[uid] = nil
                                }
                            }
                        }
                        .disabled(busy || (resolveSource[uid] ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
                    } else if let s = u["source"]?.string {
                        Text(s).font(Typo.codeSmall).foregroundStyle(Theme.secondary)
                    }
                }
            }
        } header: { Text("Unresolved questions") }
        Section {
            TextField("Unresolved question", text: $question, axis: .vertical).lineLimit(1...4)
            TextField("Evidence that would resolve it", text: $wouldResolve, axis: .vertical).lineLimit(1...4)
            Button("Track unknown") {
                Task {
                    if await act("unknown.add", ["question": .string(question), "wouldResolve": .string(wouldResolve)]) {
                        question = ""; wouldResolve = ""
                    }
                }
            }
            .disabled(busy || question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: { Text("Track a question") }
    }

    @ViewBuilder private func evidenceList(_ n: JSONValue) -> some View {
        Section {
            let list = n["evidence"]?.array ?? []
            if list.isEmpty { Text("No evidence retained yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(list.enumerated()), id: \.offset) { _, e in
                let eid = e["id"]?.string ?? ""
                Button {
                    Task { await inspect(eid) }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e["tool"]?.string ?? "").font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                        Text("\(e["at"]?.string ?? "") · evidence:\(eid)").font(Typo.caption).foregroundStyle(Theme.secondary)
                        Text("SHA-256 \(e["sha256"]?.string ?? "")").font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
        } header: { Text("Evidence") } footer: { Text("Tap an item to inspect what the tool returned.") }
    }

    @ViewBuilder private func history(_ n: JSONValue) -> some View {
        let versions = n["history"]?.array ?? []
        Section {
            Picker("Compare with revision", selection: $revision) {
                Text("Choose a revision").tag("")
                ForEach(Array(versions.enumerated()), id: \.offset) { _, v in
                    let r = v["revision"]?.int.map(String.init) ?? v["revision"]?.string ?? ""
                    Text("\(r) · \(v["at"]?.string ?? "")").tag(r)
                }
            }
            if let old = versions.first(where: { ($0["revision"]?.int.map(String.init) ?? $0["revision"]?.string) == revision }) {
                let now = Set((n["claims"]?.array ?? []).compactMap { $0["id"]?.string })
                let then = Set((old["claims"]?.array ?? []).compactMap { $0["id"]?.string })
                Text("\(now.subtracting(then).count) claims added; \(then.subtracting(now).count) removed since revision \(revision).")
                    .font(Typo.callout)
                let oldClaims = (old["claims"]?.array ?? []).filter { !now.contains($0["id"]?.string ?? "") }
                ForEach(Array(oldClaims.enumerated()), id: \.offset) { _, c in
                    Text("Removed: \(c["text"]?.string ?? "")").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                let newClaims = (n["claims"]?.array ?? []).filter { !then.contains($0["id"]?.string ?? "") }
                ForEach(Array(newClaims.enumerated()), id: \.offset) { _, c in
                    Text("Added: \(c["text"]?.string ?? "")").font(Typo.footnote)
                }
            }
        } header: { Text("History") }
    }

    // MARK: actions

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            data = try await store.rpc.http("GET", "api/investigation-lab/state", query: id.isEmpty ? [:] : ["id": id])
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    /// Starts an REA chat (agent preset reverse-engineer) in the default workspace and opens it.
    private func start() async {
        guard let w = store.defaultWorkspaceId else { error = "Add a workspace first."; return }
        do {
            let sid = try await store.createSession(in: w, agentPreset: "reverse-engineer")
            close(); store.open(sid)
        } catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func act(_ action: String, _ fields: [String: JSONValue] = [:]) async -> Bool {
        busy = true; error = nil
        defer { busy = false }
        var body = fields
        body["action"] = .string(action)
        body["id"] = .string(id)
        if let r = notebook?["revision"] { body["expectedRevision"] = r }
        do {
            let out = try await store.rpc.http("POST", "api/investigation-lab/act", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
            if out["deleted"]?.bool == true { id = ""; await load(); return true }
            if let nid = out["notebook"]?["id"]?.string, nid != id { id = nid; title = ""; sessionId = "" }
            await load()
            return true
        } catch let e {
            error = e.localizedDescription
            return false
        }
    }

    private func inspect(_ eid: String) async {
        do {
            let v = try await store.rpc.http("GET", "api/investigation-lab/evidence", query: ["id": id, "evidence": eid])
            evidence = Shown(id: eid, text: Self.pretty(v["evidence"]?["result"] ?? .null))
        } catch let e { error = e.localizedDescription }
    }

    private func export() async {
        busy = true; defer { busy = false }
        do {
            exported = try await store.rpc.download("api/investigation-lab/export", query: ["id": id],
                                                    filename: "investigation-\(id).json", folder: "investigation-\(id)", htmlIsSignIn: false)
        } catch let e { error = e.localizedDescription }
    }

    static func pretty(_ v: JSONValue) -> String {
        if let s = v.string { return s }
        guard let data = try? v.encoded(), let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
              let out = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed]) else { return "" }
        return String(decoding: out, as: UTF8.self)
    }
}
