import CryptoKit
import XCTest
@testable import Harness

/// The gate's own GitHub sign-in (gate/github.mjs): v2 handoff, the
/// `harness_session` cookie, signed-out 401s and cold-start 503s.
final class HarnessSignInTests: XCTestCase {
    // MARK: v2 handoff, sealed by the gate's sealForApp in Node

    private func v2() throws -> (AppHandoff, HandoffTests.Vector) {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/handoff-v2-vector.json")
        let v = try JSONDecoder().decode(HandoffTests.Vector.self, from: Data(contentsOf: url))
        let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: Base64URL.decode(v.appPrivateKey)!)
        return (AppHandoff(privateKey: key, state: v.state), v)
    }

    func testOpensV2Handoff() throws {
        let (h, v) = try v2()
        for c in v.cases {
            let s = try h.open(epk: c.sealed.epk, iv: c.sealed.iv, ct: c.sealed.ct)
            XCTAssertEqual(s, c.payload)
            XCTAssertEqual(s.v, 2)
            XCTAssertFalse((s.hs ?? "").isEmpty)
            XCTAssertNotNil(s.login)
        }
    }

    /// Seal like the gate, with any payload, to check what the app refuses.
    private func seal(_ json: String, for h: AppHandoff) throws -> (String, String, String) {
        let eph = P256.KeyAgreement.PrivateKey()
        let epk = eph.publicKey.x963Representation
        let shared = try eph.sharedSecretFromKeyAgreement(with: h.privateKey.publicKey)
        let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: epk + h.publicKey, sharedInfo: AppHandoff.info, outputByteCount: 32)
        let box = try AES.GCM.seal(Data(json.utf8), using: key)
        return (Base64URL.encode(epk), Base64URL.encode(Data(box.nonce)), Base64URL.encode(box.ciphertext + box.tag))
    }

    func testV2WithoutHarnessSessionIsRefused() throws {
        let h = AppHandoff()
        let (epk, iv, ct) = try seal(#"{"v":2,"cf":null,"dsh":"t","email":null,"login":"x"}"#, for: h)
        XCTAssertThrowsError(try h.open(epk: epk, iv: iv, ct: ct)) { XCTAssertEqual($0 as? AppHandoff.Failure, .missingField("hs")) }
        let (e3, i3, c3) = try seal(#"{"v":3,"dsh":"t","hs":"h"}"#, for: h)
        XCTAssertThrowsError(try h.open(epk: e3, iv: i3, ct: c3)) { XCTAssertEqual($0 as? AppHandoff.Failure, .unsupportedVersion(3)) }
        // v1 (a gate without its own sign-in) still opens.
        let (e1, i1, c1) = try seal(#"{"v":1,"cf":null,"dsh":"t","email":null}"#, for: h)
        XCTAssertEqual(try h.open(epk: e1, iv: i1, ct: c1).v, 1)
    }

    // MARK: Cookies

    func testCookieHeaderCarriesHarnessSession() {
        let cookies = SessionCookies.merge([SessionCookies.access(jwt: "a.b.c"), SessionCookies.harness(session: "hs_1")],
                                           [StoredCookie(name: "dsh-auth-x", value: "d", expires: nil)])
        XCTAssertEqual(SessionCookies.header(cookies), "CF_Authorization=a.b.c; harness_session=hs_1; dsh-auth-x=d")
        XCTAssertFalse(SessionCookies.isPreHarnessSignIn(cookies))
        // A stored v1 session (Access + dsh, no harness session) means signing in again.
        XCTAssertTrue(SessionCookies.isPreHarnessSignIn([SessionCookies.access(jwt: "a.b.c"), StoredCookie(name: "dsh-auth-x", value: "d", expires: nil)]))
        XCTAssertFalse(SessionCookies.isPreHarnessSignIn([]))
    }

    // MARK: Gate answers

    func testSignedOutDetection() {
        XCTAssertTrue(HarnessGate.isSignedOut(status: 401, body: Data(#"{"error":"Sign in at /__harness/login"}"#.utf8)))
        XCTAssertTrue(HarnessGate.isSignedOut(status: 401, body: Data(#"{"error":"signed out"}"#.utf8)))
        // dsh's own 401 (no gate JSON) and other statuses are not the gate's sign-out.
        XCTAssertFalse(HarnessGate.isSignedOut(status: 401, body: Data("Unauthorized".utf8)))
        XCTAssertFalse(HarnessGate.isSignedOut(status: 403, body: Data(#"{"error":"signed out"}"#.utf8)))
        XCTAssertFalse(HarnessGate.isSignedOut(status: 401, body: nil))
    }

    func testRetryAfter() {
        XCTAssertEqual(HarnessGate.retryAfter(status: 503, header: "5"), 5)
        XCTAssertEqual(HarnessGate.retryAfter(status: 503, header: nil), 5)
        XCTAssertEqual(HarnessGate.retryAfter(status: 503, header: "120"), 15)
        XCTAssertEqual(HarnessGate.retryAfter(status: 503, header: "0"), 1)
        XCTAssertNil(HarnessGate.retryAfter(status: 502, header: "5"))
        XCTAssertEqual(HarnessGate.origin(URL(string: "https://vertex.example.com/some/path")!), "https://vertex.example.com")
        XCTAssertEqual(HarnessGate.origin(URL(string: "http://127.0.0.1:3080/")!), "http://127.0.0.1:3080")
    }

    func testAccount() {
        let a = HarnessAccount(["login": "octo", "name": "Octo Cat", "avatar": "https://avatars.example/u/1", "role": "admin"])
        XCTAssertEqual(a?.initials, "OC")
        XCTAssertTrue(a?.isAdmin ?? false)
        XCTAssertNotNil(a?.avatar)
        let b = HarnessAccount(["login": "solo", "name": "", "role": "user"])
        XCTAssertEqual(b?.name, "solo")
        XCTAssertFalse(b?.isAdmin ?? true)
        XCTAssertNil(HarnessAccount(["name": "no login"]))
    }

    func testGitThroughHarness() {
        let env = GitWorkspace.Auth(["signedIn": true, "login": "octo", "source": "env"])
        XCTAssertTrue(env.throughHarness)
        XCTAssertFalse(env.canSignOut)
        XCTAssertEqual(env.heading, "Signed in through Vertex as @octo")
        let stored = GitWorkspace.Auth(["signedIn": true, "login": "octo", "source": "stored"])
        XCTAssertFalse(stored.throughHarness)
        XCTAssertEqual(stored.heading, "Signed in as @octo")
    }

    // MARK: RPC through a stubbed gate

    @MainActor
    func testColdStartRetriesThenSucceeds() async throws {
        GateStub.script = [
            (503, ["Retry-After": "1", "Content-Type": "text/plain"], Data("Your harness is starting, retry in a few seconds\n".utf8)),
            (200, ["Content-Type": "application/json"], Data(#"{"type":"server-response","rpcId":"x","result":{"ok":true,"value":{"pong":true}}}"#.utf8)),
        ]
        let auth = AuthStore()
        let rpc = RPCClient(auth: auth, configuration: GateStub.configuration())
        let v = try await rpc.call("ping")
        XCTAssertEqual(v["pong"]?.bool, true)
        XCTAssertFalse(auth.starting)
        XCTAssertEqual(GateStub.requests, 2)
    }

    @MainActor
    func testSignedOutGate401() async throws {
        GateStub.script = [(401, ["Content-Type": "application/json"], Data(#"{"error":"Sign in at /__harness/login"}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        do {
            _ = try await rpc.http("GET", "api/git-workspace/config")
            XCTFail("expected a sign-out")
        } catch {
            XCTAssertEqual(error as? HarnessError, .harnessSignedOut)
            XCTAssertTrue((error as? HarnessError)?.needsSignIn ?? false)
        }
    }
}

/// A server that moved for good: signed out, the app switches to its new address.
final class ServerMoveTests: XCTestCase {
    private var saved: String?

    override func setUp() {
        saved = UserDefaults.standard.string(forKey: Config.serverKey)
        Config.setServer(URL(string: "https://old.example.com")!)
    }

    override func tearDown() {
        if let saved { UserDefaults.standard.set(saved, forKey: Config.serverKey) } else { Config.setServer(nil) }
    }

    @MainActor func testFollowsAServerThatMoved() async {
        GateStub.script = [(308, ["Location": "https://new.example.com/__harness/api/server"], Data()),
                           (200, ["Content-Type": "application/json"], Data(#"{"product":"vertex-harness","name":"Vertex"}"#.utf8))]
        let auth = AuthStore()
        await auth.followMove(session: URLSession(configuration: GateStub.configuration()))
        XCTAssertEqual(Config.server?.absoluteString, "https://new.example.com")
        XCTAssertEqual(auth.movedFrom, "old.example.com")
        XCTAssertTrue(GateStub.seen.allSatisfy { $0.0.value(forHTTPHeaderField: "Cookie") == nil })
        // Another server typed since: nothing to say about a move.
        Config.setServer(URL(string: "https://other.example.com")!)
        XCTAssertNil(auth.movedFrom)
    }

    @MainActor func testStaysWhenTheNewAddressIsNotVertex() async {
        GateStub.script = [(308, ["Location": "https://new.example.com/"], Data()), (404, [:], Data()), (404, [:], Data())]
        let auth = AuthStore()
        await auth.followMove(session: URLSession(configuration: GateStub.configuration()))
        XCTAssertEqual(Config.server?.absoluteString, "https://old.example.com")
        XCTAssertNil(auth.movedFrom)
    }
}

/// Answers requests from a script, in order.
final class GateStub: URLProtocol {
    nonisolated(unsafe) static var script: [(Int, [String: String], Data)] = [] { didSet { requests = 0; seen = [] } }
    nonisolated(unsafe) static var requests = 0
    /// Each request with its body, in order.
    nonisolated(unsafe) static var seen: [(URLRequest, Data?)] = []

    static func configuration() -> URLSessionConfiguration {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [GateStub.self]
        return c
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let i = min(Self.requests, Self.script.count - 1)
        Self.requests += 1
        Self.seen.append((request, request.httpBody ?? request.httpBodyStream.map(Self.read)))
        let (status, headers, body) = Self.script[i]
        let resp = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func read(_ s: InputStream) -> Data {
        s.open(); defer { s.close() }
        var out = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while s.hasBytesAvailable {
            let n = s.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            out.append(buf, count: n)
        }
        return out
    }
}
