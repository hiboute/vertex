#if os(iOS)
import SwiftUI
import UniformTypeIdentifiers

/// Where the Missions page goes inside its NavigationStack.
enum MissionsRoute: Hashable {
    case mission(String)
    case run(String)
    case workflow(String)
    case compare(String, String)
    case numbers
    case gallery
}

/// A text the server made (a report, a CSV, a mission file), handed to the share sheet.
struct MissionFile: Identifiable {
    let id = UUID()
    let url: URL
}

/// The Missions page's state, shared by its screens: the last reading of `api/missions/state`,
/// the answer of the last action, and the navigation path.
@MainActor @Observable
final class MissionsModel {
    var state: Missions.State?
    /// What a refused action said: it stays until the next action, whatever the readings do meanwhile.
    var error: String?
    /// A reading that failed says so until the next one works.
    var readError: String?
    var notice: String?
    var busy = false
    var path: [MissionsRoute] = []
    var file: MissionFile?
    /// This device's clock minus the harness's (`now` of each reading), when more than half a minute apart.
    var skew: TimeInterval = 0
    @ObservationIgnored var rpc: RPCClient?
    @ObservationIgnored private var pending = false

    /// The time of the harness: a wait counts its time left against it.
    var now: Date { Date().addingTimeInterval(-skew) }

    func load() async {
        #if DEBUG
        if Demo.isOn {
            if state == nil { state = Missions.State(Demo.missions) }
            return
        }
        #endif
        guard let rpc else { return }
        do {
            let v = try await rpc.http("GET", Missions.statePath, headers: ["x-time-zone": TimeZone.current.identifier])
            if let harness = Dates.parse(v["now"]) {
                let by = Date().timeIntervalSince(harness)
                skew = abs(by) > 30 ? by : 0
            }
            state = Missions.State(v)
            readError = nil
        } catch {
            readError = Missions.message(error)
        }
    }

    /// `POST act`, one at a time. Returns the answer, or nil when it was refused (the reason is in `error`).
    @discardableResult
    func act(_ body: [String: JSONValue]) async -> JSONValue? {
        if pending { return nil }
        #if DEBUG
        if Demo.isOn { notice = "This is the demo: nothing was sent."; return nil }
        #endif
        guard let rpc else { return nil }
        pending = true; busy = true; error = nil; notice = nil
        defer { pending = false; busy = false }
        do {
            let answer = try await rpc.http("POST", Missions.actPath, json: .object(body), headers: ["x-harness": "1"], timeout: 120)
            await load()
            return answer
        } catch {
            self.error = Missions.message(error)
            // A refused action may have changed things (a wait that ended): the page shows them now.
            await load()
            return nil
        }
    }

