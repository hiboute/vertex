import SwiftUI

// The Whiteboard format (artifacts/kinds/whiteboard.js) on iPhone, iPad and Mac: items read from
// and written back to JSON, pages, the palette (names or any #rrggbb), the shapes, tables, and the
// geometry the server uses for arrows (straight, right angles or curves, ends on a named side).

/// One end of an arrow: an item it holds on to, or a point of the board.
enum WBEnd: Equatable {
    case item(String)
    case point(CGPoint)

    init?(_ v: JSONValue?) {
        guard let v else { return nil }
        if let s = v.string { self = .item(s); return }
        if let x = v["x"]?.double, let y = v["y"]?.double { self = .point(CGPoint(x: x, y: y)); return }
        return nil
    }

    var json: JSONValue {
        switch self {
        case .item(let id): return .string(id)
        case .point(let p): return .object(["x": .number(WBGeometry.round(p.x)), "y": .number(WBGeometry.round(p.y))])
        }
    }

    var itemId: String? {
        if case .item(let id) = self { return id }
        return nil
    }
}

/// One item of a board. Fields this app does not know are kept in `raw` and written back as read.
struct WBItem: Identifiable, Equatable {
    var id: String
    var kind: String
    var x: Double = 0
    var y: Double = 0
    var w: Double = 200
    var h: Double = 200
    var rot: Double = 0
    var text: String = ""
    var color: String = "yellow"
    var stroke: Double = 2
    /// The font size, when the item sets one (a text always does).
    var size: Double?
    var points: [CGPoint] = []
    var from: WBEnd?
    var to: WBEnd?
    var src: String = ""
    var z: Double = 0
    /// A rect's outline: rounded, pill, hexagon, parallelogram, triangle, cylinder, document, cloud.
    var shape: String?
    var hollow = false
    /// left, center or right.
    var align: String?
    /// An arrow: straight (nil), elbow or curve.
    var route: String?
    /// An arrow's heads: end (nil), start, both or none.
    var head: String?
    var dash = false
    var fromSide: String?
    var toSide: String?
    /// A table: the cells row by row (row 0 is the header), each column's width, cell colours by "row,col".
    var rows: [[String]] = []
    var cols: [Double] = []
    var fills: [String: String] = [:]
    /// An embed: its small page and what it keeps.
    var html: String = ""
    var state: JSONValue?
    var votes: [String] = []
    var locked = false
    /// The page it is on (nil: the first page).
    var page: String?
    /// The item as read from the board.
    var raw: [String: JSONValue] = [:]

    init(id: String, kind: String) {
        self.id = id
        self.kind = kind
        self.color = WBPalette.defaultColor(kind)
        let s = WBPalette.defaultSize(kind)
        self.w = s.width
        self.h = s.height
        self.stroke = kind == "pen" ? 3 : 2
        if kind == "text" { size = 20 }
        if kind == "table" {
            rows = [["Column 1", "Column 2", "Column 3"], ["", "", ""], ["", "", ""]]
            cols = [140, 140, 140]
            WBTable.fit(&self)
        }
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, let kind = v["kind"]?.string else { return nil }
        self.id = id
        self.kind = kind
        raw = v.object ?? [:]
        x = v["x"]?.double ?? 0
        y = v["y"]?.double ?? 0
        w = v["w"]?.double ?? 1
        h = v["h"]?.double ?? 1
        rot = v["rot"]?.double ?? 0
        text = v["text"]?.string ?? ""
        color = v["color"]?.string ?? WBPalette.defaultColor(kind)
        stroke = v["stroke"]?.double ?? 2
        size = v["size"]?.double
        src = v["src"]?.string ?? ""
        z = v["z"]?.double ?? 0
        from = WBEnd(v["from"])
        to = WBEnd(v["to"])
        var pts: [CGPoint] = []
        for p in v["points"]?.array ?? [] {
            if let px = p[0]?.double, let py = p[1]?.double { pts.append(CGPoint(x: px, y: py)) }
        }
        points = pts
        shape = v["shape"]?.string
        hollow = v["hollow"]?.bool ?? false
        align = v["align"]?.string
        route = v["route"]?.string
        head = v["head"]?.string
        dash = v["dash"]?.bool ?? false
        fromSide = v["fromSide"]?.string
        toSide = v["toSide"]?.string
        rows = (v["rows"]?.array ?? []).map { r in (r.array ?? []).map { $0.string ?? "" } }
        cols = (v["cols"]?.array ?? []).compactMap { $0.double }
        var f: [String: String] = [:]
        for (k, c) in v["fills"]?.object ?? [:] { if let s = c.string { f[k] = s } }
        fills = f
        html = v["html"]?.string ?? ""
        if let s = v["state"], !s.isNull { state = s }
        votes = (v["votes"]?.array ?? []).compactMap { $0.string }
        locked = v["locked"]?.bool ?? false
        page = v["page"]?.string
        if kind == "table" {
            if rows.isEmpty { rows = [["", ""], ["", ""]] }
            let n = rows.map { $0.count }.max() ?? 1
            rows = rows.map { $0 + Array(repeating: "", count: max(0, n - $0.count)) }
            if cols.count < n { cols += Array(repeating: 140, count: n - cols.count) }
        }
    }

    /// The keys this app writes itself; the rest of `raw` goes back as it came.
    static let ownKeys: [String] = ["x", "y", "w", "h", "rot", "stroke", "size", "points", "src", "from", "to", "shape", "hollow",
                                    "align", "route", "head", "dash", "fromSide", "toSide", "rows", "cols", "fills", "html",
                                    "state", "votes", "locked", "page"]

