#if os(iOS)
import SwiftUI
import UIKit

/// Settings > Vertex keyboard: how to turn the keyboard on, the model it uses, and a field to
/// try it. The keyboard itself is the VertexKeyboard extension (ios/Keyboard).
struct KeyboardSetupView: View {
    @Environment(HarnessStore.self) private var store
    @State private var models: [WritingModel] = []
    @State private var fallback: WritingModel?
    @State private var chosen: String = KeyboardLink.link()?.model?.key ?? ""
    @State private var loadError: String?
    @State private var trial = ""

    private var hasPlugin: Bool { FeatureAvailability.shared.offers(.writing) }

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Write better in every app").font(.headline)
                    Text("The Vertex keyboard fixes mistakes, improves and rewrites your sentences, changes their tone, writes fluent English, translates, and writes what you ask, with the models of your Vertex server. You see each change marked before you use it.")
                        .font(.subheadline).foregroundStyle(Theme.secondary)
                }
                .padding(.vertical, 4)
            }
            if !hasPlugin {
                Section {
                    Label("Install Writing help from Discover, in Plugins on your Vertex server: the keyboard needs it.", systemImage: "puzzlepiece.extension")
                }
            }
            Section {
                step(1, "Open Settings, then Keyboards, and turn on Vertex.")
                step(2, "Turn on Allow Full Access, so the keyboard can reach your server. It sends the text you ask it to work on to your Vertex server, and nowhere else.")
                step(3, "In any app, hold the globe key and choose Vertex.")
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
                .accessibilityIdentifier("keyboard.openSettings")
            } header: { Text("Turn it on") }
            Section {
                Picker("Model", selection: $chosen) {
                    Text(fallback.map { "Your default (\($0.name))" } ?? "Your default model").tag("")
                    ForEach(models) { m in Text(m.name).tag(m.key) }
                }
                .onChange(of: chosen) { _, key in KeyboardLink.setModel(models.first { $0.key == key }) }
                if let loadError { Text(loadError).font(.footnote).foregroundStyle(Theme.secondary) }
            } header: { Text("Model") } footer: {
                Text("A fast model answers sooner: the keyboard waits for one answer each time.")
            }
            Section {
                TextField("Type here, then pick Vertex with the globe key", text: $trial, axis: .vertical)
                    .lineLimit(3...6)
                    .accessibilityIdentifier("keyboard.trial")
            } header: { Text("Try it") }
            Section {
                Text("Dictation: the keyboard's microphone opens Vertex, which listens and hands the text back to the keyboard when you return to your app.")
                    .font(.footnote).foregroundStyle(Theme.secondary)
            }
        }
        .dsGroupedList()
        .navigationTitle("Vertex keyboard").navigationBarTitleDisplayMode(.inline)
        .task(id: hasPlugin) { await load() }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(n)").font(.subheadline.weight(.semibold)).frame(width: 22, height: 22)
                .background(Theme.sunken, in: Circle())
            Text(text).font(.subheadline)
        }
    }

    private func load() async {
        guard hasPlugin, !Demo.isOn, let server = Config.server else { return }
        do {
            let r = try await WritingClient(server: server, cookie: store.auth.cookieHeader).models()
            models = r.models
            fallback = r.fallback
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
    }
}

/// Opened by the keyboard's microphone (`harness://dictate`): listen, then hand the text to the
/// keyboard, which puts it in when the person goes back to the app they were typing in.
struct DictateForKeyboardView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var dictation = Dictation()
    @State private var text = ""
    @State private var handed = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                ScrollView {
                    Text(text.isEmpty ? (dictation.isListening ? "Listening…" : "Tap the microphone and speak.") : text)
                        .font(.title3)
                        .foregroundStyle(text.isEmpty ? Theme.secondary : Theme.ink)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                }
                if case .denied(let why) = dictation.state {
                    Text(why).font(.footnote).foregroundStyle(Theme.secondary).padding(.horizontal)
                }
                if handed {
                    Label("Go back to the app you were typing in (top left): the Vertex keyboard puts the text in.", systemImage: "arrow.uturn.backward")
                        .font(.subheadline).padding(.horizontal)
                } else {
                    Button {
                        Task {
                            if dictation.isListening { dictation.stop() }
                            else { await dictation.start(current: text) { text = $0 } }
                        }
                    } label: {
                        Image(systemName: dictation.isListening ? "stop.fill" : "mic.fill")
                            .font(.system(size: 30, weight: .semibold)).foregroundStyle(Theme.onAccent)
                            .frame(width: 76, height: 76).background(Theme.accent, in: Circle())
                            .scaleEffect(dictation.isListening ? 1 + dictation.level * 0.25 : 1)
                    }
                    .accessibilityLabel(dictation.isListening ? "Stop" : "Dictate")
                    .accessibilityIdentifier("dictate.mic")
                }
                Spacer(minLength: 12)
            }
            .navigationTitle("Dictate for the keyboard").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dictation.stop(); dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dictation.stop()
                        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !t.isEmpty { KeyboardLink.putDictation(t); handed = true } else { dismiss() }
                    }
                    .disabled(handed)
                }
            }
            .task { await dictation.start(current: "") { text = $0 } }
        }
    }
}
#endif
