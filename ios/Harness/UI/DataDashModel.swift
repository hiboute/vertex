import Charts
import SwiftUI

/// The Data kind's dashboard as the server sends it (artifacts/kinds/data.js): datasets, widgets,
/// filter chips, and each widget's result, computed by the server. The native editor
/// (DataEditorView.swift) only draws these.
struct DataDashColumn: Hashable {
    var name: String
    var type: String
}

struct DataDashSet: Identifiable {
    var id: String
    var name: String
    var columns: [DataDashColumn]
    var rows: [[JSONValue]]
    /// Where the rows come from (nil: not recorded, or a plugin older than Artifacts 1.1.0).
    var source: DataDashSource?
    /// One sentence on what the rows are.
    var description: String
    /// The https address of the source (a sheet, a report), when known.
    var link: String
    /// When the rows last changed, and by whom: person, agent or refresh.
    var updatedAt: Date?
    var updatedBy: String
    /// Hours after which the rows count as stale.
    var staleAfterHours: Double?
    /// Calculated columns: a name and a row formula (revenue - cost).
    var calcs: [DataDashCalc]

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? ""
        name = v["name"]?.string ?? "Dataset"
        columns = (v["columns"]?.array ?? []).map { c in DataDashColumn(name: c["name"]?.string ?? "", type: c["type"]?.string ?? "text") }
        rows = (v["rows"]?.array ?? []).map { r in r.array ?? [] }
        source = DataDashSource(v["source"])
        description = v["description"]?.string ?? ""
        link = v["link"]?.string ?? ""
        updatedAt = Dates.parse(v["updated"]?["at"])
        updatedBy = v["updated"]?["by"]?.string ?? ""
        staleAfterHours = v["staleAfterHours"]?.double
        calcs = (v["calcs"]?.array ?? []).compactMap { c in
            guard let name = c["name"]?.string, !name.isEmpty else { return nil }
            return DataDashCalc(name: name, expr: c["expr"]?.string ?? "")
        }
    }

    var isLive: Bool { source?.isLive ?? false }

    /// Older than its staleAfterHours (data.client.js dataStale).
    func isStale(now: Date = Date()) -> Bool {
        guard let hours = staleAfterHours, hours > 0, let at = updatedAt else { return false }
        return now.timeIntervalSince(at) / 3600 > hours
    }

    /// " by Vertex", " by a refresh", " by you" after "updated 5 min ago".
    var updatedByWords: String {
        switch updatedBy {
        case "agent": return " by Vertex"
        case "refresh": return " by a refresh"
        case "person": return " by you"
        default: return ""
        }
    }

    /// The source's address, only when it is an http(s) link.
    var linkURL: URL? {
        let s = link.trimmingCharacters(in: .whitespaces)
        guard s.lowercased().hasPrefix("http://") || s.lowercased().hasPrefix("https://"), !s.contains(" ") else { return nil }
        return URL(string: s)
    }
}

/// Where a dataset's rows come from (data.js cleanSource): a read call of a connector the editor
/// runs again on Refresh, a file, pasted rows, rows Vertex gathered, or made-up sample rows.
struct DataDashSource: Equatable {
    var kind: String
    var connector: String
    var tool: String
    /// open: read again each time the dashboard opens; manual: only on Refresh.
    var refresh: String
    var file: String
    var note: String

    static let kinds: Set<String> = ["connector", "file", "paste", "agent", "sample"]

    init?(_ v: JSONValue?) {
        guard let v, let kind = v["kind"]?.string, DataDashSource.kinds.contains(kind) else { return nil }
        self.kind = kind
        connector = v["connector"]?.string ?? ""
        tool = v["tool"]?.string ?? ""
        refresh = v["refresh"]?.string ?? "open"
        file = v["file"]?.string ?? ""
        note = v["note"]?.string ?? ""
    }

    var isLive: Bool { kind == "connector" && !connector.isEmpty }
    var refreshesOnOpen: Bool { isLive && refresh != "manual" }

    /// The badge of a source: its words and its tone (live, sample, or plain when empty).
    static func badge(_ s: DataDashSource?) -> (label: String, tone: String) {
        switch s?.kind ?? "" {
        case "connector": return ("Live", "live")
        case "file": return ("File", "")
        case "paste": return ("Pasted", "")
        case "agent": return ("Gathered by Vertex", "")
        case "sample": return ("Sample", "sample")
        default: return ("Source not given", "sample")
        }
    }

    /// A source in one sentence (data.client.js sourceSentence).
    static func sentence(_ s: DataDashSource?) -> String {
        guard let s else { return "Where these numbers come from is not recorded." }
        switch s.kind {
        case "connector":
            return "Read from \(s.connector) with \(s.tool)" + (s.refresh == "manual" ? ", refreshed when you ask." : ", refreshed each time the dashboard opens.")
        case "file": return "Imported from \(s.file.isEmpty ? "a file" : s.file)."
        case "paste": return "Pasted by hand."
        case "agent": return "Gathered by Vertex" + (s.note.isEmpty ? "." : ": " + s.note)
        default: return "Sample data, not real numbers" + (s.note.isEmpty ? "." : ": " + s.note)
        }
    }
}

/// A calculated column of a dataset: its name and its formula, row by row.
struct DataDashCalc: Equatable {
    var name: String
    var expr: String
}

