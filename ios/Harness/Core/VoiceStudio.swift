import Foundation

/// The harness Voice page (plugins/voicebox/voice-studio): Voicebox on gpu-2's
/// GPU, translation by the Sparks' LLM before a voice speaks, and voices found
/// in the voice catalog and created through the server's queue. Same routes as
/// the web page; admins only (other people's dsh answers `enabled: false`).
enum VoiceStudio {
    static let base = "api/voice-studio"

    /// What the host runs.
    struct Enabled: Equatable {
        var on: Bool
        var voicebox: Bool
        /// The voice catalog (search, preview, create through the queue).
        var catalog: Bool
        var translate: Bool
        /// The text writer (write.js): the Sparks' LLM writes the text to speak.
        var write: Bool
        /// Start voice service (power.js): the host can start the Spark Console's voice recipe.
        var power: Bool

        init(_ v: JSONValue) {
            on = v["enabled"]?.bool ?? false
            voicebox = v["voicebox"]?.bool ?? on
            catalog = v["catalog"]?.bool ?? false
            translate = v["translate"]?.bool ?? false
            write = v["write"]?.bool ?? false
            power = v["power"]?.bool ?? false
        }
        init(on: Bool, voicebox: Bool, catalog: Bool, translate: Bool, write: Bool = false, power: Bool = false) {
            self.on = on; self.voicebox = voicebox; self.catalog = catalog; self.translate = translate; self.write = write; self.power = power
        }
    }

    /// The voice service on the Sparks (`GET /api/voice-studio/power`): Voicebox's state, the
    /// Spark Console recipe Start sends, its latest job and any other model change in the way.
    struct Power: Equatable {
        struct Job: Equatable {
            var state: String
            var detail: String
            var progress: Double?
            var started: Double?
            var finished: Double?
            var isRunning: Bool { state == "running" }
        }
        var canStart: Bool
        var recipeId: String
        var recipeLabel: String
        var available: Bool
        var missing: [String]
        /// ready, loading, off or unknown.
        var voicebox: String
        var job: Job?
        var busy: String?
        var llmLabel: String?
        var llmNode: String?
        /// The Sparks the recipe's model runs on: two when it is split over both (tensor parallel).
        var recipeNodes: [String]

