#if os(iOS)
import SwiftUI

// MARK: - field bindings

/// A text binding to one field of an edited JSON object.
@MainActor
private func textField(_ fields: Binding<Missions.Fields>, _ key: String, emptyIs empty: JSONValue? = nil) -> Binding<String> {
    Binding(get: { fields.wrappedValue.string(key) }, set: { fields.wrappedValue.setString(key, $0, emptyIs: empty) })
}

/// A whole number binding to one field: empty is null.
@MainActor
private func wholeField(_ fields: Binding<Missions.Fields>, _ key: String) -> Binding<String> {
    Binding(get: { fields.wrappedValue.wholeText(key) }, set: { fields.wrappedValue.setWhole(key, $0) })
}

/// A workspace picker over `workspaceId`: empty is the default workspace.
private struct WorkspacePickerRow: View {
    @Binding var fields: Missions.Fields
    let workspaces: [Missions.Workspace]

    var body: some View {
        let current = fields.string("workspaceId")
        Picker("Workspace", selection: Binding(get: { current }, set: { fields.values["workspaceId"] = $0.isEmpty ? .null : .string($0) })) {
            Text("Default workspace").tag("")
            ForEach(workspaces) { Text($0.title).tag($0.id) }
            if !current.isEmpty && !workspaces.contains(where: { $0.id == current }) { Text(current).tag(current) }
        }
    }
}

// MARK: - checks

/// The acceptance checks of a mission or a step: each check with what it looks at.
struct MissionChecksEditor: View {
    @Binding var checks: [Missions.CheckDraft]

    var body: some View {
        Section {
            Text("Checks run independently of the agent. No checks means an unverified outcome.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
        } header: {
            Text("Acceptance checks (\(checks.count))")
        }
        ForEach($checks) { $check in
            Section {
                TextField("Name", text: textField($check.fields, "label"))
                Picker("Check", selection: textField($check.fields, "kind")) {
                    ForEach(check.kindOptions, id: \.0) { Text($0.1).tag($0.0) }
                }
                let kind = check.kind
                if ["file_exists", "file_contains", "json_equals", "sha256"].contains(kind) {
                    TextField("Relative file path", text: textField($check.fields, "path"))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if kind == "file_contains" { TextField("Expected text", text: textField($check.fields, "contains")) }
                if kind == "sha256" {
                    TextField("SHA-256", text: textField($check.fields, "sha256")).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if kind == "http_status" {
                    TextField("URL", text: textField($check.fields, "url")).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Expected status", text: Binding(get: { check.fields.int("status").map(String.init) ?? "200" },
                                                                set: { $check.wrappedValue.fields.setWhole("status", $0) }))
                        .keyboardType(.numberPad)
                }
                if kind == "json_equals" {
                    TextField("JSON pointer, e.g. /version", text: textField($check.fields, "pointer"))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Expected string value", text: textField($check.fields, "equals"))
                }
                Button("Remove check", role: .destructive) {
                    let id = check.id
                    checks.removeAll { $0.id == id }
                }
            }
        }
        Section {
            Button("Add check", systemImage: "plus") { checks.append(.new()) }
        }
    }
}

// MARK: - steps

/// The steps of a mission or a workflow: each opens its own form.
struct MissionStepsEditor: View {
    @Binding var steps: [Missions.StepDraft]
    let workspaces: [Missions.Workspace]
    let models: [Missions.Model]
    var footer: String = "Leave empty to run the objective as one step."

    var body: some View {
        Section {
            ForEach($steps) { $step in
                NavigationLink {
                    MissionStepEditor(step: $step, workspaces: workspaces, models: models)
                } label: {
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        Text(step.title.isEmpty ? step.fields.string("id") : step.title).font(Typo.bodyStrong)
                        let deps = step.dependsOnText
                        Text([step.fields.string("id"), deps.isEmpty ? nil : "after \(deps)", step.fields.bool("waitForGo") ? "waits for you" : nil]
                            .compactMap { $0 }.joined(separator: " · "))
                            .font(Typo.caption).foregroundStyle(Theme.tertiary)
                    }
                }
            }
            .onDelete { steps.remove(atOffsets: $0) }
            Button("Add step", systemImage: "plus") { steps.append(.new(index: steps.count + 1)) }
        } header: {
            Text("Steps (\(steps.count))")
        } footer: {
            Text(footer + " Swipe a step to remove it.")
        }
    }
}

/// One step: its instructions, dependencies, workspace, role, model, wait for a Go, and checks.
struct MissionStepEditor: View {
    @Binding var step: Missions.StepDraft
    let workspaces: [Missions.Workspace]
    let models: [Missions.Model]

