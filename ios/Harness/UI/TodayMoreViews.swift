import SwiftUI

/// The rest of Today, native (web: the Templates, Context, Rooms and Links tabs of the
/// today bundle). Each page reads its own state so it can be opened on its own.
enum TodayMore: String, CaseIterable, Hashable, Identifiable {
    case templates = "Templates", context = "Context", rooms = "Rooms", links = "Links"
    case search = "Search chats", notifications = "Notifications"
    var id: String { rawValue }
    var icon: String {
        switch self {
        case .templates: return "doc.on.doc"
        case .context: return "square.stack.3d.up"
        case .rooms: return "person.3"
        case .links: return "link"
        case .search: return "magnifyingglass"
        case .notifications: return "bell.badge"
        }
    }
    var note: String {
        switch self {
        case .templates: return "First prompts you reuse, with their environment"
        case .context: return "What a session's model sees: tools, messages, memory"
        case .rooms: return "Share a reviewed snapshot with chosen people"
        case .links: return "Read-only links for people outside"
        case .search: return "Words, tag:name or bookmark: over your chats"
        case .notifications: return "What you are told about, quiet hours, a webhook"
        }
    }
    @ViewBuilder var page: some View {
        switch self {
        case .templates: TodayTemplatesView()
        case .context: TodayContextView()
        case .rooms: TodayRoomsView()
        case .links: TodayLinksView()
        case .search: TodayChatSearchView()
        case .notifications: TodayNotifyView()
        }
    }
}

// MARK: Templates

struct TodayTemplatesView: View {
    @Environment(HarnessStore.self) private var store
    @State private var templates: [JSONValue] = []
    @State private var environments: [JSONValue] = []
    @State private var profiles: [JSONValue] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var busy = false
    @State private var editId = ""
    @State private var name = ""
    @State private var prompt = ""
    @State private var environmentId = ""
    @State private var profileId = ""