    /// Writes a text the server made to a file, and opens the share sheet on it.
    func share(_ filename: String, _ text: String) {
        let name = filename.isEmpty ? "missions.txt" : filename.replacingOccurrences(of: "/", with: "-")
        let url = FileManager.default.temporaryDirectory.appending(path: name)
        do {
            try Data(text.utf8).write(to: url, options: .atomic)
            file = MissionFile(url: url)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The mission's or workflow's common fields of an action: its id and the revision the page read.
    static func target(_ id: String, _ revision: JSONValue, _ action: String) -> [String: JSONValue] {
        ["action": .string(action), "id": .string(id), "revision": revision]
    }
}

/// Missions as a native screen (web: the missions plugin): missions with their checks, steps,
/// schedule, chain, budget and retry; their runs with steps, waits for a Go and evidence;
/// reusable workflows; the night queue; the numbers; ready-made missions and GitHub issues.
/// Routes: `api/missions/state` and `api/missions/act`.
struct MissionsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    var onOpen: (String) -> Void = { _ in }

    @State private var model = MissionsModel()
    @State private var tab = "missions"
    @State private var sheet: MissionsSheet?
    @State private var importing = false

    enum MissionsSheet: Identifiable {
        case newMission, edit(String), issue, newWorkflow, newVersion(String)
        var id: String {
            switch self {
            case .newMission: "new-mission"
            case .edit(let id): "edit-\(id)"
            case .issue: "issue"
            case .newWorkflow: "new-workflow"
            case .newVersion(let id): "version-\(id)"
            }
        }
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            PageList {
                Group {
                    MissionsMessages()
                    Section {
                        Picker("Show", selection: $tab) {
                            Text("Missions").tag("missions")
                            Text("Workflows").tag("workflows")
                            Text("Runs & recovery").tag("runs")
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("missions.tab")
                    } footer: {
                        Text("Work across sessions, verify outcomes, and repeat successful procedures.")
                    }
                    if let state = model.state {
                        switch tab {
                        case "workflows": workflows(state)
                        case "runs": runs(state)
                        default: missions(state)
                        }
                    } else if model.readError == nil {
                        Section { HStack { Spacer(); ProgressView(); Spacer() } }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Missions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem(placement: .cancellationAction, action: close) }
            .refreshable { await model.load() }
            .pageActions(refresh: { await model.load() }) {
                Menu {
                    Button("New mission", systemImage: "square.and.pencil") { sheet = .newMission }
                    Button("Ready-made missions", systemImage: "square.grid.2x2") { model.path.append(.gallery) }
                    Button("From a GitHub issue", systemImage: "number") { sheet = .issue }
                    Button("Import a mission file", systemImage: "square.and.arrow.down") { importing = true }
                    Divider()
                    Button("New reusable workflow", systemImage: "arrow.triangle.branch") { sheet = .newWorkflow }
                } label: {
                    Image(systemName: "plus")
                }
                .disabled(model.busy)
                .accessibilityLabel("New").accessibilityIdentifier("missions.new")
            }
            .navigationDestination(for: MissionsRoute.self) { route in destination(route) }
        }
        .environment(model)
        .task {
            model.rpc = store.rpc
            while !Task.isCancelled {
                await model.load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .sheet(item: $sheet) { s in sheetContent(s).environment(model) }
        .sheet(item: $model.file) { f in MissionShareSheet(url: f.url) }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            Task { await importFile(result) }
        }
    }

    // MARK: tabs

    @ViewBuilder private func missions(_ state: Missions.State) -> some View {
        if let watch = state.issueWatch { IssueWatchSection(watch: watch) }
        if !state.numbers.rows.isEmpty {
            Section {
                NavigationLink(value: MissionsRoute.numbers) {
                    Label("Numbers per mission, last \(state.numbers.days) days", systemImage: "chart.bar")
                }
                .accessibilityIdentifier("missions.numbers")
            }
        }
        Section {
            if state.missions.isEmpty {
                Text("Create a mission with an objective and concrete acceptance checks.").foregroundStyle(Theme.secondary)
                Button("New mission") { sheet = .newMission }
                Button("Ready-made missions") { model.path.append(.gallery) }
            }
            ForEach(state.missions.reversed()) { m in
                NavigationLink(value: MissionsRoute.mission(m.id)) { missionRow(m, state) }
                    .accessibilityIdentifier("missions.mission.\(m.id)")
            }
        } header: {
            Text("Missions")
        }
    }

    private func missionRow(_ m: Missions.Mission, _ state: Missions.State) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                Text(m.title).font(Typo.bodyStrong).lineLimit(2)
                Spacer(minLength: Space.s)
                let badge = state.badge(m)
                DSBadge(text: badge, tone: MissionTone.of(badge))
            }
            if state.quietWaits(m) { DSBadge(text: "Quiet: answer here", tone: .warn) }
            Text(String(m.objective.prefix(200))).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3)
            if let use = m.budgetUse { BudgetBar(use: use) }
            if let r = m.recurrence, r.enabled {
                Text("\(r.label). \(r.nextRunText)").font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
            if let c = m.chain { Text("\(c.label).").font(Typo.caption).foregroundStyle(Theme.tertiary) }
            Text("\(m.kind) · \(m.sessionIds.count == 1 ? "1 session" : "\(m.sessionIds.count) sessions") · \(m.checksCount == 1 ? "1 check" : "\(m.checksCount) checks")").font(Typo.caption).foregroundStyle(Theme.tertiary)
        }
        .padding(.vertical, Space.xxs)
    }

    @ViewBuilder private func workflows(_ state: Missions.State) -> some View {
        Section {
            if state.workflows.isEmpty {
                Text("A workflow is a reviewed procedure you run again with new inputs.").foregroundStyle(Theme.secondary)
            }
            ForEach(state.workflows) { w in
                NavigationLink(value: MissionsRoute.workflow(w.id)) {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text(w.name).font(Typo.bodyStrong).lineLimit(2)
                        Text(w.summary).font(Typo.footnote).foregroundStyle(Theme.secondary)
                        Text(w.statsText).font(Typo.caption).foregroundStyle(Theme.tertiary)
                    }
                }
                .accessibilityIdentifier("missions.workflow.\(w.id)")
            }
            Button("New reusable workflow", systemImage: "plus") { sheet = .newWorkflow }.disabled(model.busy)
        } header: {
            Text("Workflows")
        }
    }

    @ViewBuilder private func runs(_ state: Missions.State) -> some View {
        NightSection(night: state.night)
        Section {
            if state.runs.isEmpty {
                Text("Mission and workflow runs will appear here with their evidence and recovery actions.").foregroundStyle(Theme.secondary)
            }
            ForEach(state.runs.reversed()) { run in
                NavigationLink(value: MissionsRoute.run(run.id)) { RunRow(run: run) }
                    .accessibilityIdentifier("missions.run.\(run.id)")
            }
        } header: {
            Text("Runs")
        }
    }

    // MARK: navigation

    @ViewBuilder private func destination(_ route: MissionsRoute) -> some View {
        switch route {
        case .mission(let id): MissionDetailView(id: id, onOpen: onOpen, edit: { sheet = .edit(id) })
        case .run(let id): RunDetailView(id: id, onOpen: onOpen)
        case .workflow(let id): WorkflowDetailView(id: id, newVersion: { sheet = .newVersion(id) })
        case .compare(let a, let b): CompareRunsView(first: a, second: b)
        case .numbers: MissionNumbersView()
        case .gallery: MissionGalleryView()
        }
    }

    @ViewBuilder private func sheetContent(_ s: MissionsSheet) -> some View {
        switch s {
        case .newMission:
            MissionEditorSheet(initial: nil) { id in model.path.append(.mission(id)) }
        case .edit(let id):
            MissionEditorSheet(initial: model.state?.mission(id)) { _ in }
        case .issue:
            IssueMissionSheet { id in model.path.append(.mission(id)) }
        case .newWorkflow:
            WorkflowEditorSheet(initial: nil)
        case .newVersion(let id):
            WorkflowEditorSheet(initial: model.state?.workflow(id))
        }
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    /// A mission file is read here and checked by the server like a form: it always gives a draft.
    private func importFile(_ result: Result<URL, Error>) async {
        do {
            let url = try result.get()
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let data = try Data(contentsOf: url)
            guard data.count <= 1_000_000 else { model.error = "This mission file is too large."; return }
            guard let package = try? JSONValue.parse(data) else { model.error = "This file is not JSON, so it is not a mission file."; return }
            if let answer = await model.act(["action": "mission.import", "package": package]), let id = answer["mission"]?["id"]?.string {
                model.path.append(.mission(id))
            }
        } catch {
            model.error = error.localizedDescription
        }
    }
}

// MARK: - shared pieces

/// The page's messages: what a refused action said, a failed reading, a notice.
struct MissionsMessages: View {
    @Environment(MissionsModel.self) private var model

