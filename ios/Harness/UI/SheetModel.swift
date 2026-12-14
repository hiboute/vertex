import SwiftUI

// The parts of a Vertex sheet that Artifacts 1.1.0 added (artifacts/kinds/sheet.js), read into
// models, and the editor logic the web's sheet.client.js has, kept here so it can be tested:
// charts, conditional formats, frozen panes and gridlines, the walkthrough, "How is this
// computed?", function help while a formula is typed, the filter and sorting. Every field is
// optional on the wire, so an older plugin still reads.

/// The look a conditional format gives a cell (`x` of a computed cell, `s` of a rule).
struct SheetLook: Equatable {
    var f: String?
    var c: String?
    var b = false
    var i = false
    var s = false

    init(f: String? = nil, c: String? = nil, b: Bool = false, i: Bool = false, s: Bool = false) {
        self.f = f; self.c = c; self.b = b; self.i = i; self.s = s
    }

    init?(_ j: JSONValue?) {
        guard let j, j.object != nil else { return nil }
        f = j["f"]?.string
        c = j["c"]?.string
        b = j["b"]?.bool ?? false
        i = j["i"]?.bool ?? false
        s = j["s"]?.bool ?? false
    }

    var json: JSONValue {
        var o: [String: JSONValue] = [:]
        if let f { o["f"] = .string(f) }
        if let c { o["c"] = .string(c) }
        if b { o["b"] = .bool(true) }
        if i { o["i"] = .bool(true) }
        if s { o["s"] = .bool(true) }
        return .object(o)
    }
}

/// A chart on a tab: a range drawn by the server as SVG (`GET api/artifacts/sheet/chart`), placed
/// with its top-left corner at a cell, `w` by `h` points.
struct SheetChartModel: Identifiable, Equatable {
    var id: String
    var type: String
    var range: String
    var title: String
    var at: String
    var w: Double
    var h: Double

    init(id: String, type: String, range: String, title: String = "", at: String, w: Double = 480, h: Double = 300) {
        self.id = id; self.type = type; self.range = range; self.title = title; self.at = at; self.w = w; self.h = h
    }

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string, let range = j["range"]?.string else { return nil }
        self.id = id
        self.range = range
        type = j["type"]?.string ?? "bar"
        title = j["title"]?.string ?? ""
        at = j["at"]?.string ?? "A1"
        w = j["w"]?.double ?? 480
        h = j["h"]?.double ?? 300
    }

    /// The chart's label in a menu: its title, or its kind and range.
    var label: String {
        if !title.isEmpty { return title }
        let kind = SheetFormat.chartTypes.first(where: { $0.0 == type })?.1 ?? "Chart"
        return "\(kind) of \(range)"
    }
}

/// A conditional format rule of a tab (`cf`).
struct SheetRuleModel: Identifiable, Equatable {
    var id: String
    var range: String
    var type: String
    var value: String?
    var value2: String?
    var formula: String?
    var count: Int?
    var colors: [String] = []
    var look: SheetLook?

    init(id: String, range: String, type: String, value: String? = nil, value2: String? = nil, formula: String? = nil,
         count: Int? = nil, colors: [String] = [], look: SheetLook? = nil) {
        self.id = id; self.range = range; self.type = type; self.value = value; self.value2 = value2
        self.formula = formula; self.count = count; self.colors = colors; self.look = look
    }

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string, let range = j["range"]?.string, let type = j["type"]?.string else { return nil }
        self.id = id
        self.range = range
        self.type = type
        value = j["value"]?.string
        value2 = j["value2"]?.string
        formula = j["formula"]?.string
        count = j["count"]?.int
        colors = (j["colors"]?.array ?? []).compactMap(\.string)
        look = SheetLook(j["s"])
    }

    /// The rule as the `add_rule` op sends it.
    var json: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "range": .string(range), "type": .string(type)]
        if let value { o["value"] = .string(value) }
        if let value2 { o["value2"] = .string(value2) }
        if let formula { o["formula"] = .string(formula) }
        if let count { o["count"] = .number(Double(count)) }
        if !colors.isEmpty { o["colors"] = .array(colors.map(JSONValue.string)) }
        if let look { o["s"] = look.json }
        return .object(o)
    }

    /// "D2:D31: greater than 500", as the web's rule list.
    var summary: String {
        let name = (SheetFormat.ruleTypes.first(where: { $0.0 == type })?.1 ?? type).lowercased()
        var what = ""
        switch type {
        case "between", "not_between": what = " \(value ?? "") and \(value2 ?? "")"
        case "formula": what = " \(formula ?? "")"
        case "top", "bottom": what = " \(count ?? 3)"
        default: if let value { what = " \(value)" }
        }
        return "\(range): \(name)\(what)"
    }

    /// The colour of the rule's swatch: its fill, or the colour scale's high end.
    var swatch: String? { type == "scale" ? colors.last : look?.f }
}

