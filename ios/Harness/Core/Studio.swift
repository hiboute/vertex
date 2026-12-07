import Foundation

/// The harness `studio` plugin (plugins/studio): images and short videos made
/// by ComfyUI on the Sparks, through the harness (`/api/studio/*`, the console
/// token never leaves the host). Admins only; other people's dsh answers
/// `enabled: false`. Same routes and words as the web page.
enum Studio {
    static let base = "api/studio"

    /// What to make, as the web page's four tabs: a preset sits under the tab of
    /// its kind, and whether it starts from an image.
    enum Tab: String, CaseIterable, Identifiable {
        case image, edit, video, videoImage
        var id: String { rawValue }
        var title: String {
            switch self {
            case .image: "Image"
            case .edit: "Edit an image"
            case .video: "Video"
            case .videoImage: "Video from an image"
            }
        }
        /// The short label for the segmented control on a phone.
        var short: String {
            switch self {
            case .image: "Image"
            case .edit: "Edit"
            case .video: "Video"
            case .videoImage: "From image"
            }
        }
    }

    // MARK: State

    struct State: Equatable {
        /// off, starting, ready, stopping, restoring, unknown.
        var state: String
        var node: String
        var controls: Bool
        var active: Int
        var idleStopMin: Int?
        var manual: Bool
        var error: String
        /// What the start did to the LLM: none, moved_route, fallback, stopped.
        var plan: String
        var fallbackLabel: String?
        var queueRunning: Int
        var queuePending: Int
        var comfyURL: URL?

        init(_ v: JSONValue) {
            state = v["state"]?.string ?? "unknown"
            node = v["node"]?.string ?? "gpu-1"
            controls = v["controls"]?.bool ?? false
            active = v["active"]?.int ?? 0
            idleStopMin = v["idleStopMin"]?.int ?? v.at("settings.idle_stop_min")?.int
            manual = v["manual"]?.bool ?? false
            error = v["error"]?.string ?? ""
            plan = v["plan"]?.string ?? ""
            fallbackLabel = v.at("fallback.label")?.string
            queueRunning = v.at("queue.running")?.int ?? 0
            queuePending = v.at("queue.pending")?.int ?? 0
            comfyURL = (v["comfyUrl"]?.string).flatMap { $0.isEmpty || $0 == "off" ? nil : URL(string: $0) }
        }

        var isOff: Bool { state == "off" }
        var isReady: Bool { state == "ready" }
        var isChanging: Bool { ["starting", "stopping", "restoring"].contains(state) }

        /// "Studio ready on gpu-1", as the web header.
        var title: String {
            switch state {
            case "off": "Studio off"
            case "starting": "Starting the studio"
            case "ready": "Studio ready on \(node)"
            case "stopping": "Stopping the studio"
            case "restoring": "Giving the LLM back"
            default: "Studio unreachable"
            }
        }

        var note: String? {
            if isReady && manual { return "Started outside the harness: it stays on until stopped" }
            if isReady, let m = idleStopMin { return "Gives the LLM back after \(m) idle min" }
            if isOff { return "The Sparks are serving chats. Generate starts the studio (about 2 min)." }
            return nil
        }
    }

    // MARK: Presets

    struct Span: Equatable { var min: Int; var max: Int; var initial: Int? }

