import SwiftUI

// The Slides format (artifacts/kinds/slides.js), read and written by the native editor
// (SlidesEditorView.swift): a theme and slides of elements placed in a 1600 x 900 space.

struct SlideTheme: Equatable {
    var name: String = "light"
    var bg: String = "#ffffff"
    var fg: String = "#1f1f1f"
    var accent: String = "#2a62d1"
    var font: String = "sans"

    init() {}

    init(_ v: JSONValue?) {
        name = v?["name"]?.string ?? "light"
        bg = v?["bg"]?.string ?? "#ffffff"
        fg = v?["fg"]?.string ?? "#1f1f1f"
        accent = v?["accent"]?.string ?? "#2a62d1"
        font = v?["font"]?.string ?? "sans"
    }

    var bgColor: Color { Color(slidesHex: bg) ?? Color.white }
    var fgColor: Color { Color(slidesHex: fg) ?? Color.black }
    var accentColor: Color { Color(slidesHex: accent) ?? Color.blue }
    var design: Font.Design {
        switch font {
        case "serif": return .serif
        case "mono": return .monospaced
        default: return .default
        }
    }
}

struct SlideElement: Identifiable, Equatable {
    var id: String
    var kind: String
    var role: String?
    var x: Double
    var y: Double
    var w: Double
    var h: Double
    /// The inline HTML subset of Docs (b, i, u, s, code, a, span, br).
    var text: String
    var style: [String: JSONValue]
    var src: String
    var alt: String
    var chart: JSONValue?
    /// A table element's cells (plain text, the first row is the header).
    var rows: [[String]]

    init(id: String, kind: String, x: Double, y: Double, w: Double, h: Double, text: String = "", style: [String: JSONValue] = [:], src: String = "", chart: JSONValue? = nil,
         rows: [[String]] = []) {
        self.id = id; self.kind = kind; self.role = nil
        self.x = x; self.y = y; self.w = w; self.h = h
        self.text = text; self.style = style; self.src = src; self.alt = ""; self.chart = chart
        self.rows = rows
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        kind = v["kind"]?.string ?? "text"
        role = v["role"]?.string
        x = v["x"]?.double ?? 0
        y = v["y"]?.double ?? 0
        w = v["w"]?.double ?? 100
        h = v["h"]?.double ?? 100
        text = v["text"]?.string ?? ""
        style = v["style"]?.object ?? [:]
        src = v["src"]?.string ?? ""
        alt = v["alt"]?.string ?? ""
        chart = v["chart"]
        rows = (v["rows"]?.array ?? []).map { r in (r.array ?? []).map { $0.string ?? "" } }
    }

    var json: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "kind": .string(kind), "x": .number(x.rounded()), "y": .number(y.rounded()),
                                      "w": .number(w.rounded()), "h": .number(h.rounded()), "style": .object(style)]
        if let role { o["role"] = .string(role) }
        if kind == "text" || kind == "shape" { o["text"] = .string(text) }
        if kind == "image" || kind == "video" { o["src"] = .string(src); o["alt"] = .string(alt) }
        if kind == "chart", let chart { o["chart"] = chart }
        if kind == "table" { o["rows"] = .array(rows.map { r in JSONValue.array(r.map { JSONValue.string($0) }) }) }
        return .object(o)
    }

    var size: Double { style["size"]?.double ?? 32 }
    var bold: Bool { style["bold"]?.bool ?? false }
    var italic: Bool { style["italic"]?.bool ?? false }
    var align: String { style["align"]?.string ?? "left" }
    var list: String? { style["list"]?.string }
    var shape: String { style["shape"]?.string ?? "rect" }
    var isTexty: Bool { kind == "text" || kind == "shape" }

    func color(_ theme: SlideTheme) -> Color {
        if let c = style["color"]?.string, let color = Color(slidesHex: c) { return color }
        return theme.fgColor
    }

    func fill(_ theme: SlideTheme) -> Color? {
        guard let f = style["fill"]?.string else { return nil }
        if f == "accent" { return theme.accentColor }
        return Color(slidesHex: f)
    }
}

struct Slide: Identifiable, Equatable {
    var id: String
    var layout: String
    var elements: [SlideElement]
    var notes: String

    init(id: String, layout: String, elements: [SlideElement], notes: String) {
        self.id = id; self.layout = layout; self.elements = elements; self.notes = notes
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        layout = v["layout"]?.string ?? "blank"
        elements = (v["elements"]?.array ?? []).compactMap { SlideElement($0) }
        notes = v["notes"]?.string ?? ""
    }

    var json: JSONValue {
        .object(["id": .string(id), "layout": .string(layout), "elements": .array(elements.map { $0.json }), "notes": .string(notes)])
    }

    /// A copy with new ids (Duplicate, a new slide from a layout).
    func renewed() -> Slide {
        var copy = self
        copy.id = SlidesText.newId("s")
        copy.elements = elements.map { e in var n = e; n.id = SlidesText.newId("e"); return n }
        return copy
    }