    var json: JSONValue {
        var o = raw
        for k in Self.ownKeys { o[k] = nil }
        o["id"] = .string(id)
        o["kind"] = .string(kind)
        o["text"] = .string(text)
        o["color"] = .string(color)
        o["z"] = .number(z)
        if kind == "arrow" {
            o["from"] = (from ?? .point(.zero)).json
            o["to"] = (to ?? .point(CGPoint(x: 120, y: 0))).json
            if let route, route != "straight" { o["route"] = .string(route) }
            if let head, head != "end" { o["head"] = .string(head) }
            if dash { o["dash"] = .bool(true) }
            if let fromSide { o["fromSide"] = .string(fromSide) }
            if let toSide { o["toSide"] = .string(toSide) }
        } else {
            o["x"] = .number(WBGeometry.round(x))
            o["y"] = .number(WBGeometry.round(y))
            o["w"] = .number(WBGeometry.round(w))
            o["h"] = .number(WBGeometry.round(h))
            if rot != 0 { o["rot"] = .number(rot) }
        }
        if ["rect", "ellipse", "diamond", "arrow", "line", "pen", "frame"].contains(kind) { o["stroke"] = .number(stroke) }
        if let size { o["size"] = .number(size) }
        if kind == "pen" || kind == "line" {
            o["points"] = .array(points.map { p in JSONValue.array([.number(WBGeometry.round(p.x)), .number(WBGeometry.round(p.y))]) })
        }
        if kind == "image" { o["src"] = .string(src) }
        if kind == "rect", let shape, shape != "rect" { o["shape"] = .string(shape) }
        if hollow && ["rect", "ellipse", "diamond"].contains(kind) { o["hollow"] = .bool(true) }
        if let align { o["align"] = .string(align) }
        if kind == "table" {
            o["rows"] = .array(rows.map { r in JSONValue.array(r.map { JSONValue.string($0) }) })
            o["cols"] = .array(cols.map { JSONValue.number($0) })
            if !fills.isEmpty { o["fills"] = .object(fills.mapValues { JSONValue.string($0) }) }
        }
        if kind == "embed" {
            o["html"] = .string(html)
            if let state { o["state"] = state }
        }
        if !votes.isEmpty { o["votes"] = .array(votes.map { JSONValue.string($0) }) }
        if locked { o["locked"] = .bool(true) }
        if let page { o["page"] = .string(page) }
        return .object(o)
    }

    var rect: CGRect { CGRect(x: x, y: y, width: w, height: h) }
    var isStroke: Bool { kind == "arrow" || kind == "pen" || kind == "line" }
    var hasText: Bool { !["pen", "line", "image", "table", "embed"].contains(kind) }
    /// Blocks that take a shape, an outline-only look and words in the middle.
    var isBlock: Bool { ["rect", "ellipse", "diamond"].contains(kind) }
    /// Items that take a text size.
    var isTexty: Bool { ["sticky", "rect", "ellipse", "diamond", "text", "table"].contains(kind) }
    var canVote: Bool { !["arrow", "line", "pen"].contains(kind) }
    var fontSize: Double { size ?? WBPalette.defaultFont(kind) }
    /// The shape menu's name for a block: a rect's outline, or ellipse and diamond.
    var shapeName: String { kind == "rect" ? (shape ?? "rect") : kind }
    var alignment: String { align ?? (kind == "text" ? "left" : "center") }
}

/// One page of a board.
struct WBPage: Identifiable, Equatable, Hashable {
    var id: String
    var name: String

    /// A board's pages: at least one ("p1", "Page 1").
    static func list(_ board: JSONValue?) -> [WBPage] {
        var out: [WBPage] = []
        for p in board?["pages"]?.array ?? [] {
            guard let id = p["id"]?.string, !out.contains(where: { $0.id == id }) else { continue }
            let name = p["name"]?.string ?? ""
            out.append(WBPage(id: id, name: name.isEmpty ? "Page \(out.count + 1)" : name))
        }
        return out.isEmpty ? [WBPage(id: "p1", name: "Page 1")] : out
    }

    var json: JSONValue { .object(["id": .string(id), "name": .string(name)]) }

    /// A page id that is not taken yet (p2, p3, ...).
    static func freeId(_ pages: [WBPage]) -> String {
        var n = pages.count + 1
        while pages.contains(where: { $0.id == "p\(n)" }) { n += 1 }
        return "p\(n)"
    }
}

/// Where the agent is about to work (its claim): a box of the board, or items.
struct WBClaim: Equatable {
    var box: CGRect?
    var ids: [String]
    var page: String?
    var text: String

    init?(_ v: JSONValue?) {
        guard let v, v.object != nil else { return nil }
        if let b = v["box"], let x = b["x"]?.double, let y = b["y"]?.double, let w = b["w"]?.double, let h = b["h"]?.double {
            box = CGRect(x: x, y: y, width: w, height: h)
        } else {
            box = nil
        }
        ids = (v["ids"]?.array ?? []).compactMap { $0.string }
        page = v["page"]?.string
        text = v["text"]?.string ?? ""
    }

    /// The frame the person sees, around the box or the items, a little larger.
    func frame(_ byId: [String: WBItem]) -> CGRect? {
        let b = box ?? WBGeometry.bounds(ids.compactMap { byId[$0] }, byId)
        return b.map { $0.insetBy(dx: -12, dy: -12) }
    }

    var label: String { text.isEmpty ? "Vertex is working here" : "Vertex: " + text }
}

/// A comment thread, anchored to an item or to a point ("pt:x,y").
struct WBComment: Identifiable, Equatable {
    struct Message: Identifiable, Equatable {
        var id: String
        var author: String
        var name: String
        var text: String
    }
    var id: String
    var anchor: String
    var quote: String
    var resolved: Bool
    var messages: [Message]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        anchor = v["blockId"]?.string ?? ""
        quote = v["quote"]?.string ?? ""
        resolved = v["resolved"]?.bool ?? false
        var list: [Message] = []
        for m in v["messages"]?.array ?? [] {
            if let mid = m["id"]?.string {
                list.append(Message(id: mid, author: m["author"]?.string ?? "person", name: m["name"]?.string ?? "", text: m["text"]?.string ?? ""))
            }
        }
        messages = list
    }

    /// The point it is pinned at, when it is pinned to a point.
    var point: CGPoint? {
        guard anchor.hasPrefix("pt:") else { return nil }
        let parts = anchor.dropFirst(3).split(separator: ",")
        guard parts.count == 2, let px = Double(parts[0]), let py = Double(parts[1]) else { return nil }
        return CGPoint(x: px, y: py)
    }
}

