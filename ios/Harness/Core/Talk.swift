import AVFoundation
import Foundation
import Observation
#if os(iOS)
import UIKit
#endif

/// Talk mode: a live voice conversation in a project chat (the Projects plugin's
/// `talk.js`), as on the web. The server writes what both sides say, the threads it
/// starts and their reports in the project chat; here are only the sound, the state
/// of the voice bar and the socket.
///
/// `WS api/project-threads/talk?projectId=`: binary messages are PCM 16-bit mono
/// 24 kHz both ways, text messages are JSON (`TalkProgress.receive`).
@MainActor @Observable
final class Talk {
    struct Voice: Identifiable, Equatable {
        var id: String
        var name: String
        var language: String
    }

    static let path = "api/project-threads/talk"
    private static let harness = ["x-harness": "1"]

    /// The server has a voice service and a Projects plugin with talk mode.
    private(set) var available = false
    private(set) var voices: [Voice] = []
    private(set) var voice = ""

    /// The project chat they talk in; nil when there is no conversation (an ended one that failed stays, with its reason).
    private(set) var sessionId: String?
    private(set) var projectId: String?
    private(set) var progress = TalkProgress()
    private(set) var muted = false
    /// They type while the conversation goes on: the message box is shown instead of the bar.
    var typing = false
    /// The chat on screen, so that the pill shows everywhere else: the microphone is never open unseen.
    private(set) var chatOnScreen: String?

    /// The sound level now, read by the waveform (`TalkWave`) as it draws.
    @ObservationIgnored private(set) var level: Double = 0

    @ObservationIgnored private var audio: TalkAudio?
    @ObservationIgnored private var socket: URLSessionWebSocketTask?
    @ObservationIgnored private var urlSession: URLSession?
    @ObservationIgnored private var run: Task<Void, Never>?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private var restarts = 0
    /// Tells a late answer of an earlier conversation from this one's.
    @ObservationIgnored private var generation = 0

    /// A conversation is open (or opening).
    var isLive: Bool { sessionId != nil && progress.phase != .ended }
    func isIn(_ session: String) -> Bool { sessionId == session }
    /// The pill: they talk, and the chat they talk in is not on screen.
    var showsPill: Bool { isLive && chatOnScreen != sessionId }

    func appeared(_ session: String) { chatOnScreen = session }
    func disappeared(_ session: String) { if chatOnScreen == session { chatOnScreen = nil } }

    // MARK: The server

    /// Asked each time a project chat opens: an administrator can turn it on.
    func refresh(_ rpc: RPCClient) async {
        #if DEBUG
        if Demo.isOn { available = true; voices = Self.parseVoices(Self.demoVoices); voice = "v1"; return }
        #endif
        guard let v = try? await rpc.http("GET", Self.path) else { return }
        available = v["available"]?.bool == true
        if available, voices.isEmpty { await refreshVoices(rpc) }
    }

    func refreshVoices(_ rpc: RPCClient) async {
        guard let v = try? await rpc.http("GET", Self.path + "/voices") else { return }
        voices = Self.parseVoices(v)
        voice = v["voice"]?.string ?? ""
    }

    nonisolated static func parseVoices(_ v: JSONValue) -> [Voice] {
        (v["voices"]?.array ?? []).compactMap { v in
            guard let id = v["id"]?.string, let name = v["name"]?.string else { return nil }
            return Voice(id: id, name: name, language: v["language"]?.string ?? "")
        }
    }

    /// The voice that answers, from the next answer on and for the next conversations.
    func choose(_ id: String, _ rpc: RPCClient) {
        guard id != voice else { return }
        let before = voice
        voice = id
        Task {
            do { _ = try await rpc.http("POST", "api/project-threads/act", json: .object(["action": .string("talk.voice"), "voice": .string(id)]), headers: Self.harness) }
            catch { if voice == id { voice = before } }
        }
    }

    // MARK: The conversation

    func start(projectId: String, sessionId: String, auth: AuthStore) {
        close()
        generation += 1
        let gen = generation
        self.projectId = projectId
        self.sessionId = sessionId
        progress = TalkProgress()
        muted = false
        typing = false
        restarts = 0
        #if DEBUG
        if Demo.isOn { _ = progress.receive(.object(["type": .string("ready")])); return }
        #endif
        run = Task { [weak self] in
            guard await Self.microphoneAccess() else {
                self?.fail(gen, Self.deniedMessage)
                return
            }
            guard let self, gen == self.generation, self.isLive else { return }
            do { try self.startAudio(gen) } catch {
                self.fail(gen, (error as? TalkAudio.Failure)?.message ?? "Could not start the microphone: \(error.localizedDescription)")
                return
            }
            self.watchAudio(gen)
            await self.converse(gen, Self.request(projectId: projectId, cookie: auth.cookieHeader))
        }
    }

