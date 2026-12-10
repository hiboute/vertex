import SwiftUI
#if os(iOS)
import UIKit
#endif

/// A small markdown renderer: fenced code blocks, headings, lists, quotes and
/// rules as blocks; inline styling through `AttributedString(markdown:)`.
struct MarkdownView: View {
    var text: String
    var streaming = false

    var body: some View {
        #if os(macOS)
        // Paragraphs, headings, lists and quotes in selectable AppKit text views.
        VStack(alignment: .leading, spacing: Space.l) {
            let segments = MacMarkdown.segments(MarkdownBlock.parse(text))
            ForEach(Array(segments.enumerated()), id: \.offset) { i, s in
                switch s {
                case .text(let blocks):
                    SelectableText(text: MacMarkdown.attributed(blocks, cursor: streaming && i == segments.count - 1),
                                   source: text)
                case .block(let b):
                    view(for: b, last: i == segments.count - 1)
                }
            }
        }
        .lineSpacing(Size.replyLineSpacing)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
        #else
        VStack(alignment: .leading, spacing: Space.l) {
            let blocks = MarkdownBlock.parse(text)
            ForEach(Array(blocks.enumerated()), id: \.offset) { i, b in
                view(for: b, last: i == blocks.count - 1)
            }
        }
        .lineSpacing(Size.replyLineSpacing)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
        #endif
    }

    @ViewBuilder private func view(for b: MarkdownBlock, last: Bool) -> some View {
        switch b {
        case .paragraph(let s):
            inline(s, cursor: streaming && last)
        case .heading(let level, let s):
            inline(s).font(.scaled(size: level == 1 ? 21 : level == 2 ? 19 : level == 3 ? 18 : 15, weight: level <= 3 ? .bold : .semibold))
                .padding(.top, 4)
        case .code(let lang, let code):
            CodeBlock(language: lang, code: code)
        case .list(let ordered, let items):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { n, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(ordered ? "\(n + 1)." : "•").foregroundStyle(Theme.secondary)
                            .frame(minWidth: 14, alignment: .trailing)
                        inline(item.text, cursor: streaming && last && n == items.count - 1)
                    }
                    .padding(.leading, CGFloat(item.indent) * 16)
                }
            }
        case .quote(let s):
            inline(s).foregroundStyle(Theme.tertiary)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.hairline).frame(width: 3) }
        case .rule:
            Rectangle().fill(Theme.hairline).frame(height: 1).padding(.vertical, 4)
        case .table(let rows):
            ScrollView(.horizontal) {
                Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { r, cells in
                        GridRow {
                            ForEach(Array(cells.enumerated()), id: \.offset) { _, c in
                                inline(c).font(r == 0 ? Typo.footnoteStrong : Typo.footnote)
                            }
                        }
                        if r == 0 { Divider().gridCellUnsizedAxes(.horizontal) }
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    private func inline(_ s: String, cursor: Bool = false) -> Text {
        var t = Text(Self.attributed(s)).font(Typo.content)
        if cursor { t = t + Text(" ▍").foregroundColor(Theme.brand) }
        return t
    }

    static func attributed(_ s: String) -> AttributedString {
        let opts = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace,
                                                          failurePolicy: .returnPartiallyParsedIfPossible)
        var a = (try? AttributedString(markdown: s, options: opts)) ?? AttributedString(s)
        for run in a.runs {
            if let intent = run.inlinePresentationIntent, intent.contains(.code) {
                a[run.range].font = .scaled(size: 15, design: .monospaced)
                a[run.range].backgroundColor = Theme.inlineCode
            }
            if run.link != nil { a[run.range].foregroundColor = Theme.accentText }
            // A server theme's face has no bold trait for SwiftUI to apply: its medium face instead.
            if let intent = run.inlinePresentationIntent, intent.contains(.stronglyEmphasized), !intent.contains(.code),
               ThemeOverrides.current.fontName(bold: true) != nil {
                a[run.range].font = Typo.contentStrong
            }
        }
        return a
    }
}

