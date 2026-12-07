#if os(macOS)
import AppKit
import SwiftUI

/// Transcript text on the Mac: an AppKit text view instead of SwiftUI `Text`,
/// so a drag selects (across paragraphs of a reply too), ⌘C and ⌘A work, and
/// a right-click has Copy, Look Up and Copy Message, as in any Mac app.
/// SwiftUI's `.textSelection(.enabled)` never let a selection start in the
/// transcript's lazy stack.
struct SelectableText: NSViewRepresentable {
    var text: NSAttributedString
    /// What "Copy Message" in the right-click menu copies (the raw markdown).
    var source: String?
    /// false: lines are never wrapped and the view takes their natural width
    /// (code and tool output, inside a horizontal scroll view).
    var wraps = true

    func makeNSView(context: Context) -> TranscriptTextView {
        let v = TranscriptTextView(usingTextLayoutManager: false)
        v.isEditable = false
        v.isSelectable = true
        v.isRichText = true
        v.drawsBackground = false
        v.textContainerInset = .zero
        v.textContainer?.lineFragmentPadding = 0
        v.textContainer?.widthTracksTextView = false
        v.textContainer?.heightTracksTextView = false
        v.isVerticallyResizable = false
        v.isHorizontallyResizable = false
        v.linkTextAttributes = [.foregroundColor: NSColor(Theme.accentText), .cursor: NSCursor.pointingHand]
        v.setContentHuggingPriority(.defaultLow, for: .horizontal)
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return v
    }

    func updateNSView(_ v: TranscriptTextView, context: Context) {
        v.source = source
        v.wraps = wraps
        guard let storage = v.textStorage, !storage.isEqual(to: text) else { return }
        // Keep a selection made in a reply that is still streaming.
        let selection = v.selectedRange()
        storage.setAttributedString(text)
        if selection.length > 0, NSMaxRange(selection) <= storage.length { v.setSelectedRange(selection) }
        v.fitContainer()
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView v: TranscriptTextView, context: Context) -> CGSize? {
        let natural = TextMeasure.size(text, width: .greatestFiniteMagnitude)
        guard wraps, let w = proposal.width, w.isFinite, w < natural.width else { return natural }
        let h = TextMeasure.size(text, width: max(w, 1)).height
        return CGSize(width: w, height: h)
    }
}

final class TranscriptTextView: NSTextView {
    var source: String?
    var wraps = true

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        fitContainer()
    }

    /// The container follows the frame SwiftUI gives the view.
    func fitContainer() {
        textContainer?.containerSize = NSSize(width: wraps ? max(frame.width, 1) : .greatestFiniteMagnitude,
                                              height: .greatestFiniteMagnitude)
    }

    /// Only one block shows a selection at a time, as in a web page.
    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        if ok { setSelectedRange(NSRange(location: selectedRange().location, length: 0)) }
        return ok
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = super.menu(for: event) ?? NSMenu()
        if let source, !source.isEmpty {
            let item = NSMenuItem(title: "Copy Message", action: #selector(copyMessage), keyEquivalent: "")
            item.target = self
            menu.insertItem(item, at: 0)
            menu.insertItem(.separator(), at: 1)
        }
        return menu
    }

    @objc private func copyMessage() {
        guard let source else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(source, forType: .string)
    }

    // The transcript scrolls, not the text view.
    override func scrollWheel(with event: NSEvent) { nextResponder?.scrollWheel(with: event) }
}

/// Measures attributed text the way `SelectableText` lays it out (TextKit 1,
/// no padding), without touching the view on screen.
@MainActor
enum TextMeasure {
    private static let storage = NSTextStorage()
    private static let layout: NSLayoutManager = {
        let lm = NSLayoutManager()
        let tc = NSTextContainer()
        tc.lineFragmentPadding = 0
        lm.addTextContainer(tc)
        storage.addLayoutManager(lm)
        return lm
    }()

    static func size(_ text: NSAttributedString, width: CGFloat) -> CGSize {
        let lm = layout
        let tc = lm.textContainers[0]
        storage.setAttributedString(text)
        tc.containerSize = NSSize(width: width, height: .greatestFiniteMagnitude)
        lm.ensureLayout(for: tc)
        let r = lm.usedRect(for: tc)
        return CGSize(width: ceil(r.width), height: ceil(r.height))
    }
}

/// The markdown of a reply as attributed text for `SelectableText`: paragraphs,
/// headings, lists and quotes in one text view; code blocks, tables and rules
/// stay their own views.
enum MacMarkdown {
    enum Segment { case text([MarkdownBlock]), block(MarkdownBlock) }

    static func segments(_ blocks: [MarkdownBlock]) -> [Segment] {
        var out: [Segment] = []
        var run: [MarkdownBlock] = []
        for b in blocks {
            switch b {
            case .paragraph, .heading, .list, .quote: run.append(b)
            default:
                if !run.isEmpty { out.append(.text(run)); run = [] }
                out.append(.block(b))
            }
        }
        if !run.isEmpty { out.append(.text(run)) }
        return out
    }

