import AppKit
import SwiftUI

/// True once no key was pressed for a second.
@MainActor @Observable
final class QuietKeyboard {
    private(set) var isQuiet = false
    @ObservationIgnored private var monitor: Any?
    @ObservationIgnored private var wait: Task<Void, Never>?

    func start() {
        isQuiet = false
        if monitor == nil {
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                MainActor.assumeIsolated { self?.keyPressed() }
                return event
            }
        }
        keyPressed()
    }

    func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        wait?.cancel()
        isQuiet = false
    }

    private func keyPressed() {
        guard !isQuiet else { return }
        wait?.cancel()
        wait = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            self?.isQuiet = true
        }
    }
}