/// The cells of a dataset's calculated columns, computed by the server (`calcs` of the answer).
struct DataDashCalcCells {
    var columns: [DataDashColumn]
    var rows: [[JSONValue]]
    /// A formula that fails, by column name.
    var errors: [String: String]

    init(_ v: JSONValue) {
        columns = (v["columns"]?.array ?? []).map { c in DataDashColumn(name: c["name"]?.string ?? "", type: c["type"]?.string ?? "number") }
        rows = (v["rows"]?.array ?? []).map { r in r.array ?? [] }
        errors = (v["errors"]?.object ?? [:]).compactMapValues { $0.string }
    }
}

/// The last refresh of a live source (`refreshes` of the answer, by dataset id).
struct DataDashRun: Equatable {
    var ok: Bool
    var at: Date?
    var atText: String
    var rows: Int?
    var changed: Bool
    var code: String
    var message: String
    var connector: String

    init(_ v: JSONValue) {
        ok = v["ok"]?.bool ?? false
        atText = v["at"]?.string ?? ""
        at = Dates.parse(v["at"])
        rows = v["rows"]?.int
        changed = v["changed"]?.bool ?? false
        code = v["code"]?.string ?? ""
        message = v["message"]?.string ?? ""
        connector = v["connector"]?.string ?? ""
    }

    /// The person has not allowed this dashboard to read through the connector yet.
    var needsApproval: Bool { !ok && code == "approval_required" }

    /// "Last refresh 5 min ago: 12 rows, new numbers", or why it failed.
    func words(now: Date = Date()) -> String {
        if ok {
            return "Last refresh \(DataDashFormat.ago(at, now: now)): " + (changed ? "\(rows ?? 0) rows, new numbers" : "no change")
        }
        return "Last refresh failed: " + message
    }
}

/// A widget formula over each group: "Win rate = sum(won) / count()".
struct DataDashMeasure: Equatable {
    var name: String
    var expr: String

    /// The formulas as the edit sheet shows them, one a line.
    static func text(_ list: [DataDashMeasure]) -> String {
        list.map { ($0.name.isEmpty ? "" : $0.name + " = ") + $0.expr }.joined(separator: "\n")
    }

    /// Lines back to formulas (at most four): "Name = formula", or a formula alone.
    static func parse(_ text: String) -> [DataDashMeasure] {
        let lines = text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return lines.prefix(4).map { line in
            let ns = line as NSString
            if let m = namedFormula?.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)), m.numberOfRanges == 3 {
                return DataDashMeasure(name: ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespaces),
                                       expr: ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespaces))
            }
            return DataDashMeasure(name: "", expr: line)
        }
    }

    private static let namedFormula = try? NSRegularExpression(pattern: #"^([A-Za-z][\w %.-]{0,79}?)\s*=(?!=)\s*(.+)$"#)
}

struct DataDashWidget: Identifiable, Equatable {
    var id: String
    var kind: String
    var title: String
    var dataset: String
    var x: String
    var y: [String]
    var agg: String
    var groupBy: String
    var sort: String
    var limit: Int?
    var format: String
    var w: Int
    var h: Int
    var text: String
    /// For a date x: day, week, month, quarter or year ("" groups by the date as written).
    var grain: String
    /// Formulas over each group, in place of y and agg (sum(won) / count()).
    var measures: [DataDashMeasure]
    /// A KPI's goal.
    var target: Double?
    /// A KPI: whether a rise is good (up) or bad (down: costs, churn).
    var good: String
    /// A KPI with a date x: previous (the change from the period before) or none.
    var compare: String
    /// A KPI with a date x: the latest period, not the total.
    var latest: Bool
    /// A bar chart with horizontal bars.
    var horizontal: Bool
    /// A bar or area chart with its series stacked.
    var stacked: Bool
    /// A short caveat shown under the widget.
    var note: String

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? ""
        kind = v["kind"]?.string ?? "bar"
        grain = v["grain"]?.string ?? ""
        measures = (v["measures"]?.array ?? []).compactMap { m in
            if let e = m.string { return DataDashMeasure(name: "", expr: e) }
            guard let e = m["expr"]?.string, !e.isEmpty else { return nil }
            return DataDashMeasure(name: m["name"]?.string ?? "", expr: e)
        }
        target = v["target"]?.double
        good = v["good"]?.string == "down" ? "down" : "up"
        compare = v["compare"]?.string == "none" ? "none" : "previous"
        latest = v["latest"]?.bool ?? false
        horizontal = v["horizontal"]?.bool ?? false
        stacked = v["stacked"]?.bool ?? false
        note = v["note"]?.string ?? ""
        title = v["title"]?.string ?? ""
        dataset = v["dataset"]?.string ?? ""
        x = v["x"]?.string ?? ""
        y = (v["y"]?.array ?? []).compactMap { $0.string }
        agg = v["agg"]?.string ?? "sum"
        groupBy = v["groupBy"]?.string ?? ""
        sort = v["sort"]?.string ?? ""
        limit = v["limit"]?.int
        format = v["format"]?.string ?? "auto"
        w = max(1, min(4, v["w"]?.int ?? 2))
        h = max(1, min(4, v["h"]?.int ?? 2))
        text = v["text"]?.string ?? ""
    }

    /// The fields the editor changes, as an update_widget op.
    func updateOp() -> JSONValue {
        var o: [String: JSONValue] = [
            "op": "update_widget", "widget": .string(id), "kind": .string(kind), "title": .string(title),
            "w": .number(Double(w)), "h": .number(Double(h)),
        ]
        if kind == "text" {
            o["text"] = .string(text)
        } else {
            o["dataset"] = .string(dataset)
            o["x"] = .string(x)
            o["y"] = .array(y.map { JSONValue.string($0) })
            o["agg"] = .string(agg)
            o["groupBy"] = .string(groupBy)
            o["sort"] = .string(sort)
            o["format"] = .string(format)
            if let limit { o["limit"] = .number(Double(limit)) } else { o["limit"] = .null }
            o["grain"] = .string(grain)
            o["measures"] = .array(measures.map { JSONValue.object(["name": .string($0.name), "expr": .string($0.expr)]) })
            o["note"] = .string(note)
            o["horizontal"] = .bool(horizontal)
            o["stacked"] = .bool(stacked)
            if kind == "kpi" {
                if let target { o["target"] = .number(target) } else { o["target"] = .null }
                o["good"] = .string(good)
                o["compare"] = .string(compare)
                o["latest"] = .bool(latest)
            }
        }
        return .object(o)
    }
}

