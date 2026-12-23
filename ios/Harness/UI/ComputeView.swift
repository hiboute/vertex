import SwiftUI

/// Compute as a native screen (web: the compute-lab plugin). Inference capacity and the
/// queue (session priority, cancel or resolve a request, administrator recovery), Compare
/// (one prompt, two models), evaluations (fixtures, candidates, runs and their review) and
/// branch experiments. Routes: /api/compute-lab/state|act|detail|compare|compare/act and
/// /api/compute-admin/state|act.
struct ComputeView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose

    @State private var state: JSONValue?
    @State private var admin: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var tab = Tab.queue
    // queue
    @State private var sessionId = ""
    @State private var lane = "interactive"
    @State private var evidence: Evidence?
    @State private var evidenceText = ""
    // compare
    @State private var prompt = ""
    @State private var system = ""
    @State private var left = ""
    @State private var right = ""
    @State private var compare: JSONValue?
    @State private var note: String?
    // evaluations
    @State private var fixtureName = ""
    @State private var fixturePrompt = ""
    @State private var fixtureContext = ""
    @State private var checks: [Check] = [Check()]
    @State private var candidateName = ""
    @State private var candidateModel = ""
    @State private var candidateSystem = ""
    @State private var candidateMaxTokens = 2048
    /// A fixture whose captured system prompt the candidate uses instead of `candidateSystem`.
    @State private var candidateFixtureId = ""
    /// The fixture or candidate being edited (its id and revision go with the save).
    @State private var editingFixture: JSONValue?
    @State private var editingCandidate: JSONValue?
    /// The session to capture as a fixture.
    @State private var captureSource = ""
    @State private var pickedFixtures: Set<String> = []
    @State private var pickedCandidates: Set<String> = []
    @State private var jobName = "Model comparison"
    @State private var minutes = "10"
    @State private var tokens = "100000"
    @State private var detail: JSONValue?
    @State private var reviewIndex = 0
    @State private var reviewNote = ""
    // experiments
    @State private var expName = "Branch comparison"
    @State private var expRepo = ""
    @State private var expBase = "HEAD"
    @State private var expCommand = ""
    @State private var expConfirmed = false
    @State private var patches: [Patch] = [Patch(name: "Approach A"), Patch(name: "Approach B")]

    enum Tab: String, CaseIterable { case queue = "Queue", compare = "Compare", evaluations = "Evaluations", experiments = "Experiments" }
    struct Check: Identifiable { var id = UUID(); var kind = "contains"; var value = "" }
    struct Patch: Identifiable { var id = UUID(); var name: String; var patch = "" }
    /// A step that needs a person's word that a stream or process has stopped.
    struct Evidence: Identifiable {
        var id: String
        var prompt: String
        var body: [String: JSONValue]
        var admin: Bool
    }

    private var models: [JSONValue] { state?["options"]?["models"]?.array ?? [] }
    private func key(_ m: JSONValue) -> String { "\(m["provider"]?.string ?? "")\n\(m["model"]?.string ?? "")" }

    var body: some View {
        NavigationStack {
            PageForm {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                #if os(iOS)
                Section {
                    Picker("Section", selection: $tab) {
                        ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                } footer: { Text("Manage inference capacity and compare outcomes on your own tasks.") }
                #endif
                if state == nil {
                    Section { ProgressView() }
                } else {
                    switch tab {
                    case .queue: queue
                    case .compare: compareSections
                    case .evaluations: evaluations
                    case .experiments: experiments
                    }
                }
            }
            #if os(macOS)
            .macPageForm()
            .safeAreaInset(edge: .top, spacing: 0) {
                Segmented(options: Tab.allCases.map { ($0.rawValue, $0.rawValue) },
                          selection: Binding(get: { tab.rawValue }, set: { tab = Tab(rawValue: $0) ?? .queue }))
                    .macPageRail().padding(.vertical, 8)
            }
            .macPageHeader("Compute", subtitle: "Manage inference capacity and compare outcomes on your own tasks.")
            #endif
            .navigationTitle("Compute")
            .toolbar { DoneToolbarItem(placement: .cancellationAction, action: close) }
            .refreshable { await load() }
            .pageActions(refresh: { await load() })
            .task {
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(5))
                }
            }
            .task {
                if let v = try? await store.rpc.http("GET", "api/compute-lab/compare"), v["latest"]?.object != nil {
                    compare = v["latest"]
                    if prompt.isEmpty { prompt = v["latest"]?["prompt"]?.string ?? "" }
                    if system.isEmpty { system = v["latest"]?["system"]?.string ?? "" }
                }
            }
            .task(id: "\(compare?["id"]?.string ?? "")|\(compare?["status"]?.string ?? "")") {
                guard compare?["status"]?.string == "running", let id = compare?["id"]?.string else { return }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(600))
                    guard let v = try? await store.rpc.http("GET", "api/compute-lab/compare", query: ["id": id]) else { continue }
                    if compare?["id"]?.string == id { compare = v }
                    if v["status"]?.string != "running" { break }
                }
            }
            .alert(evidence?.prompt ?? "", isPresented: Binding(get: { evidence != nil }, set: { if !$0 { evidence = nil } })) {
                TextField("What did you verify?", text: $evidenceText)
                Button("Confirm") {
                    if let e = evidence {
                        var body = e.body
                        body["confirmStopped"] = true
                        body["evidence"] = .string(evidenceText)
                        Task { await act(body, admin: e.admin) }
                    }
                    evidenceText = ""
                }
                .disabled(evidenceText.trimmingCharacters(in: .whitespaces).isEmpty)
                Button("Cancel", role: .cancel) { evidenceText = "" }
            }
            .sheet(isPresented: Binding(get: { detail != nil }, set: { if !$0 { detail = nil } })) {
                if let d = detail { detailSheet(d) }
            }
        }
    }

    // MARK: queue

    @ViewBuilder private var queue: some View {
        let s = state?["scheduler"]
        Section {
            let scope = s?["scope"]?.string == "shared" ? "Shared across Vertex users" : "Local to this server profile"
            let c = s?["counts"]
            Text("\(scope) · \(c?["active"]?.int ?? 0) active · \(c?["queued"]?.int ?? 0) queued · \(c?["uncertain"]?.int ?? 0) uncertain · capacity \(s?["capacity"]?.int ?? 0)")
                .font(Typo.callout)
            Picker("Session", selection: $sessionId) {
                Text("Choose").tag("")
                ForEach(recentSessions) { r in Text(r.title ?? r.id).lineLimit(1).tag(r.id) }
            }
            Picker("Priority", selection: $lane) {
                Text("Interactive").tag("interactive")
                Text("Background").tag("background")
            }
            Button("Set session priority") { Task { await act(["action": "session.lane", "sessionId": .string(sessionId), "lane": .string(lane)]) } }
                .disabled(busy || sessionId.isEmpty)
        } header: { Text("Inference capacity") } footer: {
            Text("Interactive requests go first. Background requests age into priority after one minute. A stream that stops renewing keeps its slot until confirmed stopped, or for two minutes.")
        }
        if let admin {
            Section {
                let list = admin["requests"]?.array ?? []
                if list.isEmpty { Text("No abandoned streams need administrator recovery.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                ForEach(Array(list.enumerated()), id: \.offset) { _, r in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(r["actualModel"]?.string ?? r["model"]?.string ?? "").font(Typo.calloutStrong)
                        Text("\(r["owner"]?.string ?? "") · \(Self.stamp(r["startedAt"]?.string)) · \(r["error"]?.string ?? "")").font(Typo.caption).foregroundStyle(Theme.secondary)
                        Button("Release confirmed-stopped stream") {
                            evidence = Evidence(id: r["id"]?.string ?? "", prompt: "What confirms this inference stream has stopped?",
                                                body: ["action": "resolve", "id": r["id"] ?? .null], admin: true)
                        }
                        .disabled(busy)
                    }
                }
            } header: { Text("Administrator recovery") } footer: {
                Text("Resolve abandoned streams after confirming their worker or provider request has stopped. This also covers removed accounts.")
            }
        }
        Section {
            let list = s?["requests"]?.array ?? []
            if list.isEmpty { Text("No inference requests yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(list.enumerated()), id: \.offset) { _, r in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(r["actualModel"]?.string ?? r["model"]?.string ?? "").font(Typo.calloutStrong)
                        Spacer()
                        DSBadge(text: r["displayStatus"]?.string ?? r["status"]?.string ?? "", tone: r["status"]?.string == "uncertain" ? .warn : .neutral)
                    }
                    let retry = r["retry"]
                    Text([retry?["retry"]?.int.map { "Attempt \($0)/\(retry?["maxRetries"]?.int ?? 0)" }, r["lane"]?.string,
                          r["recipe"]?.string.map { "Recipe: \($0)" }, "Queued \(Self.stamp(r["queuedAt"]?.string))"].compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                    if let e = r["error"]?.string { Text(e).font(Typo.caption).foregroundStyle(Theme.danger) }
                    HStack(spacing: Space.s) {
                        if let sid = r["sessionId"]?.string {
                            Button("Open chat") { close(); store.open(sid) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        }
                        if r["status"]?.string == "queued" {
                            Button("Cancel") { Task { await act(["action": "request.cancel", "id": r["id"] ?? .null]) } }
                                .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        } else if r["status"]?.string == "uncertain" {
                            Button("Resolve") {
                                evidence = Evidence(id: r["id"]?.string ?? "", prompt: "Confirm the old stream has stopped. What did you verify?",
                                                    body: ["action": "request.resolve", "id": r["id"] ?? .null], admin: false)
                            }
                            .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        }
                    }
                    .disabled(busy)
                }
            }
        } header: { Text("Your requests") }
    }

    private var recentSessions: [SessionSummary] {
        store.sessions.values.filter { !$0.isChild }.sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }.prefix(20).map { $0 }
    }

    // MARK: compare

    @ViewBuilder private var compareSections: some View {
        let running = compare?["status"]?.string == "running"
        if models.isEmpty {
            Section { Text("No model is available right now, so there is nothing to compare.").font(Typo.footnote) }
        } else {
            Section {
                Picker("Left model", selection: $left) {
                    ForEach(Array(models.enumerated()), id: \.offset) { _, m in Text(m["name"]?.string ?? m["model"]?.string ?? "").tag(key(m)) }
                }
                Picker("Right model", selection: $right) {
                    ForEach(Array(models.enumerated()), id: \.offset) { _, m in Text(m["name"]?.string ?? m["model"]?.string ?? "").tag(key(m)) }
                }
                TextField("Prompt", text: $prompt, axis: .vertical).lineLimit(3...10)
                TextField("System prompt (optional)", text: $system, axis: .vertical).lineLimit(1...6)
                if running {
                    Button("Stop", role: .destructive) {
                        Task { await compareAct(["action": "compare.abort", "id": compare?["id"] ?? .null]) }
                    }
                } else {
                    Button("Compare") {
                        let picks = [left, right].enumerated().map { i, k in models.first { key($0) == k } ?? models[min(i, models.count - 1)] }
                        Task {
                            await compareAct(["action": "compare.start", "prompt": .string(prompt), "system": .string(system),
                                              "models": .array(picks.map { .object(["provider": $0["provider"] ?? .null, "model": $0["model"] ?? .null]) })])
                        }
                    }
                    .disabled(busy || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            } header: { Text("Compare two models") } footer: {
                Text(models.count == 1 ? "Only one model is available here. You can still ask it the same prompt twice, to see how much two answers differ."
                     : "One prompt, two models, both answers side by side. A compare uses your model slots and waits its turn like a chat.")
            }
            .onAppear {
                if left.isEmpty { left = key(models[0]) }
                if right.isEmpty { right = key(models[min(1, models.count - 1)]) }
            }
            if let note { Section { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
            ForEach(Array((compare?["sides"]?.array ?? []).enumerated()), id: \.offset) { i, side in
                Section {
                    if let t = side["text"]?.string, !t.isEmpty { MarkdownView(text: t) }
                    if let e = side["error"]?.string { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger) }
                    if !running, side["status"]?.string == "done" || side["status"]?.string == "finished" || !(side["text"]?.string ?? "").isEmpty {
                        Button("Continue in a new chat") {
                            Task {
                                busy = true; defer { busy = false }
                                do {
                                    let r = try await store.rpc.http("POST", "api/compute-lab/compare/act",
                                                                     json: .object(["action": "compare.continue", "id": compare?["id"] ?? .null, "side": .number(Double(i))]),
                                                                     headers: ["x-harness": "1"])
                                    if let draft = r["draft"]?.string, let sid = r["sessionId"]?.string { store.drafts[sid] = draft }
                                    if let sid = r["sessionId"]?.string { close(); store.open(sid) }
                                } catch let e { error = e.localizedDescription }
                            }
                        }
                        .disabled(busy)
                    }
                } header: {
                    HStack {
                        Text(side["name"]?.string ?? side["model"]?.string ?? "Model")
                        Spacer()
                        Text(side["status"]?.string ?? "")
                    }
                }
            }
        }
    }

    private func compareAct(_ body: [String: JSONValue]) async {
        busy = true; error = nil; note = nil
        defer { busy = false }
        do {
            compare = try await store.rpc.http("POST", "api/compute-lab/compare/act", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
        } catch let e { error = e.localizedDescription }
    }

    // MARK: evaluations

    @ViewBuilder private var evaluations: some View {
        let fixtures = state?["fixtures"]?.array ?? []
        let candidates = state?["candidates"]?.array ?? []
        Section {
            ForEach(Array(fixtures.enumerated()), id: \.offset) { _, f in
                let id = f["id"]?.string ?? ""
                Toggle(isOn: Binding(get: { pickedFixtures.contains(id) }, set: { if $0 { pickedFixtures.insert(id) } else { pickedFixtures.remove(id) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(f["name"]?.string ?? "").font(Typo.callout)
                        Text("\(f["checks"]?.array?.count ?? 0) checks · revision \(f["revision"]?.int ?? 0)").font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
                .contextMenu {
                    Button("Edit") { editFixture(f) }
                    Button("Add to the test set") { Task { await act(["action": "fixture.toTestSet", "id": .string(id)]) } }
                        .disabled(f["checks"]?.array?.isEmpty ?? true)
                    Button("Delete", role: .destructive) { Task { await act(["action": "fixture.delete", "id": .string(id)]) } }
                }
                .swipeActions {
                    Button("Delete", role: .destructive) { Task { await act(["action": "fixture.delete", "id": .string(id)]) } }
                    Button("Edit") { editFixture(f) }.tint(Theme.brand)
                }
            }
            if fixtures.isEmpty { Text("No fixture yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
        } header: { Text("Fixtures") }
        Section {
            ForEach(Array(candidates.enumerated()), id: \.offset) { _, c in
                let id = c["id"]?.string ?? ""
                Toggle(isOn: Binding(get: { pickedCandidates.contains(id) }, set: { if $0 { pickedCandidates.insert(id) } else { pickedCandidates.remove(id) } })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c["name"]?.string ?? "").font(Typo.callout)
                        Text("\(c["provider"]?.string ?? "")/\(c["model"]?.string ?? "")").font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
                .contextMenu {
                    Button("Edit") { editCandidate(c) }
                    Button("Delete", role: .destructive) { Task { await act(["action": "candidate.delete", "id": .string(id)]) } }
                }
                .swipeActions {
                    Button("Delete", role: .destructive) { Task { await act(["action": "candidate.delete", "id": .string(id)]) } }
                    Button("Edit") { editCandidate(c) }.tint(Theme.brand)
                }
            }
            if candidates.isEmpty { Text("No candidate yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
        } header: { Text("Candidates") }
        Section {
            TextField("Job name", text: $jobName)
            TextField("Time budget (minutes)", text: $minutes)
            TextField("Reported-token budget", text: $tokens)
            Button("Run evaluation") {
                Task {
                    await act(["action": "evaluation.run", "name": .string(jobName),
                               "fixtureIds": .array(pickedFixtures.map { .string($0) }), "candidateIds": .array(pickedCandidates.map { .string($0) }),
                               "minutes": .number(Double(minutes) ?? 10), "tokenBudget": .number(Double(tokens) ?? 100000)])
                }
            }
            .disabled(busy || pickedFixtures.isEmpty || pickedCandidates.isEmpty)
        } header: { Text("Run an evaluation") } footer: {
            Text("Runs sequentially with no tools. Token limits stop between cases using reported usage.")
        }
        Section {
            let runs = state?["runs"]?.array ?? []
            if runs.isEmpty { Text("No evaluation runs yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(runs.enumerated()), id: \.offset) { _, r in historyRow(r, sub: "\(r["status"]?.string ?? "") · \(r["results"]?.array?.count ?? 0) results · \(Self.stamp(r["startedAt"]?.string))") }
        } header: { Text("Evaluation history") }
        Section {
            TextField("Name", text: $fixtureName)
            TextField("Task prompt", text: $fixturePrompt, axis: .vertical).lineLimit(2...8)
            TextField("Recorded observations (optional)", text: $fixtureContext, axis: .vertical).lineLimit(1...6)
            ForEach($checks) { $c in
                HStack {
                    Picker("Check", selection: $c.kind) {
                        Text("Contains").tag("contains")
                        Text("Does not contain").tag("excludes")
                        Text("Equals").tag("equals")
                        Text("Valid JSON").tag("json")
                    }
                    .labelsHidden()
                    if c.kind != "json" { TextField("Expected text", text: $c.value) }
                }
                .swipeActions { Button("Remove", role: .destructive) { checks.removeAll { $0.id == c.id } } }
            }
            Button("Add check") { checks.append(Check()) }.disabled(checks.count >= 30)
            Button("Save fixture") {
                var body: [String: JSONValue] = ["action": "fixture.save", "name": .string(fixtureName), "prompt": .string(fixturePrompt),
                                                 "context": .string(fixtureContext), "checks": checksJSON]
                if let e = editingFixture { body["id"] = e["id"] ?? .null; body["revision"] = e["revision"] ?? .null }
                Task { if await act(body) { resetFixture() } }
            }
            .disabled(busy || fixtureName.isEmpty || fixturePrompt.isEmpty)
            if editingFixture != nil { Button("Cancel edit") { resetFixture() } }
        } header: { Text(editingFixture != nil ? "Edit fixture" : "Create a regression fixture") } footer: { Text("Replays send these observations as text. They never execute recorded tools.") }
        Section {
            Picker("Session", selection: $captureSource) {
                Text("Choose").tag("")
                ForEach(recentSessions) { r in Text(r.displayTitle).lineLimit(1).tag(r.id) }
            }
            .accessibilityIdentifier("compute.captureSession")
            Button("Capture session with these checks") {
                Task {
                    if await act(["action": "fixture.fromSession", "sessionId": .string(captureSource),
                                  "name": .string(fixtureName.isEmpty ? "Captured session" : fixtureName), "checks": checksJSON]) {
                        captureSource = ""
                    }
                }
            }
            .disabled(busy || captureSource.isEmpty)
        } header: { Text("Capture from session") } footer: {
            Text("Capture copies the latest text prompt, subsequent text tool observations, and the current system prompt into your private fixture. Review for secrets before sharing.")
        }
        Section {
            TextField("Name", text: $candidateName)
            Picker("Model", selection: $candidateModel) {
                Text("Choose").tag("")
                ForEach(Array(models.enumerated()), id: \.offset) { _, m in Text(m["name"]?.string ?? m["model"]?.string ?? "").tag(key(m)) }
                // An edited candidate's model that the server no longer lists.
                if !candidateModel.isEmpty, !models.contains(where: { key($0) == candidateModel }) {
                    Text(candidateModel.replacingOccurrences(of: "\n", with: "/")).tag(candidateModel)
                }
            }
            let snapshots = fixtures.filter { !($0.at("source.systemSnapshot")?.string ?? "").isEmpty }
            Picker("Preset instructions", selection: $candidateFixtureId) {
                Text("Write instructions below").tag("")
                ForEach(Array(snapshots.enumerated()), id: \.offset) { _, f in
                    Text("Snapshot from \(f["name"]?.string ?? "a fixture")").tag(f["id"]?.string ?? "")
                }
            }
            .accessibilityIdentifier("compute.presetInstructions")
            if candidateFixtureId.isEmpty {
                TextField("System instructions (optional)", text: $candidateSystem, axis: .vertical).lineLimit(1...6)
            } else {
                Text("Uses the selected session’s recorded system prompt. This compares instruction snapshots; tools stay disabled.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            Stepper(value: $candidateMaxTokens, in: 64...32768, step: 256) {
                HStack {
                    Text("Maximum output tokens")
                    Spacer()
                    TextField("2048", value: $candidateMaxTokens, format: .number)
                        .multilineTextAlignment(.trailing).frame(maxWidth: 90)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                }
            }
            .accessibilityIdentifier("compute.maxTokens")
            Button("Save candidate") {
                let m = models.first { key($0) == candidateModel }
                let parts = candidateModel.split(separator: "\n", maxSplits: 1).map(String.init)
                var body: [String: JSONValue] = [
                    "action": "candidate.save", "name": .string(candidateName),
                    "provider": m?["provider"] ?? .string(parts.first ?? "litellm"),
                    "model": m?["model"] ?? .string(parts.count > 1 ? parts[1] : "spark"),
                    "system": .string(candidateSystem), "maxTokens": .number(Double(min(max(candidateMaxTokens, 64), 32768))),
                    "fixtureId": .string(candidateFixtureId),
                ]
                if let e = editingCandidate { body["id"] = e["id"] ?? .null; body["revision"] = e["revision"] ?? .null }
                Task { if await act(body) { resetCandidate() } }
            }
            .disabled(busy || candidateName.isEmpty || candidateModel.isEmpty)
            if editingCandidate != nil { Button("Cancel edit") { resetCandidate() } }
        } header: { Text(editingCandidate != nil ? "Edit candidate" : "Create a candidate") }
    }

    private var checksJSON: JSONValue {
        .array(checks.map { .object(["kind": .string($0.kind), "value": .string($0.kind == "json" ? "" : $0.value)]) })
    }

    /// Fills the fixture form with `f`; Save then replaces it (its revision guards against a concurrent change).
    private func editFixture(_ f: JSONValue) {
        editingFixture = f
        fixtureName = f["name"]?.string ?? ""
        fixturePrompt = f["prompt"]?.string ?? ""
        fixtureContext = f["context"]?.string ?? ""
        let list = (f["checks"]?.array ?? []).map { Check(kind: $0["kind"]?.string ?? "contains", value: $0["value"]?.string ?? "") }
        checks = list.isEmpty ? [Check()] : list
    }

    private func resetFixture() {
        editingFixture = nil
        fixtureName = ""; fixturePrompt = ""; fixtureContext = ""; checks = [Check()]
    }

    private func editCandidate(_ c: JSONValue) {
        editingCandidate = c
        candidateName = c["name"]?.string ?? ""
        candidateModel = "\(c["provider"]?.string ?? "litellm")\n\(c["model"]?.string ?? "")"
        candidateSystem = c["system"]?.string ?? ""
        candidateMaxTokens = c["maxTokens"]?.int ?? 2048
        candidateFixtureId = ""
    }

    private func resetCandidate() {
        editingCandidate = nil
        candidateName = ""; candidateSystem = ""; candidateMaxTokens = 2048; candidateFixtureId = ""
    }

    private func historyRow(_ r: JSONValue, sub: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(r["name"]?.string ?? "").font(Typo.callout)
                Text(sub).font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            Spacer()
            if r["status"]?.string == "running" {
                Button("Stop") { Task { await act(["action": "run.cancel", "id": r["id"] ?? .null]) } }.disabled(busy)
            }
            Button("Inspect") { Task { await inspect(r["id"]?.string ?? "") } }
        }
        .buttonStyle(.borderless)
    }

    // MARK: experiments

    @ViewBuilder private var experiments: some View {
        Section {
            TextField("Name", text: $expName)
            TextField("Repository path on this server", text: $expRepo).autocorrectionDisabled()
            TextField("Base branch or commit", text: $expBase).autocorrectionDisabled()
            TextField("Test command", text: $expCommand, axis: .vertical).lineLimit(1...4)
                .font(.system(.callout, design: .monospaced)).autocorrectionDisabled()
        } header: { Text("Compare patches in disposable worktrees") }
        ForEach($patches) { $p in
            Section {
                TextField("Candidate name", text: $p.name)
                TextField("Unified diff", text: $p.patch, axis: .vertical).lineLimit(3...12)
                    .font(.system(.caption, design: .monospaced)).autocorrectionDisabled()
                if patches.count > 2 { Button("Remove candidate", role: .destructive) { patches.removeAll { $0.id == p.id } } }
            } header: { Text(p.name.isEmpty ? "Candidate" : p.name) }
        }
        Section {
            Button("Add candidate") { patches.append(Patch(name: "Approach \(patches.count + 1)")) }.disabled(patches.count >= 6)
            Toggle("Run this command as my server user. Each worktree gets a temporary home and a reduced environment; this is not a network or operating-system sandbox.", isOn: $expConfirmed)
                .font(Typo.footnote)
            Button("Run branch experiment") {
                Task {
                    await act(["action": "experiment.run", "name": .string(expName), "repo": .string(expRepo), "base": .string(expBase),
                               "command": .string(expCommand), "timeoutMs": 120000, "confirmed": .bool(expConfirmed),
                               "candidates": .array(patches.map { .object(["name": .string($0.name), "patch": .string($0.patch)]) })])
                }
            }
            .disabled(busy || expRepo.isEmpty || expCommand.isEmpty || !expConfirmed)
        }
        Section {
            let list = state?["experiments"]?.array ?? []
            if list.isEmpty { Text("No experiments yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(list.enumerated()), id: \.offset) { _, r in
                VStack(alignment: .leading, spacing: 4) {
                    historyRow(r, sub: "\(r["status"]?.string ?? "") · cleanup \(r["cleanup"]?.string ?? "") · \(String((r["baseSha"]?.string ?? "").prefix(10)))")
                    if r["status"]?.string != "running", r["cleanup"]?.string == "required" {
                        Button("Retry cleanup") {
                            if r["status"]?.string == "interrupted" {
                                evidence = Evidence(id: r["id"]?.string ?? "", prompt: "Confirm the interrupted test process has stopped. What did you verify?",
                                                    body: ["action": "experiment.cleanup", "id": r["id"] ?? .null], admin: false)
                            } else {
                                Task { await act(["action": "experiment.cleanup", "id": r["id"] ?? .null, "confirmStopped": false]) }
                            }
                        }
                        .disabled(busy)
                    }
                }
            }
        } header: { Text("Experiment history") }
    }

    // MARK: detail

    private func resultName(_ r: JSONValue, _ d: JSONValue) -> String {
        if let n = r["name"]?.string { return n }
        let c = d["candidateSnapshots"]?.array?.first { $0["id"] == r["candidateId"] }?["name"]?.string ?? "Candidate"
        let f = d["fixtureSnapshots"]?.array?.first { $0["id"] == r["fixtureId"] }?["name"]?.string ?? "Fixture"
        return "\(c) / \(f)"
    }

    private func detailSheet(_ d: JSONValue) -> some View {
        let results = d["results"]?.array ?? []
        return NavigationStack {
            Form {
                Section { Text("\(d["status"]?.string ?? "")\(d["error"]?.string.map { " · \($0)" } ?? "")").font(Typo.callout) }
                ForEach(Array(results.enumerated()), id: \.offset) { _, r in
                    Section {
                        Text("\(r["status"]?.string ?? "") · \(r["latencyMs"]?.int.map(String.init) ?? "?") ms\(r["actualModel"]?.string.map { " · \($0)" } ?? "")")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                        if let e = r["error"]?.string { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger) }
                        ForEach(Array((r["checks"]?.array ?? []).enumerated()), id: \.offset) { _, c in
                            Text("\(c["passed"]?.bool == true ? "✓" : "✕") \(c["kind"]?.string ?? "")\(c["value"].map { ": \(InvestigationsView.pretty($0))" } ?? "")")
                                .font(Typo.footnote).foregroundStyle(c["passed"]?.bool == true ? Theme.ink : Theme.danger)
                        }
                        Text(r["output"]?.string ?? r["stdout"]?.string ?? r["stderr"]?.string ?? "No text output.")
                            .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                        if let s = r["stderr"]?.string, r["output"]?.string != nil || r["stdout"]?.string != nil {
                            Text(s).font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.secondary).textSelection(.enabled)
                        }
                        if let diff = r["diff"]?.string { Text(diff).font(.system(.caption2, design: .monospaced)).textSelection(.enabled) }
                    } header: { Text(resultName(r, d)) }
                }
                if d["fixtureSnapshots"] != nil, !results.isEmpty {
                    Section {
                        Picker("Result to review", selection: $reviewIndex) {
                            ForEach(Array(results.enumerated()), id: \.offset) { i, r in Text(resultName(r, d)).tag(i) }
                        }
                        TextField("Human review note", text: $reviewNote, axis: .vertical).lineLimit(2...6)
                        HStack {
                            Button("Accept result") { Task { await review(d, "accepted") } }
                            Button("Reject result") { Task { await review(d, "rejected") } }
                        }
                        .buttonStyle(.borderless)
                        .disabled(busy || reviewNote.isEmpty)
                        ForEach(Array((d["humanReviews"]?.array ?? []).enumerated()), id: \.offset) { _, h in
                            Text("\(h["rating"]?.string ?? ""): \(h["reason"]?.string ?? "")").font(Typo.footnote)
                        }
                    } header: { Text("Review") }
                }
            }
            .navigationTitle(d["name"]?.string ?? "Results")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { detail = nil } }
                ToolbarItem(placement: .primaryAction) { Button("Refresh") { Task { await inspect(d["id"]?.string ?? "") } } }
            }
        }
        .dsSheet()
    }

    // MARK: actions

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            var o = Demo.compute.object ?? [:]
            o["fixtures"] = .array((o["fixtures"]?.array ?? []) + Demo.computeFixtures)
            state = .object(o)
            return
        }
        #endif
        do {
            state = try await store.rpc.http("GET", "api/compute-lab/state")
            admin = try? await store.rpc.http("GET", "api/compute-admin/state")
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func act(_ body: [String: JSONValue], admin: Bool = false) async -> Bool {
        busy = true; error = nil
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", "api/\(admin ? "compute-admin" : "compute-lab")/act", json: .object(body), headers: ["x-harness": "1"], timeout: 120)
            await load()
            return true
        } catch let e { error = e.localizedDescription; return false }
    }

    private func inspect(_ id: String) async {
        do { detail = try await store.rpc.http("GET", "api/compute-lab/detail", query: ["id": id]); reviewIndex = 0 }
        catch let e { error = e.localizedDescription }
    }

    private func review(_ d: JSONValue, _ rating: String) async {
        if await act(["action": "run.review", "id": d["id"] ?? .null, "resultIndex": .number(Double(reviewIndex)), "rating": .string(rating), "reason": .string(reviewNote)]) {
            reviewNote = ""
            await inspect(d["id"]?.string ?? "")
        }
    }

    static func stamp(_ iso: String?) -> String {
        Nod.date(iso).map { $0.formatted(date: .abbreviated, time: .shortened) } ?? "-"
    }
}

#if DEBUG
extension Demo {
    /// A fixture captured from a session, so the candidate form offers its system prompt.
    static var computeFixtures: [JSONValue] {
        [["id": "f2", "name": "Captured: triage an alert", "revision": 1, "prompt": "Triage the disk alert on gpu-2",
          "checks": [["kind": "contains", "value": "disk"]],
          "source": ["sessionId": "s2", "systemSnapshot": "You are the on-call assistant for the homelab."]]]
    }
}
#endif
