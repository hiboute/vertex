import AppKit
import SwiftUI

/// Whether a conversation keeps showing its newest message: until the person
/// scrolls up to read, and again once they are back at the end.
struct ScrollFollow {
    /// How far from the end still counts as the end.
    static let slack: CGFloat = 24
    private var last: CGFloat

    init(at offset: CGFloat) { last = offset }

    /// The person scrolled to `offset`, where `end` is the furthest one.
    /// True to keep following the newest message.
    mutating func moved(to offset: CGFloat, end: CGFloat) -> Bool {
        // The bounce past the end goes back up by itself: it is not a scroll up.
        let now = min(offset, end)
        defer { last = now }
        // Even a small scroll up stops it, or a reply being written would pull the person back.
        return now >= last - 0.5 && end - now <= Self.slack
    }
}

/// Behind the conversation's rows: hears the scrolls the person makes (wheel,
/// trackpad, scroller), which AppKit tells apart from the ones the app makes.
struct PersonScroll: NSViewRepresentable {
    @Binding var following: Bool

    func makeNSView(context: Context) -> Probe { Probe() }

    func updateNSView(_ view: Probe, context: Context) {
        let following = $following
        view.report = { if following.wrappedValue != $0 { following.wrappedValue = $0 } }
    }

    final class Probe: NSView {
        var report: (Bool) -> Void = { _ in }
        private weak var scroll: NSScrollView?
        private var follow = ScrollFollow(at: 0)

        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            let found = window == nil ? nil : enclosingScrollView
            guard found !== scroll else { return }
            let center = NotificationCenter.default
            center.removeObserver(self)
            scroll = found
            guard let found else { return }
            center.addObserver(self, selector: #selector(began), name: NSScrollView.willStartLiveScrollNotification, object: found)
            center.addObserver(self, selector: #selector(scrolled), name: NSScrollView.didLiveScrollNotification, object: found)
            center.addObserver(self, selector: #selector(scrolled), name: NSScrollView.didEndLiveScrollNotification, object: found)
        }

        private var position: (offset: CGFloat, end: CGFloat)? {
            guard let scroll, let document = scroll.documentView else { return nil }
            let shown = scroll.contentView.bounds
            return (shown.minY, max(0, document.frame.height + scroll.contentInsets.bottom - shown.height))
        }

        @objc private func began() {
            if let p = position { follow = ScrollFollow(at: min(p.offset, p.end)) }
        }

        @objc private func scrolled() {
            guard let p = position else { return }
            report(follow.moved(to: p.offset, end: p.end))
        }
    }
}
