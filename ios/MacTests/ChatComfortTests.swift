import AppKit
import SwiftUI
import XCTest
@testable import Vertex

/// Reading and typing in a chat on the Mac: the conversation stays where the
/// person reads, the composer takes the keyboard, a request is not answered by accident.
@MainActor
final class ChatComfortTests: XCTestCase {
    // MARK: Following the newest message

    func testAScrollUpStopsFollowingAndTheEndStartsItAgain() {
        var f = ScrollFollow(at: 1000)
        XCTAssertFalse(f.moved(to: 990, end: 1000), "a small scroll up is enough")
        XCTAssertFalse(f.moved(to: 400, end: 1000))
        XCTAssertFalse(f.moved(to: 700, end: 1000), "going down, not there yet")
        XCTAssertTrue(f.moved(to: 985, end: 1000), "close to the end counts")
    }

    func testTheBouncePastTheEndIsNotAScrollUp() {
        var f = ScrollFollow(at: 1000)
        XCTAssertTrue(f.moved(to: 1040, end: 1000))
        XCTAssertTrue(f.moved(to: 1010, end: 1000))
        XCTAssertTrue(f.moved(to: 1000, end: 1000))
    }

    @Observable final class Chat {
        var rows = Array(0..<60)
        var tail = "Hello"
        var hasMore = false
        var following = true
        var keep: String?
    }

