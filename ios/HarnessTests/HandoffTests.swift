import CryptoKit
import XCTest
@testable import Harness

/// Vectors sealed by a verbatim copy of the gate's sealForApp (the gate's /__app/auth handoff)
/// in Node, for a fixed app key pair.
final class HandoffTests: XCTestCase {
    struct Vector: Decodable {
        struct Case: Decodable {
            struct Sealed: Decodable { var epk: String; var iv: String; var ct: String }
            var payload: AppHandoff.Session
            var sealed: Sealed
        }
        var appPrivateKey: String
        var appPublicKey: String
        var state: String
        var cases: [Case]
    }

    private func vector() throws -> Vector {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/handoff-vector.json")
        return try JSONDecoder().decode(Vector.self, from: Data(contentsOf: url))
    }

    private func handoff(_ v: Vector) throws -> AppHandoff {
        let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: Base64URL.decode(v.appPrivateKey)!)
        return AppHandoff(privateKey: key, state: v.state)
    }

    func testPublicKeyMatchesNode() throws {
        let v = try vector()
        let h = try handoff(v)
        XCTAssertEqual(h.publicKey.count, 65)
        XCTAssertEqual(h.publicKey.first, 4)
        XCTAssertEqual(Base64URL.encode(h.publicKey), v.appPublicKey)
    }

    func testOpensNodeSealedPayloads() throws {
        let v = try vector()
        let h = try handoff(v)
        for c in v.cases {
            XCTAssertEqual(try h.open(epk: c.sealed.epk, iv: c.sealed.iv, ct: c.sealed.ct), c.payload)
        }
        XCTAssertNil(v.cases[1].payload.cf)
    }

    func testCallbackChecksStateAndDecrypts() throws {
        let v = try vector()
        let h = try handoff(v)
        let s = v.cases[0].sealed
        let good = URL(string: "harness://auth?state=\(v.state)&epk=\(s.epk)&iv=\(s.iv)&ct=\(s.ct)")!
        XCTAssertEqual(try h.open(callback: good).dsh, "Q9yX_launch-token_42")
        let wrongState = URL(string: "harness://auth?state=other-state-value-123&epk=\(s.epk)&iv=\(s.iv)&ct=\(s.ct)")!
        XCTAssertThrowsError(try h.open(callback: wrongState)) { XCTAssertEqual($0 as? AppHandoff.Failure, .stateMismatch) }
        let missing = URL(string: "harness://auth?state=\(v.state)&epk=\(s.epk)&iv=\(s.iv)")!
        XCTAssertThrowsError(try h.open(callback: missing)) { XCTAssertEqual($0 as? AppHandoff.Failure, .missingField("ct")) }
    }

    func testTamperingAndWrongKeyFail() throws {
        let v = try vector()
        let h = try handoff(v)
        let s = v.cases[0].sealed
        var ct = Base64URL.decode(s.ct)!
        ct[0] ^= 0x01
        XCTAssertThrowsError(try h.open(epk: s.epk, iv: s.iv, ct: Base64URL.encode(ct))) {
            XCTAssertEqual($0 as? AppHandoff.Failure, .cannotOpen)
        }
        let stranger = AppHandoff(state: v.state)
        XCTAssertThrowsError(try stranger.open(epk: s.epk, iv: s.iv, ct: s.ct))
    }

    func testAuthURLAndState() {
        let h = AppHandoff()
        XCTAssertTrue(h.state.range(of: "^[A-Za-z0-9_-]{16,64}$", options: .regularExpression) != nil)
        let u = h.authURL(server: URL(string: "https://harness.example")!)
        let items = URLComponents(url: u, resolvingAgainstBaseURL: false)!.queryItems!
        XCTAssertEqual(u.path, "/__app/auth")
        XCTAssertEqual(items.first { $0.name == "state" }?.value, h.state)
        XCTAssertEqual(Base64URL.decode(items.first { $0.name == "pk" }!.value!), h.publicKey)
    }

    func testCookiesFromHandoff() {
        // exp = 2000000000 (2033-05-18)
        let jwt = "eyJhbGciOiJSUzI1NiJ9." + Base64URL.encode(Data(#"{"email":"a@b.c","exp":2000000000}"#.utf8)) + ".sig"
        let cf = SessionCookies.access(jwt: jwt)
        XCTAssertEqual(cf.name, "CF_Authorization")
        XCTAssertEqual(cf.expires, Date(timeIntervalSince1970: 2_000_000_000))
        let url = URL(string: "https://harness.example/")!
        let dsh = SessionCookies.dshCookies(from: ["Set-Cookie": "dsh-auth-abc=v1; Path=/; HttpOnly; Max-Age=2592000; Secure"], url: url)
        XCTAssertEqual(dsh.map(\.name), ["dsh-auth-abc"])
        let old = StoredCookie(name: "dsh-auth-abc", value: "old", expires: nil)
        let gone = StoredCookie(name: "stale", value: "x", expires: Date(timeIntervalSince1970: 1))
        let merged = SessionCookies.merge([old, gone], [cf] + dsh)
        XCTAssertEqual(SessionCookies.header(merged), "dsh-auth-abc=v1; CF_Authorization=\(jwt)")
    }

    func testHandoffFailureNamesCloudflareChallenge() {
        let challenged = AuthStore.handoffFailure(status: 403, cfMitigated: true)
        guard case .remote(let code, let message) = challenged else { return XCTFail("\(challenged)") }
        XCTAssertEqual(code, "cloudflare-challenge")
        XCTAssertTrue(message.contains("Cloudflare"))
        XCTAssertFalse(challenged.needsSignIn)
        XCTAssertEqual(AuthStore.handoffFailure(status: 403, cfMitigated: false),
                       .badResponse("the server did not set its session cookie (HTTP 403)"))
    }
}
