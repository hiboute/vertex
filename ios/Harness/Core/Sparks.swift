import Foundation

/// The `spark-console` plugin (the Sparks plugin of the plugin catalog): the
/// two DGX Sparks, their jobs and recipes, through the harness (the console
/// token never leaves the host). Admins only; other people's dsh answers 404.
enum Sparks {
    static let base = "api/spark-console"

    struct State: Equatable {
        var sparks: [Spark]
        var jobs: [Job]
        var presets: [Preset]
        var models: [Model]
        var routeNames: [String]
        /// False without a console token on the host: read only.
        var controls: Bool

        init(_ v: JSONValue) {
            sparks = (v["sparks"]?.array ?? []).compactMap(Spark.init)
            // The repo or model a job works on (`jobRefs`, sparks 1.1.0), for progress beside it.
            let refs = v["jobRefs"]?.object ?? [:]
            jobs = (v["jobs"]?.array ?? []).compactMap(Job.init).map { j in
                var j = j
                j.repo = refs[j.id]?["repo"]?.string
                j.model = refs[j.id]?["model"]?.string
                return j
            }
            presets = (v["presets"]?.array ?? []).compactMap(Preset.init)
            models = (v["models"]?.array ?? []).compactMap(Model.init)
            routeNames = (v["routeNames"]?.array ?? []).compactMap(\.string)
            controls = v["controls"]?.bool ?? false
        }
    }

    struct Spark: Equatable, Identifiable {
        var name: String
        var ok: Bool
        var busy: Bool
        var memoryUsed: Double?
        var memoryTotal: Double?
        var gpuUtil: Double?
        var gpuTemp: Double?
        var gpuPower: Double?
        var slotLabel: String?
        /// The recipe (preset id) this Spark's slot serves, when it is one.
        var slotId: String?
        var shared: Bool
        var routes: [String]
        var model: String?
        var context: Int?
        var genRate: Double?
        var promptRate: Double?
        var running: Int
        var waiting: Int
        var loadingLabel: String?
        var loadingProgress: Double?
        var id: String { name }

        init?(_ v: JSONValue) {
            guard let name = v["name"]?.string else { return nil }
            self.name = name
            ok = v["ok"]?.bool ?? false
            busy = v["busy"]?.bool ?? false
            memoryUsed = v.at("memory.used")?.double
            memoryTotal = v.at("memory.total")?.double
            gpuUtil = v.at("gpu.util")?.double
            gpuTemp = v.at("gpu.temp")?.double
            gpuPower = v.at("gpu.power")?.double
            slotLabel = v.at("slot.label")?.string.flatMap { $0.isEmpty ? nil : $0 }
            slotId = v.at("slot.id")?.string
            shared = v.at("slot.shared")?.bool ?? false
            routes = (v["routes"]?.array ?? []).compactMap(\.string)
            model = v.at("engine.model")?.string
            context = v.at("engine.context")?.int
            genRate = v.at("engine.genRate")?.double
            promptRate = v.at("engine.promptRate")?.double
            running = v.at("engine.running")?.int ?? 0
            waiting = v.at("engine.waiting")?.int ?? 0
            loadingLabel = v.at("loading.label")?.string
            loadingProgress = v.at("loading.progress")?.double
        }

        /// "62 / 128 GB".
        var memory: String? {
            guard let u = memoryUsed, let t = memoryTotal, t > 0 else { return nil }
            return "\(Int((u / 1e9).rounded())) / \(Int((t / 1e9).rounded())) GB"
        }
    }

    struct Job: Equatable, Identifiable {
        var id: String
        var title: String
        var state: String
        var detail: String
        var progress: Double?
        var cancellable: Bool
        var nodes: [String]
        /// The Hugging Face repo a download works on, or the library model a copy, check or delete does.
        var repo: String?
        var model: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            title = v["title"]?.string ?? v["kind"]?.string ?? id
            state = v["state"]?.string ?? ""
            detail = v["detail"]?.string ?? v["phase"]?.string ?? ""
            progress = v["progress"]?.double
            cancellable = v["cancellable"]?.bool ?? false
            nodes = (v["nodes"]?.array ?? []).compactMap(\.string)
        }

