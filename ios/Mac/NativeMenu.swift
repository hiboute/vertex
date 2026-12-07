import AppKit

/// A native NSMenu popped up at the pointer: real menu items, checkmarks and
/// enabled states, where a SwiftUI Menu with a custom label draws its items
/// greyed out.
enum NativeMenu {
    enum Item {
        case action(String, symbol: String? = nil, checked: Bool = false, enabled: Bool = true, run: () -> Void)
        case header(String)
        case separator
    }

    @MainActor static func popUp(_ items: [Item]) {
        let menu = NSMenu()
        menu.autoenablesItems = false
        for item in items {
            switch item {
            case .separator:
                menu.addItem(.separator())
            case .header(let title):
                menu.addItem(.sectionHeader(title: title))
            case .action(let title, let symbol, let checked, let enabled, let run):
                let target = Target(run)
                let mi = NSMenuItem(title: title, action: #selector(Target.fire), keyEquivalent: "")
                mi.target = target
                mi.representedObject = target  // kept alive by the item
                mi.state = checked ? .on : .off
                mi.isEnabled = enabled
                if let symbol { mi.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
                menu.addItem(mi)
            }
        }
        menu.popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)
    }

    private final class Target: NSObject {
        let run: () -> Void
        init(_ run: @escaping () -> Void) { self.run = run }
        @objc func fire() { run() }
    }
}
