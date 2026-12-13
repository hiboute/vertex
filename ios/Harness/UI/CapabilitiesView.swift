import SwiftUI

/// "Capabilities" as a native screen (web: capability-profiles): profiles that choose the
/// tools a session may use, and binding one to a session before it starts.
struct CapabilitiesView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose

    @State private var state: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var editing: Profile?
    @State private var sessionId = ""
    @State private var profileId = ""
    @State private var discovery: String?
    @State private var deleting: Profile?

    struct Profile: Identifiable {
        var id: String
        var revision: Int
        var name: String
        var mode: String
        var lazyTools: Bool
        var tools: [String]
        /// false: a limited profile without the conversation tools (kept as it is on save).
        var conversationTools = true
        init(_ v: JSONValue) {
            id = v["id"]?.string ?? ""; revision = v["revision"]?.double.map { Int($0) } ?? 0
            name = v["name"]?.string ?? ""; mode = v["mode"]?.string ?? "limited"
            lazyTools = v["lazyTools"]?.bool ?? true; tools = (v["tools"]?.array ?? []).compactMap(\.string)
            conversationTools = v["conversationTools"]?.bool ?? true
        }
        init() { id = ""; revision = 0; name = ""; mode = "limited"; lazyTools = true; tools = [] }
    }

    private var profiles: [Profile] { (state?["profiles"]?.array ?? []).map(Profile.init).filter { !$0.id.isEmpty } }
    private var sessions: [JSONValue] { state?["sessions"]?.array ?? [] }

    var body: some View {
        NavigationStack {
            List {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                Section {
                    if state != nil && profiles.isEmpty {
                        Text("Make a profile to choose the tools a session may use.").foregroundStyle(Theme.tertiary)
                    }
                    ForEach(profiles) { p in
                        Button { editing = p } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(Typo.body)
                                Text("\(p.mode == "limited" ? "Selected tools only" : "Normal tool permissions") · revision \(p.revision)")
                                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                                Text(p.lazyTools ? "Connector tools discovered on demand" : "Full connector catalog")
                                    .font(Typo.caption).foregroundStyle(Theme.tertiary)
                            }
                        }
                        .foregroundStyle(Theme.ink)
                        .swipeActions { Button("Delete", systemImage: "trash", role: .destructive) { deleting = p } }
                        #if os(macOS)
                        .contextMenu {
                            Button("Edit") { editing = p }
                            Button("Delete", role: .destructive) { deleting = p }
                        }
                        #endif
                    }
                } header: { Text("Profiles") } footer: {
                    Text("Editing a profile makes a new revision; sessions keep the one they started with.")
                }
                Section {
                    Picker("Session", selection: $sessionId) {
                        Text("Choose").tag("")
                        ForEach(sessions.compactMap { s in s["id"]?.string.map { ($0, s) } }, id: \.0) { id, s in
                            Text(s["title"]?.string ?? id).lineLimit(1).tag(id)
                        }
                    }
                    .onChange(of: sessionId) { _, _ in discovery = nil }
                    Picker("Profile", selection: $profileId) {
                        Text("Default permissions").tag("")
                        ForEach(profiles) { Text($0.name).tag($0.id) }
                    }
                    if let b = state?["bindings"]?[sessionId], b.object != nil {
                        Text("Effective: \(b["policy"]?["name"]?.string ?? "") · revision \(b["policy"]?["revision"]?.double.map { Int($0) } ?? 0)\(b["locked"]?.bool == true ? " · fixed for this session" : "")")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    Button("Apply to session") {
                        Task { await act(["action": "session.bind", "sessionId": .string(sessionId), "profileId": profileId.isEmpty ? .null : .string(profileId)]) }
                    }
                    .disabled(busy || sessionId.isEmpty || state?["bindings"]?[sessionId]?["locked"]?.bool == true)
                    Button("Discover tools") {
                        Task {
                            if let r = await act(["action": "session.discover", "sessionId": .string(sessionId), "query": "", "limit": 8]) {
                                let names = (r["tools"]?.array ?? []).compactMap { $0["name"]?.string }
                                discovery = "\(r["matches"]?.double.map { Int($0) } ?? 0) matching tools; \(names.count) made available: " + names.joined(separator: ", ")
                            }
                        }
                    }
                    .disabled(busy || sessionId.isEmpty)
                    if let discovery { Text(discovery).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    if !sessionId.isEmpty {
                        Button("Open session") { close(); store.open(sessionId) }
                    }
                } header: { Text("Session access") } footer: {
                    Text("Bind a profile before a session starts. Child sessions inherit its permissions.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            #if os(macOS)
            .macPageForm()
            .macPageHeader("Capabilities", onlyInPage: true) {
                Button { editing = Profile() } label: { Label("New profile", systemImage: "plus") }
                    .buttonStyle(.dsPrimary)
            }
            #endif
            .navigationTitle("Capabilities")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                ToolbarItem(placement: .confirmationAction) {
                    Button { editing = Profile() } label: { Image(systemName: "plus") }.accessibilityLabel("New profile")
                }
            }
            .refreshable { await load() }
            .task { await load() }
            .sheet(item: $editing) { p in
                ProfileEditor(profile: p, tools: state?["tools"]?.array ?? []) { saved in
                    await act(["action": "profile.save", "id": saved.id.isEmpty ? .null : .string(saved.id),
                               "revision": saved.id.isEmpty ? .null : .number(Double(saved.revision)),
                               "profile": .object(["name": .string(saved.name), "mode": .string(saved.mode),
                                                   "lazyTools": .bool(saved.lazyTools), "tools": .array(saved.tools.map { .string($0) }),
                                                   "conversationTools": .bool(saved.conversationTools || saved.mode != "limited")])]) != nil
                }
                .dsSheet()
            }
            .confirmationDialog("Delete \(deleting?.name ?? "this profile")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    if let p = deleting { Task { await act(["action": "profile.delete", "id": .string(p.id), "revision": .number(Double(p.revision))]) } }
                }
            } message: { Text("Existing sessions keep their policy.") }
        }
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG && os(macOS)
        if Demo.isOn {
            state = ["profiles": [["id": "review", "name": "Review", "mode": "limited", "revision": 2]],
                     "sessions": [["id": .string(Demo.chatId), "title": "Review changes"]]]
            return
        }
        #endif
        do { state = try await store.rpc.http("GET", "api/capability-profiles/state"); error = nil }
        catch HarnessError.remote(let code, let message) where code == "http-404" {
            FeatureAvailability.shared.note(HarnessError.remote(code: code, message: message), for: .projects)
            error = "Capability profiles are not on this server."
        }
        catch { self.error = error.localizedDescription }
    }

    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> JSONValue? {
        busy = true
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "api/capability-profiles/act", json: .object(body), headers: ["x-harness": "1"])
            error = nil
            await load()
            return r
        } catch { self.error = error.localizedDescription; return nil }
    }
}