    struct Preset: Identifiable, Equatable {
        var id: String
        var label: String
        var description: String
        var engine: String
        var kind: String
        var sound: Bool
        var uncensored: Bool
        var needsImage: Bool
        var estimateS: Int
        var pair: Bool
        var aspects: [String]
        var qualities: [String]
        var seconds: Span?
        var steps: Span?
        var negative: Bool
        var enhance: Bool
        /// The preset takes a start image (needed or optional).
        var image: Bool
        var defaultAspect: String?
        var defaultQuality: String?
        var defaultRewrite: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            label = v["label"]?.string ?? id
            description = v["description"]?.string ?? ""
            engine = v["engine"]?.string ?? ""
            kind = v["kind"]?.string ?? "image"
            sound = v["sound"]?.bool ?? false
            uncensored = v["uncensored"]?.bool ?? false
            needsImage = v["needsImage"]?.bool ?? false
            estimateS = v["estimateS"]?.int ?? 60
            pair = v["pair"]?.bool ?? false
            aspects = (v.at("knobs.aspect")?.array ?? []).compactMap(\.string)
            qualities = (v.at("knobs.quality")?.array ?? []).compactMap(\.string)
            if let s = v.at("knobs.seconds"), let lo = s["min"]?.int, let hi = s["max"]?.int {
                seconds = Span(min: lo, max: hi, initial: v.at("defaults.seconds")?.int ?? s["default"]?.int)
            }
            if let s = v.at("knobs.steps"), let lo = s["min"]?.int, let hi = s["max"]?.int { steps = Span(min: lo, max: hi, initial: nil) }
            negative = v.at("knobs.negative")?.bool ?? false
            enhance = v.at("knobs.enhance")?.bool ?? false
            image = v.at("knobs.image")?.bool ?? needsImage
            defaultAspect = v.at("defaults.aspect")?.string
            defaultQuality = v.at("defaults.quality")?.string
            defaultRewrite = v.at("defaults.rewrite")?.string
        }