        init(_ v: JSONValue) {
            canStart = v["canStart"]?.bool ?? false
            recipeId = v["recipe"]?["id"]?.string ?? ""
            recipeLabel = v["recipe"]?["label"]?.string ?? recipeId
            available = v["recipe"]?["available"]?.bool ?? false
            missing = (v["recipe"]?["missing"]?.array ?? []).compactMap(\.string)
            recipeNodes = (v["recipe"]?["nodes"]?.array ?? []).compactMap(\.string)
            voicebox = v["voicebox"]?.string ?? "unknown"
            if let j = v["job"], let state = j["state"]?.string {
                job = Job(state: state, detail: j["detail"]?.string ?? "", progress: j["progress"]?.double,
                          started: j["started"]?.double, finished: j["finished"]?.double)
            }
            busy = v["busy"]?["title"]?.string
            llmLabel = v["llm"]?["label"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            llmNode = v["llm"]?["node"]?.string
        }

        var spansBoth: Bool { recipeNodes.count > 1 }

        /// The text model the recipe loads, from its label ("Voice: Voicebox and Parakeet with <model>, gpu-2").
        var modelName: String {
            if let r = recipeLabel.range(of: #"\bwith (.+?),"#, options: .regularExpression) {
                return String(recipeLabel[r].dropFirst(5).dropLast())
            }
            return recipeLabel.replacingOccurrences(of: #"^Voice:\s*"#, with: "", options: .regularExpression)
        }
    }

    /// The host's answer when Voicebox does not answer (index.js `OFF_MESSAGE`): the screen offers Start.
    static let offMessage = "The voice service is off"
    nonisolated static func isOff(_ error: Error) -> Bool {
        if case .remote(_, let message) = error as? HarnessError { return message.hasPrefix(offMessage) }
        return false
    }

    /// What GET state answered. This screen polls it, so it asks with `off=200` for a voice service
    /// that is off to be a normal answer (`{"off": true}`), not a server error every few seconds.
    /// A host from before that still answers 503; both throw the error `isOff` knows.
    nonisolated static func stateAnswer(_ v: JSONValue) throws -> State {
        if v["off"]?.bool == true { throw HarnessError.remote(code: "voice-off", message: v["error"]?.string ?? offMessage) }
        return State(v)
    }

    /// A Voicebox voice (profile).
    struct Voice: Equatable, Identifiable, Hashable {
        var id: String
        var name: String
        var language: String
        /// "cloned", "preset" or "designed".
        var kind: String
        /// The voice's default engine (qwen, kokoro...).
        var engine: String?
        var detail: String?
        /// The license the person declared when creating it, if any.
        var license: String?
        var licenseReference: String?
        /// How many recordings the voice was cloned from.
        var samples: Int

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            samples = v["samples"]?.int ?? 0
            name = v["name"]?.string ?? id
            language = v["language"]?.string ?? "en"
            kind = v["type"]?.string ?? "cloned"
            engine = v["engine"]?.string
            detail = v["description"]?.string
            license = v["license"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            licenseReference = v["licenseReference"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        }
    }

    /// A Voicebox generation.
    struct Take: Equatable, Identifiable {
        var id: String
        var voiceId: String
        var voiceName: String
        var text: String
        var language: String?
        var status: String
        var error: String?
        var seconds: Double?
        var createdAt: Date?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            voiceId = v["voiceId"]?.string ?? ""
            voiceName = v["voice"]?.string ?? "Voice"
            text = v["text"]?.string ?? ""
            language = v["language"]?.string
            let s = v["status"]?.string ?? "completed"
            status = ["generating", "loading_model", "pending"].contains(s) ? "generating" : s
            error = v["error"]?.string
            seconds = v["duration"]?.double
            createdAt = v["createdAt"]?.string.flatMap(VoiceStudio.date)
        }

        var isRunning: Bool { status == "generating" }
        var failed: Bool { status == "failed" || status == "cancelled" }
    }

    struct State: Equatable {
        var voices: [Voice]
        var takes: [Take]
        var languages: [String]
        /// The languages of each engine ("tada:1B" for TADA's small size).
        var engineLanguages: [String: [String]]
        var engines: [String]
        /// Voicebox's models, to download or delete.
        var models: [Model]
        /// The GPU Voicebox runs on ("CUDA", "GPU").
        var device: String?

        init(_ v: JSONValue) {
            models = (v["models"]?.array ?? []).compactMap(Model.init)
            device = v["device"]?.string
            var langs: [String: [String]] = [:]
            for (k, list) in v["engineLanguages"]?.object ?? [:] { langs[k] = (list.array ?? []).compactMap(\.string) }
            voices = (v["voices"]?.array ?? []).compactMap(Voice.init)
            takes = (v["generations"]?.array ?? []).compactMap(Take.init)
            languages = (v["languages"]?.array ?? []).compactMap(\.string)
            engineLanguages = langs
            engines = (v["engines"]?.array ?? []).compactMap(\.string)
        }

        /// The languages a voice can be spoken in with `engine`, else all of Voicebox's.
        func languages(for engine: String?) -> [String] {
            guard let engine, let l = engineLanguages[engine], !l.isEmpty else { return languages }
            return l
        }
    }

    // MARK: Catalog

    /// A voice of the voice catalog, which can be created as a Voicebox voice.
    struct CatalogVoice: Equatable, Identifiable, Hashable {
        /// The catalog's voice id (20 characters).
        var id: String
        var name: String
        var category: String?
        var description: String?
        var labels: [String: String]
        var languages: [String]
        /// The catalog has a free preview of it.
        var preview: Bool

        init?(_ v: JSONValue) {
            guard let id = v["voice_id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            category = v["category"]?.string
            description = v["description"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            var l: [String: String] = [:]
            for (k, value) in v["labels"]?.object ?? [:] {
                if let s = value.string, !s.isEmpty { l[k] = s }
            }
            labels = l
            languages = (v["languages"]?.array ?? []).compactMap(\.string)
            preview = v["preview"]?.bool ?? false
        }

        /// "female · british · young", from the labels that say most.
        var summary: String {
            ["gender", "accent", "age"].compactMap { labels[$0] }.joined(separator: " · ")
        }
    }

    struct SearchResult: Equatable {
        var voices: [CatalogVoice]
        var hasMore: Bool
        /// The query was an exact voice id.
        var byId: Bool

        init(_ v: JSONValue) {
            voices = (v["voices"]?.array ?? []).compactMap(CatalogVoice.init)
            hasMore = v["has_more"]?.bool ?? false
            byId = v["by_id"]?.bool ?? false
        }
    }

    /// A voice creation waiting in, or gone through, the server's queue (one at a time).
    struct CloneJob: Equatable, Identifiable {
        var id: String
        var kind: String?
        /// queued, running, done, failed or cancelled.
        var status: String
        var name: String
        var language: String?
        var voiceId: String?
        var catalogName: String?
        var license: String?
        var licenseReference: String?
        var requestedBy: String?
        var createdAt: Date?
        var startedAt: Date?
        var finishedAt: Date?
        var error: String?
        /// The Voicebox voice made, once done.
        var profileId: String?
        var position: Int?
        /// How many jobs run or wait before this one.
        var ahead: Int?

        init?(_ v: JSONValue) {
            guard let id = v["job_id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            kind = v["kind"]?.string
            status = v["status"]?.string ?? "queued"
            name = v["name"]?.string ?? "Voice"
            language = v["language"]?.string
            voiceId = v["voice_id"]?.string
            catalogName = v["catalog_name"]?.string
            license = v["license"]?.string
            licenseReference = v["license_reference"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            requestedBy = v["requested_by"]?.string
            createdAt = v["created_at"]?.double.map { Date(timeIntervalSince1970: $0) }
            startedAt = v["started_at"]?.double.map { Date(timeIntervalSince1970: $0) }
            finishedAt = v["finished_at"]?.double.map { Date(timeIntervalSince1970: $0) }
            error = v["error"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            profileId = v.at("result.profile_id")?.string
            position = v["position"]?.int
            ahead = v["ahead"]?.int
        }

        /// Waiting or being created: worth polling.
        var isActive: Bool { status == "queued" || status == "running" }

        /// "Waiting, 2 ahead", "Creating…", "Created", "Failed: ...", "Cancelled".
        var statusText: String {
            switch status {
            case "queued":
                if let ahead, ahead > 0 { return "Waiting, \(ahead) ahead" }
                return "Waiting, next in line"
            case "running": return "Creating…"
            case "done": return "Created"
            case "failed": return error.map { "Failed: \($0)" } ?? "Failed"
            case "cancelled": return "Cancelled"
            default: return status
            }
        }
    }

    struct Jobs: Equatable {
        var jobs: [CloneJob]
        var running: Int
        var queued: Int

        init(_ v: JSONValue) {
            jobs = (v["jobs"]?.array ?? []).compactMap(CloneJob.init)
            let list = jobs
            running = v["running"]?.int ?? list.filter { $0.status == "running" }.count
            queued = v["queued"]?.int ?? list.filter { $0.status == "queued" }.count
        }

        /// The latest first.
        var recent: [CloneJob] {
            jobs.sorted { ($0.createdAt ?? .distantPast) > ($1.createdAt ?? .distantPast) }
        }

        var hasActive: Bool { jobs.contains(where: \.isActive) }
    }

    /// The licenses a person can declare, in the order offered (no default).
    static let licenses: [(id: String, label: String)] = [
        ("unknown", "Unknown"), ("CC0-1.0", "CC0-1.0"), ("CC-BY-4.0", "CC-BY-4.0"),
        ("CC-BY-SA-4.0", "CC-BY-SA-4.0"), ("explicit-permission", "Explicit permission"), ("other", "Other"),
    ]
    static func licenseName(_ id: String) -> String { licenses.first { $0.id == id }?.label ?? id }

    /// A text to read for the reference recording, 10 to 20 seconds.
    static let referenceTexts: [String: String] = [
        "fr": "Ce matin, je marche au bord de la rivière. Le soleil se lève et les oiseaux chantent dans les arbres. Je fais une pause près du pont pour écouter le bruit de l'eau. Tout est calme, et je prends le temps de profiter de ce moment.",
        "en": "This morning I walk along the river. The sun is rising and the birds are singing in the trees. I stop for a moment near the bridge to listen to the water. Everything is calm, and I take the time to enjoy it.",
        "de": "Heute Morgen gehe ich am Fluss entlang. Die Sonne geht auf und die Vögel singen in den Bäumen. Ich bleibe kurz an der Brücke stehen und höre dem Wasser zu. Alles ist ruhig, und ich nehme mir Zeit, diesen Moment zu genießen.",
        "es": "Esta mañana camino a lo largo del río. El sol sale y los pájaros cantan en los árboles. Me detengo un momento cerca del puente para escuchar el agua. Todo está tranquilo, y me tomo el tiempo de disfrutarlo.",
        "it": "Questa mattina cammino lungo il fiume. Il sole sorge e gli uccelli cantano tra gli alberi. Mi fermo un momento vicino al ponte per ascoltare l'acqua. Tutto è calmo, e mi prendo il tempo di godermelo.",
        "pt": "Esta manhã caminho ao longo do rio. O sol nasce e os pássaros cantam nas árvores. Paro um momento perto da ponte para ouvir a água. Está tudo calmo, e tiro um tempo para aproveitar este momento.",
    ]
    static let referenceRange = 40...500
    static let nameMax = 80
    static let licenseReferenceMax = 250

    // MARK: Names

    static let names: [String: String] = [
        "en": "English", "fr": "Français", "de": "Deutsch", "es": "Español", "it": "Italiano", "pt": "Português",
        "pl": "Polski", "nl": "Nederlands", "ja": "日本語", "zh": "中文", "ko": "한국어", "ru": "Русский",
        "ar": "العربية", "hi": "हिन्दी", "he": "עברית", "da": "Dansk", "el": "Ελληνικά", "fi": "Suomi",
        "ms": "Melayu", "no": "Norsk", "sv": "Svenska", "sw": "Kiswahili", "tr": "Türkçe",
    ]
    static func name(_ code: String) -> String { names[code] ?? code }

    static let engineNames: [String: String] = [
        "qwen": "Qwen3-TTS", "qwen_custom_voice": "Qwen CustomVoice", "qwen_voice_design": "Qwen VoiceDesign",
        "luxtts": "LuxTTS", "chatterbox": "Chatterbox Multilingual", "chatterbox_turbo": "Chatterbox Turbo",
        "tada": "TADA", "kokoro": "Kokoro", "omnivoice": "OmniVoice",
    ]

    nonisolated static func date(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    /// "1:05".
    static func clock(_ seconds: Double?) -> String? {
        guard let s = seconds, s > 0 else { return nil }
        let t = Int(s.rounded())
        return "\(t / 60):" + String(format: "%02d", t % 60)
    }

    // MARK: Routes

    private static let harness = ["x-harness": "1"]

    @MainActor static func enabled(_ rpc: RPCClient) async throws -> Enabled {
        Enabled(try await rpc.http("GET", "\(base)/enabled"))
    }

    @MainActor static func state(_ rpc: RPCClient) async throws -> State {
        try stateAnswer(try await rpc.http("GET", "\(base)/state", query: ["off": "200"]))
    }

    @MainActor static func power(_ rpc: RPCClient) async throws -> Power {
        Power(try await rpc.http("GET", "\(base)/power"))
    }

    /// Start voice service: the Spark Console's voice recipe (Voicebox, Parakeet, a text model).
    @MainActor static func startPower(_ rpc: RPCClient) async throws {
        _ = try await rpc.http("POST", "\(base)/power", json: ["action": "start"], headers: harness, timeout: 70)
    }

    /// Speak `text` in `voice` with `engine` (nil: the voice's own).
    @MainActor static func speak(_ rpc: RPCClient, voice: String, text: String, language: String,
                                 engine: String? = nil) async throws {
        var body: [String: JSONValue] = ["action": "generate", "voice": .string(voice), "text": .string(text), "language": .string(language)]
        if let engine {
            body["engine"] = .string(engine)
            if engine == "qwen" { body["modelSize"] = "0.6B" }
            if engine == "tada" { body["modelSize"] = "3B" }
        }
        try await rpc.http("POST", "\(base)/act", json: .object(body), headers: harness)
    }

    /// Delete a voice and its samples in Voicebox (shared by every admin).
    @MainActor static func deleteVoice(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "voice.delete", "voice": .string(id)], headers: harness)
    }

    @MainActor static func deleteTake(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "generation.delete", "generation": .string(id)], headers: harness)
    }

    @MainActor static func retry(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "generation.retry", "generation": .string(id)], headers: harness)
    }

    @MainActor static func cancel(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "generation.cancel", "generation": .string(id)], headers: harness)
    }