struct CodeBlock: View {
    var language: String?
    var code: String
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language?.isEmpty == false ? language! : "code")
                Spacer()
                Button(copied ? "Copied" : "Copy") {
                    UIPasteboard.general.string = code
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
                }
                .frame(minHeight: 32)
            }
            .font(Typo.caption)
            .foregroundStyle(Theme.codeSecondary)
            .padding(.horizontal, Space.m)
            .background(Theme.codeBanner)
            ScrollView(.horizontal) {
                #if os(macOS)
                SelectableText(text: MacMarkdown.plain(code, font: MacMarkdown.codeFont, color: Theme.codeInk, lineSpacing: 4),
                               source: code, wraps: false)
                    .padding(Space.m)
                #else
                Text(code).font(Typo.code).foregroundStyle(Theme.codeInk)
                    .lineSpacing(4).fixedSize(horizontal: true, vertical: false)
                    .padding(Space.m)
                #endif
            }
            .scrollIndicators(.hidden)
        }
        .background(Theme.codeBlock)
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.borderSoft))
    }
}

enum MarkdownBlock: Equatable {
    struct Item: Equatable { var indent: Int; var text: String }
    case paragraph(String)
    case heading(Int, String)
    case code(String?, String)
    case list(ordered: Bool, [Item])
    case quote(String)
    case rule
    case table([[String]])

    static func parse(_ text: String) -> [MarkdownBlock] {
        var out: [MarkdownBlock] = []
        var para: [String] = []
        var list: (ordered: Bool, items: [Item])?
        var quote: [String] = []
        var table: [[String]] = []
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0

        func flush() {
            if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] }
            if let l = list { out.append(.list(ordered: l.ordered, l.items)); list = nil }
            if !quote.isEmpty { out.append(.quote(quote.joined(separator: "\n"))); quote = [] }
            if !table.isEmpty { out.append(.table(table)); table = [] }
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                flush()
                let fence = String(trimmed.prefix(3))
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var code: [String] = []
                i += 1
                while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
                    code.append(lines[i]); i += 1
                }
                out.append(.code(lang.isEmpty ? nil : lang, code.joined(separator: "\n")))
                i += 1
                continue
            }
            if trimmed.isEmpty { flush(); i += 1; continue }
            if let h = heading(trimmed) { flush(); out.append(.heading(h.0, h.1)); i += 1; continue }
            if ["---", "***", "___"].contains(trimmed) { flush(); out.append(.rule); i += 1; continue }
            if trimmed.hasPrefix("|"), trimmed.hasSuffix("|") {
                if !para.isEmpty || list != nil || !quote.isEmpty { flush() }
                let cells = trimmed.dropFirst().dropLast().split(separator: "|", omittingEmptySubsequences: false)
                    .map { $0.trimmingCharacters(in: .whitespaces) }
                if !cells.allSatisfy({ $0.allSatisfy { "-: ".contains($0) } }) { table.append(cells) }
                i += 1; continue
            }
            if trimmed.hasPrefix(">") {
                if !para.isEmpty || list != nil || !table.isEmpty { flush() }
                quote.append(String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces))
                i += 1; continue
            }
            if let item = listItem(line) {
                if !para.isEmpty || !quote.isEmpty || !table.isEmpty || (list != nil && list!.ordered != item.ordered) { flush() }
                if list == nil { list = (item.ordered, []) }
                list!.items.append(Item(indent: item.indent, text: item.text))
                i += 1; continue
            }
            if list != nil, line.hasPrefix("  "), var l = list, !l.items.isEmpty {
                l.items[l.items.count - 1].text += " " + trimmed
                list = l
                i += 1; continue
            }
            if list != nil || !quote.isEmpty || !table.isEmpty { flush() }
            para.append(line)
            i += 1
        }
        flush()
        return out
    }

    private static func heading(_ s: String) -> (Int, String)? {
        let hashes = s.prefix { $0 == "#" }.count
        guard (1...6).contains(hashes), s.dropFirst(hashes).first == " " else { return nil }
        return (hashes, String(s.dropFirst(hashes + 1)))
    }

    private static func listItem(_ line: String) -> (ordered: Bool, indent: Int, text: String)? {
        let spaces = line.prefix { $0 == " " }.count
        let s = line.dropFirst(spaces)
        for m in ["- ", "* ", "+ "] where s.hasPrefix(m) {
            var text = String(s.dropFirst(2))
            if text.hasPrefix("[ ] ") { text = "☐ " + text.dropFirst(4) }
            if text.hasPrefix("[x] ") || text.hasPrefix("[X] ") { text = "☑ " + text.dropFirst(4) }
            return (false, spaces / 2, text)
        }
        let digits = s.prefix { $0.isNumber }
        if !digits.isEmpty, digits.count < 4 {
            let rest = s.dropFirst(digits.count)
            if rest.hasPrefix(". ") || rest.hasPrefix(") ") { return (true, spaces / 2, String(rest.dropFirst(2))) }
        }
        return nil
    }
}
