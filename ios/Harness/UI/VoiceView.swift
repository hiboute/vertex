import SwiftUI
import AVFoundation

/// The Voice page as a native screen (web: plugins/voicebox/voice-studio): pick
/// a Voicebox voice and the spoken language, type in French or English,
/// translate it on the Sparks if wanted (the translation shows in an editable
/// box before anything is spoken), then Generate; the history plays, shares,
/// retries and deletes takes. When the host has the voice catalog, + finds a
/// voice there and queues its creation; the queue shows here. + also records
/// your own voice and clones it (RecordVoiceSheet). Refreshes every
/// 2 s while a take is generating, every 3 s while a voice is being created.
struct VoiceView: View {
    #if os(macOS)
    @Environment(\.macPageMetrics) private var metrics
    #endif
    @Environment(HarnessStore.self) private var store
    @State private var flags: VoiceStudio.Enabled?
    @State private var state: VoiceStudio.State?
    @State private var jobs: VoiceStudio.Jobs?
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false

    @State private var voiceId = ""
    @State private var language = ""
    @State private var voiceboxEngine = ""
    @State private var text = ""

    @AppStorage("voice.translate") private var translateOn = false
    @AppStorage("voice.from") private var from = "auto"
    @State private var translated: String?
    /// The text and language the translation was made from.
    @State private var translatedFrom: (text: String, from: String, to: String)?
    @State private var translating = false

    @State private var player = VoicePlayer()
    @State private var finding = false
    @State private var recording = false
    @State private var writing = false
    /// The voice waiting for the delete confirmation.
    @State private var deleting: VoiceStudio.Voice?
    /// Voicebox does not answer (a model switch on the Sparks stopped it): Start voice service instead.
    @State private var off = false
    @State private var power: VoiceStudio.Power?
    @State private var powerError: String?
    @State private var sendingStart = false
    @State private var sentAt: Date?
    /// The Models card (download or delete Voicebox's models), as the web's Models button.
    @State private var showModels = Demo.isOn

    private var voice: VoiceStudio.Voice? {
        guard let s = state else { return nil }
        return s.voices.first { $0.id == voiceId } ?? s.voices.first
    }

    private var ttsEngine: String? { voiceboxEngine.isEmpty ? voice?.engine : voiceboxEngine }

    private var languages: [String] { state?.languages(for: ttsEngine) ?? [] }

    /// The spoken language: the one picked, else the voice's, if the engine speaks it.
    private var spoken: String {
        let wanted = language.isEmpty ? (voice?.language ?? "fr") : language
        if languages.contains(wanted) || languages.isEmpty { return wanted }
        return languages.contains("en") ? "en" : languages[0]
    }

    private var translateActive: Bool { (flags?.translate ?? false) && translateOn }
    private var stale: Bool {
        guard translateActive else { return false }
        guard let t = translatedFrom, translated != nil else { return true }
        return t.text != text.trimmingCharacters(in: .whitespacesAndNewlines) || t.to != spoken || t.from != from
    }
    private var toSpeak: String { translateActive ? (translated ?? "") : text }

