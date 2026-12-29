import XCTest
@testable import Harness

final class WritingKitTests: XCTestCase {
    func testTokensJoinBackToTheText() {
        for s in ["Hello world", "  lead and trail  ", "d in the paper cartons, yourself later. Please allow", "a,b...c\nnew line", "l’été est là", ""] {
            XCTAssertEqual(WordDiff.tokens(s).joined(), s)
        }
        XCTAssertEqual(WordDiff.tokens("later. Please"), ["later", ". ", "Please"])
    }

    func testPiecesMarkOnlyWhatChanged() {
        let old = "Bring Grammarly ai keyboard features with vertex iOS app."
        let new = "Bring Grammarly AI keyboard features to the Vertex iOS app."
        let p = WordDiff.pieces(old: old, new: new)
        XCTAssertEqual(p.map(\.text).joined(), new)
        XCTAssertEqual(p.filter(\.changed).map { $0.text.trimmingCharacters(in: .whitespaces) }, ["AI", "to the Vertex"])
        XCTAssertEqual(WordDiff.changes(old: "same text", new: "same text"), 0)
    }

    func testPiecesMarkAnAddedFullStop() {
        let p = WordDiff.pieces(old: "yourself later Please allow", new: "yourself later. Please allow")
        XCTAssertEqual(p.filter(\.changed).map(\.text), [". "])
    }

    func testRequestBodyCarriesOnlyWhatTheActionUses() {
        let m = WritingModel(provider: "litellm", id: "qwen", name: "Qwen")
        XCTAssertEqual(WritingClient.body(action: .fix, text: "a", tone: .formal, language: "French", instruction: "x", model: nil), ["action": "fix", "text": "a"])
        XCTAssertEqual(WritingClient.body(action: .tone, text: "a", tone: .concise, language: nil, instruction: nil, model: m),
                       ["action": "tone", "text": "a", "tone": "concise", "provider": "litellm", "model": "qwen"])
        XCTAssertEqual(WritingClient.body(action: .translate, text: "a", tone: nil, language: "Hindi", instruction: nil, model: nil)["language"], "Hindi")
        XCTAssertEqual(WritingClient.body(action: .ask, text: "", tone: nil, language: nil, instruction: "a note", model: nil)["instruction"], "a note")
    }

    func testAnswersBecomeErrorsAPersonCanActOn() {
        let json = { (s: String) in Data(s.utf8) }
        XCTAssertNoThrow(try WritingClient.check(status: 200, contentType: "application/json", data: json("{}")))
        XCTAssertThrowsError(try WritingClient.check(status: 200, contentType: "text/html", data: Data())) { XCTAssertEqual($0 as? WritingError, .signedOut) }
        XCTAssertThrowsError(try WritingClient.check(status: 403, contentType: "", data: Data())) { XCTAssertEqual($0 as? WritingError, .signedOut) }
        XCTAssertThrowsError(try WritingClient.check(status: 404, contentType: "text/plain", data: json("Not Found"))) { XCTAssertEqual($0 as? WritingError, .noPlugin) }
        XCTAssertThrowsError(try WritingClient.check(status: 409, contentType: "application/json", data: json(#"{"error":"Choose a model"}"#))) {
            XCTAssertEqual($0 as? WritingError, .server("Choose a model"))
        }
    }

    func testEveryToneIsOneThePluginKnows() {
        XCTAssertEqual(WritingTone.allCases.map(\.rawValue), ["formal", "friendly", "confident", "concise", "persuasive", "empathetic", "casual", "longer"])
        XCTAssertEqual(WritingAction.allCases.map(\.rawValue), ["fix", "improve", "rephrase", "tone", "fluent", "translate", "ask"])
    }
}