/// One stop of the agent's walkthrough: a range of a tab (by id) and a sentence.
struct SheetGuideStop: Equatable {
    var tab: String
    var range: String
    var say: String
}

/// The newest walkthrough the agent sent (`guide` of `GET api/artifacts/sheet`).
struct SheetGuide: Equatable {
    var seq: Int
    var at: Date?
    var stops: [SheetGuideStop]

    init(seq: Int, at: Date? = nil, stops: [SheetGuideStop]) {
        self.seq = seq; self.at = at; self.stops = stops
    }

    init?(_ j: JSONValue?) {
        guard let j, let seq = j["seq"]?.int, seq > 0 else { return nil }
        self.seq = seq
        at = j["at"]?.string.flatMap { SheetFormat.isoDate($0) }
        stops = (j["stops"]?.array ?? []).compactMap { (s: JSONValue) -> SheetGuideStop? in
            guard let tab = s["tab"]?.string, let range = s["range"]?.string else { return nil }
            return SheetGuideStop(tab: tab, range: range, say: s["say"]?.string ?? "")
        }
        if stops.isEmpty { return nil }
    }

    /// Whether a walkthrough first seen when the editor opens is still news (the web's rule: one
    /// older than ten minutes is not shown again).
    func isFresh(now: Date = .now) -> Bool {
        guard let at else { return true }
        return now.timeIntervalSince(at) <= 600
    }
}

/// A function of the formula engine and its line of help (`GET api/artifacts/sheet/functions`).
struct SheetFunction: Identifiable, Equatable, Hashable {
    var name: String
    var help: String
    var id: String { name }
}

/// A cell a formula reads, or a range, in "How is this computed?".
struct SheetExplainRef: Identifiable, Equatable {
    var id: Int
    var ref: String
    var tab: String?
    var cell: String?
    var range: String?
    var label: String
    var shown: String
    var formula: String?
    var missing: Bool
    var cells: Int
    var numbers: Int
    var total: String?

    init(index: Int, _ j: JSONValue) {
        id = index
        ref = j["ref"]?.string ?? ""
        tab = j["tab"]?.string
        cell = j["cell"]?.string
        range = j["range"]?.string
        label = j["label"]?.string ?? ""
        shown = j["shown"]?.string ?? ""
        formula = j["formula"]?.string
        missing = j["missing"]?.bool ?? false
        cells = j["cells"]?.int ?? 0
        numbers = j["numbers"]?.int ?? 0
        if let t = j["total"]?.string { total = t } else if let n = j["total"]?.double { total = SheetFormat.plainNumber(n) } else { total = nil }
    }

    /// The line under the reference, as the web's panel says it.
    var detail: String {
        if missing { return "A tab that is not there." }
        if range != nil {
            return "\(cells) cells, \(numbers) number\(numbers == 1 ? "" : "s")" + (total.map { ", adding up to \($0)" } ?? "")
        }
        return (shown.isEmpty ? "(empty)" : shown) + (formula.map { ", from \($0)" } ?? ", typed in")
    }
}

/// How a cell's figure comes about (`GET api/artifacts/sheet/explain`).
struct SheetExplain: Equatable {
    var tab: String
    var cell: String
    var raw: String
    var shown: String
    /// formula, input or empty.
    var kind: String
    var label: String
    var refs: [SheetExplainRef]
    var functions: [SheetFunction]
    var errorCode: String?
    var errorWhy: String?
    var errorSource: String?

    init?(_ j: JSONValue) {
        guard let cell = j["cell"]?.string else { return nil }
        self.cell = cell
        tab = j["tab"]?.string ?? ""
        let input = j["raw"]?.string ?? ""
        raw = input
        shown = j["shown"]?.string ?? ""
        kind = j["kind"]?.string ?? (input.isEmpty ? "empty" : input.hasPrefix("=") ? "formula" : "input")
        label = j["label"]?.string ?? ""
        refs = (j["refs"]?.array ?? []).enumerated().map { SheetExplainRef(index: $0.offset, $0.element) }
        functions = (j["functions"]?.array ?? []).compactMap { f in f["name"]?.string.map { SheetFunction(name: $0, help: f["help"]?.string ?? "") } }
        errorCode = j["error"]?["code"]?.string
        errorWhy = j["error"]?["why"]?.string
        errorSource = j["error"]?["src"]?.string
    }
}

