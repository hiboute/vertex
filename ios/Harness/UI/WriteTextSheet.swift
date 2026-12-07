import SwiftUI

/// "Write it for me" on the Voice screen: say in a few words what the voice
/// should say, pick a length, and the Sparks' LLM (LiteLLM `spark`, the same
/// model as the translation) writes a text ready to read aloud, in the spoken
/// language, into Text to speak. With text already typed, it can rework that
/// text instead ("more formal", "shorter"). Same route as the web page's writer.
struct WriteTextSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// The spoken language: the text is written in it.
    var language: String
    var voiceName: String
    /// The text already in Text to speak (rewritten on request).
    var current: String
    /// The written text.
    var done: (String) -> Void

    @AppStorage("voice.writeLength") private var length = "short"
    @State private var prompt = ""
    @State private var rewrite = false
    @State private var busy = false
    @State private var error: String?

    private var hasText: Bool { !current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var disabled: Bool { busy || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var confirm: String { busy ? "Writing…" : rewrite && hasText ? "Rewrite" : "Write" }

    var body: some View {
        #if os(macOS)
        MacSheet(title: "Write it for me", confirm: confirm, confirmDisabled: disabled,
                 onCancel: { dismiss() }, onConfirm: { Task { await write() } }) {
            fields
        }
        #else
        NavigationStack {
            Form { fields }
                .navigationTitle("Write it for me").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(confirm) { Task { await write() } }
                            .disabled(disabled)
                            .accessibilityIdentifier("writeText.write")
                    }
                }
        }
        .interactiveDismissDisabled(busy)
        #endif
    }

    @ViewBuilder private var fields: some View {
        Section {
            TextField(rewrite && hasText ? "How to change it: more formal, shorter…" : "A warm welcome for my podcast about wine",
                      text: $prompt, axis: .vertical)
                .lineLimit(2...6)
                .onChange(of: prompt) { _, p in if p.count > 2000 { prompt = String(p.prefix(2000)) } }
                .accessibilityIdentifier("writeText.prompt")
            Picker("Length", selection: $length) {
                ForEach(VoiceStudio.writeLengths) { Text($0.label).tag($0.id) }
            }
            .accessibilityIdentifier("writeText.length")
            if hasText {
                Toggle("Rewrite the text I typed", isOn: $rewrite)
                    .accessibilityIdentifier("writeText.rewrite")
            }
        } header: {
            Text(rewrite && hasText ? "How should \(voiceName)'s text change?" : "What should \(voiceName) say?")
        } footer: {
            Text("The Sparks write it in \(VoiceStudio.name(language)), ready to read aloud. It goes into Text to speak, where you can edit it before Generate.")
        }
        if busy {
            Section { HStack(spacing: Space.s) { ProgressView().controlSize(.small); Text("Writing on the Sparks…").foregroundStyle(Theme.secondary) } }
        }
        if let error {
            Section { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("writeText.error") }
        }
    }

    private func write() async {
        let p = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !p.isEmpty, !busy else { return }
        busy = true
        defer { busy = false }
        #if DEBUG
        if Demo.isOn { done("Willkommen zu unserem Weinpodcast. Heute sprechen wir über die Weine der Loire."); dismiss(); return }
        #endif
        do {
            let text = try await VoiceStudio.write(store.rpc, prompt: p, language: language, length: length, voice: voiceName,
                                                   rewrite: rewrite && hasText ? current : nil)
            error = nil
            done(text)
            dismiss()
        } catch let e { error = e.localizedDescription }
    }
}
