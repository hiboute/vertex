import SwiftUI

// The sections of OpenBot's own rail past Chats and Bots, as native screens
// opened from OpenBotView (web: the tabs of the openbot plugin's page). Same
// routes as the web page: /api/openbot/routines, memories, skills, artifacts,
// apps and app-directory.

/// Calls of the OpenBot page's Host routes, shared by the section screens.
@MainActor
private struct OpenBotAPI {
    let store: HarnessStore

    func get(_ path: String, query: [String: String] = [:]) async throws -> JSONValue {
        try await store.rpc.http("GET", "api/openbot/\(path)", query: query)
    }

    @discardableResult
    func post(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await store.rpc.http("POST", "api/openbot/\(path)", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
    }
}

private func openBotTime(_ iso: String?) -> String {
    guard let iso else { return "" }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let date = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    guard let date else { return "" }
    return date.formatted(date: .abbreviated, time: .shortened)
}

private struct OpenBotNote: View {
    var text: String
    var danger = false
    var body: some View {
        Text(text).font(Typo.footnote).foregroundStyle(danger ? Theme.danger : Theme.secondary)
    }
}

// MARK: Routines

struct OpenBotRoutinesView: View {
    @Environment(HarnessStore.self) private var store
    let bots: [String: JSONValue]

    @State private var routines: [JSONValue]?
    @State private var error: String?
    @State private var botId = ""
    @State private var sentence = ""
    @State private var reading: JSONValue?
    @State private var title = ""
    @State private var instruction = ""
    @State private var cron = ""
    @State private var timezone = TimeZone.current.identifier
    @State private var busy = false
    @State private var note: String?

    private var api: OpenBotAPI { OpenBotAPI(store: store) }
    private var botList: [JSONValue] {
        bots.values.sorted { ($0["name"]?.string ?? "") < ($1["name"]?.string ?? "") }
    }
    private var who: String { botId.isEmpty ? (botList.first?["id"]?.string ?? "") : botId }

    var body: some View {
        List {
            Section {
                Picker("Bot", selection: $botId) {
                    ForEach(Array(botList.enumerated()), id: \.offset) { _, b in
                        Text("@" + (b["name"]?.string ?? "Bot")).tag(b["id"]?.string ?? "")
                    }
                }
                TextField("check my email every day at 9AM", text: $sentence, axis: .vertical)
                    .lineLimit(1...4)
                Button(busy && reading == nil ? "Reading…" : "Make routine") { Task { await read() } }
                    .disabled(busy || who.isEmpty || sentence.trimmingCharacters(in: .whitespaces).isEmpty)
                if let why = readingNote { OpenBotNote(text: why, danger: reading?["outcome"]?.string != "needsMore") }
            } header: { Text("Give your Bots some work") }

            if reading?["draft"] != nil {
                Section {
                    TextField("Name", text: $title)
                    TextField("What to do", text: $instruction, axis: .vertical).lineLimit(1...5)
                    TextField("When (cron: minute hour day month weekday)", text: $cron)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    TextField("Time zone", text: $timezone)
                    Button(busy ? "Making…" : "Create") { Task { await create() } }
                        .disabled(busy || cron.isEmpty || instruction.isEmpty)
                    Button("Cancel", role: .cancel) { reading = nil }
                } header: { Text("Check the routine") } footer: { Text("It posts in a new conversation with the Bot.") }
            }

            Section {
                if let note { OpenBotNote(text: note) }
                if let error { OpenBotNote(text: error, danger: true) }
                if routines == nil && error == nil { HStack { Spacer(); ProgressView(); Spacer() } }
                if routines?.isEmpty == true { OpenBotNote(text: "No routine yet.") }
                ForEach(Array((routines ?? []).enumerated()), id: \.offset) { _, r in
                    routineRow(r)
                }
            } header: { Text("Routines") }
        }
        .navigationTitle("Routines")
        .refreshable { await load() }
        .task { await load() }
    }

    private var readingNote: String? {
        guard let outcome = reading?["outcome"]?.string else { return nil }
        switch outcome {
        case "needsMore": return "Say when it should run, for example \"every weekday at 9AM\"."
        case "refused": return reading?["detail"]?.string ?? "A routine cannot do that."
        case "notRoutine": return "That does not read as a routine. Say what to do and when."
        default: return nil
        }
    }