/// One choice of a menu: its value and what the menu says.
struct WBChoice: Identifiable, Hashable {
    var id: String
    var label: String
    init(_ id: String, _ label: String) {
        self.id = id
        self.label = label
    }
}

enum WBPalette {
    static let names: [String] = ["yellow", "orange", "red", "pink", "purple", "blue", "teal", "green", "gray", "white", "black"]

    /// The shapes of the Shapes menu: a rect's outlines, with ellipse and diamond.
    static let shapes: [WBChoice] = [WBChoice("rect", "Rectangle"), WBChoice("rounded", "Rounded"), WBChoice("pill", "Pill"), WBChoice("ellipse", "Ellipse"),
                                     WBChoice("diamond", "Diamond"), WBChoice("hexagon", "Hexagon"), WBChoice("parallelogram", "Parallelogram"),
                                     WBChoice("triangle", "Triangle"), WBChoice("cylinder", "Database"), WBChoice("document", "Document"), WBChoice("cloud", "Cloud")]
    /// An arrow's routes and heads, as the web's menus.
    static let routes: [WBChoice] = [WBChoice("straight", "Straight"), WBChoice("elbow", "Elbow"), WBChoice("curve", "Curve")]
    static let heads: [WBChoice] = [WBChoice("end", "Head at the end"), WBChoice("both", "Both ends"), WBChoice("start", "Head at the start"), WBChoice("none", "No heads")]

    static func shapeLabel(_ id: String) -> String { shapes.first { $0.id == id }?.label ?? "Rectangle" }

    /// A #rrggbb colour as a number, or nil.
    static func hex(_ s: String) -> UInt32? {
        guard s.count == 7, s.hasPrefix("#") else { return nil }
        let digits = s.dropFirst()
        guard digits.allSatisfy({ $0.isHexDigit }) else { return nil }
        return UInt32(digits, radix: 16)
    }

    static func isColor(_ s: String) -> Bool { names.contains(s) || hex(s) != nil }

    /// A colour as #rrggbb.
    static func hexString(_ v: UInt32) -> String {
        let s = String(v & 0xFFFFFF, radix: 16)
        return "#" + String(repeating: "0", count: max(0, 6 - s.count)) + s
    }

    private static func channels(_ v: UInt32) -> (Double, Double, Double) {
        (Double((v >> 16) & 0xFF), Double((v >> 8) & 0xFF), Double(v & 0xFF))
    }

    /// The server's mix: each channel moved towards `to` (0 to 255) by t.
    static func mix(_ v: UInt32, to: Double, _ t: Double) -> UInt32 {
        let (r, g, b) = channels(v)
        let m = { (c: Double) -> UInt32 in UInt32(max(0, min(255, (c * (1 - t) + to * t).rounded()))) }
        return (m(r) << 16) | (m(g) << 8) | m(b)
    }

    static func luminance(_ v: UInt32) -> Double {
        let (r, g, b) = channels(v)
        return 0.2126 * r / 255 + 0.7152 * g / 255 + 0.0722 * b / 255
    }

    static func fillValue(_ name: String) -> UInt32 {
        if let v = hex(name) { return v }
        switch name {
        case "yellow": return 0xFFF1A8
        case "orange": return 0xFFDCBF
        case "red": return 0xFFCDC8
        case "pink": return 0xFFD3E8
        case "purple": return 0xE4D9FF
        case "blue": return 0xD5E5FF
        case "teal": return 0xCCEFEA
        case "green": return 0xD6F2D3
        case "gray": return 0xECEAE4
        case "white", "black": return 0xFFFFFF
        default: return 0xECEAE4
        }
    }

    static func lineValue(_ name: String) -> UInt32 {
        if let v = hex(name) { return luminance(v) < 0.45 ? v : mix(v, to: 0, 0.35) }
        switch name {
        case "yellow": return 0xD4A800
        case "orange": return 0xE07A2E
        case "red": return 0xD64541
        case "pink": return 0xC2417A
        case "purple": return 0x7A5AF5
        case "blue": return 0x3B6FD8
        case "teal": return 0x1F9C8F
        case "green": return 0x2F9E44
        case "gray": return 0x7B7F87
        case "white": return 0xC9C6BE
        case "black": return 0x1F1F1F
        default: return 0x7B7F87
        }
    }

    static func textValue(_ name: String) -> UInt32 {
        if let v = hex(name) { return luminance(v) < 0.45 ? v : mix(v, to: 0, 0.55) }
        switch name {
        case "yellow": return 0x7A5C00
        case "orange": return 0xA4501A
        case "red": return 0xA12A26
        case "pink": return 0x8F2A5A
        case "purple": return 0x5638C4
        case "blue": return 0x2A52A8
        case "teal": return 0x16736A
        case "green": return 0x22743A
        case "gray": return 0x4A4D52
        default: return 0x1F1F1F
        }
    }

    /// The colour of words on the fill: white on a dark custom colour.
    static func inkValue(_ name: String) -> UInt32 {
        if let v = hex(name), luminance(v) < 0.45 { return 0xFFFFFF }
        return 0x1F1F1F
    }

    static func fill(_ name: String) -> Color { Color(hex: fillValue(name)) }
    static func line(_ name: String) -> Color { Color(hex: lineValue(name)) }
    static func text(_ name: String) -> Color { Color(hex: textValue(name)) }
    static func ink(_ name: String) -> Color { Color(hex: inkValue(name)) }

    /// The swatch shown in the colour menu.
    static func swatch(_ name: String) -> Color {
        (name == "black" || name == "white") ? line(name) : fill(name)
    }

    static func defaultColor(_ kind: String) -> String {
        switch kind {
        case "sticky": return "yellow"
        case "rect", "ellipse", "diamond": return "blue"
        case "frame", "image", "table", "embed": return "gray"
        default: return "black"
        }
    }

