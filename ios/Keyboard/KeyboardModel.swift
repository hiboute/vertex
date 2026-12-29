import SwiftUI
import UIKit

/// The Vertex keyboard's state: what the keys type, which panel shows, and one writing request
/// at a time (Harness/Core/WritingKit.swift), applied to the field the person types in through
/// the text document proxy.
@MainActor @Observable
final class KeyboardModel {
    enum Panel: Equatable {
        /// The letter keys.
        case keys
        case tones
        case languages
        /// Ask Vertex: the keys type the request into `instruction`.
        case ask
        case working(WritingAction)
        case result(Outcome)
        case failed(String, canOpenApp: Bool)
    }

    struct Outcome: Equatable {
        var action: WritingAction
        var heading: String
        var original: String
        var result: WritingResult
        /// The text came from a selection (replaced as is) or from the whole field.
        var fromSelection: Bool
        var pieces: [WordDiff.Piece]
    }

    enum Layer { case letters, numbers, symbols }

    var panel: Panel = .keys
    var layer: Layer = .letters
    var shift = false
    var capsLock = false
    var instruction = ""
    var needsGlobe = true
    var hasFullAccess = true
    var returnTitle = "return"
    /// The last language picked for Translate, first in its list.
    var lastLanguage: String { get { UserDefaults.standard.string(forKey: "translateTo") ?? "French" } set { UserDefaults.standard.set(newValue, forKey: "translateTo") } }

    @ObservationIgnored weak var controller: KeyboardViewController?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var lastSpaceAt: Date?
    /// What the last request was, for Try again.
    @ObservationIgnored private var lastRequest: (WritingAction, WritingTone?, String?, String?)?

    private var proxy: UITextDocumentProxy? { controller?.textDocumentProxy }

    // MARK: Keys

    func type(_ s: String) {
        if panel == .ask { instruction += s; afterLetter(); return }
        proxy?.insertText(shift || capsLock ? s.uppercased() : s)
        afterLetter()
    }

    private func afterLetter() {
        if shift, !capsLock { shift = false }
        lastSpaceAt = nil
    }

    func space() {
        if panel == .ask { instruction += " "; return }
        // Double space: a full stop, as the system keyboard does.
        if let at = lastSpaceAt, Date().timeIntervalSince(at) < 0.4, let before = proxy?.documentContextBeforeInput,
           before.hasSuffix(" "), let prev = before.dropLast().last, prev.isLetter || prev.isNumber {
            proxy?.deleteBackward()
            proxy?.insertText(". ")
            lastSpaceAt = nil
        } else {
            proxy?.insertText(" ")
            lastSpaceAt = Date()
        }
        autoCapitalize()
        if layer != .letters { layer = .letters }
    }

    func backspace() {
        if panel == .ask { if !instruction.isEmpty { instruction.removeLast() }; return }
        proxy?.deleteBackward()
        lastSpaceAt = nil
    }

    func returnKey() {
        if panel == .ask { submitAsk(); return }
        proxy?.insertText("\n")
        autoCapitalize()
    }

    func toggleShift() {
        if capsLock { capsLock = false; shift = false }
        else if shift { capsLock = true }
        else { shift = true }
    }

    /// Capitals at the start of the field and after a sentence, unless the field says not to.
    func autoCapitalize() {
        guard !capsLock, let proxy else { return }
        if proxy.autocapitalizationType == UITextAutocapitalizationType.none { shift = false; return }
        let before = proxy.documentContextBeforeInput ?? ""
        let t = before.trimmingCharacters(in: .whitespaces)
        shift = t.isEmpty || before.hasSuffix("\n") || ((t.hasSuffix(".") || t.hasSuffix("!") || t.hasSuffix("?")) && before.hasSuffix(" "))
    }

    // MARK: Actions

    func choose(_ action: WritingAction) {
        switch action {
        case .tone: panel = panel == .tones ? .keys : .tones
        case .translate: panel = panel == .languages ? .keys : .languages
        case .ask: panel = panel == .ask ? .keys : .ask; layer = .letters; shift = instruction.isEmpty
        default: run(action)
        }
    }