/// A rectangle of cells, ordered (c1 <= c2, r1 <= r2).
struct SheetBox: Equatable {
    var c1: Int
    var r1: Int
    var c2: Int
    var r2: Int

    init(_ a: (Int, Int), _ b: (Int, Int)) {
        c1 = min(a.0, b.0); c2 = max(a.0, b.0)
        r1 = min(a.1, b.1); r2 = max(a.1, b.1)
    }

    /// "B2:C9" or one cell ("B2"); nil when it is not a range.
    static func parse(_ text: String) -> SheetBox? {
        let parts = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces).split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 1 || parts.count == 2, let a = SheetFormat.parse(parts[0]) else { return nil }
        let second: (Int, Int)? = parts.count == 2 ? SheetFormat.parse(parts[1]) : a
        guard let b = second else { return nil }
        return SheetBox(a, b)
    }

    var isSingle: Bool { c1 == c2 && r1 == r2 }
    var rowCount: Int { r2 - r1 + 1 }
    var colCount: Int { c2 - c1 + 1 }
    var text: String { isSingle ? SheetFormat.addr(c1, r1) : SheetFormat.addr(c1, r1) + ":" + SheetFormat.addr(c2, r2) }

    func contains(_ c: Int, _ r: Int) -> Bool { c >= c1 && c <= c2 && r >= r1 && r <= r2 }

    /// The addresses of the box, at most `limit` of them.
    func keys(limit: Int = 2000) -> [String] {
        var out: [String] = []
        for r in r1...r2 {
            for c in c1...c2 {
                if out.count >= limit { return out }
                out.append(SheetFormat.addr(c, r))
            }
        }
        return out
    }
}

/// A filter by a column's values: rows under the header row whose shown value is in `hide` are
/// hidden, for this person only (the web's filter is not saved either).
struct SheetFilter: Equatable {
    var tab: String
    var col: Int
    var head: Int
    var hide: Set<String>
}

/// What the formula bar offers while a formula is typed: the functions whose name starts with the
/// word being typed, or the help of the function the cursor is in.
struct SheetFormulaHint: Equatable {
    var word: String
    var matches: [SheetFunction]
    var inside: SheetFunction?
}

extension SheetFormat {
    static let chartTypes: [(String, String)] = [("bar", "Column chart"), ("hbar", "Bar chart"), ("stacked", "Stacked columns"), ("line", "Line chart"),
                                                 ("area", "Area chart"), ("scatter", "Scatter chart"), ("pie", "Pie chart"), ("donut", "Donut chart")]
    static let ruleTypes: [(String, String)] = [("gt", "Greater than"), ("gte", "Greater than or equal to"), ("lt", "Less than"), ("lte", "Less than or equal to"),
                                                ("eq", "Equal to"), ("ne", "Not equal to"), ("between", "Between"), ("not_between", "Not between"),
                                                ("contains", "Text contains"), ("not_contains", "Text does not contain"), ("empty", "Is empty"),
                                                ("not_empty", "Is not empty"), ("error", "Shows an error"), ("top", "Top values"), ("bottom", "Bottom values"),
                                                ("duplicate", "Duplicate values"), ("formula", "Custom formula is"), ("scale", "Colour scale")]
    /// The rule types that test against a value (between and not_between take two).
    static let valueRules: Set<String> = ["gt", "gte", "lt", "lte", "eq", "ne", "between", "not_between", "contains", "not_contains"]
    /// The looks a rule gives: fill, text colour, name (the web's six).
    static let ruleLooks: [(String, String, String)] = [("#fde2e1", "#9b1c1c", "Red"), ("#fff3a3", "#7a5c00", "Yellow"), ("#d9f2df", "#1e5631", "Green"),
                                                        ("#d6eaff", "#1d4e89", "Blue"), ("#e9e2ff", "#4b2a8a", "Purple"), ("#f2f1ee", "#1f1f1f", "Grey")]
    /// Colour scales: low (and middle) to high, with a name.
    static let ruleScales: [([String], String)] = [(["#ffffff", "#57bb8a"], "White to green"), (["#ffffff", "#e67c73"], "White to red"),
                                                   (["#e67c73", "#ffffff", "#57bb8a"], "Red, white, green"), (["#57bb8a", "#ffffff", "#e67c73"], "Green, white, red")]
    /// Excel number patterns the web's number menu offers (`n: "custom"`, `p`).
    static let patterns: [(String, String)] = [("#,##0", "Whole number 1,235"), ("#,##0.0", "One decimal 1,234.6"), ("0.0%", "Percent 10.1%"),
                                               ("#,##0;(#,##0)", "Accounting (1,235)"), ("#,##0.0,\"K\"", "Thousands 1.2K"), ("#,##0.0,,\"M\"", "Millions 1.2M"),
                                               ("#,##0.00 \"\u{20ac}\"", "Euro 1,234.56 \u{20ac}"), ("d mmm yyyy", "Date 31 Dec 2026"), ("mmm yyyy", "Month Dec 2026"),
                                               ("yyyy-mm-dd hh:mm", "Date and time")]
    /// A dropdown option's pill colour, by its place in the option list (the web's SHEET_PILLS).
    static let pills: [(UInt32, Double)] = [(0x2a62d1, 0.14), (0x1e8449, 0.16), (0xd35400, 0.16), (0x7d3c98, 0.15), (0xb7950b, 0.2), (0xc0392b, 0.14), (0x16a085, 0.16), (0x808080, 0.18)]