        var isRunning: Bool { state == "running" || state == "queued" }
    }

    /// The running job on a repo or a library model, as the web's jobFor.
    static func job(in jobs: [Job], repo: String? = nil, model: String? = nil) -> Job? {
        jobs.first { j in
            guard j.isRunning else { return false }
            if let repo, j.repo?.lowercased() == repo.lowercased() || j.title == "Download \(repo)" || j.title.hasPrefix("Download \(repo) (") { return true }
            if let model, j.model == model { return true }
            return false
        }
    }

    /// A recipe: one Spark (runs on any of `runsOn`) or both (`both`).
    struct Preset: Equatable, Identifiable {
        var id: String
        var label: String
        var runsOn: [String]
        var both: Bool
        var tags: [String]
        var route: String?
        var available: Bool

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            label = v["label"]?.string ?? id
            runsOn = (v["runsOn"]?.array ?? []).compactMap(\.string)
            both = v["both"]?.bool ?? false
            tags = (v["tags"]?.array ?? []).compactMap(\.string)
            route = v["route"]?.string
            available = v["available"]?.bool ?? true
        }

        /// "both Sparks · serves as spark", "gpu-1 or gpu-2", as the web writes it.
        var summary: String {
            [both ? "both Sparks" : runsOn.joined(separator: " or "), route.map { "serves as \($0)" }].compactMap { $0 }.joined(separator: " · ")
        }
    }

    struct Model: Equatable, Identifiable {
        var id: String
        var name: String
        var quant: String?
        var on: [String]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            quant = v["quant"]?.string
            on = (v["on"]?.array ?? []).compactMap(\.string)
        }
    }

    /// The body of `POST /act` (the web's exact fields).
    enum Action: Equatable {
        case preset(String, node: String?, route: String?)
        case launch(model: String, node: String, route: String?)
        case stop(node: String)
        case cancel(job: String)
        case dismiss(job: String)
        /// A repo (or the files of one variant) to `node`, then copied to `copyTo`.
        case download(repo: String, node: String, copyTo: [String], include: [String], label: String?)
        case copy(model: String, to: String)
        case verify(model: String, node: String)
        /// Delete stays the person's button: `confirm` is the model name they typed.
        case delete(model: String, node: String, confirm: String)

        var body: JSONValue {
            var o: [String: JSONValue]
            switch self {
            case .preset(let id, let node, let route):
                o = ["action": "preset", "preset": .string(id)]
                if let node { o["node"] = .string(node) }
                if let route { o["route"] = .string(route) }
            case .launch(let model, let node, let route):
                o = ["action": "launch", "model": .string(model), "placement": .string(node)]
                if let route { o["route"] = .string(route) }
            case .stop(let node): o = ["action": "stop_serving", "node": .string(node)]
            case .cancel(let job): o = ["action": "job_cancel", "job": .string(job)]
            case .dismiss(let job): o = ["action": "job_dismiss", "job": .string(job)]
            case .download(let repo, let node, let copyTo, let include, let label):
                o = ["action": "download", "repo": .string(repo), "node": .string(node),
                     "copy_to": .array(copyTo.map(JSONValue.string)), "include": .array(include.map(JSONValue.string))]
                if let label { o["label"] = .string(label) }
            case .copy(let model, let to): o = ["action": "copy", "model": .string(model), "to": .string(to)]
            case .verify(let model, let node): o = ["action": "verify", "model": .string(model), "node": .string(node)]
            case .delete(let model, let node, let confirm):
                o = ["action": "library_delete", "model": .string(model), "node": .string(node), "confirm": .string(confirm)]
            }
            return .object(o)
        }
    }

    /// Where a recipe serves now, or which of its jobs is starting it.
    static func status(of p: Preset, in s: State) -> (serving: [String], starting: Bool) {
        let serving = s.sparks.filter { $0.slotId == p.id }.map(\.name)
        let starting = s.jobs.contains { $0.isRunning && $0.title.contains(p.label) }
        return (serving, starting)
    }

    @MainActor static func state(_ rpc: RPCClient) async throws -> State {
        State(try await rpc.http("GET", "\(base)/state"))
    }

    @MainActor static func act(_ rpc: RPCClient, _ action: Action) async throws {
        try await rpc.http("POST", "\(base)/act", json: action.body)
    }

    @MainActor static func log(_ rpc: RPCClient, job: String) async throws -> [String] {
        (try await rpc.http("GET", "\(base)/log", query: ["job": job])["lines"]?.array ?? []).compactMap(\.string)
    }
}
