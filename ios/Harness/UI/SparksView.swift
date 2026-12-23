import SwiftUI

/// The Sparks page as a native screen, a model hub like the web page (sparks 1.1.0):
/// the Sparks as live chips on top, then Discover (Hugging Face, Download to a
/// Spark), On Device (models on the Sparks: recipes, Load, Copy, Check, Delete)
/// and Sparks & activity (a card per Spark, Activity, Recipes). Same routes and
/// copy as the web page. Refreshes every 4 s while open, the library every 16 s.
struct SparksView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var live = SparksLive()
    @State private var query = ""
    @State private var switching: String?
    @State private var stopping: Sparks.Spark?
    @State private var logJob: Sparks.Job?
    /// Discover, On Device, or Sparks & activity, kept across visits.
    @AppStorage("sparks.tab") private var tab = "discover"
    @State private var hubTask = Sparks.HubTask.all
    @State private var hubSort = Sparks.HubSort.trending
    @State private var found: [Sparks.HubRow]?
    @State private var searchError: String?
    @State private var place = Sparks.Where.all
    @State private var deviceSort = Sparks.DeviceSort.used
    @State private var hubPick: String?
    @State private var devicePick: String?
    /// The console itself (DGXConsole.configured), when signed in: full recipes and editing.
    @State private var dgx: DGXConsole.State?
    @State private var dgxClient = DGXClient()
    @State private var dgxSignedIn = DGXCredentials.isSignedIn
    @State private var showDGXSignIn = false
    @State private var editing: DGXConsole.Draft?
    @State private var removing: DGXConsole.Recipe?

    private var state: Sparks.State? {
        get { live.state }
        nonmutating set { live.state = newValue }
    }
    private var error: String? {
        get { live.error }
        nonmutating set { live.error = newValue }
    }
    private var notice: String? {
        get { live.notice }
        nonmutating set { live.notice = newValue }
    }

    private static let tabs = [("discover", "Discover"), ("device", "On Device"), ("sparks", "Sparks & activity")]

    private var prompt: String {
        switch tab {
        case "discover": "Search Hugging Face"
        case "device": "Search models on the Sparks"
        default: "Search recipes"
        }
    }

    #if os(macOS)
    @Environment(\.macPageMetrics) private var metrics

    @ViewBuilder private var desktop: some View {
        let split = metrics.available > 900 && tab != "sparks"
        let selection = tab == "discover" ? hubPick : devicePick
        if tab == "sparks" {
            PageList { rows }
        } else {
            HStack(alignment: .top, spacing: 12) {
                if split || selection == nil {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 10) { rows }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 12)
                    }
                    .frame(width: split ? 406 : nil)
                }
                if split { Divider() }
                if split || selection != nil {
                    VStack(alignment: .leading, spacing: 0) {
                        if !split {
                            Button {
                                if tab == "discover" { hubPick = nil } else { devicePick = nil }
                            } label: { Label("Back to models", systemImage: "chevron.left") }
                                .buttonStyle(.plain).padding(.vertical, 8)
                        }
                        if let selection {
                            if tab == "discover" {
                                HubDetailView(repo: selection, live: live, run: { a, done in await run(a, done: done) }, onLog: { logJob = $0 })
                                    .id(selection)
                            } else {
                                DeviceDetailView(modelId: selection, live: live, run: { a, done in await run(a, done: done) }, onLog: { logJob = $0 })
                                    .id(selection)
                            }
                        } else {
                            Text("Select a model to see its details.").foregroundStyle(Theme.secondary).padding(.top, 16)
                        }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }.macPageRail()
        }
    }
    #endif

    @ViewBuilder private var rows: some View {
        Group {
            if let error { Text(error).foregroundStyle(Theme.danger) }
            if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success) }
            if let s = state {
                if !s.controls {
                    Text("Read only: the server has no console token (SPARK_CONSOLE_TOKEN).")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                switch tab {
                case "discover": discover(s)
                case "device": device(s)
                default: sparksAndActivity(s)
                }
            }
        }
        .dsRows()
    }

    var body: some View {
        NavigationStack {
            Group {
                #if os(macOS)
                desktop
                #else
                PageList { rows }.dsGroupedList()
                #endif
            }
            .safeAreaInset(edge: .top) { header }
            #if os(iOS)
            .pageSearchable(text: $query, prompt: prompt)
            #endif
            .overlay { if state == nil && error == nil { ProgressView() } }
            .refreshable { await load(); await loadLibrary(fresh: true); await search() }
            .navigationTitle("Model hub").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .toolbar { DoneToolbarItem() }
            .pageActions(refresh: { await load(); await loadLibrary(fresh: true); await search() }) {
                if let console = DGXConsole.configured {
                    Link(destination: console) { Image(systemName: "arrow.up.right.square") }
                        .accessibilityLabel("Open console")
                }
            }
            #endif
            .macPageHeader("Model hub", subtitle: "Find models on Hugging Face and run them on the Sparks.",
                           search: $query, prompt: prompt) {
                if let console = DGXConsole.configured {
                    Link(destination: console) { Label("Open console", systemImage: "arrow.up.right.square") }
                }
            }
            #if os(iOS)
            .navigationDestination(item: $hubPick) { repo in
                HubDetailView(repo: repo, live: live, run: { a, done in await run(a, done: done) }, onLog: { logJob = $0 })
            }
            .navigationDestination(item: $devicePick) { id in
                DeviceDetailView(modelId: id, live: live, run: { a, done in await run(a, done: done) }, onLog: { logJob = $0 })
            }
            #endif
            .task {
                var tick = 0
                while !Task.isCancelled {
                    await load()
                    if tick % 4 == 0 { await loadLibrary(fresh: false) }
                    tick += 1
                    try? await Task.sleep(for: .seconds(4))
                }
            }
            .task(id: SearchKey(query: tab == "discover" ? query : "", task: hubTask, sort: hubSort)) {
                // Typing settles for a moment before Hugging Face is asked.
                if found != nil { try? await Task.sleep(for: .milliseconds(400)) }
                if !Task.isCancelled { await search() }
            }
            .onChange(of: tab) { notice = nil }
            .sheet(item: Binding(get: { switching.map(SwitchTarget.init) }, set: { switching = $0?.node })) { t in
                if let s = state {
                    SwitchModelSheet(node: t.node, state: s) { action, title in Task { await run(action, done: "Started \(title).") } }
                        .dsSheet()
                }
            }
            .sheet(item: $logJob) { job in JobLogSheet(job: job).dsSheet() }
            .sheet(isPresented: $showDGXSignIn) {
                DGXSignInSheet { dgxSignedIn = true; Task { await load() } }
            }
            .sheet(item: Binding(get: { editing.map(EditTarget.init) }, set: { if $0 == nil { editing = nil } })) { t in
                DGXRecipeEditor(draft: t.draft, nodes: dgx?.nodes ?? ["gpu-1", "gpu-2"]) { d in await save(d) }.dsSheet()
            }
            .confirmationDialog(removing?.removal.title ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                                titleVisibility: .visible, presenting: removing) { r in
                Button(r.removal.verb, role: r.removal.destructive ? .destructive : nil) {
                    Task { await dgxRun(.remove(r.id), done: "\(r.removal.verb == "Undo edits" ? "Reverted" : r.removal.verb == "Hide" ? "Hid" : "Deleted") \(r.label).") }
                }
            } message: { r in Text(r.removal.body) }
            .confirmationDialog("Stop \(stopping?.slotLabel ?? "") on \(stopping?.name ?? "")?",
                                isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }), titleVisibility: .visible) {
                Button("Stop", role: .destructive) {
                    if let s = stopping { Task { await run(.stop(node: s.name), done: nil) } }
                }
            }
        }
    }

    struct SearchKey: Equatable { var query: String; var task: Sparks.HubTask; var sort: Sparks.HubSort }

    /// The tabs, the Sparks as chips, and the filters of the open tab.
    private var header: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Segmented(options: Self.tabs, selection: $tab)
                .accessibilityIdentifier("sparks.tabs")
            if let s = state, !s.sparks.isEmpty {
                #if os(macOS)
                WrapRow(spacing: Space.s, leading: true) { chips(s) }
                #else
                ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: Space.s) { chips(s) } }
                #endif
            }
            if tab == "discover" {
                HStack(spacing: Space.m) {
                    filterMenu("Task", selection: $hubTask, all: Sparks.HubTask.allCases, label: \.label)
                    filterMenu("Sort", selection: $hubSort, all: Sparks.HubSort.allCases, label: \.label)
                    Spacer(minLength: 0)
                }
            } else if tab == "device" {
                HStack(spacing: Space.m) {
                    filterMenu("Show", selection: $place, all: Sparks.Where.allCases, label: \.label)
                    filterMenu("Sort", selection: $deviceSort, all: Sparks.DeviceSort.allCases, label: \.label)
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
        .macFilterRow()
    }

    @ViewBuilder private func chips(_ s: Sparks.State) -> some View {
        ForEach(s.sparks) { SparkChip(spark: $0) }
        let running = s.jobs.filter(\.isRunning).count
        if running > 0 {
            Button { tab = "sparks" } label: {
                Text(running == 1 ? "1 job running" : "\(running) jobs running")
                    .font(Typo.captionStrong).foregroundStyle(Theme.brand)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(Theme.accentTint, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("sparks.jobsChip")
        }
    }

    private func filterMenu<T: Hashable>(_ title: String, selection: Binding<T>, all: [T], label: KeyPath<T, String>) -> some View {
        Menu {
            Picker(title, selection: selection) {
                ForEach(all, id: \.self) { Text($0[keyPath: label]).tag($0) }
            }
        } label: {
            HStack(spacing: 4) {
                Text(selection.wrappedValue[keyPath: label])
                Image(systemName: "chevron.down").font(.ui(size: 10, weight: .semibold))
            }
            .font(Typo.footnoteStrong).foregroundStyle(Theme.ink)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
        }
        .menuStyle(.button).buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    // MARK: Tabs

    @ViewBuilder private func discover(_ s: Sparks.State) -> some View {
        let have = live.library?.repos ?? []
        Section {
            if let searchError { Text(searchError).foregroundStyle(Theme.danger) }
            else if found == nil { ProgressView().frame(maxWidth: .infinity) }
            else if found?.isEmpty == true { Text("Nothing matches.").foregroundStyle(Theme.secondary) }
            ForEach(found ?? []) { row in
                Button { hubPick = row.id } label: {
                    HubRowView(row: row, fit: Sparks.fit(row.bytes, sparks: s.sparks), onDevice: have.contains(row.id.lowercased()),
                               job: Sparks.job(in: s.jobs, repo: row.id))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("hub.row.\(row.id)")
                .macCard()
            }
        } header: {
            Text("On Hugging Face")
        } footer: {
            Text("Read from Hugging Face by the server. Downloads run on the Sparks at their 80 MB/s cap.")
        }
    }

    @ViewBuilder private func device(_ s: Sparks.State) -> some View {
        let nodes = s.sparks.map(\.name)
        Section {
            if let lib = live.library {
                let models = Sparks.device(lib, query: query, where: place, sort: deviceSort, nodes: nodes)
                if models.isEmpty { Text("Nothing matches.").foregroundStyle(Theme.secondary) }
                ForEach(models) { m in
                    Button { devicePick = m.id } label: {
                        DeviceRowView(model: m, nodes: nodes, job: Sparks.job(in: s.jobs, repo: m.repo, model: m.id))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("device.row.\(m.id)")
                    .macCard()
                }
            } else if let e = live.libraryError {
                Text(e).foregroundStyle(Theme.danger)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        } header: {
            Text(live.library?.head(nodes: nodes) ?? "On the Sparks")
        } footer: {
            Text("Delete is always yours to press: Vertex never deletes on its own.")
        }
    }

    @ViewBuilder private func sparksAndActivity(_ s: Sparks.State) -> some View {
        #if os(macOS)
        ForEach(s.sparks) { spark in card(spark, controls: s.controls).macCard() }
        if !s.jobs.isEmpty {
            Text("Activity").macSectionTitle()
            ForEach(s.jobs) { job in jobRow(job, controls: s.controls).macCard() }
        }
        Text("Recipes").macSectionTitle()
        #else
        Section { ForEach(s.sparks) { spark in card(spark, controls: s.controls) } }
        if !s.jobs.isEmpty {
            Section("Activity") { ForEach(s.jobs) { job in jobRow(job, controls: s.controls) } }
        }
        #endif
        if let d = dgx {
            fullRecipes(d)
        } else {
            if DGXConsole.isAvailable { Section {
                Button { showDGXSignIn = true } label: {
                    Label("Sign in to DGX for full details", systemImage: "person.badge.key")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .accessibilityIdentifier("sparks.dgxSignIn")
            } footer: {
                Text("Benchmarks, notes, ports and editing come from \(DGXConsole.host) itself.")
            } }
            Section {
                let recipes = s.presets.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) }
                if recipes.isEmpty { Text("No recipe matches.").foregroundStyle(Theme.secondary) }
                ForEach(recipes) { p in recipeRow(p, state: s, controls: s.controls).macCard() }
            } header: {
                #if os(iOS)
                Text("Recipes")
                #endif
            } footer: {
                Text("Launches set up and benchmarked on the console. Start is offered once the weights are on every Spark the recipe needs. Editing recipes stays on the console.")
            }
        }
    }

    struct SwitchTarget: Identifiable { var node: String; var id: String { node } }
    struct EditTarget: Identifiable { var draft: DGXConsole.Draft; var id: String { draft.title + draft.original } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { state = Demo.sparks; dgx = dgxSignedIn ? (dgx ?? Demo.dgx) : nil; return }
        #endif
        do { state = try await Sparks.state(store.rpc); error = nil }
        catch let e { if state == nil { error = e.localizedDescription } }
        await loadDGX()
    }

    private func loadLibrary(fresh: Bool) async {
        #if DEBUG
        if Demo.isOn { live.library = Demo.library; return }
        #endif
        do { live.library = try await Sparks.library(store.rpc, fresh: fresh); live.libraryError = nil }
        catch let e { if live.library == nil { live.libraryError = e.localizedDescription } }
    }

    private func search() async {
        #if DEBUG
        if Demo.isOn { found = Demo.hubRows(query); return }
        #endif
        do {
            found = try await Sparks.search(store.rpc, query: query.trimmingCharacters(in: .whitespaces), sort: hubSort, task: hubTask)
            searchError = nil
        } catch is CancellationError {
        } catch let e {
            if (e as? URLError)?.code == .cancelled { return }
            searchError = e.localizedDescription
        }
    }

    private func loadDGX() async {
        guard dgxSignedIn else { dgx = nil; return }
        do { dgx = try await dgxClient.state() }
        catch DGXConsole.Failure.signInNeeded {
            // Access expired: back to the proxy view with the sign-in row.
            DGXCredentials.signOut()
            dgxSignedIn = DGXCredentials.isSignedIn
            dgx = nil
            if !dgxSignedIn { notice = nil; error = DGXConsole.Failure.signInNeeded.errorDescription }
        } catch {}
    }

    private func dgxRun(_ action: DGXConsole.Action, done: String?) async {
        #if DEBUG
        if Demo.isOn { notice = done; return }
        #endif
        do {
            try await dgxClient.act(action)
            notice = done
            error = nil
            await load()
        } catch let e {
            error = e.localizedDescription
            if case DGXConsole.Failure.signInNeeded = e { await loadDGX() }
        }
    }

    /// Save from the editor; the console's message on failure.
    private func save(_ d: DGXConsole.Draft) async -> String? {
        #if DEBUG
        if Demo.isOn { notice = "Recipe saved."; return nil }
        #endif
        do {
            try await dgxClient.act(.save(d))
            notice = "Recipe saved."
            await load()
            return nil
        } catch let e { return e.localizedDescription }
    }

    @ViewBuilder private func fullRecipes(_ d: DGXConsole.State) -> some View {
        let match = { (r: DGXConsole.Recipe) in query.isEmpty || r.label.localizedCaseInsensitiveContains(query) }
        Section {
            let recipes = d.visible.filter(match)
            if recipes.isEmpty { Text("No recipe matches.").foregroundStyle(Theme.secondary) }
            ForEach(recipes) { r in
                DGXRecipeRow(recipe: r, state: d,
                             start: { node in Task { await dgxRun(.start(r.id, node: node), done: "Started \(r.label).") } },
                             edit: { mode in editing = DGXConsole.Draft(r, mode: mode, state: d) },
                             remove: { removing = r })
            }
            Button { editing = DGXConsole.Draft(nil, mode: .new, state: d) } label: {
                Label("New recipe", systemImage: "plus").frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .accessibilityIdentifier("dgx.recipe.new")
        } footer: {
            Text("From \(DGXConsole.host). Start is offered once the weights are on every Spark the recipe needs.")
        }
        let hidden = d.hidden.filter(match)
        if !hidden.isEmpty {
            Section("Hidden recipes") {
                ForEach(hidden) { r in
                    HStack {
                        Text(r.label).foregroundStyle(Theme.secondary)
                        Spacer()
                        Button("Show") { Task { await dgxRun(.restore(r.id), done: "\(r.label) is back.") } }.buttonStyle(.borderless)
                    }
                }
            }
        }
    }

    private func run(_ action: Sparks.Action, done: String?) async {
        #if DEBUG
        if Demo.isOn { notice = done; return }
        #endif
        do {
            try await Sparks.act(store.rpc, action)
            notice = done
            error = nil
            await load()
            await loadLibrary(fresh: true)
        } catch let e { error = e.localizedDescription }
    }

    // MARK: Rows

    private func card(_ s: Sparks.Spark, controls: Bool) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                StatusDot(color: s.ok ? Theme.success : Theme.danger)
                Text(s.name).font(Typo.bodyStrong)
                if s.busy { DSBadge(text: "busy", tone: .warn) }
                Spacer(minLength: 0)
                if !s.routes.isEmpty {
                    Text("serves as " + s.routes.joined(separator: ", ")).font(Typo.caption).foregroundStyle(Theme.secondary)
                }
                #if os(macOS)
                sparkButtons(s, controls: controls)
                #endif
            }
            if let label = s.slotLabel {
                Text(label + (s.shared ? " · both Sparks" : "")).font(Typo.callout).lineLimit(2)
            }
            if let model = s.model {
                Text(model + (s.context.map { " · \($0 / 1024)K context" } ?? ""))
                    .font(.scaled(size: 13, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
            }
            if let l = s.loadingLabel {
                VStack(alignment: .leading, spacing: 2) {
                    Text(l).font(Typo.footnote).foregroundStyle(Theme.secondary)
                    if let p = s.loadingProgress { ProgressView(value: p) }
                }
            }
            #if os(macOS)
            // A compact grid of label/value pairs.
            Grid(alignment: .leading, horizontalSpacing: 28, verticalSpacing: 8) {
                GridRow {
                    macMetric("Output", s.genRate.map { "\(Int($0)) tok/s" })
                    macMetric("Prompt", s.promptRate.map { "\(Int($0)) tok/s" })
                    macMetric("Requests", s.model == nil ? nil : "\(s.running) · \(s.waiting) queued")
                }
                GridRow {
                    macMetric("Memory", s.memory)
                    macMetric("GPU", s.gpuUtil.map { "\(Int($0))%" + (s.gpuTemp.map { " · \(Int($0))°C" } ?? "") })
                    macMetric("Power", s.gpuPower.map { "\(Int($0)) W" })
                }
            }
            .padding(.top, 4)
            #else
            HStack(spacing: Space.l) {
                metric("Output", s.genRate.map { "\(Int($0)) tok/s" })
                metric("Prompt", s.promptRate.map { "\(Int($0)) tok/s" })
                metric("Requests", s.model == nil ? nil : "\(s.running) · \(s.waiting) queued")
            }
            HStack(spacing: Space.l) {
                metric("Memory", s.memory)
                metric("GPU", s.gpuUtil.map { "\(Int($0))%" + (s.gpuTemp.map { " · \(Int($0))°C" } ?? "") })
                metric("Power", s.gpuPower.map { "\(Int($0)) W" })
            }
            sparkButtons(s, controls: controls)
            #endif
        }
        .padding(.vertical, Space.xs)
    }

    /// Switch model and Stop: a row under the card on the phone, the card's top right on the Mac.
    private func sparkButtons(_ s: Sparks.Spark, controls: Bool) -> some View {
        HStack(spacing: Space.s) {
            Button("Switch model") { switching = s.name }
                #if os(macOS)
                .buttonStyle(.ds(.outline))
                #else
                .buttonStyle(.ds(.primary))
                #endif
                .disabled(!controls || !s.ok || s.busy)
                .accessibilityIdentifier("sparks.switch.\(s.name)")
            if s.slotLabel != nil {
                Button("Stop", role: .destructive) { stopping = s }
                    #if os(macOS)
                    .buttonStyle(.borderless).foregroundStyle(Theme.danger)
                    #else
                    .buttonStyle(.ds(.secondary))
                    #endif
                    .disabled(!controls || s.busy)
            }
        }
    }

    private func macMetric(_ title: String, _ value: String?) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.ui(size: 11)).foregroundStyle(Theme.tertiary)
            Text(value ?? "-").font(.ui(size: 13, weight: .medium)).monospacedDigit()
        }
    }

    @ViewBuilder private func metric(_ title: String, _ value: String?) -> some View {
        if let value {
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(Typo.caption).foregroundStyle(Theme.tertiary)
                Text(value).font(Typo.footnoteStrong).monospacedDigit()
            }
        }
    }

    private func jobRow(_ j: Sparks.Job, controls: Bool) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack {
                Text(j.title).font(Typo.bodyStrong).lineLimit(2)
                Spacer(minLength: Space.s)
                DSBadge(text: j.state, tone: j.isRunning ? .info : j.state == "failed" ? .danger : .neutral)
            }
            if !j.detail.isEmpty { Text(j.detail).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
            if let p = j.progress, j.isRunning { ProgressView(value: min(max(p, 0), 1)) }
            HStack(spacing: Space.l) {
                Button("Log") { logJob = j }.buttonStyle(.borderless)
                if j.isRunning && j.cancellable {
                    Button("Cancel", role: .destructive) { Task { await run(.cancel(job: j.id), done: nil) } }.buttonStyle(.borderless).disabled(!controls)
                } else if !j.isRunning {
                    Button("Dismiss") { Task { await run(.dismiss(job: j.id), done: nil) } }.buttonStyle(.borderless).disabled(!controls)
                }
            }
            .font(Typo.calloutStrong)
        }
        .padding(.vertical, 2)
    }

    private func recipeRow(_ p: Sparks.Preset, state s: Sparks.State, controls: Bool) -> some View {
        let st = Sparks.status(of: p, in: s)
        return VStack(alignment: .leading, spacing: Space.s) {
            Text(p.label).font(Typo.bodyStrong).lineLimit(2)
            if !p.tags.isEmpty {
                HStack(spacing: 6) { ForEach(p.tags.prefix(4), id: \.self) { tag in DSBadge(text: Self.tagName(tag), tone: tag == "redteam" ? .danger : .neutral) } }
            }
            Text(p.summary).font(Typo.footnote).foregroundStyle(Theme.secondary)
            // The console's status line: serving, starting, ready, or weights missing.
            HStack(spacing: 6) {
                StatusDot(color: !st.serving.isEmpty || st.starting ? Theme.success : p.available ? Theme.brand : Theme.warn)
                Text(!st.serving.isEmpty ? "Serving now on \(st.serving.joined(separator: " + "))"
                     : st.starting ? "Starting" : p.available ? "Ready" : "Weights not on every Spark yet")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            // Start, per Spark it can run on (one Start for a two-Spark recipe), as on the web.
            if st.serving.isEmpty { HStack(spacing: Space.s) {
                if p.both {
                    startButton(p, node: nil, title: "Start", controls: controls)
                } else {
                    ForEach(p.runsOn, id: \.self) { node in
                        startButton(p, node: node, title: p.runsOn.count > 1 ? "Start on \(node)" : "Start", controls: controls)
                    }
                }
            } }
        }
        .padding(.vertical, 2)
        .accessibilityIdentifier("sparks.recipe.\(p.id)")
    }

    /// The console's tag names.
    static func tagName(_ tag: String) -> String {
        switch tag {
        case "redteam": "Red teaming"
        case "vision": "Vision"
        default: tag
        }
    }

    private func startButton(_ p: Sparks.Preset, node: String?, title: String, controls: Bool) -> some View {
        Button(title) { Task { await run(.preset(p.id, node: node, route: nil), done: "Started \(p.label).") } }
            .font(Typo.calloutStrong)
            .padding(.horizontal, Space.m).frame(minHeight: 36)
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
            .buttonStyle(.borderless)
            .disabled(!controls || !p.available)
    }
}

/// Switch model on one Spark: its recipes or a model on disk, and the route it answers on.
struct SwitchModelSheet: View {
    var node: String
    var state: Sparks.State
    var start: (Sparks.Action, String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var tab = "recipes"
    @State private var query = ""
    @State private var route = ""

    var body: some View {
        NavigationStack {
            List {
                Group {
                    if !state.routeNames.isEmpty {
                        Picker("Route", selection: $route) {
                            Text("Default").tag("")
                            ForEach(state.routeNames, id: \.self) { Text($0).tag($0) }
                        }
                    }
                    if tab == "recipes" {
                        let list = state.presets.filter { $0.runsOn.contains(node) && (query.isEmpty || $0.label.localizedCaseInsensitiveContains(query)) }
                        if list.isEmpty { Text("Nothing matches.").foregroundStyle(Theme.secondary) }
                        ForEach(list) { p in
                            Button { pick(.preset(p.id, node: p.both ? nil : node, route: route.isEmpty ? nil : route), p.label) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(p.label).font(Typo.bodyStrong)
                                    Text([p.both ? "both Sparks" : node, p.route.map { "serves as \($0)" }].compactMap { $0 }.joined(separator: " · "))
                                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                                }
                            }
                            .foregroundStyle(Theme.ink).disabled(!p.available)
                        }
                    } else {
                        let list = state.models.filter { $0.on.contains(node) && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query)) }
                        if list.isEmpty { Text("Nothing matches.").foregroundStyle(Theme.secondary) }
                        ForEach(list) { m in
                            Button { pick(.launch(model: m.id, node: node, route: route.isEmpty ? nil : route), m.name) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.name).font(Typo.bodyStrong)
                                    if let q = m.quant { Text(q).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                                }
                            }
                            .foregroundStyle(Theme.ink)
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .safeAreaInset(edge: .top) {
                Segmented(options: [("recipes", "Recipes"), ("models", "Models on disk")], selection: $tab)
                    .padding(.horizontal, Space.l).padding(.vertical, Space.s).background(Theme.groupedBg)
            }
            .searchable(text: $query, prompt: "Search recipes and models")
            .navigationTitle("Switch model on \(node)").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func pick(_ a: Sparks.Action, _ title: String) { start(a, title); dismiss() }
}

struct JobLogSheet: View {
    var job: Sparks.Job
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var lines: [String] = []

    var body: some View {
        #if os(macOS)
        MacViewerSheet(title: "Log: \(job.title)", close: { dismiss() }) {
            Text(lines.isEmpty ? "No log yet." : lines.joined(separator: "\n"))
        }
        .task { await follow() }
        #else
        phoneBody
        #endif
    }

    private func follow() async {
        while !Task.isCancelled {
            if !Demo.isOn, let l = try? await Sparks.log(store.rpc, job: job.id) { lines = l }
            if !job.isRunning { break }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    private var phoneBody: some View {
        NavigationStack {
            ScrollView {
                Text(lines.isEmpty ? "No log yet." : lines.joined(separator: "\n"))
                    .font(.scaled(size: 12, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(Space.l)
            }
            .background(Theme.bg)
            .navigationTitle("Log: \(job.title)").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
            .task {
                while !Task.isCancelled {
                    if !Demo.isOn, let l = try? await Sparks.log(store.rpc, job: job.id) { lines = l }
                    if !job.isRunning { break }
                    try? await Task.sleep(for: .seconds(3))
                }
            }
        }
    }
}
