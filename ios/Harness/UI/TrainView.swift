import Charts
import SwiftUI
import UniformTypeIdentifiers

/// The Train page as a native screen (web: vertex-plugins plugins/train, design
/// A): Configure (model, dataset, parameters, outputs and the run preview with
/// Start), Current run (progress, loss curve, ETA, Stop, log) and History.
/// Training runs on a DGX Spark with Unsloth Studio, through the Spark Console;
/// the app only talks to the harness (`/api/train/*`). Refreshes every 3 s
/// while a run is active, 15 s otherwise.
struct TrainView: View {
    #if os(macOS)
    @Environment(\.macPageMetrics) private var metrics
    #endif
    @Environment(HarnessStore.self) private var store
    @State private var state: Train.State?
    @State private var error: String?
    @State private var notice: String?
    @State private var tab = Train.Tab.configure.rawValue
    @State private var draft = Train.Draft()
    @State private var plan: Train.Plan?
    @State private var planError: String?
    @State private var advanced = false
    @State private var sending = false
    @State private var uploading = false
    @State private var pickFile = false
    /// The file picker reads a YAML config (Load YAML) rather than a dataset to upload.
    @State private var pickingYAML = false
    @State private var savingYAML = false
    @State private var yamlFile = TrainYAMLFile()
    @State private var detail: Train.Run?
    @State private var confirmStop: Train.Run?
    @State private var logFor: Train.Run?
    @FocusState private var typing: Bool

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("train.error") }
                    if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success) }
                    if let s = state {
                        Section {
                            Segmented(options: Train.Tab.allCases.map { ($0.rawValue, $0.title) }, selection: $tab)
                                .accessibilityIdentifier("train.tabs")
                        }
                        switch Train.Tab(rawValue: tab) ?? .configure {
                        case .configure: configure(s)
                        case .current: current(s)
                        case .history: history(s)
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .overlay { if state == nil && error == nil { ProgressView() } }
            .refreshable { await load() }
            .pageActions(refresh: { await load() }) {
                if state != nil, tab == Train.Tab.configure.rawValue { yamlMenu }
            }
            .navigationTitle("Train").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .toolbar {
                DoneToolbarItem()
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button { typing = false } label: { Image(systemName: "keyboard.chevron.compact.down") }
                        .accessibilityLabel("Hide keyboard")
                }
            }
            #endif
            .macPageHeader("Train", subtitle: "Fine-tune a model on the Sparks with Unsloth Studio")
            .task {
                await load()
                while !Task.isCancelled {
                    let busy = state?.runs.contains(where: \.isActive) ?? false
                    try? await Task.sleep(for: .seconds(busy ? 3 : 15))
                    await load()
                }
            }
            .task(id: draft) {
                try? await Task.sleep(for: .milliseconds(600))
                if !Task.isCancelled { await refreshPlan() }
            }
            .fileImporter(isPresented: $pickFile, allowedContentTypes: pickingYAML ? [TrainYAML.type, .plainText, .text] : [.item],
                          allowsMultipleSelection: false) { result in
                guard case .success(let urls) = result, let url = urls.first else { return }
                if pickingYAML { loadYAML(url) } else { Task { await upload(url) } }
            }
            .fileExporter(isPresented: $savingYAML, document: yamlFile, contentType: TrainYAML.type,
                          defaultFilename: TrainYAML.fileName(draft)) { result in
                if case .failure(let e) = result { error = e.localizedDescription }
            }
            .confirmationDialog("Stop the run?", isPresented: Binding(get: { confirmStop != nil }, set: { if !$0 { confirmStop = nil } }),
                                titleVisibility: .visible, presenting: confirmStop) { r in
                Button("Stop and save", role: .destructive) { Task { await act("Stopping: Unsloth Studio saves at its next step.") { try await Train.stop(store.rpc, id: r.id) } } }
            } message: { _ in
                Text("What it learned so far is saved and exported, then the Spark goes back to serving.")
            }
            .sheet(item: $logFor) { r in TrainLogView(run: r).dsSheet() }
            .sheet(item: $detail) { r in
                NavigationStack {
                    PageList { runDetail(r, full: true).dsRows() }
                        .dsGroupedList()
                        .navigationTitle(r.name).navigationBarTitleDisplayMode(.inline)
                        #if os(iOS)
                        .toolbar { DoneToolbarItem() }
                        #endif
                }
                .task { if let full = try? await Train.run(store.rpc, id: r.id) { detail = full } }
                .dsSheet()
            }
        }
    }

    // MARK: YAML

    /// Load YAML and Save YAML: Unsloth Studio's config file, as on the web page.
    private var yamlMenu: some View {
        Menu {
            Button { pickingYAML = true; pickFile = true } label: { Label("Load YAML", systemImage: "doc.badge.arrow.up") }
                .accessibilityIdentifier("train.yaml.load")
            Button { yamlFile = TrainYAMLFile(text: TrainYAML.text(draft)); savingYAML = true } label: {
                Label("Save YAML", systemImage: "square.and.arrow.down")
            }
            .disabled(draft.modelId.isEmpty)
            .accessibilityIdentifier("train.yaml.save")
        } label: {
            Image(systemName: "doc.text")
        }
        .accessibilityLabel("Training config file")
        .accessibilityIdentifier("train.yaml")
    }

    private func loadYAML(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8) else {
            error = "Could not read \(url.lastPathComponent)."
            return
        }
        guard let next = TrainYAML.apply(text, to: draft, bases: state?.bases ?? []) else {
            error = "This YAML has no model section."
            return
        }
        error = nil
        draft = next
        notice = "Loaded \(url.lastPathComponent)."
    }

    // MARK: Loading

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            state = Demo.trainState
            if draft.model.isEmpty { draft.model = Demo.trainState.bases.first?.id ?? ""; draft.file = Demo.trainState.datasets.first?.name ?? ""; draft.name = "llama-support" }
            plan = Demo.trainPlan
            return
        }
        #endif
        do {
            var s = try await Train.state(store.rpc)
            // The running run's loss curve, for Current run.
            if let r = s.current, let full = try? await Train.run(store.rpc, id: r.id), let i = s.runs.firstIndex(where: { $0.id == r.id }) {
                s.runs[i] = full
            }
            state = s
            if draft.model.isEmpty && draft.hfModel.isEmpty, let b = s.bases.first { draft.model = b.id }
            error = nil
            // A refused plan (the Spark was busy) is asked again, so Start comes back by itself.
            if plan?.refused == true || planError != nil { await refreshPlan() }
        } catch let e {
            if state == nil { error = e.localizedDescription }
        }
    }

    private func refreshPlan() async {
        guard draft.canStart else { plan = nil; planError = nil; return }
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            plan = try await Train.plan(store.rpc, draft)
            planError = nil
        } catch let e { plan = nil; planError = e.localizedDescription }
    }

    private func act(_ done: String?, _ call: () async throws -> Void) async {
        #if DEBUG
        if Demo.isOn { notice = done; return }
        #endif
        do {
            try await call()
            notice = done
            error = nil
            await load()
        } catch let e { error = e.localizedDescription; notice = nil }
    }

    private func upload(_ url: URL) async {
        uploading = true
        defer { uploading = false }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { error = "Could not read \(url.lastPathComponent)."; return }
        let name = url.lastPathComponent
        await act("Uploaded \(name).") { try await Train.upload(store.rpc, name: name, data: data) }
        if error == nil { draft.fromUpload = true; draft.file = name }
    }

    private func start() async {
        if draft.name.trimmingCharacters(in: .whitespaces).isEmpty { draft.name = draft.effectiveName }
        sending = true
        defer { sending = false }
        await act("Training queued: Current run follows it.") { try await Train.start(store.rpc, draft) }
        if error == nil { tab = Train.Tab.current.rawValue }
    }

    // MARK: Configure

    @ViewBuilder private func configure(_ s: Train.State) -> some View {
        #if os(macOS)
        let narrow = metrics.available <= 760
        let layout = narrow ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                            : AnyLayout(HStackLayout(alignment: .top, spacing: 20))
        layout {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 12) { model(s) }.macCard()
                VStack(alignment: .leading, spacing: 12) { dataset(s) }.macCard()
                VStack(alignment: .leading, spacing: 12) { parameters }.macCard()
                VStack(alignment: .leading, spacing: 12) { output }.macCard()
            }
            VStack(alignment: .leading, spacing: 12) { preview(s) }.macCard().frame(width: narrow ? nil : 340)
        }.padding(.top, 10)
        #else
        model(s)
        dataset(s)
        parameters
        output
        preview(s)
        #endif
    }

    private func model(_ s: Train.State) -> some View {
        Section("Model") {
            Picker("Source", selection: $draft.fromLibrary) {
                Text("Spark Library").tag(true)
                Text("Hugging Face").tag(false)
            }
            .pickerStyle(.segmented)
            if draft.fromLibrary {
                Picker("Base model", selection: $draft.model) {
                    if s.bases.isEmpty { Text("No safetensors model in the Library").tag("") }
                    ForEach(s.bases) { b in Text(b.name).tag(b.id) }
                }
                .accessibilityIdentifier("train.model")
            } else {
                TextField("org/model, for example unsloth/Llama-3.2-1B-Instruct", text: $draft.hfModel)
                    .focused($typing).autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
            }
            Picker("Method", selection: $draft.method) {
                ForEach(Train.methods, id: \.0) { Text($0.1).tag($0.0) }
            }
            Picker("Spark", selection: $draft.node) {
                Text("Default (\(s.defaultNode))").tag("")
                ForEach(s.sparks) { sp in Text(sp.serving.isEmpty ? sp.node : "\(sp.node), serves \(sp.serving)").tag(sp.node) }
            }
        }
    }

    private func dataset(_ s: Train.State) -> some View {
        Section {
            Picker("Source", selection: $draft.fromUpload) {
                Text("Upload").tag(true)
                Text("Hugging Face").tag(false)
            }
            .pickerStyle(.segmented)
            if draft.fromUpload {
                Picker("File", selection: $draft.file) {
                    Text("Pick a file").tag("")
                    ForEach(s.datasets) { d in Text(d.name).tag(d.name) }
                }
                Button { pickingYAML = false; pickFile = true } label: {
                    HStack {
                        Label(uploading ? "Uploading…" : "Upload a file", systemImage: "square.and.arrow.up")
                        if uploading { Spacer(); ProgressView() }
                    }
                }
                .disabled(uploading || !s.controls)
                .accessibilityIdentifier("train.upload")
                if let d = s.datasets.first(where: { $0.name == draft.file }) {
                    Text([Train.size(d.size), d.rows.map { "\($0) rows" }, d.columns.isEmpty ? nil : "columns " + d.columns.joined(separator: ", ")]
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            } else {
                TextField("org/dataset", text: $draft.hf).focused($typing).autocorrectionDisabled()
                TextField("Subset (optional)", text: $draft.subset).focused($typing)
                TextField("Split", text: $draft.split).focused($typing)
            }
            Picker("Format", selection: $draft.format) {
                ForEach(Train.formats, id: \.0) { Text($0.1).tag($0.0) }
            }
            TextField("Evaluation split (optional, or auto)", text: $draft.evalSplit).focused($typing)
        } header: { Text("Dataset") } footer: { Text("CSV, JSONL, JSON, Parquet, TXT or MD, up to 512 MB.") }
    }

    private var output: some View {
        Section("Output") {
            Label("LoRA adapter, always", systemImage: "checkmark").foregroundStyle(Theme.secondary)
            Toggle("Merged model in the Spark Library", isOn: $draft.merged)
            Picker("GGUF", selection: $draft.gguf) {
                ForEach(Train.ggufs, id: \.0) { Text($0.1).tag($0.0) }
            }
        }
    }

    @ViewBuilder private var parameters: some View {
        Section {
            TextField("Run name (lowercase, digits, . _ -)", text: $draft.name).focused($typing).autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .accessibilityIdentifier("train.name")
            Toggle("Count in steps, not epochs", isOn: $draft.useSteps)
            if draft.useSteps {
                Stepper("Steps: \(draft.maxSteps)", value: $draft.maxSteps, in: 1...100_000, step: 10)
            } else {
                Stepper("Epochs: \(draft.epochs.formatted())", value: $draft.epochs, in: 1...100, step: 1)
            }
            Stepper("Context: \(draft.context)", value: $draft.context, in: 256...262_144, step: 256)
            LabeledContent("Learning rate") {
                TextField("0.0002", value: $draft.lr, format: .number).multilineTextAlignment(.trailing).focused($typing)
            }
            DisclosureGroup("Advanced", isExpanded: $advanced) {
                Stepper("Batch size: \(draft.batch)", value: $draft.batch, in: 1...128)
                Stepper("Gradient accumulation: \(draft.gradAccum)", value: $draft.gradAccum, in: 1...256)
                if draft.method != "full" {
                    Stepper("LoRA rank: \(draft.rank)", value: $draft.rank, in: 1...512, step: 8)
                    Stepper("LoRA alpha: \(draft.alpha)", value: $draft.alpha, in: 1...1024, step: 8)
                    LabeledContent("LoRA dropout") {
                        TextField("0", value: $draft.dropout, format: .number).multilineTextAlignment(.trailing).focused($typing)
                    }
                }
                LabeledContent("Warmup ratio") {
                    TextField("0.03", value: $draft.warmupRatio, format: .number).multilineTextAlignment(.trailing).focused($typing)
                }
                Picker("Scheduler", selection: $draft.scheduler) {
                    ForEach(Train.schedulers, id: \.0) { Text($0.1).tag($0.0) }
                }
                LabeledContent("Weight decay") {
                    TextField("0.01", value: $draft.weightDecay, format: .number).multilineTextAlignment(.trailing).focused($typing)
                }
                LabeledContent("Seed") {
                    TextField("3407", value: $draft.seed, format: .number).multilineTextAlignment(.trailing).focused($typing)
                }
                Toggle("Packing", isOn: $draft.packing)
                Toggle("Train on responses only", isOn: $draft.trainOnResponses)
            }
            Button("Reset to defaults") { let keep = (draft.model, draft.file); draft = Train.Draft(); (draft.model, draft.file) = keep }
                .foregroundStyle(Theme.secondary)
        } header: { Text("Parameters") }
    }

    @ViewBuilder private func preview(_ s: Train.State) -> some View {
        Section {
            VStack(alignment: .leading, spacing: Space.xs) {
                if !draft.canStart {
                    Text("Pick a model and a dataset to see what the run needs.").foregroundStyle(Theme.secondary)
                } else if let planError {
                    Text(planError).foregroundStyle(Theme.danger)
                } else if let p = plan {
                    Text(p.headline).font(Typo.bodyStrong).foregroundStyle(p.refused ? Theme.danger : Theme.ink)
                    if let n = p.needGB { Text("Needs about \(n) GB on the Spark").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    if !p.why.isEmpty { Text(Self.sentence(p.why)).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                } else {
                    ProgressView()
                }
            }
            .padding(.vertical, Space.xs)
            Button { Task { await start() } } label: {
                HStack {
                    if sending { ProgressView().tint(Theme.onAccent) }
                    Text(sending ? "Sending…" : s.runs.contains(where: \.isActive) ? "Queue training" : "Start training").font(Typo.bodyStrong)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.borderedProminent).tint(Theme.brand)
            .disabled(!draft.canStart || sending || plan?.refused == true || !s.controls)
            .accessibilityIdentifier("train.start")
        } header: { Text("Run preview") } footer: {
            if !s.controls { Text("This server has no Spark Console token: it can watch runs, not start them.") }
        }
    }

    /// "pauses x" as "Pauses x.".
    static func sentence(_ s: String) -> String {
        guard let f = s.first else { return s }
        return String(f).uppercased() + String(s.dropFirst()) + (s.hasSuffix(".") ? "" : ".")
    }

    // MARK: Current run

    @ViewBuilder private func current(_ s: Train.State) -> some View {
        if let r = s.current {
            runDetail(r, full: true)
        } else {
            Section {
                Text("No run is training. Start one from Configure; it shows here with its loss curve.")
                    .foregroundStyle(Theme.secondary)
            }
        }
        let queued = s.runs.filter { $0.state == "queued" && $0.id != s.current?.id }
        if !queued.isEmpty {
            Section("Waiting") { ForEach(queued) { r in Text(r.name) } }
        }
    }

    @ViewBuilder private func runDetail(_ r: Train.Run, full: Bool) -> some View {
        Section {
            HStack(spacing: Space.s) {
                StatusDot(color: r.state == "done" ? Theme.success : r.state == "failed" ? Theme.danger : r.isActive ? Theme.warn : Theme.idle,
                          pulsing: r.isActive)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(Typo.bodyStrong)
                    Text("\(r.model.split(separator: "/").last.map(String.init) ?? r.model) · \(Train.methodLabel(r.method)) · \(r.node)")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: Space.s)
                if r.isActive && r.state != "restoring" && state?.controls == true {
                    Button("Stop") { confirmStop = r }.buttonStyle(.bordered).accessibilityIdentifier("train.stop")
                }
            }
            if let p = r.progress { ProgressView(value: p) }
            stats(r)
            if !r.error.isEmpty { Text(r.error).font(Typo.footnote).foregroundStyle(Theme.danger) }
            if !r.note.isEmpty { Text(r.note).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            if !r.why.isEmpty && r.isActive { Text(r.why).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
        if full && r.metrics.contains(where: { $0.loss != nil }) {
            Section("Loss") { lossChart(r.metrics).frame(height: 180).padding(.vertical, Space.xs) }
        }
        if !r.outputs.isEmpty {
            Section("Outputs") {
                ForEach(r.outputs, id: \.0) { label, path in
                    LabeledContent(label) { Text(path).font(Typo.codeSmall).textSelection(.enabled) }
                }
            }
        }
        Section {
            if r.isActive { Button { logFor = r } label: { Label("Log", systemImage: "text.alignleft") } }
            Button {
                draft = Train.Draft(config: r.config, bases: state?.bases ?? [])
                tab = Train.Tab.configure.rawValue
                detail = nil
            } label: { Label("Reuse settings", systemImage: "arrow.uturn.backward") }
        }
    }

    @ViewBuilder private func stats(_ r: Train.Run) -> some View {
        let raw: [(String, String?)] = [
            ("Loss", r.loss.map { String(format: "%.3f", $0) }),
            ("Eval loss", r.evalLoss.map { String(format: "%.3f", $0) }),
            ("Final loss", r.trainLoss.map { String(format: "%.3f", $0) }),
            ("Epoch", r.epoch.map { String(format: "%.2f", $0) }),
            ("Time left", r.isActive ? r.etaS.map(Train.duration) : nil),
            ("GPU memory", r.memGB.map { String(format: "%.1f GB", $0) }),
        ]
        let items: [(String, String)] = raw.compactMap { pair in pair.1.map { (pair.0, $0) } }
        if !items.isEmpty {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), alignment: .leading)], alignment: .leading, spacing: Space.s) {
                ForEach(items, id: \.0) { k, v in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(k).font(Typo.caption).foregroundStyle(Theme.tertiary)
                        Text(v).font(Typo.bodyStrong).monospacedDigit()
                    }
                }
            }
            .padding(.vertical, Space.xs)
        }
    }

    private func lossChart(_ points: [Train.Point]) -> some View {
        Chart {
            ForEach(points.filter { $0.loss != nil }) { p in
                LineMark(x: .value("Step", p.step), y: .value("Loss", p.loss ?? 0), series: .value("Kind", "Training"))
                    .foregroundStyle(Theme.brand)
            }
            ForEach(points.filter { $0.evalLoss != nil }) { p in
                PointMark(x: .value("Step", p.step), y: .value("Loss", p.evalLoss ?? 0))
                    .foregroundStyle(Theme.warn)
            }
        }
        .chartXAxisLabel("Step")
        .accessibilityIdentifier("train.chart")
    }

    // MARK: History

    @ViewBuilder private func history(_ s: Train.State) -> some View {
        if s.finished.isEmpty {
            Section { Text("No finished run yet.").foregroundStyle(Theme.secondary) }
        } else {
            Section {
                ForEach(s.finished) { r in
                    Button { detail = r } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                                Text([r.title, r.ended.map { Date(timeIntervalSince1970: $0).formatted(date: .abbreviated, time: .shortened) },
                                      (r.trainLoss ?? r.loss).map { String(format: "loss %.3f", $0) }].compactMap { $0 }.joined(separator: " · "))
                                    .font(Typo.footnote).foregroundStyle(r.state == "failed" ? Theme.danger : Theme.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
                        }
                    }
                    .swipeActions {
                        if s.controls {
                            Button("Delete", role: .destructive) { Task { await act("Run removed; its outputs stay on the Spark.") { try await Train.delete(store.rpc, id: r.id) } } }
                        }
                    }
                    .contextMenu {
                        if s.controls {
                            Button("Delete", role: .destructive) { Task { await act("Run removed; its outputs stay on the Spark.") { try await Train.delete(store.rpc, id: r.id) } } }
                        }
                    }
                }
            } footer: { Text("Deleting a run forgets it here; its adapter and merged model stay on the Spark.") }
        }
    }
}

