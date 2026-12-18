import SwiftUI

/// OpenBot as a native screen (web: the openbot plugin's page). The Bots of the
/// self-hosted OpenBot (CopilotKit's AI coworkers), recent conversations and what
/// needs you; a conversation with its replies, approvals and questions; then
/// Routines, Memory, Skills, Artifacts and Apps (OpenBotSectionsView.swift). Same
/// routes as the web page: /api/openbot/overview, conversation, send, approve, respond, stop.
struct OpenBotView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var overview: JSONValue?
    @State private var error: String?
    @State private var site: String?
    @State private var path: [OpenBotRoute] = []

    private var bots: [JSONValue] { overview?["bots"]?.array ?? [] }
    private var conversations: [JSONValue] { overview?["conversations"]?.array ?? [] }
    private var needs: [JSONValue] { overview?["needsYou"]?.array ?? [] }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let error {
                    Text(error).font(Typo.footnote).foregroundStyle(Theme.danger)
                }
                if overview == nil && error == nil {
                    HStack { Spacer(); ProgressView(); Spacer() }
                }
                if !needs.isEmpty {
                    Section {
                        ForEach(Array(needs.enumerated()), id: \.offset) { _, n in
                            Button {
                                if let id = n["conversationId"]?.string { path.append(.conversation(id)) }
                                else if let site, let u = URL(string: site) { openURL(u) }
                            } label: {
                                HStack(alignment: .top, spacing: Space.s) {
                                    Image(systemName: n["ask"]?.string == "approval" ? "hand.raised" : "questionmark.bubble")
                                        .foregroundStyle(Theme.brand)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(n["title"]?.string ?? "Waiting for you").font(Typo.callout).foregroundStyle(Theme.ink)
                                        if let d = n["detail"]?.string { Text(d).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    } header: { Text("Needs you · \(needs.count)") }
                }
                Section {
                    if overview != nil && bots.isEmpty {
                        Text("No Bot yet. Make one in OpenBot.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    ForEach(Array(bots.enumerated()), id: \.offset) { _, b in
                        NavigationLink(value: OpenBotRoute.newConversation(b["id"]?.string ?? "")) {
                            OpenBotRow(name: b["name"]?.string ?? "Bot", seed: b["seed"]?.string ?? b["id"]?.string,
                                       detail: b["title"]?.string ?? b["role"]?.string ?? "New conversation")
                        }
                    }
                } header: { Text("Bots") }
                Section {
                    if overview != nil && conversations.isEmpty {
                        Text("Nothing yet. Pick a Bot to start.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    ForEach(Array(conversations.enumerated()), id: \.offset) { _, c in
                        let ids = c["botIds"]?.array?.compactMap(\.string) ?? []
                        NavigationLink(value: OpenBotRoute.conversation(c["id"]?.string ?? "")) {
                            OpenBotRow(name: c["name"]?.string ?? names(ids), seed: ids.count > 1 ? "#" : ids.first,
                                       detail: c["lastMessage"]?.string ?? "", busy: c["busy"]?.bool == true, group: ids.count > 1)
                        }
                    }
                } header: { Text("Conversations") }
                Section {
                    NavigationLink(value: OpenBotRoute.routines) { Label("Routines", systemImage: "calendar.badge.clock") }
                    NavigationLink(value: OpenBotRoute.memory) { Label("Memory", systemImage: "brain") }
                    NavigationLink(value: OpenBotRoute.skills) { Label("Skills", systemImage: "wand.and.stars") }
                    NavigationLink(value: OpenBotRoute.artifacts) { Label("Artifacts", systemImage: "doc.richtext") }
                    NavigationLink(value: OpenBotRoute.apps) { Label("Apps", systemImage: "square.grid.2x2") }
                } header: { Text("Workspace") }
            }
            .refreshable { await load() }
            .background(Theme.bg)
            .navigationDestination(for: OpenBotRoute.self) { route in
                switch route {
                case .conversation(let id): OpenBotConversationView(conversationId: id, botId: nil, bots: botsById)
                case .newConversation(let bot): OpenBotConversationView(conversationId: nil, botId: bot, bots: botsById)
                case .routines: OpenBotRoutinesView(bots: botsById)
                case .memory: OpenBotMemoryView(bots: botsById)
                case .skills: OpenBotSkillsView()
                case .artifacts: OpenBotArtifactsView(site: site)
                case .apps: OpenBotAppsView(site: site)
                }
            }
            #if os(macOS)
            .macPageRail(inset: Space.l)
            .macPageHeader("OpenBot", onlyInPage: true) {
                Button { Task { await load() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                if let site, let u = URL(string: site) { Button("Open in browser") { openURL(u) } }
            }
            #endif
            .navigationTitle("OpenBot")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button("Refresh") { Task { await load() } }
                        if let site, let u = URL(string: site) { Button("Open OpenBot in the browser") { openURL(u) } }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("More")
                }
            }
            .task {
                #if DEBUG
                if Demo.isOn { overview = OpenBotDemo.overview; return }
                #endif
                if let v = try? await store.rpc.http("GET", "api/openbot/enabled") { site = v["site"]?.string }
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
        }
    }

    private var botsById: [String: JSONValue] {
        Dictionary(bots.compactMap { b in b["id"]?.string.map { ($0, b) } }, uniquingKeysWith: { a, _ in a })
    }

    private func names(_ ids: [String]) -> String {
        let n = ids.map { botsById[$0]?["name"]?.string ?? "Bot" }.joined(separator: ", ")
        return n.isEmpty ? "Conversation" : n
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do { overview = try await store.rpc.http("GET", "api/openbot/overview"); error = nil }
        catch let e { error = e.localizedDescription }
    }
}

enum OpenBotRoute: Hashable {
    case conversation(String)
    case newConversation(String)
    case routines, memory, skills, artifacts, apps
}

/// A Bot's initial on a color picked from its seed, as on the web page.
struct OpenBotAvatar: View {
    var name: String
    var seed: String?
    var size: CGFloat = 28

    private static let colors: [Color] = [
        Color(red: 0.43, green: 0.36, blue: 0.99), Color(red: 0.13, green: 0.72, blue: 0.81), Color(red: 0.96, green: 0.62, blue: 0),
        Color(red: 0.90, green: 0.29, blue: 0.50), Color(red: 0.07, green: 0.72, blue: 0.53), Color(red: 0.30, green: 0.43, blue: 0.96),
        Color(red: 0.98, green: 0.32, blue: 0.32), Color(red: 0.47, green: 0.31, blue: 0.95),
    ]

    var body: some View {
        var n: UInt32 = 0
        for c in (seed ?? name).unicodeScalars { n = n &* 31 &+ c.value }
        return Text(String(name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
            .font(.system(size: size * 0.46, weight: .bold)).foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Self.colors[Int(n % UInt32(Self.colors.count))], in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
    }
}

private struct OpenBotRow: View {
    var name: String
    var seed: String?
    var detail: String
    var busy = false
    var group = false

    var body: some View {
        HStack(spacing: Space.m) {
            OpenBotAvatar(name: group ? "#" : name, seed: seed)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(Typo.calloutStrong).lineLimit(1)
                if !detail.isEmpty { Text(detail).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1) }
            }
            Spacer()
            if busy { RingSpinner(size: 12, color: Theme.brand) }
        }
    }
}

/// One conversation: replies oldest first, the approvals and questions waiting on you, a box to write.
struct OpenBotConversationView: View {
    @Environment(HarnessStore.self) private var store
    @State var conversationId: String?
    let botId: String?
    let bots: [String: JSONValue]

    @State private var convo: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var text = ""

    private var messages: [JSONValue] {
        (convo?["messages"]?.array ?? []).filter { ["person", "bot"].contains($0["role"]?.string ?? "") }
    }
    private var approvals: [JSONValue] { convo?["approvals"]?.array ?? [] }
    private var questions: [JSONValue] { convo?["questions"]?.array ?? [] }
    private var working: Bool { convo?["busy"]?.bool == true }
    private var mainBot: String? { botId ?? messages.first(where: { $0["botId"]?.string != nil })?["botId"]?.string }
    private var title: String { mainBot.flatMap { bots[$0]?["name"]?.string } ?? "Conversation" }

    var body: some View {
        VStack(spacing: 0) {
            if let error {
                Text(error).font(Typo.footnote).foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Space.l).padding(.top, Space.s)
            }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.l) {
                        if conversationId == nil {
                            VStack(spacing: Space.s) {
                                OpenBotAvatar(name: title, seed: bots[botId ?? ""]?["seed"]?.string ?? botId, size: 44)
                                Text("New conversation with \(title)").font(Typo.calloutStrong)
                                if let role = bots[botId ?? ""]?["role"]?.string { Text(role).font(Typo.footnote).foregroundStyle(Theme.secondary).multilineTextAlignment(.center) }
                            }
                            .frame(maxWidth: .infinity).padding(.top, Space.xxl)
                        } else if convo == nil {
                            HStack { Spacer(); ProgressView(); Spacer() }
                        }
                        ForEach(Array(messages.enumerated()), id: \.offset) { _, m in message(m) }
                        ForEach(Array(approvals.enumerated()), id: \.offset) { _, a in approval(a) }
                        ForEach(Array(questions.enumerated()), id: \.offset) { _, q in OpenBotQuestionCard(question: q, bots: bots, busy: busy) { answer in
                            Task { await run { _ = try await post("respond", ["questionId": q["id"] ?? .null, "response": .string(answer)]) } }
                        } }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(Space.l)
                }
                .onChange(of: messages.count + approvals.count + questions.count) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
                .onAppear { proxy.scrollTo("end", anchor: .bottom) }
            }
            composer
        }
        .background(Theme.bg)
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            if working {
                ToolbarItem(placement: .primaryAction) {
                    Button("Stop", role: .destructive) { Task { await stop() } }.disabled(busy)
                }
            }
        }
        .task(id: conversationId) {
            #if DEBUG
            if Demo.isOn { if conversationId != nil { convo = OpenBotDemo.conversation }; return }
            #endif
            while !Task.isCancelled, conversationId != nil {
                await load()
                try? await Task.sleep(for: .seconds(working ? 2 : 6))
            }
        }
    }

    @ViewBuilder private func message(_ m: JSONValue) -> some View {
        if m["role"]?.string == "person" {
            HStack {
                Spacer(minLength: 40)
                Text(m["text"]?.string ?? "").font(Typo.content)
                    .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                    .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            }
        } else {
            let bot = bots[m["botId"]?.string ?? ""]
            let status = m["status"]?.string ?? "completed"
            VStack(alignment: .leading, spacing: Space.xs) {
                HStack(spacing: Space.s) {
                    OpenBotAvatar(name: bot?["name"]?.string ?? "Bot", seed: bot?["seed"]?.string ?? m["botId"]?.string, size: 22)
                    Text(bot?["name"]?.string ?? "Bot").font(Typo.calloutStrong)
                }
                if let t = m["text"]?.string, !t.isEmpty { MarkdownView(text: t, streaming: status == "running") }
                else if ["queued", "running"].contains(status) { HStack(spacing: Space.s) { RingSpinner(size: 12, color: Theme.brand); Text("Working…").font(Typo.footnote).foregroundStyle(Theme.secondary) } }
                if status == "failed" { Text("This reply failed.").font(Typo.footnote).foregroundStyle(Theme.danger) }
                if status == "stopped" { Text("Stopped.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                let steps = m["steps"]?.array?.compactMap(\.string) ?? []
                if !steps.isEmpty { Text(steps.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(2) }
            }
        }
    }

    private func approval(_ a: JSONValue) -> some View {
        let name = bots[a["botId"]?.string ?? ""]?["name"]?.string ?? "A Bot"
        return VStack(alignment: .leading, spacing: Space.s) {
            Text("\(name) asks to use \(a["tool"]?.string ?? "a tool")").font(Typo.calloutStrong)
            let meta = [a["effect"]?.string, a["scope"]?.string, a["account"]?.string].compactMap { $0 }.filter { !$0.isEmpty }
            if !meta.isEmpty { Text(meta.joined(separator: " · ")).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if let args = a["args"]?.string {
                Text(args).font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(6)
                    .padding(Space.s).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            }
            HStack {
                Button("Allow") { Task { await decide(a, allow: true) } }.buttonStyle(.borderedProminent)
                Button("Deny") { Task { await decide(a, allow: false) } }.buttonStyle(.bordered)
            }
            .disabled(busy)
        }
        .padding(Space.m)
        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.orange.opacity(0.5), lineWidth: 0.8))
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Space.s) {
            TextField("Message \(title)…", text: $text, axis: .vertical)
                .lineLimit(1...6).font(Typo.body)
                .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            Button {
                Task { await send(text.trimmingCharacters(in: .whitespacesAndNewlines)) }
            } label: {
                Image(systemName: "arrow.up.circle.fill").font(.ui(size: 30)).foregroundStyle(Theme.brand)
            }
            .buttonStyle(.plain)
            .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s)
        .background(Theme.bg)
    }

    // MARK: actions

    private func load() async {
        guard let id = conversationId else { return }
        do {
            let v = try await store.rpc.http("GET", "api/openbot/conversation", query: ["id": id])
            if conversationId == id { convo = v; error = nil }
        } catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func post(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await store.rpc.http("POST", "api/openbot/\(path)", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
    }

    private func run(_ fn: () async throws -> Void) async {
        busy = true; error = nil
        defer { busy = false }
        do { try await fn(); await load() } catch let e { error = e.localizedDescription }
    }

    /// Only a draft that was sent is cleared: text typed meanwhile stays.
    private func send(_ value: String) async {
        guard !value.isEmpty else { return }
        var body: [String: JSONValue] = ["text": .string(value)]
        if let conversationId { body["conversationId"] = .string(conversationId) }
        if let mainBot { body["botId"] = .string(mainBot) }
        await run {
            let r = try await post("send", body)
            if text.trimmingCharacters(in: .whitespacesAndNewlines) == value { text = "" }
            if conversationId == nil, let id = r["conversationId"]?.string { conversationId = id }
        }
    }

    private func decide(_ a: JSONValue, allow: Bool) async {
        await run { _ = try await post("approve", ["approvalId": a["id"] ?? .null, "allow": .bool(allow)]) }
    }

    private func stop() async {
        guard let id = conversationId,
              let running = messages.last(where: { $0["role"]?.string == "bot" && ["queued", "running"].contains($0["status"]?.string ?? "") })
        else { return }
        await run { _ = try await post("stop", ["conversationId": .string(id), "messageId": running["id"] ?? .null]) }
    }
}

/// A question a Bot asked: its likely answers as buttons, or an answer typed.
private struct OpenBotQuestionCard: View {
    let question: JSONValue
    let bots: [String: JSONValue]
    let busy: Bool
    let onAnswer: (String) -> Void
    @State private var text = ""

    var body: some View {
        let parts = question["parts"]?.array ?? []
        let options = parts.count == 1 ? (parts[0]["options"]?.array?.compactMap(\.string) ?? []) : []
        VStack(alignment: .leading, spacing: Space.s) {
            Text("\(bots[question["botId"]?.string ?? ""]?["name"]?.string ?? "A Bot") asks").font(Typo.calloutStrong)
            MarkdownView(text: question["question"]?.string ?? "")
            if let why = question["why"]?.string { Text(why).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if parts.count > 1 {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                    let opts = p["options"]?.array?.compactMap(\.string) ?? []
                    Text("\(p["header"]?.string ?? ""): \(p["question"]?.string ?? "")\(opts.isEmpty ? "" : " (\(opts.joined(separator: ", ")))")")
                        .font(Typo.footnote)
                }
            }
            if !options.isEmpty {
                FlowButtons(options: options, disabled: busy, onTap: onAnswer)
            }
            HStack(alignment: .bottom) {
                TextField("Your answer", text: $text, axis: .vertical).lineLimit(1...4).textFieldStyle(.roundedBorder)
                Button("Answer") {
                    let v = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !v.isEmpty { onAnswer(v); text = "" }
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(Space.m)
        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.orange.opacity(0.5), lineWidth: 0.8))
    }
}

/// A question's choices, one per line (they can be long).
private struct FlowButtons: View {
    let options: [String]
    let disabled: Bool
    let onTap: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            ForEach(options, id: \.self) { o in
                Button(o) { onTap(o) }.buttonStyle(.bordered).disabled(disabled)
            }
        }
    }
}

#if DEBUG
/// What the screen shows in demo mode (screenshots, UI tests).
enum OpenBotDemo {
    static var overview: JSONValue {
        [
            "bots": [
                ["id": "b1", "name": "Researcher", "title": "Finds and compares sources", "seed": "s1"],
                ["id": "b2", "name": "Ops", "title": "Runs the homelab chores", "seed": "s2"],
            ],
            "conversations": [
                ["id": "c1", "botIds": ["b1"], "lastMessage": "Qwen4-35B-A3B fits one Spark at FP8.", "busy": true],
                ["id": "c2", "botIds": ["b1", "b2"], "name": "homelab", "lastMessage": "Backups checked."],
            ],
            "needsYou": [
                ["id": "approval:a1", "kind": "approval", "ask": "approval", "title": "Researcher asks to open huggingface.co", "conversationId": "c1"],
            ],
        ]
    }
    static var conversation: JSONValue {
        [
            "busy": false,
            "messages": [
                ["id": "m1", "role": "person", "text": "Compare the last three Qwen releases for one DGX Spark."],
                ["id": "m2", "role": "bot", "botId": "b1", "status": "completed",
                 "text": "I read the three model cards. **Qwen4-35B-A3B** fits one Spark at FP8 with room for a 128k window; the 72B needs both."],
            ],
            "approvals": [
                ["id": "a1", "botId": "b1", "tool": "browser", "effect": "read", "scope": "huggingface.co"],
            ],
            "questions": [],
        ]
    }
}
#endif