    static func defaultSize(_ kind: String) -> CGSize {
        switch kind {
        case "sticky": return CGSize(width: 200, height: 200)
        case "rect": return CGSize(width: 220, height: 120)
        case "ellipse": return CGSize(width: 200, height: 130)
        case "diamond": return CGSize(width: 200, height: 140)
        case "text": return CGSize(width: 260, height: 48)
        case "frame": return CGSize(width: 640, height: 420)
        case "image": return CGSize(width: 320, height: 220)
        case "table": return CGSize(width: 360, height: 120)
        case "embed": return CGSize(width: 420, height: 320)
        default: return CGSize(width: 100, height: 100)
        }
    }

    /// The font size of an item that sets none.
    static func defaultFont(_ kind: String) -> Double {
        switch kind {
        case "sticky": return 16
        case "rect", "ellipse", "frame": return 15
        case "diamond", "table": return 14
        case "text": return 20
        default: return 15
        }
    }

    /// The text sizes of the size menu.
    static let fontSizes: [Double] = [12, 14, 15, 16, 20, 24, 32, 48, 64, 96]
}

/// Words on the board: inline marks (**bold**, *italic*, `code`, [label](https://...)) and list lines.
enum WBText {
    /// Text without its inline marks.
    static func stripMarks(_ s: String) -> String {
        var out = s
        let rules: [(String, String)] = [("\\[([^\\]]+)\\]\\((https?://[^)\\s]+)\\)", "$1"), ("\\*\\*\\*([^*]+)\\*\\*\\*", "$1"),
                                         ("\\*\\*([^*]+)\\*\\*", "$1"), ("(^|[^*])\\*([^*\\s][^*]*)\\*", "$1$2"), ("`([^`]+)`", "$1")]
        for (pattern, template) in rules {
            out = out.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
        }
        return out
    }

    /// How many lines `text` takes in `width` at `fontSize` (the server's estimate: about 0.55 em a letter).
    static func lines(_ text: String, width: Double, fontSize: Double) -> Int {
        let per = max(1, Int((max(20, width) / (fontSize * 0.55)).rounded(.down)))
        var n = 0
        for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let plain = stripMarks(String(raw))
            let words: [Int] = plain.components(separatedBy: CharacterSet(charactersIn: " \t")).filter { !$0.isEmpty }.map { $0.count }
            if words.isEmpty { n += 1; continue }
            var count = 1
            var at = 0
            for len in words {
                if at > 0 && at + 1 + len > per {
                    count += 1 + max(0, len - 1) / per
                    at = len % per == 0 ? per : len % per
                } else if at == 0 && len > per {
                    count += (len - 1) / per
                    at = len % per == 0 ? per : len % per
                } else {
                    at += (at > 0 ? 1 : 0) + len
                }
            }
            n += count
        }
        return n
    }

    /// The text with its marks, for a Text view: list lines start with a bullet or their number.
    static func attributed(_ text: String) -> AttributedString {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map { raw -> String in
            let line = String(raw)
            let trimmed = line.drop(while: { $0 == " " })
            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") { return "\u{2022} " + trimmed.dropFirst(2) }
            return line
        }
        let joined = lines.joined(separator: "\n")
        if let out = try? AttributedString(markdown: joined, options: AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)) {
            return out
        }
        return AttributedString(joined)
    }
}

/// A cell of a table.
struct WBCellRef: Equatable {
    var id: String
    var r: Int
    var c: Int
}

/// Tables: their size follows their cells' words, as on the server.
enum WBTable {
    static func rowHeights(_ it: WBItem) -> [Double] {
        let fs = it.fontSize
        return it.rows.enumerated().map { ri, row in
            var most = 1
            for (ci, cell) in row.enumerated() {
                let width = (ci < it.cols.count ? it.cols[ci] : 120) - 20
                most = max(most, WBText.lines(cell, width: width, fontSize: fs * (ri == 0 ? 1.05 : 1)))
            }
            return (Double(most) * fs * 1.35 + 18).rounded()
        }
    }

    /// Sets the table's box from its columns and rows.
    static func fit(_ it: inout WBItem) {
        it.w = it.cols.reduce(0, +)
        it.h = rowHeights(it).reduce(0, +)
    }

    /// The box of a cell, on the board.
    static func cellBox(_ it: WBItem, _ r: Int, _ c: Int) -> CGRect {
        let hs = rowHeights(it)
        let x = it.x + it.cols.prefix(c).reduce(0, +)
        let y = it.y + hs.prefix(r).reduce(0, +)
        return CGRect(x: x, y: y, width: c < it.cols.count ? it.cols[c] : 0, height: r < hs.count ? hs[r] : 0)
    }

    /// The cell under a point of the board.
    static func cell(_ it: WBItem, at p: CGPoint) -> WBCellRef? {
        let hs = rowHeights(it)
        var y = it.y
        for (r, rh) in hs.enumerated() {
            if Double(p.y) >= y && Double(p.y) < y + rh {
                var x = it.x
                for (c, cw) in it.cols.enumerated() {
                    if Double(p.x) >= x && Double(p.x) < x + cw { return WBCellRef(id: it.id, r: r, c: c) }
                    x += cw
                }
                return nil
            }
            y += rh
        }
        return nil
    }

    /// A row or a column added after, or the one at, the cell removed.
    static func edit(_ it: inout WBItem, _ action: String, at cell: WBCellRef?) {
        let n = it.rows.first?.count ?? 0
        let r = min(max(0, cell?.r ?? it.rows.count - 1), max(0, it.rows.count - 1))
        let c = min(max(0, cell?.c ?? n - 1), max(0, n - 1))
        switch action {
        case "row+":
            it.rows.insert(Array(repeating: "", count: n), at: r + 1)
            it.fills = shifted(it.fills) { fr, fc in (fr > r ? fr + 1 : fr, fc) }
        case "col+":
            it.rows = it.rows.map { row in var x = row; x.insert("", at: min(c + 1, x.count)); return x }
            it.cols.insert(140, at: min(c + 1, it.cols.count))
            it.fills = shifted(it.fills) { fr, fc in (fr, fc > c ? fc + 1 : fc) }
        case "row-":
            guard it.rows.count > 1 else { return }
            it.rows.remove(at: r)
            it.fills = shifted(it.fills) { fr, fc in fr == r ? nil : (fr > r ? fr - 1 : fr, fc) }
        case "col-":
            guard n > 1 else { return }
            it.rows = it.rows.map { row in var x = row; if c < x.count { x.remove(at: c) }; return x }
            if c < it.cols.count { it.cols.remove(at: c) }
            it.fills = shifted(it.fills) { fr, fc in fc == c ? nil : (fr, fc > c ? fc - 1 : fc) }
        default:
            return
        }
        fit(&it)
    }

