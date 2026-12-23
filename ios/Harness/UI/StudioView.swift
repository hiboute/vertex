import AVKit
import PhotosUI
import SwiftUI

/// The Studio page as a native screen: the studio's state with Start and Stop,
/// a composer (Image, Edit an image, Video, Video from an image; the model of
/// each tab, uncensored ones included; start image; Improve prompt with the
/// Sparks helpers, Describe picture; shape, quality, length, More), and the
/// person's images and videos with their progress. Same routes and words as the
/// web page (plugins/studio). Refreshes every 3 s while open.
struct StudioView: View {
    #if os(macOS)
    @Environment(\.macPageMetrics) private var metrics
    #endif
    @Environment(HarnessStore.self) private var store
    @State private var state: Studio.State?
    @State private var catalog: Studio.Catalog?
    @State private var jobs: [Studio.Job] = []
    @State private var total = 0
    @State private var error: String?
    @State private var notice: String?

    @State private var tab = Studio.Tab.image.rawValue
    @State private var draft: Studio.Draft?
    /// The start image as picked, for its preview (the harness keeps its own copy).
    @State private var imageData: Data?
    @State private var photo: PhotosPickerItem?
    @State private var uploading = false
    @State private var promptModel: String?
    @State private var writing: String?
    @State private var undo: String?
    @State private var sending = false
    @State private var more = false
    @State private var confirmStop = false
    @State private var viewing: Viewing?
    @FocusState private var promptFocused: Bool
    /// The gallery's tab (Studio.Filter) and search.
    @State private var filter = Studio.Filter.all.rawValue
    @State private var query = ""
    /// How many jobs to read; Show more adds 60.
    @State private var limit = 60
    /// Failed or cancelled jobs cleared from the queue on this device.
    @State private var cleared = Studio.loadCleared()
    @State private var bench: Studio.Bench?
    @State private var benchNote: String?
    @State private var benchPick: String?
    @State private var benchStarting = false
    @State private var confirmDelete: Studio.Job?

