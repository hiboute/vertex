import Foundation

/// The Voice page's models and voice samples, as the web page
/// (plugins/voicebox/voice-studio: `Models`, the Samples list; index.js
/// `model.download`, `model.delete`, `voice.samples`, `sample.delete`,
/// `/sample-audio`).
extension VoiceStudio {
    /// A Voicebox model (`/api/voice-studio/state` `models`).
    struct Model: Equatable, Identifiable {
        var name: String
        var label: String
        var downloaded: Bool
        var downloading: Bool
        var loaded: Bool
        var sizeMb: Double?
        var id: String { name }

        init?(_ v: JSONValue) {
            guard let name = v["name"]?.string, !name.isEmpty else { return nil }
            self.name = name
            label = v["label"]?.string ?? name
            downloaded = v["downloaded"]?.bool ?? false
            downloading = v["downloading"]?.bool ?? false
            loaded = v["loaded"]?.bool ?? false
            sizeMb = v["sizeMb"]?.double
        }

        /// "1240 MB".
        var size: String? { sizeMb.map { "\(Int($0.rounded())) MB" } }
        /// "loaded", "ready", "downloading…" or nil (not downloaded).
        var stateText: String? { downloading ? "downloading…" : downloaded ? (loaded ? "loaded" : "ready") : nil }
    }

    /// The models the page lists: not the LLMs Voicebox also carries.
    static func shownModels(_ models: [Model]) -> [Model] {
        models.filter { $0.name.range(of: #"^(qwen-llm|qwen3-?[0-9.]+b-llm)"#, options: [.regularExpression, .caseInsensitive]) == nil }
    }

    /// A voice's sample: a recording and the words spoken in it.
    struct Sample: Equatable, Identifiable {
        var id: String
        var text: String
        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            text = v["text"]?.string ?? ""
        }
    }

    /// "preset", "designed", "3 samples", as the web's voice tag.
    static func kindText(_ v: Voice) -> String {
        switch v.kind {
        case "preset": "preset"
        case "designed": "designed"
        default: v.samples == 1 ? "1 sample" : "\(v.samples) samples"
        }
    }

    private static let page = ["x-harness": "1"]

    @MainActor static func samples(_ rpc: RPCClient, voice: String) async throws -> [Sample] {
        let v = try await rpc.http("POST", "\(base)/act", json: ["action": "voice.samples", "voice": .string(voice)], headers: page)
        return (v["samples"]?.array ?? []).compactMap(Sample.init)
    }

    @MainActor static func deleteSample(_ rpc: RPCClient, _ id: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "sample.delete", "sample": .string(id)], headers: page)
    }

    /// A sample's audio as a local file.
    @MainActor static func sampleAudio(_ rpc: RPCClient, _ id: String) async throws -> URL {
        try await rpc.download("\(base)/sample-audio", query: ["id": id], filename: "sample-\(id.prefix(12)).wav", folder: "voice-samples")
    }

    /// Download a model on the Voicebox server (shared by every admin).
    @MainActor static func downloadModel(_ rpc: RPCClient, _ name: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "model.download", "model": .string(name)], headers: page)
    }

    @MainActor static func deleteModel(_ rpc: RPCClient, _ name: String) async throws {
        try await rpc.http("POST", "\(base)/act", json: ["action": "model.delete", "model": .string(name)], headers: page)
    }

    /// The creations the queue shows: what waits or runs, and what ended in the last day.
    static func queueShown(_ jobs: Jobs?, now: Date = Date()) -> [CloneJob] {
        (jobs?.recent ?? []).filter { j in
            if j.isActive { return true }
            #if DEBUG
            if Demo.isOn { return true }
            #endif
            guard let t = j.finishedAt ?? j.createdAt else { return false }
            return now.timeIntervalSince(t) < 86_400
        }
    }
}

#if DEBUG
extension Demo {
    static let voiceSamples: [VoiceStudio.Sample] = ([
        ["id": "s1", "text": "Ce matin, je marche au bord de la rivière. Le soleil se lève et les oiseaux chantent."],
        ["id": "s2", "text": "Tout est calme, et je prends le temps de profiter de ce moment."],
    ] as [JSONValue]).compactMap(VoiceStudio.Sample.init)
}
#endif