    private static func shifted(_ fills: [String: String], _ move: (Int, Int) -> (Int, Int)?) -> [String: String] {
        var out: [String: String] = [:]
        for (k, v) in fills {
            let parts = k.split(separator: ",")
            guard parts.count == 2, let r = Int(parts[0]), let c = Int(parts[1]), let to = move(r, c) else { continue }
            out["\(to.0),\(to.1)"] = v
        }
        return out
    }
}

/// An arrow's route on the board: its points, and for a curve the two control points of one cubic
/// from the first point to the last.
struct WBRoute: Equatable {
    var pts: [CGPoint]
    var c1: CGPoint?
    var c2: CGPoint?

    var isCurve: Bool { c1 != nil && c2 != nil }
    var start: CGPoint { pts.first ?? .zero }
    var end: CGPoint { pts.last ?? .zero }

    /// The route as a path, with `map` taking each board point to the screen.
    func path(_ map: (CGPoint) -> CGPoint = { $0 }) -> Path {
        var p = Path()
        guard let first = pts.first else { return p }
        p.move(to: map(first))
        if let c1, let c2, pts.count >= 2 {
            p.addCurve(to: map(pts[pts.count - 1]), control1: map(c1), control2: map(c2))
        } else {
            for q in pts.dropFirst() { p.addLine(to: map(q)) }
        }
        return p
    }

    private func bezier(_ t: Double) -> CGPoint {
        guard let c1, let c2 else { return start }
        let p0 = start, p1 = end
        let u = 1 - t
        let a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
        return CGPoint(x: a * Double(p0.x) + b * Double(c1.x) + c * Double(c2.x) + d * Double(p1.x),
                       y: a * Double(p0.y) + b * Double(c1.y) + c * Double(c2.y) + d * Double(p1.y))
    }

    /// Points along the route, for hit tests (a curve as 24 pieces).
    var samples: [CGPoint] {
        guard isCurve else { return pts }
        return (0...24).map { bezier(Double($0) / 24) }
    }

    /// The middle of the route along its length, where its label sits.
    var middle: CGPoint {
        if isCurve { return bezier(0.5) }
        guard pts.count > 1 else { return start }
        var lens: [Double] = []
        for k in 1..<pts.count { lens.append(hypot(Double(pts[k].x - pts[k - 1].x), Double(pts[k].y - pts[k - 1].y))) }
        var half = lens.reduce(0, +) / 2
        for (i, len) in lens.enumerated() {
            if half <= len || i == lens.count - 1 {
                let t = len > 0 ? half / len : 0
                let a = pts[i], b = pts[i + 1]
                return CGPoint(x: Double(a.x) + Double(b.x - a.x) * t, y: Double(a.y) + Double(b.y - a.y) * t)
            }
            half -= len
        }
        return start
    }

    /// The arrowheads: each a tip and the point it comes from.
    func heads(_ head: String?) -> [(tip: CGPoint, from: CGPoint)] {
        guard pts.count >= 2 else { return [] }
        let h = head ?? "end"
        let before = c2 ?? pts[pts.count - 2]
        let after = c1 ?? pts[1]
        var out: [(tip: CGPoint, from: CGPoint)] = []
        if h == "end" || h == "both" { out.append((tip: end, from: before)) }
        if h == "start" || h == "both" { out.append((tip: start, from: after)) }
        return out
    }
}

enum WBGeometry {
    static func round(_ v: Double) -> Double { (v * 10).rounded() / 10 }
    static func round(_ v: CGFloat) -> Double { (Double(v) * 10).rounded() / 10 }

    static let sides = ["top", "right", "bottom", "left"]

    /// Where a line from the centre of `item` towards `target` leaves its outline.
    static func edgePoint(_ item: WBItem, toward target: CGPoint) -> CGPoint {
        let hw = max(1, item.w / 2)
        let hh = max(1, item.h / 2)
        let cx = item.x + hw
        let cy = item.y + hh
        let dx = Double(target.x) - cx
        let dy = Double(target.y) - cy
        if dx == 0 && dy == 0 { return CGPoint(x: cx, y: cy) }
        var t: Double
        if item.kind == "ellipse" {
            t = 1 / ((dx / hw) * (dx / hw) + (dy / hh) * (dy / hh)).squareRoot()
        } else if item.kind == "diamond" {
            t = 1 / (abs(dx) / hw + abs(dy) / hh)
        } else {
            let tx: Double = dx != 0 ? hw / abs(dx) : Double.infinity
            let ty: Double = dy != 0 ? hh / abs(dy) : Double.infinity
            t = min(tx, ty)
        }
        t = min(1, t)
        return CGPoint(x: cx + dx * t, y: cy + dy * t)
    }

    static func centre(_ item: WBItem) -> CGPoint { CGPoint(x: item.x + item.w / 2, y: item.y + item.h / 2) }

    /// The middle of a side of a box.
    static func sidePoint(_ b: CGRect, _ side: String) -> CGPoint {
        switch side {
        case "top": return CGPoint(x: b.midX, y: b.minY)
        case "bottom": return CGPoint(x: b.midX, y: b.maxY)
        case "left": return CGPoint(x: b.minX, y: b.midY)
        default: return CGPoint(x: b.maxX, y: b.midY)
        }
    }

    static func direction(_ side: String) -> (Double, Double) {
        switch side {
        case "top": return (0, -1)
        case "bottom": return (0, 1)
        case "left": return (-1, 0)
        default: return (1, 0)
        }
    }