    @ViewBuilder private func routineRow(_ r: JSONValue) -> some View {
        let id = r["id"]?.string ?? ""
        let enabled = r["enabled"]?.bool != false
        let bot = bots[r["botId"]?.string ?? ""]
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                OpenBotAvatar(name: bot?["name"]?.string ?? "Bot", seed: bot?["seed"]?.string, size: 22)
                Text(r["title"]?.string ?? "Routine").font(Typo.calloutStrong)
                Spacer()
                Text(enabled ? "On" : "Paused").font(Typo.footnote).foregroundStyle(enabled ? Theme.brand : Theme.secondary)
            }
            Text(r["instruction"]?.string ?? "").font(Typo.callout)
            OpenBotNote(text: routineMeta(r))
            HStack {
                Button("Run now") { Task { await act(id, "run") } }
                Button(enabled ? "Pause" : "Resume") { Task { await act(id, enabled ? "pause" : "resume") } }
                Button("Delete", role: .destructive) { Task { await act(id, "delete") } }
            }
            .buttonStyle(.bordered).disabled(busy)
        }
        .padding(.vertical, Space.xs)
    }

    private func routineMeta(_ r: JSONValue) -> String {
        var parts: [String] = []
        parts.append(r["schedule"]?.string ?? r["cron"]?.string ?? "")
        if r["enabled"]?.bool != false, let next = r["nextRunAt"]?.string { parts.append("next " + openBotTime(next)) }
        if let status = r["lastRun"]?["status"]?.string { parts.append("last " + status) } else { parts.append("never ran") }
        if let c = r["conversation"]?["title"]?.string { parts.append("posts in " + c) }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { routines = OpenBotDemo.routines; return }
        #endif
        do { routines = try await api.get("routines")["routines"]?.array ?? []; error = nil }
        catch let e { error = e.localizedDescription }
    }

    private func read() async {
        busy = true; note = nil; error = nil; reading = nil
        defer { busy = false }
        do {
            let r = try await api.post("routines/read", ["botId": .string(who), "sentence": .string(sentence), "timezone": .string(TimeZone.current.identifier)])
            reading = r
            if let d = r["draft"], d != .null {
                title = d["title"]?.string ?? ""
                instruction = d["instruction"]?.string ?? ""
                cron = d["cron"]?.string ?? ""
                timezone = d["timezone"]?.string ?? TimeZone.current.identifier
            }
        } catch let e { error = e.localizedDescription }
    }

    private func create() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            try await api.post("routines/create", ["botId": .string(who), "title": .string(title), "instruction": .string(instruction), "cron": .string(cron), "timezone": .string(timezone)])
            reading = nil; sentence = ""; note = "Routine made."
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func act(_ id: String, _ action: String) async {
        busy = true; error = nil
        defer { busy = false }
        do { try await api.post("routines/act", ["id": .string(id), "action": .string(action)]); await load() }
        catch let e { error = e.localizedDescription }
    }
}

// MARK: Memory

struct OpenBotMemoryView: View {
    @Environment(HarnessStore.self) private var store
    let bots: [String: JSONValue]

    @State private var memories: [JSONValue]?
    @State private var error: String?
    @State private var fact = ""
    @State private var busy = false

    private var api: OpenBotAPI { OpenBotAPI(store: store) }

    var body: some View {
        List {
            Section {
                TextField("Add a fact, for example \"I work from Bangalore, on IST\"", text: $fact, axis: .vertical).lineLimit(1...4)
                Button("Add fact") { Task { await add() } }
                    .disabled(busy || fact.trimmingCharacters(in: .whitespaces).isEmpty)
            } header: { Text("What your Bots know about you") }
            Section {
                if let error { OpenBotNote(text: error, danger: true) }
                if memories == nil && error == nil { HStack { Spacer(); ProgressView(); Spacer() } }
                if memories?.isEmpty == true { OpenBotNote(text: "Nothing remembered yet. Bots add facts as you talk, and you can add your own.") }
                ForEach(Array((memories ?? []).enumerated()), id: \.offset) { _, m in
                    memoryRow(m)
                }
            } header: { Text("Memory") }
        }
        .navigationTitle("Memory")
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func memoryRow(_ m: JSONValue) -> some View {
        let id = m["id"]?.string ?? ""
        let enabled = m["enabled"]?.bool != false
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(m["content"]?.string ?? "").font(Typo.callout).foregroundStyle(enabled ? Theme.ink : Theme.secondary)
            OpenBotNote(text: memoryMeta(m))
        }
        .swipeActions(edge: .trailing) {
            Button("Forget", role: .destructive) { Task { await change("memories/delete", ["id": .string(id)]) } }
            Button(enabled ? "Turn off" : "Turn on") { Task { await change("memories/update", ["id": .string(id), "enabled": .bool(!enabled)]) } }
        }
        .contextMenu {
            Button(enabled ? "Turn off" : "Turn on") { Task { await change("memories/update", ["id": .string(id), "enabled": .bool(!enabled)]) } }
            Button("Forget", role: .destructive) { Task { await change("memories/delete", ["id": .string(id)]) } }
        }
    }

