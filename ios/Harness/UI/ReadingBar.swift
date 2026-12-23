import SwiftUI

/// Above the composer while an answer is read aloud (the Voice plugin), as the
/// web's reading bar: where the reading is, Stop, and the person's voice
/// settings (voice, speed, read answers aloud automatically) in a menu.
struct ReadingBar: View {
    @Environment(HarnessStore.self) private var store
    var sessionId: String
    @State private var note: String?

    private var reader: ReadAloud { store.readAloud }
    private var mine: Bool { reader.key?.hasPrefix(sessionId + "/") == true }

    var body: some View {
        if reader.available, mine || reader.error != nil || note != nil {
            HStack(spacing: Space.s) {
                Image(systemName: "speaker.wave.2").foregroundStyle(Theme.tertiary)
                Text(statusText).font(Typo.footnote).foregroundStyle(reader.error != nil || note != nil ? Theme.danger : Theme.secondary)
                    .lineLimit(2)
                    .accessibilityIdentifier("readingBar.status")
                Spacer(minLength: Space.s)
                if mine {
                    Button("Stop") { reader.stop() }
                        .buttonStyle(.bordered).controlSize(.small)
                        .accessibilityIdentifier("readingBar.stop")
                } else {
                    Button("Dismiss") { reader.dismissError(); note = nil }
                        .buttonStyle(.bordered).controlSize(.small)
                }
                settingsMenu
            }
            .padding(.horizontal, Space.l).padding(.vertical, Space.xs)
            .macColumn()
            .transition(.opacity)
        }
    }

    private var statusText: String {
        if let note { return note }
        if let e = reader.error { return e }
        switch reader.status {
        case .loading: return "Preparing the voice…"
        case .playing: return "Reading aloud, part \(reader.index) of \(reader.total)"
        case .idle: return "Voice settings"
        }
    }

    private var settingsMenu: some View {
        Menu {
            Picker("Voice", selection: Binding(get: { reader.settings.voice }, set: { v in change { $0.voice = v } })) {
                Text("Follows the language").tag("auto")
                ForEach(reader.voices, id: \.self) { Text($0).tag($0) }
            }
            .pickerStyle(.menu)
            Picker("Speed", selection: Binding(get: { reader.settings.speed }, set: { v in change { $0.speed = v } })) {
                ForEach(ReadAloud.speeds, id: \.self) { s in Text(Self.speedLabel(s)).tag(s) }
            }
            .pickerStyle(.menu)
            Toggle("Read answers aloud automatically", isOn: Binding(get: { reader.settings.autoRead }, set: { v in change { $0.autoRead = v } }))
        } label: {
            Image(systemName: "slider.horizontal.3").frame(width: 28, height: 28).contentShape(Rectangle())
        }
        .accessibilityLabel("Voice settings")
        .accessibilityIdentifier("readingBar.settings")
    }

    static func speedLabel(_ s: Double) -> String {
        (s == s.rounded() ? String(Int(s)) : String(s)) + "×"
    }

    private func change(_ edit: @escaping (inout ReadAloud.Settings) -> Void) {
        note = nil
        Task {
            do { try await reader.save(store.rpc, edit) } catch { note = (error as? LocalizedError)?.errorDescription ?? "Not saved." }
        }
    }
}
