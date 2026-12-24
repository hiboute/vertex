import AVFoundation
import Foundation
import Observation

/// Read aloud, as the Voice plugin's web client: an answer is cut into parts by
/// the server (`GET /api/voice/answer`), each part is spoken by the voice
/// service and played in turn while the next one is prepared. The profile's
/// own playback service (`/api/voice/playback`, `custom`) wins over the shared
/// one (`/__harness/api/voice`); both answer audio bytes.
@MainActor @Observable
final class ReadAloud: NSObject, AVAudioPlayerDelegate {
    struct Settings: Equatable {
        var autoRead = false
        /// `auto` follows the language of the text.
        var voice = "auto"
        var speed: Double = 1
    }

    enum Status: Equatable { case idle, loading, playing }

    static let playbackPath = "api/voice/playback"
    static let gatePath = "__harness/api/voice"
    static let speeds: [Double] = [0.75, 1, 1.25, 1.5, 2]
    static let headers = UserAccess.headers

    /// The voice plugin answers and can speak.
    private(set) var available = false
    private(set) var custom = false
    private(set) var voices: [String] = []
    private(set) var settings = Settings()
    private(set) var loaded = false

    /// What is read: `<session>/<message>`, or `<session>/last` for the automatic read.
    private(set) var key: String?
    private(set) var status: Status = .idle
    private(set) var index = 0
    private(set) var total = 0
    private(set) var error: String?

    @ObservationIgnored private var run: Task<Void, Never>?
    @ObservationIgnored private var player: AVAudioPlayer?
    @ObservationIgnored private var finished: CheckedContinuation<Bool, Never>?

    /// Reads the voice profile; without the Voice plugin nothing is offered.
    func refresh(_ rpc: RPCClient) async {
        #if DEBUG
        if Demo.isOn {
            available = true; voices = ["Ava", "Thomas"]; loaded = true
            if Demo.screen == "read-aloud" { key = Demo.chatId + "/last"; status = .playing; index = 1; total = 3 }
            return
        }
        #endif
        do {
            let profile = try await rpc.http("GET", Self.playbackPath)
            if profile["custom"]?.bool == true {
                custom = true
                available = profile["tts"]?.bool ?? true
                voices = profile["voices"]?.array?.compactMap(\.string) ?? []
            } else {
                custom = false
                apply(try await rpc.http("GET", Self.gatePath, headers: Self.headers))
            }
        } catch {
            available = false
        }
        loaded = true
    }

    func reset() {
        stop()
        available = false; custom = false; voices = []; settings = Settings(); loaded = false
    }

    private func apply(_ v: JSONValue) {
        available = v["tts"]?.bool == true
        voices = v["voices"]?.array?.compactMap(\.string) ?? []
        let s = v["settings"]
        settings = Settings(autoRead: s?["autoRead"]?.bool ?? false,
                            voice: s?["voice"]?.string ?? "auto",
                            speed: s?["speed"]?.double ?? 1)
    }

    /// A change of voice, speed or automatic reading: kept on the server for the
    /// shared service, on this device for the profile's own one (as the web).
    func save(_ rpc: RPCClient, _ change: (inout Settings) -> Void) async throws {
        var next = settings
        change(&next)
        if custom || Demo.isOn { settings = next; return }
        let body: JSONValue = ["action": "set", "autoRead": .bool(next.autoRead), "voice": .string(next.voice), "speed": .number(next.speed)]
        apply(try await rpc.http("POST", Self.gatePath, json: body, headers: Self.headers))
    }

    func toggle(_ rpc: RPCClient, sessionId: String, messageId: String) {
        let k = sessionId + "/" + messageId
        if key == k { stop() } else { start(rpc, key: k, sessionId: sessionId, messageId: messageId) }
    }

    /// The last answer of a session, when its turn ends and automatic reading is on.
    func readLast(_ rpc: RPCClient, sessionId: String) {
        guard available, settings.autoRead else { return }
        start(rpc, key: sessionId + "/last", sessionId: sessionId, messageId: nil)
    }

    func stop(error: String? = nil) {
        run?.cancel(); run = nil
        player?.stop(); player = nil
        finished?.resume(returning: false); finished = nil
        key = nil; status = .idle; index = 0; total = 0
        self.error = error
    }

    /// Stops a read of this session (the chat was left).
    func stop(session: String) {
        if key?.hasPrefix(session + "/") == true { stop() }
    }

    func dismissError() { error = nil }

    private func start(_ rpc: RPCClient, key k: String, sessionId: String, messageId: String?) {
        stop()
        key = k; status = .loading
        #if DEBUG
        if Demo.isOn { status = .playing; index = 1; total = 2; return }
        #endif
        run = Task { [weak self] in
            guard let self else { return }
            do {
                var query = ["sessionId": sessionId]
                if let messageId { query["messageId"] = messageId }
                let parts = try await rpc.http("GET", "api/voice/answer", query: query)["chunks"]?.array?.compactMap(\.string) ?? []
                guard !Task.isCancelled, self.key == k else { return }
                guard !parts.isEmpty else { self.stop(error: "There is nothing to read in this answer."); return }
                self.total = parts.count
                var next: Task<Data, Error>? = self.speak(rpc, parts[0])
                for i in parts.indices {
                    guard let current = next else { break }
                    let audio = try await current.value
                    guard !Task.isCancelled, self.key == k else { return }
                    next = i + 1 < parts.count ? self.speak(rpc, parts[i + 1]) : nil
                    self.index = i + 1; self.status = .playing
                    let done = try await self.play(audio)
                    guard done, !Task.isCancelled, self.key == k else { next?.cancel(); return }
                }
                self.stop()
            } catch {
                guard !Task.isCancelled, self.key == k else { return }
                self.stop(error: (error as? LocalizedError)?.errorDescription ?? "Reading aloud failed.")
            }
        }
    }

    private func speak(_ rpc: RPCClient, _ text: String) -> Task<Data, Error> {
        let custom = custom, s = settings
        return Task {
            let body: JSONValue = custom
                ? ["text": .string(text), "chosen": .string(s.voice), "speed": .number(s.speed)]
                : ["text": .string(text)]
            return try await rpc.httpData("POST", custom ? Self.playbackPath : Self.gatePath + "/speak", json: body, headers: Self.headers).data
        }
    }

    /// Plays one part; false when it was stopped before its end.
    private func play(_ audio: Data) async throws -> Bool {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        let p: AVAudioPlayer
        do { p = try AVAudioPlayer(data: audio) } catch { throw HarnessError.remote(code: "audio", message: "This audio could not be played.") }
        p.delegate = self
        player = p
        guard p.play() else { player = nil; throw HarnessError.remote(code: "audio", message: "This audio could not be played.") }
        return await withCheckedContinuation { c in finished = c }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            guard player === self.player else { return }
            self.finished?.resume(returning: true); self.finished = nil
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor in
            guard player === self.player else { return }
            self.finished?.resume(returning: false); self.finished = nil
            self.stop(error: "This audio could not be played.")
        }
    }
}