struct DataDashChip: Identifiable {
    var id: String
    var dataset: String
    var column: String
    var values: [String]

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? UUID().uuidString
        dataset = v["dataset"]?.string ?? ""
        column = v["column"]?.string ?? ""
        values = (v["values"]?.array ?? []).compactMap { $0.string }
    }

    var json: JSONValue {
        .object(["dataset": .string(dataset), "column": .string(column), "values": .array(values.map { JSONValue.string($0) })])
    }
}

struct DataDashMessage: Identifiable {
    var id: String
    var author: String
    var name: String
    var text: String
    var at: Date?
}

struct DataDashThread: Identifiable {
    var id: String
    var widgetId: String
    var quote: String
    var resolved: Bool
    var messages: [DataDashMessage]

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? ""
        widgetId = v["blockId"]?.string ?? ""
        quote = v["quote"]?.string ?? ""
        resolved = v["resolved"]?.bool ?? false
        messages = (v["messages"]?.array ?? []).map { m in
            DataDashMessage(id: m["id"]?.string ?? UUID().uuidString, author: m["author"]?.string ?? "person",
                            name: m["name"]?.string ?? "", text: m["text"]?.string ?? "", at: Dates.parse(m["at"]))
        }
    }
}

/// One whole answer of GET /api/artifacts/data (or /data/version).
/// A section of a visual analysis: a title, its text (Markdown) and a widget's chart.
struct DataDashSection: Identifiable {
    var id: String
    var title: String
    var text: String
    /// The charts: an analysis section has a list (`widgets`), a scrollyteller step one (`widget`).
    var widgetIds: [String]
    var widgetId: String { widgetIds.first ?? "" }

    init(_ v: JSONValue, index: Int) {
        id = v["id"]?.string ?? "s\(index)"
        title = v["heading"]?.string ?? v["title"]?.string ?? ""
        text = v["text"]?.string ?? ""
        if let list = v["widgets"]?.array {
            widgetIds = list.compactMap { $0.string }
        } else if let one = v["widget"]?.string ?? v["widgetId"]?.string, !one.isEmpty {
            widgetIds = [one]
        } else {
            widgetIds = []
        }
    }
}

/// A visual short: one chart with its headline and takeaway.
struct DataDashShort {
    var headline: String
    var takeaway: String
    var widgetId: String

    init(_ v: JSONValue) {
        headline = v["headline"]?.string ?? ""
        takeaway = v["takeaway"]?.string ?? ""
        widgetId = v["widget"]?.string ?? v["widgetId"]?.string ?? ""
    }
}

struct DataDashState {
    var info: ArtifactInfo?
    var datasets: [DataDashSet] = []
    var widgets: [DataDashWidget] = []
    var chips: [DataDashChip] = []
    var results: [String: JSONValue] = [:]
    var threads: [DataDashThread] = []
    var stamp: String = ""
    var sessionId: String?
    /// The format the person chose: dashboard, analysis, scrolly or short (nil: not chosen yet).
    var layout: String?
    /// A visual analysis's sections, a scrollyteller's steps (same shape, no title), a short.
    var sections: [DataDashSection] = []
    var steps: [DataDashSection] = []
    var short: DataDashShort?
    /// One sentence under the title on what the numbers say now; may hold live tokens ({{w1}}).
    var summary: String = ""
    /// The last refresh of each live source, by dataset id.
    var refreshes: [String: DataDashRun] = [:]
    /// The cells of each dataset's calculated columns, by dataset id.
    var calcCells: [String: DataDashCalcCells] = [:]

    static let layouts: Set<String> = ["dashboard", "analysis", "scrolly", "short"]

    init() {}

    init(_ v: JSONValue) {
        info = v["artifact"].flatMap { ArtifactInfo($0) }
        let data = v["data"] ?? .null
        datasets = (data["datasets"]?.array ?? []).map { DataDashSet($0) }
        widgets = (data["widgets"]?.array ?? []).map { DataDashWidget($0) }
        chips = (data["filters"]?.array ?? []).map { DataDashChip($0) }
        results = v["results"]?.object ?? [:]
        threads = (v["comments"]?.array ?? []).map { DataDashThread($0) }
        stamp = v["stamp"]?.string ?? ""
        sessionId = v["sessionId"]?.string
        // `format` names the file format ('vx-data'), so the chosen one is read from `view` or
        // `layout`, and from `format` only when it is one of the four.
        let candidates: [String?] = [data["view"]?.string, data["layout"]?.string, data["format"]?.string, v["format"]?.string]
        layout = candidates.compactMap { $0 }.first { DataDashState.layouts.contains($0) }
        sections = (data["sections"]?.array ?? []).enumerated().map { DataDashSection($0.element, index: $0.offset) }
        steps = (data["steps"]?.array ?? []).enumerated().map { DataDashSection($0.element, index: $0.offset) }
        if let sh = data["short"], sh.object != nil { short = DataDashShort(sh) }
        summary = data["summary"]?.string ?? ""
        refreshes = (v["refreshes"]?.object ?? [:]).mapValues { DataDashRun($0) }
        calcCells = (v["calcs"]?.object ?? [:]).mapValues { DataDashCalcCells($0) }
    }

