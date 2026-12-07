import SwiftUI
import AVFoundation

/// Clone your own voice from a recording made here: name the voice, pick its
/// language, read the text shown aloud (or your own words), then Parakeet on
/// gpu-2 transcribes the recording and the sheet checks it against the text
/// that was to be read. The checked words go with the recording to Voicebox:
/// the voice, then its sample (same routes as the web page's "Clone from audio").
struct RecordVoiceSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// Voicebox's languages; offered where a text to read exists.
    var languages: [String]
    /// The new voice: its id and name.
    var done: (String, String) -> Void

    @State private var name = ""
    @State private var language = "fr"
    /// Read the text shown (true) or say anything (false).
    @State private var useScript = true
    @State private var recorder = VoiceRecorder()
    @State private var player = VoicePlayer()

    /// What Parakeet heard; nil: not transcribed yet.
    @State private var heard: String?
    @State private var check: VoiceStudio.TextCheck?
    /// The words sent with the recording (the sample's reference text).
    @State private var words = ""
    @State private var busy: String?
    @State private var error: String?

    private var options: [String] {
        let all = languages.filter { VoiceStudio.referenceTexts[$0] != nil && VoiceStudio.transcribeLanguages.contains($0) }
        return all.isEmpty ? ["fr", "en"] : all
    }
    private var script: String { VoiceStudio.referenceTexts[language] ?? VoiceStudio.referenceTexts["en"]! }

    private var seconds: Double { recorder.duration ?? recorder.seconds }
    private var lengthOK: Bool { recorder.file != nil && VoiceStudio.sampleSeconds.contains(seconds) }

    private var createDisabled: Bool {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return busy != nil || recorder.isRecording || n.isEmpty || n.count > VoiceStudio.nameMax || !lengthOK
            || heard == nil || words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        #if os(macOS)
        MacSheet(title: "Record your voice", confirm: busy == "Creating the voice…" ? "Creating…" : "Create voice",
                 confirmDisabled: createDisabled, onCancel: { close() }, onConfirm: { Task { await create() } }) {
            fields
        }
        #else
        NavigationStack {
            Form { fields }
                .navigationTitle("Record your voice").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { close() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(busy == "Creating the voice…" ? "Creating…" : "Create") { Task { await create() } }
                            .disabled(createDisabled)
                            .accessibilityIdentifier("recordVoice.create")
                    }
                }
        }
        .interactiveDismissDisabled(recorder.isRecording || busy != nil)
        #endif
    }

    @ViewBuilder private var fields: some View {
        Section {
            TextField("Name", text: $name)
                .onChange(of: name) { _, n in if n.count > VoiceStudio.nameMax { name = String(n.prefix(VoiceStudio.nameMax)) } }
                .accessibilityIdentifier("recordVoice.name")
            Picker("Language", selection: $language) {
                ForEach(options, id: \.self) { Text(VoiceStudio.name($0)).tag($0) }
            }
            .onChange(of: language) { _, _ in resetCheck() }
            .disabled(recorder.isRecording || busy != nil)
            .accessibilityIdentifier("recordVoice.language")
            Toggle("Read the text below", isOn: $useScript)
                .onChange(of: useScript) { _, _ in resetCheck() }
                .disabled(recorder.isRecording || busy != nil)
        } header: {
            Text("New voice")
        } footer: {
            Text(useScript ? "Reading a known text lets the app check what Parakeet heard." : "Say anything for 10 to 20 seconds; you check the words Parakeet heard.")
        }

        Section {
            if useScript {
                Text(script).font(.system(size: 19, weight: .regular)).lineSpacing(4)
                    .foregroundStyle(Theme.ink)
                    .padding(.vertical, Space.xs)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("recordVoice.script")
            }
            recordControls
        } header: {
            Text(useScript ? "Read this aloud" : "Record")
        } footer: {
            Text("A quiet room, your usual voice, the microphone a hand's width away. 10 to 20 seconds is best; it stops by itself at \(Int(VoiceStudio.sampleSeconds.upperBound)) seconds.")
        }
        // Parakeet starts as soon as a recording of a usable length ends.
        .onChange(of: recorder.duration) { _, d in
            if let d, VoiceStudio.sampleSeconds.contains(d) { Task { await transcribe() } }
        }

        if heard != nil || busy == "Transcribing with Parakeet…" { checkSection }

        if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("recordVoice.error") }
    }

    // MARK: Recording

    @ViewBuilder private var recordControls: some View {
        if recorder.isRecording {
            HStack(spacing: Space.m) {
                Circle().fill(Theme.danger).frame(width: 10, height: 10)
                Text(VoiceStudio.clock(max(recorder.seconds, 0.5)) ?? "0:00").font(.system(.body, design: .monospaced))
                LevelBar(level: recorder.level)
                Button { recorder.stop() } label: { Label("Stop", systemImage: "stop.fill") }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("recordVoice.stop")
            }
        } else if recorder.file != nil {
            HStack(spacing: Space.m) {
                Button { togglePlay() } label: {
                    Label(player.playing == "recording" ? "Stop" : "Play", systemImage: player.playing == "recording" ? "stop.fill" : "play.fill")
                }
                .accessibilityIdentifier("recordVoice.play")
                Text(VoiceStudio.clock(seconds) ?? "0:00").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.secondary)
                Spacer()
                Button { Task { await record() } } label: { Label("Record again", systemImage: "arrow.counterclockwise") }
                    .disabled(busy != nil)
                    .accessibilityIdentifier("recordVoice.again")
            }
            .buttonStyle(.borderless)
            if let hint = lengthHint {
                Text(hint).font(Typo.footnote).foregroundStyle(lengthOK ? Theme.warnText : Theme.danger)
            }
        } else {
            Button { Task { await record() } } label: {
                Label("Start recording", systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 36)
            }
            .disabled(busy != nil)
            .accessibilityIdentifier("recordVoice.record")
        }
        if recorder.denied {
            Text(micDeniedText).font(Typo.footnote).foregroundStyle(Theme.danger)
        }
    }

    private var micDeniedText: String {
        #if os(macOS)
        "Vertex may not use the microphone. Allow it in System Settings, Privacy & Security, Microphone."
        #else
        "Vertex may not use the microphone. Allow it in Settings, Vertex, Microphone."
        #endif
    }

    private var lengthHint: String? {
        let s = seconds
        if s < VoiceStudio.sampleSeconds.lowerBound { return "Too short: Voicebox needs at least \(Int(VoiceStudio.sampleSeconds.lowerBound)) seconds. Record again." }
        if s > VoiceStudio.sampleSeconds.upperBound { return "Too long: at most \(Int(VoiceStudio.sampleSeconds.upperBound)) seconds. Record again." }
        if s < VoiceStudio.idealSeconds.lowerBound { return "Usable, but 10 seconds or more gives a closer voice." }
        return nil
    }

    // MARK: Check

    @ViewBuilder private var checkSection: some View {
        Section {
            if busy == "Transcribing with Parakeet…" {
                HStack { ProgressView().controlSize(.small); Text("Transcribing with Parakeet on the Sparks…").foregroundStyle(Theme.secondary) }
            } else if let heard {
                if let c = check {
                    if c.matches {
                        Label("Parakeet heard the text (\(c.percent) % match). The text you read goes with the recording.", systemImage: "checkmark.circle.fill")
                            .foregroundStyle(Theme.success).font(Typo.callout)
                            .accessibilityIdentifier("recordVoice.match")
                    } else {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            Label("Parakeet heard something else (\(c.percent) % match).", systemImage: "exclamationmark.triangle.fill")
                                .foregroundStyle(Theme.warnText).font(Typo.callout)
                            if !c.missing.isEmpty {
                                Text("Not heard: \(c.missing.joined(separator: ", "))").font(Typo.footnote).foregroundStyle(Theme.secondary)
                            }
                            Text("Record again, or make the words below exactly what you said.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                        }
                        .accessibilityIdentifier("recordVoice.mismatch")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("Parakeet heard").font(Typo.caption).foregroundStyle(Theme.tertiary)
                    Text(heard.isEmpty ? "Nothing." : heard).font(Typo.callout).foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("recordVoice.heard")
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("Words spoken in the recording").font(Typo.caption).foregroundStyle(Theme.tertiary)
                    #if os(macOS)
                    MacTextEditor(text: $words, placeholder: "The exact words you said", minHeight: 80)
                        .accessibilityIdentifier("recordVoice.words")
                    #else
                    TextEditor(text: $words).frame(minHeight: 90).accessibilityIdentifier("recordVoice.words")
                    #endif
                }
                Button("Transcribe again") { Task { await transcribe() } }
                    .buttonStyle(.borderless)
                    .disabled(busy != nil || recorder.file == nil)
            }
        } header: {
            Text("Check the text")
        } footer: {
            Text("Voicebox learns the voice from the recording and these words, so they must be what you said.")
        }
        if busy == "Creating the voice…" {
            HStack { ProgressView().controlSize(.small); Text("Creating the voice in Voicebox…").foregroundStyle(Theme.secondary) }
        }
    }

    // MARK: Actions

    private func resetCheck() {
        guard let h = heard else { return }
        if useScript {
            let c = VoiceStudio.check(script: script, heard: h)
            check = c
            words = c.matches ? script : h
        } else {
            check = nil
            words = h
        }
    }

    private func record() async {
        player.stop()
        heard = nil; check = nil; words = ""; error = nil
        do {
            try await recorder.start()
        } catch let e { error = e.localizedDescription }
    }

    private func togglePlay() {
        guard let f = recorder.file else { return }
        if player.playing == "recording" { player.stop(); return }
        do { try player.play(f, id: "recording") } catch let e { error = e.localizedDescription }
    }

    private func transcribe() async {
        guard let f = recorder.file, VoiceStudio.sampleSeconds.contains(seconds) else { return }
        busy = "Transcribing with Parakeet…"
        defer { busy = nil }
        do {
            let data = try Data(contentsOf: f)
            heard = try await VoiceStudio.transcribe(store.rpc, wav: data, language: language)
            error = nil
            resetCheck()
        } catch let e { error = e.localizedDescription }
    }

    private func create() async {
        guard !createDisabled, let f = recorder.file else { return }
        let voiceName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = "Creating the voice…"
        defer { busy = nil }
        do {
            let id = try await VoiceStudio.cloneRecording(store.rpc, name: voiceName, language: language,
                                                          wav: try Data(contentsOf: f), words: text)
            close()
            done(id, voiceName)
        } catch let e { error = e.localizedDescription }
    }

    private func close() {
        player.stop()
        recorder.discard()
        dismiss()
    }
}

/// The microphone level while recording.
private struct LevelBar: View {
    var level: Float
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hairline)
                Capsule().fill(Theme.brand).frame(width: max(4, g.size.width * CGFloat(level)))
            }
        }
        .frame(height: 6)
        .animation(.linear(duration: 0.1), value: level)
        .accessibilityHidden(true)
    }
}