    struct ChatHost: View {
        @Bindable var chat: Chat
        var body: some View {
            TranscriptViewport(following: $chat.following, keep: $chat.keep) {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if chat.hasMore { Button("Load earlier messages") {}.frame(maxWidth: .infinity, minHeight: 44) }
                    ForEach(chat.rows, id: \.self) { n in
                        Text("Message \(n)").frame(height: CGFloat(40 + (n * 37) % 90)).id("m\(n)")
                    }
                    Text(chat.tail).frame(width: 300, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func show<V: View>(_ view: V, size: CGSize = CGSize(width: 600, height: 500)) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let host = NSHostingView(rootView: view)
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        return window
    }

    private func scrollView(in view: NSView?) -> NSScrollView? {
        guard let view else { return nil }
        if let s = view as? NSScrollView { return s }
        for v in view.subviews { if let s = scrollView(in: v) { return s } }
        return nil
    }

    private func gap(_ s: NSScrollView) -> CGFloat { s.documentView!.frame.height - s.contentView.bounds.maxY }

    /// A person's scroll, as AppKit reports it.
    private func scroll(_ s: NSScrollView, by delta: CGFloat) {
        let center = NotificationCenter.default
        center.post(name: NSScrollView.willStartLiveScrollNotification, object: s)
        s.contentView.scroll(to: NSPoint(x: 0, y: s.contentView.bounds.minY + delta))
        s.reflectScrolledClipView(s.contentView)
        center.post(name: NSScrollView.didLiveScrollNotification, object: s)
        center.post(name: NSScrollView.didEndLiveScrollNotification, object: s)
    }

    func testAReplyBeingWrittenDoesNotMoveTheReader() async throws {
        let chat = Chat()
        let window = show(ChatHost(chat: chat))
        defer { window.contentView = nil }
        try await Task.sleep(for: .seconds(1))
        let s = try XCTUnwrap(scrollView(in: window.contentView))
        XCTAssertLessThan(gap(s), 2, "opens on the newest message")

        chat.tail = String(repeating: "More words of the reply. ", count: 40)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertLessThan(gap(s), 2, "follows the reply")

        scroll(s, by: -900)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertFalse(chat.following)
        let reading = s.contentView.bounds.minY
        for n in 0..<5 {
            chat.tail += String(repeating: "Even more words. ", count: 30)
            chat.rows.append(100 + n)
            try await Task.sleep(for: .milliseconds(100))
        }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(s.contentView.bounds.minY, reading, accuracy: 3, "stays where the person reads")
        XCTAssertGreaterThan(gap(s), 900)

        // Sending (or the button) goes back to the end.
        chat.following = true
        try await Task.sleep(for: .seconds(1))
        XCTAssertLessThan(gap(s), 2)
    }

    /// Scrolling to the end draws other rows, whose heights move the end: in a short
    /// window with an older page to load this never settled on the phone.
    func testAShortWindowSettles() async throws {
        for height in stride(from: CGFloat(60), through: 220, by: 32) {
            let chat = Chat()
            chat.hasMore = true
            let window = show(ChatHost(chat: chat), size: CGSize(width: 480, height: height))
            defer { window.contentView = nil }
            let start = Date()
            for n in 0..<6 {
                chat.tail += String(repeating: "More words. ", count: 20)
                chat.rows.append(200 + n)
                try await Task.sleep(for: .milliseconds(50))
            }
            try await Task.sleep(for: .milliseconds(700))
            XCTAssertLessThan(Date().timeIntervalSince(start), 4, "the main thread stays free at \(height)")
            XCTAssertLessThan(gap(try XCTUnwrap(scrollView(in: window.contentView))), 2, "at the end at \(height)")
        }
    }

    func testAScrollBackToTheEndFollowsAgain() async throws {
        let chat = Chat()
        let window = show(ChatHost(chat: chat))
        defer { window.contentView = nil }
        try await Task.sleep(for: .seconds(1))
        let s = try XCTUnwrap(scrollView(in: window.contentView))
        scroll(s, by: -300)
        XCTAssertFalse(chat.following)
        try await Task.sleep(for: .milliseconds(200))
        scroll(s, by: gap(s))
        XCTAssertTrue(chat.following)
    }

    // MARK: Slash commands

    func testTheHighlightedCommandStaysOnShow() {
        XCTAssertEqual(Composer.visible(3, pick: 2, limit: 8), 0..<3)
        XCTAssertEqual(Composer.visible(20, pick: 7, limit: 8), 0..<8)
        XCTAssertEqual(Composer.visible(20, pick: 8, limit: 8), 1..<9)
        XCTAssertEqual(Composer.visible(20, pick: 19, limit: 8), 12..<20)
        XCTAssertEqual(Composer.visible(0, pick: 0, limit: 8), 0..<0)
    }

    // MARK: Text size

    func testTextSizeStepsWithinTheSettingsRange() {
        XCTAssertEqual(TextSize.stepped(0, by: 1), 15, "not set is the standard 14")
        XCTAssertEqual(TextSize.stepped(0, by: -1), 13)
        XCTAssertEqual(TextSize.stepped(22, by: 1), 22)
        XCTAssertEqual(TextSize.stepped(10, by: -1), 10)
    }

    // MARK: Answering a request

    func testKeysAnswerOnlyOnceTheTypingStopped() async throws {
        let keys = QuietKeyboard()
        keys.start()
        defer { keys.stop() }
        XCTAssertFalse(keys.isQuiet, "a request that just appeared")
        try await Task.sleep(for: .milliseconds(1600))
        XCTAssertTrue(keys.isQuiet)
        keys.start()
        XCTAssertFalse(keys.isQuiet, "the next request waits again")
    }

    // MARK: Typing (needs the keyboard, so only when asked: TEST_RUNNER_VERTEX_KEYS=1)

    @Observable final class Field { var text = ""; var sent: [String] = [] }

    struct FieldHost: View {
        @Bindable var field: Field
        var body: some View {
            Composer(text: $field.text, attachments: .constant([]), placeholder: "Message", running: false, permission: nil,
                     commands: [SlashCommand(name: "compact"), SlashCommand(name: "commit"), SlashCommand(name: "goal")],
                     onSend: { _ in field.sent.append(field.text); field.text = "" }, onStop: {})
                .frame(width: 600, height: 400)
        }
    }

    private func press(_ window: NSWindow, _ chars: String, code: UInt16, _ mods: NSEvent.ModifierFlags = []) async throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let e = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
                                                   windowNumber: window.windowNumber, context: nil, characters: chars,
                                                   charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code))
            NSApp.sendEvent(e)
        }
        try await Task.sleep(for: .milliseconds(150))
    }

    func testTypingWithoutTheMouse() async throws {
        guard ProcessInfo.processInfo.environment["VERTEX_KEYS"] != nil else { throw XCTSkip("Takes the keyboard for a moment.") }
        NSApp.setActivationPolicy(.accessory)
        let field = Field()
        let window = show(FieldHost(field: field))
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        defer { window.close() }
        for _ in 0..<20 where NSApp.keyWindow !== window {
            try await Task.sleep(for: .milliseconds(200))
            window.makeKeyAndOrderFront(nil)
        }
        guard NSApp.keyWindow === window else { return XCTFail("the test needs the keyboard, and another app has it") }
        try await Task.sleep(for: .milliseconds(500))

        // The caret is in the field without a click.
        try await press(window, "h", code: 4)
        XCTAssertEqual(field.text, "h")
        try await press(window, "\r", code: 36, .shift)
        try await press(window, "i", code: 34)
        XCTAssertEqual(field.text, "h\ni", "Shift-Return is a new line")
        XCTAssertEqual(field.sent, [])
        try await press(window, "\r", code: 36)
        XCTAssertEqual(field.sent, ["h\ni"])
        XCTAssertEqual(field.text, "")

        // Slash commands: down, Return completes, Return sends.
        try await press(window, "/", code: 44)
        try await press(window, "c", code: 8)
        try await press(window, "\u{F701}", code: 125, [.function, .numericPad])
        try await press(window, "\r", code: 36)
        XCTAssertEqual(field.text, "/commit ")
        try await press(window, "\r", code: 36)
        XCTAssertEqual(field.sent.last, "/commit ")

        // Esc closes the list: Return sends what was typed.
        try await press(window, "/", code: 44)
        try await press(window, "g", code: 5)
        try await press(window, "\u{1b}", code: 53)
        try await press(window, "\r", code: 36)
        XCTAssertEqual(field.sent.last, "/g")
    }
}