    static func attributed(_ blocks: [MarkdownBlock], cursor: Bool) -> NSAttributedString {
        let size = Theme.scale(15 * AppPrefs.contentScale)
        let base = NSFont.systemFont(ofSize: size)
        let ink = NSColor(Theme.ink)
        let out = NSMutableAttributedString()

        func style(before: CGFloat, indent: CGFloat = 0, hanging: CGFloat? = nil) -> NSParagraphStyle {
            let p = NSMutableParagraphStyle()
            p.lineSpacing = Size.replyLineSpacing
            p.paragraphSpacingBefore = out.length == 0 ? 0 : before
            p.firstLineHeadIndent = indent
            p.headIndent = hanging ?? indent
            if let hanging { p.tabStops = [NSTextTab(textAlignment: .left, location: hanging)] }
            return p
        }
        func add(_ s: NSAttributedString) {
            if out.length > 0 {
                out.append(NSAttributedString(string: "\n", attributes: out.attributes(at: out.length - 1, effectiveRange: nil)))
            }
            out.append(s)
        }

        for (i, b) in blocks.enumerated() {
            let last = i == blocks.count - 1
            switch b {
            case .paragraph(let s):
                add(inline(s, font: base, color: ink, style: style(before: Space.l)))
            case .heading(let level, let s):
                let sz: CGFloat = level == 1 ? 21 : level == 2 ? 19 : level == 3 ? 18 : 15
                let f = NSFont.systemFont(ofSize: Theme.scale(sz * AppPrefs.contentScale), weight: level <= 3 ? .bold : .semibold)
                add(inline(s, font: f, color: ink, style: style(before: Space.l + 4)))
            case .list(let ordered, let items):
                for (n, item) in items.enumerated() {
                    let indent = CGFloat(item.indent) * 16
                    let p = style(before: n == 0 ? Space.l : 6, indent: indent, hanging: indent + 22)
                    let line = NSMutableAttributedString(string: (ordered ? "\(n + 1)." : "•") + "\t",
                                                         attributes: [.font: base, .foregroundColor: NSColor(Theme.secondary), .paragraphStyle: p])
                    line.append(inline(item.text, font: base, color: ink, style: p))
                    add(line)
                }
            case .quote(let s):
                add(inline(s, font: base, color: NSColor(Theme.tertiary), style: style(before: Space.l, indent: 12)))
            default:
                break
            }
            if last, cursor, out.length > 0 {
                out.append(NSAttributedString(string: " ▍", attributes: [.font: base, .foregroundColor: NSColor(Theme.brand),
                                                                         .paragraphStyle: out.attribute(.paragraphStyle, at: out.length - 1, effectiveRange: nil) ?? NSParagraphStyle.default]))
            }
        }
        return out
    }

    /// Inline markdown (bold, italic, code, links, strikethrough) on one block.
    /// Soft line breaks stay line breaks inside the paragraph.
    static func inline(_ s: String, font: NSFont, color: NSColor, style: NSParagraphStyle) -> NSMutableAttributedString {
        let opts = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace,
                                                          failurePolicy: .returnPartiallyParsedIfPossible)
        let a = (try? AttributedString(markdown: s, options: opts)) ?? AttributedString(s)
        let out = NSMutableAttributedString()
        let fm = NSFontManager.shared
        for run in a.runs {
            let str = String(a[run.range].characters).replacingOccurrences(of: "\n", with: "\u{2028}")
            var f = font
            var attrs: [NSAttributedString.Key: Any] = [.foregroundColor: color, .paragraphStyle: style]
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.code) {
                    f = NSFont.monospacedSystemFont(ofSize: font.pointSize - 1, weight: .regular)
                    attrs[.backgroundColor] = NSColor(Theme.inlineCode)
                }
                if intent.contains(.stronglyEmphasized) { f = fm.convert(f, toHaveTrait: .boldFontMask) }
                if intent.contains(.emphasized) { f = fm.convert(f, toHaveTrait: .italicFontMask) }
                if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            }
            if let link = run.link { attrs[.link] = link }
            attrs[.font] = f
            out.append(NSAttributedString(string: str, attributes: attrs))
        }
        return out
    }

    /// Plain text in one font: code, tool output, reasoning, the user's messages.
    static func plain(_ s: String, font: NSFont, color: Color, lineSpacing: CGFloat) -> NSAttributedString {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = lineSpacing
        return NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: NSColor(color), .paragraphStyle: p])
    }

    static var codeFont: NSFont { NSFont.monospacedSystemFont(ofSize: Theme.scale(12 * AppPrefs.codeScale), weight: .regular) }
}
#endif