    /// The live (connector) datasets that refresh when the dashboard opens.
    var refreshOnOpen: [DataDashSet] { datasets.filter { $0.source?.refreshesOnOpen ?? false } }

    /// Live datasets whose last refresh failed, with that refresh.
    var failedRuns: [(set: DataDashSet, run: DataDashRun)] {
        datasets.compactMap { d in
            guard d.isLive, let run = refreshes[d.id], !run.ok else { return nil }
            return (set: d, run: run)
        }
    }

    /// Datasets to check: stale, or their last refresh failed (the dot on Sources).
    func sourceProblems(now: Date = Date()) -> Int {
        datasets.filter { d in d.isStale(now: now) || (refreshes[d.id].map { !$0.ok } ?? false) }.count
    }

    /// A dataset's columns then its calculated columns, as widgets read them.
    func columns(of datasetId: String) -> [DataDashColumn] {
        (dataset(datasetId)?.columns ?? []) + (calcCells[datasetId]?.columns ?? [])
    }

    /// The widgets that read a dataset.
    func users(of datasetId: String) -> [DataDashWidget] { widgets.filter { $0.dataset == datasetId } }

    /// Nothing to show yet: no data, no widgets, no story.
    var isBlank: Bool { widgets.isEmpty && sections.isEmpty && steps.isEmpty && short == nil }
    func widget(_ id: String) -> DataDashWidget? { widgets.first { $0.id == id } }

    func dataset(_ id: String) -> DataDashSet? { datasets.first { $0.id == id } }

    /// Distinct values of a column, for a filter chip's menu.
    func values(dataset: String, column: String) -> [String] {
        guard let ds = self.dataset(dataset), let i = ds.columns.firstIndex(where: { $0.name == column }) else { return [] }
        var seen = Set<String>()
        for row in ds.rows where i < row.count {
            let s = DataDashFormat.cell(row[i])
            if !s.isEmpty { seen.insert(s) }
            if seen.count > 200 { break }
        }
        return seen.sorted()
    }
}

enum DataDashFormat {
    /// A cell as text: numbers without a trailing .0, with thousands separators.
    static func cell(_ v: JSONValue, format: String = "auto") -> String {
        switch v {
        case .number(let n): return number(n, format: format)
        case .string(let s): return s
        case .bool(let b): return b ? "true" : "false"
        default: return ""
        }
    }