    var body: some View {
        List {
            Section {
                Text("A template is a first prompt you reuse, with the environment and capability profile it should start in. Templates appear above the composer of every new chat. Write a blank as {{name}}, or {{name|default}}: when you use the template, a small form asks for each value first.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            Section {
                if templates.isEmpty { Text(loaded ? "No template yet. Save your first one below." : "Loading…").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                ForEach(Array(templates.enumerated()), id: \.offset) { _, t in row(t) }
            } header: { Text("Session templates") }
            Section {
                TextField("Name (Review a pull request)", text: $name)
                TextField("First prompt", text: $prompt, axis: .vertical).lineLimit(4...12)
                // Saved environments come with Runners & environments, capability profiles with Projects.
                if FeatureAvailability.shared.offers(.runners) {
                    Picker("Environment", selection: $environmentId) {
                        Text("None").tag("")
                        ForEach(Array(environments.enumerated()), id: \.offset) { _, e in
                            Text(Self.nameOf(e)).tag(e["id"]?.string ?? "")
                        }
                    }
                }
                if FeatureAvailability.shared.offers(.projects) {
                    Picker("Capability profile", selection: $profileId) {
                        Text("None").tag("")
                        ForEach(Array(profiles.enumerated()), id: \.offset) { _, p in
                            Text(Self.nameOf(p)).tag(p["id"]?.string ?? "")
                        }
                    }
                }
                HStack {
                    Button(editId.isEmpty ? "Save template" : "Save changes") { Task { await save() } }
                        .disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if !editId.isEmpty {
                        Spacer()
                        Button("Cancel") { clear() }.buttonStyle(.borderless)
                    }
                }
            } header: { Text(editId.isEmpty ? "New template" : "Edit template") }
        }
        .navigationTitle("Templates")
        .refreshable { await load() }
        .task { await load() }
    }

    private func row(_ t: JSONValue) -> some View {
        let id = t["id"]?.string ?? ""
        let where_ = [label(environments, t["environmentId"]?.string), label(profiles, t["capabilityProfileId"]?.string)].filter { !$0.isEmpty }.joined(separator: " · ")
        let blanks = (t["blanks"]?.array ?? []).compactMap { $0["name"]?.string }
        let text = t["prompt"]?.string ?? ""
        return VStack(alignment: .leading, spacing: 4) {
            Text(t["name"]?.string ?? "").font(Typo.calloutStrong)
            if !where_.isEmpty { Text(where_).font(Typo.caption).foregroundStyle(Theme.secondary) }
            if !blanks.isEmpty { Text("Asks for: \(blanks.joined(separator: ", "))").font(Typo.caption).foregroundStyle(Theme.secondary) }
            Text(text.count > 240 ? String(text.prefix(240)) + "…" : text).font(Typo.footnote).lineLimit(5)
            HStack(spacing: Space.m) {
                Button("Edit") {
                    editId = id; name = t["name"]?.string ?? ""; prompt = text
                    environmentId = t["environmentId"]?.string ?? ""; profileId = t["capabilityProfileId"]?.string ?? ""
                }
                Button("Delete", role: .destructive) { Task { await act(["action": "template.delete", "id": .string(id)]) } }
            }
            .buttonStyle(.borderless).font(Typo.footnote).disabled(busy)
        }
    }

    static func nameOf(_ v: JSONValue) -> String { v["name"]?.string ?? v["title"]?.string ?? v["id"]?.string ?? "" }

    private func label(_ list: [JSONValue], _ id: String?) -> String {
        guard let id, !id.isEmpty, let hit = list.first(where: { $0["id"]?.string == id }) else { return "" }
        return Self.nameOf(hit)
    }

    private func clear() { editId = ""; name = ""; prompt = ""; environmentId = ""; profileId = "" }

    private func load() async {
        #if DEBUG
        if Demo.isOn { templates = Demo.today["templates"]?.array ?? []; loaded = true; return }
        #endif
        do {
            let s = try await store.rpc.http("GET", "api/workbench/state")
            templates = s["templates"]?.array ?? []; loaded = true; error = nil
        } catch let e { error = e.localizedDescription }
        if environments.isEmpty, FeatureAvailability.shared.offers(.runners),
           let e = try? await HarnessEnvironments.call({ try await store.rpc.http("GET", "api/environments/state") }) {
            environments = e["environments"]?.array ?? []
        }
        if profiles.isEmpty, FeatureAvailability.shared.offers(.projects), let p = try? await store.rpc.http("GET", "api/capability-profiles/state") { profiles = p["profiles"]?.array ?? [] }
    }

    private func save() async {
        var body: [String: JSONValue] = ["action": "template.save", "name": .string(name.trimmingCharacters(in: .whitespaces)), "prompt": .string(prompt),
                                         "environmentId": .string(environmentId), "capabilityProfileId": .string(profileId)]
        if !editId.isEmpty { body["id"] = .string(editId) }
        if await act(body) { clear() }
    }

    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> Bool {
        busy = true; error = nil
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", "api/workbench/act", json: .object(body), headers: ["x-harness": "1"])
            await load()
            return true
        } catch let e { error = e.localizedDescription; return false }
    }
}

// MARK: Context

struct TodayContextView: View {
    @Environment(HarnessStore.self) private var store
    @State private var sessions: [JSONValue] = []
    @State private var sessionId = ""
    @State private var snapshot: JSONValue?
    @State private var memory: JSONValue?
    @State private var error: String?
    @State private var loading = false
    @State private var query = ""

    var body: some View {
        List {
            Section {
                Text("The last recorded tool catalog of a session and the messages as they are assembled for its model now. What was not measured stays unknown.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                Picker("Session", selection: $sessionId) {
                    Text("Choose a session").tag("")
                    ForEach(Array(sessions.enumerated()), id: \.offset) { _, s in
                        Text(s["title"]?.string ?? "Untitled").tag(s["id"]?.string ?? "")
                    }
                }
            }
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if loading { Section { ProgressView() } }
            if let s = snapshot { details(s) }
        }
        .navigationTitle("Context")
        .searchable(text: $query, prompt: "Filter tool names")
        .task {
            #if DEBUG
            if Demo.isOn { return }
            #endif
            if let s = try? await store.rpc.http("GET", "api/workbench/state") { sessions = s["sessions"]?.array ?? [] }
        }
        .task(id: sessionId) { await load() }
    }