    private func memoryMeta(_ m: JSONValue) -> String {
        var parts: [String] = []
        if let bot = m["botId"]?.string { parts.append("from " + (bots[bot]?["name"]?.string ?? "a Bot")) }
        else if m["provenance"]?.string == "person" { parts.append("added by you") }
        if let app = m["sourceApp"]?.string { parts.append(app) }
        if m["enabled"]?.bool == false { parts.append("off") }
        parts.append(openBotTime(m["at"]?.string))
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { memories = OpenBotDemo.memories; return }
        #endif
        do { memories = try await api.get("memories")["memories"]?.array ?? []; error = nil }
        catch let e { error = e.localizedDescription }
    }

    private func add() async {
        let value = fact.trimmingCharacters(in: .whitespacesAndNewlines)
        await change("memories/add", ["content": .string(value)])
        if error == nil { fact = "" }
    }

    private func change(_ path: String, _ body: [String: JSONValue]) async {
        busy = true; error = nil
        defer { busy = false }
        do { try await api.post(path, body); await load() }
        catch let e { error = e.localizedDescription }
    }
}

// MARK: Skills

struct OpenBotSkillsView: View {
    @Environment(HarnessStore.self) private var store
    @State private var skills: [JSONValue]?
    @State private var error: String?

    private var mine: [JSONValue] { (skills ?? []).filter { $0["mine"]?.bool == true } }
    private var org: [JSONValue] { (skills ?? []).filter { $0["mine"]?.bool != true } }

    var body: some View {
        List {
            if let error { OpenBotNote(text: error, danger: true) }
            if skills == nil && error == nil { HStack { Spacer(); ProgressView(); Spacer() } }
            Section {
                if skills != nil && mine.isEmpty { OpenBotNote(text: "No skill of your own yet.") }
                ForEach(Array(mine.enumerated()), id: \.offset) { _, s in skillRow(s) }
            } header: { Text("Your skills") }
            Section {
                ForEach(Array(org.enumerated()), id: \.offset) { _, s in skillRow(s) }
            } header: { Text("Organization skills") }
        }
        .navigationTitle("Skills")
        .refreshable { await load() }
        .task { await load() }
    }