    /// The text in `to`, by the Sparks' LLM. `from`: "auto", "fr" or "en".
    @MainActor static func translate(_ rpc: RPCClient, text: String, from: String, to: String) async throws -> String {
        let v = try await rpc.http("POST", "\(base)/translate", json: ["text": .string(text), "from": .string(from), "to": .string(to)], headers: harness)
        guard let out = v["text"]?.string, !out.isEmpty else { throw HarnessError.badResponse("empty translation") }
        return out
    }

    /// The lengths the writer offers: about 2.5 spoken words a second (write.js LENGTHS).
    struct WriteLength: Identifiable, Hashable { var id: String; var label: String }
    static let writeLengths: [WriteLength] = [
        .init(id: "short", label: "Short, about 15 s"), .init(id: "medium", label: "Medium, about 45 s"),
        .init(id: "long", label: "Long, about 2 min"),
    ]

    /// A text to speak, written by the Sparks' LLM in `language` from a few words
    /// (`prompt`); with `rewrite`, that text reworked along the prompt instead.
    @MainActor static func write(_ rpc: RPCClient, prompt: String, language: String, length: String,
                                 voice: String?, rewrite: String? = nil) async throws -> String {
        var body: [String: JSONValue] = ["prompt": .string(prompt), "language": .string(language), "length": .string(length)]
        if let voice { body["voice"] = .string(voice) }
        if let rewrite { body["text"] = .string(rewrite) }
        let v = try await rpc.http("POST", "\(base)/write", json: .object(body), headers: harness)
        guard let out = v["text"]?.string, !out.isEmpty else { throw HarnessError.badResponse("empty text") }
        return out
    }

