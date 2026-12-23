import Foundation

/// The Studio page's gallery filters, queue and test set, as the web page
/// (plugins/studio/client.js: `Gallery`, `Queue`, `Bench`; bench.js).
extension Studio {
    // MARK: Gallery

    /// The gallery's tabs: All, Images, Videos, Inputs, Test set.
    enum Filter: String, CaseIterable, Identifiable {
        case all, image, video, input, bench
        var id: String { rawValue }
        func title(_ n: Int) -> String {
            switch self {
            case .all: "All \(n)"
            case .image: "Images \(n)"
            case .video: "Videos \(n)"
            case .input: "Inputs \(n)"
            case .bench: "Test set"
            }
        }
    }

    /// One gallery entry: an output of a finished job, or a start image, with
    /// the job it came from.
    struct Entry: Identifiable, Equatable {
        var key: String
        var job: Job
        var output: Output
        /// image, video or input.
        var kind: String
        var id: String { key }
        var isInput: Bool { kind == "input" }
        var isImage: Bool { output.kind == "image" }
    }

    /// The finished outputs (newest job first) and the start images, each once.
    static func entries(_ jobs: [Job]) -> (outputs: [Entry], inputs: [Entry]) {
        var outputs: [Entry] = []
        var inputs: [Entry] = []
        var seen = Set<String>()
        for j in jobs {
            if j.isDone {
                for o in j.outputs where o.kind == "image" || o.kind == "video" {
                    outputs.append(Entry(key: o.id, job: j, output: o, kind: o.kind))
                }
            }
            if let i = j.inputId, !seen.contains(i), let o = Output(["id": .string(i), "name": "input.jpg", "kind": "image", "mediaType": "image/jpeg"]) {
                seen.insert(i)
                inputs.append(Entry(key: "in-" + i, job: j, output: o, kind: "input"))
            }
        }
        return (outputs, inputs)
    }