    @ViewBuilder private func details(_ s: JSONValue) -> some View {
        let tools = s["tools"]?.array ?? []
        let known = s["toolsKnown"]?.bool == true
        Section {
            LabeledContent("Basis", value: "\(TodayView.label(s["basis"]?.string ?? "")) · \(Nod.time(s["observedAt"]?.string))")
            LabeledContent("Recorded tools", value: known ? "\(tools.count)" : "Unknown")
            LabeledContent("Message characters", value: Self.num(s["totalCharacters"]))
            LabeledContent("Model context window", value: Self.num(s["contextWindow"]))
            LabeledContent("Model", value: s["model"]?.object != nil ? "\(s["model"]?["provider"]?.string ?? "?") / \(s["model"]?["model"]?.string ?? "?")" : "unknown")
            DisclosureGroup("Reported usage from the latest answer") {
                Text(InvestigationsView.pretty(s["lastReportedUsage"] ?? .object(["status": "not reported"]))).font(Typo.codeSmall).textSelection(.enabled)
            }
        } header: { Text("Snapshot") }
        if let m = memory, m.object != nil {
            Section {
                Text("Last retrieval: \(Nod.time(m["retrievedAt"]?.string)) · \(m["characters"]?.int ?? 0) characters").font(Typo.caption).foregroundStyle(Theme.secondary)
                ForEach(Array((m["sources"]?.array ?? []).enumerated()), id: \.offset) { _, src in
                    Text("\(src["title"]?.string ?? "") · verified \(Nod.time(src["verifiedAt"]?.string))").font(Typo.footnote)
                }
            } header: { Text("Retrieved project memory") }
        }
        Section {
            let shown = tools.filter { query.isEmpty || ($0["name"]?.string ?? "").localizedCaseInsensitiveContains(query) }
            if shown.isEmpty { Text(known ? "No tool matches." : "No tool catalog was recorded.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, t in
                DisclosureGroup {
                    Text(t["description"]?.string ?? "").font(Typo.footnote)
                } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(t["name"]?.string ?? "").font(Typo.codeSmall)
                        Text("\(Self.num(t["schemaCharacters"])) schema characters").font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
            }
        } header: { Text("Recorded tools") }
        Section {
            ForEach(Array((s["components"]?.array ?? []).enumerated()), id: \.offset) { _, c in
                DisclosureGroup {
                    if let p = c["preview"]?.string, !p.isEmpty {
                        Text(p).font(Typo.codeSmall).textSelection(.enabled)
                    } else {
                        Text("Open the conversation to read this message.").font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                } label: {
                    Text("\((c["index"]?.int ?? 0) + 1). \(c["role"]?.string ?? "") · \(c["source"]?.string ?? "") · \(Self.num(c["characters"])) characters · \(c["attachments"]?.int ?? 0) non-text blocks")
                        .font(Typo.footnote)
                }
            }
        } header: { Text("Assembled message components") }
        let unknowns = (s["unknowns"]?.array ?? []).compactMap(\.string)
        if !unknowns.isEmpty {
            Section { ForEach(Array(unknowns.enumerated()), id: \.offset) { _, u in Text(u).font(Typo.caption).foregroundStyle(Theme.secondary) } }
        }
    }

    static func num(_ v: JSONValue?) -> String {
        guard let n = v?.int else { return "Unknown" }
        return n.formatted()
    }

    private func load() async {
        snapshot = nil; memory = nil; error = nil
        guard !sessionId.isEmpty else { return }
        loading = true; defer { loading = false }
        do {
            snapshot = try await store.rpc.http("GET", "api/workbench/context", query: ["sessionId": sessionId])
            if FeatureAvailability.shared.offers(.projects) {
                memory = (try? await store.rpc.http("GET", "api/project-memory/context", query: ["sessionId": sessionId]))?["context"]
            }
        } catch let e { error = e.localizedDescription }
    }
}

// MARK: Rooms

struct TodayRoomsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.openURL) private var openURL
    @State private var data: JSONValue?
    @State private var roomId = ""
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var newTitle = ""
    @State private var login = ""
    @State private var kind = "note"
    @State private var title = ""
    @State private var text = ""
    @State private var confirmed = false

    private var rooms: [JSONValue] { data?["rooms"]?.array ?? [] }
    private var room: JSONValue? { rooms.first { $0["id"]?.string == roomId } ?? rooms.first }

