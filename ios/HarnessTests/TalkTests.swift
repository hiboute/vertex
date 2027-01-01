import AVFoundation
import XCTest
@testable import Harness

final class TalkTests: XCTestCase {
    private func event(_ type: String, _ more: [String: JSONValue] = [:]) -> JSONValue {
        .object(more.merging(["type": .string(type)]) { a, _ in a })
    }

    func testAConversationFromTheFirstWordToTheEndOfTheSound() {
        var p = TalkProgress()
        XCTAssertEqual(p.label(muted: false), "Connecting…")
        XCTAssertNil(p.receive(event("ready")))
        XCTAssertTrue(p.ready)
        XCTAssertEqual(p.label(muted: true), "Muted")
        XCTAssertEqual(p.receive(event("hearing")), .flush)
        _ = p.receive(event("heard", ["text": "Build me", "final": false]))
        XCTAssertTrue(p.showsWords)
        XCTAssertEqual(p.words, "Build me")
        _ = p.receive(event("thinking"))
        XCTAssertTrue(p.showsWords)
        _ = p.receive(event("speaking"))
        XCTAssertFalse(p.showsWords)
        XCTAssertEqual(p.phase, .thinking)
        _ = p.receive(event("said", ["text": "On"]))
        XCTAssertEqual(p.phase, .speaking)
        // A gap in the sound is not the end of the answer.
        p.playbackEnded()
        XCTAssertEqual(p.phase, .speaking)
        _ = p.receive(event("done"), playing: true)
        XCTAssertEqual(p.phase, .speaking)
        p.playbackEnded()
        XCTAssertEqual(p.phase, .listening)
    }

    func testAToolKeepsItAtWorkUntilItSpeaksAgain() {
        var p = TalkProgress()
        for t in ["ready", "hearing", "thinking", "speaking", "working", "done"] { _ = p.receive(event(t)) }
        XCTAssertEqual(p.phase, .working)
        for t in ["speaking", "said", "done"] { _ = p.receive(event(t)) }
        XCTAssertEqual(p.phase, .listening)
    }

    func testTheEndSaysWhy() {
        var p = TalkProgress()
        XCTAssertEqual(p.receive(event("ended", ["reason": "ended", "message": ""])), .ended(""))
        XCTAssertEqual(p.receive(event("ended", ["reason": "busy", "message": "Busy."])), .ended("Busy."))
        p.fail("Busy.")
        XCTAssertNil(p.receive(event("ready")))
        XCTAssertEqual(p.label(muted: false), "Busy.")
    }

    func testVoicesWithoutANameAreLeftOut() {
        let v: JSONValue = .object(["voices": .array([.object(["id": "1", "name": "Ada", "language": "en"]), .object(["id": "2"])])])
        XCTAssertEqual(Talk.parseVoices(v), [Talk.Voice(id: "1", name: "Ada", language: "en")])
        XCTAssertEqual(Talk.parseVoices(.null), [])
    }

    func testTheSocketCarriesTheSignInAndTheProject() {
        let r = Talk.request(projectId: "a b", cookie: "s=1")
        XCTAssertTrue(["ws", "wss"].contains(r.url?.scheme))
        XCTAssertEqual(r.url?.path, "/api/project-threads/talk")
        XCTAssertEqual(r.url?.query, "projectId=a%20b")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Cookie"), "s=1")
    }

    func testTheMicrophoneBecomes24kHzWithoutLosingTime() throws {
        for rate in [16_000.0, 44_100, 48_000] {
            let resampler = try XCTUnwrap(TalkResampler(from: rate))
            var bytes = 0, peak: Int16 = 0
            let block = Int(rate / 25)
            for b in 0..<50 { // two seconds of a 440 Hz tone at half level
                let tone = (0..<block).map { Float(sin(2 * .pi * 440 * Double(b * block + $0) / rate) * 0.5) }
                let pcm = tone.withUnsafeBufferPointer { resampler.convert($0) } ?? Data()
                bytes += pcm.count
                pcm.withUnsafeBytes { peak = max(peak, $0.bindMemory(to: Int16.self).max() ?? 0) }
            }
            XCTAssertEqual(Double(bytes / 2), 48_000, accuracy: 600, "\(rate)")
            XCTAssertEqual(Double(peak), 16_384, accuracy: 900, "\(rate)")
        }
    }

    func testTheAnswersSoundKeepsItsLevel() throws {
        let format = try XCTUnwrap(AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24_000, channels: 1, interleaved: false))
        let pcm = Data([0x00, 0x40, 0x00, 0xC0, 0x01]) // half, minus half, and a stray byte
        let b = try XCTUnwrap(TalkAudio.buffer(pcm, format))
        XCTAssertEqual(b.frameLength, 2)
        XCTAssertEqual(b.floatChannelData?[0][0], 0.5)
        XCTAssertEqual(b.floatChannelData?[0][1], -0.5)
        XCTAssertNil(TalkAudio.buffer(Data(), format))
    }
}
