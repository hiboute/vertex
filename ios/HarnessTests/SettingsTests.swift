import XCTest
@testable import Harness

final class SettingsTests: XCTestCase {
    func testFlattensInlineSchema() {
        let schema: JSONValue = ["type": "object", "meta": [:], "dict": [
            "enabled": ["type": "boolean", "meta": ["default": true, "description": "Turn it on"]],
            "timeout": ["type": "natural", "meta": ["max": 600]],
            "mode": ["type": "union", "meta": [:], "list": [
                ["type": "const", "value": "fast", "meta": [:]], ["type": "const", "value": "safe", "meta": ["description": "Safe mode"]]]],
            "apiKey": ["type": "string", "meta": ["role": "secret"]],
            "hiddenThing": ["type": "string", "meta": ["hidden": true]],
            "nested": ["type": "object", "meta": [:], "dict": ["note": ["type": "string", "meta": ["role": "textarea"]]]],
            "tags": ["type": "array", "meta": [:], "inner": ["type": "string", "meta": [:]]],
        ]]
        let ns = SettingsNamespace(["ns": "llm-x", "schema": schema, "revision": 4,
                                    "value": ["enabled": false, "mode": "safe", "nested": ["note": "hi"]],
                                    "user": ["enabled": false],
                                    "secrets": [["path": ["apiKey"], "set": true]]])!
        let f = Dictionary(uniqueKeysWithValues: ns.fields.map { ($0.id, $0) })
        XCTAssertNil(f["hiddenThing"])
        XCTAssertEqual(f["enabled"]?.kind, .toggle)
        XCTAssertEqual(f["enabled"]?.value, false)
        XCTAssertEqual(f["enabled"]?.help, "Turn it on")
        XCTAssertTrue(f["enabled"]!.overridden)
        XCTAssertEqual(f["timeout"]?.kind, .number(min: 0, max: 600, step: 1, integer: true))
        if case .choice(let o) = f["mode"]?.kind { XCTAssertEqual(o.map(\.label), ["fast", "Safe mode"]) } else { XCTFail() }
        XCTAssertEqual(f["apiKey"]?.kind, .secret(isSet: true))
        XCTAssertEqual(f["nested.note"]?.kind, .text(multiline: true))
        XCTAssertEqual(f["nested.note"]?.section, "nested")
        XCTAssertEqual(f["tags"]?.kind, .readOnly("array"))
    }

    func testResolvesUidRefs() {
        let schema: JSONValue = ["uid": 1, "refs": [
            "1": ["type": "object", "meta": [:], "dict": ["a": 2, "b": 3]],
            "2": ["type": "boolean", "meta": [:]],
            "3": ["type": "union", "meta": [:], "list": [4, 5]],
            "4": ["type": "string", "meta": [:]],
            "5": ["type": "const", "value": nil, "meta": [:]],
        ]]
        let fields = SettingsField.flatten(schema: schema, value: [:], secrets: [:], user: nil)
        XCTAssertEqual(fields.map(\.id), ["a", "b"])
        XCTAssertEqual(fields.last?.kind, .text(multiline: false))
    }

    func testEditsBecomePathOps() {
        var e = SettingsEdits()
        e.changes[["b", "c"]] = .some(.number(3))
        e.changes[["a"]] = .some(nil)
        XCTAssertEqual(e.ops, [["op": "unset", "path": ["a"]], ["op": "set", "path": ["b", "c"], "value": 3]])
    }

    func testDescribe() {
        let s = HarnessSettings(["writable": true, "hasDocument": false, "namespaces": [["ns": "b"], ["ns": "a"], ["nope": 1]]])
        XCTAssertTrue(s.writable)
        XCTAssertEqual(s.namespaces.map(\.ns), ["a", "b"])
    }

    func testNamespaceTitles() {
        XCTAssertEqual(SettingsNamespace.title("llm-deepseek-account"), "LLM DeepSeek Account")
        XCTAssertEqual(SettingsNamespace.title("ui-settings-general"), "UI Settings General")
        XCTAssertEqual(SettingsNamespace.title("llm-pi-ai"), "LLM Pi AI")
    }
}
