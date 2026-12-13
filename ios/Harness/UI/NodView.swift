import SwiftUI

/// Nod as a native screen (web: the nod plugin's page). The chat with Nod, its cards
/// (lists, facts, comparisons, schedules, drafts, charts, places, flights, bookings,
/// pictures), its questions and approvals, and beside it Nod's computer, tasks and
/// schedules. Same routes as the web page: /api/nod/state, send, answer, stop, screen, file.
struct NodView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var state: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var text = ""
    @State private var tab = Tab.chat
    @State private var site: String?

    enum Tab: String, CaseIterable { case chat = "Chat", computer = "Computer" }

    private var messages: [JSONValue] { state?["messages"]?.array ?? [] }
    private var working: Bool { state?["working"]?.bool == true }
    private var waiting: [JSONValue] { messages.filter { $0["approval"]?["state"]?.string == "pending" } }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                #if os(macOS)
                Segmented(options: Tab.allCases.map { t in
                    (t.rawValue, t == .computer && !waiting.isEmpty ? "\(t.rawValue) · \(waiting.count)" : t.rawValue)
                }, selection: Binding(get: { tab.rawValue }, set: { tab = Tab(rawValue: $0) ?? .chat }))
                .padding(.horizontal, Space.l).padding(.vertical, 8)
                #else
                Picker("View", selection: $tab) {
                    ForEach(Tab.allCases, id: \.self) { t in
                        Text(t == .computer && !waiting.isEmpty ? "\(t.rawValue) · \(waiting.count)" : t.rawValue).tag(t)
                    }
                }
                .pickerStyle(.segmented).padding(.horizontal, Space.l).padding(.vertical, Space.s)
                #endif
                statusLine
                if let error {
                    Text(error).font(Typo.footnote).foregroundStyle(Theme.danger)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Space.l)
                }
                if state == nil {
                    Spacer(); ProgressView(); Spacer()
                } else if tab == .chat {
                    chat
                } else {
                    computer
                }
            }
            .background(Theme.bg)
            #if os(macOS)
            .macPageRail(inset: Space.l)
            .macPageHeader("Nod", onlyInPage: true) {
                Button { Task { await load() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                if working { Button("Stop Nod", role: .destructive) { Task { await run { _ = try await post("stop", [:]) } } } }
                if let site, let u = URL(string: site) { Button("Open in browser") { openURL(u) } }
            }
            #endif
            .navigationTitle("Nod")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        if working { Button("Stop Nod", role: .destructive) { Task { await run { _ = try await post("stop", [:]) } } } }
                        Button("Refresh") { Task { await load() } }
                        if let site, let u = URL(string: site) { Button("Open Nod in the browser") { openURL(u) } }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("More")
                }
            }
            .task {
                #if DEBUG
                if Demo.isOn { state = Demo.nod; return }
                #endif
                if let v = try? await store.rpc.http("GET", "api/nod/enabled") { site = v["site"]?.string }
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(working ? 2.5 : 15))
                }
            }
        }
    }

    // MARK: status

    private var statusLine: some View {
        HStack(spacing: Space.s) {
            if working { RingSpinner(size: 12, color: Theme.brand) }
            let doing = state?["activity"]?[0]
            Text(working ? (doing?["step"]?.string ?? doing?["title"]?.string ?? "Working")
                 : state?["ready"]?.bool == true ? "Ready" : state == nil ? "Loading…" : "No model")
                .font(Typo.footnoteStrong).foregroundStyle(working ? Theme.brand : Theme.secondary).lineLimit(1)
            if let model = state?["model"]?.string { Text("· \(model)").font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1) }
            Spacer()
            if working {
                Button("Stop") { Task { await run { _ = try await post("stop", [:]) } } }
                    .font(Typo.footnoteStrong).disabled(busy)
            }
        }
        .padding(.horizontal, Space.l).padding(.bottom, Space.xs)
    }

    // MARK: chat

    private var chat: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.l) {
                        if messages.isEmpty {
                            Text("Nothing yet. Ask Nod to do something for you.").font(Typo.callout).foregroundStyle(Theme.secondary)
                        }
                        ForEach(Array(messages.enumerated()), id: \.offset) { _, m in
                            NodMessageView(message: m, busy: busy,
                                           onAnswer: { approved, label in Task { await answer(m, approved: approved, label: label) } },
                                           onSuggest: { s in Task { await send(s) } },
                                           onChoose: { ids, label in Task { await send(label, extra: ["replyToMessageId": m["id"] ?? .null, "choiceIds": .array(ids.map { .string($0) })]) } },
                                           onPick: { label in Task { await send(label, extra: ["replyToMessageId": m["id"] ?? .null, "cardChoice": true]) } })
                        }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(Space.l)
                }
                .onChange(of: messages.count) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
                .onAppear { proxy.scrollTo("end", anchor: .bottom) }
            }
            composer
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .bottom, spacing: Space.s) {
                TextField("Ask Nod to do something for you…", text: $text, axis: .vertical)
                    .lineLimit(1...6).font(Typo.body)
                    .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                Button {
                    let v = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    Task { await send(v, fromDraft: true) }
                } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.ui(size: 30)).foregroundStyle(Theme.brand)
                }
                .buttonStyle(.plain)
                .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Send")
            }
            Text("Nod asks before it sends, buys or deletes anything.").font(Typo.caption).foregroundStyle(Theme.tertiary)
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s)
        .background(Theme.bg)
    }

    // MARK: computer, tasks, schedules

    private var computer: some View {
        List {
            Section {
                if waiting.isEmpty {
                    Text("Nothing waits on you.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                ForEach(Array(waiting.enumerated()), id: \.offset) { _, m in
                    NodApprovalView(approval: m["approval"] ?? .null, busy: busy) { approved, label in
                        Task { await answer(m, approved: approved, label: label) }
                    }
                }
            } header: { Text("Waiting for you · \(waiting.count)") }
            Section {
                NodScreenView(working: working)
            } header: { Text("Nod's computer") }
            let tasks = state?["tasks"]?.array ?? []
            if !tasks.isEmpty {
                Section {
                    ForEach(Array(tasks.enumerated()), id: \.offset) { _, t in
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t["title"]?.string ?? "Task").font(Typo.callout)
                                if let q = t["question"]?.string { Text(q).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            }
                            Spacer()
                            Text(t["status"]?.string ?? "").font(Typo.caption).foregroundStyle(Theme.secondary)
                        }
                    }
                } header: { Text("Tasks") }
            }
            Section {
                let schedules = state?["schedules"]?.array ?? []
                if schedules.isEmpty {
                    Text("No schedule yet. Ask Nod for a daily brief or a weekly recap.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                ForEach(Array(schedules.enumerated()), id: \.offset) { _, s in
                    HStack {
                        Text(s["title"]?.string ?? "Schedule").font(Typo.callout)
                        Spacer()
                        Text(Nod.when(s)).font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
            } header: { Text("Scheduled") }
        }
        .refreshable { await load() }
    }

    // MARK: actions

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do { state = try await store.rpc.http("GET", "api/nod/state"); error = nil }
        catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func post(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await store.rpc.http("POST", "api/nod/\(path)", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
    }

    private func run(_ fn: () async throws -> Void) async {
        busy = true; error = nil
        defer { busy = false }
        do { try await fn(); await load() } catch let e { error = e.localizedDescription }
    }

    /// Only a draft that was sent is cleared: text typed meanwhile stays.
    private func send(_ value: String, fromDraft: Bool = false, extra: [String: JSONValue] = [:]) async {
        guard !value.isEmpty else { return }
        var body = extra
        body["text"] = .string(value)
        await run {
            _ = try await post("send", body)
            if fromDraft, text.trimmingCharacters(in: .whitespacesAndNewlines) == value { text = "" }
        }
    }

    private func answer(_ m: JSONValue, approved: Bool, label: String) async {
        await run {
            _ = try await post("answer", ["messageId": m["id"] ?? .null, "approvalId": m["approval"]?["id"] ?? .null,
                                      "approved": .bool(approved), "label": .string(label)])
        }
    }
}

/// Formatting shared by the Nod views.
enum Nod {
    static func date(_ iso: String?) -> Date? {
        guard let iso else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: iso)
    }

    static func time(_ iso: String?) -> String {
        guard let d = date(iso) else { return "" }
        return Calendar.current.isDateInToday(d) ? d.formatted(date: .omitted, time: .shortened)
            : d.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())
    }

    static func when(_ s: JSONValue) -> String {
        if s["running"]?.bool == true { return "running now" }
        if let n = s["nextRun"]?.string { return "next \(time(n))" }
        return s["enabled"]?.bool == true ? "" : "paused"
    }

    static func safeURL(_ s: String?) -> URL? {
        guard let s, let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return nil }
        return u
    }

    static func tone(_ t: String?) -> DSBadge.Tone {
        switch t {
        case "done", "confirmed", "sent", "ok", "good": .info
        case "failed", "cancelled", "bad", "danger": .danger
        case "waiting", "warn", "pending": .warn
        default: .neutral
        }
    }

    /// Nod's light Markdown as one attributed string (bold, italics, code, links), lines kept.
    static func attributed(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}