    /// The pill colour of a dropdown cell's value: by the value's place in the options (the first
    /// colour when it is not one of them).
    static func pillIndex(_ value: String, options: [String]) -> Int {
        max(0, options.firstIndex(of: value) ?? 0) % pills.count
    }

    static func pillColor(_ value: String, options: [String]) -> Color {
        let p = pills[pillIndex(value, options: options)]
        return Color(hex: p.0).opacity(p.1)
    }

    /// Text on a filled cell with no colour of its own: dark on a light fill, white on a dark one.
    static func inkOn(_ fill: String?) -> Color? {
        guard let fill, fill.hasPrefix("#"), fill.count == 7, let n = UInt32(fill.dropFirst(), radix: 16) else { return nil }
        let r = Double((n >> 16) & 0xff), g = Double((n >> 8) & 0xff), b = Double(n & 0xff)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? Color(hex: 0x1f1f1f) : Color(hex: 0xffffff)
    }

    /// The tab's frozen rows and columns, gridlines, charts and conditional formats.
    static func readExtras(_ t: JSONValue, into tab: inout SheetTabModel) {
        tab.freezeRows = max(0, t["freeze"]?["rows"]?.int ?? 0)
        tab.freezeCols = max(0, t["freeze"]?["cols"]?.int ?? 0)
        tab.grid = t["grid"]?.bool ?? true
        tab.charts = (t["charts"]?.array ?? []).compactMap(SheetChartModel.init)
        tab.rules = (t["cf"]?.array ?? []).compactMap(SheetRuleModel.init)
    }

    /// The rows a filter hides (the header row and the frozen rows always show).
    static func hiddenRows(_ filter: SheetFilter?, tab: SheetTabModel, shown: [String: SheetShown]) -> Set<Int> {
        guard let filter, filter.tab == tab.id, !filter.hide.isEmpty else { return [] }
        var out = Set<Int>()
        let start = max(filter.head + 1, tab.freezeRows)
        guard start < tab.rows else { return [] }
        for r in start..<tab.rows where filter.hide.contains(shown[addr(filter.col, r)]?.t ?? "") { out.insert(r) }
        return out
    }

    /// The values of a column under its header row, with how many rows show each, sorted (empty last).
    static func filterValues(col: Int, head: Int, tab: SheetTabModel, shown: [String: SheetShown]) -> [(String, Int)] {
        var counts: [String: Int] = [:]
        var r = head + 1
        while r < tab.rows && counts.count < 300 {
            counts[shown[addr(col, r)]?.t ?? "", default: 0] += 1
            r += 1
        }
        return counts.sorted { a, b in
            if a.key.isEmpty != b.key.isEmpty { return b.key.isEmpty }
            return a.key.localizedStandardCompare(b.key) == .orderedAscending
        }.map { ($0.key, $0.value) }
    }