    /// The entries of a tab whose prompt or model label holds `query`.
    static func shown(_ all: (outputs: [Entry], inputs: [Entry]), filter: Filter, query: String) -> [Entry] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let list = filter == .input ? all.inputs : all.outputs.filter { filter == .all || $0.kind == filter.rawValue }
        guard !q.isEmpty else { return list }
        return list.filter { $0.job.prompt.lowercased().contains(q) || $0.job.label.lowercased().contains(q) }
    }

    static func count(_ all: (outputs: [Entry], inputs: [Entry]), _ f: Filter) -> Int {
        switch f {
        case .all: all.outputs.count
        case .image, .video: all.outputs.filter { $0.kind == f.rawValue }.count
        case .input: all.inputs.count
        case .bench: 0
        }
    }

    // MARK: Queue

    /// The jobs that run or wait (oldest first: the order they run in), then up
    /// to five failed or cancelled ones the person has not cleared.
    struct Queue: Equatable {
        var rows: [Job]
        var running: Int
        var waiting: Int
        var ended: [Job]
        var isEmpty: Bool { rows.isEmpty }

        init(_ jobs: [Job], cleared: Set<String>) {
            let active = jobs.filter(\.isActive)
            let done = Array(jobs.filter { ($0.state == "failed" || $0.state == "cancelled") && !cleared.contains($0.id) }.prefix(5))
            let busy = active.filter { ["running", "downloading", "uploading"].contains($0.state) }.count
            ended = done
            running = busy
            waiting = active.count - busy
            rows = Array(active.reversed()) + done
        }
    }

    /// The jobs cleared from the queue, kept on this device as the web page keeps them in the browser.
    static let clearedKey = "vertex-studio-cleared"

    static func loadCleared() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: clearedKey) ?? [])
    }

    /// Adds `ids`, keeping only the ids still among the jobs so the list stays short.
    static func clear(_ ids: [String], from cleared: Set<String>, jobs: [Job]) -> Set<String> {
        let known = Set(jobs.map(\.id))
        let next = cleared.union(ids).intersection(known)
        UserDefaults.standard.set(Array(next), forKey: clearedKey)
        return next
    }

    // MARK: Test set

    struct BenchCheck: Equatable {
        var name: String
        var ok: Bool
        var detail: String
        init(_ v: JSONValue) {
            name = v["name"]?.string ?? ""
            ok = v["ok"]?.bool ?? false
            detail = v["detail"]?.string ?? ""
        }
        /// "✓ finished", "✗ seconds (3.9 s, wanted 5)".
        var line: String { "\(ok ? "✓" : "✗") \(name)\(detail.isEmpty ? "" : " (\(detail))")" }
    }

    /// One side of a case: Before (the idea as typed, enhancer off) or After
    /// (the idea through Improve prompt, enhancer on).
    struct BenchVariant: Equatable {
        var prompt: String
        var enhancedPrompt: String?
        var state: String
        var error: String
        var durationMs: Int?
        var outputs: [Output]
        var checks: [BenchCheck]

        init(_ v: JSONValue) {
            prompt = v["prompt"]?.string ?? ""
            enhancedPrompt = v["enhancedPrompt"]?.string
            state = v["state"]?.string ?? "pending"
            error = v["error"]?.string ?? ""
            durationMs = v["durationMs"]?.int
            outputs = (v["outputs"]?.array ?? []).compactMap(Output.init)
            checks = (v["checks"]?.array ?? []).map(BenchCheck.init)
        }

        var media: Output? { outputs.first { $0.kind == "image" || $0.kind == "video" } }
        var passes: Bool { !checks.isEmpty && checks.allSatisfy(\.ok) }
    }

    struct BenchCase: Identifiable, Equatable {
        var id: String
        var title: String
        var preset: String
        var engine: String
        var idea: String
        var seed: Int?
        var from: String?
        var variants: [String: BenchVariant]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            title = v["title"]?.string ?? id
            preset = v["preset"]?.string ?? ""
            engine = v["engine"]?.string ?? ""
            idea = v["idea"]?.string ?? ""
            seed = v["seed"]?.int
            from = v["from"]?.string
            variants = (v["variants"]?.object ?? [:]).mapValues(BenchVariant.init)
        }

        /// "“A neon sign…” · Qwen-Image 2.1 · seed 1107 · Input: room".
        var meta: String {
            ["“\(idea)”", engine.isEmpty ? nil : engine, seed.map { "seed \($0)" }, from.map { "Input: \($0)" }]
                .compactMap { $0 }.joined(separator: " · ")
        }
    }

    struct BenchRun: Identifiable, Equatable {
        var run: String
        var variants: [String]
        var cases: [BenchCase]
        var finished: Bool
        var id: String { run }

        init?(_ v: JSONValue) {
            guard let run = v["run"]?.string else { return nil }
            self.run = run
            let names = (v["variants"]?.array ?? []).compactMap(\.string)
            variants = names.isEmpty ? ["before", "after"] : names
            cases = (v["cases"]?.array ?? []).compactMap(BenchCase.init)
            finished = !(v["finishedAt"]?.isNull ?? true)
        }

        var score: (pass: Int, total: Int) {
            let all = cases.flatMap { Array($0.variants.values) }
            return (all.filter(\.passes).count, all.count)
        }

        /// "Run 20261201-101500: 12 of 16 pass every check".
        var summary: String { "Run \(run): \(score.pass) of \(score.total) pass every check" }
    }

    struct Bench: Equatable {
        var running: Bool
        var runs: [BenchRun]
        init(_ v: JSONValue) {
            running = v["running"]?.bool ?? false
            runs = (v["runs"]?.array ?? []).compactMap(BenchRun.init)
        }
    }

    static func variantLabel(_ v: String) -> String {
        ["before": "Before", "after": "After"][v] ?? v.capitalized
    }

    @MainActor static func bench(_ rpc: RPCClient) async throws -> Bench {
        Bench(try await rpc.http("GET", "\(base)/bench"))
    }

    /// Starts a test set run; it starts the studio when it is off (about 30 min).
    @MainActor static func runBench(_ rpc: RPCClient) async throws {
        try await rpc.http("POST", "\(base)/bench", json: [:])
    }

    /// A job's file, or a test set run's file when `run` is set.
    @MainActor static func anyFile(_ rpc: RPCClient, run: String?, id: String, filename: String) async throws -> URL {
        if let run { return try await benchFile(rpc, run: run, id: id, filename: filename) }
        return try await file(rpc, id: id, filename: filename)
    }

    /// A test set output on disk, downloaded once.
    @MainActor static func benchFile(_ rpc: RPCClient, run: String, id: String, filename: String) async throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "studio-bench", directoryHint: .isDirectory)
        let dest = dir.appending(path: "\(run)-\(filename)")
        if FileManager.default.fileExists(atPath: dest.path) { return dest }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let tmp = try await rpc.download("\(base)/bench/file", query: ["run": run, "id": id], filename: "studio-bench-\(run)-" + filename)
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }
}

