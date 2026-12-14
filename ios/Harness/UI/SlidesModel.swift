import SwiftUI

// The Slides format (artifacts/kinds/slides.js), read and written by the native editor
// (SlidesEditorView.swift): a theme and slides of elements placed in a 1600 x 900 space.

struct SlideTheme: Equatable {
    var name: String = "light"
    var bg: String = "#ffffff"
    var fg: String = "#1f1f1f"
    var accent: String = "#2a62d1"
    var font: String = "sans"
    /// The heading font (sans, serif, mono, grotesk, rounded) when it differs from `font`.
    var heading: String?

    init() {}

    init(_ v: JSONValue?) {
        name = v?["name"]?.string ?? "light"
        bg = v?["bg"]?.string ?? "#ffffff"
        fg = v?["fg"]?.string ?? "#1f1f1f"
        accent = v?["accent"]?.string ?? "#2a62d1"
        font = v?["font"]?.string ?? "sans"
        heading = v?["heading"]?.string
    }

    /// The order of the built-in themes in the Theme menu, as the web's (slides.js THEMES).
    static let order = ["light", "dark", "warm", "ocean", "forest", "mono", "paper", "slate", "midnight", "studio"]

    /// Themes in the menu's order: the built-in ones first, then any other by name.
    static func ordered(_ themes: [SlideTheme]) -> [SlideTheme] {
        themes.sorted { a, b in
            let x = order.firstIndex(of: a.name) ?? order.count, y = order.firstIndex(of: b.name) ?? order.count
            return x == y ? a.name < b.name : x < y
        }
    }

    var bgColor: Color { Color(slidesHex: bg) ?? Color.white }
    var fgColor: Color { Color(slidesHex: fg) ?? Color.black }
    var accentColor: Color { Color(slidesHex: accent) ?? Color.blue }
    var design: Font.Design { SlideLook.design(font) }
}

/// Colours as slides.js computes them: #hex mixes, WCAG contrast, the ink that reads on a background.
enum SlideColor {
    static func rgb(_ hex: String) -> [Double] {
        var v = String(hex.trimmingCharacters(in: .whitespaces).dropFirst())
        if v.count == 3 { v = v.map { "\($0)\($0)" }.joined() }
        let chars = Array(v)
        return [0, 2, 4].map { i in
            guard i + 2 <= chars.count, let n = Int(String(chars[i..<(i + 2)]), radix: 16) else { return 0 }
            return Double(n)
        }
    }

    static func hex(_ c: [Double]) -> String {
        "#" + c.map { v in
            let n = Int(max(0, min(255, v)).rounded())
            let h = String(n, radix: 16)
            return h.count == 1 ? "0" + h : h
        }.joined()
    }

    /// a mixed toward b by t (0 to 1), as #rrggbb.
    static func mix(_ a: String, _ b: String, _ t: Double) -> String {
        let x = rgb(a), y = rgb(b)
        return hex((0..<3).map { x[$0] + (y[$0] - x[$0]) * t })
    }

