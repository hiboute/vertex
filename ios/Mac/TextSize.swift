import Foundation

/// View > Bigger Text, Smaller Text, Actual Size: Settings > General > Font size,
/// one step at a time. It shows at once and is saved to the server after the last step.
@MainActor
enum TextSize {
    nonisolated static let standard = 14
    nonisolated static let range = 10...22

    /// The size one step up or down from `px` (0 is not set: the standard size).
    nonisolated static func stepped(_ px: Int, by step: Int) -> Int {
        min(max((px == 0 ? standard : px) + step, range.lowerBound), range.upperBound)
    }

    private static var saving: Task<Void, Never>?

    /// `step` 0 goes back to the standard size.
    static func change(by step: Int, store: HarnessStore) {
        let defaults = UserDefaults.standard
        let px = step == 0 ? standard : stepped(defaults.integer(forKey: AppPrefs.fontSize), by: step)
        defaults.set(px, forKey: AppPrefs.fontSize)
        saving?.cancel()
        saving = Task {
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            let model = store.settingsModel
            if model.settings == nil {
                // Reading them applies the size saved before: keep the new one.
                await model.load()
                if !Task.isCancelled { defaults.set(px, forKey: AppPrefs.fontSize) }
            }
            guard !Task.isCancelled, model.writable else { return }
            if let error = await model.set(WebSettings.Key.fontSize, .number(Double(px))) { store.lastError = error }
        }
    }
}
