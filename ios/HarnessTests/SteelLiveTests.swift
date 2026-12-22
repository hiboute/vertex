import XCTest
@testable import Harness

final class SteelLiveTests: XCTestCase {
    func testStateReadsThePanelsAnswer() {
        let json: [String: Any] = [
            "enabled": true, "used": ["url": "https://news.ycombinator.com/", "tool": "browser_navigate"],
            "steel": ["id": "chat-abc", "status": "live", "dimensions": ["width": 1280, "height": 800],
                      "pages": [["id": "P1", "url": "https://a.example/", "title": "A"], ["id": "", "url": "x"],
                                ["id": "P2", "url": "https://news.ycombinator.com/", "title": "HN"]]],
        ]
        let s = SteelLive.State(json: json)
        XCTAssertEqual(s?.steel, "chat-abc")
        XCTAssertEqual(s?.status, "live")
        XCTAssertEqual(s?.pages.map(\.id), ["P1", "P2"])
        XCTAssertEqual(s?.usedURL, "https://news.ycombinator.com/")
        XCTAssertFalse(s?.keyNeeded ?? true)
        let refused = SteelLive.State(json: ["enabled": true, "steel": NSNull(), "error": "Unauthorized", "keyNeeded": true])
        XCTAssertNil(refused?.steel)
        XCTAssertTrue(refused?.keyNeeded ?? false)
        XCTAssertEqual(SteelLive.State(json: ["enabled": false])?.enabled, false)
    }

    func testControlReadsLeaseAndToken() {
        XCTAssertEqual(SteelLive.Control(json: ["lease": NSNull()]), .init(leased: false))
        XCTAssertEqual(SteelLive.Control(json: ["lease": ["generation": 4, "mode": "agent"]]), .init(leased: true, generation: "4"))
        XCTAssertEqual(SteelLive.Control(json: ["token": "t1", "lease": ["generation": 5]]), .init(token: "t1", leased: true, generation: "5"))
        // `renew` can answer the lease itself.
        XCTAssertEqual(SteelLive.Control(json: ["generation": 5, "expiresAt": "2026-12-22T17:00:00Z"]), .init(leased: true, generation: "5"))
    }