    var body: some View {
        if let e = model.error ?? model.readError {
            Section { Text(e).foregroundStyle(Theme.danger).accessibilityIdentifier("missions.error") }
        }
        if let n = model.notice {
            Section { Text(n).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
    }
}

/// The badge tone of a status.
enum MissionTone {
    static func of(_ status: String) -> DSBadge.Tone {
        switch status {
        case "verified", "passed", "window open": .info
        case "failed", "cancelled", "uncertain", "exhausted": .danger
        case "waiting", "Waiting for you", "paused", "paused on budget", "unverified", "interrupted", "warning": .warn
        default: .neutral
        }
    }
}

/// A label with a switch at the end (the app's toggle style needs a label of its own).
struct MissionToggleRow: View {
    let label: String
    @Binding var isOn: Bool

    var body: some View {
        HStack {
            Text(label)
            Spacer(minLength: Space.m)
            Toggle(isOn: $isOn) { EmptyView() }
                .accessibilityLabel(label)
                .fixedSize()
        }
    }
}

/// A budget against what was used: a small bar, the numbers, and what the bar cannot see.
struct BudgetBar: View {
    let use: Missions.BudgetUse

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            ProgressView(value: Double(min(100, max(0, use.percent))), total: 100)
                .tint(use.level == "exhausted" ? Theme.danger : use.level == "warning" ? Theme.warn : Theme.brand)
                .accessibilityLabel("Budget used")
                .accessibilityValue("\(min(100, use.percent)) percent")
            Text(use.sentence).font(Typo.caption).foregroundStyle(Theme.secondary)
        }
    }
}

/// Evidence of acceptance checks, each check with what it found.
struct ReceiptView: View {
    let receipt: Missions.Receipt

    var body: some View {
        DisclosureGroup {
            if receipt.checks.isEmpty { Text("No acceptance checks were configured.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(receipt.checks) { c in
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack {
                        Text(c.label).font(Typo.calloutStrong)
                        Spacer()
                        DSBadge(text: c.status, tone: MissionTone.of(c.status))
                    }
                    if !c.evidence.isEmpty {
                        Text(c.evidence).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled)
                    }
                }
            }
        } label: {
            HStack {
                Text("Evidence").font(Typo.bodyStrong)
                DSBadge(text: receipt.status, tone: MissionTone.of(receipt.status))
                if let at = receipt.checkedAt { Text(Missions.stamp(at)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
        }
    }
}

/// A session to attach or verify: typed, or picked from the recent ones.
struct RecentSessionsMenu: View {
    @Environment(HarnessStore.self) private var store
    @Binding var id: String

    var body: some View {
        let recent = Array(store.sessions.values.filter { !$0.isChild }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }.prefix(15))
        Menu {
            ForEach(recent) { s in
                Button(s.title.flatMap { $0.isEmpty ? nil : $0 } ?? String(s.id.prefix(12))) { id = s.id }
            }
        } label: {
            Image(systemName: "clock.arrow.circlepath")
        }
        .disabled(recent.isEmpty)
        .accessibilityLabel("Pick a recent session")
    }
}

/// The system share sheet for a file.
struct MissionShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// "HH:mm" as a date for a time picker, and back.
enum MissionTime {
    static func date(_ text: String) -> Date {
        let parts = text.split(separator: ":")
        var c = DateComponents()
        c.hour = parts.first.flatMap { Int($0) } ?? 9
        c.minute = parts.count > 1 ? Int(parts[1]) ?? 0 : 0
        return Calendar.current.date(from: c) ?? Date()
    }
    static func text(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }
}

// MARK: - runs

/// A run in a list: its name, badge, when and why it started, and its error.
struct RunRow: View {
    let run: Missions.Run

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                Text(run.name).font(Typo.bodyStrong).lineLimit(2)
                Spacer(minLength: Space.s)
                DSBadge(text: run.badge, tone: MissionTone.of(run.badge))
            }
            if run.quiet && run.waitStep != nil { DSBadge(text: "Quiet: answer here", tone: .warn) }
            Text(run.meta).font(Typo.caption).foregroundStyle(Theme.tertiary)
            if let e = run.error { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(3) }
        }
        .padding(.vertical, Space.xxs)
    }
}

/// A run that waits for a person: what the step is about to do, the time left, and Go or Stop.
struct WaitNoteView: View {
    @Environment(MissionsModel.self) private var model
    let run: Missions.Run