/// One message: the user's on the right, Nod's with its text, card, files, choices,
/// approval and suggestions.
struct NodMessageView: View {
    var message: JSONValue
    var busy: Bool
    var onAnswer: (Bool, String) -> Void
    var onSuggest: (String) -> Void
    var onChoose: ([String], String) -> Void
    var onPick: (String) -> Void

    var body: some View {
        if message["role"]?.string == "user" {
            HStack {
                Spacer(minLength: 40)
                VStack(alignment: .trailing, spacing: Space.xs) {
                    if let t = message["text"]?.string, !t.isEmpty {
                        Text(t).font(Typo.body).foregroundStyle(Theme.ink).textSelection(.enabled)
                            .padding(.horizontal, Size.bubblePaddingH).padding(.vertical, Size.bubblePaddingV)
                            .background(Theme.userBubble, in: RoundedRectangle(cornerRadius: Size.bubbleRadius, style: .continuous))
                    }
                    files
                }
            }
        } else {
            VStack(alignment: .leading, spacing: Space.s) {
                HStack(spacing: 6) {
                    Text("n").font(Typo.captionStrong).foregroundStyle(Theme.onAccent)
                        .frame(width: 18, height: 18).background(Theme.brand, in: Circle())
                    Text("Nod").font(Typo.footnoteStrong)
                    Text(Nod.time(message["createdAt"]?.string)).font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
                if let t = message["text"]?.string, !t.isEmpty { MarkdownView(text: t) }
                if let p = message["presentation"], p.object != nil { NodCardView(card: p, busy: busy, onPick: onPick) }
                files
                if let c = message["choices"], c.object != nil { NodChoicesView(choices: c, busy: busy, onChoose: onChoose) }
                if let a = message["approval"], a.object != nil {
                    if a["state"]?.string == "pending" {
                        NodApprovalView(approval: a, busy: busy, onAnswer: onAnswer)
                    } else {
                        Text("\(a["title"]?.string ?? "Approval"): \(a["state"]?.string ?? "")").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                }
                let suggestions = message["suggestions"]?.array?.compactMap(\.string) ?? []
                if !suggestions.isEmpty {
                    WrapRow(spacing: 6, leading: true) {
                        ForEach(suggestions, id: \.self) { s in
                            Button(s) { onSuggest(s) }.buttonStyle(DSButtonStyle(kind: .outline, height: 30)).disabled(busy)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private var files: some View {
        let list = message["files"]?.array ?? []
        if !list.isEmpty {
            WrapRow(spacing: 6, leading: true) {
                ForEach(Array(list.enumerated()), id: \.offset) { _, f in
                    NodFileView(id: f["id"]?.string ?? "", name: f["name"]?.string ?? "file", type: f["type"]?.string ?? "")
                }
            }
        }
    }
}

/// An approval Nod waits for: what it will do, and the verb (the title's first word) or decline.
struct NodApprovalView: View {
    var approval: JSONValue
    var busy: Bool
    var onAnswer: (Bool, String) -> Void

    var body: some View {
        let title = approval["title"]?.string ?? ""
        let verb = title.split(separator: " ").first.map(String.init) ?? "Approve"
        let decline = approval["decline"]?.string ?? "Decline"
        VStack(alignment: .leading, spacing: Space.s) {
            Text(approval["app"]?.string.map { "\($0): \(title)" } ?? title).font(Typo.calloutStrong)
            if let q = approval["question"]?.string { Text(q).font(Typo.callout) }
            NodFacts(items: approval["fields"]?.array ?? [])
            if let b = approval["body"]?.string, !b.isEmpty {
                Text(b).font(Typo.footnote).foregroundStyle(Theme.secondary).textSelection(.enabled)
            }
            HStack(spacing: Space.s) {
                Button(verb) { onAnswer(true, verb) }.buttonStyle(DSButtonStyle(kind: .primary, height: 34))
                Button(decline) { onAnswer(false, decline) }.buttonStyle(DSButtonStyle(kind: .outline, height: 34))
            }
            .disabled(busy)
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warnTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.warnBorder, lineWidth: 0.5))
    }
}

/// A question with options: one tap sends a single choice; several are ticked then sent.
struct NodChoicesView: View {
    var choices: JSONValue
    var busy: Bool
    var onChoose: ([String], String) -> Void
    @State private var picked: [String] = []

    var body: some View {
        let options = choices["options"]?.array ?? []
        if choices["open"]?.bool != true {
            let selected = Set(choices["selected"]?.array?.compactMap(\.string) ?? [])
            let chosen = options.filter { selected.contains($0["id"]?.string ?? "") }.compactMap { $0["label"]?.string }
            if !chosen.isEmpty { Text("You chose: \(chosen.joined(separator: ", "))").font(Typo.footnote).foregroundStyle(Theme.secondary) }
        } else {
            let multiple = choices["multiple"]?.bool == true
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(options.enumerated()), id: \.offset) { _, o in
                    let id = o["id"]?.string ?? ""
                    Button {
                        if multiple { if picked.contains(id) { picked.removeAll { $0 == id } } else { picked.append(id) } }
                        else { onChoose([id], label(for: [id], options)) }
                    } label: {
                        HStack(alignment: .top) {
                            if multiple { Image(systemName: picked.contains(id) ? "checkmark.circle.fill" : "circle").foregroundStyle(Theme.brand) }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(o["label"]?.string ?? id).font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                                if let d = o["description"]?.string { Text(d).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(Space.m)
                        .background(picked.contains(id) ? Theme.accentTint : Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                }
                if multiple {
                    Button("Send") { onChoose(picked, label(for: picked, options)) }
                        .buttonStyle(DSButtonStyle(kind: .primary, height: 34)).disabled(busy || picked.isEmpty)
                }
            }
        }
    }

    private func label(for ids: [String], _ options: [JSONValue]) -> String {
        options.filter { ids.contains($0["id"]?.string ?? "") }.map { o in
            let l = o["label"]?.string ?? ""
            if let d = o["description"]?.string, d.lowercased() != l.lowercased() { return "\(l): \(d)" }
            return l
        }.joined(separator: "\n")
    }
}

/// Label and value rows.
struct NodFacts: View {
    var items: [JSONValue]
    var body: some View {
        if !items.isEmpty {
            Grid(alignment: .leading, horizontalSpacing: Space.m, verticalSpacing: 4) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, f in
                    GridRow {
                        Text(f["label"]?.string ?? "").font(Typo.footnote).foregroundStyle(Theme.secondary)
                        Text(f["value"]?.string ?? f["value"].map { "\($0.double.map { String($0) } ?? "")" } ?? "")
                            .font(f["strong"]?.bool == true ? Typo.footnoteStrong : Typo.footnote)
                            .textSelection(.enabled)
                    }
                }
            }
        }
    }
}

/// One of Nod's cards. A shape this screen does not know says so and the conversation still shows.
struct NodCardView: View {
    var card: JSONValue
    var busy: Bool
    var onPick: (String) -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            if let t = card["title"]?.string { Text(t).font(Typo.calloutStrong) }
            if let c = card["caption"]?.string { Text(c).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if let q = card["pick"]?["question"]?.string { Text(q).font(Typo.callout) }
            content
            if let note = card["note"]?.string { Text(note).font(Typo.caption).foregroundStyle(Theme.secondary) }
            sources
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
    }

    private var canPick: Bool { card["pick"] != nil && card["pick"]?.isNull == false }

    @ViewBuilder private var content: some View {
        switch card["type"]?.string ?? "" {
        case "items": items
        case "facts": facts
        case "compare": compare
        case "schedule": schedule
        case "draft": draft
        case "chart": chart
        case "map": places
        case "flights": flights
        case "booking": booking
        case "image":
            if let id = card["artifactId"]?.string { NodRemoteImage(id: id, alt: card["alt"]?.string ?? "") }
        case "apps":
            WrapRow(spacing: 6, leading: true) {
                ForEach(card["services"]?.array?.compactMap(\.string) ?? [], id: \.self) { DSBadge(text: $0, tone: .neutral) }
            }
        case "bug-report": Text(card["summary"]?.string ?? "").font(Typo.footnote).textSelection(.enabled)
        case "schedule-run":
            VStack(alignment: .leading, spacing: 4) {
                let outcome = card["outcome"]?.string ?? ""
                DSBadge(text: outcome, tone: outcome == "failed" ? .danger : .info)
                if let r = card["reason"]?.string { Text(r).font(Typo.footnote) }
                if let n = card["nextRunAt"]?.string { Text("Next run \(Nod.time(n))").font(Typo.caption).foregroundStyle(Theme.secondary) }
            }
        case "diagram": diagram
        case "seats":
            VStack(alignment: .leading, spacing: 4) {
                if let f = card["flight"]?.string { Text(f).font(Typo.footnote) }
                if let s = card["recommended"]?["seatLabel"]?.string { Text("Recommended seat: \(s)").font(Typo.footnoteStrong) }
                Text("Open Nod to see the seat map.").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
        default: Text("Open Nod to see this card.").font(Typo.caption).foregroundStyle(Theme.secondary)
        }
    }

    // MARK: kinds

    private var items: some View {
        let ranked = card["ranked"]?.bool == true
        return VStack(alignment: .leading, spacing: Space.m) {
            if let l = card["label"]?.string { Text(l).font(Typo.caption).foregroundStyle(Theme.secondary) }
            ForEach(Array((card["items"]?.array ?? []).enumerated()), id: \.offset) { i, it in
                HStack(alignment: .top, spacing: Space.s) {
                    if let img = it["image"]?["artifactId"]?.string { NodRemoteImage(id: img, alt: it["title"]?.string ?? "").frame(width: 56, height: 56).clipped() }
                    VStack(alignment: .leading, spacing: 3) {
                        WrapRow(spacing: 4, leading: true) {
                            if ranked { Text("\(i + 1).").font(Typo.calloutStrong).foregroundStyle(Theme.brand) }
                            Text(it["title"]?.string ?? "").font(Typo.calloutStrong)
                            if let b = it["badge"]?.string { DSBadge(text: b) }
                            ForEach(it["tags"]?.array?.compactMap(\.string) ?? [], id: \.self) { DSBadge(text: $0, tone: .neutral) }
                            if let s = it["status"], let l = s["label"]?.string { DSBadge(text: l, tone: Nod.tone(s["tone"]?.string)) }
                        }
                        if let s = it["sub"]?.string { Text(s).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                        if let r = it["route"], r.object != nil {
                            Text("\(place(r["from"])) → \(place(r["to"]))\(r["duration"]?.string.map { " · \($0)" } ?? "")").font(Typo.footnote)
                        }
                        ForEach(Array((it["journeys"]?.array ?? []).enumerated()), id: \.offset) { _, j in
                            VStack(alignment: .leading, spacing: 2) {
                                Text([j["label"]?.string, j["summary"]?.string].compactMap { $0 }.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.secondary)
                                ForEach(Array((j["legs"]?.array ?? []).enumerated()), id: \.offset) { _, l in
                                    Text("\(place(l["from"])) → \(place(l["to"])) \(l["name"]?.string ?? "")").font(Typo.footnote)
                                }
                            }
                        }
                        if let d = it["detail"]?.string { Text(d).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                        NodFacts(items: it["facts"]?.array ?? [])
                        if let w = it["warning"]?.string { Text(w).font(Typo.footnote).foregroundStyle(Theme.warnText) }
                        if canPick, let t = it["title"]?.string {
                            Button("Choose") { onPick(t) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28)).disabled(busy)
                        }
                    }
                    Spacer(minLength: 0)
                    VStack(alignment: .trailing, spacing: 2) {
                        if let v = it["value"]?.string { Text(v).font(Typo.calloutStrong) }
                        if let v = it["valueSub"]?.string { Text(v).font(Typo.caption).foregroundStyle(Theme.secondary) }
                        if let u = Nod.safeURL(it["url"]?.string) {
                            Button { openURL(u) } label: { Image(systemName: "arrow.up.right.square") }.buttonStyle(.plain).foregroundStyle(Theme.brand)
                                .accessibilityLabel("Open")
                        }
                    }
                }
            }
        }
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                if let s = card["status"], let l = s["label"]?.string { DSBadge(text: l, tone: Nod.tone(s["tone"]?.string)) }
                if let r = card["reference"], let v = r["value"]?.string {
                    Text(r["label"]?.string ?? "").font(Typo.caption).foregroundStyle(Theme.secondary)
                    Text(v).font(Typo.codeSmall).textSelection(.enabled)
                    CopyButton(value: v)
                }
            }
            let stats = card["stats"]?.array ?? []
            if !stats.isEmpty {
                WrapRow(spacing: Space.m, leading: true) {
                    ForEach(Array(stats.enumerated()), id: \.offset) { _, s in
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s["label"]?.string ?? "").font(Typo.caption).foregroundStyle(Theme.secondary)
                            Text(s["value"]?.string ?? "").font(Typo.calloutStrong)
                            if let sub = s["sub"]?.string { Text(sub).font(Typo.caption).foregroundStyle(Theme.secondary) }
                        }
                    }
                }
            }
            NodFacts(items: card["items"]?.array ?? [])
            if let a = card["action"], let u = Nod.safeURL(a["url"]?.string) {
                Button("\(a["label"]?.string ?? "Open") ↗") { openURL(u) }.font(Typo.footnoteStrong)
            }
        }
    }

    private var compare: some View {
        let cols: [JSONValue] = (card["columns"]?.array ?? []).map { $0.string.map { JSONValue.object(["label": .string($0)]) } ?? $0 }
        let rows = card["rows"]?.array ?? []
        let winner = card["winner"]?.int
        return VStack(alignment: .leading, spacing: Space.s) {
            if let v = card["verdict"]?.string { Text(v).font(Typo.calloutStrong) }
            ScrollView(.horizontal) {
                Grid(alignment: .leading, horizontalSpacing: Space.m, verticalSpacing: 6) {
                    GridRow {
                        Text("")
                        ForEach(Array(cols.enumerated()), id: \.offset) { i, c in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c["label"]?.string ?? "").font(Typo.footnoteStrong).foregroundStyle(winner == i ? Theme.brand : Theme.ink)
                                if let s = c["sub"]?.string { Text(s).font(Typo.caption).foregroundStyle(Theme.secondary) }
                                if canPick, let l = c["label"]?.string {
                                    Button("Choose") { onPick(l) }.buttonStyle(DSButtonStyle(kind: .outline, height: 26)).disabled(busy)
                                }
                            }
                        }
                    }
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                        GridRow {
                            Text(r["label"]?.string ?? "").font(Typo.footnote).foregroundStyle(Theme.secondary)
                            ForEach(Array((r["values"]?.array ?? []).enumerated()), id: \.offset) { j, v in
                                Text(v.string ?? v.double.map { String($0) } ?? "").font(r["best"]?.int == j ? Typo.footnoteStrong : Typo.footnote)
                            }
                        }
                    }
                }
            }
        }
    }

    private var schedule: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array((card["items"]?.array ?? []).enumerated()), id: \.offset) { _, it in
                HStack(alignment: .top, spacing: Space.s) {
                    let start = it["start"]?.string ?? ""
                    let span = start + (it["end"]?.string.map { "–\($0)" } ?? "")
                    Text([it["day"]?.string, span.isEmpty ? nil : span].compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.caption).foregroundStyle(Theme.secondary).frame(width: 110, alignment: .leading)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            Text(it["title"]?.string ?? "").font(Typo.footnote).foregroundStyle(it["quiet"]?.bool == true ? Theme.secondary : Theme.ink)
                            if it["clash"]?.bool == true { DSBadge(text: "clash", tone: .danger) }
                        }
                        if let d = it["detail"]?.string { Text(d).font(Typo.caption).foregroundStyle(Theme.secondary) }
                    }
                }
            }
        }
    }

    private var draft: some View {
        let to = card["to"]?.array?.compactMap(\.string).joined(separator: ", ") ?? ""
        let cc = card["cc"]?.array?.compactMap(\.string).joined(separator: ", ")
        var fields: [JSONValue] = []
        if let f = card["from"]?.string { fields.append(["label": "From", "value": .string(f)]) }
        fields.append(["label": "To", "value": .string(to)])
        if let cc { fields.append(["label": "Cc", "value": .string(cc)]) }
        if let s = card["subject"]?.string { fields.append(["label": "Subject", "value": .string(s)]) }
        return VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                if let s = card["status"]?.string { DSBadge(text: s, tone: s == "sent" ? .info : .warn) }
                if let v = card["via"]?.string { Text(v).font(Typo.caption).foregroundStyle(Theme.secondary) }
                if let w = card["when"]?.string { Text(w).font(Typo.caption).foregroundStyle(Theme.secondary) }
            }
            NodFacts(items: fields)
            Text(card["body"]?.string ?? "").font(Typo.footnote).textSelection(.enabled)
                .padding(Space.s).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            if let a = card["attachments"]?.array?.compactMap(\.string), !a.isEmpty {
                Text("Attached: \(a.joined(separator: ", "))").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            if let u = Nod.safeURL(card["open"]?.string) { Button("Open in its app ↗") { openURL(u) }.font(Typo.footnoteStrong) }
        }
    }

    private static let colors: [Color] = [Color(red: 0.30, green: 0.42, blue: 1.0), Color(red: 1.0, green: 0.42, blue: 0.29),
                                          Color(red: 0.09, green: 0.64, blue: 0.29), Color(red: 0.66, green: 0.33, blue: 0.97),
                                          Color(red: 0.85, green: 0.47, blue: 0.02), Color(red: 0.03, green: 0.57, blue: 0.70)]

    /// Bars for every chart kind: one scale across series, pies and donuts as shares of their series.
    private var chart: some View {
        let series = card["series"]?.array ?? []
        let unit = card["unit"]?.string.map { " \($0)" } ?? ""
        let share = ["pie", "donut"].contains(card["chart"]?.string ?? "")
        let all = series.flatMap { ($0["points"]?.array ?? []).map { abs($0["value"]?.double ?? 0) } }
        let maxV = max(all.max() ?? 1, 1)
        return VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(series.enumerated()), id: \.offset) { k, s in
                let points = s["points"]?.array ?? []
                let total = max(points.reduce(0) { $0 + max(0, $1["value"]?.double ?? 0) }, 1)
                if series.count > 1 { Text(s["label"]?.string ?? "").font(Typo.caption).foregroundStyle(Theme.secondary) }
                ForEach(Array(points.enumerated()), id: \.offset) { i, p in
                    let v = p["value"]?.double ?? 0
                    let frac = share ? v / total : abs(v) / maxV
                    HStack(spacing: Space.s) {
                        Text(p["label"]?.string ?? "").font(Typo.caption).frame(width: 90, alignment: .leading).lineLimit(1)
                        GeometryReader { g in
                            RoundedRectangle(cornerRadius: 3).fill(Self.colors[(share ? i : k) % Self.colors.count])
                                .frame(width: max(2, g.size.width * min(1, frac)))
                        }
                        .frame(height: 10)
                        Text("\(v.formatted())\(unit)\(share ? " · \(Int((v / total * 100).rounded()))%" : "")")
                            .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                    }
                }
            }
        }
    }

    private var places: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            ForEach(Array((card["places"]?.array ?? []).enumerated()), id: \.offset) { _, pl in
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(pl["name"]?.string ?? "").font(Typo.calloutStrong)
                        if let d = pl["description"]?.string { Text(d).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    }
                    Spacer()
                    let lat = pl["latitude"]?.double ?? 0
                    let lon = pl["longitude"]?.double ?? 0
                    if let u = Nod.safeURL(pl["url"]?.string) ?? URL(string: "https://www.openstreetmap.org/?mlat=\(lat)&mlon=\(lon)#map=15/\(lat)/\(lon)") {
                        Button("Map ↗") { openURL(u) }.font(Typo.footnoteStrong)
                    }
                }
            }
        }
    }

    private var flights: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            ForEach(Array((card["options"]?.array ?? []).enumerated()), id: \.offset) { _, o in
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 4) {
                            Text(o["label"]?.string ?? "Option").font(Typo.calloutStrong)
                            if o["recommended"]?.bool == true { DSBadge(text: "recommended") }
                            if let s = o["status"]?.string, s != "unknown" { DSBadge(text: s, tone: .neutral) }
                            if let r = o["bookingReference"]?.string { Text(r).font(Typo.codeSmall).textSelection(.enabled) }
                        }
                        ForEach(Array((o["journeys"]?.array ?? []).enumerated()), id: \.offset) { _, j in
                            Text([j["label"]?.string, j["duration"]?.string].compactMap { $0 }.joined(separator: " · ")).font(Typo.caption).foregroundStyle(Theme.secondary)
                            ForEach(Array((j["segments"]?.array ?? []).enumerated()), id: \.offset) { _, s in
                                let dep = s["departure"]
                                let arr = s["arrival"]
                                Text("\(dep?["time"]?.string ?? "") \(dep?["airport"]?.string ?? "") → \(arr?["time"]?.string ?? "") \(arr?["airport"]?.string ?? "")")
                                    .font(Typo.footnoteStrong)
                                Text([s["airline"]?.string, s["flightNumber"]?.string, s["cabin"]?.string, s["duration"]?.string].compactMap { $0 }.joined(separator: " · "))
                                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                            }
                        }
                        if let b = o["baggage"]?.string { Text(b).font(Typo.caption).foregroundStyle(Theme.secondary) }
                    }
                    Spacer(minLength: 0)
                    VStack(alignment: .trailing) {
                        if let p = o["price"]?.string { Text(p).font(Typo.calloutStrong) }
                        if let u = Nod.safeURL(o["url"]?.string) {
                            Button { openURL(u) } label: { Image(systemName: "arrow.up.right.square") }.buttonStyle(.plain).foregroundStyle(Theme.brand)
                                .accessibilityLabel("Open")
                        }
                    }
                }
            }
        }
    }

    private var booking: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            bookingView(card)
            ForEach(Array((card["alternatives"]?.array ?? []).enumerated()), id: \.offset) { _, a in
                Divider()
                bookingView(a)
            }
        }
    }

    private func bookingView(_ b: JSONValue) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Text(b["name"]?.string ?? "").font(Typo.calloutStrong)
                let st = b["status"]?.string ?? ""
                if !st.isEmpty { DSBadge(text: st, tone: st == "confirmed" ? .info : st == "cancelled" ? .danger : .warn) }
                if let u = Nod.safeURL(b["url"]?.string) {
                    Button { openURL(u) } label: { Image(systemName: "arrow.up.right.square") }.buttonStyle(.plain).foregroundStyle(Theme.brand)
                        .accessibilityLabel("Open")
                }
            }
            NodFacts(items: b["facts"]?.array ?? [])
            if let r = b["rating"], let v = r["value"]?.double {
                Text("\(v.formatted())/\(r["scale"]?.double?.formatted() ?? "")\(r["count"]?.double.map { " (\($0.formatted()))" } ?? "") on \(r["sourceLabel"]?.string ?? "")")
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            ForEach(b["notes"]?.array?.compactMap(\.string) ?? [], id: \.self) { n in Text("• \(n)").font(Typo.footnote) }
        }
    }

    private var diagram: some View {
        let nodes = card["nodes"]?.array ?? []
        let name = Dictionary(nodes.compactMap { n in n["id"]?.string.map { ($0, n["label"]?.string ?? $0) } }, uniquingKeysWith: { a, _ in a })
        return VStack(alignment: .leading, spacing: 4) {
            WrapRow(spacing: 6, leading: true) {
                ForEach(Array(nodes.enumerated()), id: \.offset) { _, n in DSBadge(text: n["label"]?.string ?? "", tone: .neutral) }
            }
            ForEach(Array((card["edges"]?.array ?? []).enumerated()), id: \.offset) { _, e in
                let from = e["from"]?.string ?? ""
                let to = e["to"]?.string ?? ""
                Text("\(name[from] ?? from) → \(name[to] ?? to)\(e["label"]?.string.map { " (\($0))" } ?? "")").font(Typo.footnote)
            }
        }
    }

    @ViewBuilder private var sources: some View {
        let list = (card["sources"]?.array ?? []).compactMap { s in Nod.safeURL(s["url"]?.string).map { (s["label"]?.string ?? $0.host() ?? "Source", $0) } }
        if !list.isEmpty || card["asOf"]?.string != nil {
            WrapRow(spacing: 8, leading: true) {
                if let a = card["asOf"]?.string { Text(a).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                ForEach(Array(list.enumerated()), id: \.offset) { _, s in
                    Button(s.0) { openURL(s.1) }.font(Typo.caption)
                }
            }
        }
    }

    private func place(_ p: JSONValue?) -> String {
        [p?["place"]?.string, p?["time"]?.string].compactMap { $0 }.joined(separator: " ")
    }
}

