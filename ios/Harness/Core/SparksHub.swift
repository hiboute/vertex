import Foundation

/// The model hub of the Sparks page (vertex-plugins `sparks` 1.1.0, as on the web):
/// Discover reads Hugging Face through the harness, On Device reads the console's
/// library, and downloads, copies, checks and deletes go through `POST /act`.
extension Sparks {
    // MARK: On Device

    /// `GET /library`: every model on the Sparks, and each Spark's disk.
    struct Library: Equatable {
        var models: [LibModel]
        var totals: [String: Totals]

        init(_ v: JSONValue) {
            models = (v["models"]?.array ?? []).compactMap(LibModel.init)
            totals = (v["totals"]?.object ?? [:]).mapValues(Totals.init)
        }

        /// "12 models · 1.2 TB free on gpu-1, 900 GB on gpu-2".
        func head(nodes: [String]) -> String {
            let free = nodes.map { n in Sparks.gb(totals[n]?.free) }
            var s = "\(models.count) model\(models.count == 1 ? "" : "s")"
            if let first = free.first, let firstNode = nodes.first {
                s += " · \(first) free on \(firstNode)"
                for (n, f) in zip(nodes.dropFirst(), free.dropFirst()) { s += ", \(f) on \(n)" }
            }
            return s
        }

        /// The repos already on a Spark, lowercased.
        var repos: Set<String> { Set(models.compactMap { $0.repo?.lowercased() }) }

        /// The Sparks that hold a complete copy of `repo`.
        func have(repo: String) -> [String] {
            let r = repo.lowercased()
            let nodes = models.filter { $0.repo?.lowercased() == r }.flatMap { m in m.on.filter { !$0.value.partial }.map(\.key) }
            return Array(Set(nodes)).sorted()
        }
    }

    struct Totals: Equatable {
        var bytes: Double
        var models: Int
        var free: Double?
        var total: Double?

        init(_ v: JSONValue) {
            bytes = v["bytes"]?.double ?? 0
            models = v["models"]?.int ?? 0
            free = v["free"]?.double
            total = v["total"]?.double
        }
    }

    /// One model's copy on one Spark.
    struct Disk: Equatable {
        var size: Double?
        var partial: Bool
        var busy: String?
        var revision: String?
        var verifiedOK: Bool?
        var verifiedAt: Double?

        init(_ v: JSONValue) {
            size = v["size"]?.double
            partial = v["partial"]?.bool ?? false
            busy = v["busy"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            revision = v["revision"]?.string
            verifiedOK = v.at("verified.ok")?.bool
            verifiedAt = v.at("verified.ts")?.double
        }

        /// "incomplete · checked 2 d ago", as the web writes it.
        var status: String {
            var parts: [String] = []
            if partial { parts.append("incomplete") }
            if let busy { parts.append(busy) }
            if let ok = verifiedOK {
                parts.append((ok ? "checked " : "check failed ") + Sparks.ago(verifiedAt))
            } else {
                parts.append("not checked yet")
            }
            return parts.joined(separator: " · ")
        }
    }

    struct Deletable: Equatable {
        var ok: Bool
        var reason: String?
    }

    struct RecipeRef: Equatable, Identifiable {
        var id: String
        var label: String
    }

    struct LibModel: Equatable, Identifiable {
        var id: String
        var name: String
        var repo: String?
        var format: String?
        var quant: String?
        var size: Double?
        var on: [String: Disk]
        var presets: [RecipeRef]
        var serving: [String]
        var inUse: [String]
        var lastUsed: Double?
        var unused: Bool
        var newer: Bool
        /// Per Spark: refused, with the console's reason, when Delete would be refused.
        var deletable: [String: Deletable]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? id
            repo = v["repo"]?.string
            format = v["format"]?.string
            quant = v["quant"]?.string
            size = v["size"]?.double
            on = (v["on"]?.object ?? [:]).mapValues(Disk.init)
            presets = (v["presets"]?.array ?? []).compactMap { p in
                p["id"]?.string.map { RecipeRef(id: $0, label: p["label"]?.string ?? $0) }
            }
            serving = (v["serving"]?.array ?? []).compactMap(\.string)
            inUse = (v["inUse"]?.array ?? []).compactMap(\.string)
            lastUsed = v["lastUsed"]?.double
            unused = v["unused"]?.bool ?? false
            newer = v["newer"]?.bool ?? false
            deletable = (v["deletable"]?.object ?? [:]).mapValues { d in Deletable(ok: d["ok"]?.bool ?? true, reason: d["reason"]?.string) }
        }

