import Foundation

/// The harness `train` plugin (vertex-plugins plugins/train): fine-tuning a
/// model on a DGX Spark with Unsloth Studio, through the Spark Console
/// (`/api/train/*`, the console token never leaves the host). Admins only;
/// other people's dsh answers `enabled: false`. Same routes and words as the
/// web page (design A: Configure, Current run, History).
enum Train {
    static let base = "api/train"
    static let active: Set<String> = ["queued", "preparing", "training", "saving", "merging", "restoring"]

    enum Tab: String, CaseIterable, Identifiable {
        case configure, current, history
        var id: String { rawValue }
        var title: String {
            switch self {
            case .configure: "Configure"
            case .current: "Current run"
            case .history: "History"
            }
        }
    }

    static let methods: [(String, String)] = [("qlora", "QLoRA (4-bit)"), ("lora", "LoRA (16-bit)"), ("full", "Full fine-tuning")]
    static let formats: [(String, String)] = [("auto", "Detect"), ("chat", "Chat (messages)"), ("sharegpt", "ShareGPT"), ("alpaca", "Alpaca"), ("text", "Plain text")]
    static let schedulers: [(String, String)] = [("linear", "Linear"), ("cosine", "Cosine"), ("constant", "Constant"), ("constant_with_warmup", "Constant with warmup")]
    static let ggufs: [(String, String)] = [("", "None"), ("q4_k_m", "Q4_K_M"), ("q5_k_m", "Q5_K_M"), ("q8_0", "Q8_0"), ("f16", "F16")]

    // MARK: State

