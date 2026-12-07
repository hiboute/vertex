import XCTest
@testable import Harness

/// The "Setting up environment" card over the composer: environments'
/// `GET /api/environments/session` → `preparing` (environments/index.js preparingOf).
final class EnvironmentSetupTests: XCTestCase {
    private func json(_ s: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(s.utf8))
    }

    func testParsesWhatTheFirstMessageWaitsFor() throws {
        let v = try json(#"{"binding":null,"preparing":{"step":"clone","repo":"acme/app","place":"Mac mini","error":null}}"#)
        XCTAssertEqual(EnvironmentSetup(v["preparing"]), EnvironmentSetup(step: .clone, repo: "acme/app", place: "Mac mini"))
        XCTAssertNil(EnvironmentSetup(try json(#"{"binding":null,"preparing":null}"#)["preparing"]))
        XCTAssertNil(EnvironmentSetup(try json(#"{"step":"other"}"#)))
    }

    func testRowsWhileCloningThenDone() {
        let s = EnvironmentSetup(step: .clone, repo: "acme/app", place: "Mac mini")
        XCTAssertEqual(s.rows(done: false).map(\.text), ["Reached Mac mini", "Cloning acme/app", "Started Vertex"])
        XCTAssertEqual(s.rows(done: false).map(\.state), [.done, .running, .waiting])
        XCTAssertEqual(s.rows(done: true).map(\.text), ["Reached Mac mini", "Cloned acme/app", "Started Vertex"])
        XCTAssertEqual(s.rows(done: true).map(\.state), [.done, .done, .done])
        let cloud = EnvironmentSetup(step: .waiting, repo: "acme/app")
        XCTAssertEqual(cloud.rows(done: false).first?.text, "Set up the cloud workspace")
        let failed = EnvironmentSetup(step: .clone, repo: "acme/app", error: "acme/app has no branch nope.")
        XCTAssertEqual(failed.rows(done: false)[1].state, .failed)
        XCTAssertEqual(EnvironmentSetup(step: .setup).rows(done: false).map(\.id), ["place", "setup", "start"])
    }
}
