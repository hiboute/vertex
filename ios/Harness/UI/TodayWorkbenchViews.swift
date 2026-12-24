import SwiftUI
import AVFoundation

/// More of Today, native (web: today/client.js): the notification settings
/// (what you are told about, quiet hours, a webhook), chat search, the recent
/// captures, and voice in Capture (dictation and a recorded voice file).

// MARK: Notification settings

/// Kept per person by the gate (`__harness/api/push`), which applies them before it sends:
/// the kinds of events, quiet hours, and one webhook of the person's own.
struct TodayNotifyView: View {
    @Environment(HarnessStore.self) private var store
    @State private var state: Workbench.NotifyState?
    @State private var loaded = false
    @State private var error: String?
    @State private var quiet: Workbench.Quiet?
    @State private var saved: String?
    @State private var hookURL = ""
    @State private var secret: String?
    @State private var hookNote: String?
    @State private var busy = false

    var body: some View {
        List {
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if !loaded {
                Section { ProgressView().frame(maxWidth: .infinity) }
            } else if let state {
                kindsSection(state)
                if quiet != nil { quietSection(state) }
                if let hook = state.webhook { webhookSection(hook) }
            } else {
                Section {
                    Text("This server does not keep notification choices.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            }
        }
        .dsGroupedList()
        .navigationTitle("Notifications")
        .pageActions(refresh: { await load() })
        .refreshable { await load() }
        .task { await load() }
        .disabled(busy)
    }

    private func kindsSection(_ s: Workbench.NotifyState) -> some View {
        Section {
            ForEach(s.kinds) { k in
                HStack {
                    Text(k.label).font(Typo.callout)
                    Spacer()
                    Toggle(isOn: Binding(get: { state?.on(k.id) ?? true }, set: { on in
                        state?.events[k.id] = on
                        Task { await save(["action": "prefs", "events": .object([k.id: .bool(on)])]) }
                    })) { EmptyView() }
                        .accessibilityLabel(k.label)
                        .fixedSize()
                }
            }
        } header: { Text("What you are told about") } footer: {
            Text("This applies to all your devices.")
        }
    }

    private func quietSection(_ s: Workbench.NotifyState) -> some View {
        Section {
            HStack {
                Text("Quiet hours").font(Typo.callout)
                Spacer()
                Toggle(isOn: Binding(get: { quiet?.enabled ?? false }, set: { quiet?.enabled = $0; saved = nil })) { EmptyView() }
                    .accessibilityLabel("Quiet hours")
                    .fixedSize()
            }
            DatePicker("From", selection: timeBinding(\.start), displayedComponents: .hourAndMinute)
            DatePicker("To", selection: timeBinding(\.end), displayedComponents: .hourAndMinute)
            TextField("Time zone", text: Binding(get: { quiet?.timeZone ?? "" }, set: { quiet?.timeZone = $0.trimmingCharacters(in: .whitespaces); saved = nil }))
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
            HStack {
                Button("Save quiet hours") {
                    guard let q = quiet else { return }
                    Task { if await save(["action": "prefs", "quiet": q.json]) { saved = "Saved." } }
                }
                .buttonStyle(.dsPrimary)
                .disabled(quiet?.timeZone.isEmpty != false)
                if let saved { Text(saved).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
        } header: { Text("Quiet hours") } footer: {
            Text("Hold notifications on your devices during these hours. When they end you get one summary of what was held: how many, and the latest titles. The hours may cross midnight." + (s.held > 0 ? " Held right now: \(s.held)." : ""))
        }
    }

    @ViewBuilder private func webhookSection(_ hook: Workbench.Webhook?) -> some View {
        Section {
            if let hook {
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(hook.address).font(Typo.calloutStrong).lineLimit(2)
                        Spacer()
                        DSBadge(text: hook.paused ? "Paused" : "Active", tone: hook.paused ? .warn : .info)
                    }
                    Text(hook.status).font(Typo.caption).foregroundStyle(Theme.secondary)
                    if hook.lastAt != nil {
                        let answered = hook.lastStatus.map { "answered \($0)" } ?? "no answer"
                        Text("Last try " + Nod.time(hook.lastAt) + ": " + (hook.lastError ?? answered))
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
                HStack(spacing: Space.s) {
                    Button("Send test") { Task { await testHook() } }.buttonStyle(DSButtonStyle(kind: .outline, height: 30))
                    if hook.paused {
                        Button("Resume") { Task { hookNote = nil; await save(["action": "webhook.resume"]) } }
                            .buttonStyle(DSButtonStyle(kind: .outline, height: 30))
                    }
                    Button("Remove", role: .destructive) { Task { hookNote = nil; if await save(["action": "webhook.remove"]) { secret = nil } } }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 30))
                }
                if let hookNote { Text(hookNote).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            } else {
                TextField("https://example.com/my-hook", text: $hookURL)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .keyboardType(.URL).textInputAutocapitalization(.never)
                    #endif
                    .accessibilityLabel("Webhook address")
                Button("Save webhook") { Task { await addHook() } }
                    .buttonStyle(.dsPrimary)
                    .disabled(!hookURL.lowercased().hasPrefix("https://"))
            }
            if let secret {
                VStack(alignment: .leading, spacing: Space.s) {
                    Text("Copy this secret now. It is not shown again.").font(Typo.footnoteStrong)
                    Text(secret).font(Typo.codeSmall).textSelection(.enabled)
                    Button("Copy secret") { TodayView.copy(secret) }.font(Typo.footnote)
                    Text("Each request has the header X-Harness-Signature: t=<seconds>,v1=<hex>. The hex is the HMAC-SHA256, with this secret, of the seconds, a dot, and the body as received.")
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
        } header: { Text("Webhook") } footer: {
            Text("Each event can also be sent to one https address of yours, as a signed JSON POST with event, title, body, url and at. Your choices of events above apply. Quiet hours do not: a webhook is sent at once.")
        }
    }

    // MARK: times

    private static let clock: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "HH:mm"; return f
    }()

    private func timeBinding(_ key: WritableKeyPath<Workbench.Quiet, String>) -> Binding<Date> {
        Binding(get: {
            guard let s = quiet?[keyPath: key], let d = Self.clock.date(from: s) else { return Date() }
            let parts = Calendar.current.dateComponents([.hour, .minute], from: d)
            return Calendar.current.date(bySettingHour: parts.hour ?? 0, minute: parts.minute ?? 0, second: 0, of: Date()) ?? Date()
        }, set: { d in
            quiet?[keyPath: key] = Self.clock.string(from: d); saved = nil
        })
    }

    // MARK: loading and actions

    private func load() async {
        #if DEBUG
        if Demo.isOn { state = Workbench.NotifyState(Demo.workbenchNotify); quiet = state?.quiet; loaded = true; return }
        #endif
        do {
            state = try await Workbench.notifyState(store.rpc)
            quiet = state?.quiet
            error = nil
        } catch let e { error = e.localizedDescription }
        loaded = true
    }

    @discardableResult
    private func save(_ body: [String: JSONValue]) async -> Bool {
        #if DEBUG
        if Demo.isOn { return true }
        #endif
        busy = true; error = nil
        defer { busy = false }
        do {
            let v = try await Workbench.notifyAct(store.rpc, body)
            state?.merge(v)
            if body["quiet"] != nil, let q = state?.quiet { quiet = q }
            return true
        } catch let e {
            error = e.localizedDescription
            await load()
            return false
        }
    }

    private func addHook() async {
        hookNote = nil
        #if DEBUG
        if Demo.isOn { secret = "whsec_demo"; return }
        #endif
        busy = true; error = nil
        defer { busy = false }
        do {
            let v = try await Workbench.notifyAct(store.rpc, ["action": "webhook.set", "url": .string(hookURL)])
            state?.merge(v)
            secret = v["secret"]?.string
            hookURL = ""
        } catch let e { error = e.localizedDescription }
    }

    private func testHook() async {
        hookNote = "Sending…"
        #if DEBUG
        if Demo.isOn { hookNote = "Sent: the webhook answered 200."; return }
        #endif
        do {
            let v = try await Workbench.notifyAct(store.rpc, ["action": "webhook.test"])
            let status = v["status"]?.int.map { String($0) } ?? "?"
            hookNote = v["ok"]?.bool == true ? "Sent: the webhook answered " + status + "." : "The test failed. " + (v["error"]?.string ?? "")
            if let s = try? await Workbench.notifyState(store.rpc) { state = s }
        } catch let e { hookNote = nil; error = e.localizedDescription }
    }
}

// MARK: Chat search

/// Chats whose title, messages or tags hold the words (`tag:name`), and the
/// bookmarks (`bookmark:` alone or with words), as the web's Cmd+K search.
struct TodayChatSearchView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var result: Workbench.SearchResult?
    @State private var searching = false
    @State private var error: String?

    private var asked: String { String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100)) }
    private var onlyBookmarks: Bool { asked.lowercased().hasPrefix("bookmark:") }

    var body: some View {
        List {
            Section {
                TextField("Search chats (tag:name, bookmark:)", text: $query)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .accessibilityIdentifier("today.search.field")
            } footer: {
                Text("Words find chats by their title and messages. tag:name finds the chats with that tag. bookmark: lists your bookmarks; words after it narrow them.")
            }
            if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
            if onlyBookmarks { bookmarkRows } else { chatRows }
        }
        .dsGroupedList()
        .navigationTitle("Search chats")
        .task(id: asked) { await search() }
    }

    @ViewBuilder private var chatRows: some View {
        if asked.count >= 2 {
            Section {
                if let r = result {
                    if r.hits.isEmpty {
                        Text(r.tags && asked.replacingOccurrences(of: "(^|\\s)tag:\\S+", with: "", options: [.regularExpression, .caseInsensitive]).trimmingCharacters(in: .whitespaces).isEmpty
                             ? "No chat has this tag." : "No chat holds this text.")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    ForEach(r.hits) { hit in
                        Button { open(hit.sessionId) } label: { hitRow(hit) }
                    }
                } else if searching {
                    ProgressView().frame(maxWidth: .infinity)
                }
            } header: {
                Text(result?.truncated == true ? "Chats · the most recent matches" : "Chats")
            }
        }
    }

    private func hitRow(_ hit: Workbench.Hit) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) {
                Text(hit.kind).font(Typo.caption).foregroundStyle(Theme.tertiary)
                Text(hit.title).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer()
                if let d = Nod.date(hit.date) {
                    Text(d.formatted(.dateTime.day().month(.abbreviated).year())).font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
            }
            if !hit.parts.isEmpty {
                hit.parts.reduce(Text("")) { t, p in
                    t + (p.hit ? Text(p.text).bold().foregroundStyle(Theme.accentText) : Text(p.text))
                }
                .font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
            }
        }
    }

    @ViewBuilder private var bookmarkRows: some View {
        let words = asked.dropFirst("bookmark:".count).lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        let marks = (WorkbenchMarks.shared.list ?? []).filter { b in
            let hay = (b.text + " " + b.title + " " + b.note).lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
        Section {
            if WorkbenchMarks.shared.list == nil { ProgressView().frame(maxWidth: .infinity) }
            else if marks.isEmpty {
                Text(WorkbenchMarks.shared.list?.isEmpty == true ? "No bookmark yet. The bookmark button is under each answer of a chat." : "No bookmark holds these words.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(marks.prefix(40)) { b in
                Button { open(b.sessionId) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(b.text.isEmpty ? "An answer without text" : b.text).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(2)
                        Text(([b.note.isEmpty ? nil : String(b.note.prefix(48)), b.title.isEmpty ? "Untitled chat" : b.title] as [String?]).compactMap { $0 }.joined(separator: " · "))
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
            }
        } header: { Text("Bookmarks") }
    }

    private func open(_ sid: String) {
        if let pageClose { pageClose() } else { dismiss() }
        store.open(sid)
    }

    private func search() async {
        error = nil
        if onlyBookmarks { await WorkbenchMarks.shared.load(store.rpc); return }
        guard asked.count >= 2 else { result = nil; return }
        // Waits for a pause in the typing; a newer text cancels this one.
        try? await Task.sleep(for: .milliseconds(280))
        guard !Task.isCancelled else { return }
        searching = true
        defer { searching = false }
        #if DEBUG
        if Demo.isOn { result = Workbench.parseSearch(Demo.workbenchSearch); return }
        #endif
        do {
            let r = try await Workbench.search(store.rpc, asked)
            if !Task.isCancelled { result = r }
        } catch let e {
            if !Task.isCancelled { result = nil; error = "Chat search is not available right now. \(e.localizedDescription)" }
        }
    }
}

// MARK: Recent captures

/// What was captured lately, each with its session (web: Recent captures under the form).
struct TodayRecentCaptures: View {
    var captures: [JSONValue]
    var open: (String) -> Void

    var body: some View {
        Section {
            if captures.isEmpty { Text("Nothing captured yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(captures.prefix(10).enumerated()), id: \.offset) { _, c in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .top) {
                        Text(c["title"]?.string ?? "Captured task").font(Typo.callout)
                        Spacer()
                        let status = c["status"]?.string ?? ""
                        if !status.isEmpty { DSBadge(text: TodayView.label(status), tone: status == "failed" ? .danger : .neutral) }
                    }
                    if let at = c["createdAt"]?.string { Text(Nod.time(at)).font(Typo.caption).foregroundStyle(Theme.secondary) }
                    if let e = c["error"]?.string, !e.isEmpty { Text(e).font(Typo.caption).foregroundStyle(Theme.danger) }
                    if let sid = c["sessionId"]?.string {
                        Button("Open session") { open(sid) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                    }
                }
            }
        } header: { Text("Recent captures") }
    }
}

// MARK: Voice in Capture

#if os(iOS)
/// Dictate writes what is said into the instructions: with the harness's own speech
/// model when it is live, else the device's recognition. Record voice attaches the
/// audio as a file (three minutes at most); its transcription depends on the session.
struct CaptureVoiceControls: View {
    @Binding var text: String
    var disabled: Bool
    /// A recorded voice file: its name and bytes.
    var onAudio: (String, Data) -> Void
    var onError: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var gateSpeech = false
    @State private var dictation = Dictation()
    @State private var dictating = CaptureRecorder()
    @State private var recording = CaptureRecorder()
    @State private var transcribing = false

    private var dictationOn: Bool { gateSpeech ? dictating.isRecording : dictation.isListening }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                Button(dictationOn ? "Stop dictation" : transcribing ? "Transcribing…" : "Dictate", systemImage: dictationOn ? "stop.circle" : "mic") {
                    Task { await toggleDictation() }
                }
                .buttonStyle(DSButtonStyle(kind: dictationOn ? .primary : .outline, height: 32))
                .disabled(disabled || recording.isRecording || transcribing)
                if gateSpeech && dictating.isRecording {
                    Button("Cancel") { dictating.cancel() }.buttonStyle(DSButtonStyle(kind: .outline, height: 32))
                }
                Button(recording.isRecording ? "Stop recording" : "Record voice", systemImage: recording.isRecording ? "stop.fill" : "waveform") {
                    Task { await toggleRecording() }
                }
                .buttonStyle(DSButtonStyle(kind: recording.isRecording ? .primary : .outline, height: 32))
                .disabled(disabled || dictationOn || transcribing)
            }
            if gateSpeech && dictating.isRecording {
                Text("Recording \(Self.clock(dictating.seconds)). Stop dictation writes it into the instructions. Stops after five minutes.")
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
            } else if dictation.isListening {
                Text("Listening… What you say is added to the instructions.").font(Typo.caption).foregroundStyle(Theme.secondary)
            } else if transcribing {
                Text("Writing what you said…").font(Typo.caption).foregroundStyle(Theme.secondary)
            } else if recording.isRecording {
                Text("Recording \(Self.clock(recording.seconds))… Stops after three minutes.").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            if case .denied(let why) = dictation.state { Text(why).font(Typo.caption).foregroundStyle(Theme.danger) }
        }
        .task {
            #if DEBUG
            if Demo.isOn { return }
            #endif
            gateSpeech = await Workbench.gateDictation(store.rpc)
        }
        .onDisappear { dictation.stop(); dictating.cancel(); recording.cancel() }
    }

    static func clock(_ s: Double) -> String { String(format: "%d:%02d", Int(s) / 60, Int(s) % 60) }

    private func toggleDictation() async {
        if !gateSpeech {
            dictation.toggle(current: text) { text = $0 }
            return
        }
        if dictating.isRecording { dictating.stop(); return }
        do {
            let started = try await dictating.start(limit: 300) { data, seconds in
                guard let data else { return }
                Task { await transcribe(data, seconds) }
            }
            if !started { onError("Allow the microphone for Vertex in Settings to dictate.") }
        } catch { onError(error.localizedDescription) }
    }

    private func transcribe(_ data: Data, _ seconds: Double) async {
        transcribing = true
        defer { transcribing = false }
        do {
            let said = try await Workbench.transcribe(store.rpc, audio: data, contentType: CaptureRecorder.contentType, seconds: seconds)
            if said.isEmpty { onError("No speech was heard.") } else { text = Workbench.append(said, to: text) }
        } catch { onError(error.localizedDescription) }
    }

    private func toggleRecording() async {
        if recording.isRecording { recording.stop(); return }
        do {
            let started = try await recording.start(limit: 180) { data, _ in
                guard let data else { return }
                let stamp = Int(Date().timeIntervalSince1970 * 1000)
                onAudio("voice-\(stamp).m4a", data)
            }
            if !started { onError("Allow the microphone for Vertex in Settings to record.") }
        } catch { onError(error.localizedDescription) }
    }
}

/// Records AAC audio (`.m4a`, sent as audio/mp4) into the temporary folder, up to a limit.
/// When it ends (stopped, or at the limit) it hands over the bytes and the seconds; a cancel hands over nothing.
@MainActor @Observable
final class CaptureRecorder: NSObject, AVAudioRecorderDelegate {
    static let contentType = "audio/mp4"
    private(set) var isRecording = false
    private(set) var seconds: Double = 0
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var ticker: Task<Void, Never>?
    @ObservationIgnored private var file: URL?
    @ObservationIgnored private var cancelled = false
    @ObservationIgnored private var onDone: ((Data?, Double) -> Void)?

    nonisolated static let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100.0, AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
    ]

    /// false when the microphone is not allowed.
    func start(limit: TimeInterval, onDone: @escaping (Data?, Double) -> Void) async throws -> Bool {
        guard !isRecording else { return true }
        guard await AVAudioApplication.requestRecordPermission() else { return false }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        let url = FileManager.default.temporaryDirectory.appending(path: "capture-\(UUID().uuidString.prefix(8)).m4a")
        let r = try AVAudioRecorder(url: url, settings: Self.settings)
        r.delegate = self
        guard r.record(forDuration: limit) else {
            throw HarnessError.remote(code: "microphone", message: "The microphone could not start recording.")
        }
        recorder = r; file = url; cancelled = false; seconds = 0
        self.onDone = onDone
        isRecording = true
        ticker = Task { @MainActor [weak self] in
            while let self, self.isRecording, let r = self.recorder {
                self.seconds = r.currentTime
                try? await Task.sleep(for: .milliseconds(250))
            }
        }
        return true
    }

    func stop() { recorder?.stop() }

    /// Stops and forgets the recording.
    func cancel() {
        guard isRecording else { return }
        cancelled = true
        recorder?.stop()
    }

    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in self.finish(ok: flag) }
    }

    private func finish(ok: Bool) {
        let length = seconds
        ticker?.cancel(); ticker = nil
        recorder = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        let done = onDone
        onDone = nil
        var data: Data?
        if let f = file {
            if ok && !cancelled { data = try? Data(contentsOf: f) }
            try? FileManager.default.removeItem(at: f)
        }
        file = nil
        done?(data?.isEmpty == false ? data : nil, length)
    }
}
#endif