    private static func horizontal(_ side: String) -> Bool { side == "left" || side == "right" }

    /// The sides of two boxes that face each other: across the wider gap.
    static func facingSides(_ a: CGRect, _ b: CGRect) -> (String, String) {
        let gx = max(Double(b.minX - a.maxX), Double(a.minX - b.maxX))
        let gy = max(Double(b.minY - a.maxY), Double(a.minY - b.maxY))
        if gx >= gy { return b.midX >= a.midX ? ("right", "left") : ("left", "right") }
        return b.midY >= a.midY ? ("bottom", "top") : ("top", "bottom")
    }

    /// Points rounded, repeats dropped and straight runs joined.
    static func simplify(_ pts: [CGPoint]) -> [CGPoint] {
        var out: [CGPoint] = []
        for p in pts {
            let q = CGPoint(x: round(p.x), y: round(p.y))
            if let last = out.last, abs(last.x - q.x) < 0.05, abs(last.y - q.y) < 0.05 { continue }
            if out.count >= 2 {
                let prev = out[out.count - 2], last = out[out.count - 1]
                let sameX = abs(prev.x - last.x) < 0.05 && abs(last.x - q.x) < 0.05
                let sameY = abs(prev.y - last.y) < 0.05 && abs(last.y - q.y) < 0.05
                if sameX || sameY { out[out.count - 1] = q; continue }
            }
            out.append(q)
        }
        return out
    }

