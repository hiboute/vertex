import AVFoundation
import Speech
import SwiftUI

/// Talk in the composer: live speech to text into the field, as the Claude
/// app's microphone. Tap to start, tap again (or send) to stop. What was
/// typed before stays; the transcript is appended after it. The same engine
/// runs on the Mac (Speech and AVAudioEngine exist there; only the audio
/// session is iPhone-only).
@MainActor @Observable
final class Dictation {
    enum State: Equatable { case idle, starting, listening, denied(String) }

    private(set) var state: State = .idle
    /// 0...1, the input level for the little meter while listening.
    private(set) var level: Double = 0

    /// A fresh engine per start: an engine kept across a device change keeps
    /// the old input's format and fails the next tap.
    private var engine: AVAudioEngine?
    private var configObserver: (any NSObjectProtocol)?
    /// Counts starts: a start that waited on the permission prompt goes on
    /// only if no stop, and no later start, came in the meantime.
    private var attempt = 0
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var prefix = ""
    private var onText: ((String) -> Void)?

    var isListening: Bool { state == .listening || state == .starting }

    /// The field's text with the transcript after what was typed before.
    nonisolated static func merge(prefix: String, transcript: String) -> String {
        let t = transcript.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty else { return prefix }
        guard !prefix.isEmpty else { return t }
        return prefix.hasSuffix(" ") || prefix.hasSuffix("\n") ? prefix + t : prefix + " " + t
    }

    func toggle(current: String, onText: @escaping (String) -> Void) {
        if isListening { stop() } else { Task { await start(current: current, onText: onText) } }
    }

    func start(current: String, onText: @escaping (String) -> Void) async {
        guard !isListening else { return }
        state = .starting
        attempt += 1
        let mine = attempt
        let allowed = await Self.authorize()
        // stop() while the permission prompt was up wins: nothing starts and
        // nothing is written back into the field.
        guard state == .starting, attempt == mine else { return }
        guard allowed else {
            #if os(macOS)
            state = .denied("Allow Microphone and Speech Recognition for Vertex in System Settings > Privacy & Security to talk.")
            #else
            state = .denied("Allow Microphone and Speech Recognition for Harness in Settings to talk.")
            #endif
            return
        }
        let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
        guard let recognizer, recognizer.isAvailable else {
            state = .denied("Speech recognition is not available right now.")
            return
        }
        self.recognizer = recognizer
        self.prefix = current
        self.onText = onText
        do {
            #if os(iOS)
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            #endif

            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            // No input device (a Mac without a microphone): installTap would
            // raise an Objective-C exception that Swift cannot catch.
            guard format.sampleRate > 0, format.channelCount > 0 else {
                stop()
                state = .denied("No microphone is connected.")
                return
            }

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
            if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
            self.request = request
            self.engine = engine

            input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tapBlock(request) { [weak self] level in
                Task { @MainActor in self?.level = level }
            })
            // The input device changed (unplugged, switched): the tap's format
            // no longer holds, so stop cleanly rather than record silence.
            configObserver = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.engine === engine else { return }
                    self.stop()
                }
            }
            engine.prepare()
            try engine.start()

            task = recognizer.recognitionTask(with: request, resultHandler: Self.resultBlock { [weak self] text, done in
                Task { @MainActor in
                    // A late answer from an earlier recording leaves this one alone.
                    guard let self, self.request === request else { return }
                    if let text { self.onText?(Self.merge(prefix: self.prefix, transcript: text)) }
                    if done { self.stop() }
                }
            })
            state = .listening
            Haptics.tap()
        } catch {
            stop()
            state = .denied("Could not start the microphone: \(error.localizedDescription)")
        }
    }

    func stop() {
        guard state != .idle else { return }
        if let configObserver { NotificationCenter.default.removeObserver(configObserver) }
        configObserver = nil
        if let engine {
            if engine.isRunning { engine.stop() }
            engine.inputNode.removeTap(onBus: 0)
        }
        engine = nil
        request?.endAudio()
        task?.finish()
        request = nil
        task = nil
        onText = nil
        level = 0
        if case .denied = state {} else { state = .idle }
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    func clearError() { if case .denied = state { state = .idle } }

    private static func authorize() async -> Bool {
        let speech: Bool = await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        guard speech else { return false }
        #if os(macOS)
        return await Self.microphoneAccess()
        #else
        return await AVAudioApplication.requestRecordPermission()
        #endif
    }

    #if os(macOS)
    /// The Mac's microphone permission (TCC): asks once, then answers from the
    /// user's choice in System Settings > Privacy & Security > Microphone.
    nonisolated static func microphoneAccess() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined:
            return await withCheckedContinuation { c in
                AVCaptureDevice.requestAccess(for: .audio) { c.resume(returning: $0) }
            }
        default: return false
        }
    }
    #endif

    /// Built outside the main actor: the audio and speech callbacks run on their own threads.
    nonisolated private static func tapBlock(_ request: SFSpeechAudioBufferRecognitionRequest,
                                             level: @escaping @Sendable (Double) -> Void) -> AVAudioNodeTapBlock {
        { buffer, _ in
            request.append(buffer)
            level(rms(buffer))
        }
    }

    nonisolated private static func resultBlock(_ handle: @escaping @Sendable (String?, Bool) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            handle(result?.bestTranscription.formattedString, error != nil || (result?.isFinal ?? false))
        }
    }

    nonisolated private static func rms(_ buffer: AVAudioPCMBuffer) -> Double {
        guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
        let rms = sqrt(sum / Float(buffer.frameLength))
        return Double(min(1, rms * 12))
    }
}
