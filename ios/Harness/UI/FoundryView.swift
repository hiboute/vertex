import SwiftUI

/// Foundry as a native screen (web: the foundry plugin). Work items waiting on you, open
/// and closed; projects with their switches; health and catch-up; adopting a repository;
/// and one work item with its stages, spec, plan, release and the decisions (approve,
/// ask for changes, retry, answer, park, resume, cancel, merge). Routes under
/// /__harness/api/foundry: state, item, act.
struct FoundryView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var state: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var path: [String] = []
    // new project
    @State private var npName = ""
    @State private var npText = ""
    @State private var npPrivate = true
    @State private var npAccounts: JSONValue?
    @State private var npAccount: Int?
    @State private var npError: String?
    @State private var npNotice: String?

    private var items: [JSONValue] { state?["items"]?.array ?? [] }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                if state == nil {
                    Section { ProgressView() }
                } else {
                    home
                }
            }
            .navigationTitle("Foundry")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) } }
            .refreshable { await load() }
            .task {
                #if DEBUG
                if Demo.isOn { state = Demo.foundry; return }
                #endif
                await loadAccounts()
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(pollSeconds))
                }
            }
            .navigationDestination(for: String.self) { id in FoundryItemView(id: id) }
        }
    }

    // MARK: home

    @ViewBuilder private var home: some View {
        let split = Self.split(items)
        let repos = state?["repositories"]?.array ?? []
        if state?["app"] == nil || state?["app"]?.isNull == true {
            Section {
                Text("Foundry works through a GitHub App of your own. Create it on the web page once, then come back here.").font(Typo.footnote)
            } header: { Text("Create the Foundry GitHub App") }
        } else if let installUrl = Nod.safeURL(state?["app"]?["installUrl"]?.string), repos.isEmpty {
            Section {
                Text("Choose the repositories Foundry may work on.").font(Typo.footnote)
                Button("Install on GitHub") { openURL(installUrl) }
            } header: { Text("Install it on a repository") }
        }
        let adoptable = repos.filter { $0["adopted"]?.bool == false }
        if !adoptable.isEmpty {
            Section {
                ForEach(Array(adoptable.enumerated()), id: \.offset) { _, r in
                    HStack {
                        Text(r["repo"]?.string ?? "").font(Typo.callout)
                        Spacer()
                        Button("Adopt") {
                            Task { await act(["action": "project.adopt", "repo": r["repo"] ?? .null, "installationId": r["installationId"] ?? .null]) }
                        }
                        .disabled(busy)
                    }
                }
            } header: { Text("Repositories you can adopt") } footer: {
                Text("Adopting creates the labels on that repository. From then on, every issue you open there becomes a work item.")
            }
        }
        if state?["app"] != nil, state?["app"]?.isNull != true { newProjectSections }
        if !split.waiting.isEmpty {
            Section {
                ForEach(Array(split.waiting.enumerated()), id: \.offset) { _, i in row(i, waiting: true) }
            } header: { Text("Waiting on you · \(split.waiting.count)") }
        }
        Section {
            if split.open.isEmpty { Text(split.waiting.isEmpty ? "No open item. Open an issue on GitHub in a project and it shows up here within a minute." : "Every open item waits on you.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(split.open.enumerated()), id: \.offset) { _, i in row(i, waiting: false) }
        } header: { Text("Work items") }
        let projects = state?["projects"]?.array ?? []
        if !projects.isEmpty {
            Section {
                ForEach(Array(projects.enumerated()), id: \.offset) { _, p in projectRow(p) }
            } header: { Text("Projects") }
        }
        if !split.closed.isEmpty {
            Section {
                DisclosureGroup("Closed (\(split.closed.count))") {
                    ForEach(Array(split.closed.enumerated()), id: \.offset) { _, i in row(i, waiting: false) }
                }
            }
        }
        if let health = state?["health"], health.object != nil {
            Section {
                LabeledContent("Last GitHub event", value: Nod.time(health["lastDeliveryAt"]?.string))
                LabeledContent("Last catch-up", value: Nod.time(health["lastReconcileAt"]?.string))
                if let runs = state?["runs"], runs.object != nil {
                    LabeledContent("Runs", value: "\(runs["active"]?.int ?? 0) of \(runs["max"]?.int ?? 0) going")
                }
                if let s = state?["sandboxes"], s.object != nil {
                    LabeledContent("Sandboxes", value: s["configured"]?.bool == true ? "E2B, ready for Build runs" : (s["problem"]?.string ?? "Not configured"))
                }
                ForEach(Array((health["problems"]?.array ?? []).enumerated()), id: \.offset) { _, p in
                    Text("\(Nod.time(p["at"]?.string)): \(p["text"]?.string ?? "")").font(Typo.caption).foregroundStyle(Theme.danger)
                }
                Button("Catch up now") { Task { await act(["action": "reconcile"]) } }.disabled(busy)
            } header: { Text("Health") } footer: { Text("Catch up reads every adopted repository again, in case an event was missed.") }
        }
    }

    private func row(_ i: JSONValue, waiting: Bool) -> some View {
        NavigationLink(value: i["id"]?.string ?? "") {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(Self.shortRepo(i["repo"]?.string))#\(i["number"]?.int ?? 0) \(i["title"]?.string ?? "")").font(Typo.callout).lineLimit(2)
                FoundryChips(item: i)
                if let h = i["headline"]?.string { Text(h).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2) }
                if waiting, let d = i["waiting"]?["do"]?.string {
                    Text("Type \(d) on the issue, or decide in the item.").font(Typo.caption).foregroundStyle(Theme.warnText)
                }
            }
        }
    }

    private func projectRow(_ p: JSONValue) -> some View {
        let repo = p["repo"] ?? .null
        func set(_ patch: [String: JSONValue]) async {
            var body = patch
            body["action"] = "project.set"
            body["repo"] = repo
            await act(body)
        }
        return DisclosureGroup {
            Toggle("Write on GitHub (off: rehearsal)", isOn: Binding(get: { p["writes"]?.string == "live" }, set: { on in Task { await set(["writes": .string(on ? "live" : "rehearsal")]) } }))
            Toggle("Take every opened issue (off: only labelled)", isOn: Binding(get: { p["take"]?.string == "opened" }, set: { on in Task { await set(["take": .string(on ? "opened" : "labelled")]) } }))
            Toggle("Assign me at a gate", isOn: Binding(get: { p["assignAtGate"]?.bool == true }, set: { on in Task { await set(["assignAtGate": .bool(on)]) } }))
            Toggle("Private runners", isOn: Binding(get: { p["runners"]?.bool == true }, set: { on in Task { await set(["runners": .bool(on)]) } }))
            Toggle("Network in sandboxes", isOn: Binding(get: { p["sandboxNetwork"]?.bool == true }, set: { on in Task { await set(["sandboxNetwork": .bool(on)]) } }))
            Button("Remove from Foundry", role: .destructive) { Task { await act(["action": "project.remove", "repo": repo]) } }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(p["repo"]?.string ?? "").font(Typo.callout)
                Text(p["writes"]?.string == "live" ? "Writes on GitHub" : "Rehearsal").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
        }
        .disabled(busy)
    }

    // MARK: new project

    private var newProjects: [JSONValue] { state?["newProjects"]?.array ?? [] }

    /// 1.5 s while a new project runs on GitHub, 5 s while one waits on him, else 10 s.
    private var pollSeconds: Double {
        if newProjects.contains(where: { $0["running"]?.bool == true }) { return 1.5 }
        if newProjects.contains(where: { $0["waiting"]?.object != nil }) { return 5 }
        return 10
    }

    private var accountOptions: [JSONValue] { npAccounts?["accounts"]?.array ?? [] }

    private var chosenAccount: JSONValue? {
        accountOptions.first { $0["installationId"]?.int == npAccount } ?? accountOptions.first
    }

    static let stepLabels = ["created": "Repository created", "initialized": "First commit", "adopted": "Adopted", "issue": "First issue"]

    static func stepWord(_ state: String?) -> (String, DSBadge.Tone) {
        switch state {
        case "done": return ("done", .info)
        case "now": return ("working", .info)
        case "waiting": return ("waiting on you", .warn)
        case "failed": return ("failed", .danger)
        case "stopped": return ("stopped", .warn)
        default: return ("next", .neutral)
        }
    }

    @ViewBuilder private var newProjectSections: some View {
        Section {
            TextField("Name of the repository (trip-notes)", text: $npName)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
            TextField("What is to be built, in one paragraph", text: $npText, axis: .vertical).lineLimit(3...8)
            if accountOptions.count > 1 {
                Picker("Account", selection: Binding(get: { chosenAccount?["installationId"]?.int ?? 0 }, set: { npAccount = $0 })) {
                    ForEach(Array(accountOptions.enumerated()), id: \.offset) { _, a in
                        Text(a["login"]?.string ?? "").tag(a["installationId"]?.int ?? 0)
                    }
                }
            }
            Toggle(isOn: $npPrivate) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Private")
                    Text("Only you and the people you add see it.").font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
            if let a = chosenAccount, a["canCreate"]?.bool == false || a["canWrite"]?.bool == false {
                VStack(alignment: .leading, spacing: 4) {
                    Text(Self.permissionText(a)).font(Typo.caption).foregroundStyle(Theme.warnText)
                    if let u = Nod.safeURL(npAccounts?["permissionsUrl"]?.string) { Button("Permissions of the App") { openURL(u) }.font(Typo.caption) }
                }
            }
            if let npError { Text(npError).font(Typo.caption).foregroundStyle(Theme.danger) }
            if let npNotice { Text(npNotice).font(Typo.caption).foregroundStyle(Theme.secondary) }
            Button {
                Task { await createProject() }
            } label: {
                HStack {
                    Text(chosenAccount.map { "Create on \($0["login"]?.string ?? "")" } ?? "Create the project")
                    if busy { Spacer(); RingSpinner(size: 14, color: Theme.secondary) }
                }
            }
            .disabled(busy || chosenAccount == nil || npName.trimmingCharacters(in: .whitespaces).isEmpty || npText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: { Text("New project") } footer: {
            Text("Foundry creates the repository, writes its README, AGENTS.md, issue forms and .gitignore, adopts it, and opens a first issue with your words as a work item.")
        }
        ForEach(Array(newProjects.enumerated()), id: \.offset) { _, e in newProjectRow(e) }
    }

    static func permissionText(_ a: JSONValue) -> String {
        let login = a["login"]?.string ?? "this account"
        let create = a["canCreate"]?.bool != false
        let write = a["canWrite"]?.bool != false
        var what: [String] = []
        if !create { what.append("create repositories") }
        if !write { what.append("write their first files") }
        return "The App may not \(what.joined(separator: " or ")) on \(login) yet. On GitHub, give it Repository creation and Contents (read and write), then accept them for \(login). Until then Foundry opens GitHub's own form for the repository."
    }

    @ViewBuilder private func newProjectRow(_ e: JSONValue) -> some View {
        let repo = e["repo"]?.string ?? ""
        let running = e["running"]?.bool == true
        let steps = (e["steps"]?.array ?? []).filter { Self.stepLabels[$0["name"]?.string ?? ""] != nil }
        Section {
            HStack(spacing: 6) {
                if let u = Nod.safeURL(e["url"]?.string) {
                    Button(repo) { openURL(u) }.font(Typo.calloutStrong)
                } else {
                    Text(repo).font(Typo.calloutStrong)
                }
                Spacer()
                DSBadge(text: e["private"]?.bool == false ? "public" : "private", tone: .neutral)
                if e["done"]?.bool == true { DSBadge(text: "ready", tone: .info) }
            }
            ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                let w = Self.stepWord(s["state"]?.string)
                HStack {
                    Text(Self.stepLabels[s["name"]?.string ?? ""] ?? "").font(Typo.footnote)
                    Spacer()
                    DSBadge(text: w.0, tone: w.1)
                }
            }
            if let w = e["waiting"], w.object != nil {
                VStack(alignment: .leading, spacing: 6) {
                    Text(w["text"]?.string ?? "").font(Typo.footnote)
                    HStack(spacing: Space.m) {
                        if let u = Nod.safeURL(w["url"]?.string) { Button("Open the form on GitHub") { openURL(u) }.buttonStyle(.borderless) }
                        if let u = Nod.safeURL(w["installUrl"]?.string) { Button("Repositories of the App") { openURL(u) }.buttonStyle(.borderless) }
                    }
                    .font(Typo.footnote)
                }
                if !running { Button("Check again") { Task { await act(["action": "project.new.retry", "repo": .string(repo)]) } }.disabled(busy) }
            }
            if let f = e["failed"], f.object != nil {
                Text("\(Self.stepLabels[f["step"]?.string ?? ""] ?? "A step") failed: \(f["text"]?.string ?? "")").font(Typo.footnote).foregroundStyle(Theme.danger)
                if !running { Button("Try again") { Task { await act(["action": "project.new.retry", "repo": .string(repo)]) } }.disabled(busy) }
            }
            if running {
                HStack(spacing: 6) { RingSpinner(size: 12, color: Theme.secondary); Text("Working on GitHub…").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
            if let u = Nod.safeURL(e["issueUrl"]?.string) { Button("Open the first issue") { openURL(u) } }
            if !running {
                Button("Dismiss", role: .destructive) { Task { await act(["action": "project.new.dismiss", "repo": .string(repo)]) } }.disabled(busy)
            }
        } header: { Text("New project \(Self.shortRepo(repo))") }
    }

    private func loadAccounts() async {
        do { npAccounts = try await store.rpc.http("GET", "__harness/api/foundry/new-project"); npError = nil }
        catch let e { npError = e.localizedDescription }
    }

    private func createProject() async {
        guard let a = chosenAccount else { npError = "The App is on no account yet."; return }
        busy = true; npError = nil; npNotice = nil
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "__harness/api/foundry/act",
                                             json: .object(["action": "project.new", "installationId": a["installationId"] ?? .null,
                                                            "name": .string(npName.trimmingCharacters(in: .whitespaces)),
                                                            "description": .string(npText.trimmingCharacters(in: .whitespacesAndNewlines)),
                                                            "private": .bool(npPrivate)]),
                                             headers: ["x-harness": "1"], timeout: 120)
            if r["items"] != nil { state = r } else { await load() }
            npName = ""; npText = ""
            npNotice = "The new project is on its way: each step shows below."
        } catch let e { npError = e.localizedDescription }
    }

    // MARK: data

    static func shortRepo(_ r: String?) -> String { (r ?? "").split(separator: "/").last.map(String.init) ?? "" }

    static func split(_ items: [JSONValue]) -> (waiting: [JSONValue], open: [JSONValue], closed: [JSONValue]) {
        let newest: (JSONValue, JSONValue) -> Bool = { ($0["updatedAt"]?.string ?? "") > ($1["updatedAt"]?.string ?? "") }
        let closed = items.filter { ["cancelled", "left", "released"].contains($0["state"]?.string ?? "") }.sorted(by: newest)
        let live = items.filter { !["cancelled", "left", "released"].contains($0["state"]?.string ?? "") }
        let waiting = live.filter { $0["waiting"]?.object != nil }.sorted { ($0["waiting"]?["since"]?.string ?? "") < ($1["waiting"]?["since"]?.string ?? "") }
        let open = live.filter { $0["waiting"]?.object == nil }.sorted(by: newest)
        return (waiting, open, closed)
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do { state = try await store.rpc.http("GET", "__harness/api/foundry/state"); error = nil }
        catch let e { error = e.localizedDescription }
    }

    private func act(_ body: [String: JSONValue]) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "__harness/api/foundry/act", json: .object(body), headers: ["x-harness": "1"], timeout: 120)
            if r["items"] != nil { state = r } else { await load() }
        } catch let e { error = e.localizedDescription }
    }
}

