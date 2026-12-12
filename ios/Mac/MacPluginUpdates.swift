import Foundation
import Observation

/// Matches vertex-updates/client.js. Keep the exact install spec of the winning
/// market entry: the same package/version may be served by more than one index.
struct MarketUpdate: Identifiable, Equatable {
    let name: String
    let plugin: String
    let title: String
    let icon: String?
    let from: String
    let to: String
    let spec: String
    let index: String
    var id: String { name }

    init?(_ entry: JSONValue, index: String) {
        guard let name = entry["name"]?.string, !name.isEmpty, let versions = entry["versions"]?.array else { return nil }
        func offered(_ v: JSONValue) -> Bool {
            v["update"]?.bool == true && (v.at("compatibility.compatible")?.bool == true || v.at("compatibility.exempted")?.bool == true)
                && v.at("install.spec")?.string?.isEmpty == false && v["version"]?.string?.isEmpty == false
        }
        let preferred = versions.first { $0["version"] == entry["defaultVersion"] } ?? versions.first
        // JSONValue conforms to ExpressibleByNilLiteral. Keep the absence of
        // an offered default distinct from a JSON null when falling back.
        let chosen: JSONValue?
        if let preferred, offered(preferred) {
            chosen = preferred
        } else {
            chosen = versions.first { candidate in
                guard offered(candidate), let version = candidate["version"]?.string else { return false }
                return !version.prefix(while: { $0 != "+" }).contains("-")
            }
        }
        guard let to = chosen?["version"]?.string, let spec = chosen?.at("install.spec")?.string else { return nil }
        let prefix = "vertex-plugin:"
        let keyword = entry.at("metadata.keywords")?.array?.compactMap(\.string).first { $0.hasPrefix(prefix) && $0.count > prefix.count }
        self.name = name
        self.plugin = keyword.map { String($0.dropFirst(prefix.count)) } ?? name
        self.title = PluginMarket.text(entry["title"]) ?? name
        self.icon = entry["icon"]?.string
        self.from = entry.at("installation.installedVersion")?.string ?? "Installed"
        self.to = to
        self.spec = spec
        self.index = index
    }

    /// SemVer precedence, ignoring build metadata. Keep the first index on a tie.
    static func newer(_ a: String, than b: String) -> Bool {
        func parts(_ version: String) -> ([Int], [Substring]) {
            let split = version.prefix { $0 != "+" }.split(separator: "-", maxSplits: 1)
            let core = split.first?.split(separator: ".").map { Int($0) ?? 0 } ?? []
            return (core + [0, 0, 0], split.count > 1 ? split[1].split(separator: ".") : [])
        }
        let (left, pre) = parts(a), (right, other) = parts(b)
        for i in 0..<3 where left[i] != right[i] { return left[i] > right[i] }
        if pre.isEmpty != other.isEmpty { return pre.isEmpty }
        for (x, y) in zip(pre, other) where x != y {
            switch (Int(x), Int(y)) {
            case let (.some(m), .some(n)): return m > n
            case (.some, nil): return false
            case (nil, .some): return true
            default: return x > y
            }
        }
        return pre.count > other.count
    }

    static let dependencies = ["artifacts": "projects", "coder": "runners"]

    static func ordered(_ items: [MarketUpdate]) -> [MarketUpdate] {
        let groups = Dictionary(grouping: items, by: \.plugin)
        var seen = Set<String>(), result: [MarketUpdate] = []
        func visit(_ plugin: String) {
            guard seen.insert(plugin).inserted, let group = groups[plugin] else { return }
            if let dependency = dependencies[plugin] { visit(dependency) }
            result += group
        }
        for item in items { visit(item.plugin) }
        return result
    }
}

enum MarketUpdateResult: Equatable {
    case updated, restart, failed(String, restored: Bool), broken(String), unknown(String), skipped(String), stopped