#if DEBUG
extension Demo {
    /// A finished edit with its start image, so the Inputs tab has one.
    static let studioMoreJobs: [Studio.Job] = ([
        ["id": "j0", "preset": "image_edit", "label": "Edit an image", "kind": "image", "state": "done", "durationMs": 44000,
         "params": ["prompt": "Turn the bottle into frosted glass", "quality": "normal"], "input": ["id": "in1"],
         "outputs": [["id": "o0", "name": "edit.png", "kind": "image", "mediaType": "image/png", "bytes": 900_000]]],
        ["id": "jv", "preset": "video_fast", "label": "Quick video", "kind": "video", "state": "done", "durationMs": 131000,
         "params": ["prompt": "Waves rolling on a black sand beach at dusk", "aspect": "widescreen", "seconds": 5],
         "outputs": [["id": "ov", "name": "out.mp4", "kind": "video", "mediaType": "video/mp4", "bytes": 4_200_000]]],
    ] as [JSONValue]).compactMap(Studio.Job.init)

    /// `/api/studio/bench`: one finished run with a pass and a failed check.
    static let studioBench = Studio.Bench([
        "running": false,
        "cases": [],
        "runs": [[
            "run": "20261220-093000", "startedAt": 1_766_223_000_000, "finishedAt": 1_766_224_800_000, "variants": ["before", "after"],
            "cases": [
                ["id": "packshot", "title": "Product packshot", "preset": "image_fast", "engine": "Qwen-Image 2.1",
                 "idea": "Packshot of a perfume bottle", "seed": 1101,
                 "variants": [
                    "before": ["prompt": "Packshot of a perfume bottle", "state": "done", "durationMs": 39000,
                               "outputs": [["id": "b1", "name": "b1.png", "kind": "image", "mediaType": "image/png"]],
                               "checks": [["name": "finished", "ok": true], ["name": "portrait", "ok": true]]],
                    "after": ["prompt": .string(Demo.studioImproved), "state": "done", "durationMs": 41000,
                              "outputs": [["id": "a1", "name": "a1.png", "kind": "image", "mediaType": "image/png"]],
                              "checks": [["name": "finished", "ok": true], ["name": "portrait", "ok": false, "detail": "1024×1024"]]],
                 ]],
                ["id": "sit_fast", "title": "Image to video: someone sits down (LTX)", "preset": "video_fast_from_image", "engine": "LTX-2.5",
                 "idea": "someone is sitting down on the couch", "seed": 1105, "from": "room",
                 "variants": [
                    "before": ["prompt": "someone is sitting down on the couch", "state": "failed", "error": "The input image (room) was not made.",
                               "checks": [["name": "finished", "ok": false, "detail": "The input image (room) was not made."]]],
                 ]],
            ],
        ]],
    ])
}
#endif