/// The chips of a work item: stage, what it waits for, lane, risk, parked, running.
struct FoundryChips: View {
    var item: JSONValue
    var body: some View {
        WrapRow(spacing: 4, leading: true) {
            if let s = item["stage"]?.string { DSBadge(text: "stage: \(s)") }
            if item["waiting"]?["kind"]?.string == "gate", let n = item["waiting"]?["name"]?.string { DSBadge(text: "gate: \(n)", tone: .warn) }
            if item["waiting"]?["kind"]?.string == "ask", let n = item["waiting"]?["name"]?.string { DSBadge(text: "ask: \(n)", tone: .warn) }
            if item["rehearsal"]?.bool == true { DSBadge(text: "rehearsal", tone: .warn) }
            if let l = item["lane"]?.string { DSBadge(text: "lane: \(l)", tone: .neutral) }
            if let r = item["risk"]?["level"]?.string { DSBadge(text: "risk: \(r)", tone: r == "high" ? .danger : r == "medium" ? .warn : .neutral) }
            if item["parked"]?.object != nil { DSBadge(text: "parked", tone: .warn) }
            if let k = item["running"]?["kind"]?.string {
                DSBadge(text: item["running"]?["started"]?.bool == false ? "\(k) waits its turn" : "running \(k)")
            }
        }
    }
}