    /// The header row a new filter reads under: the last frozen row, else the first.
    static func filterHead(_ tab: SheetTabModel) -> Int { max(0, tab.freezeRows - 1) }

    /// What a sort covers, as the web's: the selection, or the whole table when one row of it is
    /// selected; a text first row (or a frozen one) stays as the header.
    static func sortPlan(tab: SheetTabModel, shown: [String: SheetShown], box: SheetBox, col: Int) -> (range: String, header: Bool) {
        var range = box
        if box.r1 == box.r2 {
            var lastC = 0, lastR = 0
            for (key, cell) in tab.cells where !cell.v.isEmpty {
                if let p = parse(key) { lastC = max(lastC, p.0); lastR = max(lastR, p.1) }
            }
            range = SheetBox((0, 0), (max(lastC, box.c1), lastR))
        }
        var header = tab.freezeRows > range.r1
        if !header && range.r2 > range.r1 {
            let first = (range.c1...range.c2).map { shown[addr($0, range.r1)] }
            header = first.contains(where: { !($0?.t ?? "").isEmpty })
                && first.allSatisfy { ($0?.t ?? "").isEmpty || $0?.k == "s" }
                && shown[addr(col, range.r1 + 1)]?.k == "n"
        }
        return (range.text, header)
    }

    /// The function help for a formula being typed (the web's hint under the formula bar).
    static func formulaHint(_ text: String, functions: [SheetFunction]) -> SheetFormulaHint? {
        guard text.hasPrefix("="), !functions.isEmpty else { return nil }
        let chars = Array(text)
        var start = chars.count
        while start > 0, chars[start - 1].isLetter || chars[start - 1].isNumber || chars[start - 1] == "." { start -= 1 }
        // A name starts with a letter.
        while start < chars.count, !chars[start].isLetter { start += 1 }
        let word = String(chars[start...])
        let isAddress = parse(word) != nil
        let matches = !word.isEmpty && !isAddress ? Array(functions.filter { $0.name.hasPrefix(word.uppercased()) }.prefix(6)) : []
        var inside: SheetFunction?
        var depth = 0
        var i = chars.count - 1
        while i >= 0 {
            let ch = chars[i]
            if ch == ")" { depth += 1 } else if ch == "(" {
                if depth > 0 { depth -= 1 } else {
                    var s = i
                    while s > 0, chars[s - 1].isLetter || chars[s - 1].isNumber || chars[s - 1] == "." { s -= 1 }
                    let name = String(chars[s..<i]).uppercased()
                    inside = functions.first(where: { $0.name == name })
                    break
                }
            }
            i -= 1
        }
        if !matches.isEmpty && !(matches.count == 1 && matches[0].name == word.uppercased()) {
            return SheetFormulaHint(word: word, matches: matches, inside: nil)
        }
        if let inside { return SheetFormulaHint(word: word, matches: [], inside: inside) }
        return nil
    }

    /// The formula with the word being typed replaced by a function name and its "(".
    static func pickFunction(_ text: String, word: String, name: String) -> String {
        String(text.dropLast(word.count)) + name + "("
    }

    /// The top-left corner of a cell in the grid's content, in points: past the row-number column
    /// and the header row, counting only the rows that show.
    static func origin(of at: String, widths: [String: Double], headW: Double, rowH: Double, hidden: Set<Int>) -> CGPoint {
        guard let p = parse(at) else { return .zero }
        var x = headW
        for c in 0..<p.0 { x += widths[colName(c)] ?? 100 }
        let before = hidden.isEmpty ? p.1 : p.1 - hidden.filter { $0 < p.1 }.count
        return CGPoint(x: x, y: rowH * Double(1 + before))
    }

    static func isoDate(_ text: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: text) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: text)
    }

    static func plainNumber(_ n: Double) -> String {
        n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
    }

    /// A title as a file name, as the server names its download ("Spreadsheet" when nothing is left).
    static func exportName(_ title: String) -> String {
        let bad = CharacterSet(charactersIn: "\\/:*?\"<>|").union(.controlCharacters)
        let cleaned = String(title.unicodeScalars.map { bad.contains($0) ? " " : Character($0) })
        let out = cleaned.trimmingCharacters(in: .whitespaces)
        return out.isEmpty ? "Spreadsheet" : String(out.prefix(120))
    }

    /// A random id for a chart or a rule ("c1a2b3c"), as the web makes them.
    static func newId(_ prefix: String) -> String {
        prefix + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(6)).lowercased()
    }
}