/// Records a 16-bit mono WAV (what Voicebox reads without converting) into the
/// temporary folder, at most `VoiceStudio.sampleSeconds.upperBound` seconds.
@MainActor @Observable
final class VoiceRecorder: NSObject, AVAudioRecorderDelegate {
    private(set) var isRecording = false
    /// Seconds so far while recording.
    private(set) var seconds: Double = 0
    /// The finished recording's length, read from the file.
    private(set) var duration: Double?
    /// 0...1 while recording.
    private(set) var level: Float = 0
    private(set) var file: URL?
    private(set) var denied = false
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var ticker: Task<Void, Never>?

    nonisolated static let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 24_000.0, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
    ]

    func start() async throws {
        discard()
        guard await Self.permission() else { denied = true; return }
        denied = false
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)
        #endif
        let url = FileManager.default.temporaryDirectory.appending(path: "voice-recording-\(UUID().uuidString.prefix(8)).wav")
        let r = try AVAudioRecorder(url: url, settings: Self.settings)
        r.delegate = self
        r.isMeteringEnabled = true
        guard r.record(forDuration: VoiceStudio.sampleSeconds.upperBound) else {
            throw HarnessError.remote(code: "microphone", message: "The microphone could not start recording.")
        }
        recorder = r
        file = url
        isRecording = true
        ticker = Task { @MainActor [weak self] in
            while let self, self.isRecording, let r = self.recorder {
                r.updateMeters()
                self.seconds = r.currentTime
                // -50 dB and below is silence; 0 dB is full scale.
                self.level = max(0, min(1, (r.averagePower(forChannel: 0) + 50) / 50))
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    func stop() { recorder?.stop() }

    /// Stop and forget the recording, its file deleted.
    func discard() {
        recorder?.delegate = nil
        recorder?.stop()
        finish()
        if let f = file { try? FileManager.default.removeItem(at: f) }
        file = nil
        duration = nil
        seconds = 0
    }

    private func finish() {
        ticker?.cancel()
        ticker = nil
        recorder = nil
        isRecording = false
        level = 0
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in
            self.finish()
            if let f = self.file, let audio = try? AVAudioFile(forReading: f) {
                self.duration = Double(audio.length) / audio.fileFormat.sampleRate
            }
        }
    }

    private static func permission() async -> Bool {
        #if os(macOS)
        return await Dictation.microphoneAccess()
        #else
        return await AVAudioApplication.requestRecordPermission()
        #endif
    }
}