    /// Ends the conversation, or takes the reason of a failed one off the screen.
    func close() {
        guard sessionId != nil else { return }
        generation += 1
        // The server writes what is still being said before it closes.
        socket?.send(.string(#"{"type":"end"}"#)) { _ in }
        release()
        sessionId = nil
        projectId = nil
        progress = TalkProgress()
        typing = false
    }

    func toggleMute() {
        muted.toggle()
        level = 0
    }

    /// Stops the answer being spoken, without a word.
    func interrupt() {
        guard progress.phase == .speaking else { return }
        audio?.flush()
        socket?.send(.string(#"{"type":"interrupt"}"#)) { _ in }
    }

    private func fail(_ gen: Int, _ message: String) {
        guard gen == generation else { return }
        release()
        progress.fail(message)
        typing = false
    }

    private func release() {
        run?.cancel(); run = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        audio?.stop(); audio = nil
        socket?.cancel(with: .normalClosure, reason: nil); socket = nil
        urlSession?.finishTasksAndInvalidate(); urlSession = nil
        level = 0
        #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    nonisolated static func request(projectId: String, cookie: String?) -> URLRequest {
        var c = URLComponents(url: Config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "http" ? "ws" : "wss"
        c.queryItems = [URLQueryItem(name: "projectId", value: projectId)]
        var req = URLRequest(url: c.url!)
        if let cookie { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        return req
    }

    private func converse(_ gen: Int, _ request: URLRequest) async {
        let cfg = URLSessionConfiguration.default
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 30
        let session = URLSession(configuration: cfg)
        let task = session.webSocketTask(with: request)
        urlSession = session
        socket = task
        task.resume()
        while gen == generation, !Task.isCancelled {
            let message: URLSessionWebSocketTask.Message
            do { message = try await task.receive() } catch {
                fail(gen, progress.ready ? "The connection was lost." : "The voice could not be reached.")
                return
            }
            guard gen == generation else { return }
            switch message {
            case .data(let pcm): audio?.play(pcm)
            case .string(let text):
                guard let event = try? JSONValue.parse(Data(text.utf8)) else { continue }
                switch progress.receive(event, playing: audio?.isPlaying == true) {
                case .flush: audio?.flush()
                case .ended(let reason):
                    if reason.isEmpty { close() } else { fail(gen, reason) }
                    return
                case nil: break
                }
            @unknown default: break
            }
        }
    }

    // MARK: The sound

    private func startAudio(_ gen: Int) throws {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)
        UIApplication.shared.isIdleTimerDisabled = true
        #endif
        // Main queue, in order: the sound must arrive as it was said.
        audio = try TalkAudio(onMic: { [weak self] pcm, level in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.heard(gen, pcm, level) } }
        }, onPlay: { [weak self] level in
            DispatchQueue.main.async { MainActor.assumeIsolated { if let self, gen == self.generation, level > 0 || self.audio?.isPlaying == true { self.level = level } } }
        }, onIdle: { [weak self] in
            DispatchQueue.main.async { MainActor.assumeIsolated { if let self, gen == self.generation { self.level = 0; self.progress.playbackEnded() } } }
        })
    }

    private func heard(_ gen: Int, _ pcm: Data, _ level: Double) {
        guard gen == generation, let audio else { return }
        if !audio.isPlaying { self.level = muted ? 0 : level }
        guard progress.ready else { return }
        // Silence while muted: the voice service needs the time to go on to know that they stopped.
        // Without echo cancellation it would hear itself: it listens once it has spoken.
        let silent = muted || (!audio.cancelsEcho && audio.isPlaying)
        socket?.send(.data(silent ? Data(count: pcm.count) : pcm)) { _ in }
    }

    /// Headphones plugged in, a phone call, another app: the sound starts again where the conversation is.
    private func watchAudio(_ gen: Int) {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] note in
            let engine = note.object as? AVAudioEngine
            MainActor.assumeIsolated {
                guard let self, gen == self.generation, let audio = self.audio, audio.engine === engine, !audio.engine.isRunning else { return }
                self.restartAudio(gen)
            }
        })
        #if os(iOS)
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            MainActor.assumeIsolated {
                guard let self, gen == self.generation, raw == AVAudioSession.InterruptionType.ended.rawValue else { return }
                self.restartAudio(gen)
            }
        })
        observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if let self, gen == self.generation { self.restartAudio(gen) } }
        })
        #endif
    }

    private func restartAudio(_ gen: Int) {
        restarts += 1
        audio?.stop(); audio = nil
        progress.playbackEnded()
        guard restarts <= 20 else { fail(gen, "The microphone keeps stopping."); return }
        do { try startAudio(gen) } catch { fail(gen, (error as? TalkAudio.Failure)?.message ?? "The microphone stopped: \(error.localizedDescription)") }
    }

    private static func microphoneAccess() async -> Bool {
        #if os(macOS)
        return await Dictation.microphoneAccess()
        #else
        return await AVAudioApplication.requestRecordPermission()
        #endif
    }

    #if os(macOS)
    private static let deniedMessage = "Allow the microphone for Vertex in System Settings > Privacy & Security."
    #else
    private static let deniedMessage = "Allow the microphone for Vertex in Settings."
    #endif

    #if DEBUG
    private static let demoVoices = JSONValue.object(["voices": .array([
        .object(["id": .string("v1"), "name": .string("Ava"), "language": .string("en")]),
        .object(["id": .string("v2"), "name": .string("Thomas"), "language": .string("fr")]),
    ])])
    #endif
}