    var body: some View {
        if let step = run.waitStep, let wait = run.wait {
            Section {
                VStack(alignment: .leading, spacing: Space.s) {
                    Text("Waiting for you before the step \"\(step.title)\". It is about to do this:").font(Typo.bodyStrong)
                    Text(step.prompt.count > 1200 ? String(step.prompt.prefix(1200)) + "…" : step.prompt)
                        .font(Typo.codeSmall).textSelection(.enabled)
                        .padding(Space.s).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm))
                    Text(meta(step, wait)).font(Typo.footnote).foregroundStyle(Theme.secondary)
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        let now = model.now
                        VStack(alignment: .leading, spacing: Space.xs) {
                            Text(Missions.waitLeftText(until: wait.until, now: now, answer: wait.defaultAnswer)).font(Typo.calloutStrong)
                                .accessibilityIdentifier("missions.wait.left")
                            let moved = Missions.waitMovedText(wait, now: now)
                            if !moved.isEmpty { Text(moved).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            let early = run.quiet ? "" : Missions.waitEarlyText(wait, now: now)
                            if !early.isEmpty { Text(early).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                        }
                    }
                    if run.quiet {
                        Text("This run is quiet: nobody is told that it waits. It is answered here only.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                }
                Button("Go") { Task { await go() } }
                    .buttonStyle(.dsPrimary).disabled(model.busy)
                    .accessibilityIdentifier("missions.wait.go")
                Button("Stop", role: .destructive) {
                    Task { await model.act(MissionsModel.target(run.id, run.revision, "run.stop")) }
                }
                .disabled(model.busy)
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let passed = wait.until.map { model.now >= $0 } ?? false
                    if wait.until != nil && wait.moreAt == nil && !passed {
                        Button("An hour more") { Task { await model.act(MissionsModel.target(run.id, run.revision, "run.more")) } }
                            .disabled(model.busy)
                    }
                }
            } header: {
                Text("Waiting for you")
            } footer: {
                Text(footer(wait))
            }
        }
    }

    private func meta(_ step: Missions.RunStep, _ wait: Missions.Wait) -> String {
        var s = step.role.map { "Role: \($0). " } ?? ""
        s += "Model: \(step.model?.shortName ?? "default model"). "
        if let asked = wait.askedAt { s += "Asked \(Missions.stamp(asked)). " }
        if let until = wait.until {
            s += wait.defaultAnswer == "go"
                ? "Without an answer by \(Missions.stamp(until)), the step starts by itself (Go by default). "
                : "Without an answer by \(Missions.stamp(until)), the wait ends as not approved and the run stops. "
        }
        return s + "Waiting does not count against the time budget."
    }

    private func footer(_ wait: Missions.Wait) -> String {
        var s = "Go starts the step. Stop ends the run, and the step is not started."
        if wait.until != nil {
            s += wait.moreAt != nil ? " This wait was given an hour more: that can be asked once." : " An hour more moves the limit by one hour, once per wait."
        }
        return s
    }

    /// Go was said and the run did not go on: the page says why.
    private func go() async {
        guard let answer = await model.act(MissionsModel.target(run.id, run.revision, "run.go")) else { return }
        if let after = answer["after"], let state = after["state"]?.string, state != "started" {
            model.error = after["text"]?.string ?? "The step did not start."
        }
    }
}

/// One run: its steps with their models, attempts and evidence, its wait, its budget, and the
/// actions that recover it (continue, cancel, reconcile) or read it (report, compare).
struct RunDetailView: View {
    @Environment(MissionsModel.self) private var model
    let id: String
    let onOpen: (String) -> Void

    @State private var moreMinutes = ""
    @State private var moreTokens = ""
    @State private var stepId = ""
    @State private var resolution = "completed"
    @State private var note = ""
    @State private var cancelling = false

