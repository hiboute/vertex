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

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? ""
        name = v["name"]?.string ?? "Dataset"
        columns = (v["columns"]?.array ?? []).map { c in DataDashColumn(name: c["name"]?.string ?? "", type: c["type"]?.string ?? "text") }
        rows = (v["rows"]?.array ?? []).map { r in r.array ?? [] }
    }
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

    init(_ v: JSONValue) {
        id = v["id"]?.string ?? ""
        kind = v["kind"]?.string ?? "bar"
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
    }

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

    private var points: [DataDashPoint] {
        let labels = (result["labels"]?.array ?? []).map { $0.string ?? "" }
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

    var body: some View {
        if kind == "scatter" {
            scatter
        } else if kind == "pie" {
            pie
        } else {
            series
        }
    }

    private var series: some View {
        let pts = points
        let multi = many
        return Chart(pts) { p in
            if kind == "bar" {
                BarMark(x: .value("Label", p.label), y: .value("Value", p.value))
                    .foregroundStyle(by: .value("Series", p.series))
                    .position(by: .value("Series", p.series))
            } else if kind == "area" {
                AreaMark(x: .value("Label", p.label), y: .value("Value", p.value))
                    .foregroundStyle(by: .value("Series", p.series))
                    .opacity(0.35)
                LineMark(x: .value("Label", p.label), y: .value("Value", p.value))
                    .foregroundStyle(by: .value("Series", p.series))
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

/// A KPI tile's body: the number, what it is, the change, a small trend.
struct DataDashKPI: View {
    var result: JSONValue

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(result["display"]?.string ?? "-")
                .font(.system(size: 30, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            HStack(spacing: 6) {
                Text(result["label"]?.string ?? "").font(.caption).foregroundStyle(Theme.tertiary)
                if let change = result["change"]?.double {
                    Text(String(format: "%@%.1f%%", change >= 0 ? "+" : "", change * 100))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(change >= 0 ? Theme.success : Theme.danger)
                }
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
            .font(.subheadline)
        } else {
            Text(inline(s)).font(.subheadline)
        }
    }

    private func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}