    static func number(_ n: Double, format: String = "auto") -> String {
        let kind = format.split(separator: ":").first.map(String.init) ?? "auto"
        if kind == "percent" { return String(format: "%.1f%%", n * 100) }
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "en_US")
        if kind == "integer" { f.maximumFractionDigits = 0 }
        else if kind == "decimal" { f.minimumFractionDigits = 2; f.maximumFractionDigits = 2 }
        else { f.maximumFractionDigits = abs(n) < 1 ? 3 : 2 }
        return f.string(from: NSNumber(value: n)) ?? String(n)
    }

    static func compact(_ n: Double) -> String {
        let a = abs(n)
        if a >= 1_000_000_000 { return String(format: "%.1fB", n / 1_000_000_000) }
        if a >= 1_000_000 { return String(format: "%.1fM", n / 1_000_000) }
        if a >= 1_000 { return String(format: "%.1fK", n / 1_000) }
        return number(n)
    }

    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// A period key as people read it (data.js prettyLabel): 2024-03 is Mar 2024 (Mar '24 short),
    /// 2024-03-05 is 5 Mar 2024 (5 Mar short), 2024-Q1 is Q1 2024. Anything else as it is.
    static func pretty(_ label: String, short: Bool = false) -> String {
        let parts = label.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
        guard parts.count >= 2, parts[0].count == 4, Int(parts[0]) != nil else { return label }
        let year = parts[0]
        let yy = "'" + String(year.suffix(2))
        if parts.count == 2, parts[1].count == 2, let m = Int(parts[1]), (1...12).contains(m) {
            return months[m - 1] + " " + (short ? yy : year)
        }
        if parts.count == 2, parts[1].count == 2, parts[1].first == "Q", let q = Int(parts[1].dropFirst()), (1...4).contains(q) {
            return "Q\(q) " + (short ? yy : year)
        }
        if parts.count == 3, parts[1].count == 2, let m = Int(parts[1]), (1...12).contains(m) {
            let rest = parts[2]
            let dayText = String(rest.prefix(2))
            guard dayText.count == 2, let day = Int(dayText) else { return label }
            if rest.count == 2 { return "\(day) " + months[m - 1] + (short ? "" : " " + year) }
            if rest.count == 8, rest.dropFirst(2).first == "T" { return "\(day) " + months[m - 1] + " " + String(rest.suffix(5)) }
        }
        return label
    }

    /// JavaScript's Math.round(x * 10) / 10 as text: 11.7, 12, -3.2.
    static func oneDecimal(_ x: Double) -> String {
        let r = (x * 10 + 0.5).rounded(.down) / 10
        if r == r.rounded() { return String(Int(r)) }
        return String(format: "%.1f", r)
    }

    /// A KPI's change as the web draws it: "\u{25B2} +11.7%" or "\u{25BC} -3.2%".
    static func changeText(_ change: Double) -> String {
        (change >= 0 ? "\u{25B2} +" : "\u{25BC} ") + oneDecimal(change * 100) + "%"
    }

    private static func grouped(_ n: Double, digits: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "en_US")
        f.minimumFractionDigits = digits
        f.maximumFractionDigits = digits
        return f.string(from: NSNumber(value: n)) ?? String(n)
    }

    private static func serverCompact(_ n: Double) -> String {
        let a = abs(n)
        let unit: (Double, String)? = a >= 1e12 ? (1e12, "T") : a >= 1e9 ? (1e9, "B") : a >= 1e6 ? (1e6, "M") : a >= 1e3 ? (1e3, "K") : nil
        guard let unit else { return oneDecimalOrTwo(n) }
        let x = n / unit.0
        return (abs(x) >= 100 ? String(Int((x + 0.5).rounded(.down))) : oneDecimal(x)) + unit.1
    }

    private static func oneDecimalOrTwo(_ n: Double) -> String {
        let r = (n * 100 + 0.5).rounded(.down) / 100
        if r == r.rounded() { return String(Int(r)) }
        var t = String(format: "%.2f", r)
        while t.hasSuffix("0") { t.removeLast() }
        return t
    }

    /// A number as the server writes it (data.js formatNumber): what live tokens show.
    static func server(_ v: Double?, format: String = "auto") -> String {
        guard let v, v.isFinite else { return "-" }
        let bits = format.split(separator: ":", maxSplits: 1).map(String.init)
        let kind = bits.first ?? "auto"
        switch kind {
        case "integer": return grouped((v + 0.5).rounded(.down), digits: 0)
        case "decimal": return grouped(v, digits: 2)
        case "compact": return serverCompact(v)
        case "percent": return oneDecimal(v * 100) + "%"
        case "currency":
            let code = (bits.count > 1 ? bits[1] : "USD").uppercased()
            let symbols = ["USD": "$", "EUR": "\u{20AC}", "GBP": "\u{00A3}", "JPY": "\u{00A5}", "INR": "\u{20B9}", "CHF": "CHF "]
            let sym = symbols[code] ?? code + " "
            let a = abs(v)
            return (v < 0 ? "-" : "") + sym + (a >= 1e6 ? serverCompact(a) : grouped(a, digits: a >= 1000 || a == a.rounded() ? 0 : 2))
        default:
            if abs(v) >= 1e6 { return serverCompact(v) }
            if v == v.rounded() { return grouped(v, digits: 0) }
            var t = grouped(v, digits: abs(v) < 1 ? 3 : 2)
            while t.hasSuffix("0") { t.removeLast() }
            if t.hasSuffix(".") { t.removeLast() }
            return t
        }
    }

    /// A download's file name from a title, as the server makes it: accents dropped, only letters,
    /// digits, spaces and hyphens kept, spaces as hyphens, lower case, at most 60 characters.
    static func fileSlug(_ title: String, fallback: String) -> String {
        let plain = title.decomposedStringWithCompatibilityMapping.unicodeScalars.filter { c in
            c.isASCII && (CharacterSet.alphanumerics.contains(c) || c == "_" || c == " " || c == "-")
        }
        let words = String(String.UnicodeScalarView(plain)).trimmingCharacters(in: .whitespaces)
            .split(whereSeparator: { $0 == " " }).joined(separator: "-").lowercased()
        let slug = String(words.prefix(60))
        return slug.isEmpty ? fallback : slug
    }

    /// How long ago, as the web editor says it: just now, 5 min ago, 3 h ago, 2 d ago, or the date.
    static func ago(_ date: Date?, now: Date = Date()) -> String {
        guard let date else { return "" }
        let s = now.timeIntervalSince(date)
        if s < 60 { return "just now" }
        if s < 3600 { return "\(Int(s / 60)) min ago" }
        if s < 86_400 { return "\(Int(s / 3600)) h ago" }
        if s < 86_400 * 30 { return "\(Int(s / 86_400)) d ago" }
        return date.formatted(date: .abbreviated, time: .omitted)
    }
}