    private func skillRow(_ s: JSONValue) -> some View {
        DisclosureGroup {
            Text(s["instructions"]?.string ?? "No instructions shown.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary).textSelection(.enabled)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(s["title"]?.string ?? "Skill").font(Typo.calloutStrong)
                if let summary = s["summary"]?.string { Text(summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
            }
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { skills = OpenBotDemo.skills; return }
        #endif
        do { skills = try await OpenBotAPI(store: store).get("skills")["skills"]?.array ?? []; error = nil }
        catch let e { error = e.localizedDescription }
    }
}

// MARK: Artifacts

struct OpenBotArtifactsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.openURL) private var openURL
    let site: String?

    @State private var value: JSONValue?
    @State private var error: String?
    @State private var search = ""

    private var artifacts: [JSONValue] {
        let all = value?["artifacts"]?.array ?? []
        if search.isEmpty { return all }
        return all.filter { ($0["title"]?.string ?? "").localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        List {
            if let error { OpenBotNote(text: error, danger: true) }
            if value == nil && error == nil { HStack { Spacer(); ProgressView(); Spacer() } }
            if let unavailable = value?["unavailable"]?.string {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("Artifacts are not set up on this OpenBot yet").font(Typo.calloutStrong)
                    OpenBotNote(text: unavailable)
                }
            } else if value != nil && artifacts.isEmpty {
                OpenBotNote(text: "No artifact yet. Bots make them when you ask for a document, a page or a sheet.")
            }
            ForEach(Array(artifacts.enumerated()), id: \.offset) { _, a in
                Button { open(a) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(a["title"]?.string ?? "Untitled").font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                        OpenBotNote(text: [a["kind"]?.string, a["owner"]?.string, openBotTime(a["updatedAt"]?.string)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .searchable(text: $search)
        .navigationTitle("Artifacts")
        .refreshable { await load() }
        .task { await load() }
    }

    private func open(_ a: JSONValue) {
        guard let site, let id = a["id"]?.string,
              let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: site + "artifacts/" + encoded) else { return }
        openURL(url)
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { value = ["artifacts": []]; return }
        #endif
        do { value = try await OpenBotAPI(store: store).get("artifacts"); error = nil }
        catch let e { error = e.localizedDescription }
    }
}

// MARK: Apps

struct OpenBotAppsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.openURL) private var openURL
    let site: String?

    @State private var browse = false
    @State private var search = ""
    @State private var apps: [JSONValue]?
    @State private var directory: [JSONValue]?
    @State private var error: String?

    private var shown: [JSONValue] {
        let all = browse ? (directory ?? []) : (apps ?? [])
        if browse || search.isEmpty { return all }
        return all.filter { ($0["title"]?.string ?? "").localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        List {
            Picker("Apps", selection: $browse) {
                Text("Your apps").tag(false)
                Text("Browse apps").tag(true)
            }
            .pickerStyle(.segmented)
            if let error { OpenBotNote(text: error, danger: true) }
            if !browse && apps?.isEmpty == true { OpenBotNote(text: "No connections yet. Browse apps to add one.") }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, a in appRow(a) }
            if browse { OpenBotNote(text: "Connecting an app signs you in to it, so it opens in OpenBot.") }
            if let site, let url = URL(string: site + "apps") {
                Button(browse ? "Connect in OpenBot" : "Add custom MCP in OpenBot") { openURL(url) }
            }
        }
        .searchable(text: $search)
        .navigationTitle("Apps")
        .refreshable { await load() }
        .task(id: "\(browse)|\(search)") {
            if browse { try? await Task.sleep(for: .milliseconds(300)) }
            await load()
        }
    }

    private func appRow(_ a: JSONValue) -> some View {
        let connected = a["connected"]?.bool == true
        return HStack(alignment: .top, spacing: Space.m) {
            OpenBotAvatar(name: a["title"]?.string ?? "App", seed: a["id"]?.string, size: 26)
            VStack(alignment: .leading, spacing: 2) {
                Text(a["title"]?.string ?? "App").font(Typo.calloutStrong)
                if let summary = a["summary"]?.string { Text(summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
                if let err = a["error"]?.string { OpenBotNote(text: err, danger: true) }
            }
            Spacer()
            if !browse {
                Text(connected ? "Connected" : "Not connected").font(Typo.footnote).foregroundStyle(connected ? Theme.brand : Theme.secondary)
            } else if a["added"]?.bool == true {
                Text("Added").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { apps = OpenBotDemo.apps; directory = []; return }
        #endif
        let api = OpenBotAPI(store: store)
        do {
            if browse { directory = try await api.get("app-directory", query: ["search": search])["entries"]?.array ?? [] }
            else { apps = try await api.get("apps")["apps"]?.array ?? [] }
            error = nil
        } catch let e { error = e.localizedDescription }
    }
}

#if DEBUG
extension OpenBotDemo {
    static var routines: [JSONValue] {
        [
            ["id": "r1", "botId": "b1", "title": "Morning mail", "instruction": "Check my email and summarize what needs an answer.",
             "schedule": "Every day at 09:00", "enabled": true, "lastRun": ["status": "succeeded"], "conversation": ["title": "Morning mail"]],
            ["id": "r2", "botId": "b2", "title": "Weekly review", "instruction": "Summarize what changed last week.",
             "schedule": "Mondays at 08:00", "enabled": false, "conversation": ["title": "Weekly review"]],
        ]
    }
    static var memories: [JSONValue] {
        [
            ["id": "m1", "content": "Works from Bangalore, on IST.", "enabled": true, "provenance": "person"],
            ["id": "m2", "content": "Prefers answers in French.", "enabled": false, "botId": "b1"],
        ]
    }
    static var skills: [JSONValue] {
        [
            ["id": "check", "title": "Check a claim against a source", "summary": "Reads a source and says whether the claim holds.", "mine": false],
            ["id": "write", "title": "Write a skill", "summary": "Turns a procedure into a skill.", "mine": false],
        ]
    }
    static var apps: [JSONValue] {
        [
            ["id": "a1", "title": "Gmail", "summary": "Read and send mail.", "connected": true],
            ["id": "a2", "title": "Notion", "summary": "Pages and databases.", "connected": false],
        ]
    }
}
#endif