private struct CopyButton: View {
    var value: String
    @State private var done = false
    var body: some View {
        Button(done ? "Copied" : "Copy") {
            #if os(iOS)
            UIPasteboard.general.string = value
            #else
            NSPasteboard.general.clearContents(); NSPasteboard.general.setString(value, forType: .string)
            #endif
            done = true
            Task { try? await Task.sleep(for: .seconds(1.5)); done = false }
        }
        .font(Typo.caption)
    }
}

/// A file Nod made or received: a picture shows, anything else opens as a file.
struct NodFileView: View {
    var id: String
    var name: String
    var type: String
    @Environment(HarnessStore.self) private var store
    @State private var url: URL?
    @State private var failed = false

    var body: some View {
        if type.hasPrefix("image/") {
            NodRemoteImage(id: id, alt: name).frame(maxWidth: 220, maxHeight: 220)
        } else {
            Group {
                if let url {
                    ShareLink(item: url) { Label(name, systemImage: "doc") }
                } else {
                    Button { Task { await fetch() } } label: { Label(failed ? "\(name) (retry)" : name, systemImage: "arrow.down.doc") }
                }
            }
            .font(Typo.footnote)
        }
    }

    private func fetch() async {
        do { url = try await store.rpc.download("api/nod/file", query: ["id": id], filename: name, folder: "nod-\(id)", htmlIsSignIn: false) }
        catch { failed = true }
    }
}