    func testFrameDecodesTheJPEG() {
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xD9])
        let f = SteelLive.Frame(json: #"{"data":"\#(jpeg.base64EncodedString())","url":"https://a.example/","title":"A"}"#)
        XCTAssertEqual(f?.jpeg, jpeg)
        XCTAssertEqual(f?.url, "https://a.example/")
        XCTAssertNil(SteelLive.Frame(json: #"{"data":""}"#))
        XCTAssertNil(SteelLive.Frame(json: "not json"))
    }

    func testEventsNameEachDataLine() {
        var e = SteelLive.Events()
        XCTAssertNil(e.feed("event: hello"))
        XCTAssertEqual(e.feed(#"data: {"pageId":"P1"}"#)?.name, "hello")
        XCTAssertNil(e.feed(""))
        XCTAssertNil(e.feed(": keepalive"))
        XCTAssertNil(e.feed("event: frame"))
        let f = e.feed("data: {\"data\":\"x\"}")
        XCTAssertEqual(f?.name, "frame")
        XCTAssertEqual(f?.data, "{\"data\":\"x\"}")
        // Without the blank line between events (a line reader may drop it), names still pair up.
        XCTAssertNil(e.feed("event: ended"))
        XCTAssertEqual(e.feed(#"data: {"reason":"x"}"#)?.name, "ended")
        XCTAssertEqual(e.feed("data: y")?.name, "message")
    }

    func testPageChoiceFollowsTheWebPanel() {
        let pages = [SteelLive.Page(id: "A", url: "https://a.example/", title: ""),
                     SteelLive.Page(id: "B", url: "https://news.ycombinator.com/item?id=1", title: "")]
        XCTAssertNil(SteelLive.page(in: [], current: "A", previous: nil, picked: false, controlled: false, usedURL: nil))
        // First look: the agent's last page, else the newest.
        XCTAssertEqual(SteelLive.page(in: pages, current: nil, previous: nil, picked: false, controlled: false, usedURL: "https://a.example/"), "A")
        XCTAssertEqual(SteelLive.page(in: pages, current: nil, previous: nil, picked: false, controlled: false, usedURL: nil), "B")
        // The page shown stays while it is open.
        XCTAssertEqual(SteelLive.page(in: pages, current: "A", previous: ["A", "B"], picked: false, controlled: false, usedURL: nil), "A")
        // A page the agent just opened is shown, unless the person picked one or holds control.
        XCTAssertEqual(SteelLive.page(in: pages, current: "A", previous: ["A"], picked: false, controlled: false, usedURL: nil), "B")
        XCTAssertEqual(SteelLive.page(in: pages, current: "A", previous: ["A"], picked: true, controlled: false, usedURL: nil), "A")
        XCTAssertEqual(SteelLive.page(in: pages, current: "A", previous: ["A"], picked: false, controlled: true, usedURL: nil), "A")
        // The page shown closed.
        XCTAssertEqual(SteelLive.page(in: pages, current: "Z", previous: ["A", "B", "Z"], picked: false, controlled: false, usedURL: nil), "B")
    }

    func testPixelsMapThroughTheFittedFrame() {
        let image = CGSize(width: 1280, height: 800)
        let box = CGSize(width: 640, height: 600)   // 640 x 400 drawn, 100 pt above and below
        XCTAssertEqual(SteelLive.fitted(image, in: box), CGRect(x: 0, y: 100, width: 640, height: 400))
        XCTAssertEqual(SteelLive.pixel(at: CGPoint(x: 320, y: 300), image: image, in: box), CGPoint(x: 640, y: 400))
        XCTAssertEqual(SteelLive.pixel(at: CGPoint(x: 0, y: 100), image: image, in: box), CGPoint(x: 0, y: 0))
        XCTAssertNil(SteelLive.pixel(at: CGPoint(x: 320, y: 50), image: image, in: box), "the letterbox is not the page")
        XCTAssertEqual(SteelLive.pixelsPerPoint(image: image, in: box), 2)
    }

    func testMessagesMatchThePanelsInput() throws {
        let tap = SteelLive.tap(at: CGPoint(x: 10, y: 20))
        XCTAssertEqual(tap.count, 2)
        let pressed = try XCTUnwrap(tap[0]["event"] as? [String: Any])
        XCTAssertEqual(tap[0]["type"] as? String, "mouseEvent")
        XCTAssertEqual(pressed["type"] as? String, "mousePressed")
        XCTAssertEqual(pressed["button"] as? String, "left")
        XCTAssertEqual(pressed["x"] as? Int, 10)
        XCTAssertEqual((tap[1]["event"] as? [String: Any])?["type"] as? String, "mouseReleased")

        // Dragging the page up scrolls it down.
        let wheel = try XCTUnwrap(SteelLive.scroll(at: .zero, dx: 0, dy: -30)["event"] as? [String: Any])
        XCTAssertEqual(wheel["type"] as? String, "mouseWheel")
        XCTAssertEqual(wheel["deltaY"] as? Int, 30)

        let long = String(repeating: "a", count: 4500)
        XCTAssertEqual(SteelLive.text(long).count, 3)
        XCTAssertEqual(SteelLive.text("a\r\nb").first.flatMap { ($0["event"] as? [String: Any])?["text"] as? String }, "a\nb")

        let enter = SteelLive.key(.enter)
        XCTAssertEqual((enter[0]["event"] as? [String: Any])?["text"] as? String, "\r")
        XCTAssertNil((enter[1]["event"] as? [String: Any])?["text"])
        XCTAssertEqual((enter[0]["event"] as? [String: Any])?["keyCode"] as? Int, 13)

        XCTAssertEqual((SteelLive.navigation(.back)["event"] as? [String: Any])?["action"] as? String, "back")
        XCTAssertTrue(JSONSerialization.isValidJSONObject(tap + enter + [SteelLive.navigation(to: "https://a.example/")]))
    }

    func testAddressAddsHTTPS() {
        XCTAssertEqual(SteelLive.address(" news.ycombinator.com "), "https://news.ycombinator.com")
        XCTAssertEqual(SteelLive.address("http://a.example/x?y=1"), "http://a.example/x?y=1")
        XCTAssertNil(SteelLive.address(""))
        XCTAssertNil(SteelLive.address("file:///etc/passwd"))
        XCTAssertNil(SteelLive.address("javascript:alert(1)"))
        XCTAssertNil(SteelLive.address("https://user:pw@a.example/"))
    }
}