    static func luminance(_ hex: String) -> Double {
        let c = rgb(hex).map { v -> Double in
            let s = v / 255
            return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }

    /// The WCAG contrast ratio of two #hex colours (1 to 21).
    static func contrast(_ a: String, _ b: String) -> Double {
        let x = luminance(a), y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// Near white or near black, whichever reads better on bg.
    static func ink(on bg: String) -> String {
        contrast(bg, "#ffffff") >= contrast(bg, "#161616") ? "#ffffff" : "#161616"
    }

    static func isHex(_ v: String) -> Bool { Color(slidesHex: v) != nil }
}

/// How a deck, or one slide, looks (slides.js deckLook and slideLook): the theme, or the deck's design
/// system over it; a slide's own background (invert, accent, muted, #hex) gives text and accent
/// colours that read on it. Colours are #hex; fonts are the theme's keys (sans, serif, mono, grotesk,
/// rounded) or a design system's font names.
struct SlideLook: Equatable {
    var bg: String
    var fg: String
    var accent: String
    var primary: String
    var muted: String
    var soft: String
    var bodyFont: String
    var headingFont: String
    /// A design system's font families (the first name is used), nil with a theme.
    var bodyFamily: String?
    var headingFamily: String?
    /// The corner radius of rounded shapes, in slide units.
    var radius: Double
    /// The design system's name, nil when the theme draws the deck.
    var system: String?

    init(theme: SlideTheme, system: JSONValue? = nil) {
        if let s = system, let colors = s["colors"]?.object {
            func hex(_ key: String, _ fallback: String) -> String {
                if let v = colors[key]?.string, SlideColor.isHex(v) { return v.lowercased() }
                return fallback
            }
            bg = hex("background", "#ffffff")
            fg = hex("text", "#1f1f1f")
            accent = hex("accent", "#2a62d1")
            primary = hex("primary", fg)
            muted = hex("muted", "#f3f3f3")
            soft = SlideColor.mix(fg, bg, 0.32)
            let body = s["fonts"]?["body"]?.string ?? ""
            let heading = s["fonts"]?["heading"]?.string ?? ""
            bodyFamily = body.isEmpty ? nil : body
            headingFamily = heading.isEmpty ? bodyFamily : heading
            bodyFont = Self.kind(body)
            headingFont = Self.kind(heading.isEmpty ? body : heading)
            radius = (s["radius"]?.double ?? 8) * 2
            self.system = s["name"]?.string ?? "Design system"
        } else {
            bg = theme.bg; fg = theme.fg; accent = theme.accent; primary = theme.fg
            muted = SlideColor.mix(theme.bg, theme.fg, 0.07)
            soft = SlideColor.mix(theme.fg, theme.bg, 0.32)
            bodyFont = theme.font
            headingFont = theme.heading ?? theme.font
            bodyFamily = nil; headingFamily = nil
            radius = 24
            self.system = nil
        }
    }

    /// A design system font name as one of the theme's font keys (for the look of system fonts that are missing).
    static func kind(_ name: String) -> String {
        let n = name.lowercased()
        if n.contains("mono") || n.contains("courier") || n.contains("menlo") { return "mono" }
        let serifs = ["serif", "georgia", "times", "garamond", "playfair", "merriweather", "lora"]
        if serifs.contains(where: { n.contains($0) }) && !n.contains("sans") { return "serif" }
        return "sans"
    }

    static func design(_ key: String) -> Font.Design {
        switch key {
        case "serif": return .serif
        case "mono": return .monospaced
        case "rounded": return .rounded
        default: return .default
        }
    }

    /// How one slide looks: this look, or the slide's own background with colours that read on it.
    func on(_ slide: Slide?) -> SlideLook {
        guard let raw = slide?.bg, !raw.isEmpty, raw != "default" else { return self }
        var out = self
        if raw == "muted" {
            out.bg = muted
            out.muted = SlideColor.mix(muted, fg, 0.08)
            return out
        }
        let b = raw == "invert" ? fg : raw == "accent" ? accent : raw
        guard SlideColor.isHex(b) else { return self }
        let f = raw == "invert" ? bg : SlideColor.contrast(fg, b) >= 4.5 ? fg : SlideColor.contrast(bg, b) >= 4.5 ? bg : SlideColor.ink(on: b)
        out.bg = b
        out.fg = f
        out.primary = SlideColor.contrast(primary, b) >= 4.5 ? primary : f
        out.accent = raw != "accent" && SlideColor.contrast(accent, b) >= 3 ? accent : f
        out.muted = SlideColor.mix(b, f, 0.1)
        out.soft = SlideColor.mix(f, b, 0.3)
        return out
    }

    /// A style colour: accent, primary or muted from the look, or a #hex.
    func paint(_ v: String?) -> String? {
        switch v {
        case "accent"?: return accent
        case "primary"?: return primary
        case "muted"?: return muted
        case let hex? where SlideColor.isHex(hex): return hex
        default: return nil
        }
    }

    /// The colour of an element's text: its own, or its role's (slides.js textColor).
    func textColor(_ e: SlideElement) -> String {
        if let c = paint(e.style["color"]?.string) { return c }
        if e.role == "stat" { return accent }
        if e.role == "caption" { return soft }
        if (e.role == "title" || e.role == "card"), system != nil { return primary }
        return fg
    }

    /// The font of a text: the heading font for titles, subtitles, quotes, big numbers and card titles.
    func font(size: CGFloat, bold: Bool, italic: Bool, heading: Bool) -> Font {
        let family = heading ? headingFamily : bodyFamily
        let key = heading ? headingFont : bodyFont
        var f: Font
        if let family, let first = family.split(separator: ",").first {
            let name = first.trimmingCharacters(in: CharacterSet(charactersIn: " '\""))
            f = Font.custom(name, size: size).weight(bold ? .bold : .regular)
        } else if key == "grotesk" {
            f = Font.custom("Helvetica Neue", size: size).weight(bold ? .bold : .regular)
        } else {
            f = Font.system(size: size, weight: bold ? .bold : .regular, design: Self.design(key))
        }
        return italic ? f.italic() : f
    }

    func color(_ hex: String) -> Color { Color(slidesHex: hex) ?? Color.gray }
    var bgColor: Color { color(bg) }
    var fgColor: Color { color(fg) }
    var accentColor: Color { color(accent) }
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
    var isTexty: Bool { kind == "text" || (kind == "shape" && shape != "arrow" && shape != "line") }
    /// Set in the heading font: titles, subtitles, quotes, big numbers and card titles (slides.js headingRole).
    var isHeading: Bool { ["title", "subtitle", "quote", "stat", "card"].contains(role ?? "") }

    func color(_ look: SlideLook) -> Color { look.color(look.textColor(self)) }

    func fill(_ look: SlideLook) -> Color? {
        look.paint(style["fill"]?.string).map { look.color($0) }
    }
}

struct Slide: Identifiable, Equatable {
    var id: String
    var layout: String
    var elements: [SlideElement]
    var notes: String
    /// Its own background: invert, accent, muted or a #hex; nil is the deck's.
    var bg: String?
    /// fade or push when Present moves onto it; nil is none.
    var transition: String?
    /// Present shows its elements (and list lines) one click at a time.
    var build = false

    init(id: String, layout: String, elements: [SlideElement], notes: String) {
        self.id = id; self.layout = layout; self.elements = elements; self.notes = notes
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        layout = v["layout"]?.string ?? "blank"
        elements = (v["elements"]?.array ?? []).compactMap { SlideElement($0) }
        notes = v["notes"]?.string ?? ""
        bg = v["bg"]?.string
        transition = v["transition"]?.string
        build = v["build"]?.bool ?? false
    }

    var json: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "layout": .string(layout), "elements": .array(elements.map { $0.json }), "notes": .string(notes)]
        if let bg { o["bg"] = .string(bg) }
        if let transition { o["transition"] = .string(transition) }
        if build { o["build"] = .bool(true) }
        return .object(o)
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
    /// "4:3", or nil for 16:9.
    var size: String?
    /// The deck's copy of its design system (slides.js cleanSystem), nil without one.
    var system: JSONValue?

    init() {}

    init(_ v: JSONValue?) {
        theme = SlideTheme(v?["theme"])
        slides = (v?["slides"]?.array ?? []).compactMap { Slide($0) }
        size = v?["size"]?.string == "4:3" ? "4:3" : nil
        if let s = v?["system"], s.object != nil { system = s }
    }

    /// The width of the slides in their coordinate space: 1600 (16:9) or 1200 (4:3); the height is always 900.
    var width: Double { Self.widthOf(size) }
    static func widthOf(_ size: String?) -> Double { size == "4:3" ? 1200 : 1600 }

    /// Changes the deck to 16:9 or 4:3: every element keeps its place and width in proportion (slides.js resize).
    mutating func resize(to newSize: String) {
        let from = width, to = Self.widthOf(newSize)
        size = newSize == "4:3" ? "4:3" : nil
        guard from != to else { return }
        for i in slides.indices {
            for j in slides[i].elements.indices {
                slides[i].elements[j].x = (slides[i].elements[j].x * to / from).rounded()
                slides[i].elements[j].w = max(10, (slides[i].elements[j].w * to / from).rounded())
            }
        }
    }
}

/// The click steps of a slide built step by step (slides.client.js buildSteps). The title, the
/// subtitle and lines show at once; every other element is a step, each line of a list its own step;
/// what sits on a shape shows with the shape, and a caption with the big number above it.
struct SlideBuild: Equatable {
    enum Step: Equatable {
        case one(Int)
        case lines([Int])
    }
    var map: [String: Step] = [:]
    var count = 0