    private var catalogOn: Bool { flags?.catalog == true }
    /// The queue shows once a creation was asked for.
    private var showQueue: Bool { catalogOn && !VoiceStudio.queueShown(jobs).isEmpty }

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("voice.error") }
                    if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success) }
                    if let f = flags, !f.on {
                        Text("The Voice page is for admins of this server.").foregroundStyle(Theme.secondary)
                    }
                    if off { powerCard.macCard() }
                    if !off, let s = state, let v = voice {
                        #if os(macOS)
                        // The web's layout: the voices on the left, speaking, the queue and history on the right.
                        let narrow = metrics.available <= 760
                        let columns = narrow ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                                             : AnyLayout(HStackLayout(alignment: .top, spacing: 22))
                        columns {
                            voiceList(s, current: v).frame(width: narrow ? nil : min(320, max(240, metrics.contentWidth * 0.32)))
                            VStack(alignment: .leading, spacing: 16) {
                                // One card each, as the web's "Speak as" box and its history.
                                VStack(alignment: .leading, spacing: 12) { speakSection(s, voice: v) }.macCard()
                                if showModels { VStack(alignment: .leading, spacing: 10) { modelsSection(s) }.macCard() }
                                if showQueue { VStack(alignment: .leading, spacing: 10) { queueSection }.macCard() }
                                VStack(alignment: .leading, spacing: 10) { historySection(s) }.macCard()
                            }
                        }
                        #else
                        speakSection(s, voice: v).macCard()
                        if showModels { modelsSection(s) }
                        if showQueue { queueSection }
                        historySection(s).macCard()
                        #endif
                    } else if !off, let s = state, s.voices.isEmpty {
                        Text(catalogOn ? "No voice yet. Record yours, or find one in the voice catalog, with +." : "No voice yet. Record yours with +.")
                            .foregroundStyle(Theme.secondary)
                        if showModels {
                            #if os(macOS)
                            VStack(alignment: .leading, spacing: 10) { modelsSection(s) }.macCard()
                            #else
                            modelsSection(s)
                            #endif
                        }
                        if showQueue {
                            #if os(macOS)
                            VStack(alignment: .leading, spacing: 10) { queueSection }.macCard()
                            #else
                            queueSection
                            #endif
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .overlay { if flags == nil || (flags?.on == true && state == nil && error == nil && !off) { ProgressView() } }
            .refreshable { await load() }
            .navigationTitle("Voice").navigationBarTitleDisplayMode(.inline)
            #if os(iOS)
            .toolbar { DoneToolbarItem() }
            .pageActions(refresh: { await load() }) {
                if flags?.on == true && !off {
                    Button { showModels.toggle() } label: { Image(systemName: showModels ? "shippingbox.fill" : "shippingbox") }
                        .accessibilityLabel(showModels ? "Hide models" : "Models")
                        .accessibilityIdentifier("voice.models")
                    Menu {
                        Button { recording = true } label: { Label("Record your voice", systemImage: "mic") }
                            .accessibilityIdentifier("voice.record")
                        if catalogOn {
                            Button { finding = true } label: { Label("Find a voice in the catalog", systemImage: "magnifyingglass") }
                                .accessibilityIdentifier("voice.find")
                        }
                    } label: { Image(systemName: "plus") }
                    .accessibilityLabel("Add a voice")
                    .accessibilityIdentifier("voice.add")
                }
            }
            #endif
            .sheet(isPresented: $finding) {
                FindVoiceSheet(languages: state?.languages ?? ["en", "fr"]) { job in
                    if let job { notice = "\(job.name) is in the voice creation queue: \(job.statusText.lowercased())." }
                    else { notice = "Voice creation queued." }
                    Task { await load() }
                }
                .dsSheet()
            }
            .confirmationDialog("Delete \(deleting?.name ?? "this voice")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { v in
                Button("Delete voice", role: .destructive) {
                    Task {
                        await run { try await VoiceStudio.deleteVoice(store.rpc, v.id) }
                        if error == nil { voiceId = ""; notice = "\(v.name) was deleted." }
                    }
                }
                .accessibilityIdentifier("voice.deleteConfirm")
            } message: { _ in
                Text("The voice and its samples are removed from Voicebox for every admin. Audio already made stays in History.")
            }
            .sheet(isPresented: $writing) {
                WriteTextSheet(language: spoken, voiceName: voice?.name ?? "the voice", current: text) { written in
                    text = written
                    // Written in the spoken language: already what will be spoken, nothing to translate.
                    if translateActive { translated = written; translatedFrom = (written.trimmingCharacters(in: .whitespacesAndNewlines), from, spoken) }
                }
                .dsSheet()
            }
            .sheet(isPresented: $recording) {
                RecordVoiceSheet(languages: state?.languages ?? ["fr", "en"]) { id, name in
                    voiceId = id
                    notice = "\(name) is ready: write a text and Generate to hear it."
                    Task { await load() }
                }
                .dsSheet()
            }
            .macPageHeader("Voice", subtitle: "Speak any text in a Voicebox voice, translated on the Sparks if you want.") {
                // The iPhone's + in the toolbar: record your voice, or find one in the catalog and queue its creation.
                if flags?.on == true && !off {
                    Button { showModels.toggle() } label: { Label(showModels ? "Hide models" : "Models", systemImage: "shippingbox") }
                        .accessibilityIdentifier("voice.models")
                    Button { recording = true } label: { Label("Record your voice", systemImage: "mic") }
                        .accessibilityIdentifier("voice.record")
                }
                if catalogOn {
                    Button { finding = true } label: { Label("Find a voice", systemImage: "magnifyingglass") }
                        .accessibilityIdentifier("voice.find")
                }
            }
            .onChange(of: voiceId) { _, _ in language = "" }
            .task {
                while !Task.isCancelled {
                    await load()
                    if off { await loadPower() }
                    let running = state?.takes.contains(where: \.isRunning) ?? false
                    let creating = jobs?.hasActive ?? false
                    try? await Task.sleep(for: .seconds(off ? 4 : running ? 2 : showModels ? 2.5 : creating ? 3 : 15))
                }
            }
            .onDisappear { player.stop() }
        }
    }

    #if os(macOS)
    /// The voices as cards, "VOICES · n" over them, as the web's left column.
    @ViewBuilder private func voiceList(_ s: VoiceStudio.State, current: VoiceStudio.Voice) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("VOICES · \(s.voices.count)").font(.ui(size: 11, weight: .medium)).foregroundStyle(Theme.tertiary)
            ForEach(s.voices) { voiceCard($0, on: $0.id == current.id) }
            if s.voices.isEmpty { Text("No voice yet.").font(.ui(size: 12)).foregroundStyle(Theme.tertiary) }
        }
    }

    private func voiceCard(_ v: VoiceStudio.Voice, on: Bool) -> some View {
        Button { voiceId = v.id } label: {
            HStack(spacing: 8) {
                Text(String(v.name.prefix(1)).uppercased()).font(.ui(size: 11, weight: .semibold)).foregroundStyle(.white)
                    .frame(width: 22, height: 22).background(Theme.brand, in: Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(v.name).font(.ui(size: 13, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text([v.language, VoiceStudio.kindText(v), v.engine.flatMap { VoiceStudio.engineNames[$0] ?? $0 }].compactMap { $0 }.joined(separator: " · "))
                        .font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
                    if let l = v.license {
                        Text("License: \(VoiceStudio.licenseName(l))")
                            .font(.ui(size: 11)).foregroundStyle(Theme.tertiary).lineLimit(1)
                            .help(v.licenseReference ?? "")
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(8)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(on ? Theme.ink : Theme.hairline, lineWidth: on ? 1.5 : 1))
            .contextMenu { Button("Delete \(v.name)…", role: .destructive) { deleting = v } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
    #endif

    // MARK: Speak

    @ViewBuilder private func speakSection(_ s: VoiceStudio.State, voice v: VoiceStudio.Voice) -> some View {
        Section {
            #if os(iOS)
            Picker("Voice", selection: Binding(get: { v.id }, set: { voiceId = $0 })) {
                ForEach(s.voices) { Text($0.name).tag($0.id) }
            }
            .accessibilityIdentifier("voice.voice")
            Text("\(VoiceStudio.name(v.language)) · \(VoiceStudio.kindText(v))").font(Typo.footnote).foregroundStyle(Theme.secondary)
                .accessibilityIdentifier("voice.kind")
            if let l = v.license {
                VStack(alignment: .leading, spacing: 2) {
                    Text("License: \(VoiceStudio.licenseName(l))").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    if let r = v.licenseReference { Text(r).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(2) }
                }
                .accessibilityIdentifier("voice.license")
            }
            #endif
            if !s.engines.isEmpty {
                Picker("Engine", selection: Binding(get: { ttsEngine ?? "qwen" }, set: { voiceboxEngine = $0 })) {
                    ForEach(s.engines, id: \.self) { Text(VoiceStudio.engineNames[$0] ?? $0).tag($0) }
                }
            }
            Picker("Spoken language", selection: Binding(get: { spoken }, set: { language = $0 })) {
                ForEach(languages, id: \.self) { Text(VoiceStudio.name($0)).tag($0) }
            }
            .accessibilityIdentifier("voice.language")
            VStack(alignment: .leading, spacing: Space.xs) {
                Text(translateActive ? "Your text (French or English)" : "Text to speak").font(Typo.footnote).foregroundStyle(Theme.secondary)
                TextEditor(text: $text)
                    .frame(minHeight: 110)
                    .scrollContentBackground(.hidden)
                    #if os(macOS)
                    .padding(6)
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                    #endif
                    .accessibilityIdentifier("voice.text")
            }
            if flags?.write == true {
                Button { writing = true } label: { Label("Write it for me", systemImage: "sparkles") }
                    .disabled(busy || translating)
                    .accessibilityIdentifier("voice.write")
            }
            if flags?.translate == true {
                Toggle("Translate to \(VoiceStudio.name(spoken)) first", isOn: $translateOn)
                    .accessibilityIdentifier("voice.translateToggle")
                if translateOn {
                    Picker("I write in", selection: $from) {
                        Text("Auto (French or English)").tag("auto"); Text("Français").tag("fr"); Text("English").tag("en")
                    }
                    if let t = translated {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            HStack {
                                Text("\(VoiceStudio.name(spoken)) text that will be spoken").font(Typo.footnote).foregroundStyle(Theme.secondary)
                                Spacer()
                                if stale { Text(translatedFrom?.to != spoken ? "Language changed" : translatedFrom?.from != from ? "Source changed" : "Text changed").font(Typo.caption).foregroundStyle(Theme.warnText) }
                            }
                            TextEditor(text: Binding(get: { t }, set: { translated = $0 }))
                                .frame(minHeight: 90)
                                .scrollContentBackground(.hidden)
                                .accessibilityIdentifier("voice.translated")
                        }
                    }
                }
            }
            Button {
                Task { stale ? await translate() : await generate(v) }
            } label: {
                HStack {
                    if busy || translating { ProgressView().controlSize(.small) }
                    Text(translating ? "Translating on the Sparks…" : stale ? "Translate to \(VoiceStudio.name(spoken))" : "Generate")
                        #if os(iOS)
                        .font(Typo.bodyStrong)
                        #endif
                }
                #if os(iOS)
                .frame(maxWidth: .infinity, minHeight: 44)
                #endif
            }
            #if os(macOS)
            // The web's Generate: an ink button at the right of the card.
            .buttonStyle(.ds(.primary, height: 32))
            .frame(maxWidth: .infinity, alignment: .trailing)
            #endif
            .disabled(busy || translating || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                      || (!stale && toSpeak.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier("voice.generate")
            Button(role: .destructive) { deleting = v } label: { Label("Delete \(v.name)", systemImage: "trash") }
                #if os(macOS)
                .buttonStyle(.borderless)
                #endif
                .disabled(busy)
                .accessibilityIdentifier("voice.delete")
            VoiceSamplesRows(voice: v, player: player)
        } header: {
            Text("Speak as \(v.name)")
        } footer: {
            Text("Voicebox · \(s.device ?? "GPU") on a Spark. The first use of an engine loads its model.")
        }
    }

    private func modelsSection(_ s: VoiceStudio.State) -> some View {
        VoiceModelsSection(models: s.models, reload: { await load() })
    }

    // MARK: Queue

    /// The voice creations asked for, the latest first: waiting, being created, done or failed.
    @ViewBuilder private var queueSection: some View {
        Section {
            ForEach(VoiceStudio.queueShown(jobs)) { j in jobRow(j) }
        } header: {
            Text("Voice creation queue")
        } footer: {
            Text("Voices are created one at a time on the server.")
        }
    }

    private func jobRow(_ j: VoiceStudio.CloneJob) -> some View {
        HStack(alignment: .center, spacing: Space.s) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(j.name).font(Typo.bodyStrong).lineLimit(1)
                    Text(([jobDetail(j)] + [j.createdAt.map { Ago.text($0) }].compactMap { $0 }).filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                Text(j.statusText).font(Typo.footnote)
                    .foregroundStyle(j.status == "failed" ? Theme.danger : j.status == "done" ? Theme.success : Theme.secondary)
                    .lineLimit(2)
            }
            Spacer()
            if j.status == "running" { ProgressView().controlSize(.small) }
            if j.status == "queued" {
                Button("Cancel") { Task { await run { try await VoiceStudio.cancelJob(store.rpc, j.id) } } }
                    .buttonStyle(.borderless)
                    .disabled(busy)
                    .accessibilityIdentifier("voice.job.cancel")
            }
        }
        .padding(.vertical, Space.xs)
    }

    /// "fr · CC-BY-4.0 · from Rachel".
    private func jobDetail(_ j: VoiceStudio.CloneJob) -> String {
        var parts: [String] = []
        if let l = j.language { parts.append(l) }
        parts.append(j.license.map(VoiceStudio.licenseName) ?? "license unknown")
        if let c = j.catalogName, c != j.name { parts.append("from \(c)") }
        return parts.joined(separator: " · ")
    }

    // MARK: History

    @ViewBuilder private func historySection(_ s: VoiceStudio.State) -> some View {
        Section("History") {
            if s.takes.isEmpty { Text("Nothing generated yet.").foregroundStyle(Theme.secondary) }
            ForEach(s.takes) { t in takeRow(t) }
        }
    }

    private func takeRow(_ t: VoiceStudio.Take) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline) {
                Text(t.voiceName).font(Typo.bodyStrong).lineLimit(1)
                Text([t.language, VoiceStudio.clock(t.seconds)].compactMap { $0 }.joined(separator: " · "))
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                Spacer()
                if let d = t.createdAt { Text(Ago.text(d)).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
            Text(t.text).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(2)
            if t.isRunning {
                HStack {
                    ProgressView().controlSize(.small)
                    Text("Generating…").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    Spacer()
                    Button("Cancel") { Task { await run { try await VoiceStudio.cancel(store.rpc, t.id) } } }
                }
            } else if t.failed {
                HStack {
                    Text("\(t.status)\(t.error.map { ": \($0)" } ?? "")").font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(2)
                    Spacer()
                    Button("Retry") { Task { await run { try await VoiceStudio.retry(store.rpc, t.id) } } }
                }
            } else {
                HStack(spacing: Space.m) {
                    Button { Task { await play(t) } } label: {
                        Label(player.playing == t.id ? "Pause" : "Play", systemImage: player.playing == t.id ? "pause.fill" : "play.fill")
                    }
                    .accessibilityIdentifier("voice.play")
                    if let file = player.files[t.id] {
                        ShareLink(item: file) { Label("Share", systemImage: "square.and.arrow.up") }
                    }
                    Spacer()
                }
                .buttonStyle(.borderless)
                .font(Typo.callout)
            }
        }
        .padding(.vertical, Space.xs)
        .swipeActions {
            if !t.isRunning {
                Button("Delete", role: .destructive) { Task { await run { try await VoiceStudio.deleteTake(store.rpc, t.id) } } }
            }
        }
        .contextMenu {
            if !t.isRunning {
                Button("Use this text") { text = t.text; translated = nil; translatedFrom = nil }
                Button("Delete", role: .destructive) { Task { await run { try await VoiceStudio.deleteTake(store.rpc, t.id) } } }
            }
        }
    }

    // MARK: Actions

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            flags = VoiceStudio.Enabled(on: true, voicebox: true, catalog: true, translate: true, write: true)
            state = Demo.voiceState
            jobs = Demo.voiceJobs
            return
        }
        #endif
        do {
            if flags == nil { flags = try await VoiceStudio.enabled(store.rpc) }
            guard flags?.on == true else { return }
            // The queue first: a voice created since the last look is then in the voices.
            if flags?.catalog == true { await loadJobs() }
            state = try await VoiceStudio.state(store.rpc)
            error = nil
            off = false
        } catch let e where VoiceStudio.isOff(e) {
            off = true
            error = nil
        } catch let e {
            if state == nil { error = e.localizedDescription }
        }
    }

    // MARK: Voice service off

    /// The console's view of the voice service; the screen reloads once Voicebox answers.
    private func loadPower() async {
        guard flags?.power == true else { return }
        do {
            let p = try await VoiceStudio.power(store.rpc)
            power = p
            powerError = nil
            if p.voicebox == "ready" { await load() }
        } catch let e { powerError = e.localizedDescription }
    }

    private func startPower() async {
        sendingStart = true
        defer { sendingStart = false }
        do {
            try await VoiceStudio.startPower(store.rpc)
            sentAt = .now
            powerError = nil
            await loadPower()
        } catch let e { powerError = e.localizedDescription }
    }

    /// Starting: the console's job runs, or Start was just sent and its job is not listed yet.
    private var starting: Bool {
        if power?.job?.isRunning == true { return true }
        guard let sent = sentAt, Date.now.timeIntervalSince(sent) < 30 else { return false }
        if let j = power?.job, let started = j.started, started >= sent.timeIntervalSince1970 - 5 { return j.isRunning }
        return true
    }

    /// As the web page's card: what Start does, then the console job's step, and the screen opens by itself.
    @ViewBuilder private var powerCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(starting ? "Starting the voice service" : "The voice service is off").font(.headline)
            if flags?.power != true {
                Text("Voicebox is not running on its Spark, so voices cannot be listed or spoken. Start the Voice recipe on the Spark Console (Recipes), then come back: this screen opens by itself.")
                    .foregroundStyle(Theme.secondary)
            } else if starting {
                let job = power?.job?.isRunning == true ? power?.job : nil
                Text(job.map { $0.detail.isEmpty ? "Starting" : $0.detail } ?? "Starting").foregroundStyle(Theme.secondary)
                if let p = job?.progress { ProgressView(value: p) } else { ProgressView().frame(maxWidth: .infinity, alignment: .leading) }
                Text(power?.voicebox == "ready" ? "Voicebox answers: opening the screen." : "This screen opens by itself when Voicebox answers, usually within a few minutes.")
                    .font(.footnote).foregroundStyle(Theme.secondary)
            } else {
                Text("Voicebox is not running on its Spark (a model switch on the Sparks stops it), so voices cannot be listed or spoken. Start does this:")
                    .foregroundStyle(Theme.secondary)
                VStack(alignment: .leading, spacing: 4) {
                    Text("1. Starts Voicebox and Parakeet (speech to text) on the Sparks, unless they already run.")
                    if power?.spansBoth == true {
                        Text(power?.llmLabel.map { "2. Stops \($0)." } ?? "2. Stops the model that serves on the Sparks, if any.")
                        Text("3. Loads \(power?.modelName ?? "a text model") split over both Sparks as route spark, for Translate and Write it for me.")
                    } else {
                        Text(power?.llmLabel.map { "2. Stops \($0) on Voicebox's Spark (and on the other one if it spans both)." } ?? "2. Stops the model that serves on Voicebox's Spark, if any (and on the other one if it spans both).")
                        Text("3. Loads \(power?.modelName ?? "a text model") on Voicebox's Spark as route spark, for Translate and Write it for me. The other Spark stays free.")
                    }
                }
                .font(.subheadline).foregroundStyle(Theme.secondary)
                if let j = power?.job, j.state == "failed", let f = j.finished, Date.now.timeIntervalSince1970 - f < 15 * 60 {
                    Text("The last start failed: \(j.detail)").foregroundStyle(Theme.danger)
                }
                if let b = power?.busy { Text("\(b) is running on the Sparks: Start waits for it to finish.").foregroundStyle(Theme.secondary) }
                if let p = power, !p.available {
                    Text(p.missing.isEmpty ? "The recipe \(p.recipeId) is not on the Spark Console." : "The recipe \(p.recipeId) cannot start: missing \(p.missing.joined(separator: ", ")).")
                        .foregroundStyle(Theme.danger)
                }
                Button {
                    Task { await startPower() }
                } label: {
                    Text(sendingStart ? "Starting…" : "Start voice service").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(sendingStart || power?.canStart != true || power?.busy != nil)
                .accessibilityIdentifier("voice.start")
            }
            if let powerError { Text(powerError).foregroundStyle(Theme.danger).font(.footnote) }
        }
        .accessibilityIdentifier("voice.off")
    }

    /// The creation queue; a voice whose creation finished since the last look is announced and picked.
    private func loadJobs() async {
        guard let fresh = try? await VoiceStudio.jobs(store.rpc) else { return }
        let wasActive = Set((jobs?.jobs ?? []).filter(\.isActive).map(\.id))
        if let made = fresh.jobs.first(where: { $0.status == "done" && wasActive.contains($0.id) }) {
            notice = "\(made.name) is ready."
            if let id = made.profileId { voiceId = id }
        }
        jobs = fresh
    }

    private func run(_ action: @escaping () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do { try await action(); error = nil; await load() } catch let e where VoiceStudio.isOff(e) { off = true; error = nil } catch let e { error = e.localizedDescription }
    }

    private func translate() async {
        let source = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let to = spoken
        translating = true
        defer { translating = false }
        #if DEBUG
        if Demo.isOn { translated = "Hello everyone, here is my voice."; translatedFrom = (source, from, to); return }
        #endif
        do {
            let lang = from
            translated = try await VoiceStudio.translate(store.rpc, text: source, from: lang, to: to)
            translatedFrom = (source, lang, to)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func generate(_ v: VoiceStudio.Voice) async {
        let say = toSpeak.trimmingCharacters(in: .whitespacesAndNewlines)
        let engine = voiceboxEngine.isEmpty ? nil : voiceboxEngine
        await run {
            try await VoiceStudio.speak(store.rpc, voice: v.id, text: say, language: spoken, engine: engine)
        }
        if error == nil { notice = nil }
    }

    private func play(_ t: VoiceStudio.Take) async {
        if player.playing == t.id { player.stop(); return }
        do {
            let file: URL
            if let f = player.files[t.id] { file = f } else { file = try await VoiceStudio.audio(store.rpc, t); player.files[t.id] = file }
            try player.play(file, id: t.id)
        } catch let e { error = e.localizedDescription }
    }
}

/// Plays one take at a time and keeps the downloaded files for Share.
@MainActor @Observable
final class VoicePlayer: NSObject, AVAudioPlayerDelegate {
    var playing: String?
    var files: [String: URL] = [:]
    @ObservationIgnored private var player: AVAudioPlayer?

    func play(_ url: URL, id: String) throws {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        player?.stop()
        let p = try AVAudioPlayer(contentsOf: url)
        p.delegate = self
        p.play()
        player = p
        playing = id
    }

    func stop() {
        player?.stop()
        player = nil
        playing = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.playing = nil }
    }
}

/// Find a voice in the voice catalog (words or an exact voice id), hear its
/// free preview, then queue its creation as a Voicebox voice: a name, the
/// language, a reference text to read, a license the person picks themselves
/// (no default), and an explicit agreement to spend catalog credits. The
/// server creates voices one at a time; the queue shows on the Voice screen.
struct FindVoiceSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// Voicebox's languages, offered after the catalog voice's own.
    var languages: [String]
    var done: (VoiceStudio.CloneJob?) -> Void

    @State private var query = ""
    @State private var result: VoiceStudio.SearchResult?
    @State private var searching = false
    @State private var error: String?
    @State private var player = VoicePlayer()
    @State private var loadingPreview: String?

    /// The catalog voice to create; nil: searching.
    @State private var picked: VoiceStudio.CatalogVoice?
    @State private var name = ""
    @State private var language = ""
    @State private var referenceText = ""
    @State private var license: String?
    @State private var licenseReference = ""
    @State private var spend = false
    @State private var creating = false

    private var searchDisabled: Bool { searching || query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var referenceCount: Int { referenceText.trimmingCharacters(in: .whitespacesAndNewlines).count }
    /// Every license but Unknown needs a link or a permission reference.
    private var needsReference: Bool { license != nil && license != "unknown" }

    private var createDisabled: Bool {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let ref = licenseReference.trimmingCharacters(in: .whitespacesAndNewlines)
        return creating || picked == nil || n.isEmpty || n.count > VoiceStudio.nameMax || language.isEmpty
            || !VoiceStudio.referenceRange.contains(referenceCount) || license == nil
            || (needsReference && (ref.isEmpty || ref.count > VoiceStudio.licenseReferenceMax))
            || !spend
    }

    /// The catalog voice's languages first, then Voicebox's.
    private func languageOptions(_ v: VoiceStudio.CatalogVoice) -> [String] {
        var out: [String] = []
        for l in v.languages + languages where !out.contains(l) { out.append(l) }
        return out
    }

    var body: some View {
        #if os(macOS)
        if let v = picked {
            MacSheet(title: "Create \(v.name)", confirm: creating ? "Queuing…" : "Create", confirmDisabled: createDisabled,
                     onCancel: { close() }, onConfirm: { Task { await create() } }) {
                createFields(v)
            }
        } else {
            MacSheet(title: "Find a voice", confirm: searching ? "Searching…" : "Search", confirmDisabled: searchDisabled,
                     onCancel: { close() }, onConfirm: { Task { await search() } }) {
                searchFields
            }
        }
        #else
        NavigationStack {
            Form {
                if let v = picked { createFields(v) } else { searchFields }
            }
            .navigationTitle(picked == nil ? "Find a voice" : "Create a voice").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if picked != nil {
                        Button("Back") { picked = nil; error = nil }.accessibilityIdentifier("findVoice.back")
                    } else {
                        Button("Cancel") { close() }
                    }
                }
                if picked != nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(creating ? "Queuing…" : "Create") { Task { await create() } }
                            .disabled(createDisabled)
                            .accessibilityIdentifier("findVoice.create")
                    }
                }
            }
        }
        #endif
    }

    // MARK: Search

    @ViewBuilder private var searchFields: some View {
        Section {
            TextField("Name, accent, style or a voice id", text: $query)
                .autocorrectionDisabled()
                .onSubmit { Task { await search() } }
                .accessibilityIdentifier("findVoice.query")
            #if os(iOS)
            Button { Task { await search() } } label: {
                HStack {
                    if searching { ProgressView().controlSize(.small) }
                    Text(searching ? "Searching…" : "Search")
                }
            }
            .disabled(searchDisabled)
            .accessibilityIdentifier("findVoice.search")
            #endif
        } footer: {
            Text("Searches the voice catalog. Previews are free; creating a voice spends catalog credits.")
        }
        if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("findVoice.error") }
        if let r = result {
            Section {
                if r.voices.isEmpty { Text("No voice matches.").foregroundStyle(Theme.secondary) }
                ForEach(r.voices) { catalogRow($0) }
            } header: {
                Text(r.byId ? "Found by voice id" : "Voices")
            } footer: {
                if r.hasMore { Text("More voices match: refine the search to see them.") }
            }
        }
    }

    private func catalogRow(_ v: VoiceStudio.CatalogVoice) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline) {
                Text(v.name).font(Typo.bodyStrong).lineLimit(1)
                if let c = v.category { Text(c).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                Spacer()
            }
            if !catalogMeta(v).isEmpty {
                Text(catalogMeta(v)).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            if let d = v.description { Text(d).font(Typo.callout).foregroundStyle(Theme.secondary).lineLimit(2) }
            HStack(spacing: Space.m) {
                if v.preview { previewButton(v) }
                Button { pick(v) } label: { Label("Create this voice", systemImage: "plus.circle") }
                    .accessibilityIdentifier("findVoice.pick")
                Spacer()
            }
            .buttonStyle(.borderless)
            .font(Typo.callout)
        }
        .padding(.vertical, Space.xs)
    }

    private func previewButton(_ v: VoiceStudio.CatalogVoice) -> some View {
        Button { Task { await playPreview(v) } } label: {
            if loadingPreview == v.id {
                ProgressView().controlSize(.small)
            } else {
                Label(player.playing == v.id ? "Stop" : "Play preview", systemImage: player.playing == v.id ? "stop.fill" : "play.fill")
            }
        }
        .disabled(loadingPreview != nil)
        .accessibilityIdentifier("findVoice.preview")
    }

    /// "female · american · young · English, Français".
    private func catalogMeta(_ v: VoiceStudio.CatalogVoice) -> String {
        var parts: [String] = []
        if !v.summary.isEmpty { parts.append(v.summary) }
        if !v.languages.isEmpty { parts.append(v.languages.map { VoiceStudio.name($0) }.joined(separator: ", ")) }
        return parts.joined(separator: " · ")
    }

    // MARK: Create

    @ViewBuilder private func createFields(_ v: VoiceStudio.CatalogVoice) -> some View {
        Section {
            HStack(spacing: Space.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.name).font(Typo.bodyStrong).lineLimit(1)
                    if !catalogMeta(v).isEmpty {
                        Text(catalogMeta(v)).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                    }
                }
                Spacer()
                if v.preview { previewButton(v).buttonStyle(.borderless).font(Typo.callout) }
            }
            TextField("Name", text: $name)
                .onChange(of: name) { _, n in
                    if n.count > VoiceStudio.nameMax { name = String(n.prefix(VoiceStudio.nameMax)) }
                }
                .accessibilityIdentifier("findVoice.name")
            Picker("Language", selection: $language) {
                ForEach(languageOptions(v), id: \.self) { Text(VoiceStudio.name($0)).tag($0) }
            }
            // The prefilled text follows the language, unless the person wrote their own.
            .onChange(of: language) { old, new in
                let current = referenceText.trimmingCharacters(in: .whitespacesAndNewlines)
                if current.isEmpty || current == VoiceStudio.referenceTexts[old] {
                    referenceText = VoiceStudio.referenceTexts[new] ?? ""
                }
            }
            .accessibilityIdentifier("findVoice.language")
        } header: {
            Text("New voice")
        } footer: {
            Text("The name of the new Voicebox voice, at most \(VoiceStudio.nameMax) characters.")
        }
        Section {
            #if os(macOS)
            MacTextEditor(text: $referenceText, placeholder: "Plain text to read in the chosen language", minHeight: 100)
                .accessibilityIdentifier("findVoice.reference")
            #else
            TextEditor(text: $referenceText).frame(minHeight: 110).accessibilityIdentifier("findVoice.reference")
            #endif
            Text("\(referenceCount) characters (\(VoiceStudio.referenceRange.lowerBound) to \(VoiceStudio.referenceRange.upperBound))")
                .font(Typo.caption)
                .foregroundStyle(VoiceStudio.referenceRange.contains(referenceCount) ? Theme.tertiary : Theme.warnText)
        } header: {
            Text("Reference text")
        } footer: {
            Text("Plain speakable text in the chosen language, about 10 to 20 seconds when read.")
        }
        Section {
            Picker("License", selection: $license) {
                Text("Choose a license").tag(String?.none)
                ForEach(VoiceStudio.licenses.map { $0.id }, id: \.self) { id in
                    Text(VoiceStudio.licenseName(id)).tag(Optional(id))
                }
            }
            .accessibilityIdentifier("findVoice.license")
            if needsReference {
                TextField("Link or permission reference", text: $licenseReference)
                    .autocorrectionDisabled()
                    .onChange(of: licenseReference) { _, r in
                        if r.count > VoiceStudio.licenseReferenceMax { licenseReference = String(r.prefix(VoiceStudio.licenseReferenceMax)) }
                    }
                    .accessibilityIdentifier("findVoice.licenseReference")
            }
        } header: {
            Text("License")
        } footer: {
            Text("The license is your declaration, not a verification of rights. For any choice but Unknown, give a link or a permission reference (at most \(VoiceStudio.licenseReferenceMax) characters).")
        }
        Section {
            Toggle("Spend catalog credits to create this voice", isOn: $spend)
                .accessibilityIdentifier("findVoice.spend")
        } footer: {
            Text("Voices are created one at a time: this one joins the queue, which shows on the Voice screen.")
        }
        #if os(macOS)
        Section {
            Button("Back to the results") { picked = nil; error = nil }
                .accessibilityIdentifier("findVoice.back")
        }
        #endif
        if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("findVoice.error") }
    }

    // MARK: Actions

    private func close() {
        player.stop()
        dismiss()
    }

    private func pick(_ v: VoiceStudio.CatalogVoice) {
        player.stop()
        let lang = languageOptions(v).first ?? "en"
        name = String(v.name.prefix(VoiceStudio.nameMax))
        language = lang
        referenceText = VoiceStudio.referenceTexts[lang] ?? ""
        license = nil
        licenseReference = ""
        spend = false
        error = nil
        picked = v
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !searching else { return }
        searching = true
        defer { searching = false }
        #if DEBUG
        if Demo.isOn { result = Demo.voiceCatalog; error = nil; return }
        #endif
        do {
            result = try await VoiceStudio.search(store.rpc, query: q)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func playPreview(_ v: VoiceStudio.CatalogVoice) async {
        if player.playing == v.id { player.stop(); return }
        #if DEBUG
        if Demo.isOn { return }
        #endif
        loadingPreview = v.id
        defer { loadingPreview = nil }
        do {
            let file: URL
            if let f = player.files[v.id] { file = f } else { file = try await VoiceStudio.preview(store.rpc, v); player.files[v.id] = file }
            try player.play(file, id: v.id)
        } catch let e { error = e.localizedDescription }
    }

    private func create() async {
        guard let v = picked, !createDisabled else { return }
        let lic = license ?? "unknown"
        let ref = lic == "unknown" ? "" : licenseReference.trimmingCharacters(in: .whitespacesAndNewlines)
        let voiceName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let words = referenceText.trimmingCharacters(in: .whitespacesAndNewlines)
        let lang = language
        creating = true
        defer { creating = false }
        #if DEBUG
        if Demo.isOn { close(); done(Demo.voiceJobs.jobs.first { $0.status == "queued" }); return }
        #endif
        do {
            let job = try await VoiceStudio.clone(store.rpc, voice: v, name: voiceName, language: lang, referenceText: words,
                                                  license: lic, licenseReference: ref)
            close()
            done(job)
        } catch let e { error = e.localizedDescription }
    }
}