/// Live numbers in prose (data.js liveText): {{w1}} is widget w1's headline number,
/// {{w1.change}} its change, {{w1.top}} its biggest label, so a sentence stays true when the data
/// changes. A token the widget cannot give stays as written.
enum DataDashLive {
    private static let token = try? NSRegularExpression(pattern: #"\{\{\s*([A-Za-z0-9_-]{1,40})(?:\.(value|change|label|target|rows|top|period|vs))?\s*\}\}"#)

    /// The text a token shows, from the widget's result; nil when it cannot give it.
    static func value(_ r: JSONValue?, field: String = "value") -> String? {
        guard let r, r.object != nil, r["error"] == nil else { return nil }
        let pct: (Double) -> String = { v in (v >= 0 ? "+" : "") + DataDashFormat.oneDecimal(v * 100) + "%" }
        if field == "rows" {
            if let total = r["total"]?.double { return DataDashFormat.server(total, format: "integer") }
            if let rows = r["rows"]?.double { return DataDashFormat.server(rows, format: "integer") }
            return nil
        }
        let kind = r["kind"]?.string ?? ""
        if kind == "kpi" {
            switch field {
            case "value": return r["display"]?.string
            case "change": return r["change"]?.double.map(pct)
            case "label": return r["label"]?.string
            case "target": return r["targetDisplay"]?.string
            case "period": return r["period"]?.string.map { DataDashFormat.pretty($0) }
            case "vs": return r["vs"]?.string.map { DataDashFormat.pretty($0) }
            default: return nil
            }
        }
        guard kind != "scatter", let first = r["series"]?.array?.first, let labels = r["labels"]?.array, !labels.isEmpty else { return nil }
        let values = (first["values"]?.array ?? []).map { $0.double }
        var best = -1
        for (i, v) in values.enumerated() {
            guard let v else { continue }
            if best < 0 || v > (values[best] ?? -Double.infinity) { best = i }
        }
        guard best >= 0 else { return nil }
        switch field {
        case "top", "label": return best < labels.count ? DataDashFormat.pretty(labels[best].string ?? "") : nil
        case "value": return DataDashFormat.server(values[best], format: r["format"]?.string ?? "auto")
        case "change":
            guard values.count >= 2, let a = values[values.count - 2], a != 0 else { return nil }
            let b = values[values.count - 1] ?? 0
            return pct((b - a) / abs(a))
        default: return nil
        }
    }

    /// Markdown with each token the results can give replaced by its value, in bold.
    static func fill(_ text: String, results: [String: JSONValue]) -> String {
        guard text.contains("{{"), let regex = token else { return text }
        let ns = text as NSString
        var out = text
        for m in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).reversed() {
            let id = ns.substring(with: m.range(at: 1))
            let field = m.range(at: 2).location == NSNotFound ? "value" : ns.substring(with: m.range(at: 2))
            guard let v = value(results[id], field: field), let range = Range(m.range, in: out) else { continue }
            out.replaceSubrange(range, with: "**" + v + "**")
        }
        return out
    }
}

/// One mark of a chart: a label on x, a series, a value.
struct DataDashPoint: Identifiable {
    var id: Int
    var label: String
    var series: String
    var value: Double
}

struct DataDashXY: Identifiable {
    var id: Int
    var x: Double
    var y: Double
    var series: String
}

/// A widget's chart with Swift Charts: bar, line, area, pie (a donut) and scatter.
struct DataDashChart: View {
    var kind: String
    var result: JSONValue

    /// The x labels as people read them: periods short (Mar '24) when that keeps them apart.
    static func readableLabels(_ raw: [String]) -> [String] {
        let distinct = Set(raw).count
        let short = raw.map { DataDashFormat.pretty($0, short: true) }
        if Set(short).count == distinct { return short }
        let long = raw.map { DataDashFormat.pretty($0) }
        return Set(long).count == distinct ? long : raw
    }

    private var points: [DataDashPoint] {
        let labels = DataDashChart.readableLabels((result["labels"]?.array ?? []).map { $0.string ?? DataDashFormat.cell($0) })
        var out: [DataDashPoint] = []
        var n = 0
        for s in result["series"]?.array ?? [] {
            let name = s["name"]?.string ?? ""
            let values = s["values"]?.array ?? []
            for (i, label) in labels.enumerated() where i < values.count {
                if let v = values[i].double {
                    out.append(DataDashPoint(id: n, label: label, series: name, value: v))
                    n += 1
                }
            }
        }
        return out
    }

    private var xy: [DataDashXY] {
        var out: [DataDashXY] = []
        var n = 0
        for s in result["series"]?.array ?? [] {
            let name = s["name"]?.string ?? ""
            for p in s["points"]?.array ?? [] {
                if let x = p[0]?.double, let y = p[1]?.double {
                    out.append(DataDashXY(id: n, x: x, y: y, series: name))
                    n += 1
                }
            }
        }
        return out
    }

    private var many: Bool { (result["series"]?.array?.count ?? 0) > 1 }
    /// Series stacked (parts of a total), when the widget asks and there is more than one.
    private var stacked: Bool { (result["stacked"]?.bool ?? false) && many }

    var body: some View {
        if kind == "scatter" {
            scatter
        } else if kind == "pie" {
            pie
        } else if kind == "bar" && (result["horizontal"]?.bool ?? false) {
            horizontalBars
        } else {
            series
        }
    }