    struct Viewing: Identifiable {
        var job: Studio.Job
        var output: Studio.Output
        var run: String? = nil
        var id: String { (run ?? "") + output.id }
    }

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("studio.error") }
                    if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success) }
                    #if os(macOS)
                    // The web's order: the prompt card first, then the studio's state, then the gallery.
                    if let c = catalog, draft != nil { composer(c) }
                    if let s = state { statusSection(s) }
                    #else
                    if let s = state { statusSection(s) }
                    if let c = catalog, draft != nil { composer(c) }
                    #endif
                    if catalog != nil { queueSection }
                    if catalog != nil { gallery }
                }
                .dsRows()
            }
            .dsGroupedList()
            .overlay { if state == nil && error == nil { ProgressView() } }
            .refreshable { await load(all: true) }
            .navigationTitle("Studio").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .toolbar {
                DoneToolbarItem()
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button { promptFocused = false } label: { Image(systemName: "keyboard.chevron.compact.down") }
                        .accessibilityLabel("Hide keyboard")
                }
            }
            .pageActions(refresh: { await load(all: true) }) {
                if let url = state?.comfyURL, state?.isReady == true {
                    Link(destination: url) { Image(systemName: "arrow.up.right.square") }
                        .accessibilityLabel("Full studio")
                }
            }
            #endif
            .macPageHeader("Studio", subtitle: "Images and videos on the Sparks, through ComfyUI") {
                if let url = state?.comfyURL, state?.isReady == true {
                    Link(destination: url) { Label("Full studio", systemImage: "arrow.up.right.square") }
                }
            }
            .task {
                await load(all: true)
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(3))
                    await load(all: false)
                }
            }
            .onChange(of: tab) { _, t in pickTab(t) }
            .onChange(of: photo) { _, item in if let item { Task { await usePhoto(item) } } }
            .confirmationDialog("Stop the studio?", isPresented: $confirmStop, titleVisibility: .visible) {
                Button("Stop studio", role: .destructive) { Task { await act("Stopping the studio.") { try await Studio.stop(store.rpc) } } }
            } message: {
                let n = jobs.filter(\.isActive).count
                Text(n > 0 ? "\(n) job(s) still run or wait, they will wait for the next start." : "The LLM comes back on the Sparks in about 3 min.")
            }
            .sheet(item: $viewing) { v in StudioViewer(job: v.job, output: v.output, run: v.run).dsSheet() }
            .task(id: filter) {
                guard filter == Studio.Filter.bench.rawValue else { return }
                await loadBench()
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(10))
                    if bench?.running == true { await loadBench() }
                }
            }
            .confirmationDialog("Delete this result and its files?", isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } }),
                                titleVisibility: .visible, presenting: confirmDelete) { j in
                Button("Delete", role: .destructive) { Task { await act(nil) { try await Studio.delete(store.rpc, id: j.id) } } }
            }
        }
    }

    // MARK: Loading

    private func load(all: Bool) async {
        #if DEBUG
        if Demo.isOn {
            state = Demo.studioState; catalog = Demo.studioCatalog; jobs = Demo.studioJobs + Demo.studioMoreJobs; total = jobs.count
            if draft == nil { pickTab(tab) }
            return
        }
        #endif
        do {
            async let s = Studio.state(store.rpc)
            async let j = Studio.jobs(store.rpc, limit: limit)
            if all || catalog == nil {
                let c = try await Studio.catalog(store.rpc)
                catalog = c
                if promptModel == nil { promptModel = c.promptModels.first?.id }
                if draft == nil { pickTab(c.tabs.contains { $0.rawValue == tab } ? tab : c.tabs.first?.rawValue ?? tab) }
            }
            state = try await s
            (jobs, total) = try await j
            error = nil
        } catch let e {
            if state == nil || catalog == nil { error = e.localizedDescription }
        }
    }

    private func act(_ done: String?, _ call: () async throws -> Void) async {
        #if DEBUG
        if Demo.isOn { notice = done; return }
        #endif
        do {
            try await call()
            notice = done
            error = nil
            await load(all: false)
        } catch let e { error = e.localizedDescription; notice = nil }
    }

    // MARK: Status

    @ViewBuilder private func statusSection(_ s: Studio.State) -> some View {
        Section {
            HStack(spacing: Space.s) {
                StatusDot(color: s.isReady ? Theme.success : s.isOff ? Theme.idle : s.isChanging ? Theme.warn : Theme.danger,
                          pulsing: s.isChanging)
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.title).font(Typo.bodyStrong)
                    if let n = s.note { Text(n).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                    if let f = s.fallbackLabel, s.isReady || s.isChanging, s.plan == "fallback" {
                        Text("\(f) answers chats meanwhile").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    if s.queueRunning + s.queuePending > 0 {
                        Text("\(s.queueRunning) running · \(s.queuePending) waiting").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    if !s.error.isEmpty { Text(s.error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
                Spacer(minLength: Space.s)
                if s.controls {
                    if s.isOff || s.state == "unknown" {
                        Button("Start") { Task { await act("Starting the studio (about 2 min).") { try await Studio.start(store.rpc) } } }
                            .buttonStyle(.borderedProminent).tint(Theme.brand)
                            .accessibilityIdentifier("studio.start")
                    } else if s.isReady {
                        Button("Stop") { confirmStop = true }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("studio.stop")
                    } else {
                        ProgressView()
                    }
                }
            }
            .padding(.vertical, Space.xs)
            .macCard()
            if !s.controls {
                Text("Only an admin with the console token can start it; your jobs wait for the next start.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        }
    }

    // MARK: Composer

    private func pickTab(_ raw: String) {
        guard let c = catalog, let t = Studio.Tab(rawValue: raw) else { return }
        let list = c.presets(in: t)
        guard !list.isEmpty else { return }
        if let d = draft, d.preset.tab == t { return }
        // The same engine in the other tab when there is one, else the tab's first model.
        let next = draft.flatMap { d in list.first { $0.engine == d.preset.engine && $0.uncensored == d.preset.uncensored } } ?? list[0]
        draft = draft.map { $0.switched(to: next) } ?? Studio.Draft(next)
        if !next.image { imageData = nil; draft?.image = nil }
    }

    private var draftBinding: Binding<Studio.Draft> {
        Binding(get: { draft ?? Studio.Draft(catalog!.presets[0]) }, set: { draft = $0 })
    }

    @ViewBuilder private func composer(_ c: Studio.Catalog) -> some View {
        let d = draftBinding
        let p = d.wrappedValue.preset
        Section {
            #if os(macOS)
            VStack(alignment: .leading, spacing: 12) { composerRows(c, d, p) }.macCard()
            #else
            composerRows(c, d, p)
            #endif
        } footer: {
            VStack(alignment: .leading, spacing: 2) {
                if d.wrappedValue.missingImage { Text("\(p.label) needs a start image.") }
                Text(p.description.isEmpty ? p.meta : "\(p.description) \(p.meta).")
            }
        }
    }

    @ViewBuilder private func composerRows(_ c: Studio.Catalog, _ d: Binding<Studio.Draft>, _ p: Studio.Preset) -> some View {
            #if os(macOS)
            // The web's card: the prompt on top, then the tabs and the models as cards.
            TextField(p.tab == .edit ? "Describe what to change in the image" : "Describe an image or a video",
                      text: d.prompt, axis: .vertical)
                .textFieldStyle(.plain).font(.ui(size: 14))
                .lineLimit(3...10)
                .focused($promptFocused)
                .accessibilityIdentifier("studio.prompt")
            Segmented(options: c.tabs.map { ($0.rawValue, $0.short) }, selection: $tab)
                .accessibilityIdentifier("studio.tabs")
            Text("MODEL").font(.ui(size: 11, weight: .medium)).foregroundStyle(Theme.tertiary)
            modelCards(c, current: p)
            if p.image { startImage(p) }
            promptHelp(c, preset: p)
            knobs(d)
            HStack {
                Spacer()
                generateButton(d)
            }
            #else
            Segmented(options: c.tabs.map { ($0.rawValue, $0.short) }, selection: $tab)
                .accessibilityIdentifier("studio.tabs")
            modelMenu(c, current: p)
            if p.image { startImage(p) }
            VStack(alignment: .leading, spacing: Space.s) {
                TextField(p.tab == .edit ? "Describe what to change in the image" : "Describe an image or a video",
                          text: d.prompt, axis: .vertical)
                    .lineLimit(3...10)
                    .focused($promptFocused)
                    .accessibilityIdentifier("studio.prompt")
                promptHelp(c, preset: p)
            }
            knobs(d)
            Button { Task { await send() } } label: {
                HStack {
                    if sending { ProgressView().tint(Theme.onAccent) }
                    Text(sending ? "Sending…" : state?.isOff == true && state?.controls == true ? "Start and generate" : "Generate")
                        .font(Typo.bodyStrong)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.borderedProminent).tint(Theme.brand)
            .disabled(!d.wrappedValue.canSend || sending || uploading)
            .accessibilityIdentifier("studio.generate")
            #endif
    }

    #if os(macOS)
    private func generateButton(_ d: Binding<Studio.Draft>) -> some View {
        Button { Task { await send() } } label: {
            HStack(spacing: 6) {
                if sending { ProgressView().controlSize(.small) }
                Text(sending ? "Sending…" : state?.isOff == true && state?.controls == true ? "Start and generate" : "Generate")
            }
        }
        .buttonStyle(.ds(.primary, height: 32))
        .disabled(!d.wrappedValue.canSend || sending || uploading)
        .accessibilityIdentifier("studio.generate")
    }

    /// The tab's models as selectable cards, as the web's MODEL row.
    private func modelCards(_ c: Studio.Catalog, current p: Studio.Preset) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(c.presets(in: p.tab)) { m in
                    let on = m.id == p.id
                    Button { draft = draft?.switched(to: m) } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(m.label).font(.ui(size: 12, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(2)
                            Text(m.meta).font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(2)
                            if m.uncensored { Tag(text: "uncensored") }
                        }
                        .padding(10).frame(width: 170, height: 76, alignment: .topLeading)
                        .background(on ? Theme.accentTint.opacity(0.5) : Theme.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(on ? Theme.brand : Theme.hairline, lineWidth: on ? 1.5 : 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(1)
        }
        .accessibilityIdentifier("studio.model")
    }
    #endif

    private func modelMenu(_ c: Studio.Catalog, current p: Studio.Preset) -> some View {
        Menu {
            ForEach(c.presets(in: p.tab)) { m in
                Button { draft = draft?.switched(to: m) } label: {
                    if m.id == p.id { Label(m.uncensored ? "\(m.label) (uncensored)" : m.label, systemImage: "checkmark") }
                    else { Text(m.uncensored ? "\(m.label) (uncensored)" : m.label) }
                }
            }
        } label: {
            HStack(spacing: Space.s) {
                Image(systemName: p.isVideo ? "film" : "photo").foregroundStyle(Theme.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Space.xs) {
                        Text(p.label).font(Typo.body).foregroundStyle(Theme.ink)
                        if p.uncensored { Tag(text: "uncensored") }
                    }
                    Text(p.meta).font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.up.chevron.down").font(Typo.footnote).foregroundStyle(Theme.tertiary)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityIdentifier("studio.model")
    }

    @ViewBuilder private func startImage(_ p: Studio.Preset) -> some View {
        HStack(spacing: Space.m) {
            Group {
                if let imageData, let ui = UIImage(data: imageData) {
                    Image(uiImage: ui).resizable().scaledToFill()
                } else if let id = draft?.image {
                    StudioThumb(id: id, filename: id + ".jpg", kind: "image")
                } else {
                    Theme.sunken.overlay { Image(systemName: "photo.badge.plus").foregroundStyle(Theme.secondary) }
                }
            }
            .frame(width: 56, height: 56)
            .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text("Start image").font(Typo.body)
                Text(uploading ? "Uploading…" : draft?.image == nil ? (p.needsImage ? "Needed" : "Optional") : "Ready")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 4)
            if draft?.image != nil {
                Button { draft?.image = nil; imageData = nil; photo = nil } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.secondary)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Remove the start image")
            }
            PhotosPicker(selection: $photo, matching: .images) {
                Text(draft?.image == nil ? "Choose" : "Change")
            }
            .buttonStyle(.bordered)
            .disabled(uploading)
            .accessibilityIdentifier("studio.pickImage")
        }
    }

    @ViewBuilder private func promptHelp(_ c: Studio.Catalog, preset p: Studio.Preset) -> some View {
        let busy = writing != nil
        ScrollView(.horizontal) {
            HStack(spacing: Space.s) {
                if c.promptModels.count > 1 {
                    Menu {
                        Section("Improve prompt with") {
                            ForEach(c.promptModels) { m in
                                Button { promptModel = m.id; Task { await improve() } } label: {
                                    if m.id == promptModel { Label(helperLabel(m), systemImage: "checkmark") } else { Text(helperLabel(m)) }
                                }
                            }
                        }
                    } label: {
                        Label("Improve prompt", systemImage: "wand.and.stars")
                    } primaryAction: { Task { await improve() } }
                    .accessibilityIdentifier("studio.improve")
                } else {
                    Button { Task { await improve() } } label: { Label("Improve prompt", systemImage: "wand.and.stars") }
                        .accessibilityIdentifier("studio.improve")
                }
                if draft?.image != nil {
                    Button { Task { await describe() } } label: { Label("Describe picture", systemImage: "text.viewfinder") }
                        .accessibilityIdentifier("studio.describe")
                }
                if let before = undo {
                    Button { draft?.prompt = before; undo = nil } label: { Label("Undo", systemImage: "arrow.uturn.backward") }
                }
            }
            .buttonStyle(.bordered).controlSize(.small)
            .disabled(busy)
        }
        .scrollIndicators(.hidden)
        if let w = writing {
            HStack(spacing: Space.s) { ProgressView().controlSize(.small); Text(w).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
    }

    private func helperLabel(_ m: Studio.PromptModel) -> String {
        m.helper ? "\(m.label) (Sparks, loads on demand)" : m.label
    }

    @ViewBuilder private func knobs(_ d: Binding<Studio.Draft>) -> some View {
        let p = d.wrappedValue.preset
        if !p.aspects.isEmpty {
            Segmented(options: p.aspects.map { ($0, Studio.aspectLabel($0)) },
                      selection: Binding(get: { d.wrappedValue.aspect ?? p.aspects[0] }, set: { d.wrappedValue.aspect = $0 }))
                .accessibilityIdentifier("studio.aspect")
        }
        if !p.qualities.isEmpty {
            Segmented(options: p.qualities.map { ($0, Studio.qualityLabel($0)) },
                      selection: Binding(get: { d.wrappedValue.quality ?? p.qualities[0] }, set: { d.wrappedValue.quality = $0 }))
                .accessibilityIdentifier("studio.quality")
        }
        if let r = p.seconds {
            Stepper(value: Binding(get: { d.wrappedValue.seconds ?? r.min }, set: { d.wrappedValue.seconds = $0 }), in: r.min...r.max) {
                HStack { Text("Length"); Spacer(); Text("\(d.wrappedValue.seconds ?? r.min) s").foregroundStyle(Theme.secondary) }
            }
            .accessibilityIdentifier("studio.length")
        }
        DisclosureGroup("More", isExpanded: $more) {
            if p.negative {
                TextField("Negative prompt: what to avoid", text: d.negative, axis: .vertical).lineLimit(1...4)
            }
            HStack {
                Text("Seed")
                TextField("random", text: d.seed)
                    .multilineTextAlignment(.trailing)
                    .keyboardType(.numberPad)
                    .accessibilityIdentifier("studio.seed")
            }
            if p.enhance {
                Picker("Rewrite before render", selection: d.rewrite) {
                    ForEach(Studio.rewrites, id: \.0) { Text($0.1).tag($0.0) }
                }
                Text("The rewriter runs inside ComfyUI on the Spark and adds about a minute; Auto uses it only for prompts under 25 words.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
        }
        .accessibilityIdentifier("studio.more")
    }

    // MARK: Actions

    private func usePhoto(_ item: PhotosPickerItem) async {
        guard let raw = try? await item.loadTransferable(type: Data.self), let jpeg = ImageResize.jpeg(raw, maxSide: 2048) else {
            error = "That photo could not be read."
            return
        }
        await setStartImage(jpeg)
    }

    private func setStartImage(_ jpeg: Data, mediaType: String = "image/jpeg") async {
        imageData = jpeg
        uploading = true
        defer { uploading = false }
        #if DEBUG
        if Demo.isOn { draft?.image = "demo-upload"; return }
        #endif
        do {
            let id = try await Studio.upload(store.rpc, data: jpeg, mediaType: mediaType)
            draft?.image = id
            error = nil
        } catch let e { error = e.localizedDescription; imageData = nil }
    }

    /// Improve prompt: a Sparks helper that is still loading answers "loading";
    /// ask again every 10 s, as the web page does, for up to about 5 min.
    private func improve() async {
        guard let d = draft, !d.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            error = "Type an idea first."
            return
        }
        await write("Improving…") {
            try await Studio.improve(store.rpc, preset: d.preset.id, prompt: d.prompt, image: d.preset.image ? d.image : nil, model: promptModel)
        }
    }

    private func describe() async {
        guard let d = draft, let image = d.image else { return }
        let model = catalog?.promptModels.first { $0.id == promptModel && $0.helper && $0.vision }?.id
        await write("Describing…") {
            try await Studio.describe(store.rpc, image: image, video: d.preset.isVideo, model: model)
        }
    }

    private func write(_ busy: String, _ call: () async throws -> Studio.Written) async {
        writing = busy
        defer { writing = nil }
        #if DEBUG
        if Demo.isOn { undo = draft?.prompt; draft?.prompt = Demo.studioImproved; notice = "Prompt improved. Check it, then Generate."; return }
        #endif
        for _ in 0..<30 {
            do {
                switch try await call() {
                case .prompt(let text):
                    guard !text.isEmpty else { error = "The model wrote nothing. Try again."; return }
                    undo = draft?.prompt
                    draft?.prompt = text
                    notice = "Prompt written. Check it, then Generate."
                    error = nil
                    return
                case .loading(let why):
                    writing = why.isEmpty ? "Loading the model on the Sparks…" : why
                    try? await Task.sleep(for: .seconds(10))
                }
            } catch let e { error = e.localizedDescription; return }
        }
        error = "The model on the Sparks took too long to load. Try again in a minute."
    }

    private func send() async {
        guard let d = draft, d.canSend else { return }
        promptFocused = false
        sending = true
        defer { sending = false }
        let autoStart = state?.isOff == true && state?.controls == true
        await act("\(d.preset.label) queued.") { _ = try await Studio.create(store.rpc, d.body(autoStart: autoStart)) }
    }

    private func reuse(_ j: Studio.Job) {
        guard let p = catalog?.presets.first(where: { $0.id == j.preset }) else { return }
        var d = Studio.Draft(p)
        let v = j.params
        d.prompt = v["prompt"]?.string ?? ""
        d.negative = v["negative"]?.string ?? ""
        if let a = v["aspect"]?.string { d.aspect = a }
        if let q = v["quality"]?.string { d.quality = q }
        if let s = v["seconds"]?.int { d.seconds = s }
        if let s = v["seed"]?.double { d.seed = String(Int64(s)) }
        if let r = v["rewrite"]?.string { d.rewrite = r }
        d.image = p.image ? j.inputId : nil
        imageData = nil
        tab = p.tab.rawValue
        draft = d
        notice = "Settings copied to the composer."
    }

    // MARK: Queue

    /// What runs or waits, oldest first, and the failed or cancelled jobs not cleared yet.
    @ViewBuilder private var queueSection: some View {
        let q = Studio.Queue(jobs, cleared: cleared)
        if !q.isEmpty {
            Section {
                ForEach(q.rows) { j in
                    StudioQueueRow(job: j,
                                   cancel: { Task { await act(nil) { try await Studio.cancel(store.rpc, id: j.id) } } },
                                   retry: { Task { await retry(j) } },
                                   clear: { cleared = Studio.clear([j.id], from: cleared, jobs: jobs) })
                }
            } header: {
                HStack {
                    Text("Queue · \(q.running) running · \(q.waiting) waiting")
                    Spacer()
                    if !q.ended.isEmpty {
                        Button("Clear finished") { cleared = Studio.clear(q.ended.map(\.id), from: cleared, jobs: jobs) }
                            .font(Typo.footnote)
                            .accessibilityIdentifier("studio.queue.clearAll")
                    }
                }
            }
            .accessibilityIdentifier("studio.queue")
        }
    }

    private func retry(_ j: Studio.Job) async {
        var body = j.retryBody
        if state?.isOff == true && state?.controls == true, case .object(var o) = body { o["autoStart"] = true; body = .object(o) }
        await act("\(j.label) queued.") { _ = try await Studio.create(store.rpc, body) }
        cleared = Studio.clear([j.id], from: cleared, jobs: jobs)
    }

    // MARK: Gallery

    @ViewBuilder private var gallery: some View {
        let all = Studio.entries(jobs)
        let f = Studio.Filter(rawValue: filter) ?? .all
        let shown = Studio.shown(all, filter: f, query: query)
        Section {
            StudioFilterChips(counts: { Studio.count(all, $0) }, selection: $filter)
                .accessibilityIdentifier("studio.filter")
            if f == .bench {
                StudioBenchRows(bench: bench, note: benchNote, starting: benchStarting, pick: $benchPick,
                                start: { Task { await startBench() } },
                                open: { run, c, name, o in openBench(run, c, name, o) })
            } else {
                HStack(spacing: Space.s) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
                    TextField("Search prompts", text: $query)
                        .accessibilityIdentifier("studio.search")
                    if !query.isEmpty {
                        Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.tertiary) }
                            .buttonStyle(.borderless).accessibilityLabel("Clear the search")
                    }
                }
                if shown.isEmpty {
                    Text(all.outputs.isEmpty && f != .input ? "Nothing here yet. Type a prompt above and press Generate." : "Nothing matches.")
                        .foregroundStyle(Theme.secondary)
                }
                #if os(macOS)
                // The web's gallery: a grid of tiles.
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: metrics.available <= 760 ? 2 : 4), spacing: 10) {
                    ForEach(shown) { e in tile(e).contextMenu { entryMenu(e) } }
                }
                #else
                ForEach(shown) { e in
                    StudioEntryRow(entry: e)
                        .onTapGesture { open(e) }
                        .swipeActions(edge: .trailing) {
                            if !e.isInput { Button("Delete", role: .destructive) { confirmDelete = e.job } }
                        }
                        .contextMenu { entryMenu(e) }
                }
                #endif
                if total > jobs.count {
                    Button("Show more") { limit += 60; Task { await load(all: false) } }
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("studio.showMore")
                }
            }
        } header: {
            Text(total > jobs.count ? "Your images and videos (latest \(jobs.count) of \(total))" : "Your images and videos")
        }
    }

    private func open(_ e: Studio.Entry) {
        viewing = Viewing(job: e.job, output: e.output)
    }

    private func openBench(_ run: Studio.BenchRun, _ c: Studio.BenchCase, _ name: String, _ o: Studio.Output) {
        let v = c.variants[name]
        guard let job = Studio.Job(["id": .string("bench-\(c.id)-\(name)"), "preset": .string(c.preset),
                                    "label": .string("\(c.title) · \(Studio.variantLabel(name))"),
                                    "params": ["prompt": .string(v?.prompt ?? c.idea)]]) else { return }
        viewing = Viewing(job: job, output: o, run: run.run)
    }

    #if os(macOS)
    /// A gallery tile: the picture, the prompt and how it was made under it.
    private func tile(_ e: Studio.Entry) -> some View {
        let j = e.job
        return VStack(alignment: .leading, spacing: 6) {
            StudioThumb(id: e.output.id, filename: e.output.filename, kind: e.output.kind)
                .frame(maxWidth: .infinity).aspectRatio(4 / 3, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(alignment: .center) {
                    if e.output.kind == "video" { Image(systemName: "play.circle.fill").font(.ui(size: 28)).foregroundStyle(.white).shadow(radius: 3) }
                }
            Text(j.prompt.isEmpty ? j.label : j.prompt).font(.ui(size: 12)).foregroundStyle(Theme.ink).lineLimit(2)
            Text(e.isInput ? "Start image of \(j.label)" : [j.label, j.status].joined(separator: " · "))
                .font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
        }
        .contentShape(Rectangle())
        .onTapGesture { open(e) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("studio.entry.\(e.key)")
    }
    #endif

    @ViewBuilder private func entryMenu(_ e: Studio.Entry) -> some View {
        let j = e.job
        Button("Open", systemImage: "eye") { open(e) }
        if !e.isInput { Button("Reuse settings", systemImage: "arrow.uturn.up") { reuse(j) } }
        if e.isImage {
            Button("Use as start image", systemImage: "photo.badge.arrow.down") { Task { await useEntry(e, tab: nil) } }
            Button("Edit this image", systemImage: "pencil") { Task { await useEntry(e, tab: .edit) } }
            Button("Animate this image", systemImage: "film") { Task { await useEntry(e, tab: .videoImage) } }
        }
        if !e.isInput {
            Button("Delete", systemImage: "trash", role: .destructive) { confirmDelete = j }
        }
    }

    /// An image of the gallery as the start image: a start image is used as it is,
    /// an output is uploaded again (outputs and start images are separate files).
    /// `tab` nil keeps the current model when it takes a start image, else opens Edit.
    private func useEntry(_ e: Studio.Entry, tab next: Studio.Tab?) async {
        let current = draft?.preset
        let target = next ?? (current?.image == true ? current!.tab : .edit)
        if next != nil || current?.image != true {
            guard let c = catalog else { return }
            let uncensored = c.presets.first { $0.id == e.job.preset }?.uncensored ?? false
            guard let p = c.presets(in: target).first(where: { $0.uncensored == uncensored }) ?? c.presets(in: target).first else { return }
            tab = target.rawValue
            draft = draft?.switched(to: p) ?? Studio.Draft(p)
            if target == .edit { draft?.prompt = "" }
        }
        if e.isInput {
            imageData = nil
            draft?.image = e.output.id
            notice = "Start image set."
            return
        }
        #if DEBUG
        if Demo.isOn { draft?.image = "demo-upload"; notice = "Start image set."; return }
        #endif
        do {
            let url = try await Studio.file(store.rpc, id: e.output.id, filename: e.output.filename)
            let data = try Data(contentsOf: url)
            let type = ["image/png", "image/jpeg", "image/webp"].contains(e.output.mediaType) ? e.output.mediaType : "image/png"
            await setStartImage(data, mediaType: type)
            if draft?.image != nil { notice = "Start image set." }
        } catch let err { error = err.localizedDescription }
    }

    // MARK: Test set

    private func loadBench() async {
        #if DEBUG
        if Demo.isOn { bench = Demo.studioBench; return }
        #endif
        do { bench = try await Studio.bench(store.rpc) } catch let e { benchNote = e.localizedDescription }
    }

    private func startBench() async {
        benchStarting = true
        defer { benchStarting = false }
        #if DEBUG
        if Demo.isOn { benchNote = "Test set started. It starts the studio if it is off; allow about 30 minutes."; return }
        #endif
        do {
            try await Studio.runBench(store.rpc)
            benchNote = "Test set started. It starts the studio if it is off; allow about 30 minutes."
            await loadBench()
        } catch let e { benchNote = e.localizedDescription }
    }
}

/// A small label in a capsule ("uncensored").
private struct Tag: View {
    var text: String
    var body: some View {
        Text(text).font(Typo.micro).foregroundStyle(Theme.warnText)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(Theme.warnTint, in: Capsule())
    }
}

/// A job's image, or the first frame of its video, from the harness (cached on disk).
struct StudioThumb: View {
    var id: String
    var filename: String
    var kind: String
    /// A test set run: the file comes from the run, not from the jobs.
    var run: String? = nil
    @Environment(HarnessStore.self) private var store
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFill() }
            else { Theme.sunken.overlay { Image(systemName: kind == "video" ? "film" : "photo").foregroundStyle(Theme.tertiary) } }
        }
        .task(id: id) {
            #if DEBUG
            if Demo.isOn { return }
            #endif
            guard image == nil, let url = try? await Studio.anyFile(store.rpc, run: run, id: id, filename: filename) else { return }
            image = kind == "video" ? await StudioThumb.frame(url) : UIImage(contentsOfFile: url.path)
        }
    }

    static func frame(_ url: URL) async -> UIImage? {
        let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: 320, height: 320)
        guard let (cg, _) = try? await gen.image(at: .zero) else { return nil }
        #if os(macOS)
        return NSImage(cgImage: cg, size: .zero)
        #else
        return UIImage(cgImage: cg)
        #endif
    }
}

/// One output full size: the image (zoom, share) or the video with sound (play, share).
struct StudioViewer: View {
    var job: Studio.Job
    var output: Studio.Output
    /// A test set run: the file comes from the run, not from the jobs.
    var run: String? = nil
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var url: URL?
    @State private var player: AVPlayer?
    @State private var image: UIImage?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                if let image {
                    ZoomableImage(image: image)
                } else if let player {
                    VideoPlayer(player: player).onAppear { player.play() }
                } else if let error {
                    Text(error).foregroundStyle(.white).padding()
                } else {
                    ProgressView().tint(.white)
                }
            }
            .safeAreaInset(edge: .bottom) {
                if !job.prompt.isEmpty {
                    Text(job.prompt).font(Typo.footnote).foregroundStyle(.white.opacity(0.85)).lineLimit(4)
                        .padding(Space.m).frame(maxWidth: .infinity, alignment: .leading)
                        .background(.black.opacity(0.6))
                }
            }
            .navigationTitle(job.label).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                if let url {
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.accessibilityLabel("Share")
                    }
                }
            }
        }
        .task {
            #if DEBUG
            if Demo.isOn { error = "Demo: no file."; return }
            #endif
            do {
                let u = try await Studio.anyFile(store.rpc, run: run, id: output.id, filename: output.filename)
                url = u
                if output.kind == "image" { image = UIImage(contentsOfFile: u.path) } else { player = AVPlayer(url: u) }
            } catch let e { error = e.localizedDescription }
        }
        .onDisappear { player?.pause() }
    }
}