/// What the voice bar shows, from the server's messages and the end of the sound.
struct TalkProgress: Equatable {
    enum Phase: String { case connecting, listening, thinking, working, speaking, ended }
    enum Effect: Equatable {
        /// The person started to speak: what still plays is dropped.
        case flush
        /// The server ended the conversation; empty for a normal end.
        case ended(String)
    }

    private(set) var phase: Phase = .connecting
    private(set) var ready = false
    /// What the person is saying, as it is recognized.
    private(set) var words = ""
    private(set) var error = ""
    /// The answer is complete; its sound can still play.
    private var replied = false

    mutating func receive(_ event: JSONValue, playing: Bool = false) -> Effect? {
        guard phase != .ended else { return nil }
        switch event["type"]?.string {
        case "ready": ready = true; phase = .listening
        case "hearing": phase = .listening; words = ""; return .flush
        case "heard": words = event["text"]?.string ?? ""
        case "thinking": phase = .thinking
        case "speaking": phase = .thinking; words = ""; replied = false
        case "said": phase = .speaking
        case "working": phase = .working
        case "done":
            replied = true
            if !playing { playbackEnded() }
        case "ended": return .ended(event["message"]?.string ?? "")
        default: break
        }
        return nil
    }

    /// Spoken to the end: the voice stops later than its text. A tool it called keeps it at work.
    mutating func playbackEnded() {
        guard replied else { return }
        replied = false
        if phase == .speaking || phase == .thinking { phase = .listening }
    }

    mutating func fail(_ message: String) { phase = .ended; error = message; words = "" }

    /// Beside the waveform: the person's words while there are some, else the state.
    func label(muted: Bool) -> String {
        switch phase {
        case .connecting: "Connecting…"
        case .listening: muted ? "Muted" : "Listening"
        case .thinking: "Thinking…"
        case .working: "On it…"
        case .speaking: "Speaking"
        case .ended: error
        }
    }
    var showsWords: Bool { !words.isEmpty && (phase == .listening || phase == .thinking) }
}

/// The microphone as 24 kHz PCM with the speaker's sound taken out of it (Apple's voice
/// processing), and a player that can be cut at once. Made and used on the main queue; the
/// blocks are called from the audio threads.
final class TalkAudio: @unchecked Sendable {
    struct Failure: Error { var message: String }