    var body: some View {
        Form {
            Section {
                TextField("Step ID", text: textField($step.fields, "id")).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Title", text: textField($step.fields, "title"))
            }
            Section {
                TextField("Instructions", text: textField($step.fields, "prompt"), axis: .vertical).lineLimit(4...14)
            } header: {
                Text("Instructions")
            } footer: {
                Text("Inputs use {{name}}.")
            }
            Section {
                TextField("Depends on step IDs, separated by commas", text: Binding(get: { step.dependsOnText }, set: { step.setDependsOn($0) }))
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                WorkspacePickerRow(fields: $step.fields, workspaces: workspaces)
                Picker("Role", selection: Binding(get: { step.fields.string("role") }, set: { role in
                    if role.isEmpty { step.fields.values.removeValue(forKey: "role") } else { step.fields.values["role"] = .string(role) }
                })) {
                    ForEach(Missions.roles, id: \.0) { Text($0.1).tag($0.0) }
                }
                modelPicker
            }
            Section {
                MissionToggleRow(label: "Wait for me before this step", isOn: Binding(get: { step.fields.bool("waitForGo") }, set: { step.setWaitForGo($0) }))
                if step.fields.bool("waitForGo") {
                    TextField("End the wait after, in minutes (optional)", text: Binding(get: { step.fields.wholeText("waitLimitMinutes") }, set: { step.setWaitLimit($0) }))
                        .keyboardType(.numberPad)
                    if step.fields.int("waitLimitMinutes") != nil {
                        TextField("Tell me again before the end, minutes before (optional)", text: wholeField($step.fields, "waitEarlyMinutes"))
                            .keyboardType(.numberPad)
                        Picker("If nobody answers in time", selection: Binding(get: { step.fields.string("waitDefault") == "go" ? "go" : "stop" },
                                                                                set: { step.fields.values["waitDefault"] = $0 == "go" ? JSONValue.string("go") : JSONValue.null })) {
                            Text("Stop: the run ends, and the step is not started").tag("stop")
                            Text("Go: the step starts by itself").tag("go")
                        }
                    }
                }
            } footer: {
                if step.fields.bool("waitForGo") {
                    Text("The run stops before this step and shows \"Waiting for you\" with what the step is about to do. You are notified, and you say Go or Stop. Waiting does not count against the time budget. With a limit, a wait nobody answered ends by itself with the answer you choose here: Stop (the run ends) or Go (the step starts). Without one, it waits until you answer. Shortly before the limit you are told once more: 10 minutes before, or a fifth of a wait shorter than 50 minutes, unless you set the minutes here (less than the wait is long). A wait shorter than 5 minutes has no such notice.")
                }
            }
            Section {
                TextField("Capability profile ID (optional)", text: textField($step.fields, "capabilityProfileId", emptyIs: .null))
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Execution environment ID (optional)", text: textField($step.fields, "environmentId", emptyIs: .null))
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            MissionChecksEditor(checks: $step.checks)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .navigationTitle(step.title.isEmpty ? "Step" : step.title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var modelPicker: some View {
        let current = step.model
        return Picker("Model", selection: Binding(get: { current?.key ?? "" }, set: { key in
            if key.isEmpty { step.fields.values["model"] = .null; return }
            let parts = key.components(separatedBy: " :: ")
            let chosen = models.first { $0.key == key } ?? Missions.Model(provider: parts.first ?? "", model: parts.dropFirst().joined(separator: " :: "))
            step.fields.values["model"] = chosen.json
        })) {
            Text("Default model").tag("")
            ForEach(models, id: \.key) { Text($0.label).tag($0.key) }
            if let current, !models.contains(where: { $0.key == current.key }) {
                Text("\(current.model) (not offered now)").tag(current.key)
            }
        }
    }
}

// MARK: - mission editor

/// A new mission, or one edited (the web's `MissionEditor`).
struct MissionEditorSheet: View {
    @Environment(MissionsModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Missions.Mission?
    let saved: (String) -> Void
    @State private var draft: Missions.MissionDraft

    init(initial: Missions.Mission?, saved: @escaping (String) -> Void) {
        self.initial = initial
        self.saved = saved
        _draft = State(initialValue: Missions.MissionDraft(initial))
    }

    var body: some View {
        let workspaces = model.state?.workspaces ?? [], models = model.state?.models ?? []
        let cloud = models.first { $0.provider == "second" }
        NavigationStack {
            Form {
                if let e = model.error { Section { Text(e).foregroundStyle(Theme.danger) } }
                Section {
                    TextField("Title", text: textField($draft.fields, "title")).accessibilityIdentifier("missions.edit.title")
                    TextField("Objective and deliverables", text: textField($draft.fields, "objective"), axis: .vertical).lineLimit(4...14)
                        .accessibilityIdentifier("missions.edit.objective")
                    Picker("Type", selection: textField($draft.fields, "kind")) {
                        Text("Task").tag("task")
                        Text("Incident investigation").tag("incident")
                        Text("Infrastructure drift").tag("drift")
                    }
                    WorkspacePickerRow(fields: $draft.fields, workspaces: workspaces)
                }
                Section {
                    TextField("Budget in minutes (optional)", text: Binding(get: { draft.budgetMinutes }, set: { draft.setBudget("minutes", $0) }))
                        .keyboardType(.numberPad)
                    TextField("Budget in tokens (optional)", text: Binding(get: { draft.budgetTokens }, set: { draft.setBudget("tokens", $0) }))
                        .keyboardType(.numberPad)
                } header: {
                    Text("Budget")
                } footer: {
                    Text("With a budget, a warning is recorded at 80 percent, and at 100 percent the run stops before its next step and waits for you. Minutes count while steps run. Tokens count when the model reports them.")
                }
                Section {
                    MissionToggleRow(label: "Retry once on the cloud model", isOn: Binding(get: { draft.fields.bool("retryOnSecond") }, set: { draft.fields.values["retryOnSecond"] = .bool($0) }))
                } footer: {
                    Text(cloud.map { "When a step fails or the reviewer rejects the work, it is done again once on \($0.shortName). Never more than once per step, and the budget still applies." }
                         ?? "When a step fails or the reviewer rejects the work, it is done again once on the cloud model. No cloud model is offered right now, so nothing would be retried.")
                }
                MissionChecksEditor(checks: $draft.checks)
                MissionStepsEditor(steps: $draft.steps, workspaces: workspaces, models: models)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(initial == nil ? "New mission" : "Edit mission")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.busy { ProgressView() } else {
                        Button("Save") { Task { await save() } }.disabled(!draft.valid).accessibilityIdentifier("missions.edit.save")
                    }
                }
            }
        }
    }

    private func save() async {
        var body: [String: JSONValue] = ["action": .string(initial == nil ? "mission.create" : "mission.update"), "mission": draft.json]
        if let m = initial { body["id"] = .string(m.id); body["revision"] = m.revision }
        guard let answer = await model.act(body) else { return }
        dismiss()
        if let id = answer["mission"]?["id"]?.string { saved(id) }
    }
}

/// A mission from a GitHub issue: the issue's text is the objective and its checklist the acceptance checks.
struct IssueMissionSheet: View {
    @Environment(MissionsModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let saved: (String) -> Void
    @State private var issue = ""
    @State private var workspaceId = ""

    var body: some View {
        NavigationStack {
            Form {
                if let e = model.error { Section { Text(e).foregroundStyle(Theme.danger) } }
                Section {
                    TextField("owner/repository#12, or the address of the issue", text: $issue)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Picker("Workspace", selection: $workspaceId) {
                        Text("Default workspace").tag("")
                        ForEach(model.state?.workspaces ?? []) { Text($0.title).tag($0.id) }
                    }
                } header: {
                    Text("Issue")
                } footer: {
                    Text("The issue becomes the objective. Each item of its checklist becomes a check that passes when it is ticked in the issue, and the mission is verified when the issue is closed by a merged pull request with green checks.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Mission from a GitHub issue")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.busy { ProgressView() } else {
                        Button("Create mission") { Task { await create() } }.disabled(issue.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
        }
    }

    private func create() async {
        var body: [String: JSONValue] = ["action": "mission.fromIssue", "issue": .string(issue)]
        if !workspaceId.isEmpty { body["workspaceId"] = .string(workspaceId) }
        guard let answer = await model.act(body), let id = answer["mission"]?["id"]?.string else { return }
        dismiss()
        saved(id)
    }
}

/// The issue watch: off until the person turns it on, for the repositories they name.
struct IssueWatchSection: View {
    @Environment(MissionsModel.self) private var model
    let watch: Missions.IssueWatch
    @State private var enabled = false
    @State private var repos = ""
    @State private var note = ""
    @State private var open = false

    var body: some View {
        Section {
            DisclosureGroup(isExpanded: $open) {
                Text("Every \(watch.everyMinutes) minutes while Vertex runs, each open issue labelled \"\(watch.label)\" in these repositories becomes one mission draft, with the text of the issue quoted in the brief and a link back. A draft is never started for you, and nothing is written to GitHub.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                MissionToggleRow(label: "Make mission drafts from labelled issues", isOn: $enabled)
                TextField("Repositories, one per line (owner/name)", text: $repos, axis: .vertical).lineLimit(2...8)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Save") { Task { await save() } }.disabled(model.busy)
                if watch.enabled { Button("Check now") { Task { await check() } }.disabled(model.busy) }
                if !note.isEmpty { Text(note).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                if let at = watch.lastAt {
                    Text("Last check \(Missions.stamp(at)). \(watch.handled) \(watch.handled == 1 ? "issue" : "issues") handled so far.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                ForEach(watch.results.filter { !$0.ok || $0.note != nil || $0.created > 0 }) { r in
                    Text("\(r.repo): \(r.ok ? "\(r.created) new" : "could not be read")\(r.note.map { ". \($0)" } ?? "")")
                        .font(Typo.footnote).foregroundStyle(r.ok ? Theme.secondary : Theme.danger)
                }
            } label: {
                Text("Drafts from GitHub issues: \(watch.summary)").font(Typo.bodyStrong)
            }
        }
        .onAppear(perform: reset)
        // As the web: the form follows the saved watch when it is turned on or off, or its repositories change.
        .onChange(of: [String(watch.enabled)] + watch.repos) { _, _ in reset() }
    }

    private func reset() { enabled = watch.enabled; repos = watch.repos.joined(separator: "\n") }

    private func save() async {
        guard let answer = await model.act(["action": "issues.settings", "enabled": .bool(enabled), "repos": .string(repos)]) else { return }
        note = answer["issueWatch"]?["enabled"]?.bool == true
            ? "Saved. The first check runs within a few minutes, or now with \"Check now\"."
            : "Saved. The watch is off."
    }

    private func check() async {
        guard let answer = await model.act(["action": "issues.check"]) else { return }
        let n = answer["created"]?.int ?? 0
        note = n > 0 ? "\(n) \(n == 1 ? "draft was" : "drafts were") made." : "Nothing new."
    }
}

// MARK: - gallery

/// The gallery of ready-made missions: picking one makes a draft, never a run.
struct MissionGalleryView: View {
    @Environment(MissionsModel.self) private var model

    var body: some View {
        PageList {
            Group {
                MissionsMessages()
                Section {
                    Text("Pick one to get a draft you can edit. Nothing is started for you: read the draft, fill in what it asks for, choose its workspace, then start it.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                ForEach(model.state?.gallery ?? []) { c in
                    Section {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            HStack(alignment: .firstTextBaseline) {
                                Text(c.title).font(Typo.bodyStrong)
                                Spacer()
                                if !c.group.isEmpty { DSBadge(text: c.group, tone: .neutral) }
                            }
                            Text(c.summary).font(Typo.footnote)
                            Text(c.meta).font(Typo.caption).foregroundStyle(Theme.tertiary)
                            Text("Before you start: \(c.fill)").font(Typo.caption).foregroundStyle(Theme.secondary)
                        }
                        Button("Make a draft") { Task { await pick(c) } }
                            .disabled(model.busy)
                            .accessibilityLabel("Make a draft from \"\(c.title)\"")
                            .accessibilityIdentifier("missions.gallery.\(c.id)")
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Ready-made missions")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pick(_ c: Missions.GalleryCard) async {
        guard let answer = await model.act(["action": "mission.fromGallery", "templateId": .string(c.id)]),
              let id = answer["mission"]?["id"]?.string else { return }
        if model.path.last == .gallery { model.path.removeLast() }
        model.path.append(.mission(id))
    }
}

// MARK: - numbers

/// The numbers of each mission over the last 30 days, sortable, with the last 8 weeks.
struct MissionNumbersView: View {
    @Environment(MissionsModel.self) private var model
    @State private var sortKey = "runs"
    @State private var descending = true
    @State private var weeksOpen = false

    private static let columns: [(String, String)] = [("title", "Mission"), ("runs", "Runs"), ("rate", "Ended verified"), ("medianMs", "Median time"), ("tokens", "Tokens")]

    var body: some View {
        let numbers = model.state?.numbers ?? Missions.Numbers(JSONValue?.none)
        let rows = Missions.Numbers.sorted(numbers.rows, by: sortKey, descending: descending)
        PageList {
            Group {
                MissionsMessages()
                Section {
                    Picker("Sort by", selection: Binding(get: { sortKey }, set: { key in
                        descending = key != "title"; sortKey = key
                    })) {
                        ForEach(Self.columns, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    Picker("Order", selection: $descending) {
                        Text("Descending").tag(true)
                        Text("Ascending").tag(false)
                    }
                    .pickerStyle(.segmented)
                } footer: {
                    Text("Runs started in that time. The share is over the runs that ended (verified, failed or without passing evidence): a cancelled run and a run still going are left out. The time is the median of what the steps spent running, so waiting is not in it. Tokens are what the model reported. A dash means nothing was recorded. This week against last week: the runs started (with the difference to last week), those that ended verified, and the time their steps spent running. A week starts on Monday, in your time zone (\(numbers.timeZone)).")
                }
                ForEach(rows) { r in row(r) }
                Section {
                    MissionToggleRow(label: "Show the last 8 weeks, week by week", isOn: $weeksOpen)
                } footer: {
                    if weeksOpen {
                        Text("For each week: the runs started, the share of the ended runs that ended verified, and the median time their steps spent running. The oldest first, this week so far last. A dash means nothing was recorded.")
                    }
                }
                if weeksOpen {
                    ForEach(rows) { r in weeks(r) }
                }
                Section {
                    Button("Download as CSV", systemImage: "tablecells") {
                        Task { if let r = await model.act(["action": "numbers.csv"]), let csv = r["csv"]?.string { model.share(r["filename"]?.string ?? "numbers.csv", csv) } }
                    }
                    if weeksOpen {
                        Button("Download the 8 weeks as CSV", systemImage: "tablecells") {
                            Task {
                                if let r = await model.act(["action": "numbers.weeksCsv", "timeZone": .string(numbers.timeZone)]), let csv = r["csv"]?.string {
                                    model.share(r["filename"]?.string ?? "weeks.csv", csv)
                                }
                            }
                        }
                    }
                }
                .disabled(model.busy)
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Numbers, last \(numbers.days) days")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func row(_ r: Missions.NumberRow) -> some View {
        Section {
            Button { model.path.append(.mission(r.id)) } label: {
                HStack {
                    Text(r.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                    Spacer()
                    Image(systemName: "chevron.right").font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
            }
            LabeledContent("Runs", value: "\(r.runs)")
            LabeledContent("Ended verified", value: r.rate.map { "\($0)% (\(r.verified) of \(r.ended))" } ?? "-")
            LabeledContent("Median time", value: r.medianMs == nil ? "-" : r.medianText)
            LabeledContent("Tokens", value: r.tokens.map { t in
                t.formatted(.number.locale(Locale(identifier: "en_US"))) + (r.untracked > 0 ? " (\(r.untracked) \(r.untracked == 1 ? "attempt" : "attempts") not reported)" : "")
            } ?? "-")
            LabeledContent("This week", value: r.weekNow?.text(change: r.weekChange) ?? "-")
            LabeledContent("Last week", value: r.weekBefore?.text() ?? "-")
            LabeledContent("Runs per day") { TrendBars(counts: r.trend, max: r.trendMax, text: r.trendText) }
        }
    }

    @ViewBuilder private func weeks(_ r: Missions.NumberRow) -> some View {
        if !r.weeks.isEmpty {
            Section {
                if r.weeksTotal == 0 {
                    Text(r.weeksText).font(Typo.footnote).foregroundStyle(Theme.secondary)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .bottom, spacing: Space.m) {
                            ForEach(Array(r.weeks.enumerated()), id: \.element.id) { i, w in
                                VStack(spacing: Space.xxs) {
                                    let tall = w.runs > 0 ? max(2, Int((Double(w.runs) / Double(max(1, r.weeksMax)) * 28).rounded())) : 0
                                    RoundedRectangle(cornerRadius: 2).fill(Theme.brand.opacity(0.6)).frame(width: 18, height: CGFloat(tall))
                                    Text("\(w.runs)").font(Typo.captionStrong)
                                    Text(w.rate.map { "\($0)%" } ?? "-").font(Typo.caption)
                                    Text(w.medianText.isEmpty ? "-" : w.medianText).font(Typo.caption).foregroundStyle(Theme.secondary)
                                    Text(i == r.weeks.count - 1 ? "\(w.label) (this week)" : w.label).font(Typo.micro).foregroundStyle(Theme.tertiary)
                                }
                            }
                        }
                        .padding(.vertical, Space.xs)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(r.weeksText)
                }
            } header: {
                Text(r.title)
            }
        }
    }
}

/// The runs of each day as small bars, the oldest day on the left. The server's sentence says the same.
struct TrendBars: View {
    let counts: [Int]
    let max: Int
    let text: String

    var body: some View {
        if counts.isEmpty || max <= 0 {
            Text("-").accessibilityLabel(text)
        } else {
            HStack(alignment: .bottom, spacing: 1) {
                ForEach(Array(counts.enumerated()), id: \.offset) { _, n in
                    Rectangle().fill(Theme.ink)
                        .frame(width: 2, height: n > 0 ? CGFloat(Swift.max(2, Int((Double(n) / Double(max) * 17).rounded()))) : 0)
                }
            }
            .frame(height: 18, alignment: .bottom)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(text)
        }
    }
}

// MARK: - compare

/// Two runs of the same mission side by side. Rows that differ are tinted and say so.
struct CompareRunsView: View {
    @Environment(MissionsModel.self) private var model
    @State private var a: String
    @State private var b: String
    @State private var result: Missions.Comparison?
    @State private var note = ""

    init(first: String, second: String) {
        _a = State(initialValue: first)
        _b = State(initialValue: second)
    }

    var body: some View {
        let workflowId = model.state?.run(a)?.workflowId
        let runs = (model.state?.allRuns ?? []).filter { $0.workflowId == workflowId }.reversed()
        PageList {
            Group {
                Section {
                    Picker("Run A", selection: $a) { ForEach(Array(runs)) { Text(label($0)).tag($0.id) } }
                    Picker("Run B", selection: $b) { ForEach(Array(runs)) { Text(label($0)).tag($0.id) } }
                }
                if !note.isEmpty { Section { Text(note).foregroundStyle(Theme.danger) } }
                if let c = result {
                    comparison(c)
                } else if note.isEmpty {
                    Section { HStack { Text("Comparing…").foregroundStyle(Theme.secondary); Spacer(); ProgressView() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Compare two runs")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(a):\(b)") { await compare() }
    }

    private func label(_ r: Missions.Run) -> String {
        "\(r.createdAt.map(Missions.stamp) ?? "") · \(r.status)\(r.archived ? " · archived" : "")"
    }

    private func compare() async {
        result = nil; note = ""
        guard a != b else { note = "Choose two different runs."; return }
        #if DEBUG
        if Demo.isOn { result = Missions.Comparison(Demo.missionsComparison); return }
        #endif
        guard let rpc = model.rpc else { return }
        do {
            let answer = try await rpc.http("POST", Missions.actPath, json: ["action": "run.compare", "a": .string(a), "b": .string(b)],
                                            headers: ["x-harness": "1"], timeout: 60)
            result = Missions.Comparison(answer)
        } catch {
            note = Missions.message(error)
            // One of the two was removed: the page reads again, and it leaves the list.
            if note == "This run is gone." { await model.load() }
        }
    }

    @ViewBuilder private func comparison(_ c: Missions.Comparison) -> some View {
        Section("What differs") {
            if c.differences.isEmpty {
                Text("Nothing differs between these two runs in status, models, attempts, checks or pull requests.").foregroundStyle(Theme.secondary)
            }
            ForEach(Array(c.differences.enumerated()), id: \.offset) { _, d in Text(d).font(Typo.footnote) }
        }
        Section("Side by side") {
            ForEach(c.rows) { r in
                pair(r.label, a: r.a, b: r.b, differs: r.differs)
            }
        }
        Section("Steps") {
            ForEach(c.steps) { s in
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack {
                        Text(s.title).font(Typo.calloutStrong)
                        Spacer()
                        DSBadge(text: s.differs.isEmpty ? "same" : "differs: \(s.differs.joined(separator: ", "))", tone: s.differs.isEmpty ? .neutral : .warn)
                    }
                    side("Run A", s.a)
                    side("Run B", s.b)
                }
                .listRowBackground(s.differs.isEmpty ? nil : Theme.warnTint)
            }
        }
        Section("Checks") {
            if c.checks.isEmpty { Text("Neither run has a check.").foregroundStyle(Theme.secondary) }
            ForEach(c.checks) { k in pair(k.label, a: k.a ?? "not there", b: k.b ?? "not there", differs: k.differs) }
        }
        Section("Pull requests") {
            if !c.anyPullRequest { Text("Neither run is about a pull request.").foregroundStyle(Theme.secondary) }
            links("In both runs", c.both)
            links("Only in run A", c.onlyA)
            links("Only in run B", c.onlyB)
        }
        Section {
            Button("Download as Markdown", systemImage: "doc.text") { model.share(c.filename, c.markdown) }
        }
    }

    private func pair(_ label: String, a: String, b: String, differs: Bool) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack {
                Text(label).font(Typo.calloutStrong)
                Spacer()
                DSBadge(text: differs ? "differs" : "same", tone: differs ? .warn : .neutral)
            }
            Text("Run A: \(a)").font(Typo.footnote)
            Text("Run B: \(b)").font(Typo.footnote)
        }
        .listRowBackground(differs ? Theme.warnTint : nil)
    }

    @ViewBuilder private func side(_ name: String, _ s: Missions.Comparison.Side?) -> some View {
        if let s {
            Text("\(name): \(s.status). \(s.detail)\(s.error.map { ". \($0)" } ?? "")").font(Typo.footnote)
        } else {
            Text("\(name): not in this run").font(Typo.footnote).foregroundStyle(Theme.secondary)
        }
    }

    @ViewBuilder private func links(_ title: String, _ urls: [String]) -> some View {
        if !urls.isEmpty {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(title).font(Typo.calloutStrong)
                ForEach(urls, id: \.self) { u in
                    if let url = URL(string: u) {
                        Link(u.replacingOccurrences(of: "https://github.com/", with: ""), destination: url).font(Typo.footnote)
                    } else {
                        Text(u).font(Typo.footnote)
                    }
                }
            }
        }
    }
}

// MARK: - workflows

/// A reusable workflow: preview and run a version with its inputs, share it in a room, or save a new version.
struct WorkflowDetailView: View {
    @Environment(MissionsModel.self) private var model
    @Environment(HarnessStore.self) private var store
    let id: String
    let newVersion: () -> Void

    @State private var version: Int?
    @State private var values: [String: JSONValue] = [:]
    @State private var preview: JSONValue?
    @State private var rooms: [JSONValue]?
    @State private var room = ""
    @State private var shareNote = ""

    var body: some View {
        PageList {
            Group {
                MissionsMessages()
                if let w = model.state?.workflow(id) {
                    content(w)
                } else if model.state != nil {
                    Section { Text("This workflow is gone.").foregroundStyle(Theme.secondary) }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(model.state?.workflow(id)?.name ?? "Workflow")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func content(_ w: Missions.Workflow) -> some View {
        let chosen = version ?? w.latest?.number ?? 1
        let definition = w.versions.first { $0.number == chosen } ?? w.latest
        Section {
            Text(w.summary).font(Typo.footnote).foregroundStyle(Theme.secondary)
            Text(w.statsText)
            if !w.recent.isEmpty {
                DisclosureGroup("Last runs") {
                    ForEach(w.recent) { r in
                        Text("\(r.at.map(Missions.stamp) ?? "") · version \(r.version) · \(r.status)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                }
            }
        }
        Section {
            Picker("Version", selection: Binding(get: { chosen }, set: { version = $0; values = [:]; preview = nil })) {
                ForEach(w.versions) { Text("Version \($0.number)").tag($0.number) }
            }
            ForEach(definition?.inputs ?? [], id: \.name) { f in input(f) }
            Button("Preview run", systemImage: "eye") { Task { await run(w, chosen, dryRun: true) } }
            Button("Run workflow", systemImage: "play.fill") { Task { await run(w, chosen, dryRun: false) } }
            Button("Run tonight", systemImage: "moon") { Task { await run(w, chosen, dryRun: false, tonight: true) } }
        } header: {
            Text("Run")
        }
        .disabled(model.busy)
        if let p = preview {
            Section {
                ForEach(Array((p["steps"]?.array ?? []).enumerated()), id: \.offset) { _, s in
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text(s["title"]?.string ?? "Step").font(Typo.calloutStrong)
                        if s["waitForGo"]?.bool == true { Text("Waits for you before it starts.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                        Text(s["prompt"]?.string ?? "").font(Typo.codeSmall).textSelection(.enabled)
                    }
                }
            } header: {
                Text("Preview")
            } footer: {
                Text(p["effects"]?.string ?? "")
            }
        }
        Section {
            Button("New version", systemImage: "square.and.pencil") { newVersion() }
        }
        share(w)
    }

    @ViewBuilder private func input(_ f: Missions.Input) -> some View {
        switch f.type {
        case "boolean":
            Picker(f.label, selection: Binding(get: { values[f.name]?.bool.map { $0 ? "true" : "false" } ?? "" },
                                              set: { v in
                                                  if v.isEmpty { values.removeValue(forKey: f.name) } else { values[f.name] = .bool(v == "true") }
                                              })) {
                Text("Choose").tag("")
                Text("Yes").tag("true")
                Text("No").tag("false")
            }
        case "number":
            TextField(f.label, text: Binding(get: { values[f.name]?.double.map { $0.rounded() == $0 ? String(Int($0)) : String($0) } ?? "" },
                                             set: { v in
                                                 if let n = Double(v) { values[f.name] = .number(n) } else { values.removeValue(forKey: f.name) }
                                             }))
                .keyboardType(.decimalPad)
        default:
            TextField(f.label, text: Binding(get: { values[f.name]?.string ?? "" }, set: { values[f.name] = .string($0) }), axis: .vertical)
        }
    }

    private func run(_ w: Missions.Workflow, _ version: Int, dryRun: Bool, tonight: Bool = false) async {
        var body: [String: JSONValue] = ["action": .string(dryRun ? "workflow.dryRun" : "workflow.run"), "id": .string(w.id),
                                         "version": .number(Double(version)), "inputs": .object(values)]
        if tonight { body["tonight"] = true; body["timeZone"] = .string(TimeZone.current.identifier) }
        guard let answer = await model.act(body) else { return }
        if answer["dryRun"]?.bool == true { preview = answer; return }
        if let runId = answer["run"]?["id"]?.string {
            if tonight { model.notice = "Held for the night queue." } else { model.path.append(.run(runId)) }
        }
    }

    /// Shares the latest version in a room: what leaves is named first.
    @ViewBuilder private func share(_ w: Missions.Workflow) -> some View {
        Section {
            if let rooms {
                if rooms.isEmpty {
                    Text("You are in no room yet. Create one in Today, Rooms.").foregroundStyle(Theme.secondary)
                } else {
                    Picker("Room", selection: $room) {
                        ForEach(Array(rooms.enumerated()), id: \.offset) { _, r in Text(r["title"]?.string ?? "Room").tag(r["id"]?.string ?? "") }
                    }
                    Button("Share this workflow", systemImage: "person.2") { Task { await shareIn(w, rooms) } }.disabled(model.busy || room.isEmpty)
                }
            } else {
                Button("Share in a room", systemImage: "person.2") { Task { await loadRooms() } }
            }
            if !shareNote.isEmpty { Text(shareNote).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        } header: {
            Text("Share")
        } footer: {
            let steps = w.latest?.steps.count ?? 0
            Text("The people of the room get version \(w.versions.count): its name, its inputs and the instructions and checks of its \(steps == 1 ? "step" : "\(steps) steps"). Your folders, environments, capability profiles and runs stay with you.")
        }
    }

    private func loadRooms() async {
        #if DEBUG
        if Demo.isOn { rooms = []; return }
        #endif
        do {
            let v = try await store.rpc.http("GET", "api/rooms/state")
            rooms = v["rooms"]?.array ?? []
            room = rooms?.first?["id"]?.string ?? ""
        } catch {
            shareNote = Missions.message(error)
        }
    }

    private func shareIn(_ w: Missions.Workflow, _ rooms: [JSONValue]) async {
        guard let target = rooms.first(where: { $0["id"]?.string == room }) else { return }
        guard let exported = await model.act(["action": "workflow.export", "id": .string(w.id)]), let package = exported["package"] else { return }
        guard let text = try? package.encoded() else { return }
        do {
            _ = try await store.rpc.http("POST", "api/rooms/act", json: [
                "id": .string(room), "revision": target["revision"] ?? .null, "action": "share", "kind": "workflow", "title": .string(w.name),
                "body": .string(String(decoding: text, as: UTF8.self)), "sources": [], "confirmShare": true,
            ], headers: ["x-harness": "1"], timeout: 60)
            shareNote = "Shared in \(target["title"]?.string ?? "the room")."
            self.rooms = nil
        } catch {
            shareNote = Missions.message(error)
        }
    }
}

/// One variable input of a workflow in its editor.
private struct InputDraft: Identifiable, Equatable {
    var uid = UUID()
    var fields: Missions.Fields
    var id: UUID { uid }
}

/// A new reusable workflow, or a new version of one (the web's `WorkflowEditor`).
struct WorkflowEditorSheet: View {
    @Environment(MissionsModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let initial: Missions.Workflow?
    @State private var name: String
    @State private var steps: [Missions.StepDraft]
    @State private var inputs: [InputDraft]
    @State private var source = ""

    init(initial: Missions.Workflow?) {
        self.initial = initial
        _name = State(initialValue: initial?.name ?? "")
        let last = initial?.latest
        _steps = State(initialValue: last.map { $0.steps.map(Missions.StepDraft.init) }
            ?? [Missions.StepDraft(["id": "step-1", "title": "Step 1", "prompt": "", "dependsOn": [], "checks": []])])
        _inputs = State(initialValue: (last?.inputs ?? []).map {
            InputDraft(fields: Missions.Fields(["name": .string($0.name), "label": .string($0.label), "type": .string($0.type), "required": true]))
        })
    }

    var body: some View {
        let workspaces = model.state?.workspaces ?? [], models = model.state?.models ?? []
        NavigationStack {
            Form {
                if let e = model.error { Section { Text(e).foregroundStyle(Theme.danger) } }
                Section { TextField("Name", text: $name) }
                if initial == nil {
                    Section {
                        HStack {
                            TextField("Pick a recent session, or paste its id", text: $source)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            RecentSessionsMenu(id: $source)
                        }
                        Button("Load session steps") { Task { await load(["action": "workflow.draftFromSession", "sessionId": .string(source)]) } }
                            .disabled(source.isEmpty || model.busy)
                    } header: {
                        Text("Source session (optional)")
                    } footer: {
                        if !source.isEmpty { Text("The source must have a completed successful turn. These reviewed steps and inputs will be saved with its provenance.") }
                    }
                    Section {
                        Button("Start from a crew: plan, build, review") { Task { await load(["action": "workflow.crewDraft"]) } }
                            .disabled(model.busy)
                    } footer: {
                        Text("Three steps, the plan and the review on another model than the build when one is offered.")
                    }
                }
                Section {
                    ForEach($inputs) { $f in
                        TextField("Input name", text: Binding(get: { f.fields.string("name") }, set: {
                            $f.wrappedValue.fields.values["name"] = .string($0); $f.wrappedValue.fields.values["label"] = .string($0)
                        }))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        Picker("Type", selection: textField($f.fields, "type")) {
                            Text("Text").tag("string")
                            Text("Number").tag("number")
                            Text("Boolean").tag("boolean")
                        }
                    }
                    .onDelete { inputs.remove(atOffsets: $0) }
                    Button("Add input", systemImage: "plus") {
                        inputs.append(InputDraft(fields: Missions.Fields(["name": "", "label": "", "type": "string", "required": true])))
                    }
                } header: {
                    Text("Variable inputs")
                } footer: {
                    Text("A step uses an input as {{name}}.")
                }
                MissionStepsEditor(steps: $steps, workspaces: workspaces, models: models, footer: "Each step runs in its own session.")
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(initial.map { "New version of \($0.name)" } ?? "Reusable workflow")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.busy { ProgressView() } else {
                        Button("Save") { Task { await save() } }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || steps.isEmpty)
                    }
                }
            }
        }
    }

    /// A draft from a session or a crew fills the steps and inputs, and the name when it is empty.
    private func load(_ body: [String: JSONValue]) async {
        guard let draft = await model.act(body)?["draft"] else { return }
        steps = (draft["steps"]?.array ?? []).map(Missions.StepDraft.init)
        inputs = (draft["inputs"]?.array ?? []).map { InputDraft(fields: Missions.Fields($0.object ?? [:])) }
        if name.isEmpty { name = draft["name"]?.string ?? "" }
    }

    private func save() async {
        var body: [String: JSONValue] = ["action": .string(source.isEmpty ? "workflow.save" : "workflow.fromSession"), "name": .string(name),
                                         "steps": .array(steps.map(\.json)), "inputs": .array(inputs.map { JSONValue.object($0.fields.values) })]
        if let w = initial { body["id"] = .string(w.id); body["revision"] = w.revision }
        if !source.isEmpty { body["sessionId"] = .string(source) }
        if await model.act(body) != nil { dismiss() }
    }
}
#endif