    var body: some View {
        PageList {
            Group {
                MissionsMessages()
                if let run = model.state?.run(id) {
                    content(run)
                } else if model.state != nil {
                    Section { Text("This run is gone.").foregroundStyle(Theme.secondary) }
                } else {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(model.state?.run(id)?.name ?? "Run")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load() }
        .confirmationDialog("Cancel this run?", isPresented: $cancelling, titleVisibility: .visible) {
            Button("Cancel run", role: .destructive) {
                if let run = model.state?.run(id) { Task { await model.act(MissionsModel.target(run.id, run.revision, "run.cancel")) } }
            }
            Button("Keep it running", role: .cancel) {}
        } message: {
            Text("The steps not started yet are left out. A step at work in its session is asked to stop.")
        }
    }

    @ViewBuilder private func content(_ run: Missions.Run) -> some View {
        Section {
            HStack {
                DSBadge(text: run.badge, tone: MissionTone.of(run.badge))
                if run.quiet && run.waitStep != nil { DSBadge(text: "Quiet: answer here", tone: .warn) }
                if run.archived { DSBadge(text: "archived", tone: .neutral) }
            }
            Text(run.meta).font(Typo.footnote).foregroundStyle(Theme.secondary)
            if let e = run.error { Text(e).foregroundStyle(Theme.danger).textSelection(.enabled) }
            if run.status == "unverified", let at = run.verifiedLaterAt {
                Text("Verified later, \(Missions.stamp(at)): \(run.verifiedLaterWhy == "issue" ? "its pull request was merged" : "its checks passed when run again") after the run ended.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let use = run.budgetUse {
                BudgetBar(use: use)
                if let w = use.warning, !run.onBudget {
                    Text("\(w)\(use.warningAt.map { " (\(Missions.stamp($0)))" } ?? "")").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            }
        }
        WaitNoteView(run: run)
        if run.onBudget { addBudget(run) }
        Section("Steps") {
            ForEach(run.steps) { s in stepRow(s, run) }
        }
        if let r = run.receipt { Section { ReceiptView(receipt: r) } }
        actions(run)
        if !run.unresolved.isEmpty && !["queued", "running"].contains(run.status) { reconcile(run) }
    }

    @ViewBuilder private func stepRow(_ s: Missions.RunStep, _ run: Missions.Run) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                Text(s.title).font(Typo.bodyStrong).lineLimit(2)
                Spacer(minLength: Space.s)
                DSBadge(text: s.status, tone: MissionTone.of(s.status))
                if let role = s.role { DSBadge(text: role, tone: .neutral) }
            }
            if let m = s.model { Text(m.shortName).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            if s.waitForGo {
                let text = s.go?.text(now: model.now) ?? ""
                Text(text.isEmpty ? "Waits for you before it starts." : text).font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let n = s.modelNote { Text(n).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if s.showsAttempts {
                ForEach(s.history) { a in
                    Text("Attempt \(a.attempt)\(a.automatic ? " (automatic retry)" : ""): \(a.model), \(a.outcome)\(a.reason.map { ". \($0)" } ?? "")")
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
            if let r = s.receipt { ReceiptView(receipt: r) }
        }
        if let sid = s.sessionId {
            Button("Open session", systemImage: "bubble.left.and.text.bubble.right") { onOpen(sid) }
        }
        ForEach(s.sessionIds.filter { $0 != s.sessionId }, id: \.self) { sid in
            Button("Open earlier attempt", systemImage: "clock.arrow.circlepath") { onOpen(sid) }
        }
    }

    @ViewBuilder private func addBudget(_ run: Missions.Run) -> some View {
        Section {
            if run.budgetMinutes {
                TextField("Minutes to add", text: $moreMinutes).keyboardType(.numberPad)
            }
            if run.budgetTokens {
                TextField("Tokens to add", text: $moreTokens).keyboardType(.numberPad)
            }
            Button("Add budget and continue") {
                var body = MissionsModel.target(run.id, run.revision, "run.addBudget")
                if let m = Int(moreMinutes.filter(\.isNumber)) { body["minutes"] = .number(Double(m)) }
                if let t = Int(moreTokens.filter(\.isNumber)) { body["tokens"] = .number(Double(t)) }
                Task { if await model.act(body) != nil { moreMinutes = ""; moreTokens = "" } }
            }
            .disabled(model.busy || (moreMinutes.filter(\.isNumber).isEmpty && moreTokens.filter(\.isNumber).isEmpty))
        } header: {
            Text("Paused on budget")
        } footer: {
            Text("What is added must leave room, or the run would pause again at once.")
        }
    }

    @ViewBuilder private func actions(_ run: Missions.Run) -> some View {
        Section {
            if run.finished {
                Button("Download report", systemImage: "doc.text") {
                    Task {
                        if let r = await model.act(["action": "run.report", "id": .string(run.id)]), let md = r["markdown"]?.string {
                            model.share(r["filename"]?.string ?? "report.md", md)
                        }
                    }
                }
            }
            if let previous = model.state?.previous(run) {
                NavigationLink(value: MissionsRoute.compare(previous.id, run.id)) {
                    Label("Compare with the run before", systemImage: "rectangle.split.2x1")
                }
            }
            if run.status == "tonight" {
                Button("Start now", systemImage: "play") { Task { await model.act(MissionsModel.target(run.id, run.revision, "run.startNow")) } }
            }
            if run.canContinue {
                Button("Continue remaining steps", systemImage: "forward") { Task { await model.act(MissionsModel.target(run.id, run.revision, "run.continue")) } }
            }
            if run.canCancel {
                Button("Cancel run", systemImage: "stop.circle", role: .destructive) { cancelling = true }
            }
        }
        .disabled(model.busy)
    }

    @ViewBuilder private func reconcile(_ run: Missions.Run) -> some View {
        let chosen = run.unresolved.contains { $0.id == stepId } ? stepId : run.unresolved[0].id
        Section {
            Picker("Step", selection: Binding(get: { chosen }, set: { stepId = $0 })) {
                ForEach(run.unresolved) { Text($0.title).tag($0.id) }
            }
            Picker("Observed outcome", selection: $resolution) {
                Text("Work completed: recheck evidence").tag("completed")
                Text("Confirmed not executed: allow another attempt").tag("not_executed")
                Text("Abandon this run").tag("abandon")
            }
            TextField("Evidence or explanation", text: $note, axis: .vertical).lineLimit(3...8)
            Button("Record resolution") {
                var body = MissionsModel.target(run.id, run.revision, "run.resolve")
                body["stepId"] = .string(chosen); body["resolution"] = .string(resolution); body["note"] = .string(note)
                Task { if await model.act(body) != nil { note = "" } }
            }
            .disabled(model.busy || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: {
            Text("Reconcile interrupted or failed work")
        } footer: {
            Text("Inspect the linked session and external state first. Repeating a step can repeat its effects.")
        }
    }
}

/// The night queue: runs held until the night window opens and nobody waits for the model,
/// one at a time, and what they came to the morning after.
struct NightSection: View {
    @Environment(MissionsModel.self) private var model
    let night: Missions.Night
    @State private var editing = false
    @State private var window = ""
    @State private var zone = ""

    var body: some View {
        Section {
            if night.waiting == 0 && night.summaryTitle == nil && !editing {
                Text("Night queue: \(night.window) (\(night.timeZone)). \"Run tonight\" holds a mission or a workflow until then.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            } else {
                HStack {
                    Text("\(night.waiting == 0 ? "No" : "\(night.waiting)") \(night.waiting == 1 ? "run waits" : "runs wait") for \(night.window) (\(night.timeZone)).")
                    Spacer()
                    DSBadge(text: night.open ? "window open" : "opens \(night.window.prefix(5))", tone: night.open ? .info : .neutral)
                }
                Text("They start one at a time when nobody waits for the model; a chat always goes first.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let title = night.summaryTitle {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text(title).font(Typo.bodyStrong)
                    if let m = night.summaryMessage { Text(m).font(Typo.footnote) }
                }
                Button("Mark read") { Task { await model.act(["action": "night.read"]) } }.disabled(model.busy)
            }
            if editing {
                TextField("Window (from-to, 24 h), e.g. 22:00-07:00", text: $window)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Time zone, e.g. Europe/Paris", text: $zone)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Use my time zone") { zone = TimeZone.current.identifier }
                Button("Save") {
                    Task { if await model.act(["action": "night.settings", "window": .string(window), "timeZone": .string(zone)]) != nil { editing = false } }
                }
                .disabled(model.busy)
            } else {
                Button("Change the window") { window = night.window; zone = night.timeZone; editing = true }
            }
        } header: {
            Text("Night queue")
        }
    }
}

// MARK: - one mission

/// One mission: its objective, budget and evidence; start, run tonight, verify, edit, export;
/// its waits, runs, schedule and chain; its sessions, pull requests, incident or drift evidence
/// and timeline.
struct MissionDetailView: View {
    @Environment(MissionsModel.self) private var model
    let id: String
    let onOpen: (String) -> Void
    let edit: () -> Void

    @State private var session = ""
    @State private var changeId = ""
    @State private var repo = ""
    @State private var number = ""
    @State private var head = ""
    @State private var dependsOn = ""
    @State private var message = ""
    @State private var source = ""
    @State private var desired = "{}"
    @State private var observed = "{}"

    var body: some View {
        PageList {
            Group {
                MissionsMessages()
                if let m = model.state?.mission(id) {
                    content(m, runs: model.state?.runs(of: id) ?? [])
                } else if model.state != nil {
                    Section { Text("This mission is gone.").foregroundStyle(Theme.secondary) }
                } else {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(model.state?.mission(id)?.title ?? "Mission")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load() }
    }

    @discardableResult
    private func act(_ m: Missions.Mission, _ action: String, _ more: [String: JSONValue] = [:]) async -> JSONValue? {
        await model.act(MissionsModel.target(m.id, m.revision, action).merging(more) { _, b in b })
    }

    @ViewBuilder private func content(_ m: Missions.Mission, runs: [Missions.Run]) -> some View {
        Section {
            HStack {
                DSBadge(text: model.state?.badge(m) ?? m.status, tone: MissionTone.of(model.state?.badge(m) ?? m.status))
                DSBadge(text: m.kind, tone: .neutral)
            }
            sourceNote(m)
            Text(m.objective).textSelection(.enabled)
            if let use = m.budgetUse { BudgetBar(use: use) }
            if m.retryOnSecond {
                Text("A step that fails, or work the reviewer rejects, is done again once on the cloud model.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        }
        Section {
            Button("Start mission", systemImage: "play.fill") {
                Task {
                    if let r = await act(m, "mission.start"), let run = r["run"]?["id"]?.string { model.path.append(.run(run)) }
                }
            }
            .accessibilityIdentifier("missions.start")
            Button("Run tonight", systemImage: "moon") {
                Task { if await act(m, "mission.start", ["tonight": true, "timeZone": .string(TimeZone.current.identifier)]) != nil { model.notice = "Held for the night queue." } }
            }
            Button("Verify outcomes", systemImage: "checkmark.seal") {
                Task { await act(m, "mission.verify", session.isEmpty ? [:] : ["sessionId": .string(session)]) }
            }
            Button("Edit", systemImage: "pencil") { edit() }
            Button("Export as a file", systemImage: "square.and.arrow.up") {
                Task {
                    if let r = await model.act(["action": "mission.export", "id": .string(m.id)]), let package = r["package"] {
                        model.share(r["filename"]?.string ?? "mission.json", Missions.pretty(package) + "\n")
                    }
                }
            }
        } footer: {
            Text("The file holds the definition only: title, objective, steps with their roles and models and whether they wait for you, checks, budget and retry. No run, session, folder or schedule is in it.")
        }
        .disabled(model.busy)
        ForEach(runs.filter { $0.waitStep != nil }) { WaitNoteView(run: $0) }
        runsSection(runs)
        ScheduleSection(mission: m)
        ChainSection(mission: m, missions: model.state?.missions ?? [])
        if let r = m.receipt { Section { ReceiptView(receipt: r) } }
        sessions(m)
        changes(m)
        if m.kind == "incident" { incident(m) }
        if m.kind == "drift" { drift(m) }
        Section {
            DisclosureGroup("Evidence timeline (\(m.timeline.count))") {
                ForEach(m.timeline.reversed()) { e in
                    VStack(alignment: .leading, spacing: Space.xs) {
                        if let at = e.at { Text(Missions.stamp(at)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                        Text(e.message).font(Typo.footnote).textSelection(.enabled)
                        if let ev = e.evidence, !ev.isEmpty { Text(ev).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled) }
                    }
                }
            }
        }
    }

    @ViewBuilder private func sourceNote(_ m: Missions.Mission) -> some View {
        let draft = m.status == "draft"
        switch m.sourceKind ?? "" {
        case "github_issue_watch":
            sourceLink(m, prefix: "Draft from", suffix: draft ? "Read it, then edit it or start it: nothing runs until you do." : nil)
        case "github_issue":
            sourceLink(m, prefix: "From", suffix: m.status == "unverified" ? "Its checks are read again every ten minutes until the pull request is merged." : nil)
        case "file" where draft:
            Text("Draft from a mission file. Read it, choose its workspace with Edit, then start it: nothing runs until you do.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
        case "gallery" where draft:
            Text("Draft from a ready-made mission. \(m.sourceFill ?? "") Use Edit for that and to choose its workspace, then start it: nothing runs until you do.")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
        default:
            EmptyView()
        }
    }

    @ViewBuilder private func sourceLink(_ m: Missions.Mission, prefix: String, suffix: String?) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let url = m.sourceURL {
                Link("\(prefix) \(m.sourceName ?? url.absoluteString)", destination: url).font(Typo.footnote)
            } else if let name = m.sourceName {
                Text("\(prefix) \(name)").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if let suffix { Text(suffix).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
    }

    @ViewBuilder private func runsSection(_ runs: [Missions.Run]) -> some View {
        if !runs.isEmpty {
            Section {
                ForEach(runs.reversed()) { run in
                    NavigationLink(value: MissionsRoute.run(run.id)) { RunRow(run: run) }
                }
                if runs.count > 1 {
                    NavigationLink(value: MissionsRoute.compare(runs[runs.count - 2].id, runs[runs.count - 1].id)) {
                        Label("Compare its last two runs", systemImage: "rectangle.split.2x1")
                    }
                }
            } header: {
                Text("Runs")
            } footer: {
                if runs.count > 1 { Text("\(runs.count) runs. Status, time, tokens, model of each step, checks and pull requests, side by side.") }
            }
        }
    }

    @ViewBuilder private func sessions(_ m: Missions.Mission) -> some View {
        Section {
            ForEach(m.sessionIds, id: \.self) { sid in
                Button("Open \(sid.prefix(12))", systemImage: "bubble.left.and.text.bubble.right") { onOpen(sid) }
            }
            HStack {
                TextField("Session to attach or verify", text: $session)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                RecentSessionsMenu(id: $session)
            }
            Button("Attach session") { Task { if await act(m, "mission.attach", ["sessionId": .string(session)]) != nil { session = "" } } }
                .disabled(session.isEmpty || model.busy)
        } header: {
            Text("Sessions")
        } footer: {
            Text("Verify outcomes reads the checks in the session named here, or else in the last one attached.")
        }
    }

    @ViewBuilder private func changes(_ m: Missions.Mission) -> some View {
        Section {
            DisclosureGroup("Coordinated pull requests (\(m.changes.count))") {
                ForEach(Array(m.changes.enumerated()), id: \.element.id) { i, c in
                    VStack(alignment: .leading, spacing: Space.xs) {
                        HStack {
                            Text("\(i + 1). \(c.repo)#\(c.number)").font(Typo.calloutStrong)
                            Spacer()
                            DSBadge(text: c.status, tone: MissionTone.of(c.status))
                        }
                        if let ready = c.ready {
                            DSBadge(text: ready ? "Ready in release order" : "Waiting for checks or dependencies", tone: ready ? .info : .warn)
                        }
                        Text("\(c.id) · depends on \(c.dependsOn.isEmpty ? "nothing" : c.dependsOn.joined(separator: ", "))")
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                        Text("Expected commit \(c.head)").font(Typo.caption).foregroundStyle(Theme.tertiary).textSelection(.enabled)
                        if let ev = c.evidence { Text(ev).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled) }
                        HStack {
                            Button("Edit change") {
                                changeId = c.id; repo = c.repo; number = String(c.number); head = c.head; dependsOn = c.dependsOn.joined(separator: ", ")
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                            Button("Remove change", role: .destructive) {
                                Task { await act(m, "changes.remove", ["changeId": .string(c.id)]) }
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }
                        .disabled(model.busy)
                    }
                }
                TextField("Change ID (leave blank for new)", text: $changeId).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Repository owner/name", text: $repo).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("PR number", text: $number).keyboardType(.numberPad)
                TextField("Expected full commit SHA", text: $head).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Depends on change IDs, comma separated", text: $dependsOn).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Add pull request") {
                    var change: [String: JSONValue] = ["repo": .string(repo), "number": .number(Double(Int(number) ?? 0)), "head": .string(head),
                                                       "dependsOn": .array(dependsOn.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map(JSONValue.string))]
                    if !changeId.isEmpty { change["id"] = .string(changeId) }
                    Task {
                        if await act(m, "changes.add", ["change": .object(change)]) != nil {
                            changeId = ""; repo = ""; number = ""; head = ""; dependsOn = ""
                        }
                    }
                }
                .disabled(model.busy || repo.isEmpty || number.isEmpty || head.isEmpty)
                Button("Refresh PR evidence") { Task { await act(m, "changes.refresh") } }
                    .disabled(model.busy || m.changes.isEmpty)
            }
        }
    }

    @ViewBuilder private func incident(_ m: Missions.Mission) -> some View {
        Section("Incident evidence") {
            TextField("Event or observation", text: $message, axis: .vertical).lineLimit(3...8)
            TextField("Source link or reference", text: $source).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Record event") {
                Task { if await act(m, "incident.event", ["message": .string(message), "source": .string(source)]) != nil { message = ""; source = "" } }
            }
            .disabled(model.busy || message.isEmpty || source.isEmpty)
        }
    }

    @ViewBuilder private func drift(_ m: Missions.Mission) -> some View {
        Section {
            TextField("Snapshot source", text: $source).textInputAutocapitalization(.never).autocorrectionDisabled()
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Desired state (JSON)").font(Typo.caption).foregroundStyle(Theme.secondary)
                TextField("{}", text: $desired, axis: .vertical).font(Typo.codeSmall).lineLimit(3...12)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Observed state (JSON)").font(Typo.caption).foregroundStyle(Theme.secondary)
                TextField("{}", text: $observed, axis: .vertical).font(Typo.codeSmall).lineLimit(3...12)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Button("Compare and propose") {
                do {
                    let d = try JSONValue.parse(Data(desired.utf8)), o = try JSONValue.parse(Data(observed.utf8))
                    Task { await act(m, "drift.compare", ["source": .string(source), "desired": d, "observed": o]) }
                } catch {
                    model.error = "Invalid snapshot JSON: \(error.localizedDescription)"
                }
            }
            .disabled(model.busy)
            if let n = m.driftCount {
                Text("\(n) differences. Changes remain proposals.").font(Typo.footnote)
                if let p = m.driftProposal, !p.isEmpty { Text(p).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled) }
            }
        } header: {
            Text("Compare infrastructure snapshots")
        }
    }
}

/// The schedule of a mission: off until the person turns it on.
struct ScheduleSection: View {
    @Environment(MissionsModel.self) private var model
    let mission: Missions.Mission

    @State private var enabled = false
    @State private var kind = "daily"
    @State private var time = "09:00"
    @State private var weekday = 1
    @State private var zone = TimeZone.current.identifier
    @State private var open = false

    var body: some View {
        Section {
            DisclosureGroup(isExpanded: $open) {
                Text("A scheduled mission starts by itself at the set time, while Vertex runs. If its last run is not finished, it is not started again. If Vertex was not running at the set time, one run is started when it is back, however many times were missed. The budget of the mission applies to each run.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                MissionToggleRow(label: "Start this mission by itself", isOn: $enabled)
                Picker("Rhythm", selection: $kind) {
                    Text("Every day").tag("daily")
                    Text("Every week").tag("weekly")
                }
                if kind == "weekly" {
                    Picker("Day", selection: $weekday) {
                        ForEach(Array(Self.days.enumerated()), id: \.offset) { i, d in Text(d).tag(i + 1) }
                    }
                }
                DatePicker("Time", selection: Binding(get: { MissionTime.date(time) }, set: { time = MissionTime.text($0) }), displayedComponents: .hourAndMinute)
                TextField("Time zone, e.g. Europe/Paris", text: $zone).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Use my time zone") { zone = TimeZone.current.identifier }
                Button("Save schedule") {
                    var body = MissionsModel.target(mission.id, mission.revision, "mission.schedule")
                    body["enabled"] = .bool(enabled); body["kind"] = .string(kind); body["time"] = .string(time); body["timeZone"] = .string(zone)
                    if kind == "weekly" { body["weekday"] = .number(Double(weekday)) }
                    Task { await model.act(body) }
                }
                .disabled(model.busy)
                if let r = mission.recurrence, let at = r.lastAt, let note = r.lastNote {
                    Text("Last set time, \(Missions.stamp(at)): \(note)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            } label: {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text("Schedule: \(mission.recurrence?.enabled == true ? mission.recurrence?.label ?? "on" : "off")").font(Typo.bodyStrong)
                    if let next = mission.recurrence?.nextRunText, !next.isEmpty { Text(next).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                }
            }
        }
        .onAppear(perform: reset)
        .onChange(of: mission.recurrence) { _, _ in reset() }
    }

    static let days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    private func reset() {
        let r = mission.recurrence
        enabled = r?.enabled == true
        kind = r?.kind ?? "daily"
        time = r?.time ?? "09:00"
        weekday = r?.weekday ?? 1
        zone = r?.timeZone ?? TimeZone.current.identifier
    }
}

/// The chain of a mission: off until the person chooses the mission to start after.
struct ChainSection: View {
    @Environment(MissionsModel.self) private var model
    let mission: Missions.Mission
    let missions: [Missions.Mission]
    @State private var afterId = ""
    @State private var open = false

    var body: some View {
        Section {
            DisclosureGroup(isExpanded: $open) {
                Text("A chained mission starts by itself when a run of the mission you choose ends verified, while Vertex runs. A mission made from an issue is verified later, when its pull request is merged, and any mission can be verified later with Verify outcomes: the chain starts then. It never starts after a run that failed, was cancelled, is uncertain, or ended without passing evidence. One verified run starts it once. If its own last run is not finished, it is not started. A chain that would loop is refused. The budget of the mission applies to each run.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                Picker("Start this mission after", selection: $afterId) {
                    Text("No mission (chain off)").tag("")
                    ForEach(missions.filter { $0.id != mission.id }) { Text($0.title).tag($0.id) }
                }
                Button("Save chain") {
                    var body = MissionsModel.target(mission.id, mission.revision, "mission.chain")
                    body["afterId"] = afterId.isEmpty ? .null : .string(afterId)
                    Task { await model.act(body) }
                }
                .disabled(model.busy)
                if let c = mission.chain, let at = c.lastAt, let note = c.lastNote {
                    Text("Last time, \(Missions.stamp(at)): \(note)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            } label: {
                Text("Chain: \(mission.chain?.label ?? "off")").font(Typo.bodyStrong)
            }
            if !mission.followers.isEmpty {
                Text("When this mission ends verified, it starts: \(mission.followers.joined(separator: ", ")).").font(Typo.footnote)
            }
        }
        .onAppear { afterId = mission.chain?.afterId ?? "" }
        .onChange(of: mission.chain?.afterId) { _, v in afterId = v ?? "" }
    }
}
#endif
