import SwiftUI

/// Voicebox's models on the Voice screen, as the web page's Models card:
/// each with its size and state, Download when missing, Delete when downloaded.
/// Models are shared by every admin of the Voicebox server.
struct VoiceModelsSection: View {
    var models: [VoiceStudio.Model]
    /// Reads the state again (a download shows its progress there).
    var reload: () async -> Void
    @Environment(HarnessStore.self) private var store
    @State private var busy = false
    @State private var error: String?
    @State private var deleting: VoiceStudio.Model?

    var body: some View {
        Section {
            if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
            let shown = VoiceStudio.shownModels(models)
            if shown.isEmpty { Text("Voicebox lists no model.").foregroundStyle(Theme.secondary) }
            ForEach(shown) { m in row(m) }
        } header: {
            Text("Models")
        } footer: {
            Text("Downloaded on the Voicebox server on first use; a generation downloads its model when missing.")
        }
        .confirmationDialog("Delete \(deleting?.label ?? "this model") from the Voicebox server?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { m in
            Button("Delete", role: .destructive) { Task { await act { try await VoiceStudio.deleteModel(store.rpc, m.name) } } }
        }
    }

    private func row(_ m: VoiceStudio.Model) -> some View {
        HStack(spacing: Space.s) {
            VStack(alignment: .leading, spacing: 2) {
                Text(m.label).font(Typo.bodyStrong).lineLimit(1)
                if let size = m.size { Text(size).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            }
            Spacer(minLength: Space.s)
            if m.downloading {
                ProgressView().controlSize(.small)
                Text("downloading…").font(Typo.footnote).foregroundStyle(Theme.secondary)
            } else if m.downloaded {
                Text(m.loaded ? "loaded" : "ready").font(Typo.caption).foregroundStyle(m.loaded ? Theme.success : Theme.secondary)
                Button("Delete", role: .destructive) { deleting = m }
                    .buttonStyle(.borderless).disabled(busy)
                    .accessibilityIdentifier("voice.model.delete.\(m.name)")
            } else {
                Button("Download") { Task { await act { try await VoiceStudio.downloadModel(store.rpc, m.name) } } }
                    .buttonStyle(.bordered).controlSize(.small).disabled(busy)
                    .accessibilityIdentifier("voice.model.download.\(m.name)")
            }
        }
        .padding(.vertical, Space.xxs)
        .accessibilityIdentifier("voice.model.\(m.name)")
    }

    private func act(_ call: () async throws -> Void) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        busy = true
        defer { busy = false }
        do {
            try await call()
            error = nil
            await reload()
        } catch let e { error = e.localizedDescription }
    }
}

/// A voice's samples (the recordings it was cloned from): play each, and
/// remove one while another stays. Loaded when opened.
struct VoiceSamplesRows: View {
    var voice: VoiceStudio.Voice
    var player: VoicePlayer
    @Environment(HarnessStore.self) private var store
    @State private var open = false
    @State private var samples: [VoiceStudio.Sample]?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            if let error { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
            if let samples {
                if samples.isEmpty { Text("No samples (preset or designed voice).").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                ForEach(samples) { s in row(s, last: samples.count < 2) }
            } else if error == nil {
                ProgressView().frame(maxWidth: .infinity)
            }
        } label: {
            Text(voice.kind == "cloned" ? "Samples · \(voice.samples)" : "Samples")
        }
        .accessibilityIdentifier("voice.samples")
        .onChange(of: open) { _, on in if on { Task { await load() } } }
        .onChange(of: voice.id) { _, _ in samples = nil; open = false; error = nil }
    }

    private func row(_ s: VoiceStudio.Sample, last: Bool) -> some View {
        let key = "sample-" + s.id
        return HStack(alignment: .top, spacing: Space.s) {
            Button { Task { await play(s) } } label: {
                Image(systemName: player.playing == key ? "pause.fill" : "play.fill")
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(player.playing == key ? "Pause" : "Play")
            Text(s.text.isEmpty ? "No words given" : s.text).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3)
            Spacer(minLength: Space.xs)
            Button("Remove", role: .destructive) { Task { await remove(s) } }
                .buttonStyle(.borderless).font(Typo.footnote)
                // A cloned voice keeps at least one sample.
                .disabled(busy || last)
                .accessibilityIdentifier("voice.sample.remove.\(s.id)")
        }
        .accessibilityIdentifier("voice.sample.\(s.id)")
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { samples = voice.kind == "cloned" ? Demo.voiceSamples : []; return }
        #endif
        do {
            samples = try await VoiceStudio.samples(store.rpc, voice: voice.id)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func play(_ s: VoiceStudio.Sample) async {
        let key = "sample-" + s.id
        if player.playing == key { player.stop(); return }
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            let file: URL
            if let f = player.files[key] { file = f } else { file = try await VoiceStudio.sampleAudio(store.rpc, s.id); player.files[key] = file }
            try player.play(file, id: key)
        } catch let e { error = e.localizedDescription }
    }

    private func remove(_ s: VoiceStudio.Sample) async {
        #if DEBUG
        if Demo.isOn { samples?.removeAll { $0.id == s.id }; return }
        #endif
        busy = true
        defer { busy = false }
        do {
            try await VoiceStudio.deleteSample(store.rpc, s.id)
            samples?.removeAll { $0.id == s.id }
            error = nil
        } catch let e { error = e.localizedDescription }
    }
}
