import XCTest
import AVFoundation
@testable import Harness

final class VoiceStudioTests: XCTestCase {
    func testEnabledFlags() {
        let e = VoiceStudio.Enabled(["enabled": true, "voicebox": true, "catalog": true, "translate": true])
        XCTAssertEqual(e, VoiceStudio.Enabled(on: true, voicebox: true, catalog: true, translate: true))
        // An older host without the voicebox and catalog flags: Voicebox alone, no catalog.
        XCTAssertTrue(VoiceStudio.Enabled(["enabled": true]).voicebox)
        XCTAssertFalse(VoiceStudio.Enabled(["enabled": true]).catalog)
        XCTAssertFalse(VoiceStudio.Enabled(["enabled": true]).translate)
        XCTAssertFalse(VoiceStudio.Enabled(["enabled": false]).voicebox)
    }

    /// 6 Dec 2026: a Switch planner drain stopped Voicebox and the Voice screen showed the tunnel's
    /// page. The host now answers 503 "The voice service is off..." and the screen offers Start.
    func testVoiceServiceOffAndPower() {
        XCTAssertTrue(VoiceStudio.Enabled(["enabled": true, "power": true]).power)
        XCTAssertFalse(VoiceStudio.Enabled(["enabled": true]).power)
        XCTAssertTrue(VoiceStudio.isOff(HarnessError.remote(code: "http-503", message: "The voice service is off on the Sparks. Voicebox is not answering (502).")))
        XCTAssertFalse(VoiceStudio.isOff(HarnessError.remote(code: "http-503", message: "Model is loading")))
        XCTAssertFalse(VoiceStudio.isOff(HarnessError.offline))
        // Asked with off=200, the host answers 200 {"off": true}: the same screen.
        XCTAssertThrowsError(try VoiceStudio.stateAnswer(["off": true, "error": "The voice service is off on the Sparks. Voicebox is not answering (502)."])) {
            XCTAssertTrue(VoiceStudio.isOff($0))
        }
        XCTAssertThrowsError(try VoiceStudio.stateAnswer(["off": true])) { XCTAssertTrue(VoiceStudio.isOff($0)) }
        XCTAssertEqual(try VoiceStudio.stateAnswer(["voices": [["id": "p1", "name": "Ada"]]]).voices.map(\.id), ["p1"])
        let p = VoiceStudio.Power([
            "canStart": true,
            "recipe": ["id": "voice-qwen4", "label": "Voice: Voicebox and Parakeet with Qwen4 35B-A3B Unbound FP8, both Sparks (Voice page)", "nodes": ["gpu-1", "gpu-2"], "available": true, "missing": []],
            "voicebox": "off", "parakeet": "ready",
            "llm": ["route": "spark", "node": "gpu-1", "label": "Qwen3.8 Flash Next FP4, both Sparks", "live": true],
            "job": ["id": "j1", "state": "running", "title": "Start", "detail": "Loading weights", "progress": .number(0.4), "started": 100],
            "busy": nil,
        ])
        XCTAssertTrue(p.canStart)
        XCTAssertEqual(p.voicebox, "off")
        XCTAssertEqual(p.modelName, "Qwen4 35B-A3B Unbound FP8")
        XCTAssertEqual(p.recipeNodes, ["gpu-1", "gpu-2"])
        XCTAssertTrue(p.spansBoth)
        XCTAssertEqual(p.job?.isRunning, true)
        XCTAssertEqual(p.job?.progress, 0.4)
        XCTAssertNil(p.busy)
        XCTAssertEqual(p.llmLabel, "Qwen3.8 Flash Next FP4, both Sparks")
        let none = VoiceStudio.Power(["recipe": ["id": "voice-qwen4", "label": "voice-qwen4", "available": false, "missing": ["Qwen/Qwen4-35B-A3B-FP8 on gpu-2"]], "voicebox": "off", "busy": ["title": "Switch planner"]])
        XCTAssertFalse(none.canStart)
        XCTAssertEqual(none.missing, ["Qwen/Qwen4-35B-A3B-FP8 on gpu-2"])
        XCTAssertEqual(none.busy, "Switch planner")
        XCTAssertNil(none.job)
        XCTAssertFalse(none.spansBoth, "an older host sends no nodes: the one-Spark wording stays")
    }

    func testWriterFlagAndLengths() {
        XCTAssertTrue(VoiceStudio.Enabled(["enabled": true, "translate": true, "write": true]).write)
        // A host before the writer: no Write it for me.
        XCTAssertFalse(VoiceStudio.Enabled(["enabled": true, "translate": true]).write)
        XCTAssertEqual(VoiceStudio.writeLengths.map(\.id), ["short", "medium", "long"])
    }

