import SwiftUI
import UniformTypeIdentifiers

/// Today as a native screen (web: the today bundle over /api/workbench/*): the day
/// (what needs you, what runs, reminders, bookmarks, what changed), the inbox of
/// attention items, capturing a task into a session, and the 14-day journal.
struct TodayView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var tab = Tab.today
    @State private var base: JSONValue?
    @State private var items: [JSONValue] = []
    @State private var raw: [String: JSONValue] = [:]
    @State private var reminders: JSONValue?
    @State private var bookmarks: [JSONValue] = []
    @State private var journal: JSONValue?
    @State private var me: JSONValue?
    @State private var week: JSONValue?
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var filter = ""
    @State private var later: String?
    @State private var noteEditing: NoteEdit?
    // capture
    @State private var capTitle = ""
    @State private var capText = ""
    @State private var capURL = ""
    @State private var capWorkspace = ""
    @State private var capFiles: [CapFile] = []
    @State private var importing = false
    @State private var requestId = UUID().uuidString
    /// The bookmarks as one Markdown file, ready to share.
    @State private var exported: URL?

    enum Tab: String, CaseIterable { case today = "Today", inbox = "Inbox", capture = "Capture", journal = "Journal" }
    struct NoteEdit: Identifiable { var id: String; var sessionId: String; var messageId: String; var text: String }
    struct CapFile: Identifiable { var id = UUID(); var name: String; var data: Data }

    private static let laterChoices: [(String, String)] = [("hour", "In an hour"), ("tomorrow", "Tomorrow morning"), ("week", "Next week")]

    @State private var morePath: [TodayMore] = []

    var body: some View {
        NavigationStack(path: $morePath) {
            List {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                if let notice { Section { Text(notice).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
                #if os(iOS)
                Section {
                    Picker("Show", selection: $tab) {
                        ForEach(Tab.allCases, id: \.self) { t in
                            Text(t == .inbox && !items.isEmpty ? "Inbox \(items.count)" : t.rawValue).tag(t)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                }
                #endif
                switch tab {
                case .today: todaySections
                case .inbox: inboxSections
                case .capture: captureSections
                case .journal: journalSections
                }
            }
            #if os(macOS)
            .macPageForm()
            .safeAreaInset(edge: .top, spacing: 0) {
                Segmented(options: Tab.allCases.map { t in
                    (t.rawValue, t == .inbox && !items.isEmpty ? "Inbox \(items.count)" : t.rawValue)
                }, selection: Binding(get: { tab.rawValue }, set: { tab = Tab(rawValue: $0) ?? .today }))
                .macPageRail().padding(.vertical, 8)
            }
            .macPageHeader("Today", onlyInPage: true) {
                Menu {
                    ForEach(TodayMore.allCases) { m in
                        Button { morePath.append(m) } label: { Label(m.rawValue, systemImage: m.icon) }
                    }
                } label: { Label("More", systemImage: "ellipsis.circle") }
                .menuStyle(.button)
            }
            #endif
            .navigationTitle("Today")
            .navigationDestination(for: TodayMore.self) { $0.page.macBackHeader("Today", $0.rawValue) }
            .toolbar {
                DoneToolbarItem(placement: .cancellationAction, action: close)
            }
            .pageActions(refresh: { await loadAll() }) {
                Menu {
                    ForEach(TodayMore.allCases) { m in
                        Button { morePath.append(m) } label: { Label(m.rawValue, systemImage: m.icon) }
                    }
                } label: { Label("More", systemImage: "ellipsis.circle") }
            }
            .refreshable { await loadAll() }
            .task {
                #if DEBUG
                if Demo.isOn {
                    base = Demo.todayWorkbench; items = Demo.today["attention"]?.array ?? []
                    reminders = Demo.todayReminders; bookmarks = Demo.workbenchBookmarks
                    return
                }
                #endif
                await loadMe()
                while !Task.isCancelled {
                    await loadAll()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
            .onChange(of: tab) { _, t in if t == .journal, journal == nil { Task { await loadJournal() } } }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { addFiles(urls) }
            }
            .sheet(item: Binding(get: { exported.map(ExportedFile.init) }, set: { if $0 == nil { exported = nil } })) { f in
                ShareSheet(items: [f.url]).presentationDetents([.medium, .large])
            }
            .alert("Note on the bookmark", isPresented: Binding(get: { noteEditing != nil }, set: { if !$0 { noteEditing = nil } })) {
                TextField("Why you keep this answer", text: Binding(get: { noteEditing?.text ?? "" }, set: { noteEditing?.text = $0 }))
                Button("Save") { if let e = noteEditing { Task { await act(["action": "bookmark.note", "sessionId": .string(e.sessionId), "messageId": .string(e.messageId), "note": .string(e.text)]); await loadBookmarks() } } }
                Button("Cancel", role: .cancel) { noteEditing = nil }
            }
        }
    }

    // MARK: Today

    @ViewBuilder private var todaySections: some View {
        let running = runningRows
        Section {
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: Space.m) {
                tile("Needs you", base == nil ? "…" : "\(items.count)")
                tile("Running", base == nil ? "…" : "\(running.count)")
                tile("Model", modelLine.0, muted: modelLine.1)
                tile("Last update", updateLine.0, note: updateLine.1)
            }
            if let words = week?["words"]?.string {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your last 7 days").font(Typo.footnoteStrong)
                    Text(words).font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            }
        }
        remindersSection
        bookmarksSection
        Section {
            if items.isEmpty { Text(base == nil ? "Loading…" : "Nothing is waiting for you.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(items.prefix(6).enumerated()), id: \.offset) { _, item in attentionRow(item, compact: true) }
            if items.count > 6 { Button("All \(items.count) items") { tab = .inbox } }
        } header: { Text("Needs you") }
        Section {
            if running.isEmpty { Text(base == nil ? "Loading…" : "Nothing is running.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(running, id: \.key) { r in
                Button {
                    if let sid = r.sessionId { close(); store.open(sid) }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.title).font(Typo.callout).foregroundStyle(Theme.ink)
                            Text(r.note).font(Typo.caption).foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        DSBadge(text: r.waiting ? "Waiting" : "Running", tone: r.waiting ? .warn : .info)
                    }
                }
                .disabled(r.sessionId == nil)
            }
        } header: { Text("Running now") }
        if let latest = me?["changes"]?[0], latest.object != nil {
            Section {
                Text(latest["title"]?.string ?? "").font(Typo.calloutStrong)
                ForEach(Array((latest["items"]?.array?.compactMap(\.string) ?? []).enumerated()), id: \.offset) { _, line in
                    Text("• \(line)").font(Typo.footnote)
                }
            } header: { Text("What changed") }
        }
        Section {
            ForEach(TodayMore.allCases) { m in
                NavigationLink(value: m) {
                    Label {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(m.rawValue).font(Typo.callout)
                            Text(m.note).font(Typo.caption).foregroundStyle(Theme.secondary)
                        }
                    } icon: { Image(systemName: m.icon) }
                }
            }
        } header: { Text("More") }
    }

    private func tile(_ name: String, _ value: String, note: String? = nil, muted: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).font(Typo.caption).foregroundStyle(Theme.secondary)
            Text(value).font(Typo.bodyStrong).foregroundStyle(muted ? Theme.secondary : Theme.ink).lineLimit(2)
            if let note { Text(note).font(Typo.caption).foregroundStyle(Theme.tertiary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private struct RunRow { var key: String; var title: String; var note: String; var sessionId: String?; var waiting: Bool }

    private var runningRows: [RunRow] {
        var rows = (base?["sessions"]?.array ?? []).filter { $0["running"]?.bool == true }.map {
            RunRow(key: $0["id"]?.string ?? UUID().uuidString, title: $0["title"]?.string ?? "Untitled chat", note: "Chat", sessionId: $0["id"]?.string, waiting: false)
        }
        for run in raw["missions"]?["runs"]?.array ?? [] where ["running", "waiting"].contains(run["status"]?.string ?? "") {
            let steps = run["steps"]?.array ?? []
            let done = steps.filter { ["verified", "done", "completed"].contains($0["status"]?.string ?? "") }.count
            rows.append(RunRow(key: "run:\(run["id"]?.string ?? "")", title: run["name"]?.string ?? "Mission run",
                               note: "Mission · step \(min(done + 1, max(steps.count, 1))) of \(max(steps.count, 1))", sessionId: nil,
                               waiting: run["status"]?.string == "waiting"))
        }
        return rows
    }

    private var modelLine: (String, Bool) {
        let serving = raw["compute"]?["scheduler"]?["serving"]?.array ?? []
        if let l = serving.first(where: { $0["loading"]?.object != nil }) {
            let p = l["loading"]?["progress"]?.double
            let pct = p.map { " \(Int(($0 <= 1 ? $0 * 100 : $0).rounded()))%" } ?? ""
            return ("\(l["loading"]?["label"]?.string ?? l["name"]?.string ?? "") · loading\(pct)", false)
        }
        let up = serving.filter { $0["model"]?.string != nil && $0["loading"]?.object == nil }.compactMap { $0["model"]?.string }
        return up.isEmpty ? ("Not reported", true) : ("\(up.joined(separator: ", ")) · ready", false)
    }

    private var updateLine: (String, String?) {
        guard let latest = me?["changes"]?[0] else { return ("Unknown", nil) }
        let n = latest["items"]?.array?.count ?? 0
        let day = (latest["date"]?.string ?? "").prefix(10)
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
        let shown = f.date(from: String(day)).map { $0.formatted(.dateTime.day().month(.abbreviated)) } ?? "No date"
        return (shown, "\(n) \(n == 1 ? "change" : "changes")")
    }

    // MARK: reminders and bookmarks

    @ViewBuilder private var remindersSection: some View {
        let list = (reminders?["due"]?.array ?? []) + (reminders?["upcoming"]?.array ?? [])
        Section {
            if list.isEmpty {
                Text(reminders == nil ? "Loading…" : "No reminder. \"Remind me of this chat\" in a chat's menu tells you about it at the time you choose.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(Array(list.enumerated()), id: \.offset) { _, r in
                let id = r["id"]?.string ?? ""
                let dueAt = Nod.date(r["dueAt"]?.string)
                let due = (dueAt ?? .distantFuture) <= Date()
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r["title"]?.string ?? "Untitled chat").font(Typo.callout)
                            Text(dueAt.map { (due ? "Due " : "") + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")
                                .font(Typo.caption).foregroundStyle(due ? Theme.warnText : Theme.secondary)
                            if let n = r["note"]?.string, !n.isEmpty { Text("Note: \(n)").font(Typo.caption) }
                        }
                        Spacer()
                        if due { DSBadge(text: "Due", tone: .warn) }
                    }
                    HStack(spacing: Space.s) {
                        Button("Open") { if let s = r["sessionId"]?.string { close(); store.open(s) } }
                            .buttonStyle(DSButtonStyle(kind: .primary, height: 28))
                        Button("Done") {
                            var body: [String: JSONValue] = ["action": "reminder.done", "id": .string(id), "dueAt": r["dueAt"] ?? .null]
                            if let rep = r["repeat"]?.string, !rep.isEmpty { body["repeat"] = .string(rep) }
                            Task { await act(body); await loadReminders() }
                        }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        if let rep = r["repeat"]?.string, !rep.isEmpty {
                            Button("Stop repeating") { Task { await act(["action": "reminder.stop", "id": .string(id)]); await loadReminders() } }
                                .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        }
                        Menu("Later") {
                            ForEach(Self.laterChoices, id: \.0) { when, text in
                                Button(text) { Task { await act(["action": "reminder.later", "id": .string(id), "when": .string(when), "zone": .string(TimeZone.current.identifier)]); await loadReminders() } }
                            }
                        }
                        .font(Typo.footnoteStrong)
                    }
                    .disabled(busy)
                }
            }
        } header: { Text("Reminders") }
    }

    @ViewBuilder private var bookmarksSection: some View {
        Section {
            if bookmarks.isEmpty {
                Text("No bookmark yet. The bookmark button under an answer keeps it here, with a note if you want.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(Array(bookmarks.enumerated()), id: \.offset) { _, b in
                let sid = b["sessionId"]?.string ?? ""
                let mid = b["messageId"]?.string ?? ""
                Button {
                    if !sid.isEmpty { close(); store.open(sid) }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(b["text"]?.string ?? "An answer without text").font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(3)
                        Text([b["title"]?.string ?? "Untitled chat", Nod.time(b["at"]?.string)].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                        if let n = b["note"]?.string, !n.isEmpty { Text("Note: \(n)").font(Typo.caption).foregroundStyle(Theme.ink) }
                    }
                }
                .contextMenu {
                    Button(b["note"]?.string?.isEmpty == false ? "Edit note" : "Add note") {
                        noteEditing = NoteEdit(id: sid + mid, sessionId: sid, messageId: mid, text: b["note"]?.string ?? "")
                    }
                    Button("Remove bookmark", role: .destructive) {
                        Task { await act(["action": "bookmark.remove", "sessionId": .string(sid), "messageId": .string(mid)]); await loadBookmarks() }
                    }
                }
                .swipeActions {
                    Button("Remove", role: .destructive) {
                        Task { await act(["action": "bookmark.remove", "sessionId": .string(sid), "messageId": .string(mid)]); await loadBookmarks() }
                    }
                    Button("Note") { noteEditing = NoteEdit(id: sid + mid, sessionId: sid, messageId: mid, text: b["note"]?.string ?? "") }
                }
            }
        } header: {
            HStack {
                Text("Bookmarks")
                Spacer()
                if !bookmarks.isEmpty {
                    Button("Download as Markdown") { Task { await exportBookmarks() } }
                        .font(Typo.caption).disabled(busy)
                        .accessibilityHint("One file with every bookmark: the title of its chat, the date, your note and the whole answer")
                }
            }
        }
    }

    private func exportBookmarks() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            #if DEBUG
            if Demo.isOn { exported = try Workbench.write("# Bookmarks\n\nThe demo's bookmarks.\n", named: "bookmarks.md"); return }
            #endif
            exported = try await Workbench.exportBookmarks(store.rpc)
        } catch let e { error = e.localizedDescription }
    }

    // MARK: Inbox

    @ViewBuilder private var inboxSections: some View {
        let shown = filter.isEmpty ? items : items.filter {
            "\($0["title"]?.string ?? "") \($0["message"]?.string ?? "") \($0["kind"]?.string ?? "")".localizedCaseInsensitiveContains(filter)
        }
        Section {
            TextField("Filter attention items", text: $filter).autocorrectionDisabled()
            if shown.isEmpty { Text(base == nil ? "Loading work…" : "No matching attention items.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, item in attentionRow(item, compact: false) }
        } header: { Text("Needs your attention") } footer: {
            Text("Review the evidence, then act in the session or tool that owns the decision.")
        }
    }

    private func attentionRow(_ item: JSONValue, compact: Bool) -> some View {
        let kind = item["kind"]?.string ?? ""
        let source = item["source"]?.string ?? "workbench"
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top) {
                Text(item["title"]?.string ?? "").font(Typo.calloutStrong)
                Spacer()
                DSBadge(text: Self.label(source == "workbench" ? kind : source), tone: .neutral)
            }
            if !compact, let m = item["message"]?.string, !m.isEmpty { Text(m).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if let at = item["updatedAt"]?.string { Text(Nod.time(at)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            HStack(spacing: Space.s) {
                if kind == "memory_review", item["targetId"] != nil {
                    Button("Accept") { Task { await review(item, "memory.accept") } }.buttonStyle(DSButtonStyle(kind: .primary, height: 28))
                    Button("Reject") { Task { await review(item, "memory.remove") } }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                }
                if let fix = item["fix"]?.string, let sid = item["sessionId"]?.string {
                    Button("Start a fix") {
                        Task { if await act(["action": "fix", "sessionId": .string(sid), "text": .string(fix)]) { close(); store.open(sid) } }
                    }
                    .buttonStyle(DSButtonStyle(kind: .primary, height: 28))
                }
                if let sid = item["sessionId"]?.string {
                    Button("Open") { close(); store.open(sid) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                }
                if let href = item["href"]?.string, let u = Nod.safeURL(href) {
                    Button("Evidence") { openURL(u) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                }
                if item["canAcknowledge"]?.bool == true {
                    Button("Dismiss") {
                        Task { await act(["action": "acknowledge", "id": item["id"] ?? .null, "revision": item["revision"] ?? .null]); await loadAll() }
                    }
                    .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                }
            }
            .disabled(busy)
        }
    }

    // MARK: Capture

    @ViewBuilder private var captureSections: some View {
        Section {
            TextField("What needs doing?", text: $capTitle).onChange(of: capTitle) { _, _ in requestId = UUID().uuidString }
            Picker("Project workspace", selection: $capWorkspace) {
                Text("Default workspace").tag("")
                ForEach((base?["options"]?["workspaces"]?.array ?? []).compactMap { w in w["id"]?.string.map { ($0, w["title"]?.string ?? $0) } }, id: \.0) { id, t in
                    Text(t).tag(id)
                }
            }
            TextField("Describe the outcome you want.", text: $capText, axis: .vertical).lineLimit(3...10)
                .onChange(of: capText) { _, _ in requestId = UUID().uuidString }
            TextField("Source URL (https://…)", text: $capURL).autocorrectionDisabled()
            #if os(iOS)
                .keyboardType(.URL).textInputAutocapitalization(.never)
            #endif
        } header: { Text("Capture a task") } footer: {
            Text("Send a note, link, photo, document or voice file into a project session.")
        }
        Section {
            ForEach(capFiles) { f in
                HStack {
                    Text(f.name).font(Typo.footnote).lineLimit(1)
                    Spacer()
                    Text("\(Int((Double(f.data.count) / 1024).rounded(.up))) KiB").font(Typo.caption).foregroundStyle(Theme.secondary)
                }
                .swipeActions { Button("Remove", role: .destructive) { capFiles.removeAll { $0.id == f.id } } }
            }
            Button("Attach files") { importing = true }.disabled(capFiles.count >= 4)
            #if os(iOS)
            CaptureVoiceControls(text: $capText, disabled: busy || capFiles.count >= 4, onAudio: { name, data in
                addVoice(name, data)
            }, onError: { error = $0 })
            #endif
        } header: { Text("Files and voice") } footer: {
            #if os(iOS)
            Text("Up to four files, 8 MiB each and 12 MiB in all. Dictate writes what you say into the instructions. Record voice attaches the audio; its transcription depends on the session's tools.")
            #else
            Text("Up to four files, 8 MiB each and 12 MiB in all.")
            #endif
        }
        Section {
            Button(busy ? "Sending…" : "Capture task") { Task { await capture() } }
                .disabled(busy || (capText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && capURL.isEmpty && capFiles.isEmpty))
        }
        TodayRecentCaptures(captures: base?["captures"]?.array ?? []) { sid in close(); store.open(sid) }
    }

    /// A recorded voice file joins the attachments, within the same limits.
    private func addVoice(_ name: String, _ data: Data) {
        let merged = capFiles + [CapFile(name: name, data: data)]
        guard merged.count <= 4, data.count <= 8 * 1024 * 1024, merged.reduce(0, { $0 + $1.data.count }) <= 12 * 1024 * 1024 else {
            error = "Attach up to four files, 8 MiB each and 12 MiB total."; return
        }
        capFiles = merged; error = nil; requestId = UUID().uuidString
    }

    private func addFiles(_ urls: [URL]) {
        var merged = capFiles
        for u in urls {
            let scoped = u.startAccessingSecurityScopedResource()
            defer { if scoped { u.stopAccessingSecurityScopedResource() } }
            let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            if size > 8 * 1024 * 1024 { error = "Attach up to four files, 8 MiB each and 12 MiB total."; return }
            guard let d = try? Data(contentsOf: u, options: .mappedIfSafe) else { error = "\(u.lastPathComponent) could not be read."; return }
            merged.append(CapFile(name: u.lastPathComponent, data: d))
        }
        if merged.count > 4 || merged.reduce(0, { $0 + $1.data.count }) > 12 * 1024 * 1024 {
            error = "Attach up to four files, 8 MiB each and 12 MiB total."; return
        }
        capFiles = merged; error = nil; requestId = UUID().uuidString
    }

    private func capture() async {
        busy = true; error = nil; notice = nil
        defer { busy = false }
        let body: JSONValue = .object([
            "requestId": .string(requestId), "title": .string(capTitle.isEmpty ? "Captured task" : capTitle),
            "text": .string(capText), "url": .string(capURL), "workspaceId": .string(capWorkspace),
            "files": .array(capFiles.map { .object(["name": .string($0.name), "data": .string($0.data.base64EncodedString())]) }),
        ])
        do {
            let r = try await store.rpc.http("POST", "api/workbench/capture", json: body, headers: ["x-harness": "1"], timeout: 120)
            capTitle = ""; capText = ""; capURL = ""; capFiles = []; requestId = UUID().uuidString
            notice = "Task queued. The session contains your capture."
            if let sid = r["capture"]?["sessionId"]?.string { close(); store.open(sid) }
        } catch let e { error = e.localizedDescription }
    }

    // MARK: Journal

    @ViewBuilder private var journalSections: some View {
        if journal == nil {
            Section { ProgressView() }
        } else if let j = journal {
            if j["partial"]?.bool == true {
                Section { Text("Some chats could not be read in time, so a few rows may be missing.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
            let days = j["days"]?.array ?? []
            if days.isEmpty { Section { Text("Nothing was recorded in the last 14 days.").font(Typo.footnote).foregroundStyle(Theme.secondary) } }
            ForEach(Array(days.enumerated()), id: \.offset) { _, day in
                Section {
                    ForEach(Array((day["chats"]?.array ?? []).enumerated()), id: \.offset) { _, c in
                        Button { if let s = c["id"]?.string { close(); store.open(s) } } label: {
                            journalLine(c["title"]?.string ?? "Chat", (c["turns"]?.int ?? 0) > 1 ? "Chat · \(c["turns"]?.int ?? 0) turns" : "Chat", c["state"]?.string ?? "")
                        }
                    }
                    ForEach(Array((day["runs"]?.array ?? []).enumerated()), id: \.offset) { _, r in
                        let steps = r["steps"]?.int ?? 0
                        journalLine(r["name"]?.string ?? "Mission run", steps > 0 ? "Mission run · \(steps) \(steps == 1 ? "step" : "steps")" : "Mission run", r["state"]?.string ?? "")
                    }
                    if let more = day["more"]?.int, more > 0 { Text("And \(more) more.").font(Typo.caption).foregroundStyle(Theme.secondary) }
                } header: {
                    HStack {
                        Text((day["date"]?.string == j["today"]?.string ? "Today, " : "") + (day["name"]?.string ?? ""))
                        Spacer()
                        if let md = day["markdown"]?.string {
                            Button("Copy") { Self.copy(md); notice = "\(day["name"]?.string ?? "The day") is copied as Markdown." }.font(Typo.caption)
                        }
                    }
                }
            }
        }
    }

    private func journalLine(_ title: String, _ note: String, _ state: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Typo.callout).foregroundStyle(Theme.ink)
                Text(note).font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            Spacer()
            if !state.isEmpty { DSBadge(text: Self.label(state), tone: .neutral) }
        }
    }

    // MARK: loading and actions

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private var zone: String { TimeZone.current.identifier }

    private func loadAll() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            let b = try await store.rpc.http("GET", "api/workbench/state")
            var list = (b["attention"]?.array ?? []).map { Self.with($0, ["source": "workbench"]) }
            var rawNext: [String: JSONValue] = [:]
            for src in b["sources"]?.array ?? [] {
                guard let sid = src["id"]?.string, let path = src["path"]?.string else { continue }
                let rel = path.hasPrefix("/") ? String(path.dropFirst()) : path
                // A source of a plugin this person does not have (Automations, Projects, PR status).
                if let f = ServerFeature.of(path: rel), !FeatureAvailability.shared.offers(f) { continue }
                guard let d = try? await store.rpc.http("GET", rel) else { continue }
                rawNext[sid] = d
                list += Self.sourceItems(sid, src, d).map { Self.with($0, ["id": .string("\(sid):\($0["id"]?.string ?? "")"), "source": .string(sid), "canAcknowledge": false]) }
            }
            var seen = Set<String>()
            list = list.filter { seen.insert($0["id"]?.string ?? UUID().uuidString).inserted }
                .sorted { ($0["updatedAt"]?.string ?? "") > ($1["updatedAt"]?.string ?? "") }
            base = b; items = list; raw = rawNext; error = nil
        } catch let e {
            // The workbench plugin is gone: the page closes (FeatureAvailability).
            if FeatureAvailability.shared.note(e, for: .workbench) { return }
            error = e.localizedDescription
        }
        await loadReminders()
        await loadBookmarks()
    }

    private func loadMe() async {
        me = try? await store.rpc.http("GET", "__harness/api/me", headers: ["x-harness": "1"])
        week = try? await store.rpc.http("GET", "__harness/api/week", headers: ["x-harness": "1"])
    }

    private func loadReminders() async {
        if let r = try? await store.rpc.http("GET", "api/workbench/reminders", query: ["week": "1", "zone": zone]) { reminders = r }
    }

    private func loadBookmarks() async {
        if let b = try? await store.rpc.http("GET", "api/workbench/bookmarks") { bookmarks = b["bookmarks"]?.array ?? [] }
    }

    private func loadJournal() async {
        let offset = TimeZone.current.secondsFromGMT() / 60
        do { journal = try await store.rpc.http("GET", "api/workbench/journal", query: ["offset": String(offset), "zone": zone]) }
        catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> Bool {
        busy = true; error = nil
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "api/workbench/act", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
            if let due = r["reminder"]?["dueAt"]?.string, let d = Nod.date(due) {
                notice = "Next: \(d.formatted(date: .abbreviated, time: .shortened))."
            }
            return true
        } catch let e { error = e.localizedDescription; return false }
    }

    private func review(_ item: JSONValue, _ action: String) async {
        busy = true; defer { busy = false }
        do {
            try await Projects.act(store.rpc, ["action": .string(action), "projectId": item["projectId"] ?? .null,
                                                "id": item["targetId"] ?? .null, "revision": item["revision"] ?? .null])
            await loadAll()
        } catch let e { error = e.localizedDescription }
    }

    // MARK: helpers

    static func label(_ s: String) -> String { s.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ") }

    static func with(_ v: JSONValue, _ extra: [String: JSONValue]) -> JSONValue {
        var o = v.object ?? [:]
        for (k, x) in extra { o[k] = x }
        return .object(o)
    }

    /// The attention items a source adds, as the web page reads them (browser inbox, connectors, automations, the rest).
    static func sourceItems(_ id: String, _ source: JSONValue, _ data: JSONValue) -> [JSONValue] {
        switch id {
        case "browser":
            return (data["items"]?.array ?? []).map { i in
                .object(["id": i["id"] ?? .null, "kind": i["status"] ?? i["kind"] ?? .null, "title": i["title"] ?? .null,
                         "message": i["description"] ?? .string("Open the browser work inbox to review this item."), "revision": i["revision"] ?? .null])
            }
        case "connectors":
            return (data["connectors"]?.array ?? []).filter { c in
                c["enabled"]?.bool != false && ["error", "connecting"].contains(c["status"]?["state"]?.string ?? "")
            }.map { c in
                let state = c["status"]?["state"]?.string ?? ""
                return .object(["id": .string("connector:\(c["id"]?.string ?? "")"), "kind": "connector",
                                "title": .string("\(c["name"]?.string ?? ""): \(state)"),
                                "message": c["status"]?["error"] ?? .string("The connector is connecting. Open connector settings to inspect its current status.")])
            }
        case "automations":
            let shown = ["failed", "interrupted", "uncertain", "waiting", "unverified", "verified"]
            return (data["tasks"]?.array ?? []).flatMap { t in
                (t["runs"]?.array ?? []).filter { shown.contains($0["status"]?.string ?? "") }.prefix(3).map { r in
                    let st = r["status"]?.string ?? ""
                    let msg = r["error"]?.string ?? (st == "verified" ? "The configured checks passed. Review the receipt."
                        : st == "unverified" ? "This run ended without a verified outcome. Review the checks and evidence." : "Open the run to inspect the next action.")
                    return JSONValue.object(["id": .string("automation:\(t["id"]?.string ?? ""):\(r["id"]?.string ?? "")"), "kind": .string(st),
                                             "title": .string("\(t["name"]?.string ?? ""): \(label(st))"), "message": .string(msg),
                                             "sessionId": r["sessionId"] ?? .null, "updatedAt": r["finishedAt"] ?? r["startedAt"] ?? .null])
                }
            }
        default:
            return (data["attention"]?.array ?? []).map { with($0, ["message": $0["message"] ?? $0["detail"] ?? .string("")]) }
        }
    }

    static func copy(_ s: String) {
        #if os(iOS)
        UIPasteboard.general.string = s
        #else
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string)
        #endif
    }
}