    /// Horizontal bars: the labels on the left (long names, rankings).
    private var horizontalBars: some View {
        let pts = points
        let multi = many
        let stack = stacked
        return Chart(pts) { p in
            if stack {
                BarMark(x: .value("Value", p.value), y: .value("Label", p.label))
                    .foregroundStyle(by: .value("Series", p.series))
            } else {
                BarMark(x: .value("Value", p.value), y: .value("Label", p.label))
                    .foregroundStyle(by: .value("Series", p.series))
                    .position(by: .value("Series", p.series))
            }
        }
        .chartLegend(multi ? .visible : .hidden)
        .chartXAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel {
                    if let d = value.as(Double.self) { Text(DataDashFormat.compact(d)) }
                }
            }
        }
    }

    private var series: some View {
        let pts = points
        let multi = many
        let stack = stacked
        return Chart(pts) { p in
            if kind == "bar" {
                if stack {
                    BarMark(x: .value("Label", p.label), y: .value("Value", p.value))
                        .foregroundStyle(by: .value("Series", p.series))
                } else {
                    BarMark(x: .value("Label", p.label), y: .value("Value", p.value))
                        .foregroundStyle(by: .value("Series", p.series))
                        .position(by: .value("Series", p.series))
                }
            } else if kind == "area" {
                if stack {
                    AreaMark(x: .value("Label", p.label), y: .value("Value", p.value), stacking: .standard)
                        .foregroundStyle(by: .value("Series", p.series))
                        .opacity(0.6)
                } else {
                    AreaMark(x: .value("Label", p.label), y: .value("Value", p.value), stacking: .unstacked)
                        .foregroundStyle(by: .value("Series", p.series))
                        .opacity(0.35)
                    LineMark(x: .value("Label", p.label), y: .value("Value", p.value))
                        .foregroundStyle(by: .value("Series", p.series))
                }
            } else {
                LineMark(x: .value("Label", p.label), y: .value("Value", p.value))
                    .foregroundStyle(by: .value("Series", p.series))
                PointMark(x: .value("Label", p.label), y: .value("Value", p.value))
                    .foregroundStyle(by: .value("Series", p.series))
                    .symbolSize(18)
            }
        }
        .chartLegend(multi ? .visible : .hidden)
        .chartYAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel {
                    if let d = value.as(Double.self) { Text(DataDashFormat.compact(d)) }
                }
            }
        }
    }

    private var pie: some View {
        let pts = points
        let total = pts.reduce(0.0) { $0 + max(0, $1.value) }
        return HStack(alignment: .center, spacing: 12) {
            Chart(pts) { p in
                SectorMark(angle: .value("Value", max(0, p.value)), innerRadius: .ratio(0.55), angularInset: 1)
                    .foregroundStyle(DataDashChart.color(p.id))
            }
            .overlay {
                Text(DataDashFormat.compact(total)).font(.headline)
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(pts.prefix(8).enumerated()), id: \.offset) { i, p in
                    HStack(spacing: 6) {
                        Circle().fill(DataDashChart.color(i)).frame(width: 8, height: 8)
                        Text(p.label).font(.caption).lineLimit(1)
                        Text(total > 0 ? "\(Int((p.value / total * 100).rounded()))%" : "").font(.caption).foregroundStyle(Theme.tertiary)
                    }
                }
            }
            .frame(maxWidth: 160, alignment: .leading)
        }
    }

    private var scatter: some View {
        let pts = xy
        let multi = many
        return Chart(pts) { p in
            PointMark(x: .value(result["xLabel"]?.string ?? "x", p.x), y: .value(result["yLabel"]?.string ?? "y", p.y))
                .foregroundStyle(by: .value("Series", p.series))
                .opacity(0.75)
        }
        .chartLegend(multi ? .visible : .hidden)
    }

    static let palette: [Color] = [
        Color(red: 0.23, green: 0.44, blue: 0.85), Color(red: 0.88, green: 0.48, blue: 0.18), Color(red: 0.18, green: 0.62, blue: 0.43),
        Color(red: 0.76, green: 0.25, blue: 0.48), Color(red: 0.48, green: 0.35, blue: 0.96), Color(red: 0.79, green: 0.64, blue: 0.15),
        Color(red: 0.23, green: 0.65, blue: 0.73), Color(red: 0.54, green: 0.56, blue: 0.60),
    ]
    static func color(_ i: Int) -> Color { palette[i % palette.count] }
}

/// A KPI tile's body: the number, what it is, the change from the period before (green when
/// good, red when bad), the target with its progress, a small trend.
struct DataDashKPI: View {
    var result: JSONValue
    /// The widget shows its latest period, not the total.
    var latest = false

    /// "Sum of revenue", with the period when it shows one period ("Sum of cost \u{00B7} Apr 2024").
    static func label(_ r: JSONValue, latest: Bool) -> String {
        let base = r["label"]?.string ?? ""
        guard let period = r["period"]?.string, !period.isEmpty, latest || r["change"]?.double == nil else { return base }
        return base + " \u{00B7} " + DataDashFormat.pretty(period)
    }

    /// "Target $12,000 \u{00B7} 90%".
    static func targetLine(_ r: JSONValue) -> String? {
        guard r["target"]?.double != nil else { return nil }
        let shown = r["targetDisplay"]?.string ?? DataDashFormat.server(r["target"]?.double)
        guard let p = r["progress"]?.double else { return "Target " + shown }
        return "Target " + shown + " \u{00B7} \(Int((p * 100 + 0.5).rounded(.down)))%"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(result["display"]?.string ?? "-")
                .font(.system(size: 30, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            Text(DataDashKPI.label(result, latest: latest)).font(.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
            if let change = result["change"]?.double {
                let good = result["good"]?.bool ?? (change >= 0)
                let periods = [result["period"]?.string, result["vs"]?.string].compactMap { $0 }.map { DataDashFormat.pretty($0) }
                (Text(DataDashFormat.changeText(change)).fontWeight(.semibold).foregroundStyle(good ? Theme.success : Theme.danger)
                    + Text(periods.count == 2 ? " " + periods[0] + " vs " + periods[1] : "").foregroundStyle(Theme.tertiary))
                    .font(.caption)
                    .lineLimit(2)
                    .accessibilityLabel((good ? "A good change: " : "A bad change: ") + DataDashFormat.oneDecimal(change * 100) + " percent")
            }
            if let line = DataDashKPI.targetLine(result) {
                Text(line).font(.caption).foregroundStyle(Theme.tertiary)
                let fraction = max(0, min(1, result["progress"]?.double ?? 0))
                let on = result["onTarget"]?.bool ?? false
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.hairline)
                        Capsule().fill(on ? Theme.success : DataDashChart.color(0)).frame(width: geo.size.width * fraction)
                    }
                }
                .frame(height: 5)
                .accessibilityElement()
                .accessibilityLabel("\(Int((fraction * 100).rounded()))% of the target")
            }
            if let spark = result["spark"]?.array, spark.count > 1 {
                let values: [DataDashXY] = spark.enumerated().map { i, v in DataDashXY(id: i, x: Double(i), y: v.double ?? 0, series: "") }
                Chart(values) { p in
                    LineMark(x: .value("i", p.x), y: .value("v", p.y))
                        .foregroundStyle(DataDashChart.color(0))
                }
                .chartXAxis(.hidden)
                .chartYAxis(.hidden)
                .frame(height: 30)
            }
        }
    }
}