        var tab: Tab { kind == "video" ? (needsImage ? .videoImage : .video) : (needsImage ? .edit : .image) }
        var isVideo: Bool { kind == "video" }
        /// "LTX-2.5 · with sound · about 2 min".
        var meta: String {
            [engine.isEmpty ? nil : engine, sound ? "with sound" : nil, pair ? "both Sparks" : nil, "about " + Studio.duration(estimateS)]
                .compactMap { $0 }.joined(separator: " · ")
        }
    }

    struct PromptModel: Identifiable, Equatable {
        var id: String
        var label: String
        /// A Sparks helper that loads on demand (Gemma, Qwen3-VL caption).
        var helper: Bool
        var vision: Bool

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            label = v["label"]?.string ?? id
            helper = v["helper"]?.string != nil
            vision = v["vision"]?.bool ?? false
        }
    }

    struct Catalog: Equatable {
        var presets: [Preset]
        var promptModels: [PromptModel]
        init(_ v: JSONValue) {
            presets = (v["presets"]?.array ?? []).compactMap(Preset.init)
            promptModels = (v["promptModels"]?.array ?? []).compactMap(PromptModel.init)
        }
        func presets(in tab: Tab) -> [Preset] { presets.filter { $0.tab == tab } }
        var tabs: [Tab] { Tab.allCases.filter { t in presets.contains { $0.tab == t } } }
    }

    // MARK: Jobs

    struct Output: Identifiable, Equatable {
        var id: String
        var name: String
        /// image, video or audio.
        var kind: String
        var mediaType: String
        var bytes: Int
        var width: Int?
        var height: Int?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            kind = v["kind"]?.string ?? "image"
            mediaType = v["mediaType"]?.string ?? ""
            bytes = v["bytes"]?.int ?? 0
            width = v["width"]?.int
            height = v["height"]?.int
        }

        /// A file name with the right extension (the player and Photos go by it).
        var filename: String {
            let ext = name.split(separator: ".").last.map(String.init) ?? ""
            if !ext.isEmpty, ext != name { return "\(id).\(ext)" }
            let byType: [String: String] = ["image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4",
                                            "video/webm": "webm", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/flac": "flac"]
            return "\(id).\(byType[mediaType] ?? "bin")"
        }
    }

    static let activeStates: Set<String> = ["queued", "waiting_for_studio", "starting_studio", "uploading", "running", "downloading"]

    struct Job: Identifiable, Equatable {
        var id: String
        var preset: String
        var label: String
        var kind: String
        var state: String
        var error: String
        var notice: String
        var params: JSONValue
        var createdAt: Date?
        var durationMs: Int?
        var estimateS: Int?
        var progress: Double?
        var queuePosition: Int
        var node: String?
        var pair: Bool
        var fromChat: Bool
        var outputs: [Output]
        var inputId: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            preset = v["preset"]?.string ?? ""
            label = v["label"]?.string ?? preset
            kind = v["kind"]?.string ?? "image"
            state = v["state"]?.string ?? "queued"
            error = v["error"]?.string ?? ""
            notice = v["notice"]?.string ?? ""
            params = v["params"] ?? [:]
            createdAt = v["createdAt"]?.double.map { Date(timeIntervalSince1970: $0 / 1000) }
            durationMs = v["durationMs"]?.int
            estimateS = v["estimateS"]?.int
            progress = v["progress"]?.double
            queuePosition = v["queuePosition"]?.int ?? 0
            node = v["node"]?.string
            pair = v["pair"]?.bool ?? false
            fromChat = v["source"]?.string == "agent"
            outputs = (v["outputs"]?.array ?? []).compactMap(Output.init)
            inputId = v.at("input.id")?.string
        }

        var prompt: String { params["prompt"]?.string ?? "" }
        var isActive: Bool { Studio.activeStates.contains(state) }
        var isDone: Bool { state == "done" }
        /// The first image or video, for the thumbnail.
        var cover: Output? { outputs.first { $0.kind == "image" } ?? outputs.first { $0.kind == "video" } }

        /// "Running 42 %", "Queued, 2 before it", as the web queue.
        var status: String {
            switch state {
            case "queued": queuePosition > 0 ? "Queued, \(queuePosition) before it" : "Queued"
            case "waiting_for_studio": "Waiting for the studio"
            case "starting_studio": "Waiting for the studio to start"
            case "uploading": "Sending the image"
            case "running": "Running \(Int(((progress ?? 0) * 100).rounded())) %"
            case "downloading": "Saving"
            case "done": durationMs.map { "Done in \(Studio.duration($0 / 1000))" } ?? "Done"
            case "failed": "Failed"
            case "cancelled": "Cancelled"
            default: state
            }
        }

        /// The body that makes the same job again.
        var retryBody: JSONValue {
            var o = params.object ?? [:]
            o = o.filter { k, v in !v.isNull && v.string != "" && k != "enhance" }
            o["preset"] = .string(preset)
            return .object(o)
        }
    }

    /// A new job, as the composer fills it.
    struct Draft: Equatable {
        var preset: Preset
        var prompt = ""
        var negative = ""
        var aspect: String?
        var quality: String?
        var seconds: Int?
        var seed = ""
        var rewrite = "auto"
        var image: String?

        init(_ p: Preset) {
            preset = p
            aspect = p.defaultAspect ?? p.aspects.first
            quality = p.defaultQuality ?? (p.qualities.contains("normal") ? "normal" : p.qualities.first)
            seconds = p.seconds?.initial ?? p.seconds?.min
            rewrite = p.defaultRewrite ?? "auto"
        }

        /// Another preset, keeping what still applies.
        func switched(to p: Preset) -> Draft {
            var d = Draft(p)
            d.prompt = prompt
            d.negative = negative
            d.seed = seed
            if let a = aspect, p.aspects.contains(a) { d.aspect = a }
            if let q = quality, p.qualities.contains(q) { d.quality = q }
            if let s = seconds, let r = p.seconds { d.seconds = min(max(s, r.min), r.max) }
            if p.image { d.image = image }
            return d
        }

        var missingImage: Bool { preset.needsImage && image == nil }
        var canSend: Bool { !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !missingImage }

        func body(autoStart: Bool) -> JSONValue {
            var o: [String: JSONValue] = ["preset": .string(preset.id), "prompt": .string(prompt.trimmingCharacters(in: .whitespacesAndNewlines))]
            if !preset.aspects.isEmpty, let a = aspect { o["aspect"] = .string(a) }
            if !preset.qualities.isEmpty, let q = quality { o["quality"] = .string(q) }
            if preset.seconds != nil, let s = seconds { o["seconds"] = .number(Double(s)) }
            let neg = negative.trimmingCharacters(in: .whitespacesAndNewlines)
            if preset.negative && !neg.isEmpty { o["negative"] = .string(neg) }
            if preset.enhance { o["rewrite"] = .string(rewrite) }
            if let n = Int(seed.trimmingCharacters(in: .whitespaces)), n >= 0 { o["seed"] = .number(Double(n)) }
            if preset.image, let i = image { o["image"] = .string(i) }
            if autoStart { o["autoStart"] = true }
            return .object(o)
        }
    }

    // MARK: Words

    static func aspectLabel(_ a: String) -> String {
        ["square": "Square", "portrait": "Portrait", "landscape": "Landscape", "widescreen": "Wide"][a] ?? a.capitalized
    }

    static func qualityLabel(_ q: String) -> String {
        ["fast": "Fast", "normal": "Normal", "best": "Best"][q] ?? q.capitalized
    }

    static let rewrites: [(String, String)] = [("auto", "Auto (short prompts)"), ("on", "Always"), ("off", "Off")]

    /// "45 s", "2 min", "12 min".
    static func duration(_ s: Int) -> String {
        s < 90 ? "\(max(1, s)) s" : "\(Int((Double(s) / 60).rounded())) min"
    }

    // MARK: Calls

    @MainActor static func enabled(_ rpc: RPCClient) async -> Bool {
        (try? await rpc.http("GET", "\(base)/enabled"))?["enabled"]?.bool ?? false
    }

    @MainActor static func state(_ rpc: RPCClient) async throws -> State {
        State(try await rpc.http("GET", "\(base)/state"))
    }

    @MainActor static func catalog(_ rpc: RPCClient) async throws -> Catalog {
        Catalog(try await rpc.http("GET", "\(base)/presets"))
    }

    @MainActor static func jobs(_ rpc: RPCClient, limit: Int = 60) async throws -> (jobs: [Job], total: Int) {
        let v = try await rpc.http("GET", "\(base)/jobs", query: ["limit": String(limit)])
        let list = (v["jobs"]?.array ?? []).compactMap(Job.init)
        return (list, v["total"]?.int ?? list.count)
    }

    @MainActor static func create(_ rpc: RPCClient, _ body: JSONValue) async throws -> Job? {
        Job(try await rpc.http("POST", "\(base)/jobs", json: body)["job"] ?? .null)
    }

    @MainActor static func cancel(_ rpc: RPCClient, id: String) async throws {
        try await rpc.http("POST", "\(base)/cancel", json: ["id": .string(id)])
    }

    @MainActor static func delete(_ rpc: RPCClient, id: String) async throws {
        try await rpc.http("POST", "\(base)/delete", json: ["id": .string(id)])
    }

    @MainActor static func start(_ rpc: RPCClient, drain: Bool = true) async throws {
        try await rpc.http("POST", "\(base)/start", json: ["drain": .bool(drain)])
    }

    @MainActor static func stop(_ rpc: RPCClient) async throws {
        try await rpc.http("POST", "\(base)/stop", json: [:])
    }

    /// Upload a start image; its id goes in the job's `image`.
    @MainActor static func upload(_ rpc: RPCClient, data: Data, mediaType: String) async throws -> String {
        let v = try await rpc.upload("\(base)/upload?name=image", data: data, contentType: mediaType)
        guard let id = v["id"]?.string else { throw HarnessError.badResponse("upload without id") }
        return id
    }

    /// What Improve prompt or Describe picture answered.
    enum Written: Equatable {
        case prompt(String)
        /// A Sparks helper is still loading (202): ask again a little later.
        case loading(String)
    }

    @MainActor static func improve(_ rpc: RPCClient, preset: String, prompt: String, image: String?, model: String?) async throws -> Written {
        var body: [String: JSONValue] = ["preset": .string(preset), "prompt": .string(prompt)]
        if let image { body["image"] = .string(image) }
        if let model { body["model"] = .string(model) }
        return written(try await rpc.http("POST", "\(base)/improve", json: .object(body)))
    }

    @MainActor static func describe(_ rpc: RPCClient, image: String, video: Bool, model: String?) async throws -> Written {
        var body: [String: JSONValue] = ["image": .string(image), "kind": .string(video ? "video" : "image")]
        if let model { body["model"] = .string(model) }
        return written(try await rpc.http("POST", "\(base)/describe", json: .object(body)))
    }

    static func written(_ v: JSONValue) -> Written {
        if v["loading"]?.bool == true { return .loading(v["error"]?.string ?? "Loading the model on the Sparks…") }
        return .prompt(v["prompt"]?.string ?? "")
    }

    /// A job's file (output or start image) on disk, downloaded once.
    @MainActor static func file(_ rpc: RPCClient, id: String, filename: String) async throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "studio", directoryHint: .isDirectory)
        let dest = dir.appending(path: filename)
        if FileManager.default.fileExists(atPath: dest.path) { return dest }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let tmp = try await rpc.download("\(base)/file", query: ["id": id], filename: "studio-" + filename)
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }
}