        var org: String { String((repo ?? name).split(separator: "/").first ?? "?") }

        /// The Sparks with a complete copy, in `nodes` order.
        func complete(_ nodes: [String]) -> [String] { nodes.filter { on[$0].map { !$0.partial } ?? false } }

        /// "serving on gpu-1", "used 3 h ago", "never used".
        var usedLabel: String {
            if !serving.isEmpty { return "serving on " + serving.joined(separator: " + ") }
            return lastUsed.map { "used " + Sparks.ago($0) } ?? "never used"
        }
    }

    enum Where: String, CaseIterable { case all, both, one, unused
        var label: String {
            switch self { case .all: "All models"; case .both: "On both Sparks"; case .one: "On one Spark"; case .unused: "Unused 30 days" }
        }
    }

    enum DeviceSort: String, CaseIterable { case used, name, size
        var label: String { switch self { case .used: "Last used"; case .name: "Name"; case .size: "Size" } }
    }

    /// The On Device list, filtered and sorted as on the web.
    static func device(_ lib: Library, query: String, where w: Where, sort: DeviceSort, nodes: [String]) -> [LibModel] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return lib.models.filter { m in
            if !q.isEmpty && !"\(m.name) \(m.repo ?? "")".lowercased().contains(q) { return false }
            let n = m.on.values.filter { !$0.partial }.count
            switch w {
            case .all: return true
            case .both: return n >= nodes.count
            case .one: return n < nodes.count
            case .unused: return m.unused
            }
        }
        .sorted { a, b in
            switch sort {
            case .name: return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            case .size: return (a.size ?? 0) > (b.size ?? 0)
            case .used:
                if a.serving.count != b.serving.count { return a.serving.count > b.serving.count }
                if (a.lastUsed ?? 0) != (b.lastUsed ?? 0) { return (a.lastUsed ?? 0) > (b.lastUsed ?? 0) }
                return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            }
        }
    }

    // MARK: Discover

    struct HubRow: Equatable, Identifiable {
        var id: String
        var org: String
        var name: String
        var likes: Double
        var downloads: Double
        var created: Date?
        var updated: Date?
        var pipeline: String?
        var gguf: Bool
        var gated: Bool
        var params: Double?
        var bytes: Double?
        var tags: [String]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string, id.contains("/") else { return nil }
            self.id = id
            org = v["org"]?.string ?? String(id.split(separator: "/").first ?? "")
            name = v["name"]?.string ?? String(id.split(separator: "/").dropFirst().joined(separator: "/"))
            likes = v["likes"]?.double ?? 0
            downloads = v["downloads"]?.double ?? 0
            created = Sparks.date(v["created"])
            updated = Sparks.date(v["updated"])
            pipeline = v["pipeline"]?.string
            gguf = v["gguf"]?.bool ?? false
            gated = v["gated"]?.bool ?? false
            params = v["params"]?.double
            bytes = v["bytes"]?.double
            tags = (v["tags"]?.array ?? []).compactMap(\.string)
        }

        var vision: Bool { pipeline == "image-text-to-text" }
    }

    /// One downloadable variant: a GGUF quant (its files) or the whole repo.
    struct Variant: Equatable, Identifiable, Hashable {
        var id: String
        var label: String
        var bytes: Double
        var include: [String]
        var files: Int

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            label = v["label"]?.string ?? id
            bytes = v["bytes"]?.double ?? 0
            include = (v["include"]?.array ?? []).compactMap(\.string)
            files = v["files"]?.int ?? 0
        }

        var whole: Bool { id == "all" }
    }

    /// `GET /hub/model?repo=`: the card, its variants and README.
    struct HubModel: Equatable {
        var row: HubRow
        var license: String?
        var baseModel: String?
        var arch: String?
        var library: String?
        var variants: [Variant]
        var readme: String

        init?(_ v: JSONValue) {
            guard let row = HubRow(v) else { return nil }
            self.row = row
            license = v["license"]?.string
            baseModel = v["baseModel"]?.string
            arch = v["arch"]?.string
            library = v["library"]?.string
            variants = (v["variants"]?.array ?? []).compactMap(Variant.init)
            readme = v["readme"]?.string ?? ""
        }
    }

    enum HubTask: String, CaseIterable { case all = "", text, vision, image, video, speech, asr
        var label: String {
            switch self {
            case .all: "All tasks"; case .text: "Text"; case .vision: "Vision"; case .image: "Image"
            case .video: "Video"; case .speech: "Speech"; case .asr: "Transcription"
            }
        }
    }

    enum HubSort: String, CaseIterable { case trending, likes, downloads, created, updated
        var label: String {
            switch self {
            case .trending: "Trending"; case .likes: "Most liked"; case .downloads: "Most downloaded"
            case .created: "Newest"; case .updated: "Recently updated"
            }
        }
    }

    // MARK: Fit and download

    /// Whether weights of `bytes` fit one Spark or need both (weights x 1.2 for the
    /// KV cache and runtime, against 90% of the smallest Spark's memory).
    enum Fit: Equatable {
        case one(left: Double)
        case both(left: Double)
        case no

        var label: String {
            switch self { case .one: "fits one Spark"; case .both: "needs both Sparks"; case .no: "too big for the pair" }
        }

        /// "fits one Spark · 40 GB left".
        var labelWithLeft: String {
            switch self {
            case .one(let left), .both(let left): "\(label) · \(Sparks.gb(left)) left"
            case .no: label
            }
        }
    }

    static func fit(_ bytes: Double?, sparks: [Spark]) -> Fit? {
        guard let bytes, bytes > 0, let per = sparks.compactMap(\.memoryTotal).filter({ $0 > 0 }).min() else { return nil }
        let need = bytes * 1.2
        if need <= per * 0.9 { return .one(left: per - need) }
        if need <= per * 1.8 { return .both(left: per * 2 - need) }
        return .no
    }

    /// The variant offered first: a Q4_K / Q5_K / FP8 / whole repo that fits one Spark, else the smallest.
    static func defaultVariant(_ m: HubModel, sparks: [Spark]) -> Variant? {
        m.variants.first { v in
            if case .one = fit(v.bytes, sparks: sparks) { return v.label.range(of: "Q4_K|Q5_K|FP8|Whole", options: [.regularExpression, .caseInsensitive]) != nil }
            return false
        } ?? m.variants.first
    }

    /// Where a download lands: one Spark, or the first with a copy to the others.
    struct Destination: Hashable, Identifiable {
        var node: String
        var copy: [String]
        var id: String { copy.isEmpty ? node : "\(node)+" }
        var label: String { copy.isEmpty ? node : "\(node) + copy to \(copy.joined(separator: ", "))" }
    }

    static func destinations(_ nodes: [String]) -> [Destination] {
        var out = nodes.map { Destination(node: $0, copy: []) }
        if nodes.count > 1, let first = nodes.first { out.append(Destination(node: first, copy: Array(nodes.dropFirst()))) }
        return out
    }

    /// Both Sparks when the model needs both, else the first Spark.
    static func defaultDestination(_ fit: Fit?, nodes: [String]) -> Destination? {
        let all = destinations(nodes)
        if case .both = fit, all.count > nodes.count { return all.last }
        return all.first
    }

    /// The first Spark of `dest` without room for `bytes` (5% margin), if any.
    static func shortOfDisk(_ bytes: Double?, dest: Destination, library: Library?) -> String? {
        guard let bytes else { return nil }
        return ([dest.node] + dest.copy).first { n in
            guard let free = library?.totals[n]?.free else { return false }
            return bytes * 1.05 > free
        }
    }

    /// The console's download cap.
    static let rateBytes = 80e6

    /// "Downloads run on the Sparks at their 80 MB/s cap: about 12 min."
    static func downloadNote(_ bytes: Double) -> String {
        "Downloads run on the Sparks at their 80 MB/s cap: about \(duration(bytes / rateBytes))."
    }

    // MARK: Formatting (the web's)

    static func gb(_ bytes: Double?) -> String {
        guard let b = bytes else { return "–" }
        if b >= 1e12 { return String(format: "%.1f TB", b / 1e12) }
        if b >= 1e9 { return "\(Int((b / 1e9).rounded())) GB" }
        return "\(max(1, Int((b / 1e6).rounded()))) MB"
    }

    /// 1234 → "1.2K", 12_345_678 → "12M".
    static func compact(_ n: Double) -> String {
        func trim(_ s: String) -> String { s.hasSuffix(".0") ? String(s.dropLast(2)) : s }
        if n >= 1e6 { return trim(String(format: n >= 1e7 ? "%.0f" : "%.1f", n / 1e6)) + "M" }
        if n >= 1e3 { return trim(String(format: n >= 1e4 ? "%.0f" : "%.1f", n / 1e3)) + "K" }
        return String(Int(n))
    }

    /// 35e9 → "35B", 7.6e9 → "7.6B", 600e6 → "600M".
    static func paramsText(_ n: Double?) -> String? {
        guard let n else { return nil }
        if n >= 1e9 {
            let s = String(format: n >= 1e11 ? "%.0f" : "%.1f", n / 1e9)
            return (s.hasSuffix(".0") ? String(s.dropLast(2)) : s) + "B"
        }
        return "\(Int((n / 1e6).rounded()))M"
    }

    /// "12 s ago", "3 min ago", "4 h ago", "2 d ago" from unix seconds.
    static func ago(_ ts: Double?, now: Date = Date()) -> String {
        guard let ts else { return "" }
        let s = max(0, now.timeIntervalSince1970 - ts)
        if s < 60 { return "\(Int(s.rounded())) s ago" }
        if s < 3600 { return "\(Int((s / 60).rounded())) min ago" }
        if s < 86400 { return "\(Int((s / 3600).rounded())) h ago" }
        return "\(Int((s / 86400).rounded())) d ago"
    }

    /// "12 min", "3 h", "2 d" for a span of seconds.
    static func duration(_ s: Double) -> String {
        if s < 3600 { return "\(max(1, Int((s / 60).rounded()))) min" }
        if s < 86400 { return "\(Int((s / 3600).rounded())) h" }
        return "\(Int((s / 86400).rounded())) d"
    }

    /// An ISO date string or unix seconds.
    static func date(_ v: JSONValue?) -> Date? {
        if let n = v?.double { return Date(timeIntervalSince1970: n) }
        guard let s = v?.string else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    // MARK: Routes

    @MainActor static func library(_ rpc: RPCClient, fresh: Bool = false) async throws -> Library {
        Library(try await rpc.http("GET", "\(base)/library", query: fresh ? ["fresh": "1"] : [:]))
    }

    @MainActor static func search(_ rpc: RPCClient, query: String, sort: HubSort, task: HubTask) async throws -> [HubRow] {
        var q = ["sort": sort.rawValue]
        if !query.isEmpty { q["q"] = query }
        if task != .all { q["task"] = task.rawValue }
        return (try await rpc.http("GET", "\(base)/hub/search", query: q)["models"]?.array ?? []).compactMap(HubRow.init)
    }

    @MainActor static func model(_ rpc: RPCClient, repo: String) async throws -> HubModel {
        let v = try await rpc.http("GET", "\(base)/hub/model", query: ["repo": repo])
        guard let m = HubModel(v) else { throw URLError(.cannotParseResponse) }
        return m
    }
}