    init(_ slide: Slide?) {
        guard let slide, slide.build else { return }
        var n = 0
        var boxes: [(x: Double, y: Double, w: Double, h: Double, step: Int)] = []
        var prev: SlideElement?
        for e in slide.elements {
            if e.role == "title" || e.role == "subtitle" || (e.kind == "shape" && e.shape == "line") { prev = e; continue }
            if let host = boxes.first(where: { e.x >= $0.x - 2 && e.y >= $0.y - 2 && e.x + e.w <= $0.x + $0.w + 2 && e.y + e.h <= $0.y + $0.h + 2 }) {
                map[e.id] = .one(host.step)
            } else if e.role == "caption", let p = prev, p.role == "stat", case .one(let at)? = map[p.id] {
                map[e.id] = .one(at)
            } else if e.kind == "text", e.list != nil {
                let lines = e.text.components(separatedBy: "<br>").filter { !SlidesText.plain($0).trimmingCharacters(in: .whitespaces).isEmpty }
                if lines.isEmpty { n += 1; map[e.id] = .one(n) } else { map[e.id] = .lines(lines.map { _ in n += 1; return n }) }
            } else {
                n += 1
                map[e.id] = .one(n)
                if e.kind == "shape" && e.shape != "arrow" { boxes.append((e.x, e.y, e.w, e.h, n)) }
            }
            prev = e
        }
        count = n
    }