    /// 5 Dec 2026: the Sparks' model was unloaded, the route answered 502 with its reason,
    /// and Cloudflare swapped it for its own JSON, which the Voice screen showed raw.
    func testCloudflareErrorReadsAsOneSentence() {
        let cf = Data(#"{"type":"https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-502/","title":"Error 502: Bad gateway","status":502,"detail":"The origin web server returned an invalid or incomplete response to Cloudflare."}"#.utf8)
        let m = RPCClient.httpFailure(status: 502, contentType: "application/problem+json", body: cf)
        XCTAssertEqual(m, "The server did not answer through Cloudflare (Bad gateway, HTTP 502). It may be restarting or busy: try again in a minute.")
        XCTAssertFalse(m.contains("{"))
        let page = Data("<html><title>vertex.example.com | 504: Gateway time-out</title>cloudflare</html>".utf8)
        XCTAssertEqual(RPCClient.httpFailure(status: 504, contentType: "text/html", body: page),
                       "The server did not answer through Cloudflare (HTTP 504). It may be restarting or busy: try again in a minute.")
        XCTAssertEqual(RPCClient.httpFailure(status: 502, contentType: "text/plain", body: Data("upstream error: socket hang up".utf8)),
                       "The server answered HTTP 502: upstream error: socket hang up")
        XCTAssertEqual(RPCClient.httpFailure(status: 500, contentType: "text/html", body: Data("<h1>x</h1>".utf8)), "The server answered HTTP 500.")
    }

    func testVoiceboxLanguagesFollowTheEngine() {
        let s = Demo.voiceState
        XCTAssertEqual(s.languages(for: "kokoro"), ["en", "fr"])
        XCTAssertEqual(s.languages(for: "unknown"), ["en", "fr", "de"])
        XCTAssertEqual(s.languages(for: nil), ["en", "fr", "de"])
        XCTAssertEqual(s.voices.map(\.engine), ["qwen", "kokoro", "qwen"])
        XCTAssertEqual(s.takes.first?.seconds, 7.2)
        XCTAssertNotNil(s.takes.first?.createdAt)
    }

    func testVoiceLicense() {
        let v = VoiceStudio.Voice(["id": "p3", "name": "Rachel", "license": "CC-BY-4.0", "licenseReference": "https://example.com/r",
                                   "description": "A calm voice"])
        XCTAssertEqual(v?.license, "CC-BY-4.0")
        XCTAssertEqual(v?.licenseReference, "https://example.com/r")
        XCTAssertEqual(v?.detail, "A calm voice")
        let none = VoiceStudio.Voice(["id": "p1", "name": "CHR", "license": nil, "licenseReference": nil])
        XCTAssertNil(none?.license)
        XCTAssertNil(none?.licenseReference)
        XCTAssertNil(VoiceStudio.Voice(["name": "no id"]))
        XCTAssertEqual(VoiceStudio.licenseName("explicit-permission"), "Explicit permission")
        XCTAssertEqual(VoiceStudio.licenses.map { $0.id }, ["unknown", "CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "explicit-permission", "other"])
    }

    func testCatalogSearch() {
        let r = Demo.voiceCatalog
        XCTAssertTrue(r.hasMore)
        XCTAssertFalse(r.byId)
        XCTAssertEqual(r.voices.map(\.id), ["21m00Tcm4TlvDq8ikWAM", "ThT5KcBeYPX3keUQqHPh"])
        XCTAssertEqual(r.voices[0].summary, "female · american · young")
        XCTAssertEqual(r.voices[0].labels["use_case"], "narration")
        XCTAssertTrue(r.voices[0].preview)
        XCTAssertFalse(r.voices[1].preview)
        XCTAssertEqual(r.voices[1].languages, ["fr", "en"])
        XCTAssertNil(r.voices[1].description)

        let byId = VoiceStudio.SearchResult(["voices": [["voice_id": "abc", "name": "A"], ["name": "no id"]], "by_id": true])
        XCTAssertTrue(byId.byId)
        XCTAssertFalse(byId.hasMore)
        XCTAssertEqual(byId.voices.map(\.name), ["A"])
        XCTAssertEqual(byId.voices[0].languages, [])
    }

    func testCloneJobs() {
        let q = Demo.voiceJobs
        XCTAssertEqual(q.running, 1)
        XCTAssertEqual(q.queued, 1)
        XCTAssertTrue(q.hasActive)
        XCTAssertEqual(q.recent.map(\.id), ["j2", "j1", "j0", "jf"])

        let running = q.jobs[0]
        XCTAssertEqual(running.statusText, "Creating…")
        XCTAssertEqual(running.position, 0)
        XCTAssertEqual(running.ahead, 0)
        XCTAssertEqual(running.createdAt, Date(timeIntervalSince1970: 1_795_000_000.5))
        XCTAssertEqual(running.startedAt, Date(timeIntervalSince1970: 1_795_000_002))
        XCTAssertNil(running.finishedAt)
        XCTAssertEqual(running.licenseReference, "https://example.com/rachel")
        XCTAssertEqual(running.catalogName, "Rachel")
        XCTAssertTrue(running.isActive)

        let waiting = q.jobs[1]
        XCTAssertEqual(waiting.position, 1)
        XCTAssertEqual(waiting.ahead, 1)
        XCTAssertEqual(waiting.statusText, "Waiting, 1 ahead")

        let made = q.jobs[2]
        XCTAssertEqual(made.statusText, "Created")
        XCTAssertEqual(made.profileId, "p9")
        XCTAssertNotNil(made.finishedAt)
        XCTAssertFalse(made.isActive)

        XCTAssertEqual(q.jobs[3].statusText, "Failed: Not enough catalog credits")

        // A clone answer: {job}, and the counts from the jobs when the host leaves them out.
        let single = VoiceStudio.CloneJob(["job_id": "j5", "status": "queued", "name": "New", "ahead": 0, "started_at": nil])
        XCTAssertEqual(single?.statusText, "Waiting, next in line")
        XCTAssertNil(single?.startedAt)
        XCTAssertEqual(VoiceStudio.CloneJob(["job_id": "j6", "status": "cancelled", "name": "X"])?.statusText, "Cancelled")
        XCTAssertNil(VoiceStudio.CloneJob(["status": "queued"]))
        let counted = VoiceStudio.Jobs(["jobs": [["job_id": "a", "status": "running", "name": "A"], ["job_id": "b", "status": "queued", "name": "B"]]])
        XCTAssertEqual(counted.running, 1)
        XCTAssertEqual(counted.queued, 1)
    }

    func testReferenceTextPrefill() {
        let fr = VoiceStudio.referenceTexts["fr"] ?? ""
        let en = VoiceStudio.referenceTexts["en"] ?? ""
        XCTAssertTrue(VoiceStudio.referenceRange.contains(fr.count))
        XCTAssertTrue(VoiceStudio.referenceRange.contains(en.count))
        // Languages Parakeet does not transcribe have no text to read.
        XCTAssertNil(VoiceStudio.referenceTexts["nl"])
    }

    func testVoiceIsANativeScreen() {
        XCTAssertEqual(WebSidebar.native("Voice"), .voice)
        XCTAssertEqual(NavEntry(kind: .voice, title: "Voice", icon: "waveform", order: 0).identifier, "voice")
    }

    func testClock() {
        XCTAssertEqual(VoiceStudio.clock(65.2), "1:05")
        XCTAssertNil(VoiceStudio.clock(nil))
    }

    func testRecordingTextCheck() {
        let script = VoiceStudio.referenceTexts["fr"]!
        // Parakeet's usual output: same words, other punctuation and case.
        let heard = "Ce matin je marche au bord de la rivière, le soleil se lève et les oiseaux chantent dans les arbres. Je fais une pause près du pont pour écouter le bruit de l'eau. Tout est calme et je prends le temps de profiter de ce moment."
        let c = VoiceStudio.check(script: script, heard: heard)
        XCTAssertEqual(c.percent, 100)
        XCTAssertTrue(c.matches)
        XCTAssertEqual(c.missing, [])
        // Accents are not held against a transcript.
        XCTAssertTrue(VoiceStudio.check(script: "Le soleil se lève.", heard: "le soleil se leve").matches)
        // Half the text read: no match, and the first missing words named.
        let half = VoiceStudio.check(script: script, heard: "Ce matin, je marche au bord de la rivière. Le soleil se lève.")
        XCTAssertFalse(half.matches)
        XCTAssertLessThan(half.score, 0.5)
        XCTAssertEqual(half.missing.first, "et")
        // Something else entirely, or nothing heard.
        XCTAssertLessThan(VoiceStudio.check(script: script, heard: "Bonjour à tous, voici un test.").score, 0.2)
        XCTAssertEqual(VoiceStudio.check(script: script, heard: "").score, 0)
        XCTAssertEqual(VoiceStudio.words("L'eau, c'est ÇA!"), ["l", "eau", "c", "est", "ca"])
    }

    func testRecordingLimits() {
        XCTAssertTrue(VoiceStudio.sampleSeconds.contains(5))
        XCTAssertTrue(VoiceStudio.sampleSeconds.contains(30))
        XCTAssertFalse(VoiceStudio.sampleSeconds.contains(4.9))
        // Every text to read is one the catalog creation accepts too, in a language Parakeet transcribes.
        for (lang, text) in VoiceStudio.referenceTexts {
            XCTAssertTrue(VoiceStudio.referenceRange.contains(text.count), lang)
            XCTAssertTrue(VoiceStudio.transcribeLanguages.contains(lang), lang)
        }
        XCTAssertEqual(VoiceRecorder.settings[AVLinearPCMBitDepthKey] as? Int, 16)
        XCTAssertEqual(VoiceRecorder.settings[AVNumberOfChannelsKey] as? Int, 1)
    }
}
