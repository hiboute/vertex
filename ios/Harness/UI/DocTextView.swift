import SwiftUI

/// What the formatting bar acts on: the text view the person is typing in.
@MainActor
protocol DocTextHandle: AnyObject {
    /// Bold, italic, underline, strike or inline code on the selection (or the typing).
    func toggle(_ key: NSAttributedString.Key)
    /// A text colour (or a highlight); "" takes it off.
    func setColor(_ value: String, background: Bool)
    /// A link on the selection; "" takes it off.
    func setLink(_ url: String)
    func clearFormatting()
    /// Whether the selection (or the typing) has this formatting.
    func isOn(_ key: NSAttributedString.Key) -> Bool
    var selectedText: String { get }
    /// Plain text typed at the caret (in place of the selection), as the typing's formatting.
    func insertText(_ text: String)
}

/// One block's text, editable with its formatting: a UITextView on the iPhone and iPad, an
/// NSTextView on the Mac. Return splits the block (`onReturn`), Backspace at its start merges it
/// with the one above (`onBackspaceAtStart`); every change is sent back as the HTML subset
/// (or as plain text for code).
struct DocTextView {
    var value: String
    var role: DocTextRole
    /// Plain text (a code block): no formatting, Return is a new line.
    var plain = false
    var editable = true
    var align = ""
    /// A focus request for this view (nil when it is for another block).
    var focus: DocFocus?
    var onChange: (String) -> Void
    /// Return pressed: the text before and after the caret. nil: Return is a line break.
    var onReturn: ((String, String) -> Void)?
    /// Backspace at the very start: the block's text; true when the editor handled it.
    var onBackspaceAtStart: ((String) -> Bool)?
    var onFocus: (DocTextHandle) -> Void = { _ in }
    var onSelection: (String) -> Void = { _ in }
    var onFocusDone: () -> Void = {}

    var minHeight: CGFloat { ceil(role.size * 1.35) }
}

@MainActor
final class DocTextCoordinator: NSObject, DocTextHandle {
    var parent: DocTextView
    /// The value the view shows: a new value from the editor reloads the text, our own does not.
    var shown: String
    var focusSerial = -1
    /// Set while the text is changed by code: no change is reported back.
    var applying = false
    #if os(macOS)
    weak var view: DocNSTextView?
    #else
    weak var view: DocUITextView?
    #endif

    init(_ parent: DocTextView) {
        self.parent = parent
        shown = parent.value
    }

    // ------------------------------------------------------------------ the text view's state

    var storage: NSTextStorage? {
        #if os(macOS)
        return view?.textStorage
        #else
        return view?.textStorage
        #endif
    }

    var selection: NSRange {
        get {
            #if os(macOS)
            return view?.selectedRange() ?? NSRange(location: 0, length: 0)
            #else
            return view?.selectedRange ?? NSRange(location: 0, length: 0)
            #endif
        }
        set {
            #if os(macOS)
            view?.setSelectedRange(newValue)
            #else
            view?.selectedRange = newValue
            #endif
        }
    }

    var typing: [NSAttributedString.Key: Any] {
        get { view?.typingAttributes ?? [:] }
        set { view?.typingAttributes = newValue }
    }

    func styled(_ value: String) -> NSMutableAttributedString {
        parent.plain ? DocHTML.styledPlain(value, role: parent.role) : DocHTML.styled(value, role: parent.role)
    }

    /// Shows `value` (a change from the editor or the server), keeping the caret where it can.
    func load(_ value: String) {
        guard let storage else { return }
        applying = true
        let sel = selection
        storage.setAttributedString(styled(value))
        let len = storage.length
        let loc = min(sel.location, len)
        selection = NSRange(location: loc, length: min(sel.length, len - loc))
        typing = DocHTML.visual(DocFormat(), role: parent.role)
        shown = value
        applying = false
    }

    /// The current text as the editor keeps it.
    func current() -> String {
        guard let storage else { return shown }
        return parent.plain ? storage.string : DocHTML.html(storage)
    }

    func emit() {
        guard !applying else { return }
        let v = current()
        guard v != shown else { return }
        shown = v
        parent.onChange(v)
    }

    func splitValues() -> (String, String) {
        guard let storage else { return (shown, "") }
        let r = selection
        let head = storage.attributedSubstring(from: NSRange(location: 0, length: min(r.location, storage.length)))
        let start = min(NSMaxRange(r), storage.length)
        let tail = storage.attributedSubstring(from: NSRange(location: start, length: storage.length - start))
        if parent.plain { return (head.string, tail.string) }
        return (DocHTML.html(head), DocHTML.html(tail))
    }

    /// Return: true when the editor took it (a split).
    func handleReturn() -> Bool {
        guard let onReturn = parent.onReturn, !applying else { return false }
        // The view keeps showing the whole text until the editor sends the head back (a reload).
        let (head, tail) = splitValues()
        onReturn(head, tail)
        return true
    }

