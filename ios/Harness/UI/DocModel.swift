import SwiftUI

// The doc format of artifacts/docs.js, as the native Docs editor (DocEditorView.swift) reads and
// writes it: {format: 'vx-doc', v: 1, wide?, tab?, blocks: [{id, t, html | text | rows | src | chart, ...}],
// tabs?: [{id, name, blocks}]}. The first tab keeps its blocks in `blocks` and its name in `tab`;
// further tabs are in `tabs` (Artifacts 1.1.0; an older server sends one tab only).
// Besides the classic blocks: title and small (text styles), toggle ({t: 'toggle', html: the
// summary, body: plain text}), toc (a table of contents drawn from the headings), date ({value:
// an ISO day}), diagram ({src: a Mermaid flowchart}, drawn by the server) and pending ({html:
// what the agent is writing there}, a placeholder its answer replaces).
// Text blocks keep a small inline HTML subset (b, i, u, s, code, a href, span color and
// background-color, br); DocHTML turns it into an attributed string for the text views and back.

// MARK: - Blocks

struct DocChartSeries: Equatable {
    var name: String
    var values: [Double]
}

/// A chart block's data: kind (bar, line, area, pie), title, labels and up to 8 series.
struct DocChart: Equatable {
    var kind: String = "bar"
    var title: String = ""
    var labels: [String] = []
    var series: [DocChartSeries] = []
    var unit: String = ""

    init() {}

    init(_ v: JSONValue?) {
        kind = v?["kind"]?.string ?? "bar"
        title = v?["title"]?.string ?? ""
        labels = (v?["labels"]?.array ?? []).map { $0.string ?? "" }
        series = (v?["series"]?.array ?? []).map { s in
            DocChartSeries(name: s["name"]?.string ?? "", values: (s["values"]?.array ?? []).map { $0.double ?? 0 })
        }
        unit = v?["unit"]?.string ?? ""
    }

    var json: JSONValue {
        var o: [String: JSONValue] = [
            "kind": .string(kind), "title": .string(title),
            "labels": .array(labels.map { JSONValue.string($0) }),
            "series": .array(series.map { s in
                JSONValue.object(["name": .string(s.name), "values": .array(s.values.map { JSONValue.number($0) })])
            }),
        ]
        if !unit.isEmpty { o["unit"] = .string(unit) }
        return .object(o)
    }
}

/// One block of a doc. Only the fields of its type are sent back.
struct DocBlock: Identifiable, Equatable {
    var id: String
    var t: String
    var html: String = ""
    var text: String = ""
    var lang: String = ""
    var indent: Int = 0
    var checked: Bool = false
    var align: String = ""
    var rows: [[String]] = []
    var header: Bool = true
    var src: String = ""
    var alt: String = ""
    var caption: String = ""
    var width: Int = 0
    var chart: DocChart?
    /// A toggle's hidden text (plain).
    var body: String = ""
    /// A date block's day (YYYY-MM-DD).
    var value: String = ""

    static let textTypes: Set<String> = ["p", "title", "h1", "h2", "h3", "small", "ul", "ol", "todo", "quote", "toggle"]
    static let listTypes: Set<String> = ["ul", "ol", "todo"]
    static let alignable: Set<String> = ["p", "title", "h1", "h2", "h3", "small", "quote"]
    /// The blocks a table of contents lists.
    static let headingTypes: Set<String> = ["title", "h1", "h2", "h3"]
    /// Blocks drawn whole (no caret inside): the editor moves or deletes them as one.
    static let atomicTypes: Set<String> = ["hr", "image", "chart", "diagram", "table", "code", "toc", "date", "pending"]