    static let rate = 24_000.0
    let engine = AVAudioEngine()
    /// False where the device pair does not allow voice processing (some Macs' microphone and speaker).
    private(set) var cancelsEcho = true
    private let player = AVAudioPlayerNode()
    private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: TalkAudio.rate, channels: 1, interleaved: false)!
    private let onIdle: @Sendable () -> Void
    private let lock = NSLock()
    private var queued = 0
    private var epoch = 0

    init(onMic: @escaping @Sendable (Data, Double) -> Void, onPlay: @escaping @Sendable (Double) -> Void, onIdle: @escaping @Sendable () -> Void) throws {
        self.onIdle = onIdle
        do { try open(onMic: onMic, onPlay: onPlay, voiceProcessing: true) } catch {
            if error is Failure { throw error }
            close()
            cancelsEcho = false
            try open(onMic: onMic, onPlay: onPlay, voiceProcessing: false)
        }
    }

    private func open(onMic: @escaping @Sendable (Data, Double) -> Void, onPlay: @escaping @Sendable (Double) -> Void, voiceProcessing: Bool) throws {
        let input = engine.inputNode
        // No input device (a Mac without a microphone): a tap would raise an exception Swift cannot catch.
        guard input.outputFormat(forBus: 0).sampleRate > 0, input.outputFormat(forBus: 0).channelCount > 0 else {
            throw Failure(message: "No microphone is connected.")
        }
        if input.isVoiceProcessingEnabled != voiceProcessing { try input.setVoiceProcessingEnabled(voiceProcessing) }
        let source = input.outputFormat(forBus: 0)
        guard source.sampleRate > 0, source.channelCount > 0, let resampler = TalkResampler(from: source.sampleRate) else {
            throw Failure(message: "No microphone is connected.")
        }
        if player.engine == nil { engine.attach(player) }
        engine.connect(player, to: engine.mainMixerNode, format: format)
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 25), format: source, block: Self.micBlock(resampler, onMic))
        player.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.playBlock(onPlay))
        engine.prepare()
        try engine.start()
        player.play()
    }

    private func close() {
        engine.inputNode.removeTap(onBus: 0)
        if player.engine != nil { player.removeTap(onBus: 0) }
        engine.stop()
    }

    func stop() {
        lock.withLock { epoch += 1; queued = 0 }
        player.stop()
        close()
    }

    var isPlaying: Bool { lock.withLock { queued > 0 } }

    /// Adds to what is being spoken.
    func play(_ pcm: Data) {
        guard engine.isRunning, let buffer = Self.buffer(pcm, format) else { return }
        let mine = lock.withLock { queued += 1; return epoch }
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in self?.played(mine) }
    }

    private func played(_ of: Int) {
        let idle = lock.withLock { () -> Bool in
            guard of == epoch, queued > 0 else { return false }
            queued -= 1
            return queued == 0
        }
        if idle { onIdle() }
    }

    /// Drops what has not been spoken yet.
    func flush() {
        guard isPlaying else { return }
        lock.withLock { epoch += 1; queued = 0 }
        player.stop()
        if engine.isRunning { player.play() }
        onIdle()
    }

    static func buffer(_ pcm: Data, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let count = pcm.count / 2
        guard count > 0, let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)), let out = b.floatChannelData?[0] else { return nil }
        b.frameLength = AVAudioFrameCount(count)
        pcm.withUnsafeBytes { raw in
            for i in 0..<count { out[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768 }
        }
        return b
    }

    // Built outside the main actor: the audio threads call them.
    private static func micBlock(_ resampler: TalkResampler, _ send: @escaping @Sendable (Data, Double) -> Void) -> AVAudioNodeTapBlock {
        { buffer, _ in
            // Voice processing can give several channels: the first is the voice.
            guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            let samples = UnsafeBufferPointer(start: data, count: Int(buffer.frameLength))
            guard let pcm = resampler.convert(samples) else { return }
            send(pcm, rms(samples))
        }
    }

    private static func playBlock(_ tell: @escaping @Sendable (Double) -> Void) -> AVAudioNodeTapBlock {
        { buffer, _ in
            guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            tell(rms(UnsafeBufferPointer(start: data, count: Int(buffer.frameLength))))
        }
    }

    private static func rms(_ x: UnsafeBufferPointer<Float>) -> Double {
        var sum: Float = 0
        for v in x { sum += v * v }
        return Double((sum / Float(max(1, x.count))).squareRoot())
    }
}

/// Any microphone rate to 24 kHz 16-bit, keeping the filter's state from one buffer to the next.
final class TalkResampler: @unchecked Sendable {
    private let converter: AVAudioConverter
    private let source: AVAudioFormat
    private let target: AVAudioFormat

    init?(from rate: Double) {
        guard let source = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false),
              let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: TalkAudio.rate, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: source, to: target) else { return nil }
        self.source = source; self.target = target; self.converter = converter
    }

    func convert(_ samples: UnsafeBufferPointer<Float>) -> Data? {
        guard let base = samples.baseAddress, !samples.isEmpty,
              let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(samples.count)),
              let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(samples.count) * TalkAudio.rate / source.sampleRate) + 32) else { return nil }
        input.frameLength = AVAudioFrameCount(samples.count)
        input.floatChannelData?[0].update(from: base, count: samples.count)
        var given = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return input
        }
        guard error == nil, output.frameLength > 0, let out = output.int16ChannelData?[0] else { return nil }
        return Data(bytes: out, count: Int(output.frameLength) * 2)
    }
}
