import SwiftUI
import UniformTypeIdentifiers

/// The native Data editor (ArtifactKinds.swift), as Claude's Data: a dashboard of KPI tiles,
/// Swift Charts (bar, line, area, pie, scatter), tables and text, computed by the server
/// (artifacts/kinds/data.js) from the dashboard's datasets. The person filters with the chips,
/// edits a widget in a sheet, adds or replaces data (CSV pasted or picked), comments on a widget
/// (@Vertex calls the agent), asks the agent in the inline Ask bar (with its Working pill), and
/// goes back to an earlier version. A new one starts with two steps, as Claude's: where the
/// numbers come from (a connector, through Ask, or a file), then the format (dashboard, visual
/// analysis, scrollyteller, visual short); the three story formats are drawn natively. Reads the
/// dashboard again every 2.5 s, like the web editor, so the agent's edits show live.
/// Every number says where it comes from (Artifacts 1.1.0): a line under each card (its dataset,
/// how fresh) opens Sources, where live connector sources refresh (on open and on demand) once
/// the person allowed the connector; KPIs show their change and target, text holds live numbers
/// ({{w1}}), datasets get calculated columns, and the dashboard exports as CSV, Excel, a web page
/// or JSON.
struct DataEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var state = DataDashState()
    @State private var loaded = false
    @State private var error: String?
    @State private var tab = "dash"
    @State private var saving = ""
    @State private var editing: DataDashWidget?
    @State private var showComments = false
    @State private var commentWidget: String?
    @State private var asking = false
    @State private var askWidget: String?
    @State private var askPlaceholder = "Describe a change"
    @State private var importingSource = false
    @State private var sourceBusy = false
    @State private var activeStep: String?
    @State private var addingData = false
    @State private var shownDataset: String?
    @State private var preview: DataDashState?
    @State private var previewNumber: Int?
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var busy = 0
    @State private var waiting = false
    @State private var showSources = false
    @State private var focusDataset: String?
    @State private var focusWidget: String?
    /// The dataset being refreshed, or "all".
    @State private var refreshing: String?
    /// The refresh notice the person closed (Not now).
    @State private var dismissedNotice = ""
    @State private var autoRefreshed = false
    @State private var exported: ExportedFile?
    @State private var addingCalc = false
    @State private var editingSummary = false
    @State private var summaryDraft = ""

    private var shown: DataDashState { preview ?? state }
    private var canEdit: Bool { preview == nil }

    var body: some View {
        Group {
            if embedded {
                VStack(spacing: 0) {
                    embeddedBar
                    Divider()
                    content
                }
            } else {
                NavigationStack {
                    content
                        .navigationTitle(state.info?.title ?? artifact.title)
                        #if os(iOS)
                        .navigationBarTitleDisplayMode(.inline)
                        #endif
                        .toolbar { toolbar }
                }
            }
        }
        .background(Theme.bg)
        .task(id: artifact.id) { await run() }
        .sheet(item: $editing) { w in
            DataWidgetSheet(widget: w, state: state) { next in
                editing = nil
                Task { await send([next.updateOp()]) }
            } cancel: { editing = nil }
            #if os(macOS)
            .frame(minWidth: 460, minHeight: 560)
            #endif
        }
        .sheet(isPresented: $showComments) {
            DataCommentsSheet(state: state, widgetId: commentWidget, act: { input in await comment(input) }, done: { showComments = false; commentWidget = nil })
            #if os(macOS)
            .frame(minWidth: 440, minHeight: 520)
            #endif
        }
        .sheet(isPresented: $addingData) {
            DataAddSheet(datasets: state.datasets, selected: shownDataset) { op in
                addingData = false
                Task { await addData(op) }
            } cancel: { addingData = false }
            #if os(macOS)
            .frame(minWidth: 480, minHeight: 520)
            #endif
        }
        .sheet(isPresented: $showSources) {
            DataSourcesSheet(state: shown, runs: state.refreshes, focusDataset: focusDataset, focusWidget: focusWidget,
                             canEdit: canEdit, refreshing: refreshing,
                             refresh: { id in Task { await refresh(dataset: id) } },
                             allow: { connector, id in Task { await allow(connector, dataset: id) } },
                             download: { id in Task { await export("csv", dataset: shown.dataset(id)) } },
                             seeRows: { id in showSources = false; shownDataset = id; tab = "data" },
                             done: { showSources = false })
            #if os(macOS)
            .frame(minWidth: 460, minHeight: 540)
            #endif
        }
        .sheet(isPresented: $addingCalc) {
            DataCalcSheet(dataset: state.dataset(shownDataset ?? "") ?? state.datasets.first) { name, expr in
                await addCalc(name: name, expr: expr)
            } done: { addingCalc = false }
            #if os(macOS)
            .frame(minWidth: 440, minHeight: 360)
            #endif
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url])
                #if os(iOS)
                .presentationDetents([.medium, .large])
                #endif
        }
        .fileImporter(isPresented: $importingSource, allowedContentTypes: sourceTypes) { result in
            if case .success(let url) = result { Task { await importSource(url) } }
        }
        .alert("Summary", isPresented: $editingSummary) {
            TextField("One sentence on what the numbers say", text: $summaryDraft)
            Button("Save") {
                let t = summaryDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                if t != state.summary { Task { await send([["op": "set_summary", "text": .string(t)]]) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Shown under the title. {{widget-id}} puts a live number in.")
        }
        .alert("Rename", isPresented: $renaming) {
            TextField("Name", text: $newTitle)
            Button("Rename") { let t = newTitle.trimmingCharacters(in: .whitespaces); if !t.isEmpty { Task { await send([], title: t) } } }
            Button("Cancel", role: .cancel) {}
        }
        .accessibilityIdentifier("data.editor")
    }

    // MARK: Chrome

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if !embedded {
            ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
        }
        ToolbarItem(placement: .primaryAction) { menu }
    }

    private var embeddedBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "chart.bar.xaxis").foregroundStyle(ArtifactKinds.tint("data"))
            Text(state.info?.title ?? artifact.title).font(.subheadline.weight(.semibold)).lineLimit(1)
            Spacer()
            if !saving.isEmpty { Text(saving).font(.caption).foregroundStyle(Theme.tertiary) }
            menu
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private var menu: some View {
        Menu {
            if canEdit {
                Menu("Add widget") {
                    Button("Chart") { Task { await addWidget("bar") } }
                    Button("KPI") { Task { await addWidget("kpi") } }
                    Button("Table") { Task { await addWidget("table") } }
                    Button("Text") { Task { await addWidget("text") } }
                }
                Button { addingData = true } label: { Label("Add data", systemImage: "tablecells.badge.ellipsis") }
                Button { openAsk(widget: nil) } label: { Label("Ask the agent", systemImage: "sparkles") }
                Button { summaryDraft = state.summary; editingSummary = true } label: { Label("Summary", systemImage: "text.quote") }
                Button { commentWidget = nil; showComments = true } label: { Label("Comments (\(state.threads.filter { !$0.resolved }.count))", systemImage: "text.bubble") }
                Button { newTitle = state.info?.title ?? artifact.title; renaming = true } label: { Label("Rename", systemImage: "pencil") }
            }
            if !shown.datasets.isEmpty {
                Button { openSources(dataset: nil, widget: nil) } label: { Label("Sources", systemImage: "info.circle") }
            }
            Menu {
                ForEach(shown.datasets) { d in
                    Button("CSV: \(d.name)") { Task { await export("csv", dataset: d) } }
                }
                if !shown.datasets.isEmpty {
                    Button("Excel workbook") { Task { await export("xlsx") } }
                }
                Button("Web page (.html)") { Task { await export("html") } }
                Button("Dashboard data (.json)") { Task { await export("json") } }
            } label: {
                Label("Export", systemImage: "square.and.arrow.up")
            }
            if let info = state.info {
                Menu("Version history") {
                    ForEach(Array(info.versions.reversed())) { v in
                        Button("Version \(v.number)\(v.number == info.version ? " (current)" : "")\(v.label.isEmpty ? "" : " \u{00B7} " + v.label)") {
                            Task { await showVersion(v.number) }
                        }
                    }
                }
            }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .accessibilityIdentifier("data.menu")
    }

    @ViewBuilder private var content: some View {
        if let error, !loaded {
            EmptyState("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if !loaded {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Picker("View", selection: $tab) {
                        Text("Dashboard").tag("dash")
                        Text("Data (\(shown.datasets.count))").tag("data")
                    }
                    .pickerStyle(.segmented)
                    if !shown.datasets.isEmpty { sourcesButton }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                if let previewNumber {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Version \(previewNumber)").font(.subheadline.weight(.semibold))
                            Text("An earlier version. Restoring it makes it the newest; nothing is lost.").font(.caption).foregroundStyle(Theme.tertiary)
                        }
                        Spacer()
                        Button("Back") { preview = nil; self.previewNumber = nil }
                        Button("Restore") { Task { await restore() } }.buttonStyle(.borderedProminent)
                    }
                    .padding(10)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 10))
                    .padding(.horizontal, 12)
                }
                if let error {
                    HStack {
                        Text(error).font(.caption).foregroundStyle(Theme.danger)
                        Spacer()
                        Button("Dismiss") { self.error = nil }.font(.caption)
                    }
                    .padding(.horizontal, 12)
                }
                refreshNotice
                if tab == "dash" { dashboard } else { dataTab }
                if asking {
                    ArtifactAskBar(artifactId: artifact.id, placeholder: askPlaceholder,
                                   onAsk: { text in try await ask(text) }, onClose: { asking = false; askWidget = nil })
                        .padding(.horizontal, 12).padding(.vertical, 6)
                }
                if canEdit {
                    Divider()
                    bottomBar
                }
            }
            .background(Theme.sunken)
            .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: artifact.id).padding(.top, 52) }
        }
    }

    /// "Sources 2", with a red dot when a source is stale or its refresh failed.
    private var sourcesButton: some View {
        let problems = shown.sourceProblems()
        return Button { openSources(dataset: nil, widget: nil) } label: {
            HStack(spacing: 4) {
                Text("Sources \(shown.datasets.count)")
                if problems > 0 {
                    Circle().fill(Theme.danger).frame(width: 7, height: 7)
                        .accessibilityLabel("\(problems) to check")
                }
            }
            .font(.caption)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(showSources ? Theme.accentTint : Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(showSources ? Theme.brand : Theme.hairline))
        }
        .buttonStyle(.plain)
        .fixedSize()
        .help("Where the numbers come from")
        .accessibilityIdentifier("data.sources")
    }

    private func openSources(dataset: String?, widget: String?) {
        focusDataset = dataset
        focusWidget = widget
        showSources = true
    }

    /// A live source that could not refresh: Allow and refresh when the person has not allowed its
    /// connector for this dashboard yet, else what failed.
    @ViewBuilder private var refreshNotice: some View {
        let failed = canEdit ? state.failedRuns : []
        let key = failed.map { $0.set.id + $0.run.atText }.joined(separator: ",")
        if !failed.isEmpty && dismissedNotice != key {
            let pending = failed.first { $0.run.needsApproval }
            VStack(alignment: .leading, spacing: 8) {
                if let pending {
                    let connector = pending.run.connector.isEmpty ? (pending.set.source?.connector ?? "") : pending.run.connector
                    Text("\(pending.set.name) reads live from \(ArtifactConnectorBridge.label(connector))").font(.subheadline.weight(.semibold))
                    Text("Allow this dashboard to read it with your access; the numbers shown are from \(pending.set.updatedAt.map { DataDashFormat.ago($0) } ?? "the last save").")
                        .font(.caption).foregroundStyle(Theme.secondary)
                } else {
                    Text("Could not refresh " + failed.map { $0.set.name }.joined(separator: ", ")).font(.subheadline.weight(.semibold))
                    Text(failed[0].run.message).font(.caption).foregroundStyle(Theme.secondary)
                }
                HStack(spacing: 8) {
                    Spacer()
                    if let pending {
                        let connector = pending.run.connector.isEmpty ? (pending.set.source?.connector ?? "") : pending.run.connector
                        Button("Allow and refresh") { Task { await allow(connector, dataset: nil) } }
                            .buttonStyle(.borderedProminent).tint(Theme.accent)
                            .disabled(refreshing != nil)
                            .accessibilityIdentifier("data.notice.allow")
                    } else {
                        Button("Sources") { openSources(dataset: failed[0].set.id, widget: nil) }.buttonStyle(.bordered)
                    }
                    Button("Not now") { dismissedNotice = key }.buttonStyle(.bordered)
                }
                .font(.caption)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline))
            .shadow(color: .black.opacity(0.08), radius: 10, y: 4)
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
            .accessibilityIdentifier("data.refresh.notice")
        }
    }

    /// The sentence under the title, with its live numbers; a tap edits it.
    @ViewBuilder private var summaryLine: some View {
        if !shown.summary.isEmpty {
            Button {
                if canEdit { summaryDraft = state.summary; editingSummary = true }
            } label: {
                DataDashText(text: DataDashLive.fill(shown.summary, results: shown.results), size: .body)
                    .foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.leading)
            }
            .buttonStyle(.plain)
            .frame(maxWidth: 900, alignment: .leading)
            .accessibilityIdentifier("data.summary")
        } else if canEdit && !shown.widgets.isEmpty {
            Button { summaryDraft = ""; editingSummary = true } label: {
                Text("Add a one-sentence summary").font(.caption).foregroundStyle(Theme.tertiary)
            }
            .buttonStyle(.plain)
        }
    }

    /// Add a widget, add data, comment, Ask.
    private var bottomBar: some View {
        HStack(spacing: 18) {
            Menu {
                Button("Chart") { Task { await addWidget("bar") } }
                Button("KPI") { Task { await addWidget("kpi") } }
                Button("Table") { Task { await addWidget("table") } }
                Button("Text") { Task { await addWidget("text") } }
            } label: { Image(systemName: "square.grid.2x2") }
                .accessibilityLabel("Add widget")
            Button { addingData = true } label: { Image(systemName: "tablecells.badge.ellipsis") }
                .accessibilityLabel("Add data")
            Button { importingSource = true } label: { Image(systemName: "square.and.arrow.down") }
                .accessibilityLabel("Import a file")
            Spacer()
            Button { commentWidget = nil; showComments = true } label: {
                Image(systemName: state.threads.contains { !$0.resolved } ? "text.bubble.fill" : "text.bubble")
            }
            .accessibilityLabel("Comment")
            ArtifactAskButton(action: { if asking { asking = false } else { openAsk(widget: nil) } })
        }
        .buttonStyle(.borderless)
        .font(.system(size: 17))
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(.bar)
    }

    private func openAsk(widget: String?, placeholder: String? = nil) {
        askWidget = widget
        if let placeholder {
            askPlaceholder = placeholder
        } else if let widget, let title = shown.results[widget]?["title"]?.string {
            askPlaceholder = "Describe a change to \"\(title)\""
        } else {
            askPlaceholder = "Describe a change"
        }
        asking = true
    }

    private var sourceTypes: [UTType] {
        [UTType.commaSeparatedText, UTType.tabSeparatedText, UTType(filenameExtension: "xlsx"), UTType.plainText].compactMap { $0 }
    }

    // MARK: Empty: the two steps

    /// Step one: where the numbers come from.
    private var sourceStep: some View {
        VStack(spacing: 16) {
            Text("Where do your numbers come from?").font(.title3.weight(.semibold))
            HStack(spacing: 12) {
                choice("Use a connector", detail: "Ask the agent to pull them from a connected app.", symbol: "point.3.connected.trianglepath.dotted") {
                    openAsk(widget: nil, placeholder: "Which connector, and which numbers? For example: monthly signups from my analytics")
                }
                choice("Import a file", detail: "A CSV or an Excel file.", symbol: "doc.badge.plus") {
                    importingSource = true
                }
            }
            if sourceBusy { ProgressView() }
            ArtifactTipStage(type: "data")
        }
        .frame(maxWidth: 620)
        .frame(maxWidth: .infinity)
        .padding(.top, 24)
    }

    /// Step two: the format.
    private var formatStep: some View {
        VStack(spacing: 16) {
            Text("Nothing here yet. Choose a format").font(.title3.weight(.semibold))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
                choice("Dashboard", detail: "KPIs, charts and tables.", symbol: "square.grid.2x2") { Task { await setFormat("dashboard") } }
                choice("Visual analysis", detail: "Sections of text with charts.", symbol: "doc.richtext") { Task { await setFormat("analysis") } }
                choice("Scrollyteller", detail: "A story told step by step.", symbol: "text.line.first.and.arrowtriangle.forward") { Task { await setFormat("scrolly") } }
                choice("Visual short", detail: "One chart, one takeaway.", symbol: "chart.bar.xaxis") { Task { await setFormat("short") } }
            }
        }
        .frame(maxWidth: 620)
        .frame(maxWidth: .infinity)
        .padding(.top, 24)
    }

    private func choice(_ title: String, detail: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                Image(systemName: symbol).font(.title3).foregroundStyle(ArtifactKinds.tint("data"))
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                Text(detail).font(.caption).foregroundStyle(Theme.secondary).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
            .padding(12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline))
        }
        .buttonStyle(.plain)
        .disabled(!canEdit || sourceBusy)
    }

    // MARK: The story formats

    /// A widget's chart (or KPI, table, text) at a fixed height, for the story formats.
    @ViewBuilder private func storyWidget(_ widgetId: String, height: CGFloat) -> some View {
        if let w = shown.widget(widgetId) {
            let r: JSONValue = shown.results[w.id] ?? .null
            VStack(alignment: .leading, spacing: 8) {
                Text(r["title"]?.string ?? w.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                widgetBody(w, r).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                cardFooter(w, r)
            }
            .padding(12)
            .frame(height: height + footerHeight(w))
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline))
            .contextMenu { if canEdit { widgetActions(w) } }
        }
    }

    /// Visual analysis: sections of text, each with its chart.
    private var analysis: some View {
        VStack(alignment: .leading, spacing: 28) {
            ForEach(shown.sections) { sec in
                VStack(alignment: .leading, spacing: 10) {
                    if !sec.title.isEmpty { Text(sec.title).font(.title3.weight(.semibold)) }
                    if !sec.text.isEmpty { DataDashText(text: DataDashLive.fill(sec.text, results: shown.results)) }
                    ForEach(sec.widgetIds, id: \.self) { wid in storyWidget(wid, height: 300) }
                }
            }
        }
        .frame(maxWidth: 760, alignment: .leading)
        .frame(maxWidth: .infinity)
    }

    /// Scrollyteller: the steps scroll, the active step's chart stays (on top on iPhone, beside on
    /// iPad and Mac). A tap, or a step coming into view, makes it the active one.
    private func scrolly(width: CGFloat) -> some View {
        let active = shown.steps.first { $0.id == activeStep } ?? shown.steps.first
        let chart = storyWidget(active?.widgetId ?? "", height: width > 700 ? 380 : 240)
            .animation(.easeInOut(duration: 0.25), value: active?.id)
        let list = VStack(alignment: .leading, spacing: 14) {
            ForEach(shown.steps) { step in
                let on = step.id == active?.id
                DataDashText(text: DataDashLive.fill(step.text, results: shown.results))
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? Theme.brand : Theme.hairline, lineWidth: on ? 2 : 1))
                    .opacity(on ? 1 : 0.7)
                    .contentShape(Rectangle())
                    .onTapGesture { activeStep = step.id }
                    .onAppear { activeStep = step.id }
            }
        }
        return Group {
            if width > 700 {
                HStack(alignment: .top, spacing: 16) {
                    ScrollView { list.padding(12) }
                    chart.frame(maxWidth: .infinity).padding(12)
                }
            } else {
                VStack(spacing: 0) {
                    chart.padding(12)
                    ScrollView { list.padding(12) }
                }
            }
        }
    }

    /// Visual short: one chart, its headline above and its takeaway below.
    private var shortView: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let sh = shown.short {
                if !sh.headline.isEmpty { Text(DataDashText.attributed(DataDashLive.fill(sh.headline, results: shown.results))).font(.title2.weight(.bold)) }
                storyWidget(sh.widgetId, height: 360)
                if !sh.takeaway.isEmpty { Text(DataDashText.attributed(DataDashLive.fill(sh.takeaway, results: shown.results))).font(.callout).foregroundStyle(Theme.secondary) }
            }
        }
        .frame(maxWidth: 680, alignment: .leading)
        .frame(maxWidth: .infinity)
    }

    // MARK: Dashboard

    @ViewBuilder private var dashboard: some View {
        if shown.layout == "scrolly" && !shown.steps.isEmpty {
            GeometryReader { geo in scrolly(width: geo.size.width) }
        } else {
            board
        }
    }

    private var board: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !(shown.datasets.isEmpty && shown.isBlank) { summaryLine }
                    chips
                    if shown.datasets.isEmpty && shown.isBlank {
                        sourceStep
                    } else if shown.isBlank && shown.layout == nil {
                        formatStep
                    } else if shown.layout == "analysis" && !shown.sections.isEmpty {
                        analysis
                    } else if shown.layout == "short" && shown.short != nil {
                        shortView
                    } else if shown.layout != nil && shown.layout != "dashboard" && shown.isBlank {
                        EmptyState {
                            Label("Nothing here yet", systemImage: "text.below.photo")
                        } description: {
                            Text("Ask the agent to write it from your data.")
                        } actions: {
                            Button("Ask the agent") { openAsk(widget: nil) }
                        }
                    } else if shown.widgets.isEmpty {
                        EmptyState {
                            Label("No widgets yet", systemImage: "square.grid.2x2")
                        } description: {
                            Text("Add a chart, a KPI or a table.")
                        } actions: {
                            Button("Add a chart") { Task { await addWidget("bar") } }
                        }
                    } else {
                        grid(width: geo.size.width - 24)
                    }
                }
                .padding(12)
            }
        }
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(shown.chips) { chip in
                    Menu {
                        Button { setChip(chip, values: []) } label: {
                            if chip.values.isEmpty { Label("All", systemImage: "checkmark") } else { Text("All") }
                        }
                        ForEach(shown.values(dataset: chip.dataset, column: chip.column), id: \.self) { v in
                            Button {
                                setChip(chip, values: chip.values.contains(v) ? chip.values.filter { $0 != v } : chip.values + [v])
                            } label: {
                                if chip.values.contains(v) { Label(v, systemImage: "checkmark") } else { Text(v) }
                            }
                        }
                        Divider()
                        Button("Remove filter", role: .destructive) { Task { await send([["op": "set_filters", "filters": .array(shown.chips.filter { $0.id != chip.id }.map { $0.json })]]) } }
                    } label: {
                        HStack(spacing: 4) {
                            Text(chip.column).fontWeight(.semibold)
                            Text(chip.values.isEmpty ? "All" : (chip.values.count == 1 ? chip.values[0] : "\(chip.values.count) selected"))
                            Image(systemName: "chevron.down").font(.caption2)
                        }
                        .font(.caption)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().stroke(chip.values.isEmpty ? Theme.hairline : Theme.brand))
                    }
                    .disabled(!canEdit)
                }
                if canEdit && !shown.datasets.isEmpty {
                    Menu {
                        ForEach(shown.datasets) { ds in
                            Section(ds.name) {
                                ForEach(ds.columns.filter { $0.type != "number" }, id: \.name) { c in
                                    Button(c.name) {
                                        let next = shown.chips.map { $0.json } + [JSONValue.object(["dataset": .string(ds.id), "column": .string(c.name), "values": .array([])])]
                                        Task { await send([["op": "set_filters", "filters": .array(next)]]) }
                                    }
                                }
                            }
                        }
                    } label: {
                        Label("Filter", systemImage: "plus").font(.caption)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .overlay(Capsule().stroke(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [3])))
                    }
                }
            }
        }
    }

    private func setChip(_ chip: DataDashChip, values: [String]) {
        let next: [JSONValue] = shown.chips.map { c in
            var x = c
            if c.id == chip.id { x.values = values }
            return x.json
        }
        Task { await send([["op": "set_filters", "filters": .array(next)]]) }
    }

    /// The grid's columns at a width, as the web's container rules: four when wide, two up to
    /// 700 points (a KPI takes one, the rest two), one on a phone held narrow (under 340).
    static func gridColumns(width: CGFloat) -> Int { width > 700 ? 4 : width < 340 ? 1 : 2 }

    /// How many grid columns a widget takes at that many columns.
    static func span(_ w: DataDashWidget, columns: Int) -> Int {
        switch columns {
        case 1: return 1
        case 2: return w.kind == "kpi" ? 1 : 2
        default: return min(columns, w.w)
        }
    }

    /// The widgets in rows of four grid columns (two, or one, on a narrow screen), each as wide
    /// as its w. KPI tiles of a row share the height of the tallest.
    private func grid(width: CGFloat) -> some View {
        let cols = DataEditorView.gridColumns(width: width)
        let spacing: CGFloat = 12
        let unit = max(60, (width - spacing * CGFloat(cols - 1)) / CGFloat(cols))
        var rows: [[DataDashWidget]] = []
        var used = 0
        for w in shown.widgets {
            let span = DataEditorView.span(w, columns: cols)
            if used + span > cols || rows.isEmpty { rows.append([]); used = 0 }
            rows[rows.count - 1].append(w)
            used += span
        }
        return VStack(alignment: .leading, spacing: spacing) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                let kpiHeight = row.filter { $0.kind == "kpi" }.map { cardHeight($0, narrow: unit < 230) }.max() ?? 0
                HStack(alignment: .top, spacing: spacing) {
                    ForEach(row) { w in
                        let span = DataEditorView.span(w, columns: cols)
                        card(w, height: w.kind == "kpi" ? kpiHeight : cardHeight(w, narrow: unit < 230))
                            .frame(width: unit * CGFloat(span) + spacing * CGFloat(span - 1))
                    }
                }
            }
        }
    }

    /// The line under a card (its source) and its note, in points.
    private func footerHeight(_ w: DataDashWidget) -> CGFloat {
        guard w.kind != "text" else { return 0 }
        return 20 + (w.note.isEmpty ? 0 : 18)
    }

    /// A card's height: charts, tables and text by their h; a KPI by what it shows (the change,
    /// the target, the trend), so nothing is cut at phone width.
    private func cardHeight(_ w: DataDashWidget, narrow: Bool) -> CGFloat {
        guard w.kind == "kpi" else { return CGFloat(150 * w.h + 12 * (w.h - 1)) + footerHeight(w) }
        let r: JSONValue = shown.results[w.id] ?? .null
        var h: CGFloat = 112
        if r["change"]?.double != nil { h += narrow ? 36 : 20 }
        if r["target"]?.double != nil { h += 30 }
        if (r["spark"]?.array?.count ?? 0) > 1 { h += 36 }
        return max(h + footerHeight(w), w.h > 1 ? CGFloat(150 * w.h) : 0)
    }

    /// Under a card: its note, then where its numbers come from (dataset, freshness), which opens
    /// Sources on it.
    @ViewBuilder private func cardFooter(_ w: DataDashWidget, _ r: JSONValue) -> some View {
        if w.kind != "text" {
            if !w.note.isEmpty {
                Text(w.note).font(.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            if let ds = shown.dataset(r["src"]?.string ?? w.dataset) {
                let tag = ds.source?.kind == "sample" ? " (sample)" : ds.isLive ? " (live)" : ""
                let when = ds.updatedAt.map { " \u{00B7} " + DataDashFormat.ago($0) } ?? ""
                Button { openSources(dataset: ds.id, widget: w.id) } label: {
                    (Text(ds.name + tag + when).foregroundStyle(Theme.tertiary)
                        + Text(ds.isStale() ? " \u{00B7} stale" : "").foregroundStyle(Theme.danger))
                        .font(.caption2)
                        .lineLimit(1)
                }
                .buttonStyle(.plain)
                .help(r["how"]?.string ?? "Where this comes from")
                .accessibilityHint("Where this comes from")
                .accessibilityIdentifier("data.widget.source")
            }
        }
    }

    private func card(_ w: DataDashWidget, height: CGFloat) -> some View {
        let r: JSONValue = shown.results[w.id] ?? .null
        let open = state.threads.filter { !$0.resolved && $0.widgetId == w.id }.count
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(r["title"]?.string ?? w.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Spacer()
                if open > 0 {
                    Button { commentWidget = w.id; showComments = true } label: {
                        Label("\(open)", systemImage: "text.bubble.fill").font(.caption2)
                    }
                    .buttonStyle(.borderless)
                    .tint(.orange)
                }
                if canEdit { widgetMenu(w) }
            }
            widgetBody(w, r)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            cardFooter(w, r)
        }
        .padding(12)
        .frame(height: height)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline))
        .contextMenu { if canEdit { widgetActions(w) } }
        .accessibilityIdentifier("data.widget")
    }

    private func widgetMenu(_ w: DataDashWidget) -> some View {
        Menu { widgetActions(w) } label: {
            Image(systemName: "ellipsis").frame(width: 24, height: 20)
        }
        .menuStyle(.button)
        .buttonStyle(.borderless)
        .fixedSize()
    }

    @ViewBuilder private func widgetActions(_ w: DataDashWidget) -> some View {
        Button { editing = w } label: { Label("Edit", systemImage: "slider.horizontal.3") }
        Button { commentWidget = w.id; showComments = true } label: { Label("Comment", systemImage: "text.bubble") }
        Button { openAsk(widget: w.id) } label: { Label("Ask about it", systemImage: "sparkles") }
        if w.kind != "text" {
            Button { openSources(dataset: shown.results[w.id]?["src"]?.string ?? w.dataset, widget: w.id) } label: { Label("Where this comes from", systemImage: "info.circle") }
        }
        Button { move(w, by: -1) } label: { Label("Move earlier", systemImage: "arrow.left") }
        Button { move(w, by: 1) } label: { Label("Move later", systemImage: "arrow.right") }
        Button {
            var op: [String: JSONValue] = w.updateOp().object ?? [:]
            op["op"] = "add_widget"; op["widget"] = nil; op["after"] = .string(w.id)
            Task { await send([.object(op)]) }
        } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
        Button(role: .destructive) { Task { await send([["op": "delete_widget", "widget": .string(w.id)]]) } } label: { Label("Delete", systemImage: "trash") }
    }

    @ViewBuilder private func widgetBody(_ w: DataDashWidget, _ r: JSONValue) -> some View {
        if let message = r["error"]?.string {
            Text(message).font(.caption).foregroundStyle(Theme.danger)
        } else if r.isNull {
            Text("Computing\u{2026}").font(.caption).foregroundStyle(Theme.tertiary)
        } else if w.kind == "kpi" {
            DataDashKPI(result: r, latest: w.latest)
        } else if w.kind == "table" {
            DataDashTable(result: r, pageSize: w.h >= 3 ? 25 : 8)
        } else if w.kind == "text" {
            ScrollView { DataDashText(text: DataDashLive.fill(w.text, results: shown.results)) }
        } else {
            DataDashChart(kind: w.kind, result: r)
        }
    }

    private func move(_ w: DataDashWidget, by delta: Int) {
        guard let i = state.widgets.firstIndex(where: { $0.id == w.id }) else { return }
        let j = i + delta
        guard j >= 0, j < state.widgets.count else { return }
        Task { await send([["op": "move_widget", "widget": .string(w.id), "to": .number(Double(j))]]) }
    }

    // MARK: Data tab

    private var dataTab: some View {
        let ds = shown.dataset(shownDataset ?? "") ?? shown.datasets.first
        return VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(shown.datasets) { d in
                        Button { shownDataset = d.id } label: {
                            Text("\(d.name) \u{00B7} \(d.rows.count) rows").font(.caption)
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(d.id == ds?.id ? Theme.accentTint : Theme.surface, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    if canEdit {
                        Button { addingData = true } label: { Label("Add data", systemImage: "plus").font(.caption) }
                            .buttonStyle(.bordered)
                    }
                    if canEdit, let ds {
                        Button { shownDataset = ds.id; addingCalc = true } label: {
                            Label("Calculated column", systemImage: "function").font(.caption)
                        }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("data.calc.add")
                        Button(role: .destructive) { Task { await send([["op": "delete_dataset", "dataset": .string(ds.id)]]) } } label: {
                            Label("Delete", systemImage: "trash").font(.caption)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .padding(.horizontal, 12)
            }
            if let ds {
                datasetSource(ds)
                DataSetGrid(dataset: ds, calcs: shown.calcCells[ds.id], canEdit: canEdit) { column, type in
                    Task { await send([["op": "set_column_type", "dataset": .string(ds.id), "column": .string(column), "type": .string(type)]]) }
                } deleteCalc: { name in
                    Task { await send([["op": "delete_calc", "dataset": .string(ds.id), "name": .string(name)]]) }
                }
            } else {
                EmptyState("No data yet", systemImage: "tablecells", description: Text("Paste CSV text or pick a CSV file."))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// Under the dataset chips: its source badge and sentence, when it changed, Sources and CSV.
    private func datasetSource(_ ds: DataDashSet) -> some View {
        let badge = DataDashSource.badge(ds.source)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                DataSourceBadge(label: badge.label, tone: badge.tone)
                Text(DataDashSource.sentence(ds.source) + (ds.updatedAt.map { " Updated " + DataDashFormat.ago($0) + "." } ?? ""))
                    .font(.caption).foregroundStyle(Theme.tertiary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 12) {
                Button("Sources") { openSources(dataset: ds.id, widget: nil) }
                Button("Download CSV") { Task { await export("csv", dataset: ds) } }
            }
            .font(.caption)
            .buttonStyle(.borderless)
        }
        .padding(.horizontal, 12)
        .accessibilityIdentifier("data.dataset.source")
    }

    // MARK: Server

    private func run() async {
        await load()
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if Task.isCancelled { break }
            await poll()
        }
    }

    private func load() async {
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/data", query: ["id": artifact.id])
            state = DataDashState(v)
            loaded = true
            error = nil
            // Live sources read again when the dashboard opens (those not set to manual), once.
            if !autoRefreshed {
                autoRefreshed = true
                if !state.refreshOnOpen.isEmpty { Task { await refresh(dataset: nil, auto: true) } }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func poll() async {
        guard loaded, busy == 0, editing == nil, !state.stamp.isEmpty else { return }
        guard let v = try? await store.rpc.http("GET", "api/artifacts/data", query: ["id": artifact.id, "stamp": state.stamp]) else { return }
        if v["same"]?.bool == true || busy > 0 { return }
        state = DataDashState(v)
        if waiting { waiting = false }
    }

    private func post(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await store.rpc.http("POST", path, json: .object(body), headers: ["x-harness": "1"])
    }

    /// The person's edits (the agent's op names): the dashboard comes back with its results.
    @discardableResult
    private func send(_ ops: [JSONValue], title: String? = nil) async -> Bool {
        busy += 1
        saving = "Saving\u{2026}"
        defer { busy -= 1 }
        do {
            var body: [String: JSONValue] = ["id": .string(artifact.id), "ops": .array(ops)]
            if let title { body["title"] = .string(title) }
            let v = try await post("api/artifacts/data/ops", body)
            adopt(v)
            saving = "Saved"
            return true
        } catch {
            self.error = error.localizedDescription
            saving = ""
            return false
        }
    }

    /// A whole answer (ops, refresh) as the new state, keeping the comment threads and the chat.
    private func adopt(_ v: JSONValue) {
        let comments = state.threads
        var next = DataDashState(v)
        next.threads = comments
        next.sessionId = state.sessionId
        state = next
    }

    /// Reads live sources again through their connector with the person's access
    /// (POST api/artifacts/data/refresh): one dataset, or every live one. `auto`: on open, quietly.
    private func refresh(dataset: String?, auto: Bool = false) async {
        busy += 1
        refreshing = dataset ?? "all"
        if !auto { saving = "Refreshing\u{2026}" }
        defer { busy -= 1; refreshing = nil }
        do {
            var body: [String: JSONValue] = ["id": .string(artifact.id), "auto": .bool(auto)]
            if let dataset { body["dataset"] = .string(dataset) }
            let v = try await post("api/artifacts/data/refresh", body)
            adopt(v)
            dismissedNotice = ""
            let failed = (v["refreshed"]?.object ?? [:]).values.contains { $0["ok"]?.bool != true }
            if !auto { saving = failed ? "Refresh failed" : "Refreshed" }
        } catch {
            if !auto { self.error = error.localizedDescription }
            saving = ""
        }
    }

    /// Allows the connector for this dashboard, then refreshes (one dataset, or every live one).
    private func allow(_ connector: String, dataset: String?) async {
        guard !connector.isEmpty else { return }
        do {
            try await ArtifactConnectorBridge.grant(store.rpc, artifactId: artifact.id, server: connector, allow: true)
            await refresh(dataset: dataset)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A download (GET api/artifacts/data/export): a dataset as CSV, every dataset as an Excel
    /// workbook with a Sources sheet, the page as one HTML file, or the dashboard's JSON.
    private func export(_ format: String, dataset: DataDashSet? = nil) async {
        let base = dataset?.name ?? state.info?.title ?? artifact.title
        let name = DataDashFormat.fileSlug(base, fallback: dataset == nil ? "dashboard" : "data") + "." + format
        var query = ["id": artifact.id, "format": format]
        if let dataset { query["dataset"] = dataset.id }
        if let previewNumber { query["version"] = String(previewNumber) }
        saving = "Exporting\u{2026}"
        do {
            let url = try await store.rpc.download("api/artifacts/data/export", query: query, filename: name,
                                                   folder: "data-\(artifact.id)", htmlIsSignIn: false)
            saving = ""
            exported = ExportedFile(url: url)
        } catch {
            saving = ""
            self.error = error.localizedDescription
        }
    }

    /// A calculated column on the dataset shown; nil when added, else what is wrong with it.
    private func addCalc(name: String, expr: String) async -> String? {
        guard let ds = state.dataset(shownDataset ?? "") ?? state.datasets.first else { return "Add a dataset first." }
        busy += 1
        defer { busy -= 1 }
        do {
            let op: JSONValue = ["op": "add_calc", "dataset": .string(ds.id), "name": .string(name), "expr": .string(expr)]
            let v = try await post("api/artifacts/data/ops", ["id": .string(artifact.id), "ops": .array([op])])
            adopt(v)
            saving = "Saved"
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    private func addWidget(_ kind: String) async {
        let ds = state.dataset(shownDataset ?? "") ?? state.datasets.first
        if ds == nil && kind != "text" { addingData = true; return }
        let num = ds?.columns.first { $0.type == "number" }
        let cat = ds?.columns.first { $0.type != "number" }
        var op: [String: JSONValue] = ["op": "add_widget", "kind": .string(kind)]
        if let ds { op["dataset"] = .string(ds.id) }
        if let cat { op["x"] = .string(cat.name) }
        op["y"] = .array(num.map { [JSONValue.string($0.name)] } ?? [])
        op["agg"] = .string(num == nil ? "count" : "sum")
        if kind == "text" { op["text"] = "## Notes\nWrite what this dashboard shows." }
        if await send([.object(op)]), let w = state.widgets.last { tab = "dash"; editing = w }
    }

    private func addData(_ op: JSONValue) async {
        let fresh = state.datasets.isEmpty && state.widgets.isEmpty && op["op"]?.string == "add_dataset"
        guard await send([op]) else { return }
        guard let ds = op["op"]?.string == "add_dataset" ? state.datasets.last : state.dataset(op["dataset"]?.string ?? "") else { return }
        shownDataset = ds.id
        // A first dataset gets a KPI, a chart and a table to start from.
        if fresh {
            let num = ds.columns.first { $0.type == "number" }
            let cat = ds.columns.first { $0.type == "date" } ?? ds.columns.first { $0.type == "text" }
            let y: JSONValue = .array(num.map { [JSONValue.string($0.name)] } ?? [])
            let agg: JSONValue = num == nil ? "count" : "sum"
            var ops: [JSONValue] = [["op": "add_widget", "kind": "kpi", "dataset": .string(ds.id), "y": y, "agg": agg]]
            if let cat { ops.append(["op": "add_widget", "kind": .string(cat.type == "date" ? "line" : "bar"), "dataset": .string(ds.id), "x": .string(cat.name), "y": y, "agg": agg, "w": 3]) }
            ops.append(["op": "add_widget", "kind": "table", "dataset": .string(ds.id)])
            await send(ops)
            tab = "dash"
        }
    }

    private func comment(_ input: [String: JSONValue]) async -> Bool {
        do {
            var body = input
            body["id"] = .string(artifact.id)
            body["name"] = .string(store.account?.name ?? "")
            let v = try await post("api/artifacts/data/comment", body)
            state.threads = (v["comments"]?.array ?? []).map { DataDashThread($0) }
            if v["asked"]?.bool == true { waiting = true; state.sessionId = v["sessionId"]?.string }
            state.stamp = ""
            Task { await load() }
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask about the dashboard (or a widget); the Ask bar shows the error when it throws.
    private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        var body: [String: JSONValue] = ["id": .string(artifact.id), "text": .string(text)]
        if let askWidget { body["widgetId"] = .string(askWidget) }
        _ = try await post("api/artifacts/data/ask", body)
        waiting = true
    }

    /// A CSV or Excel file as a dataset (POST api/artifacts/data/source).
    private func importSource(_ url: URL) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { error = "Could not read this file."; return }
        guard data.count <= 15_000_000 else { error = "This file is larger than 15 MB."; return }
        sourceBusy = true
        defer { sourceBusy = false }
        do {
            _ = try await post("api/artifacts/data/source", ["id": .string(artifact.id), "filename": .string(url.lastPathComponent),
                                                            "base64": .string(data.base64EncodedString())])
            state.stamp = ""
            await load()
            tab = "dash"
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The format: dashboard, analysis, scrolly or short (POST api/artifacts/data/format).
    private func setFormat(_ format: String) async {
        do {
            _ = try await post("api/artifacts/data/format", ["id": .string(artifact.id), "format": .string(format)])
            await load()
            if format != "dashboard" && state.isBlank {
                openAsk(widget: nil, placeholder: "What should it tell? For example: how sales changed this year")
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func showVersion(_ number: Int) async {
        if number == state.info?.version { preview = nil; previewNumber = nil; return }
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/data/version", query: ["id": artifact.id, "version": String(number)])
            preview = DataDashState(v)
            previewNumber = number
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func restore() async {
        guard let number = previewNumber else { return }
        do {
            _ = try await post("api/artifacts/data/restore", ["id": .string(artifact.id), "version": .number(Double(number))])
            preview = nil
            previewNumber = nil
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A dataset as a table: fifty rows a page, each column's type changeable, then its calculated
/// columns (tinted, with their formula; a menu deletes one).
struct DataSetGrid: View {
    var dataset: DataDashSet
    var calcs: DataDashCalcCells? = nil
    var canEdit: Bool
    var setType: (String, String) -> Void
    var deleteCalc: (String) -> Void = { _ in }
    @State private var page = 0

    private func formula(_ name: String) -> String {
        dataset.calcs.first { $0.name == name }?.expr ?? ""
    }

    var body: some View {
        let size = 50
        let pages = max(1, (dataset.rows.count + size - 1) / size)
        let p = min(page, pages - 1)
        let rows = Array(dataset.rows.dropFirst(p * size).prefix(size))
        VStack(alignment: .leading, spacing: 6) {
            ScrollView([.horizontal, .vertical]) {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                    GridRow {
                        Text("#").font(.caption2).foregroundStyle(Theme.tertiary)
                        ForEach(dataset.columns, id: \.name) { c in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.name).font(.caption.weight(.semibold))
                                Menu(c.type) {
                                    ForEach(["number", "text", "date"], id: \.self) { t in
                                        Button(t) { setType(c.name, t) }
                                    }
                                }
                                .font(.caption2)
                                .disabled(!canEdit)
                                .fixedSize()
                            }
                        }
                        ForEach(calcs?.columns ?? [], id: \.name) { c in
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 4) {
                                    Text(c.name).font(.caption.weight(.semibold))
                                    if canEdit {
                                        Menu {
                                            Button("Delete the calculated column", role: .destructive) { deleteCalc(c.name) }
                                        } label: { Image(systemName: "xmark").font(.caption2) }
                                        .menuStyle(.button)
                                        .buttonStyle(.borderless)
                                        .fixedSize()
                                        .accessibilityLabel("Delete the calculated column \(c.name)")
                                    }
                                }
                                Text("= " + formula(c.name)).font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(calcs?.errors[c.name] == nil ? Theme.tertiary : Theme.danger)
                                    .lineLimit(1)
                                    .frame(maxWidth: 180, alignment: .leading)
                                    .help(calcs?.errors[c.name] ?? formula(c.name))
                            }
                            .padding(.horizontal, 4)
                            .background(Theme.accentTint.opacity(0.6))
                            .accessibilityIdentifier("data.calc.column")
                        }
                    }
                    Divider()
                    ForEach(Array(rows.enumerated()), id: \.offset) { k, row in
                        let calcRow: [JSONValue] = calcs.flatMap { c in p * size + k < c.rows.count ? c.rows[p * size + k] : nil } ?? []
                        GridRow {
                            Text("\(p * size + k + 1)").font(.caption2).foregroundStyle(Theme.tertiary)
                            ForEach(Array(dataset.columns.enumerated()), id: \.offset) { i, c in
                                Text(i < row.count ? DataDashFormat.cell(row[i]) : "")
                                    .font(.caption)
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .gridColumnAlignment(c.type == "number" ? .trailing : .leading)
                            }
                            ForEach(Array((calcs?.columns ?? []).enumerated()), id: \.offset) { i, c in
                                Text(i < calcRow.count ? DataDashFormat.cell(calcRow[i]) : "")
                                    .font(.caption)
                                    .monospacedDigit()
                                    .lineLimit(1)
                                    .padding(.horizontal, 4)
                                    .background(Theme.accentTint.opacity(0.35))
                                    .gridColumnAlignment(c.type == "number" ? .trailing : .leading)
                            }
                        }
                    }
                }
                .padding(12)
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 12)
            if pages > 1 {
                HStack {
                    Spacer()
                    Text("\(p * size + 1)-\(min(dataset.rows.count, p * size + size)) of \(dataset.rows.count)").font(.caption).foregroundStyle(Theme.tertiary)
                    Button { page = max(0, p - 1) } label: { Image(systemName: "chevron.left") }.disabled(p == 0)
                    Button { page = min(pages - 1, p + 1) } label: { Image(systemName: "chevron.right") }.disabled(p >= pages - 1)
                }
                .buttonStyle(.borderless)
                .padding(.horizontal, 12)
            }
        }
        .padding(.bottom, 12)
    }
}

/// The edit sheet of one widget: kind, dataset, columns, aggregation, series, sort, format, size.
struct DataWidgetSheet: View {
    @State var widget: DataDashWidget
    var state: DataDashState
    var save: (DataDashWidget) -> Void
    var cancel: () -> Void

    private let kinds: [(String, String)] = [("kpi", "KPI"), ("bar", "Bar"), ("line", "Line"), ("area", "Area"), ("pie", "Pie"), ("scatter", "Scatter"), ("table", "Table"), ("text", "Text")]
    private let aggs: [(String, String)] = [("sum", "Sum"), ("avg", "Average"), ("count", "Count"), ("min", "Min"), ("max", "Max"), ("none", "None (each row)")]
    private let formats: [(String, String)] = [("auto", "Auto"), ("integer", "Integer"), ("decimal", "Decimal"), ("compact", "Compact"), ("percent", "Percent (ratio)"), ("currency", "Currency $"), ("currency:EUR", "Currency \u{20AC}")]
    private let sorts: [(String, String)] = [("", "Natural"), ("x", "X ascending"), ("-x", "X descending"), ("y", "Value ascending"), ("-y", "Value descending")]

    private let grains: [(String, String)] = [("", "As written"), ("day", "Day"), ("week", "Week"), ("month", "Month"), ("quarter", "Quarter"), ("year", "Year")]
    @State private var measuresText = ""
    @State private var targetText = ""

    /// The dataset's columns and its calculated columns.
    private var columns: [DataDashColumn] { state.columns(of: widget.dataset) }
    private var xIsDate: Bool { columns.first { $0.name == widget.x }?.type == "date" }
    private var stackable: Bool { (widget.kind == "bar" || widget.kind == "area") && (!widget.groupBy.isEmpty || widget.y.count > 1) }

    /// The widget as edited, with its formulas and target read from their fields.
    private var edited: DataDashWidget {
        var w = widget
        w.measures = DataDashMeasure.parse(measuresText)
        let t = targetText.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
        w.target = t.isEmpty ? nil : Double(t)
        if !xIsDate || w.kind == "scatter" { w.grain = "" }
        if w.kind != "bar" { w.horizontal = false }
        if !stackable { w.stacked = false }
        return w
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title (automatic when empty)", text: $widget.title)
                    Picker("Kind", selection: $widget.kind) {
                        ForEach(kinds, id: \.0) { k in Text(k.1).tag(k.0) }
                    }
                }
                if widget.kind == "text" {
                    Section("Text (Markdown)") {
                        TextEditor(text: $widget.text).frame(minHeight: 160)
                    }
                } else {
                    Section("Data") {
                        Picker("Dataset", selection: $widget.dataset) {
                            ForEach(state.datasets) { d in Text(d.name).tag(d.id) }
                        }
                        Picker(widget.kind == "kpi" ? "Trend by" : widget.kind == "table" ? "Group rows by" : "X axis", selection: $widget.x) {
                            Text("None").tag("")
                            ForEach(columns, id: \.name) { c in Text("\(c.name) (\(c.type))").tag(c.name) }
                        }
                        ForEach(columns.filter { widget.kind == "table" || $0.type == "number" || widget.agg == "count" }, id: \.name) { c in
                            Toggle(c.name, isOn: Binding(get: { widget.y.contains(c.name) }, set: { on in
                                let single = widget.kind == "kpi" || widget.kind == "scatter" || widget.kind == "pie"
                                if on { widget.y = single ? [c.name] : widget.y + [c.name] } else { widget.y.removeAll { $0 == c.name } }
                            }))
                        }
                        Picker("Aggregation", selection: $widget.agg) {
                            ForEach(aggs, id: \.0) { a in Text(a.1).tag(a.0) }
                        }
                        if widget.kind != "kpi" && widget.kind != "table" {
                            Picker("Split into series by", selection: $widget.groupBy) {
                                Text("None").tag("")
                                ForEach(columns.filter { $0.type != "number" }, id: \.name) { c in Text(c.name).tag(c.name) }
                            }
                        }
                    }
                    if widget.kind != "scatter" && widget.kind != "pie" {
                        Section {
                            TextField("Win rate = sum(won) / count()", text: $measuresText, axis: .vertical)
                                .font(.scaled(size: 13, design: .monospaced))
                                .lineLimit(2...5)
                                .autocorrectionDisabled()
                                .accessibilityIdentifier("data.edit.measures")
                        } header: {
                            Text("Formulas (in place of values)")
                        } footer: {
                            Text("One a line, over each group: sum(won) / count(), avg([Deal size]). Calculated columns are added in the Data tab.")
                        }
                    }
                    if widget.kind == "kpi" {
                        Section("Target") {
                            TextField("Target (none when empty)", text: $targetText)
                                #if os(iOS)
                                .keyboardType(.decimalPad)
                                #endif
                                .accessibilityIdentifier("data.edit.target")
                            Picker("A rise is", selection: $widget.good) {
                                Text("Good (sales)").tag("up")
                                Text("Bad (costs, churn)").tag("down")
                            }
                            if xIsDate {
                                Toggle("Show the latest period, not the total", isOn: $widget.latest)
                                Toggle("Compare with the period before", isOn: Binding(get: { widget.compare != "none" }, set: { widget.compare = $0 ? "previous" : "none" }))
                            }
                        }
                    }
                    Section("Display") {
                        if xIsDate && widget.kind != "scatter" {
                            Picker("Group dates by", selection: $widget.grain) {
                                ForEach(grains, id: \.0) { g in Text(g.1).tag(g.0) }
                            }
                        }
                        if widget.kind == "bar" {
                            Toggle("Horizontal bars (long names, rankings)", isOn: $widget.horizontal)
                        }
                        if stackable {
                            Toggle("Stack the series (parts of a total)", isOn: $widget.stacked)
                        }
                        Picker("Sort", selection: $widget.sort) {
                            ForEach(sorts, id: \.0) { s in Text(s.1).tag(s.0) }
                        }
                        Picker("Format", selection: $widget.format) {
                            ForEach(formats, id: \.0) { f in Text(f.1).tag(f.0) }
                        }
                        Stepper("Limit: \(widget.limit.map { String($0) } ?? "default")", onIncrement: { widget.limit = min(1000, (widget.limit ?? 10) + 5) }, onDecrement: { let n = (widget.limit ?? 10) - 5; widget.limit = n < 1 ? nil : n })
                        TextField("Note under the widget (a caveat, the source in words)", text: $widget.note)
                    }
                }
                Section("Size") {
                    Picker("Width", selection: $widget.w) {
                        ForEach(1...4, id: \.self) { n in Text("\(n) of 4").tag(n) }
                    }
                    Picker("Height", selection: $widget.h) {
                        Text("Short").tag(1)
                        Text("Medium").tag(2)
                        Text("Tall").tag(3)
                        Text("Very tall").tag(4)
                    }
                }
            }
            .navigationTitle("Edit widget")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { save(edited) } }
            }
            .onAppear {
                measuresText = DataDashMeasure.text(widget.measures)
                targetText = widget.target.map { $0 == $0.rounded() && abs($0) < 1e15 ? String(Int($0)) : String($0) } ?? ""
            }
        }
    }
}

/// Adding data: CSV pasted or picked from Files, as a new dataset or into one (append, replace).
struct DataAddSheet: View {
    var datasets: [DataDashSet]
    var selected: String?
    var done: (JSONValue) -> Void
    var cancel: () -> Void
    @State private var name = ""
    @State private var csv = ""
    @State private var mode = "new"
    @State private var target = ""
    @State private var importing = false
    @State private var failed: String?
    /// The file the rows were read from, recorded as the dataset's source.
    @State private var fileName = ""

    var body: some View {
        NavigationStack {
            Form {
                if !datasets.isEmpty {
                    Picker("Into", selection: $mode) {
                        Text("New dataset").tag("new")
                        Text("Append rows").tag("append")
                        Text("Replace rows").tag("replace")
                    }
                    .pickerStyle(.segmented)
                }
                if mode == "new" {
                    TextField("Name", text: $name)
                } else {
                    Picker("Dataset", selection: $target) {
                        ForEach(datasets) { d in Text(d.name).tag(d.id) }
                    }
                }
                Section("CSV with a header row") {
                    TextEditor(text: $csv)
                        .font(.scaled(size: 12, design: .monospaced))
                        .frame(minHeight: 200)
                    Button { importing = true } label: { Label("Choose a CSV file", systemImage: "doc") }
                }
                if let failed { Text(failed).foregroundStyle(Theme.danger).font(.caption) }
            }
            .navigationTitle("Add data")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(mode == "new" ? "Add" : mode == "append" ? "Append" : "Replace") {
                        if mode == "new" {
                            var op: [String: JSONValue] = ["op": "add_dataset", "name": .string(name.isEmpty ? "Data" : name), "csv": .string(csv)]
                            if !fileName.isEmpty { op["source"] = .object(["kind": "file", "file": .string(fileName)]) }
                            done(.object(op))
                        } else {
                            done(.object(["op": .string(mode == "append" ? "append_rows" : "replace_rows"), "dataset": .string(target), "csv": .string(csv)]))
                        }
                    }
                    .disabled(csv.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { target = selected ?? datasets.first?.id ?? "" }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.commaSeparatedText, .tabSeparatedText, .plainText], allowsMultipleSelection: false) { result in
                guard case .success(let urls) = result, let url = urls.first else { return }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                if let text = try? String(contentsOf: url, encoding: .utf8) {
                    csv = text
                    fileName = url.lastPathComponent
                    if name.isEmpty { name = url.deletingPathExtension().lastPathComponent }
                } else {
                    failed = "Could not read the file as text."
                }
            }
        }
    }
}

/// The comment threads of a dashboard, each on a widget; @Vertex calls the agent.
struct DataCommentsSheet: View {
    var state: DataDashState
    var widgetId: String?
    var act: ([String: JSONValue]) async -> Bool
    var done: () -> Void
    @State private var draft = ""
    @State private var replies: [String: String] = [:]
    @State private var showResolved = false

    private func title(_ id: String) -> String {
        state.results[id]?["title"]?.string ?? (state.widgets.contains { $0.id == id } ? "Widget" : "Dashboard")
    }

    var body: some View {
        NavigationStack {
            List {
                if let widgetId {
                    Section("New comment on \(title(widgetId))") {
                        TextField("Comment, or @Vertex to ask the agent", text: $draft, axis: .vertical)
                        Button("Comment") {
                            let text = draft
                            Task { if await act(["action": "add", "widgetId": .string(widgetId), "text": .string(text)]) { draft = "" } }
                        }
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                let threads = state.threads.filter { showResolved || !$0.resolved }
                if threads.isEmpty {
                    Text("No open comments. Comment on a widget from its menu; @Vertex calls the agent.").font(.caption).foregroundStyle(Theme.tertiary)
                }
                ForEach(threads) { t in
                    Section("re: " + (t.quote.isEmpty ? title(t.widgetId) : t.quote)) {
                        ForEach(t.messages) { m in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.author == "agent" ? "Vertex" : (m.name.isEmpty ? "You" : m.name)).font(.caption.weight(.semibold))
                                    .foregroundStyle(m.author == "agent" ? Color.orange : Theme.ink)
                                Text(m.text).font(.subheadline)
                            }
                        }
                        if t.resolved {
                            Button("Reopen") { Task { _ = await act(["action": "reopen", "comment": .string(t.id)]) } }
                        } else {
                            TextField("Reply, or @Vertex", text: Binding(get: { replies[t.id] ?? "" }, set: { replies[t.id] = $0 }), axis: .vertical)
                            HStack {
                                Button("Reply") {
                                    let text = replies[t.id] ?? ""
                                    Task { if await act(["action": "reply", "comment": .string(t.id), "text": .string(text)]) { replies[t.id] = "" } }
                                }
                                .disabled((replies[t.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                Spacer()
                                Button("Resolve") { Task { _ = await act(["action": "resolve", "comment": .string(t.id)]) } }
                                Button("Delete", role: .destructive) { Task { _ = await act(["action": "delete", "comment": .string(t.id)]) } }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                }
                if state.threads.contains(where: { $0.resolved }) {
                    Toggle("Show resolved", isOn: $showResolved)
                }
            }
            .navigationTitle("Comments")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
            }
        }
    }
}

/// A source's badge: Live (green), Sample or not given (amber), else plain.
struct DataSourceBadge: View {
    var label: String
    var tone: String

    var body: some View {
        Text(label)
            .font(.caption2.weight(.medium))
            .padding(.horizontal, 7)
            .padding(.vertical, 1)
            .foregroundStyle(tone == "live" ? Theme.success : tone == "sample" ? Theme.warnText : Theme.secondary)
            .background(tone == "live" ? Theme.successTint : tone == "sample" ? Theme.warnTint : Theme.sunken, in: Capsule())
    }
}

/// Where the numbers come from, as the web's Sources panel: how a widget's numbers are computed
/// (when opened from a card), then each dataset with its source, freshness, the widgets that use
/// it and its last refresh; a live source refreshes here, after the person allows its connector.
struct DataSourcesSheet: View {
    var state: DataDashState
    /// The current refreshes (a preview of an old version has none of its own).
    var runs: [String: DataDashRun]
    var focusDataset: String?
    var focusWidget: String?
    var canEdit: Bool
    var refreshing: String?
    var refresh: (String) -> Void
    var allow: (String, String) -> Void
    var download: (String) -> Void
    var seeRows: (String) -> Void
    var done: () -> Void

    var body: some View {
        NavigationStack {
            List {
                if let wid = focusWidget, let w = state.widget(wid) {
                    let r: JSONValue = state.results[wid] ?? .null
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(r["title"]?.string ?? (w.title.isEmpty ? "This widget" : w.title)).font(.subheadline.weight(.semibold))
                            Text(r["how"]?.string ?? r["error"]?.string ?? "How it is computed is not known.")
                                .font(.caption).foregroundStyle(Theme.secondary)
                                .textSelection(.enabled)
                        }
                        .padding(.vertical, 2)
                        .listRowBackground(Theme.accentTint)
                        .accessibilityIdentifier("data.sources.how")
                    }
                }
                if state.datasets.isEmpty {
                    Text("No data yet. Import a file, paste rows or ask Vertex to read them from a connector.")
                        .font(.caption).foregroundStyle(Theme.tertiary)
                }
                ForEach(state.datasets) { d in
                    Section {
                        dataset(d)
                            .listRowBackground(d.id == focusDataset ? Theme.accentTint.opacity(0.5) : Theme.surface)
                    }
                }
            }
            .navigationTitle("Sources")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
            }
        }
        .accessibilityIdentifier("data.sources.sheet")
    }

    private func facts(_ d: DataDashSet) -> String {
        var parts = ["\(d.rows.count) rows"]
        if !d.calcs.isEmpty { parts.append("\(d.calcs.count) calculated") }
        if let at = d.updatedAt { parts.append("updated " + DataDashFormat.ago(at) + d.updatedByWords) }
        return parts.joined(separator: " \u{00B7} ")
    }

    private func usedBy(_ d: DataDashSet) -> String {
        state.users(of: d.id).map { w in state.results[w.id]?["title"]?.string ?? (w.title.isEmpty ? w.kind : w.title) }.joined(separator: ", ")
    }

    private func dataset(_ d: DataDashSet) -> some View {
        let badge = DataDashSource.badge(d.source)
        let run = runs[d.id]
        let users = usedBy(d)
        let connector = run.map { $0.connector.isEmpty ? (d.source?.connector ?? "") : $0.connector } ?? (d.source?.connector ?? "")
        let busy = refreshing == d.id || refreshing == "all"
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(d.name).font(.subheadline.weight(.semibold))
                DataSourceBadge(label: badge.label, tone: badge.tone)
            }
            if !d.description.isEmpty {
                Text(d.description).font(.caption).foregroundStyle(Theme.ink)
            }
            Text(DataDashSource.sentence(d.source)).font(.caption).foregroundStyle(Theme.tertiary)
            (Text(facts(d)).foregroundStyle(Theme.tertiary)
                + Text(d.isStale() ? " \u{00B7} stale (older than \(Int(d.staleAfterHours ?? 0)) h)" : "").foregroundStyle(Theme.danger))
                .font(.caption)
            if !users.isEmpty {
                Text("Used by " + users).font(.caption).foregroundStyle(Theme.tertiary)
            }
            if let url = d.linkURL {
                Link("Open the source", destination: url).font(.caption)
            }
            if let run {
                Text(run.words()).font(.caption).foregroundStyle(run.ok ? Theme.tertiary : Theme.danger)
                    .accessibilityIdentifier("data.sources.run")
            }
            if d.isLive && canEdit {
                HStack(spacing: 8) {
                    if let run, run.needsApproval, !connector.isEmpty {
                        Button("Allow \(ArtifactConnectorBridge.label(connector))") { allow(connector, d.id) }
                            .buttonStyle(.borderedProminent).tint(Theme.accent)
                            .accessibilityIdentifier("data.sources.allow")
                    }
                    Button(busy ? "Refreshing\u{2026}" : "Refresh") { refresh(d.id) }
                        .buttonStyle(.bordered)
                        .disabled(refreshing != nil)
                        .accessibilityIdentifier("data.sources.refresh")
                }
                .font(.caption)
            }
            HStack(spacing: 8) {
                Button("Download CSV") { download(d.id) }.buttonStyle(.bordered)
                Button("See rows") { seeRows(d.id) }.buttonStyle(.bordered)
            }
            .font(.caption)
        }
        .padding(.vertical, 4)
    }
}

/// A calculated column: a name and a formula, row by row (revenue - cost, monthof(day)).
struct DataCalcSheet: View {
    var dataset: DataDashSet?
    /// Adds it; nil when added, else what is wrong.
    var save: (String, String) async -> String?
    var done: () -> Void
    @State private var name = ""
    @State private var expr = ""
    @State private var failed: String?
    @State private var working = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                    TextField("revenue - cost, or if(won, 1, 0), or monthof(date)", text: $expr, axis: .vertical)
                        .font(.scaled(size: 13, design: .monospaced))
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("data.calc.formula")
                } footer: {
                    Text("Columns by name, or [Column name] with spaces. Functions: if, round, abs, min, max, coalesce, concat, lower, upper, len, year, month, quarter, monthof, weekof, quarterof, yearof, days, today, number, text, pct.")
                }
                if let dataset, !dataset.columns.isEmpty {
                    Section("Columns of \(dataset.name)") {
                        Text(dataset.columns.map { $0.name }.joined(separator: ", ")).font(.caption).foregroundStyle(Theme.secondary)
                    }
                }
                if let failed {
                    Text(failed).font(.caption).foregroundStyle(Theme.danger)
                }
            }
            .navigationTitle("Calculated column")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        let n = name.trimmingCharacters(in: .whitespaces)
                        let e = expr.trimmingCharacters(in: .whitespacesAndNewlines)
                        working = true
                        Task {
                            let problem = await save(n, e)
                            working = false
                            if let problem { failed = problem } else { done() }
                        }
                    }
                    .disabled(working || name.trimmingCharacters(in: .whitespaces).isEmpty || expr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