    init(id: String = DocBlock.newId(), t: String) {
        self.id = id
        self.t = t
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, let t = v["t"]?.string else { return nil }
        self.id = id
        self.t = t
        html = v["html"]?.string ?? ""
        text = v["text"]?.string ?? ""
        lang = v["lang"]?.string ?? ""
        indent = v["indent"]?.int ?? 0
        checked = v["checked"]?.bool ?? false
        align = v["align"]?.string ?? ""
        rows = (v["rows"]?.array ?? []).map { r in (r.array ?? []).map { $0.string ?? "" } }
        header = v["header"]?.bool ?? true
        src = v["src"]?.string ?? ""
        alt = v["alt"]?.string ?? ""
        caption = v["caption"]?.string ?? ""
        width = v["width"]?.int ?? 0
        chart = t == "chart" ? DocChart(v["chart"]) : nil
        body = v["body"]?.string ?? ""
        value = v["value"]?.string ?? ""
    }

    var isText: Bool { DocBlock.textTypes.contains(t) }
    var isList: Bool { DocBlock.listTypes.contains(t) }

    var json: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "t": .string(t)]
        if isText || t == "pending" { o["html"] = .string(html) }
        if isList { o["indent"] = .number(Double(indent)) }
        if t == "todo" { o["checked"] = .bool(checked) }
        if DocBlock.alignable.contains(t) && !align.isEmpty { o["align"] = .string(align) }
        switch t {
        case "code":
            o["text"] = .string(text)
            o["lang"] = .string(lang)
        case "table":
            o["rows"] = .array(rows.map { r in JSONValue.array(r.map { JSONValue.string($0) }) })
            o["header"] = .bool(header)
        case "image":
            o["src"] = .string(src)
            o["alt"] = .string(alt)
            o["caption"] = .string(caption)
            if width > 0 { o["width"] = .number(Double(width)) }
        case "chart":
            o["chart"] = (chart ?? DocChart()).json
        case "toggle":
            o["body"] = .string(body)
        case "diagram":
            o["src"] = .string(src)
        case "date":
            if !value.isEmpty { o["value"] = .string(value) }
        default:
            break
        }
        return .object(o)
    }

    /// A fresh block id, as the server's newId: "b" and 10 hex digits.
    static func newId() -> String {
        let hex = Array("0123456789abcdef")
        var out = "b"
        for _ in 0..<10 { out.append(hex[Int.random(in: 0..<hex.count)]) }
        return out
    }
}

extension DocChart {
    /// A new chart, as the web editor's: the person edits its data at once.
    static var starter: DocChart {
        var c = DocChart()
        c.title = "Chart title"
        c.labels = ["Q1", "Q2", "Q3", "Q4"]
        c.series = [DocChartSeries(name: "Series 1", values: [12, 18, 15, 22])]
        return c
    }

    static let kinds: [(String, String)] = [("bar", "Bars"), ("line", "Line"), ("area", "Area"), ("pie", "Pie")]
    static let csvHint = "First row: a blank, then series names. Then a row per label."

    /// The data as the person edits it (the web editor's chartCsv): a header row (a blank, then the
    /// series names) and a row per label.
    var csv: String {
        var rows: [[String]] = [[""] + series.map { $0.name }]
        for (i, label) in labels.enumerated() {
            rows.append([label] + series.map { DocChart.number(i < $0.values.count ? $0.values[i] : 0) })
        }
        return rows.map { $0.joined(separator: ", ") }.joined(separator: "\n")
    }

    /// A number as JavaScript writes it: 12, 1.5.
    static func number(_ v: Double) -> String {
        if v.isFinite, v == v.rounded(), abs(v) < 1e15 { return String(Int64(v)) }
        return String(v)
    }

    /// The edited data back to a chart (the web editor's csvChart); nil without a header row and a row of values.
    static func fromCSV(_ text: String, base: DocChart) -> DocChart? {
        let rows = text.split(separator: "\n", omittingEmptySubsequences: false).map { line in
            line.split(omittingEmptySubsequences: false, whereSeparator: { (c: Character) -> Bool in c == "\t" || c == "," })
                .map { $0.trimmingCharacters(in: .whitespaces) }
        }.filter { r in r.contains { !$0.isEmpty } }
        guard rows.count >= 2 else { return nil }
        let body = Array(rows.dropFirst())
        let header = Array(rows[0].dropFirst())
        let names = header.enumerated().filter { i, x in
            !x.isEmpty || body.contains { r in i + 1 < r.count && !r[i + 1].isEmpty }
        }.map { $0.element }
        var out = base
        out.labels = body.map { $0.first ?? "" }
        out.series = (names.isEmpty ? ["Series 1"] : names).enumerated().map { k, name in
            DocChartSeries(name: name.isEmpty ? "Series \(k + 1)" : name, values: body.map { r in
                let cell = k + 1 < r.count ? r[k + 1] : ""
                let digits = cell.filter { "0123456789.eE+-".contains($0) }
                return Double(digits) ?? 0
            })
        }
        return out
    }
}