    init(_ answer: JSONValue) {
        func reason(_ value: JSONValue?) -> String {
            if let line = value?.at("error.diagnostic")?.string?.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").first {
                return String(line)
            }
            return value?.at("error.code")?.string ?? ""
        }
        let result = answer["result"]
        let reasonText = reason(result)
        switch answer["step"]?.string {
        case "check", "remove": self = .failed(reasonText, restored: false)
        case "install":
            switch result?["application"]?.string {
            case "applied", "overridden": self = .updated
            case "restart-required": self = .restart
            case "failed", "cancelled":
                guard let restore = answer["restore"] else { self = .failed(reasonText, restored: false); return }
                switch restore["application"]?.string {
                case "applied", "overridden", "restart-required": self = .failed(reasonText, restored: true)
                default: self = .broken(reasonText.isEmpty ? reason(restore) : reasonText)
                }
            default: self = .unknown("Incomplete update result.")
            }
        default: self = .unknown("Incomplete update result.")
        }
    }

    var succeeded: Bool { self == .updated || self == .restart }
}

/// One run per signed-in store, shared by the Plugins page and Settings.
@MainActor @Observable
final class MacPluginUpdates {
    private(set) var items: [MarketUpdate] = []
    private(set) var lastRun: [MarketUpdate] = []
    private(set) var results: [String: MarketUpdateResult] = [:]
    private(set) var reading = false
    private(set) var running = false
    private(set) var noIndexes = false
    private(set) var error: String?
    private(set) var warnings: [String] = []
    private(set) var step = ""
    private var requestID: String?
    private(set) var revision = 0

    func event(_ name: String, _ value: JSONValue?) {
        if name == "plugin-manager/update-state", let requestID, value?["requestId"]?.string == requestID {
            step = value?["step"]?.string ?? ""
        } else if !running && !reading && (name == "plugin-manager/changed" || name == "plugin-market/changed") {
            revision += 1
        }
    }

    func load(fresh: Bool = false, call: WebSettings.Call) async {
        guard !reading, !running else { return }
        reading = true
        defer { reading = false }
        error = nil
        warnings = []
        if fresh { lastRun = []; results = [:] }
        do {
            let list = try await call("pluginMarket/listIndexes", [:])
            let indexes = PluginMarket.Index.parse(list)
            guard indexes.count == list.array?.count else { throw HarnessError.badResponse("Incomplete plugin index list.") }
            noIndexes = indexes.isEmpty
            var order: [String] = [], best: [String: MarketUpdate] = [:]
            for index in indexes {
                if let error = index.error { warnings.append("\(index.label) — \(error)"); continue }
                var offset = 0, title = index.label
                for pageCount in 1...100 {
                    let query = PluginMarket.searchArgs(url: index.url, text: "", offset: offset, refresh: fresh)
                    let page = try await call("pluginMarket/search", query)
                    let next = try PluginMarket.nextOffset(page, after: offset, pageCount: pageCount)
                    title = PluginMarket.text(page["title"]) ?? title
                    for entry in page["entries"]?.array ?? [] {
                        guard let item = MarketUpdate(entry, index: title) else { continue }
                        if let previous = best[item.name] {
                            guard MarketUpdate.newer(item.to, than: previous.to) else { continue }
                        } else { order.append(item.name) }
                        best[item.name] = item
                    }
                    guard let next else { break }
                    offset = next
                }
            }
            items = order.compactMap { best[$0] }
        } catch let e {
            items = []
            error = e.localizedDescription
        }
    }

    func run(_ selected: [MarketUpdate], call: WebSettings.Call) async {
        guard !running, !reading, !selected.isEmpty, selected.allSatisfy(items.contains) else { return }
        running = true
        lastRun = MarketUpdate.ordered(selected)
        results = [:]
        var blocked: [String: String] = [:]
        var stopped = false
        for item in lastRun {
            if stopped { results[item.name] = .stopped; continue }
            let dependency = MarketUpdate.dependencies[item.plugin]
            if let cause = blocked[item.plugin] ?? dependency.flatMap({ blocked[$0] }) {
                results[item.name] = .skipped(cause)
                blocked[item.plugin] = cause
                continue
            }
            let id = UUID().uuidString.lowercased()
            requestID = id
            step = "checking"
            let outcome: MarketUpdateResult
            do {
                outcome = MarketUpdateResult(try await call("pluginManager/updateBundle", [
                    "name": .string(item.name), "version": .string(item.to),
                    "options": ["requestId": .string(id), "spec": .string(item.spec)],
                ]))
            } catch { outcome = .unknown(error.localizedDescription) }
            requestID = nil
            results[item.name] = outcome
            switch outcome {
            case .failed: blocked[item.plugin] = item.title
            case .broken, .unknown: stopped = true
            default: break
            }
        }
        running = false
        await load(call: call)
    }
}