    struct Base: Identifiable, Equatable {
        var id: String
        var name: String
        /// The Hugging Face repository it came from, when the console knows it (YAML's `model_name`).
        var repo: String?
        var size: Double?
        var maxCtx: Int?
        var on: [String]
        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            repo = v["repo"]?.string
            size = v["size"]?.double
            maxCtx = v["max_ctx"]?.int
            on = (v["on"]?.array ?? []).compactMap(\.string)
        }
    }

    struct Dataset: Identifiable, Equatable {
        var name: String
        var size: Double
        var rows: Int?
        var columns: [String]
        var id: String { name }
        init?(_ v: JSONValue) {
            guard let n = v["name"]?.string else { return nil }
            name = n
            size = v["size"]?.double ?? 0
            rows = v["rows"]?.int
            columns = (v["columns"]?.array ?? []).compactMap(\.string)
        }
    }

    struct Spark: Identifiable, Equatable {
        var node: String
        var serving: String
        var held: String
        var id: String { node }
        init?(_ v: JSONValue) {
            guard let n = v["node"]?.string else { return nil }
            node = n
            serving = v["serving"]?.string ?? ""
            held = v["held"]?.string ?? ""
        }
    }

    struct Point: Identifiable, Equatable {
        var step: Int
        var loss: Double?
        var evalLoss: Double?
        var id: String { "\(step)-\(evalLoss == nil ? "t" : "e")" }
    }

    struct Run: Identifiable, Equatable {
        var id: String
        var name: String
        var state: String
        var node: String
        var created: Double?
        var ended: Double?
        var error: String
        var note: String
        var why: String
        var phase: String
        var message: String
        var step: Int?
        var maxSteps: Int?
        var epoch: Double?
        var loss: Double?
        var evalLoss: Double?
        var etaS: Int?
        var memGB: Double?
        var trainLoss: Double?
        var outputs: [(String, String)]
        var config: JSONValue
        var metrics: [Point]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            state = v["state"]?.string ?? "queued"
            node = v["node"]?.string ?? ""
            created = v["created"]?.double
            ended = v["ended"]?.double
            error = v["error"]?.string ?? ""
            note = v["note"]?.string ?? ""
            why = v["why"]?.string ?? ""
            let s = v["status"] ?? .null
            phase = s["phase"]?.string ?? ""
            message = s["message"]?.string ?? ""
            step = s["step"]?.int
            maxSteps = s["max_steps"]?.int
            epoch = s["epoch"]?.double
            loss = s["loss"]?.double ?? (v["last"]?.array?.last)?["loss"]?.double
            evalLoss = s["eval_loss"]?.double
            etaS = s["eta_s"]?.int
            memGB = s["mem_gb"]?.double
            trainLoss = s["train_loss"]?.double
            let o = v["outputs"]?.object ?? [:]
            outputs = [("lora", "LoRA adapter"), ("merged", "Merged model (Library)"), ("gguf", "GGUF")]
                .compactMap { k, label in o[k]?.string.map { (label, $0) } }
            config = v["config"] ?? .null
            metrics = (v["metrics"]?.array ?? []).compactMap { m in
                m["step"]?.int.map { Point(step: $0, loss: m["loss"]?.double, evalLoss: m["eval_loss"]?.double) }
            }
        }

        static func == (a: Run, b: Run) -> Bool {
            a.id == b.id && a.state == b.state && a.step == b.step && a.loss == b.loss && a.metrics == b.metrics
                && a.error == b.error && a.note == b.note && a.message == b.message
        }

        var isActive: Bool { Train.active.contains(state) }
        var isFinished: Bool { !isActive }
        var method: String { config["method"]?.string ?? "" }
        var model: String { config["model"]?.string ?? "" }

        /// 0...1 while it trains, from the steps.
        var progress: Double? {
            guard let s = step, let m = maxSteps, m > 0 else { return nil }
            return min(1, Double(s) / Double(m))
        }

        /// "Training, step 40 of 120", as the web's row.
        var title: String {
            switch state {
            case "queued": "Waiting for the Sparks"
            case "preparing": message.isEmpty ? "Preparing \(node)" : message
            case "training":
                if let s = step, let m = maxSteps { "Training, step \(s) of \(m)" } else { message.isEmpty ? "Training" : message }
            case "saving", "merging": "Saving the outputs"
            case "restoring": "Giving the Spark back"
            case "done": "Done"
            case "stopped": "Stopped"
            case "failed": "Failed"
            default: state.capitalized
            }
        }
    }

    struct State: Equatable {
        var runs: [Run]
        var bases: [Base]
        var datasets: [Dataset]
        var sparks: [Spark]
        var controls: Bool
        var holdNode: String?
        var defaultNode: String

        init(_ v: JSONValue) {
            runs = (v["runs"]?.array ?? []).compactMap(Run.init)
            bases = (v["bases"]?.array ?? []).compactMap(Base.init)
            datasets = (v["datasets"]?.array ?? []).compactMap(Dataset.init)
            sparks = (v["sparks"]?.array ?? []).compactMap(Spark.init)
            controls = v["controls"]?.bool ?? false
            holdNode = v.at("hold.node")?.string
            defaultNode = v.at("settings.default_node")?.string ?? sparks.first?.node ?? "gpu-2"
        }

        var current: Run? { runs.first { $0.isActive && $0.state != "queued" } ?? runs.first(where: \.isActive) }
        var finished: [Run] { runs.filter(\.isFinished) }

        /// "Training on gpu-2, 34%", "Sparks serving", for the header.
        var title: String {
            if let r = current {
                if let p = r.progress { return "\(r.name): \(Int(p * 100))%" }
                return "\(r.name): \(r.title.lowercased())"
            }
            return "Sparks ready"
        }
    }

    /// What a start would do (`train_plan`).
    struct Plan: Equatable {
        var kind: String
        var why: String
        var needGB: Int?
        var error: String?

        init(_ v: JSONValue) {
            kind = v.at("plan.plan")?.string ?? ""
            why = v.at("plan.why")?.string ?? ""
            needGB = v["need_gb"]?.int
            error = v["error"]?.string
        }

        var refused: Bool { kind == "refused" }
        var headline: String {
            switch kind {
            case "none": "Ready to start"
            case "moved_route": "Pauses a model, chats keep a model"
            case "fallback": "Pauses the model, a smaller one answers meanwhile"
            case "stopped": "Pauses the model until the run ends"
            case "refused": "Cannot start now"
            default: "Checking"
            }
        }
    }

    // MARK: Draft

    /// The Configure form, as the web page's (client.js DEFAULT_FORM).
    struct Draft: Equatable {
        var name = ""
        var fromLibrary = true
        var model = ""
        var hfModel = ""
        var method = "qlora"
        var node = ""
        var fromUpload = true
        var file = ""
        var hf = ""
        var subset = ""
        var split = "train"
        var evalSplit = ""
        var format = "auto"
        var useSteps = false
        var epochs = 3.0
        var maxSteps = 60
        var context = 2048
        var lr = 0.0002
        var batch = 2
        var gradAccum = 4
        var rank = 16
        var alpha = 16
        var dropout = 0.0
        var warmupRatio = 0.03
        var scheduler = "linear"
        var weightDecay = 0.01
        var seed = 3407
        /// Checkpoint and evaluation every so many steps (0: Studio's own choice); set from a YAML file.
        var saveSteps = 0
        var evalSteps = 0
        var packing = false
        var trainOnResponses = true
        var merged = true
        var gguf = ""

        var modelId: String { fromLibrary ? model : hfModel.trimmingCharacters(in: .whitespaces) }
        var datasetChosen: Bool { fromUpload ? !file.isEmpty : hf.contains("/") }
        var canStart: Bool { !modelId.isEmpty && datasetChosen }

        /// The name typed, else one made from the model and the dataset ("llama-3.2-1b-support").
        var effectiveName: String {
            let typed = name.trimmingCharacters(in: .whitespaces)
            if !typed.isEmpty { return typed }
            let ds = fromUpload ? (file.split(separator: ".").first.map(String.init) ?? "") : hf
            return Draft.slug("\(Draft.slug(modelId))-\(Draft.slug(ds))")
        }

        /// "llama-3.2-1b-chat", from the model and the dataset, when the name is left empty.
        static func slug(_ s: String) -> String {
            let last = s.split(whereSeparator: { $0 == "/" || $0 == ":" }).last.map(String.init) ?? s
            let cleaned = last.lowercased().map { c -> Character in c.isLetter || c.isNumber || "._-".contains(c) ? c : "-" }
            return String(String(cleaned).trimmingCharacters(in: CharacterSet(charactersIn: "-")).prefix(40))
        }

        /// The form as the console's config (train.normalize).
        var config: JSONValue {
            var ds: [String: JSONValue] = ["format": .string(format), "eval_split": .string(evalSplit.trimmingCharacters(in: .whitespaces))]
            if fromUpload { ds["file"] = .string(file) } else {
                ds["hf"] = .string(hf.trimmingCharacters(in: .whitespaces))
                ds["subset"] = .string(subset.trimmingCharacters(in: .whitespaces))
                ds["split"] = .string(split.trimmingCharacters(in: .whitespaces).isEmpty ? "train" : split)
            }
            var o: [String: JSONValue] = [
                "name": .string(effectiveName),
                "model": .string(modelId),
                "method": .string(method),
                "dataset": .object(ds),
                "params": .object([
                    "epochs": .number(useSteps ? 0 : epochs), "max_steps": .number(Double(useSteps ? maxSteps : 0)),
                    "context": .number(Double(context)), "lr": .number(lr), "batch": .number(Double(batch)),
                    "grad_accum": .number(Double(gradAccum)), "rank": .number(Double(rank)), "alpha": .number(Double(alpha)),
                    "dropout": .number(dropout), "warmup_ratio": .number(warmupRatio), "scheduler": .string(scheduler),
                    "weight_decay": .number(weightDecay), "seed": .number(Double(seed)),
                    "save_steps": .number(Double(saveSteps)), "eval_steps": .number(Double(evalSteps)),
                    "packing": .bool(packing), "train_on_responses": .bool(trainOnResponses),
                ]),
                "output": .object(["merged": .bool(merged), "gguf": .string(gguf)]),
            ]
            if !node.isEmpty { o["node"] = .string(node) }
            return .object(o)
        }

        /// A run's config back into the form (Reuse settings).
        init() {}
        init(config c: JSONValue, bases: [Base]) {
            let p = c["params"] ?? .null
            let d = c["dataset"] ?? .null
            let m = c["model"]?.string ?? ""
            name = c["name"]?.string ?? ""
            fromLibrary = bases.contains { $0.id == m }
            model = fromLibrary ? m : ""
            hfModel = fromLibrary ? "" : m
            method = c["method"]?.string ?? "qlora"
            node = c["node"]?.string ?? ""
            file = d["file"]?.string ?? ""
            fromUpload = !file.isEmpty
            hf = d["hf"]?.string ?? ""
            subset = d["subset"]?.string ?? ""
            split = d["split"]?.string ?? "train"
            evalSplit = d["eval_split"]?.string ?? ""
            format = d["format"]?.string ?? "auto"
            maxSteps = p["max_steps"]?.int ?? 0
            useSteps = maxSteps > 0
            if maxSteps == 0 { maxSteps = 60 }
            epochs = p["epochs"]?.double.flatMap { $0 > 0 ? $0 : nil } ?? 3
            context = p["context"]?.int ?? 2048
            lr = p["lr"]?.double ?? 0.0002
            batch = p["batch"]?.int ?? 2
            gradAccum = p["grad_accum"]?.int ?? 4
            rank = p["rank"]?.int ?? 16
            alpha = p["alpha"]?.int ?? 16
            dropout = p["dropout"]?.double ?? 0
            warmupRatio = p["warmup_ratio"]?.double ?? 0.03
            scheduler = p["scheduler"]?.string ?? "linear"
            weightDecay = p["weight_decay"]?.double ?? 0.01
            seed = p["seed"]?.int ?? 3407
            saveSteps = p["save_steps"]?.int ?? 0
            evalSteps = p["eval_steps"]?.int ?? 0
            packing = p["packing"]?.bool ?? false
            trainOnResponses = p["train_on_responses"]?.bool ?? true
            merged = c.at("output.merged")?.bool ?? true
            gguf = c.at("output.gguf")?.string ?? ""
        }
    }

    // MARK: Words

    /// "45 s", "12 min", "2 h 5 min".
    static func duration(_ s: Int) -> String {
        if s < 90 { return "\(max(1, s)) s" }
        let m = Int((Double(s) / 60).rounded())
        return m < 90 ? "\(m) min" : "\(m / 60) h \(m % 60) min"
    }

    static func size(_ bytes: Double) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    static func methodLabel(_ m: String) -> String { methods.first { $0.0 == m }?.1 ?? m }

    // MARK: Calls

    @MainActor static func enabled(_ rpc: RPCClient) async -> Bool {
        (try? await rpc.http("GET", "\(base)/enabled"))?["enabled"]?.bool ?? false
    }

    @MainActor static func state(_ rpc: RPCClient) async throws -> State {
        State(try await rpc.http("GET", "\(base)/state"))
    }

    @MainActor static func run(_ rpc: RPCClient, id: String) async throws -> Run? {
        Run(try await rpc.http("GET", "\(base)/run", query: ["id": id])["run"] ?? .null)
    }

    @MainActor static func log(_ rpc: RPCClient, id: String, lines: Int = 400) async throws -> (lines: [String], note: String?) {
        let v = try await rpc.http("GET", "\(base)/log", query: ["id": id, "lines": String(lines)])
        return ((v["lines"]?.array ?? []).compactMap(\.string), v["note"]?.string)
    }

    @MainActor static func plan(_ rpc: RPCClient, _ d: Draft) async throws -> Plan {
        Plan(try await rpc.http("POST", "\(base)/plan", json: ["config": d.config]))
    }

    @MainActor static func start(_ rpc: RPCClient, _ d: Draft) async throws {
        try await rpc.http("POST", "\(base)/start", json: ["config": d.config], timeout: 130)
    }

    @MainActor static func stop(_ rpc: RPCClient, id: String) async throws {
        try await rpc.http("POST", "\(base)/stop", json: ["id": .string(id)])
    }

    @MainActor static func delete(_ rpc: RPCClient, id: String) async throws {
        try await rpc.http("POST", "\(base)/delete", json: ["id": .string(id)])
    }

    /// Upload a dataset file (CSV, JSONL, JSON, Parquet, TXT, MD; 512 MB max); its name goes in the draft.
    @MainActor static func upload(_ rpc: RPCClient, name: String, data: Data) async throws {
        try await rpc.upload("\(base)/dataset", query: ["name": name], data: data, contentType: "application/octet-stream")
    }

    @MainActor static func deleteDataset(_ rpc: RPCClient, name: String) async throws {
        try await rpc.http("POST", "\(base)/dataset/delete", json: ["name": .string(name)])
    }
}