    /// Right-angle legs from s (leaving by side sd) to e (entering by side ed).
    static func elbowPoints(_ s: CGPoint, _ sd: String, _ e: CGPoint, _ ed: String) -> [CGPoint] {
        let out: Double = 24
        let (sx, sy) = direction(sd)
        let (ex, ey) = direction(ed)
        let s0 = (Double(s.x), Double(s.y)), e0 = (Double(e.x), Double(e.y))
        func P(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y) }
        if horizontal(sd) && horizontal(ed) {
            if sd != ed && (e0.0 - s0.0) * sx > 0 {
                let mx = (s0.0 + e0.0) / 2
                return simplify([P(s0.0, s0.1), P(mx, s0.1), P(mx, e0.1), P(e0.0, e0.1)])
            }
            if sd == ed {
                let x = sx > 0 ? max(s0.0, e0.0) + out : min(s0.0, e0.0) - out
                return simplify([P(s0.0, s0.1), P(x, s0.1), P(x, e0.1), P(e0.0, e0.1)])
            }
            let my = (s0.1 + e0.1) / 2
            return simplify([P(s0.0, s0.1), P(s0.0 + sx * out, s0.1), P(s0.0 + sx * out, my), P(e0.0 + ex * out, my), P(e0.0 + ex * out, e0.1), P(e0.0, e0.1)])
        }
        if !horizontal(sd) && !horizontal(ed) {
            if sd != ed && (e0.1 - s0.1) * sy > 0 {
                let my = (s0.1 + e0.1) / 2
                return simplify([P(s0.0, s0.1), P(s0.0, my), P(e0.0, my), P(e0.0, e0.1)])
            }
            if sd == ed {
                let y = sy > 0 ? max(s0.1, e0.1) + out : min(s0.1, e0.1) - out
                return simplify([P(s0.0, s0.1), P(s0.0, y), P(e0.0, y), P(e0.0, e0.1)])
            }
            let mx = (s0.0 + e0.0) / 2
            return simplify([P(s0.0, s0.1), P(s0.0, s0.1 + sy * out), P(mx, s0.1 + sy * out), P(mx, e0.1 + ey * out), P(e0.0, e0.1 + ey * out), P(e0.0, e0.1)])
        }
        // One level, one upright: one corner when both legs run forward.
        if horizontal(sd) {
            if (e0.0 - s0.0) * sx > 0 && (s0.1 - e0.1) * ey > 0 { return simplify([P(s0.0, s0.1), P(e0.0, s0.1), P(e0.0, e0.1)]) }
            let a = (s0.0 + sx * out, s0.1), b = (e0.0, e0.1 + ey * out)
            return simplify([P(s0.0, s0.1), P(a.0, a.1), P(a.0, b.1), P(b.0, b.1), P(e0.0, e0.1)])
        }
        if (e0.1 - s0.1) * sy > 0 && (s0.0 - e0.0) * ex > 0 { return simplify([P(s0.0, s0.1), P(s0.0, e0.1), P(e0.0, e0.1)]) }
        let a = (s0.0, s0.1 + sy * out), b = (e0.0 + ex * out, e0.1)
        return simplify([P(s0.0, s0.1), P(a.0, a.1), P(b.0, a.1), P(b.0, b.1), P(e0.0, e0.1)])
    }

    /// An arrow's route: ends on items meet their outline (straight) or the middle of a side
    /// (elbow, curve, or a side the arrow names), as the server's arrowRoute.
    static func route(_ arrow: WBItem, _ byId: [String: WBItem]) -> WBRoute {
        var a: WBItem? = nil
        var b: WBItem? = nil
        var pa = CGPoint.zero
        var pb = CGPoint.zero
        if let f = arrow.from {
            switch f {
            case .item(let id): a = byId[id]; if let a { pa = centre(a) }
            case .point(let p): pa = p
            }
        }
        if let t = arrow.to {
            switch t {
            case .item(let id): b = byId[id]; if let b { pb = centre(b) }
            case .point(let p): pb = p
            }
        }
        let boxA = a?.rect ?? CGRect(origin: pa, size: .zero)
        let boxB = b?.rect ?? CGRect(origin: pb, size: .zero)
        let (fs, ts) = facingSides(boxA, boxB)
        let sd = arrow.fromSide ?? fs
        let ed = arrow.toSide ?? ts
        let kind = arrow.route ?? "straight"
        func r(_ p: CGPoint) -> CGPoint { CGPoint(x: round(p.x), y: round(p.y)) }
        if kind != "elbow" && kind != "curve" {
            var s = pa
            if let a {
                if arrow.fromSide != nil { s = sidePoint(a.rect, sd) }
                else if arrow.toSide != nil, let b { s = edgePoint(a, toward: sidePoint(b.rect, ed)) }
                else { s = edgePoint(a, toward: pb) }
            }
            var e = pb
            if let b { e = arrow.toSide != nil ? sidePoint(b.rect, ed) : edgePoint(b, toward: s) }
            return WBRoute(pts: [r(s), r(e)])
        }
        let s = a.map { sidePoint($0.rect, sd) } ?? pa
        let e = b.map { sidePoint($0.rect, ed) } ?? pb
        if kind == "curve" {
            let d = max(40, hypot(Double(e.x - s.x), Double(e.y - s.y)) / 2.5)
            let (dsx, dsy) = direction(sd)
            let (dex, dey) = direction(ed)
            let c1 = CGPoint(x: round(Double(s.x) + dsx * d), y: round(Double(s.y) + dsy * d))
            let c2 = CGPoint(x: round(Double(e.x) + dex * d), y: round(Double(e.y) + dey * d))
            return WBRoute(pts: [r(s), r(e)], c1: c1, c2: c2)
        }
        return WBRoute(pts: elbowPoints(s, sd, e, ed))
    }

    /// The two ends of an arrow.
    static func ends(_ arrow: WBItem, _ byId: [String: WBItem]) -> (CGPoint, CGPoint) {
        let r = route(arrow, byId)
        return (r.start, r.end)
    }

    /// Distance from p to the segment a-b.
    static func distance(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> Double {
        let dx = Double(b.x - a.x)
        let dy = Double(b.y - a.y)
        let len = dx * dx + dy * dy
        var t = len > 0 ? (Double(p.x - a.x) * dx + Double(p.y - a.y) * dy) / len : 0
        t = max(0, min(1, t))
        let qx = Double(a.x) + t * dx
        let qy = Double(a.y) + t * dy
        let ex = Double(p.x) - qx
        let ey = Double(p.y) - qy
        return (ex * ex + ey * ey).squareRoot()
    }

    /// Distance from p to a polyline.
    static func distance(_ p: CGPoint, along pts: [CGPoint]) -> Double {
        guard pts.count > 1 else { return pts.first.map { hypot(Double(p.x - $0.x), Double(p.y - $0.y)) } ?? .infinity }
        var best = Double.infinity
        for k in 1..<pts.count { best = min(best, distance(p, pts[k - 1], pts[k])) }
        return best
    }

    /// The box around items (arrows count by their route), or nil.
    static func bounds(_ items: [WBItem], _ byId: [String: WBItem]) -> CGRect? {
        var box: CGRect? = nil
        for it in items {
            var r = it.rect
            if it.kind == "arrow" {
                let rt = route(it, byId)
                let pts = rt.pts + [rt.c1, rt.c2].compactMap { $0 }
                let xs = pts.map { $0.x }, ys = pts.map { $0.y }
                let minX = xs.min() ?? 0, minY = ys.min() ?? 0
                r = CGRect(x: minX, y: minY, width: (xs.max() ?? 0) - minX, height: (ys.max() ?? 0) - minY)
            }
            box = box.map { $0.union(r) } ?? r
        }
        return box
    }

    /// The arrowhead's two wings at the end of a-b.
    static func head(_ a: CGPoint, _ b: CGPoint, _ stroke: Double) -> (CGPoint, CGPoint) {
        let angle = atan2(Double(b.y - a.y), Double(b.x - a.x))
        let l = 10 + stroke * 2
        let p1 = CGPoint(x: Double(b.x) - l * cos(angle + 0.42), y: Double(b.y) - l * sin(angle + 0.42))
        let p2 = CGPoint(x: Double(b.x) - l * cos(angle - 0.42), y: Double(b.y) - l * sin(angle - 0.42))
        return (p1, p2)
    }

    /// The box inside a shape where its words go.
    static func textArea(_ it: WBItem) -> CGRect {
        let x = it.x, y = it.y, w = it.w, h = it.h
        if it.kind == "diamond" { return CGRect(x: x + w / 4, y: y + h / 4, width: w / 2, height: h / 2) }
        if it.kind == "ellipse" { return CGRect(x: x + w * 0.12, y: y + h * 0.1, width: w * 0.76, height: h * 0.8) }
        guard it.kind == "rect" else { return it.rect }
        switch it.shape ?? "rect" {
        case "hexagon": let i = min(w / 4, h * 0.3); return CGRect(x: x + i * 0.6, y: y, width: w - i * 1.2, height: h)
        case "parallelogram": let s = min(w * 0.25, h * 0.5); return CGRect(x: x + s * 0.7, y: y, width: w - s * 1.4, height: h)
        case "triangle": return CGRect(x: x + w * 0.22, y: y + h * 0.4, width: w * 0.56, height: h * 0.58)
        case "cylinder": let ry = min(h * 0.15, w * 0.25, 18); return CGRect(x: x, y: y + ry * 2, width: w, height: max(1, h - ry * 2.5))
        case "document": return CGRect(x: x, y: y, width: w, height: max(1, h - min(h * 0.12, 14) * 1.5))
        case "cloud": return CGRect(x: x + w * 0.16, y: y + h * 0.22, width: w * 0.68, height: h * 0.66)
        default: return it.rect
        }
    }

    /// The height words need in a block of its width (the server's neededHeight).
    static func neededHeight(_ it: WBItem) -> Double {
        var tall = it
        tall.h = 1000
        let a = textArea(tall)
        let pad: Double = it.kind == "text" ? 8 : 22
        let k = a.height / 1000 > 0 ? Double(a.height) / 1000 : 1
        let lines = WBText.lines(it.text, width: Double(a.width) - (it.kind == "text" ? 8 : 24), fontSize: it.fontSize)
        return ((Double(lines) * it.fontSize * 1.35 + pad) / k).rounded(.up)
    }

    /// Items in drawing order: frames first, then by z.
    static func sorted(_ items: [WBItem]) -> [WBItem] {
        items.sorted { a, b in
            let fa = a.kind == "frame" ? 0 : 1
            let fb = b.kind == "frame" ? 0 : 1
            if fa != fb { return fa < fb }
            return a.z < b.z
        }
    }

    static func newId() -> String {
        let hex = "0123456789abcdef"
        var out = "i"
        for _ in 0..<10 { out.append(hex.randomElement() ?? "0") }
        return out
    }
}