/// The Unsloth Studio container's last lines while a run is active.
struct TrainLogView: View {
    @Environment(HarnessStore.self) private var store
    var run: Train.Run
    @State private var lines: [String] = []
    @State private var note: String?

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if let note { Text(note).foregroundStyle(Theme.secondary).padding(Space.m) }
                        ForEach(Array(lines.enumerated()), id: \.offset) { i, l in
                            Text(l).font(Typo.codeSmall).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).id(i)
                        }
                    }
                    .padding(Space.m)
                }
                .onChange(of: lines.count) { _, n in if n > 0 { proxy.scrollTo(n - 1, anchor: .bottom) } }
            }
            .navigationTitle("Log: \(run.name)").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .toolbar { DoneToolbarItem() }
            #endif
            .task {
                while !Task.isCancelled {
                    if let got = try? await Train.log(store.rpc, id: run.id) { lines = got.lines; note = got.note }
                    try? await Task.sleep(for: .seconds(3))
                }
            }
        }
    }
}

/// The YAML text Save YAML writes to Files.
struct TrainYAMLFile: FileDocument {
    static var readableContentTypes: [UTType] { [TrainYAML.type, .plainText] }
    var text = ""

    init(text: String = "") { self.text = text }

    init(configuration: ReadConfiguration) throws {
        text = configuration.file.regularFileContents.map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}