    /// Whether the element is hidden at a click step (its first step not reached yet).
    func hides(_ id: String, at step: Int) -> Bool {
        switch map[id] {
        case .one(let s)?: return s > step
        case .lines(let all)?: return (all.first ?? 0) > step
        case nil: return false
        }
    }

    /// For a list built line by line, which of its lines are hidden at a click step.
    func hiddenLines(_ id: String, at step: Int) -> [Bool]? {
        if case .lines(let all)? = map[id] { return all.map { $0 > step } }
        return nil
    }
}

/// Where a show is: the slide, its click step, and the way it last moved (1 forward, -1 back, 0 at the start).
struct SlidePresentAt: Equatable {
    var index: Int
    var step = 0
    var dir = 0

    /// The next click step, then the next slide (its steps hidden); at the end, the same place.
    func forward(_ slides: [Slide]) -> SlidePresentAt {
        guard slides.indices.contains(index) else { return self }
        if step < SlideBuild(slides[index]).count { return SlidePresentAt(index: index, step: step + 1, dir: dir) }
        if index < slides.count - 1 { return SlidePresentAt(index: index + 1, step: 0, dir: 1) }
        return self
    }

    /// The step before, then the slide before with all of its steps shown.
    func back(_ slides: [Slide]) -> SlidePresentAt {
        guard slides.indices.contains(index) else { return self }
        if step > 0 { return SlidePresentAt(index: index, step: step - 1, dir: dir) }
        if index > 0 { return SlidePresentAt(index: index - 1, step: SlideBuild(slides[index - 1]).count, dir: -1) }
        return self
    }

    /// What the next click shows: the same slide one step on, or the next slide; nil at the end of the deck.
    func next(_ slides: [Slide]) -> SlidePresentAt? {
        let n = forward(slides)
        return n == self ? nil : n
    }

    var isStart: Bool { index == 0 && step == 0 }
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

    /// A deck title as a file name (Download): no path or reserved characters, at most 120 characters.
    static func fileName(_ title: String) -> String {
        let bad = CharacterSet(charactersIn: "\\/:*?\"<>|").union(.controlCharacters)
        let cleaned = title.unicodeScalars.map { bad.contains($0) ? " " : String($0) }.joined()
        let one = cleaned.split(whereSeparator: { $0 == " " }).joined(separator: " ")
        let short = String(one.prefix(120)).trimmingCharacters(in: .whitespaces)
        return short.isEmpty ? "Deck" : short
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