    /// A take's audio as a local WAV file.
    @MainActor static func audio(_ rpc: RPCClient, _ take: Take) async throws -> URL {
        let safe = take.voiceName.replacingOccurrences(of: "[^A-Za-z0-9]+", with: "-", options: .regularExpression)
        return try await rpc.download("\(base)/audio", query: ["id": take.id], filename: "\(safe)-\(take.id.prefix(8)).wav")
    }

    /// Catalog voices matching `query` (words, or an exact 20-character voice id).
    @MainActor static func search(_ rpc: RPCClient, query: String, limit: Int = 10) async throws -> SearchResult {
        SearchResult(try await rpc.http("GET", "\(base)/catalog/search", query: ["q": query, "limit": String(limit)]))
    }

    /// The catalog's own preview of a voice (free), as a local MP3 file.
    @MainActor static func preview(_ rpc: RPCClient, _ voice: CatalogVoice) async throws -> URL {
        try await rpc.download("\(base)/catalog/preview", query: ["id": voice.id], filename: "preview-\(voice.id).mp3", folder: "voice-catalog")
    }

    /// Queue the creation of a Voicebox voice from a catalog voice (spends catalog credits).
    @MainActor static func clone(_ rpc: RPCClient, voice: CatalogVoice, name: String, language: String,
                                 referenceText: String, license: String, licenseReference: String) async throws -> CloneJob? {
        let body: JSONValue = [
            "voice_id": .string(voice.id), "catalog_name": .string(voice.name), "name": .string(name),
            "language": .string(language), "reference_text": .string(referenceText),
            "license": .string(license), "license_reference": .string(licenseReference), "confirm": true,
        ]
        let v = try await rpc.http("POST", "\(base)/catalog/clone", json: body, headers: harness)
        return v["job"].flatMap(CloneJob.init)
    }

