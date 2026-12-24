import XCTest
@testable import Harness

final class SteelToolsTests: XCTestCase {
    private func json(_ text: String) -> JSONValue { (try? JSONValue.parse(Data(text.utf8))) ?? .null }

    func testStateReadsSessionsSavedBrowsersAndTheAgentsLastCall() {
        let raw: [String: Any] = [
            "enabled": true, "viewerUrl": "https://steel.example.com", "used": ["tool": "browser_click", "at": 1_766_000_000_000.0] as [String: Any],
            "steel": ["id": "a", "status": "live", "pages": [Any](),
                      "parked": [["id": "p", "name": "Portal"]], "sessions": [["id": "a", "status": "live", "mine": true] as [String: Any], ["id": "b"]]],
        ]
        let s = SteelLive.State(json: raw)
        XCTAssertEqual(s?.viewerURL?.host(), "steel.example.com")
        XCTAssertEqual(s?.usedTool, "browser_click")
        XCTAssertEqual(s?.usedAt, Date(timeIntervalSince1970: 1_766_000_000))
        XCTAssertEqual(s?.sessions.map(\.id), ["a", "b"])
        XCTAssertEqual(s?.sessions.first?.mine, true)
        XCTAssertEqual(s?.parked, [SteelLive.Session(id: "p", name: "Portal")])
    }