    func submitAsk() {
        let ask = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ask.isEmpty else { return }
        run(.ask, instruction: ask)
    }

    func run(_ action: WritingAction, tone: WritingTone? = nil, language: String? = nil, instruction: String? = nil) {
        if let language { lastLanguage = language }
        lastRequest = (action, tone, language, instruction)
        task?.cancel()
        guard hasFullAccess else { panel = .failed(WritingError.noFullAccess.localizedDescription, canOpenApp: true); return }
        guard let link = KeyboardLink.link(), link.cookie != nil else {
            panel = .failed(WritingError.notLinked.localizedDescription, canOpenApp: true); return
        }
        panel = .working(action)
        task = Task {
            let (text, fromSelection) = await currentText()
            if action != .ask, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                panel = .failed("Type or select some text first, then choose \(action.title).", canOpenApp: false); return
            }
            do {
                let client = WritingClient(server: link.server, cookie: link.cookie)
                let r = try await client.run(action, text: text, tone: tone, language: language, instruction: instruction, model: link.model)
                guard !Task.isCancelled else { return }
                let heading = action.heading(tone: tone, language: language)
                panel = .result(Outcome(action: action, heading: heading, original: text, result: r, fromSelection: fromSelection,
                                        pieces: action == .ask && text.isEmpty ? [WordDiff.Piece(text: r.text, changed: false)] : WordDiff.pieces(old: text, new: r.text)))
            } catch {
                guard !Task.isCancelled else { return }
                let e = error as? WritingError
                panel = .failed(error.localizedDescription, canOpenApp: e == .signedOut || e == .notLinked || e == .noPlugin)
            }
        }
    }

    func retry() {
        guard let (a, t, l, i) = lastRequest else { panel = .keys; return }
        run(a, tone: t, language: l, instruction: i)
    }

    func dismiss() {
        task?.cancel()
        if case .result(let o) = panel, o.action == .ask { instruction = "" }
        panel = .keys
        autoCapitalize()
    }

    /// Put the new version in place of the text it was made from.
    func accept() {
        guard case .result(let o) = panel else { return }
        panel = .keys
        if o.action == .ask { instruction = "" }
        Task { await replace(o.original, fromSelection: o.fromSelection, with: o.result.text); autoCapitalize() }
    }

    func copyResult() {
        guard case .result(let o) = panel else { return }
        UIPasteboard.general.string = o.result.text
    }

    // MARK: The field's text

    /// The selected text, else the whole field as far as the proxy shows it. Moves the cursor to
    /// the end of the field for the latter, so the text before it is the field's text.
    func currentText() async -> (String, Bool) {
        guard let proxy else { return ("", false) }
        if let sel = proxy.selectedText, !sel.isEmpty { return (sel, true) }
        for _ in 0..<40 {
            guard let after = proxy.documentContextAfterInput, !after.isEmpty else { break }
            proxy.adjustTextPosition(byCharacterOffset: after.utf16.count)
            try? await Task.sleep(for: .milliseconds(40))
        }
        return (proxy.documentContextBeforeInput ?? "", false)
    }

    private func replace(_ old: String, fromSelection: Bool, with new: String) async {
        guard let proxy else { return }
        if fromSelection, proxy.selectedText == old { proxy.insertText(new); return }
        // The cursor is at the end of the field (currentText): take the old text back off.
        if !fromSelection, let before = proxy.documentContextBeforeInput, before.hasSuffix(old) || before == old {
            for _ in 0..<old.count { proxy.deleteBackward() }
            proxy.insertText(new)
            return
        }
        // The field changed meanwhile: add the new version rather than delete the wrong text.
        proxy.insertText(new)
    }

    /// A text dictated in the app for the keyboard, put in at the cursor.
    func insertDictation() {
        guard let text = KeyboardLink.takeDictation() else { return }
        let before = proxy?.documentContextBeforeInput ?? ""
        proxy?.insertText(before.isEmpty || before.hasSuffix(" ") || before.hasSuffix("\n") ? text : " " + text)
    }

    func dictate() { controller?.openApp("harness://dictate") }
    func openApp() { controller?.openApp("harness://keyboard") }
    func nextKeyboard() { controller?.advanceToNextInputMode() }
}
