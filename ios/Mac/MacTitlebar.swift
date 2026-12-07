import AppKit
import SwiftUI

/// The window's title bar is hidden and the content runs under it, so the
/// header rows stand in for it. Their empty parts behave like a title bar:
/// a double-click does what System Settings > Desktop & Dock says
/// (zoom, fill, minimize or nothing), and a drag moves the window.
/// Buttons and menus in the row keep their own clicks.
extension View {
    func macTitlebar() -> some View { background(MacTitlebarArea()) }
}

struct MacTitlebarArea: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Area() }
    func updateNSView(_ view: NSView, context: Context) {}

    final class Area: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

        override func mouseDown(with event: NSEvent) {
            guard let window else { return super.mouseDown(with: event) }
            if event.clickCount == 2 {
                MacTitlebarArea.doubleClick(window)
            } else {
                window.performDrag(with: event)
            }
        }
    }

    /// What a title bar double-click does, read from the system setting.
    enum Action: Equatable { case zoom, minimize, none }

    static func action(_ defaults: UserDefaults = .standard) -> Action {
        // macOS 11+: "Maximize"/"Zoom"/"Fill", "Minimize", "None"/"Do Nothing".
        if let s = defaults.string(forKey: "AppleActionOnDoubleClick") {
            switch s.lowercased() {
            case "minimize": return .minimize
            case "none", "do nothing": return .none
            default: return .zoom
            }
        }
        // Older systems: a single switch for minimizing.
        return defaults.bool(forKey: "AppleMiniaturizeOnDoubleClick") ? .minimize : .zoom
    }

    @MainActor static func doubleClick(_ window: NSWindow) {
        switch action() {
        case .zoom: window.performZoom(nil)
        case .minimize: window.performMiniaturize(nil)
        case .none: break
        }
    }
}