    func handleBackspaceAtStart() -> Bool {
        guard let f = parent.onBackspaceAtStart else { return false }
        return f(current())
    }

    func applyFocus(_ f: DocFocus?) {
        guard let f, f.serial != focusSerial else { return }
        focusSerial = f.serial
        DispatchQueue.main.async { [weak self] in
            guard let self, let view = self.view else { return }
            #if os(macOS)
            view.window?.makeFirstResponder(view)
            #else
            view.becomeFirstResponder()
            #endif
            let len = self.storage?.length ?? 0
            let loc = f.offset < 0 ? len : min(f.offset, len)
            self.selection = NSRange(location: loc, length: 0)
            self.parent.onFocusDone()
        }
    }

    // ------------------------------------------------------------------ DocTextHandle

    var selectedText: String {
        guard let storage else { return "" }
        let r = selection
        guard r.length > 0, NSMaxRange(r) <= storage.length else { return "" }
        return (storage.string as NSString).substring(with: r)
    }

    func isOn(_ key: NSAttributedString.Key) -> Bool {
        guard let storage else { return false }
        let r = selection
        if r.length == 0 || NSMaxRange(r) > storage.length { return typing[key] != nil }
        var all = true
        storage.enumerateAttribute(key, in: r, options: []) { v, _, stop in
            if v == nil { all = false; stop.pointee = true }
        }
        return all
    }

    func toggle(_ key: NSAttributedString.Key) {
        guard !parent.plain else { return }
        let on = isOn(key)
        change { m, r in
            if on { m.removeAttribute(key, range: r) } else { m.addAttribute(key, value: true, range: r) }
        } typing: { t in
            if on { t.removeValue(forKey: key) } else { t[key] = true }
        }
    }

    func setColor(_ value: String, background: Bool) {
        guard !parent.plain else { return }
        let key: NSAttributedString.Key = background ? .vxBack : .vxColor
        change { m, r in
            if value.isEmpty { m.removeAttribute(key, range: r) } else { m.addAttribute(key, value: value, range: r) }
        } typing: { t in
            if value.isEmpty { t.removeValue(forKey: key) } else { t[key] = value }
        }
    }

    func setLink(_ url: String) {
        guard !parent.plain, selection.length > 0 else { return }
        change { m, r in
            if url.isEmpty { m.removeAttribute(.vxLink, range: r) } else { m.addAttribute(.vxLink, value: url, range: r) }
        } typing: { _ in }
    }

    func clearFormatting() {
        guard !parent.plain else { return }
        let keys: [NSAttributedString.Key] = [.vxBold, .vxItalic, .vxUnderline, .vxStrike, .vxCode, .vxLink, .vxColor, .vxBack]
        change { m, r in
            for k in keys { m.removeAttribute(k, range: r) }
        } typing: { t in
            for k in keys { t.removeValue(forKey: k) }
        }
    }

    func insertText(_ text: String) {
        guard let storage, !text.isEmpty else { return }
        let r = selection
        guard NSMaxRange(r) <= storage.length else { return }
        let piece = NSAttributedString(string: text, attributes: parent.plain ? DocHTML.visual(DocFormat(), role: parent.role) : typing)
        storage.beginEditing()
        storage.replaceCharacters(in: r, with: piece)
        storage.endEditing()
        selection = NSRange(location: r.location + piece.length, length: 0)
        emit()
        #if os(iOS)
        view?.invalidateIntrinsicContentSize()
        #endif
    }

    /// Changes the selection's semantic keys (or the typing's, for an empty selection), redraws, reports.
    private func change(_ apply: (NSMutableAttributedString, NSRange) -> Void, typing edit: (inout [NSAttributedString.Key: Any]) -> Void) {
        guard let storage else { return }
        let r = selection
        if r.length == 0 || NSMaxRange(r) > storage.length {
            var t = typing
            edit(&t)
            typing = DocHTML.visual(DocFormat(t), role: parent.role)
            return
        }
        storage.beginEditing()
        apply(storage, r)
        DocHTML.restyle(storage, range: r, role: parent.role)
        storage.endEditing()
        selection = r
        emit()
        #if os(iOS)
        view?.invalidateIntrinsicContentSize()
        #endif
    }
}

#if os(iOS)
import UIKit

/// Backspace at the start of an empty caret goes to the editor first.
final class DocUITextView: UITextView {
    var onBackspaceAtStart: (() -> Bool)?

    override func deleteBackward() {
        let r = selectedRange
        if r.location == 0 && r.length == 0, let f = onBackspaceAtStart, f() { return }
        super.deleteBackward()
    }
}

extension DocTextView: UIViewRepresentable {
    func makeCoordinator() -> DocTextCoordinator { DocTextCoordinator(self) }