// MARK: - Tabs

/// One tab of a doc: the first is always "main" (the doc's own `blocks`), the others come from `tabs`.
struct DocTab: Identifiable, Equatable {
    static let main = "main"
    static let maxTabs = 20

    var id: String
    var name: String
    var blocks: [DocBlock]

    var isMain: Bool { id == DocTab.main }

    /// Every tab of a doc's JSON, the first one included; never empty, and no tab without a block.
    static func all(_ d: JSONValue) -> [DocTab] {
        func blocksOf(_ v: JSONValue?) -> [DocBlock] {
            let list = (v?.array ?? []).compactMap(DocBlock.init)
            return list.isEmpty ? [DocBlock(t: "p")] : list
        }
        let firstName = (d["tab"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var out = [DocTab(id: main, name: firstName.isEmpty ? "Tab 1" : firstName, blocks: blocksOf(d["blocks"]))]
        for (k, t) in (d["tabs"]?.array ?? []).enumerated() {
            guard let tid = t["id"]?.string, !tid.isEmpty, tid != main, !out.contains(where: { $0.id == tid }) else { continue }
            let name = (t["name"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            out.append(DocTab(id: tid, name: name.isEmpty ? "Tab \(k + 2)" : name, blocks: blocksOf(t["blocks"])))
        }
        return out
    }

    /// A fresh tab id, as the server's newTabId: "t" and 8 hex digits.
    static func newId() -> String {
        let hex = Array("0123456789abcdef")
        var out = "t"
        for _ in 0..<8 { out.append(hex[Int.random(in: 0..<hex.count)]) }
        return out
    }

    /// A tab name as the server keeps it: one line, at most 80 characters.
    static func clean(_ name: String) -> String {
        String(name.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").prefix(80))
    }
}

// MARK: - Asking Vertex

/// What "Edit with Vertex" is about: the blocks from `blockId` to `lastBlockId`, the selected text,
/// and whether only part of the block's text is selected.
struct DocAskTarget: Equatable {
    var blockId: String
    var lastBlockId: String
    var quote: String
    var partial: Bool

    /// The Ask bar's placeholder, as the web editor's.
    var placeholder: String {
        guard !quote.isEmpty else { return "Edit with Vertex: this block" }
        let short = quote.count > 40 ? String(quote.prefix(40)) + "\u{2026}" : quote
        return "Edit with Vertex: \"" + short + "\""
    }
}

/// "@Vertex ..." typed at an empty line (the web editor's ASK_LINE): Return asks the agent to
/// write its answer there.
enum DocAskLine {
    /// The request after "@Vertex" (or "@Claude"), trimmed; nil when the line is not an ask line.
    static func request(_ plain: String) -> String? {
        let text = plain.drop { $0.isWhitespace }
        let lower = text.lowercased()
        for name in ["@vertex", "@claude"] where lower.hasPrefix(name) {
            let rest = text.dropFirst(name.count)
            // A whole word: "@Vertexx" is not a mention.
            if let next = rest.first, next.isLetter || next.isNumber || next == "_" { return nil }
            let request = rest.drop { $0.isWhitespace || $0 == "," || $0 == ":" }
            return String(request).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return nil
    }
}

// MARK: - Diagrams

/// A diagram block's picture: the server draws its Mermaid flowchart as SVG (the doc's `charts`,
/// by block id); the editor shows it in a small web view.
enum DocDiagram {
    /// A new diagram's text, as the web editor's.
    static let starter = "flowchart LR\n  A[Start] --> B{Decision}\n  B -- yes --> C[Do it]\n  B -- no --> D[Rethink]"
    static let hint = "Mermaid flowchart: A[Box] --> B{Choice}, B -- yes --> C(Round)"

    /// The drawing's size from its viewBox; nil when it has none.
    static func size(_ svg: String) -> CGSize? {
        guard let box = DocHTML.attribute(svg, "viewBox") else { return nil }
        let n = box.split(whereSeparator: { $0 == " " || $0 == "," }).compactMap { Double($0) }
        guard n.count == 4, n[2] > 0, n[3] > 0 else { return nil }
        return CGSize(width: n[2], height: n[3])
    }

    /// The width the server asks for (its `width` attribute), or the viewBox's.
    static func shownWidth(_ svg: String) -> CGFloat? {
        guard let open = svg.range(of: ">") else { return size(svg).map { $0.width } }
        let tag = String(svg[..<open.lowerBound])
        if let w = DocHTML.attribute(tag, " width").flatMap(Double.init), w > 0 { return CGFloat(w) }
        return size(svg).map { $0.width }
    }

    /// The SVG as a page of its own, in the doc's colours, light or dark.
    static func page(_ svg: String) -> String {
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>:root{color-scheme:light dark;--vxd-diagram-bg:#fff}html,body{margin:0;padding:0;background:transparent;color:#1f1f1f}"
            + "svg{display:block;width:100%;height:auto;margin:0 auto}"
            + "@media (prefers-color-scheme:dark){:root{--vxd-diagram-bg:#1e1e1e}body{color:#e6e6e6}}</style></head><body>"
            + svg + "</body></html>"
    }
}

// MARK: - Download

/// The Download menu: Word, Markdown, or a PDF made from the server's print page.
enum DocExportFormat: String, CaseIterable, Identifiable {
    case docx, md, pdf

    var id: String { rawValue }

    var title: String {
        switch self {
        case .docx: return "Word document (.docx)"
        case .md: return "Markdown (.md)"
        case .pdf: return "Print or save as PDF"
        }
    }

    var detail: String {
        switch self {
        case .docx: return "Headings, lists, tables, charts and diagrams"
        case .md: return "Plain text with formatting marks"
        case .pdf: return "The print page, as a PDF to print, save or share"
        }
    }

    var symbol: String {
        switch self {
        case .docx: return "doc.richtext"
        case .md: return "doc.plaintext"
        case .pdf: return "printer"
        }
    }

    /// The `format` of GET /api/artifacts/doc/export (a PDF is made here from the print page).
    var serverFormat: String { self == .pdf ? "html" : rawValue }
    /// The extension of the file the server sends.
    var serverExtension: String { self == .pdf ? "html" : rawValue }

    /// A file name from the doc's title, as doc-export.js `fileName`.
    static func fileName(_ title: String, ext: String) -> String {
        let banned = CharacterSet(charactersIn: "\\/:*?\"<>|").union(.controlCharacters)
        let parts = title.unicodeScalars.split(whereSeparator: { banned.contains($0) || CharacterSet.whitespacesAndNewlines.contains($0) })
        var base = parts.map { String(String.UnicodeScalarView($0)) }.joined(separator: " ")
        if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { base = "Untitled document" }
        base = String(base.prefix(120)).trimmingCharacters(in: .whitespaces)
        return (base.isEmpty ? "Document" : base) + "." + ext
    }
}

// MARK: - Comments and versions

struct DocMessage: Identifiable, Equatable {
    var id: String
    var author: String
    var name: String
    var text: String
    var at: Date?

    var isAgent: Bool { author == "agent" }
}

/// A comment thread on a block, anchored to the text the person selected (`quote`).
struct DocComment: Identifiable, Equatable {
    var id: String
    var blockId: String
    var quote: String
    var resolved: Bool
    var createdAt: Date?
    var messages: [DocMessage]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        blockId = v["blockId"]?.string ?? ""
        quote = v["quote"]?.string ?? ""
        resolved = v["resolved"]?.bool ?? false
        createdAt = Dates.parse(v["createdAt"])
        messages = (v["messages"]?.array ?? []).compactMap { m in
            guard let mid = m["id"]?.string else { return nil }
            return DocMessage(id: mid, author: m["author"]?.string ?? "person", name: m["name"]?.string ?? "",
                              text: m["text"]?.string ?? "", at: Dates.parse(m["at"]))
        }
    }
}

/// A version of the doc as the Versions menu lists it: who made it, its label, when.
struct DocVersion: Identifiable, Equatable {
    var id: String
    var number: Int
    var label: String
    var author: String
    var createdAt: Date?

    /// "You", "Vertex" or "".
    var authorName: String {
        switch author {
        case "agent": "Vertex"
        case "person": "You"
        default: ""
        }
    }
}

/// Where the caret goes next: a block and a UTF-16 offset (-1: the end). `serial` makes each request new.
struct DocFocus: Equatable {
    var id: String
    var offset: Int
    var serial: Int
}

/// A comment being written: on a block, about the selected text.
struct DocDraft: Equatable {
    var blockId: String
    var quote: String
}

/// The agent was asked (a comment's @Vertex, or Ask): shown until it answers.
struct DocWaiting: Equatable {
    var at: Date
    var commentId: String?
}

// MARK: - Inline HTML <-> attributed text

extension NSAttributedString.Key {
    static let vxBold = NSAttributedString.Key("vxBold")
    static let vxItalic = NSAttributedString.Key("vxItalic")
    static let vxUnderline = NSAttributedString.Key("vxUnderline")
    static let vxStrike = NSAttributedString.Key("vxStrike")
    static let vxCode = NSAttributedString.Key("vxCode")
    static let vxLink = NSAttributedString.Key("vxLink")
    static let vxColor = NSAttributedString.Key("vxColor")
    static let vxBack = NSAttributedString.Key("vxBack")
}

/// The formatting of a run of text, as the HTML subset can say it.
struct DocFormat: Equatable {
    var bold = false
    var italic = false
    var underline = false
    var strike = false
    var code = false
    var link: String?
    var color: String?
    var back: String?

    init() {}

    /// Read from the semantic keys of an attributed run (visual keys are ignored).
    init(_ attrs: [NSAttributedString.Key: Any]) {
        bold = (attrs[.vxBold] as? Bool) == true
        italic = (attrs[.vxItalic] as? Bool) == true
        underline = (attrs[.vxUnderline] as? Bool) == true
        strike = (attrs[.vxStrike] as? Bool) == true
        code = (attrs[.vxCode] as? Bool) == true
        link = attrs[.vxLink] as? String
        color = attrs[.vxColor] as? String
        back = attrs[.vxBack] as? String
    }

    var attributes: [NSAttributedString.Key: Any] {
        var a: [NSAttributedString.Key: Any] = [:]
        if bold { a[.vxBold] = true }
        if italic { a[.vxItalic] = true }
        if underline { a[.vxUnderline] = true }
        if strike { a[.vxStrike] = true }
        if code { a[.vxCode] = true }
        if let link { a[.vxLink] = link }
        if let color { a[.vxColor] = color }
        if let back { a[.vxBack] = back }
        return a
    }
}

/// How a text view draws its block.
enum DocTextRole: Equatable {
    case body, title, h1, h2, h3, small, quote, code, cell, header, caption, done

    /// The point size, following Dynamic Type (capped as Theme.scale), as text in the Claude app's editors does.
    var size: CGFloat { Theme.scale(designSize) }

    /// The size at the default text size, for `Font.scaled`, which applies the reader's text size itself.
    var designSize: CGFloat {
        #if os(macOS)
        let base: CGFloat = 15
        #else
        let base: CGFloat = 17
        #endif
        switch self {
        case .title: return base + 17
        case .h1: return base + 11
        case .h2: return base + 6
        case .h3: return base + 2
        case .code: return base - 3
        case .cell, .header: return base - 1
        case .caption, .small: return base - 3
        default: return base
        }
    }

    var weight: UIFont.Weight {
        switch self {
        case .title, .h1: return .bold
        case .h2, .h3, .header: return .semibold
        default: return .regular
        }
    }

    var mono: Bool { self == .code }
}

enum DocHTML {
    // ------------------------------------------------------------------ parsing

    /// The runs of inline HTML: text with its formatting. Unknown tags are dropped, their text kept.
    static func runs(_ html: String) -> [(text: String, format: DocFormat)] {
        var out: [(text: String, format: DocFormat)] = []
        var formats: [DocFormat] = [DocFormat()]
        var tags: [String] = []
        var buffer = ""
        let chars = Array(html)
        var i = 0

        func flush() {
            guard !buffer.isEmpty else { return }
            let text = unescape(buffer)
            let f = formats.last ?? DocFormat()
            if let last = out.last, last.format == f {
                out[out.count - 1].text += text
            } else {
                out.append((text: text, format: f))
            }
            buffer = ""
        }

        while i < chars.count {
            let c = chars[i]
            if c == "<", let close = chars[i...].firstIndex(of: ">") {
                var body = String(chars[(i + 1)..<close]).trimmingCharacters(in: .whitespaces)
                i = close + 1
                let closing = body.hasPrefix("/")
                if closing { body.removeFirst() }
                if body.hasSuffix("/") { body.removeLast() }
                let name = String(body.prefix { $0.isLetter || $0.isNumber }).lowercased()
                if name == "br" {
                    buffer += "\n"
                    continue
                }
                if closing {
                    if let at = tags.lastIndex(of: name) {
                        flush()
                        tags.removeSubrange(at...)
                        formats.removeSubrange((at + 1)...)
                    }
                    continue
                }
                var f = formats.last ?? DocFormat()
                switch name {
                case "b", "strong": f.bold = true
                case "i", "em": f.italic = true
                case "u": f.underline = true
                case "s", "strike", "del": f.strike = true
                case "code": f.code = true
                case "a":
                    guard let href = attribute(body, "href") else { continue }
                    f.link = unescape(href)
                case "span", "font", "mark":
                    let style = unescape(attribute(body, "style") ?? "")
                    for part in style.split(separator: ";") {
                        let kv = part.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
                        guard kv.count == 2 else { continue }
                        if kv[0] == "color" { f.color = kv[1] }
                        if kv[0] == "background-color" || kv[0] == "background" { f.back = kv[1] }
                    }
                default:
                    continue
                }
                flush()
                tags.append(name)
                formats.append(f)
            } else {
                buffer.append(c)
                i += 1
            }
        }
        flush()
        return out
    }

    /// `name="value"` of a tag's text (the server always writes double quotes).
    static func attribute(_ tag: String, _ name: String) -> String? {
        guard let r = tag.range(of: name + "=\"") else { return nil }
        guard let end = tag[r.upperBound...].firstIndex(of: "\"") else { return nil }
        return String(tag[r.upperBound..<end])
    }

    static func unescape(_ s: String) -> String {
        guard s.contains("&") else { return s }
        return s.replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
    }

    /// As docs.js `esc`: & < > " and '.
    static func escape(_ s: String) -> String {
        var out = ""
        for c in s {
            switch c {
            case "&": out += "&amp;"
            case "<": out += "&lt;"
            case ">": out += "&gt;"
            case "\"": out += "&quot;"
            case "'": out += "&#39;"
            default: out.append(c)
            }
        }
        return out
    }

    /// The plain text of inline HTML.
    static func plain(_ html: String) -> String {
        runs(html).map { $0.text }.joined()
    }

    /// Inline HTML as an attributed string with the semantic keys only (no fonts yet).
    static func attributed(_ html: String) -> NSMutableAttributedString {
        let out = NSMutableAttributedString()
        for r in runs(html) {
            out.append(NSAttributedString(string: r.text, attributes: r.format.attributes))
        }
        return out
    }

    // ------------------------------------------------------------------ writing

    /// An attributed string back to the HTML subset, from its semantic keys.
    static func html(_ a: NSAttributedString) -> String {
        var segments: [(text: String, format: DocFormat)] = []
        let whole = a.string as NSString
        a.enumerateAttributes(in: NSRange(location: 0, length: a.length), options: []) { attrs, range, _ in
            let text = whole.substring(with: range)
            let f = DocFormat(attrs)
            if let last = segments.last, last.format == f {
                segments[segments.count - 1].text += text
            } else {
                segments.append((text: text, format: f))
            }
        }
        var out = ""
        for s in segments {
            let body = escape(s.text).replacingOccurrences(of: "\n", with: "<br>")
            if body.isEmpty { continue }
            out += open(s.format) + body + close(s.format)
        }
        while out.hasSuffix("<br>") { out.removeLast(4) }
        return out
    }

    private static func open(_ f: DocFormat) -> String {
        var out = ""
        if let link = f.link { out += "<a href=\"" + escape(link) + "\">" }
        var styles: [String] = []
        if let color = f.color { styles.append("color:" + color) }
        if let back = f.back { styles.append("background-color:" + back) }
        if !styles.isEmpty { out += "<span style=\"" + styles.joined(separator: ";") + "\">" }
        if f.bold { out += "<b>" }
        if f.italic { out += "<i>" }
        if f.underline { out += "<u>" }
        if f.strike { out += "<s>" }
        if f.code { out += "<code>" }
        return out
    }

    private static func close(_ f: DocFormat) -> String {
        var out = ""
        if f.code { out += "</code>" }
        if f.strike { out += "</s>" }
        if f.underline { out += "</u>" }
        if f.italic { out += "</i>" }
        if f.bold { out += "</b>" }
        if f.color != nil || f.back != nil { out += "</span>" }
        if f.link != nil { out += "</a>" }
        return out
    }

    /// The HTML of `html` less its first `count` UTF-16 characters (a Markdown shortcut's "# ").
    static func dropPrefix(_ html: String, count: Int) -> String {
        let a = attributed(html)
        a.deleteCharacters(in: NSRange(location: 0, length: min(count, a.length)))
        return self.html(a)
    }

    /// Plain text as HTML (code to a paragraph).
    static func fromPlain(_ text: String) -> String {
        escape(text).replacingOccurrences(of: "\n", with: "<br>")
    }

    // ------------------------------------------------------------------ drawing

    /// The fonts and colours of a run, from its formatting and the block's role.
    static func visual(_ f: DocFormat, role: DocTextRole) -> [NSAttributedString.Key: Any] {
        var a = f.attributes
        let size = f.code && !role.mono ? role.size - 1 : role.size
        a[.font] = font(size: size, weight: f.bold ? .bold : role.weight, italic: f.italic || role == .quote,
                        mono: f.code || role.mono)
        var ink: UIColor = role == .done || role == .caption ? DocColors.secondary : DocColors.ink
        if f.link != nil { ink = DocColors.link }
        if let c = f.color.flatMap(DocColors.parse) { ink = c }
        a[.foregroundColor] = ink
        if let b = f.back.flatMap(DocColors.parse) { a[.backgroundColor] = b }
        else if f.code && !role.mono { a[.backgroundColor] = DocColors.codeBack }
        if f.underline || f.link != nil { a[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if f.strike || role == .done { a[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if let link = f.link, let url = URL(string: link) { a[.link] = url }
        let p = NSMutableParagraphStyle()
        p.lineSpacing = role == .code ? 2 : 3
        a[.paragraphStyle] = p
        return a
    }

    /// Fonts and colours on every run of `range`, from the semantic keys.
    static func restyle(_ m: NSMutableAttributedString, range: NSRange, role: DocTextRole) {
        guard range.length > 0, NSMaxRange(range) <= m.length else { return }
        m.enumerateAttributes(in: range, options: []) { attrs, r, _ in
            m.setAttributes(visual(DocFormat(attrs), role: role), range: r)
        }
    }

    /// Semantic text drawn for a role.
    static func styled(_ html: String, role: DocTextRole) -> NSMutableAttributedString {
        let m = attributed(html)
        restyle(m, range: NSRange(location: 0, length: m.length), role: role)
        return m
    }

    /// Plain text (a code block) drawn for a role.
    static func styledPlain(_ text: String, role: DocTextRole) -> NSMutableAttributedString {
        NSMutableAttributedString(string: text, attributes: visual(DocFormat(), role: role))
    }

    static func font(size: CGFloat, weight: UIFont.Weight, italic: Bool, mono: Bool) -> UIFont {
        let base: UIFont = mono ? UIFont.monospacedSystemFont(ofSize: size, weight: weight)
                                : UIFont.systemFont(ofSize: size, weight: weight)
        guard italic else { return base }
        #if os(macOS)
        let d = base.fontDescriptor.withSymbolicTraits(base.fontDescriptor.symbolicTraits.union(.italic))
        return NSFont(descriptor: d, size: size) ?? base
        #else
        guard let d = base.fontDescriptor.withSymbolicTraits(base.fontDescriptor.symbolicTraits.union(.traitItalic)) else { return base }
        return UIFont(descriptor: d, size: size)
        #endif
    }
}

/// The colours of the text views, and the colours a doc may carry ("#c0392b", "rgb(1,2,3)").
enum DocColors {
    #if os(macOS)
    static var ink: NSColor { .labelColor }
    static var secondary: NSColor { .secondaryLabelColor }
    static var link: NSColor { .linkColor }
    static var codeBack: NSColor { NSColor.gray.withAlphaComponent(0.15) }
    #else
    static var ink: UIColor { .label }
    static var secondary: UIColor { .secondaryLabel }
    static var link: UIColor { .link }
    static var codeBack: UIColor { UIColor.gray.withAlphaComponent(0.15) }
    #endif

    /// The colour bar's swatches (the web editor's): text colours, then highlights.
    static let text: [(String, String)] = [("Default", ""), ("Grey", "#8a8f98"), ("Red", "#c0392b"), ("Orange", "#d35400"),
                                           ("Yellow", "#b7950b"), ("Green", "#1e8449"), ("Blue", "#2a62d1"),
                                           ("Purple", "#7d3c98"), ("Pink", "#c2417a")]
    static let highlights: [(String, String)] = [("No highlight", ""), ("Yellow highlight", "#fff3a3"), ("Blue highlight", "#d6eaff")]

    static func parse(_ value: String) -> UIColor? {
        let s = value.trimmingCharacters(in: .whitespaces).lowercased()
        if s.hasPrefix("#") {
            var hex = String(s.dropFirst())
            if hex.count == 3 || hex.count == 4 { hex = hex.map { "\($0)\($0)" }.joined() }
            guard hex.count == 6 || hex.count == 8, let n = UInt64(hex, radix: 16) else { return nil }
            let has = hex.count == 8
            let r = Double((n >> (has ? 24 : 16)) & 0xFF) / 255
            let g = Double((n >> (has ? 16 : 8)) & 0xFF) / 255
            let b = Double((n >> (has ? 8 : 0)) & 0xFF) / 255
            let a = has ? Double(n & 0xFF) / 255 : 1
            return UIColor(red: CGFloat(r), green: CGFloat(g), blue: CGFloat(b), alpha: CGFloat(a))
        }
        if s.hasPrefix("rgb"), let open = s.firstIndex(of: "("), let close = s.firstIndex(of: ")"), open < close {
            let parts = s[s.index(after: open)..<close].split(separator: ",").map { Double($0.trimmingCharacters(in: .whitespaces)) ?? 0 }
            guard parts.count >= 3 else { return nil }
            let a = parts.count > 3 ? parts[3] : 1
            return UIColor(red: CGFloat(parts[0] / 255), green: CGFloat(parts[1] / 255), blue: CGFloat(parts[2] / 255), alpha: CGFloat(a))
        }
        return nil
    }

    static func swiftUI(_ value: String) -> Color {
        parse(value).map { Color(uiColor: $0) } ?? Color.primary
    }
}
