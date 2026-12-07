import XCTest
@testable import Harness

/// The Sandboxed switch of the environment picker: what this harness can sandbox, read from
/// `options.sandbox` of the environments state, and which places are greyed (environments/client.js
/// sandboxRefusal).
final class SandboxOptionsTests: XCTestCase {
    func testParsedFromTheState() throws {
        let state = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"options":{"sandbox":{"coder":{"label":"Coder"},"mac":true}}}"#.utf8))
        let o = SandboxOptions(state["options"]?["sandbox"])
        XCTAssertEqual(o.coder, "Coder")
        XCTAssertTrue(o.mac)
        XCTAssertTrue(o.any)
        // An older harness says nothing: nothing can be sandboxed, the switch is not shown.
        XCTAssertFalse(SandboxOptions(nil).any)
        let none = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"coder":null,"mac":false}"#.utf8))
        XCTAssertFalse(SandboxOptions(none).any)
    }

    func testRefusals() {
        let both = SandboxOptions(coder: "Coder", mac: true)
        XCTAssertNil(both.refusal(nil), "Default: a Coder workspace")
        XCTAssertNil(both.refusal(HarnessEnvironment(kind: "repos")))
        XCTAssertNil(both.refusal(HarnessEnvironment(kind: "device")))
        XCTAssertNotNil(both.refusal(HarnessEnvironment(kind: "device"), deviceOnline: false))
        XCTAssertNotNil(both.refusal(HarnessEnvironment(kind: "server")), "server folders cannot be sandboxed")
        XCTAssertNotNil(both.refusal(HarnessEnvironment(kind: "ssh")))
        let macOnly = SandboxOptions(coder: nil, mac: true)
        XCTAssertEqual(macOnly.refusal(nil), "Needs the Coder dev box plugin to be sandboxed")
        XCTAssertNil(macOnly.refusal(HarnessEnvironment(kind: "device")))
    }
}