/// A table result: tap a header to sort, ten rows a page.
struct DataDashTable: View {
    var result: JSONValue
    var pageSize = 10
    @State private var sortColumn: Int?
    @State private var descending = false
    @State private var page = 0

    private var columns: [DataDashColumn] {
        (result["columns"]?.array ?? []).map { DataDashColumn(name: $0["name"]?.string ?? "", type: $0["type"]?.string ?? "text") }
    }

    private var rows: [[JSONValue]] {
        let all = (result["rows"]?.array ?? []).map { $0.array ?? [] }
        guard let c = sortColumn else { return all }
        let desc = descending
        return all.sorted { a, b in
            let x: JSONValue = c < a.count ? a[c] : .null
            let y: JSONValue = c < b.count ? b[c] : .null
            if let p = x.double, let q = y.double { return desc ? p > q : p < q }
            let s = DataDashFormat.cell(x), t = DataDashFormat.cell(y)
            return desc ? s > t : s < t
        }
    }

    var body: some View {
        let cols = columns
        let all = rows
        let pages = max(1, (all.count + pageSize - 1) / pageSize)
        let p = min(page, pages - 1)
        let shown = Array(all.dropFirst(p * pageSize).prefix(pageSize))
        let format = result["format"]?.string ?? "auto"
        VStack(alignment: .leading, spacing: 4) {
            ScrollView(.horizontal) {
                Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
                    GridRow {
                        ForEach(Array(cols.enumerated()), id: \.offset) { i, c in
                            Button {
                                if sortColumn == i { if descending { sortColumn = nil; descending = false } else { descending = true } } else { sortColumn = i; descending = false }
                            } label: {
                                Text(c.name + (sortColumn == i ? (descending ? " \u{25BE}" : " \u{25B4}") : ""))
                                    .font(.caption.weight(.semibold))
                                    .lineLimit(1)
                            }
                            .buttonStyle(.plain)
                            .gridColumnAlignment(c.type == "number" ? .trailing : .leading)
                        }
                    }
                    Divider()
                    ForEach(Array(shown.enumerated()), id: \.offset) { _, row in
                        GridRow {
                            ForEach(Array(cols.enumerated()), id: \.offset) { i, c in
                                Text(i < row.count ? DataDashFormat.cell(row[i], format: c.type == "number" && i > 0 ? format : "auto") : "")
                                    .font(.caption)
                                    .monospacedDigit()
                                    .lineLimit(1)
                            }
                        }
                    }
                }
                .padding(.vertical, 2)
            }
            if pages > 1 || (result["total"]?.int ?? 0) > all.count {
                HStack(spacing: 8) {
                    Spacer()
                    Text("\(p * pageSize + 1)-\(min(all.count, p * pageSize + pageSize)) of \(result["total"]?.int ?? all.count)")
                        .font(.caption2).foregroundStyle(Theme.tertiary)
                    Button { page = max(0, p - 1) } label: { Image(systemName: "chevron.left") }.disabled(p == 0)
                    Button { page = min(pages - 1, p + 1) } label: { Image(systemName: "chevron.right") }.disabled(p >= pages - 1)
                }
                .buttonStyle(.borderless)
                .font(.caption)
            }
        }
    }
}

/// A text widget: its Markdown subset, line by line (headings, bullets, inline marks).
struct DataDashText: View {
    var text: String
    /// The size of its paragraphs and bullets (the summary under the title is larger).
    var size: Font = .subheadline

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(text.components(separatedBy: "\n").enumerated()), id: \.offset) { _, raw in
                line(raw.trimmingCharacters(in: .whitespaces))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func line(_ s: String) -> some View {
        if s.isEmpty {
            Color.clear.frame(height: 2)
        } else if s.hasPrefix("#") {
            let head = s.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)
            Text(inline(head)).font(s.hasPrefix("###") ? .subheadline.weight(.semibold) : .headline)
        } else if s.hasPrefix("- ") || s.hasPrefix("* ") {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("\u{2022}")
                Text(inline(String(s.dropFirst(2))))
            }
            .font(size)
        } else {
            Text(inline(s)).font(size)
        }
    }

    private func inline(_ s: String) -> AttributedString { DataDashText.attributed(s) }

    /// One line of inline Markdown (bold, italic, code, links) as styled text.
    static func attributed(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}
