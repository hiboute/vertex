import XCTest
@testable import Harness

/// Drafts kept on the server (workbench plugin): the web's conflict rule and print.
final class DraftsTests: XCTestCase {
    func testWebChoice() {
        // The server holds nothing about the chat.
        XCTAssertEqual(Drafts.choice(local: "", synced: .never, server: nil), .same)
        XCTAssertEqual(Drafts.choice(local: "hi", synced: .never, server: nil), .push)
        // Same text on both sides.
        XCTAssertEqual(Drafts.choice(local: "hi", synced: .changed, server: "hi"), .same)
        // This device never exchanged anything: its own text wins, an empty composer takes the server's.
        XCTAssertEqual(Drafts.choice(local: "mine", synced: .never, server: "theirs"), .push)
        XCTAssertEqual(Drafts.choice(local: "", synced: .never, server: "theirs"), .adopt)
        // The text here is what this device last exchanged: the server's newer text wins.
        XCTAssertEqual(Drafts.choice(local: "old", synced: .same, server: "new"), .adopt)
        XCTAssertEqual(Drafts.choice(local: "old", synced: .same, server: ""), .clear, "sent from another device")
        // Changed here since: never replaced.
        XCTAssertEqual(Drafts.choice(local: "edited", synced: .changed, server: "new"), .push)
        XCTAssertEqual(Drafts.choice(local: "", synced: .changed, server: "new"), .push)
    }

    func testOpenChoiceAdoptsIntoAnEmptyComposer() {
        // The app does not keep the composer's text: an empty composer is not an erasure made here.
        XCTAssertEqual(Drafts.openChoice(local: "", synced: .changed, server: "new"), .adopt)
        XCTAssertEqual(Drafts.openChoice(local: "", synced: .same, server: ""), .same)
        XCTAssertEqual(Drafts.openChoice(local: "", synced: .never, server: nil), .same)
        XCTAssertEqual(Drafts.openChoice(local: "edited", synced: .changed, server: "new"), .push)
        XCTAssertEqual(Drafts.openChoice(local: "old", synced: .same, server: ""), .clear)
    }

    func testPrintMatchesTheWeb() {
        // Values from the web's draftPrint (workbench/client.js) run in Node.
        XCTAssertEqual(Drafts.print(""), "0:45h:14o7")
        XCTAssertEqual(Drafts.print("hello"), "5:2y0dev:r2iq8b")
        XCTAssertEqual(Drafts.print("Fix the login bug in @src/app.ts please"), "39:1l44j6c:15gbaiy")
        XCTAssertEqual(Drafts.print("caf\u{e9} \u{2615} \u{1F389}"), "9:155512g:19tndjk")
        XCTAssertEqual(Drafts.print(String(repeating: "x", count: 500)), "500:1lgk5j9:1jvrjhj")
    }

    func testBlankAndServerText() {
        XCTAssertEqual(Drafts.blank("  \n "), "")
        XCTAssertEqual(Drafts.blank(" a "), " a ")
        XCTAssertEqual(Drafts.serverText(["draft": ["text": "hi", "at": "2026-11-27T10:00:00.000Z"]]), "hi")
        XCTAssertEqual(Drafts.serverText(["draft": ["text": "", "at": "2026-11-27T10:00:00.000Z"]]), "")
        XCTAssertNil(Drafts.serverText(["draft": nil]))
    }

    func testRememberedPrints() {
        let server = "test-\(UUID().uuidString)"
        defer { UserDefaults.standard.removeObject(forKey: "drafts.prints." + server) }
        XCTAssertNil(Drafts.printOf("s1", server: server))
        Drafts.remember("s1", text: "hello", server: server)
        Drafts.remember("s2", text: "", server: server)
        Drafts.remember("s1", text: "hello again", server: server)
        XCTAssertEqual(Drafts.printOf("s1", server: server), Drafts.print("hello again"))
        XCTAssertEqual(Drafts.printOf("s2", server: server), Drafts.print(""))
        for i in 0..<210 { Drafts.remember("x\(i)", text: "t", server: server) }
        XCTAssertNil(Drafts.printOf("s1", server: server), "at most 200 chats are remembered, the oldest go")
        XCTAssertNotNil(Drafts.printOf("x209", server: server))
    }

    func testAdoptNoteOnlyForAnotherDevicesText() {
        // The text this device last exchanged coming back is its own draft.
        XCTAssertFalse(Drafts.fromAnotherDevice("mine", lastPrint: Drafts.print("mine")))
        XCTAssertTrue(Drafts.fromAnotherDevice("theirs", lastPrint: Drafts.print("mine")))
        XCTAssertTrue(Drafts.fromAnotherDevice("theirs", lastPrint: nil), "never exchanged anything")
    }

    func testSaveBackoff() {
        XCTAssertEqual(Drafts.backoff(2), 4)
        XCTAssertEqual(Drafts.backoff(32), 60)
        XCTAssertEqual(Drafts.backoff(60), 60, "a minute at most")
    }
}