/// One work item: what it is at, what it waits for, its texts, and the decisions.
struct FoundryItemView: View {
    var id: String
    @Environment(HarnessStore.self) private var store
    @Environment(\.openURL) private var openURL

    @State private var data: JSONValue?
    @State private var error: String?
    @State private var said: String?
    @State private var busy = false
    @State private var changes = ""
    @State private var retryWords = ""
    @State private var words = ""
    @State private var confirmCancel = false

    private var item: JSONValue? { data?["item"] }

    var body: some View {
        List {
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if let said { Section { Text(said).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
            if let item {
                header(item)
                waitingCard(item)
                texts(item)
                decide(item)
                let commands = item["commands"]?.array ?? []
                if !commands.isEmpty {
                    Section {
                        ForEach(Array(commands.enumerated()), id: \.offset) { _, c in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c["command"]?.string ?? c.string ?? "").font(Typo.codeSmall)
                                if let w = c["what"]?.string ?? c["text"]?.string { Text(w).font(Typo.caption).foregroundStyle(Theme.secondary) }
                            }
                        }
                    } header: { Text(item["rehearsal"]?.bool == true ? "What Foundry would offer on GitHub" : "What you can type on GitHub") }
                }
            } else {
                Section { ProgressView() }
            }
        }
        .navigationTitle(item.map { "#\($0["number"]?.int ?? 0)" } ?? "Work item")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Read again from GitHub") { Task { await say(["action": "item.sync", "id": .string(id)]) } }
                    if let u = Nod.safeURL(item?["url"]?.string) { Button("Open on GitHub") { openURL(u) } }
                } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel("More")
            }
        }
        .refreshable { await load() }
        .task {
            #if DEBUG
            if Demo.isOn { data = ["item": Demo.foundry["items"]?[0] ?? .null, "you": ["owner": true]]; return }
            #endif
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(10))
            }
        }
        .confirmationDialog("Cancel closes the issue as not planned and stops what runs. Cancel it?", isPresented: $confirmCancel, titleVisibility: .visible) {
            Button("Yes, cancel it", role: .destructive) { Task { await send("cancel") } }
            Button("Keep it", role: .cancel) {}
        }
    }

    @ViewBuilder private func header(_ item: JSONValue) -> some View {
        Section {
            Text(item["title"]?.string ?? "").font(Typo.bodyStrong)
            FoundryChips(item: item)
            if let h = item["headline"]?.string { Text(h).font(Typo.callout) }
            if let r = item["running"], r.object != nil {
                Text(r["started"]?.bool == false ? "The \(r["kind"]?.string ?? "") run waits its turn." : "An agent is on the \(r["kind"]?.string ?? ""), attempt \(r["attempt"]?.int ?? 1), since \(Nod.time(r["since"]?.string)).")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let a = item["author"]?.string { Text("Opened by \(a) in \(item["repo"]?.string ?? "")").font(Typo.caption).foregroundStyle(Theme.tertiary) }
        }
        let stages = item["stages"]?.array ?? []
        if !stages.isEmpty {
            Section {
                ForEach(Array(stages.enumerated()), id: \.offset) { _, s in
                    HStack {
                        Image(systemName: s["state"]?.string == "done" ? "checkmark.circle.fill" : s["state"]?.string == "now" ? "circle.inset.filled" : "circle")
                            .foregroundStyle(s["state"]?.string == "next" ? Theme.tertiary : Theme.brand)
                        Text((s["name"]?.string ?? "").capitalized).font(Typo.callout)
                        Spacer()
                        if let t = s["text"]?.string { Text(t).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1) }
                    }
                }
            } header: { Text("Stages") }
        }
    }

    @ViewBuilder private func waitingCard(_ item: JSONValue) -> some View {
        let rehearsal = item["rehearsal"]?.bool == true
        if let w = rehearsal ? item["would"] : item["waiting"], w.object != nil {
            Section {
                if let t = item["ask"]?["text"]?.string { Text(t).font(Typo.callout) }
                if let n = item["ask"]?["needs"]?.string { Text("What would help: \(n)").font(Typo.footnote) }
                if let d = w["do"]?.string { Text("\(rehearsal ? "On GitHub it would ask for" : "Reply on GitHub with") \(d)").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                Text("\(rehearsal ? "Since" : "Waiting since") \(Nod.time(w["since"]?.string)).").font(Typo.caption).foregroundStyle(Theme.tertiary)
            } header: { Text(rehearsal ? "Rehearsal: what Foundry would ask" : "Waiting on you: \(w["name"]?.string ?? w["kind"]?.string ?? "")") }
        }
    }

    @ViewBuilder private func texts(_ item: JSONValue) -> some View {
        if let spec = item["spec"], let md = spec["markdown"]?.string {
            Section {
                if let g = item["gates"]?["spec"], g.object != nil {
                    Text("Approved by \(g["by"]?.string ?? ""), \(Nod.time(g["at"]?.string)), on v\(g["version"]?.int ?? 0).").font(Typo.caption).foregroundStyle(Theme.secondary)
                }
                MarkdownView(text: md)
            } header: { Text("Spec v\(spec["version"]?.int ?? 0)") }
        }
        if let plan = item["plan"], let md = plan["markdown"]?.string {
            Section {
                Text(item["gates"]?["plan"]?.object != nil ? "Approved by \(item["gates"]?["plan"]?["by"]?.string ?? "")." : "Not approved yet.")
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                MarkdownView(text: md)
            } header: { Text("Plan v\(plan["version"]?.int ?? 0)") }
        }
        if let rel = item["release"], rel.object != nil {
            Section {
                if let p = rel["pull"], let n = p["number"]?.int {
                    if let u = Nod.safeURL(p["url"]?.string) { Button("Pull request #\(n)") { openURL(u) } } else { Text("Pull request #\(n)") }
                }
                if let m = rel["merged"], m.object != nil {
                    Text("Merged \(m["short"]?.string ?? ""), \(m["how"]?.string == "gate" ? "by Foundry at the Release gate" : "by hand"), \(Nod.time(m["at"]?.string)).").font(Typo.footnote)
                }
                ForEach(rel["blockers"]?.array?.compactMap(\.string) ?? [], id: \.self) { b in Text("Not ready: \(b)").font(Typo.footnote).foregroundStyle(Theme.warnText) }
                if let md = rel["markdown"]?.string { MarkdownView(text: md) }
            } header: { Text("Release") }
        }
    }

    @ViewBuilder private func decide(_ item: JSONValue) -> some View {
        if item["state"]?.string == "open" {
            if data?["you"]?["owner"]?.bool != true {
                Section {
                    Text("Only an owner of \(FoundryView.shortRepo(item["repo"]?.string)) decides on this item, here or on GitHub.").font(Typo.footnote)
                } header: { Text("Decide here") }
            } else {
                let parked = item["parked"]?.object != nil
                let gate = parked ? nil : item["gate"].flatMap { $0.object != nil ? $0 : nil }
                let ask = parked ? nil : item["ask"].flatMap { $0.object != nil ? $0 : nil }
                let question = ["question", "unactionable"].contains(ask?["kind"]?.string ?? "")
                if let gate {
                    Section {
                        if gate["name"]?.string == "release" {
                            let commit = String((gate["commit"]?.string ?? "").prefix(7))
                            Button("Merge pull request #\(gate["pull"]?.int ?? 0)\(commit.isEmpty ? "" : " at \(commit)")") { Task { await send("merge") } }
                                .disabled(busy || gate["moved"]?.bool == true)
                            if gate["moved"]?.bool == true {
                                Text("The branch moved after it was verified: reply /retry on the issue to review and verify the new head.").font(Typo.footnote).foregroundStyle(Theme.warnText)
                            }
                        } else {
                            Button("Approve \(gate["name"]?.string ?? "") v\(gate["version"]?.int ?? 0)") { Task { await send("approve") } }.disabled(busy)
                        }
                        TextField("What to change, in your words", text: $changes, axis: .vertical).lineLimit(2...6)
                        Button("Ask for changes") { Task { await send("changes", changes); changes = "" } }
                            .disabled(busy || changes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    } header: { Text("Decide: \(gate["name"]?.string ?? "gate")") } footer: {
                        Text(item["rehearsal"]?.bool == true ? "In rehearsal nothing is written on GitHub." : "Copied onto the issue as a comment of Foundry.")
                    }
                }
                if let ask, !question {
                    Section {
                        TextField("What the agent should know this time (optional)", text: $retryWords, axis: .vertical).lineLimit(1...5)
                        Button("Retry") { Task { await send("retry", retryWords); retryWords = "" } }.disabled(busy)
                    } header: { Text("Try again: \(ask["name"]?.string ?? "")") }
                }
                Section {
                    if question {
                        Button(ask?["kind"]?.string == "question" ? "Take the default" : "Try again as it is") { Task { await send("retry") } }.disabled(busy)
                    }
                    TextField("Plain words for the agent", text: $words, axis: .vertical).lineLimit(2...6)
                    Button(question ? "Send the answer" : "Send") { Task { await send("comment", words); words = "" } }
                        .disabled(busy || words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } header: { Text(question ? "Your answer" : "Say something to Foundry") }
                Section {
                    if parked {
                        Button("Resume") { Task { await send("resume") } }.disabled(busy)
                    } else {
                        Button("Park") { Task { await send("park") } }.disabled(busy)
                    }
                    Button("Cancel the item", role: .destructive) { confirmCancel = true }.disabled(busy)
                } header: { Text("More") }
            }
        }
    }

    // MARK: actions

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do { data = try await store.rpc.http("GET", "__harness/api/foundry/item", query: ["id": id]); error = nil }
        catch let e { error = e.localizedDescription }
    }

    /// The token of what the page shows, so a decision on a gate or an ask that changed meanwhile is refused.
    private func seen(_ command: String) -> JSONValue? {
        guard let item else { return nil }
        let gate = item["gate"].flatMap { $0.object != nil ? $0 : nil }
        let ask = item["ask"].flatMap { $0.object != nil ? $0 : nil }
        if let gate, gate["name"]?.string == "release", ["merge", "approve", "changes"].contains(command) {
            var o: [String: JSONValue] = ["gate": gate["key"] ?? .null, "version": gate["version"] ?? .null, "sha256": gate["sha256"] ?? .null]
            if let c = gate["commit"]?.string, c.count == 40, c.allSatisfy(\.isHexDigit) { o["commit"] = .string(c) }
            return .object(o)
        }
        if command == "approve" || (command == "changes" && gate != nil) {
            guard let gate else { return nil }
            return .object(["gate": gate["key"] ?? .null, "version": gate["version"] ?? .null, "sha256": gate["sha256"] ?? .null])
        }
        if command == "retry" || command == "changes" { return ask.map { .object(["ask": $0["key"] ?? .null]) } }
        if command == "comment", let ask, item["parked"]?.object == nil, ["question", "unactionable"].contains(ask["kind"]?.string ?? "") {
            return .object(["ask": ask["key"] ?? .null])
        }
        return nil
    }

    private func send(_ command: String, _ text: String = "") async {
        var body: [String: JSONValue] = ["action": "item.say", "id": .string(id), "command": .string(command)]
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { body["text"] = .string(t) }
        if let s = seen(command) { body["seen"] = s }
        await say(body)
    }

    private func say(_ body: [String: JSONValue]) async {
        busy = true; error = nil; said = nil
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "__harness/api/foundry/act", json: .object(body), headers: ["x-harness": "1"], timeout: 120)
            if r["item"] != nil { data = r }
            if let s = r["said"], s.object != nil {
                said = s["rehearsal"]?.bool == true ? "Rehearsal: nothing was written on GitHub." : "Taken. Foundry copies it onto the issue as a comment."
            } else if body["action"]?.string == "item.sync" {
                said = "Read again from GitHub."
            }
            await load()
        } catch let e { error = e.localizedDescription }
    }
}