    func makeUIView(context: Context) -> DocUITextView {
        let tv = DocUITextView()
        let c = context.coordinator
        c.view = tv
        tv.delegate = c
        tv.isScrollEnabled = false
        tv.backgroundColor = .clear
        tv.textContainerInset = .zero
        tv.textContainer.lineFragmentPadding = 0
        tv.smartDashesType = .no
        tv.dataDetectorTypes = []
        tv.adjustsFontForContentSizeCategory = false
        tv.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        tv.onBackspaceAtStart = { [weak c] in c?.handleBackspaceAtStart() ?? false }
        tv.isEditable = editable
        tv.isSelectable = true
        c.load(value)
        return tv
    }

    func updateUIView(_ tv: DocUITextView, context: Context) {
        let c = context.coordinator
        let roleChanged = c.parent.role != role || c.parent.plain != plain
        c.parent = self
        if tv.isEditable != editable { tv.isEditable = editable }
        let alignment: NSTextAlignment = align == "center" ? .center : align == "right" ? .right : .natural
        var reloaded = false
        if value != c.shown || roleChanged {
            c.load(value)
            reloaded = true
            tv.invalidateIntrinsicContentSize()
        }
        if reloaded || tv.textAlignment != alignment { tv.textAlignment = alignment }
        c.applyFocus(focus)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: DocUITextView, context: Context) -> CGSize? {
        let width = max(40, proposal.width ?? 320)
        let fit = uiView.sizeThatFits(CGSize(width: width, height: CGFloat.greatestFiniteMagnitude))
        return CGSize(width: width, height: max(minHeight, ceil(fit.height)))
    }
}

extension DocTextCoordinator: UITextViewDelegate {
    func textViewDidChange(_ textView: UITextView) {
        emit()
        textView.invalidateIntrinsicContentSize()
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        if text == "\n" && handleReturn() { return false }
        return true
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
        parent.onFocus(self)
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        guard !applying else { return }
        parent.onSelection(selectedText)
    }
}

#else
import AppKit

/// Backspace at the start goes to the editor first; taking focus is reported.
final class DocNSTextView: NSTextView {
    var onBackspaceAtStart: (() -> Bool)?
    var onFocus: (() -> Void)?

    override func deleteBackward(_ sender: Any?) {
        let r = selectedRange()
        if r.location == 0 && r.length == 0, let f = onBackspaceAtStart, f() { return }
        super.deleteBackward(sender)
    }

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok { onFocus?() }
        return ok
    }
}

extension DocTextView: NSViewRepresentable {
    func makeCoordinator() -> DocTextCoordinator { DocTextCoordinator(self) }

    func makeNSView(context: Context) -> DocNSTextView {
        let tv = DocNSTextView(usingTextLayoutManager: false)
        let c = context.coordinator
        c.view = tv
        tv.delegate = c
        tv.drawsBackground = false
        tv.isRichText = true
        tv.importsGraphics = false
        tv.allowsUndo = true
        tv.isAutomaticDashSubstitutionEnabled = false
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isAutomaticLinkDetectionEnabled = false
        tv.textContainerInset = .zero
        tv.textContainer?.lineFragmentPadding = 0
        tv.textContainer?.widthTracksTextView = true
        tv.isVerticallyResizable = false
        tv.isHorizontallyResizable = false
        tv.isEditable = editable
        tv.isSelectable = true
        tv.onBackspaceAtStart = { [weak c] in c?.handleBackspaceAtStart() ?? false }
        tv.onFocus = { [weak c] in
            guard let c else { return }
            c.parent.onFocus(c)
        }
        c.load(value)
        return tv
    }

    func updateNSView(_ tv: DocNSTextView, context: Context) {
        let c = context.coordinator
        let roleChanged = c.parent.role != role || c.parent.plain != plain
        c.parent = self
        if tv.isEditable != editable { tv.isEditable = editable }
        let alignment: NSTextAlignment = align == "center" ? .center : align == "right" ? .right : .natural
        var reloaded = false
        if value != c.shown || roleChanged {
            c.load(value)
            reloaded = true
        }
        if reloaded || tv.alignment != alignment { tv.alignment = alignment }
        c.applyFocus(focus)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: DocNSTextView, context: Context) -> CGSize? {
        let width = max(40, proposal.width ?? 480)
        guard let container = nsView.textContainer, let layout = nsView.layoutManager else { return nil }
        container.containerSize = NSSize(width: width, height: CGFloat.greatestFiniteMagnitude)
        layout.ensureLayout(for: container)
        let height = layout.usedRect(for: container).height
        return CGSize(width: width, height: max(minHeight, ceil(height)))
    }
}

extension DocTextCoordinator: NSTextViewDelegate {
    func textDidChange(_ notification: Notification) {
        emit()
    }

    func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) { return handleReturn() }
        return false
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        guard !applying else { return }
        parent.onSelection(selectedText)
    }
}
#endif