    var titleText: String {
        let t = elements.first { $0.role == "title" }.map { SlidesText.plain($0.text) } ?? ""
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

struct SlideDeck: Equatable {
    var theme = SlideTheme()
    var slides: [Slide] = []

    init() {}

    init(_ v: JSONValue?) {
        theme = SlideTheme(v?["theme"])
        slides = (v?["slides"]?.array ?? []).compactMap { Slide($0) }
    }
}

struct SlideComment: Identifiable, Equatable {
    struct Message: Identifiable, Equatable {
        var id: String
        var agent: Bool
        var name: String
        var text: String
    }
    var id: String
    var slide: String
    var element: String
    var resolved: Bool
    var messages: [Message]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        slide = v["slide"]?.string ?? ""
        element = v["element"]?.string ?? ""
        resolved = v["resolved"]?.bool ?? false
        messages = (v["messages"]?.array ?? []).compactMap { m in
            guard let mid = m["id"]?.string else { return nil }
            return Message(id: mid, agent: m["author"]?.string == "agent", name: m["name"]?.string ?? "", text: m["text"]?.string ?? "")
        }
    }
}

/// Text helpers: the inline HTML subset to plain text and to a styled Text, and back.
enum SlidesText {
    static func newId(_ prefix: String) -> String {
        let hex = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        return prefix + String(hex.prefix(10))
    }

    static func unescape(_ s: String) -> String {
        s.replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&amp;", with: "&")
    }

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    /// Plain text, lines split by newlines.
    static func plain(_ html: String) -> String {
        let lines = html.replacingOccurrences(of: "<br>", with: "\n")
        let stripped = lines.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        return unescape(stripped)
    }

    /// Plain text typed in the editor back to the subset (lines joined by <br>).
    static func html(_ plain: String) -> String {
        plain.components(separatedBy: "\n").map { escape($0) }.joined(separator: "<br>")
    }

    /// Whether the HTML holds formatting beyond line breaks (editing it as plain text would drop it).
    static func hasFormatting(_ html: String) -> Bool {
        html.replacingOccurrences(of: "<br>", with: "").range(of: "<[a-z]", options: .regularExpression) != nil
    }

    /// One line of the subset as a styled Text: bold, italic, underline, strike and code.
    static func styled(_ html: String) -> Text {
        var out = Text("")
        var bold = 0, italic = 0, underline = 0, strike = 0, code = 0
        var rest = Substring(html)
        func emit(_ s: String) {
            if s.isEmpty { return }
            var t = Text(unescape(s))
            if bold > 0 { t = t.bold() }
            if italic > 0 { t = t.italic() }
            if underline > 0 { t = t.underline() }
            if strike > 0 { t = t.strikethrough() }
            if code > 0 { t = t.monospaced() }
            out = out + t
        }
        while !rest.isEmpty {
            guard let open = rest.firstIndex(of: "<") else { emit(String(rest)); break }
            emit(String(rest[rest.startIndex..<open]))
            guard let close = rest[open...].firstIndex(of: ">") else { emit(String(rest[open...])); break }
            let tag = rest[rest.index(after: open)..<close].lowercased()
            let closing = tag.hasPrefix("/")
            let name = String(tag.drop { $0 == "/" }.prefix { $0.isLetter })
            let delta = closing ? -1 : 1
            switch name {
            case "b": bold = max(0, bold + delta)
            case "i": italic = max(0, italic + delta)
            case "u": underline = max(0, underline + delta)
            case "s": strike = max(0, strike + delta)
            case "code": code = max(0, code + delta)
            default: break
            }
            rest = rest[rest.index(after: close)...]
        }
        return out
    }

    /// An image from a data: URL.
    static func dataImage(_ src: String) -> UIImage? {
        guard src.hasPrefix("data:image"), let comma = src.range(of: "base64,") else { return nil }
        let key = NSString(string: String(src.suffix(64)) + String(src.count))
        if let hit = images.object(forKey: key) { return hit }
        guard let data = Data(base64Encoded: String(src[comma.upperBound...])), let image = UIImage(data: data) else { return nil }
        images.setObject(image, forKey: key)
        return image
    }
    private static let images = NSCache<NSString, UIImage>()
}

extension Color {
    /// #rgb or #rrggbb; nil for anything else.
    init?(slidesHex value: String) {
        var hex = value.trimmingCharacters(in: .whitespaces)
        guard hex.hasPrefix("#") else { return nil }
        hex.removeFirst()
        if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
        guard hex.count == 6, let n = UInt32(hex, radix: 16) else { return nil }
        self.init(red: Double((n >> 16) & 0xff) / 255, green: Double((n >> 8) & 0xff) / 255, blue: Double(n & 0xff) / 255)
    }
}
