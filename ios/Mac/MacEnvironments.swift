import AppKit
import SwiftUI

// MARK: - This Mac: the folder panel and the folder chip

enum MacFolderPanel {
    @MainActor static func choose(start: String? = nil) -> String? {
        let p = NSOpenPanel()
        p.canChooseDirectories = true
        p.canChooseFiles = false
        p.prompt = "Open"
        p.message = "The session's commands and files run in this folder, on this Mac."
        p.directoryURL = URL(fileURLWithPath: start ?? NSHomeDirectory())
        return p.runModal() == .OK ? p.url?.path : nil
    }
}

/// The folder chip next to This Mac: No folder, Recent (checked), Open folder…,
/// in a popover styled as the Claude app's menu.
struct MacFolderChip: View {
    @Binding var environment: HarnessEnvironment?
    @Environment(Connection.self) private var connection
    @State private var open = false

    var body: some View {
        ChipButton(icon: "folder", title: environment?.root.map { ($0 as NSString).lastPathComponent } ?? "No folder", active: open) { open.toggle() }
            .help(environment?.root.map { ($0 as NSString).abbreviatingWithTildeInPath } ?? "The session starts in your home folder")
            .popover(isPresented: $open, arrowEdge: .bottom) {
                FolderMenu(current: environment?.root, recent: Array(connection.runner.recent.prefix(8))) { choice in
                    open = false
                    switch choice {
                    case .none: environment?.root = nil
                    case .folder(let f): set(f)
                    case .open:
                        // After the popover closes, so the panel isn't behind it.
                        DispatchQueue.main.async {
                            if let p = MacFolderPanel.choose(start: environment?.root ?? connection.runner.recent.first) { set(p) }
                        }
                    }
                }
            }
    }

    private func set(_ folder: String) {
        environment?.root = folder
        connection.runner.used(folder)
    }
}