    /// The voice creation queue: recent jobs, the latest first once sorted with `recent`.
    @MainActor static func jobs(_ rpc: RPCClient) async throws -> Jobs {
        Jobs(try await rpc.http("GET", "\(base)/catalog/jobs"))
    }

    /// Take a queued creation out of the queue.
    @MainActor static func cancelJob(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/catalog/cancel", json: ["job": .string(id)], headers: harness)
    }

    // MARK: Your own voice (a recording)

    /// The languages Parakeet TDT 0.6B v3 transcribes on the Sparks (LiteLLM `spark-stt`,
    /// `/api/voice-studio/transcribe`) that Voicebox also speaks: European ones only.
    static let transcribeLanguages: Set<String> = ["en", "fr", "de", "es", "it", "pt", "ru", "nl", "pl", "da", "el", "fi", "sv"]
    /// A sample Voicebox takes, in seconds; the recording stops itself at the top.
    static let sampleSeconds: ClosedRange<Double> = 5...30
    /// What gives the closest clone.
    static let idealSeconds: ClosedRange<Double> = 10...20

    /// What Parakeet heard in `wav` (a WAV file's bytes).
    @MainActor static func transcribe(_ rpc: RPCClient, wav: Data, language: String) async throws -> String {
        var query = ["name": "recording.wav"]
        if transcribeLanguages.contains(language) { query["language"] = language }
        let v = try await rpc.upload("\(base)/transcribe", query: query, data: wav, contentType: "audio/wav", headers: harness)
        return (v["text"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A cloned voice from one recording: the voice, then its sample with the words
    /// spoken in it. A voice whose sample is refused is deleted again, so a failed
    /// try leaves nothing behind (as the web page does). Returns the new voice's id.
    @MainActor static func cloneRecording(_ rpc: RPCClient, name: String, language: String, engine: String = "qwen",
                                          wav: Data, words: String) async throws -> String {
        let made = try await rpc.http("POST", "\(base)/act", json: [
            "action": "voice.create", "voiceType": "cloned", "name": .string(name),
            "language": .string(language), "defaultEngine": .string(engine),
        ], headers: harness)
        guard let id = made["voice"]?["id"]?.string, !id.isEmpty else { throw HarnessError.badResponse("Voicebox made no voice") }
        do {
            try await rpc.upload("\(base)/sample", query: ["voice": id, "text": words, "name": "recording.wav"],
                                 data: wav, contentType: "audio/wav", headers: harness)
        } catch let e {
            let gone = (try? await rpc.http("POST", "\(base)/act", json: ["action": "voice.delete", "voice": .string(id)], headers: harness)) != nil
            throw HarnessError.remote(code: "voice-sample", message: gone
                ? "The recording was not saved, so the voice was not kept: \(e.localizedDescription)"
                : "The recording was not saved (\(e.localizedDescription)), and the empty voice \"\(name)\" could not be removed: delete it from the Voice page's voices.")
        }
        return id
    }

    /// How the words Parakeet heard compare with the text that was to be read.
    struct TextCheck: Equatable {
        /// 0...1: the words of the script found, in order, in what was heard.
        var score: Double
        /// Script words not heard (at most a few, for the hint).
        var missing: [String]

        /// Close enough that the script, with its spelling and punctuation, is the sample's text.
        var matches: Bool { score >= 0.85 }
        var percent: Int { Int((score * 100).rounded()) }
    }

    /// Lowercased words without accents or punctuation ("l'eau," gives "l", "eau").
    nonisolated static func words(_ s: String) -> [String] {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil)
            .lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
    }

    /// Compare what was heard with the script, word by word (longest common subsequence
    /// over the longer of the two, so missing and extra words both lower the score).
    nonisolated static func check(script: String, heard: String) -> TextCheck {
        let a = words(script), b = words(heard)
        guard !a.isEmpty, !b.isEmpty else { return TextCheck(score: 0, missing: Array(a.prefix(5))) }
        var table = Array(repeating: Array(repeating: 0, count: b.count + 1), count: a.count + 1)
        for i in 1...a.count {
            for j in 1...b.count {
                table[i][j] = a[i - 1] == b[j - 1] ? table[i - 1][j - 1] + 1 : max(table[i - 1][j], table[i][j - 1])
            }
        }
        // Walk back to find the script words that were not matched.
        var i = a.count, j = b.count, unmatched: [String] = []
        while i > 0 {
            if j > 0, a[i - 1] == b[j - 1] { i -= 1; j -= 1 }
            else if j > 0, table[i][j - 1] >= table[i - 1][j] { j -= 1 }
            else { unmatched.append(a[i - 1]); i -= 1 }
        }
        let score = Double(table[a.count][b.count]) / Double(max(a.count, b.count))
        return TextCheck(score: score, missing: Array(unmatched.reversed().prefix(5)))
    }
}

#if DEBUG
extension Demo {
    /// `/api/voice-studio/state`: two voices (one with a declared license), languages per engine.
    static let voiceState = VoiceStudio.State([
        "device": "CUDA",
        "models": [["name": "qwen-tts-1.7B", "label": "Qwen3-TTS 1.7B", "downloaded": true, "loaded": true, "sizeMb": 3400],
                   ["name": "kokoro", "label": "Kokoro 82M", "downloaded": true, "sizeMb": 330],
                   ["name": "chatterbox-multilingual", "label": "Chatterbox Multilingual", "downloading": true, "sizeMb": 2100],
                   ["name": "tada-3B", "label": "TADA 3B", "sizeMb": 6200]],
        "voices": [["id": "p1", "name": "Ada", "language": "fr", "type": "cloned", "engine": "qwen", "samples": 2],
                   ["id": "p2", "name": "Bella", "language": "en", "type": "preset", "engine": "kokoro"],
                   ["id": "p3", "name": "Rachel", "language": "en", "type": "cloned", "engine": "qwen",
                    "license": "CC-BY-4.0", "licenseReference": "https://example.com/rachel", "samples": 1]],
        "generations": [["id": "g1", "voiceId": "p1", "voice": "Ada", "text": "Salut, le déploiement est terminé.",
                         "language": "fr", "engine": "qwen", "status": "completed", "duration": .number(7.2), "createdAt": "2026-11-22T11:00:00Z"]],
        "engines": ["qwen", "kokoro", "chatterbox"],
        "languages": ["en", "fr", "de"],
        "engineLanguages": ["qwen": ["en", "fr", "de"], "kokoro": ["en", "fr"], "chatterbox": ["en", "fr", "de"]],
    ])

    /// `/api/voice-studio/catalog/search?q=calm`: two voices, more to see.
    static let voiceCatalog = VoiceStudio.SearchResult([
        "voices": [["voice_id": "21m00Tcm4TlvDq8ikWAM", "name": "Rachel", "category": "premade",
                    "description": "Calm, young American narrator.",
                    "labels": ["gender": "female", "accent": "american", "age": "young", "use_case": "narration"],
                    "languages": ["en"], "preview": true],
                   ["voice_id": "ThT5KcBeYPX3keUQqHPh", "name": "Nicole", "category": "professional",
                    "labels": ["gender": "female", "accent": "french"], "languages": ["fr", "en"], "preview": false]],
        "has_more": true, "by_id": false,
    ])

    /// `/api/voice-studio/catalog/jobs`: one creating, one waiting, one done, one failed.
    static let voiceJobs = VoiceStudio.Jobs([
        "jobs": [["job_id": "j1", "kind": "catalog_clone", "status": "running", "name": "Rachel", "language": "en",
                  "voice_id": "21m00Tcm4TlvDq8ikWAM", "catalog_name": "Rachel", "license": "CC-BY-4.0",
                  "license_reference": "https://example.com/rachel", "requested_by": "chr",
                  "created_at": .number(1_795_000_000.5), "started_at": .number(1_795_000_002), "position": 0, "ahead": 0],
                 ["job_id": "j2", "kind": "catalog_clone", "status": "queued", "name": "Nicole", "language": "fr",
                  "voice_id": "ThT5KcBeYPX3keUQqHPh", "catalog_name": "Nicole", "license": "unknown", "requested_by": "chr",
                  "created_at": .number(1_795_000_010), "position": 1, "ahead": 1],
                 ["job_id": "j0", "kind": "catalog_clone", "status": "done", "name": "Adam", "language": "en",
                  "license": "explicit-permission", "license_reference": "Email from Adam, 2026-11-20",
                  "created_at": .number(1_794_990_000), "started_at": .number(1_794_990_001), "finished_at": .number(1_794_990_040),
                  "result": ["profile_id": "p9"]],
                 ["job_id": "jf", "kind": "catalog_clone", "status": "failed", "name": "Old", "language": "en", "license": "unknown",
                  "created_at": .number(1_794_980_000), "error": "Not enough catalog credits"]],
        "running": 1, "queued": 1,
    ])
}
#endif