    func testHandoffOnlyWhileWaiting() {
        XCTAssertEqual(SteelTools.Handoff(json: json(#"{"status": "waiting", "reason": "Sign in"}"#))?.reason, "Sign in")
        XCTAssertNil(SteelTools.Handoff(json: json(#"{"status": "done", "reason": "Sign in"}"#)))
        XCTAssertNil(SteelTools.Explanation(json: json(#"{"primary": {"title": ""}}"#)))
        XCTAssertEqual(SteelTools.Explanation(json: json(#"{"primary": {"title": "Working"}, "lastAction": {"tool": "browser_type"}}"#))?.lastTool, "browser_type")
    }

    func testInboxItemsAndTheirActions() throws {
        let items = SteelTools.inbox(json(#"""
        {"items": [{"id": "r", "kind": "review", "title": "Approve", "revision": "r1", "actions": ["approve", "reject", "open"],
                    "details": {"contentHash": "h", "proposal": {"a": 1}}},
                   {"id": "u", "status": "uncertain", "revision": "r4", "actions": ["retry", "answer"], "details": {"stepId": "pay"}}, {"title": "no id"}]}
        """#))
        XCTAssertEqual(items.map(\.id), ["r", "u"])
        XCTAssertTrue(items[0].decidedInViewer)
        XCTAssertEqual(items[0].ownActions, ["open"])
        XCTAssertThrowsError(try SteelTools.inboxAction(items[1], decision: "retry", outcome: "applied", evidence: " ", token: "t"))
        let body = try SteelTools.inboxAction(items[1], decision: "retry", outcome: "applied", evidence: "Paid on the bank page", token: "t")
        XCTAssertEqual(body.at("resolution.stepId")?.string, "pay")
        XCTAssertEqual(body["expectedRevision"]?.string, "r4")
        XCTAssertEqual(body["controlToken"]?.string, "t")
        let answer = try SteelTools.inboxAction(items[0], decision: "answer", outcome: nil, evidence: "", token: nil)
        XCTAssertEqual(answer["contentHash"]?.string, "h")
        XCTAssertNil(answer["resolution"])
        XCTAssertEqual(SteelTools.reviewURL(viewer: URL(string: "https://steel.example.com")!, session: "s1")?.absoluteString,
                       "https://steel.example.com/?view=inbox&session=s1")
    }

    func testProcedureInputsFollowTheirTypes() throws {
        let fields = SteelTools.fields(json(#"""
        {"required": ["id"], "properties": {"id": {"type": "string"}, "n": {"type": "integer", "default": 2},
         "on": {"type": "boolean"}, "c": {"type": "string", "enum": ["FR", "DE"]}, "o": {"type": "object"}}}
        """#))
        XCTAssertEqual(fields.first?.key, "id")
        XCTAssertEqual(fields.first { $0.key == "n" }?.initialText, "2")
        XCTAssertThrowsError(try SteelTools.inputs(fields, values: [:]))
        XCTAssertThrowsError(try SteelTools.inputs(fields, values: ["id": "x", "n": "1.5"]))
        let out = try SteelTools.inputs(fields, values: ["id": "x", "n": "3", "on": "true", "c": "DE", "o": #"{"k": 1}"#])
        XCTAssertEqual(out["n"]?.double, 3)
        XCTAssertEqual(out["on"]?.bool, true)
        XCTAssertEqual(out["c"]?.string, "DE")
        XCTAssertEqual(out.at("o.k")?.int, 1)
    }

    func testCommentPromptAndCrop() {
        let element = SteelTools.Element(json: json(##"{"tag": "button", "selector": "#go", "text": "Go", "url": "https://a.example/"}"##))
        let text = SteelTools.commentPrompt(n: 2, note: "Make it blue\nand bigger", pageTitle: "A", pageURL: "https://a.example/",
                                            element: element, region: .init(x: 10, y: 20, w: 100, h: 40), viewport: (1280, 800), screenshot: true)
        XCTAssertTrue(text.hasPrefix("Comment 2 on the Steel browser page \"A\" (https://a.example/):\n> Make it blue\n> and bigger"))
        XCTAssertTrue(text.contains("Element: <button>, `#go`, text \"Go\""))
        XCTAssertTrue(text.contains("Region: x=10, y=20, 100×40 px in a 1280×800 viewport."))
        XCTAssertTrue(text.hasSuffix("(Screenshot of the region attached.)"))
        XCTAssertEqual(SteelTools.crop(.init(x: 10, y: 20, w: 100, h: 40), frame: (1280, 800)), .init(x: 0, y: 0, w: 148, h: 88))
        XCTAssertEqual(SteelTools.crop(.init(x: 1270, y: 790, w: 0, h: 0), frame: (1280, 800)), .init(x: 1030, y: 630, w: 250, h: 170))
    }

    func testDemonstrationStepsAndCheckSpec() {
        let d = SteelTools.Demonstration(json: json(#"""
        {"id": "d", "revision": 3, "steps": [{"id": "s1", "input": {"commands": [{"command": "navigate", "url": "https://a.example/"}]}},
         {"id": "s2", "input": {"commands": [{"command": "click", "target": {"css": "#go"}}]}, "review": {"summary": "x"}}], "omissions": []}
        """#))
        XCTAssertEqual(d?.steps.map(\.summary), ["Go to https://a.example/", "Click #go"])
        XCTAssertEqual(d?.steps.map(\.reviewed), [false, true])
        XCTAssertEqual(SteelTools.completionSpec(selector: "#ok", expected: "")["kind"]?.string, "visible")
        var check = SteelTools.CheckDraft(label: "On", kind: "checked", selector: "#c", expected: "false", url: "https://a.example/")
        XCTAssertEqual(check.spec["expected"]?.bool, false)
        check.kind = "text"; check.expected = "Hi"
        XCTAssertEqual(check.spec["expected"]?.string, "Hi")
    }

    func testConnectorProblem() {
        XCTAssertEqual(SteelTools.connectorProblem(json(#"{"connectors": []}"#))?.missing, true)
        XCTAssertNil(SteelTools.connectorProblem(json(#"{"connectors": [{"id": "1", "name": "steel", "enabled": true, "status": {"state": "ready", "tools": [{}]}}]}"#)))
        XCTAssertEqual(SteelTools.connectorProblem(json(#"{"connectors": [{"id": "1", "name": "Steel", "enabled": false}]}"#))?.state, "disabled")
    }
}