/// A picture served by /api/nod/file, loaded with the app's sign-in.
struct NodRemoteImage: View {
    var id: String
    var alt: String
    @Environment(HarnessStore.self) private var store
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                    .accessibilityLabel(alt)
            } else if failed {
                Label(alt.isEmpty ? "Picture" : alt, systemImage: "photo").font(Typo.caption).foregroundStyle(Theme.secondary)
            } else {
                ProgressView().frame(width: 40, height: 40)
            }
        }
        .task(id: id) {
            #if DEBUG
            if Demo.isOn { failed = true; return }
            #endif
            do {
                let u = try await store.rpc.download("api/nod/file", query: ["id": id], filename: "\(id).img", folder: "nod-\(id)", htmlIsSignIn: false)
                image = UIImage(contentsOfFile: u.path)
                failed = image == nil
            } catch { failed = true }
        }
    }
}

/// A picture of Nod's browser, every 4 s while Nod works, every 30 s otherwise.
struct NodScreenView: View {
    var working: Bool
    @Environment(HarnessStore.self) private var store
    @State private var image: UIImage?
    @State private var note = "Loading…"

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                    .accessibilityLabel("Nod's browser")
            }
            if image == nil || !note.isEmpty { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
        .task(id: working) {
            #if DEBUG
            if Demo.isOn { note = "Demo: no picture."; return }
            #endif
            while !Task.isCancelled {
                await grab()
                try? await Task.sleep(for: .seconds(working ? 4 : 30))
            }
        }
    }

    private func grab() async {
        do {
            let u = try await store.rpc.download("api/nod/screen", query: ["t": String(Int(Date().timeIntervalSince1970))],
                                                 filename: "screen.img", folder: "nod-screen", htmlIsSignIn: false)
            if let img = UIImage(contentsOfFile: u.path) { image = img; note = "" } else { note = "No picture of the browser yet." }
        } catch let e {
            let message = e.localizedDescription
            note = (try? JSONValue.parse(Data(message.utf8)))?["error"]?.string ?? (message.isEmpty ? "The browser cannot be reached." : message)
        }
    }
}