private struct ProfileEditor: View {
    @State var profile: CapabilitiesView.Profile
    var tools: [JSONValue]
    var save: (CapabilitiesView.Profile) async -> Bool

    @Environment(\.dismiss) private var dismiss
    @State private var filter = ""
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") { TextField("Profile name", text: $profile.name) }
                Section {
                    Picker("Tool access", selection: $profile.mode) {
                        Text("Only selected connector tools").tag("limited")
                        Text("Normal tool permissions").tag("unrestricted")
                    }
                    Toggle("Discover connector tools on demand", isOn: $profile.lazyTools)
                } footer: {
                    if profile.mode == "limited" {
                        Text("Shell, local files, code execution, delegation and configuration tools are not available. Pick the exact connector operations this task needs.")
                    }
                }
                if profile.mode == "limited" {
                    Section("Connector tools (\(profile.tools.count) selected)") {
                        TextField("Find connector tools", text: $filter).autocorrectionDisabled()
                        if tools.isEmpty { Text("No connector tools are registered. Connect a server in Settings first.").foregroundStyle(Theme.tertiary) }
                        ForEach(shown, id: \.0) { name, description in
                            Toggle(isOn: Binding(get: { profile.tools.contains(name) }, set: { on in
                                if on { profile.tools.append(name) } else { profile.tools.removeAll { $0 == name } }
                            })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(name).font(.system(.callout, design: .monospaced))
                                    if !description.isEmpty { Text(description).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(2) }
                                }
                            }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(profile.id.isEmpty ? "New profile" : "Edit profile")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Save") {
                            saving = true
                            Task { if await save(profile) { dismiss() }; saving = false }
                        }
                        .disabled(profile.name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
        }
    }

    private var shown: [(String, String)] {
        let q = filter.lowercased()
        return tools.compactMap { t in
            guard let n = t["name"]?.string else { return nil }
            let d = t["description"]?.string ?? ""
            return q.isEmpty || "\(n) \(d)".lowercased().contains(q) ? (n, String(d.prefix(180))) : nil
        }
    }
}