    var body: some View {
        List {
            Section {
                Text("Share a reviewed snapshot with selected people. Session history, files, credentials and later edits stay private unless you share the content yourself.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                HStack {
                    TextField("New room title", text: $newTitle)
                    Button("Create room") { Task { if await act(["action": "create", "title": .string(newTitle)]) != nil { newTitle = "" } } }
                        .disabled(busy || newTitle.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if let notice { Section { Text(notice).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
            if data == nil {
                Section { ProgressView() }
            } else if let room {
                if rooms.count > 1 {
                    Section {
                        Picker("Room", selection: Binding(get: { room["id"]?.string ?? "" }, set: { roomId = $0 })) {
                            ForEach(Array(rooms.enumerated()), id: \.offset) { _, r in Text(r["title"]?.string ?? "").tag(r["id"]?.string ?? "") }
                        }
                    }
                }
                roomSections(room)
            } else {
                Section { Text("Create a room to share selected work.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
        }
        .navigationTitle("Rooms")
        .refreshable { await load() }
        .task { await load() }
        .onChange(of: room?["revision"]?.int) { _, _ in confirmed = false }
        .onChange(of: room?["id"]?.string) { _, _ in confirmed = false }
    }

    @ViewBuilder private func roomSections(_ room: JSONValue) -> some View {
        let isOwner = room["isOwner"]?.bool == true
        let members = room["members"]?.array ?? []
        let owner = room["ownerLogin"]?.string ?? ""
        Section {
            HStack {
                Text(room["title"]?.string ?? "").font(Typo.calloutStrong)
                Spacer()
                DSBadge(text: isOwner ? "Owner" : "Member", tone: .neutral)
            }
            Text("Owner: \(owner) · Revision \(room["revision"]?.int ?? 0)").font(Typo.caption).foregroundStyle(Theme.secondary)
            DisclosureGroup("People (\(members.count + 1))") {
                Text("\(owner) (owner)").font(Typo.footnote)
                ForEach(Array(members.enumerated()), id: \.offset) { _, m in
                    HStack {
                        Text(m["login"]?.string ?? "").font(Typo.footnote)
                        Spacer()
                        if isOwner {
                            Button("Remove", role: .destructive) { Task { await act(["action": "member.remove", "memberId": m["id"] ?? .null]) } }
                                .buttonStyle(.borderless).disabled(busy)
                        }
                    }
                }
                if isOwner {
                    let taken = Set(members.compactMap { $0["id"]?.string } + [room["ownerId"]?.string ?? ""])
                    let people = (data?["people"]?.array ?? []).filter { !taken.contains($0["id"]?.string ?? "") }
                    if !people.isEmpty {
                        HStack {
                            Picker("Add a person", selection: $login) {
                                Text("Choose a person").tag("")
                                ForEach(Array(people.enumerated()), id: \.offset) { _, p in Text(p["login"]?.string ?? "").tag(p["login"]?.string ?? "") }
                            }
                            Button("Add") { Task { if await act(["action": "member.add", "login": .string(login)]) != nil { login = "" } } }
                                .buttonStyle(.borderless).disabled(busy || login.isEmpty)
                        }
                    }
                }
            }
        }
        Section {
            Picker("Kind", selection: $kind) {
                ForEach(["task", "artifact", "decision", "note"], id: \.self) { Text($0.capitalized).tag($0) }
            }
            .onChange(of: kind) { _, _ in confirmed = false }
            TextField("Title", text: $title).onChange(of: title) { _, _ in confirmed = false }
            TextField("Paste only the content you want this room to receive.", text: $text, axis: .vertical)
                .lineLimit(4...14)
                .onChange(of: text) { _, _ in confirmed = false }
            Toggle("I reviewed this content and want to share it with \(owner) and \(members.count) room member(s).", isOn: $confirmed)
                .font(Typo.footnote)
            Button("Share snapshot") {
                Task {
                    if await act(["action": "share", "kind": .string(kind), "title": .string(title), "body": .string(text), "sources": .array([]), "confirmShare": .bool(confirmed)]) != nil {
                        title = ""; text = ""; confirmed = false
                    }
                }
            }
            .disabled(busy || !confirmed || title.trimmingCharacters(in: .whitespaces).isEmpty || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: { Text("Share selected content") }
        ForEach(Array((room["items"]?.array ?? []).enumerated()), id: \.offset) { _, item in itemSection(item, room: room) }
    }

    @ViewBuilder private func itemSection(_ item: JSONValue, room: JSONValue) -> some View {
        let kind = item["kind"]?.string ?? ""
        Section {
            HStack {
                Text(item["title"]?.string ?? "").font(Typo.calloutStrong)
                Spacer()
                DSBadge(text: kind, tone: .neutral)
            }
            Text("\(item["authorLogin"]?.string ?? "") · \(Nod.time(item["createdAt"]?.string))").font(Typo.caption).foregroundStyle(Theme.secondary)
            if kind == "workflow" {
                workflow(item)
            } else {
                Text(item["body"]?.string ?? "").font(Typo.footnote).textSelection(.enabled)
            }
            ForEach(Array((item["sources"]?.array ?? []).enumerated()), id: \.offset) { _, src in
                if let u = Nod.safeURL(src["url"]?.string) { Button(src["label"]?.string ?? u.absoluteString) { openURL(u) }.font(Typo.footnote) }
            }
            if room["isOwner"]?.bool == true || item["authorId"]?.string == data?["actorId"]?.string {
                Button("Unshare", role: .destructive) { Task { await act(["action": "unshare", "itemId": item["id"] ?? .null]) } }.disabled(busy)
            }
        }
    }

    @ViewBuilder private func workflow(_ item: JSONValue) -> some View {
        if let d = (item["body"]?.string ?? "").data(using: .utf8), let pkg = try? JSONDecoder().decode(JSONValue.self, from: d), let steps = pkg["steps"]?.array {
            let inputs = (pkg["inputs"]?.array ?? []).compactMap { $0["label"]?.string ?? $0["name"]?.string }
            Text("Workflow, version \(pkg["version"]?.int ?? 1): \(steps.count) \(steps.count == 1 ? "step" : "steps")\(inputs.isEmpty ? "" : ", inputs \(inputs.joined(separator: ", "))").")
                .font(Typo.footnote)
            DisclosureGroup("Steps") {
                ForEach(Array(steps.enumerated()), id: \.offset) { i, s in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s["title"]?.string ?? "Step \(i + 1)").font(Typo.footnoteStrong)
                        Text(s["prompt"]?.string ?? "").font(Typo.codeSmall)
                    }
                }
            }
            Button("Add to my workflows") {
                Task {
                    busy = true; defer { busy = false }
                    do {
                        _ = try await store.rpc.http("POST", "api/missions/act", json: .object(["action": "workflow.import", "package": pkg, "from": item["authorLogin"] ?? .null]), headers: ["x-harness": "1"])
                        notice = "Added. It is in Missions, Workflows."
                    } catch let e { error = e.localizedDescription }
                }
            }
            .disabled(busy)
        } else {
            Text("This shared workflow cannot be read.").font(Typo.caption).foregroundStyle(Theme.secondary)
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { data = .object(["rooms": .array([]), "people": .array([])]); return }
        #endif
        do { data = try await store.rpc.http("GET", "api/rooms/state"); error = nil }
        catch let e { error = e.localizedDescription }
    }

    private func act(_ input: [String: JSONValue]) async -> JSONValue? {
        busy = true; error = nil; notice = nil
        defer { busy = false }
        var body = input
        if body["id"] == nil, let r = room { body["id"] = r["id"] ?? .null; body["revision"] = r["revision"] ?? .null }
        do {
            let r = try await store.rpc.http("POST", "api/rooms/act", json: .object(body), headers: ["x-harness": "1", "Origin": HarnessGate.origin(Config.baseURL)])
            await load()
            if let id = r["room"]?["id"]?.string { roomId = id }
            return r
        } catch let e { error = e.localizedDescription; return nil }
    }
}

// MARK: Links

struct TodayLinksView: View {
    /// A text to share, filled in when the page opens (a chat's Share with a link).
    struct Draft: Equatable { var kind: String; var title: String; var text: String }
    var draft: Draft? = nil
    @Environment(HarnessStore.self) private var store
    @State private var shares: [JSONValue]?
    @State private var error: String?
    @State private var busy = false
    @State private var kind = "note"
    @State private var title = ""
    @State private var text = ""
    @State private var days = 7
    @State private var confirmed = false
    @State private var made: (url: String, expiresAt: String?)?
    @State private var copied = false
    @State private var withdrawing: JSONValue?

    var body: some View {
        List {
            Section {
                Text("A link shows a copy of one chat or one text, read only, to anyone who has it, without a sign-in. It stops working when it expires or when you withdraw it. Later messages are never added to it.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if let made {
                Section {
                    Text(made.url).font(Typo.codeSmall).textSelection(.enabled)
                    Button(copied ? "Copied" : "Copy link") { TodayView.copy(made.url); copied = true }
                    if let u = URL(string: made.url) { ShareLink("Share", item: u) }
                } header: { Text("The link is ready. It is shown only now: copy it.") } footer: {
                    Text("Works until \(Self.until(made.expiresAt)).")
                }
            }
            Section {
                Picker("Shows", selection: $kind) {
                    Text("Note").tag("note"); Text("Artifact").tag("artifact"); Text("Chat").tag("session")
                }
                TextField("Title", text: $title)
                TextField("The text to share", text: $text, axis: .vertical).lineLimit(4...14)
                    .onChange(of: text) { _, _ in confirmed = false }
                Picker("Works for", selection: $days) {
                    Text("1 day").tag(1); Text("7 days").tag(7); Text("30 days").tag(30)
                }
                Toggle("I read this text. Anyone with the link may read it.", isOn: $confirmed).font(Typo.footnote)
                Button("Make the link") { Task { await create() } }
                    .disabled(busy || !confirmed || title.trimmingCharacters(in: .whitespaces).isEmpty || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } header: { Text("New link") } footer: {
                Text("To share a chat, open it and choose Share this chat with a link.")
            }
            Section {
                if let shares {
                    if shares.isEmpty { Text("No link is active.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    ForEach(Array(shares.enumerated()), id: \.offset) { _, s in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s["title"]?.string ?? "").font(Typo.callout)
                                let views = s["views"]?.int ?? 0
                                Text("\(Self.kindLabel(s["kind"]?.string)) · until \(Self.until(s["expiresAt"]?.string)) · \(views == 1 ? "1 view" : "\(views) views")")
                                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                            }
                            Spacer()
                            Button("Withdraw", role: .destructive) { withdrawing = s }.buttonStyle(.borderless).disabled(busy)
                        }
                    }
                } else {
                    ProgressView()
                }
            } header: { Text("Active links") }
        }
        .navigationTitle("Links")
        .refreshable { await load() }
        .task { await load() }
        .onAppear {
            if let draft, title.isEmpty, text.isEmpty { kind = draft.kind; title = draft.title; text = draft.text; confirmed = false }
        }
        .confirmationDialog("Withdraw this link? It stops working at once.", isPresented: Binding(get: { withdrawing != nil }, set: { if !$0 { withdrawing = nil } }), titleVisibility: .visible) {
            Button("Withdraw", role: .destructive) { if let s = withdrawing { Task { await revoke(s) } } }
            Button("Keep", role: .cancel) { withdrawing = nil }
        }
    }

    static func kindLabel(_ k: String?) -> String { k == "session" ? "Chat" : k == "artifact" ? "Artifact" : "Note" }

    static func until(_ iso: String?) -> String {
        guard let d = Nod.date(iso) else { return "?" }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { shares = []; return }
        #endif
        do { shares = try await store.rpc.http("GET", "api/shares/state")["shares"]?.array ?? []; error = nil }
        catch let e { error = e.localizedDescription }
    }

    private func create() async {
        busy = true; error = nil; copied = false
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "api/shares/act",
                                             json: .object(["action": "create", "kind": .string(kind), "title": .string(title), "body": .string(text),
                                                            "days": .number(Double(days)), "confirmShare": .bool(confirmed)]),
                                             headers: ["x-harness": "1", "Origin": HarnessGate.origin(Config.baseURL)])
            var url = r["url"]?.string ?? ""
            if url.hasPrefix("/") { url = Config.baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + url }
            made = (url, r["share"]?["expiresAt"]?.string)
            title = ""; text = ""; kind = "note"; confirmed = false
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func revoke(_ s: JSONValue) async {
        busy = true; defer { busy = false; withdrawing = nil }
        do {
            _ = try await store.rpc.http("POST", "api/shares/act", json: .object(["action": "revoke", "id": s["id"] ?? .null]), headers: ["x-harness": "1", "Origin": HarnessGate.origin(Config.baseURL)])
            made = nil
            await load()
        } catch let e { error = e.localizedDescription }
    }
}