/// The outline of a block in its box, as the server's shapeParts: the body (filled and outlined)
/// or, for a cylinder, the front rim of its top (outlined only).
struct WBShapePath: Shape {
    var shape: String
    var rim = false

    func path(in rect: CGRect) -> Path {
        let x = Double(rect.minX), y = Double(rect.minY), w = Double(rect.width), h = Double(rect.height)
        func P(_ a: Double, _ b: Double) -> CGPoint { CGPoint(x: x + a, y: y + b) }
        var p = Path()
        if rim {
            guard shape == "cylinder" else { return p }
            let ry = min(h * 0.15, w * 0.25, 18), rx = w / 2
            p.move(to: P(0, ry))
            Self.halfEllipse(&p, centre: P(rx, ry), rx: rx, ry: ry, top: false, leftToRight: true)
            return p
        }
        switch shape {
        case "ellipse":
            p.addEllipse(in: rect)
        case "diamond":
            p.addLines([P(w / 2, 0), P(w, h / 2), P(w / 2, h), P(0, h / 2)])
            p.closeSubpath()
        case "rounded":
            p.addRoundedRect(in: rect, cornerSize: CGSize(width: min(20, w / 4, h / 4), height: min(20, w / 4, h / 4)))
        case "pill":
            p.addRoundedRect(in: rect, cornerSize: CGSize(width: min(w, h) / 2, height: min(w, h) / 2))
        case "hexagon":
            let i = min(w / 4, h * 0.3)
            p.addLines([P(i, 0), P(w - i, 0), P(w, h / 2), P(w - i, h), P(i, h), P(0, h / 2)])
            p.closeSubpath()
        case "parallelogram":
            let s = min(w * 0.25, h * 0.5)
            p.addLines([P(s, 0), P(w, 0), P(w - s, h), P(0, h)])
            p.closeSubpath()
        case "triangle":
            p.addLines([P(w / 2, 0), P(w, h), P(0, h)])
            p.closeSubpath()
        case "cylinder":
            let ry = min(h * 0.15, w * 0.25, 18), rx = w / 2
            p.move(to: P(0, ry))
            Self.halfEllipse(&p, centre: P(rx, ry), rx: rx, ry: ry, top: true, leftToRight: true)
            p.addLine(to: P(w, h - ry))
            Self.halfEllipse(&p, centre: P(rx, h - ry), rx: rx, ry: ry, top: false, leftToRight: false)
            p.closeSubpath()
        case "document":
            let wv = min(h * 0.12, 14)
            p.move(to: P(0, 0))
            p.addLine(to: P(w, 0))
            p.addLine(to: P(w, h - wv))
            p.addQuadCurve(to: P(w / 2, h - wv), control: P(w * 0.75, h - wv * 3))
            p.addQuadCurve(to: P(0, h - wv), control: P(w * 0.25, h + wv))
            p.closeSubpath()
        case "cloud":
            let sx = w / 100, sy = h / 60
            // The server's arcs, in a 100 by 60 box: (radius, to x, to y), each clockwise.
            let arcs: [(Double, Double, Double)] = [(14, 14, 32), (18, 40, 12), (22, 76, 14), (16, 90, 40), (13, 80, 58)]
            var at = (22.0, 58.0)
            p.move(to: P(at.0 * sx, at.1 * sy))
            for (r, tx, ty) in arcs {
                for q in Self.arcPoints(from: at, to: (tx, ty), radius: r) { p.addLine(to: P(q.0 * sx, q.1 * sy)) }
                at = (tx, ty)
            }
            p.closeSubpath()
        default:
            p.addRoundedRect(in: rect, cornerSize: CGSize(width: 4, height: 4))
        }
        return p
    }

    /// Half an ellipse with cubic curves, from its left or right end to the other, over the top or under the bottom.
    static func halfEllipse(_ p: inout Path, centre c: CGPoint, rx: Double, ry: Double, top: Bool, leftToRight: Bool) {
        let k = 0.5523
        let cx = Double(c.x), cy = Double(c.y)
        let dy = top ? -ry : ry
        let sx: Double = leftToRight ? -1 : 1
        // From (cx + sx*rx, cy) through (cx, cy + dy) to (cx - sx*rx, cy).
        p.addCurve(to: CGPoint(x: cx, y: cy + dy), control1: CGPoint(x: cx + sx * rx, y: cy + dy * k), control2: CGPoint(x: cx + sx * rx * k, y: cy + dy))
        p.addCurve(to: CGPoint(x: cx - sx * rx, y: cy), control1: CGPoint(x: cx - sx * rx * k, y: cy + dy), control2: CGPoint(x: cx - sx * rx, y: cy + dy * k))
    }

    /// Points along an SVG arc of a circle (small arc, clockwise on screen) from `a` to `b`, `b` included.
    static func arcPoints(from a: (Double, Double), to b: (Double, Double), radius: Double) -> [(Double, Double)] {
        let x1 = (a.0 - b.0) / 2, y1 = (a.1 - b.1) / 2
        let d2 = x1 * x1 + y1 * y1
        guard d2 > 0 else { return [b] }
        let r = max(radius, d2.squareRoot())
        let coef = ((r * r - d2) / d2).squareRoot()
        let cx = coef * y1 + (a.0 + b.0) / 2
        let cy = coef * -x1 + (a.1 + b.1) / 2
        let t1 = atan2(a.1 - cy, a.0 - cx)
        var t2 = atan2(b.1 - cy, b.0 - cx)
        if t2 < t1 { t2 += 2 * Double.pi }
        let steps = 16
        return (1...steps).map { i in
            let t = t1 + (t2 - t1) * Double(i) / Double(steps)
            return i == steps ? b : (cx + r * cos(t), cy + r * sin(t))
        }
    }
}
