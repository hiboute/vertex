import CryptoKit
import Foundation

/// Native sign-in handoff with the gate (`/__app/auth`).
///
/// Google refuses sign-in inside an app's web view, so the app signs in to
/// Cloudflare Access in the system sheet (ASWebAuthenticationSession), which
/// keeps its cookies to itself. The app sends an ephemeral P-256 public key and
/// a random state; the gate seals `{v, cf, dsh, email}` to that key and
/// redirects to `harness://auth?state&epk&iv&ct`:
///
///     shared = ECDH(appPriv, epk)
///     key    = HKDF-SHA256(shared, salt: epk || appPub, info: "harness-ios handoff v1", 32)
///     json   = AES-256-GCM.open(key, iv, ct || tag)
///
/// Only this app instance holds the private key, so a leaked callback URL is useless.
struct AppHandoff {
    static let callbackScheme = "harness"
    static let info = Data("harness-ios handoff v1".utf8)

    /// What the gate hands over: the Access JWT (CF_Authorization; null when
    /// the gate runs without Access), dsh's launch token, and since v2 the
    /// harness's own session (`harness_session`) and the GitHub login.
    struct Session: Decodable, Equatable {
        var v: Int
        var cf: String?
        var dsh: String
        var hs: String? = nil
        var email: String?
        var login: String? = nil
    }

    enum Failure: LocalizedError, Equatable {
        case notACallback, stateMismatch, missingField(String), badKey, cannotOpen, unsupportedVersion(Int)

        var errorDescription: String? {
            switch self {
            case .notACallback: "The sign-in did not come back to the app."
            case .stateMismatch: "The sign-in answer was for another attempt. Try again."
            case .missingField(let f): "The sign-in answer is missing \(f)."
            case .badKey: "The sign-in answer has an invalid key."
            case .cannotOpen: "The sign-in answer could not be decrypted."
            case .unsupportedVersion(let v): "This server's sign-in handoff (v\(v)) is newer than the app."
            }
        }
    }

    let privateKey: P256.KeyAgreement.PrivateKey
    let state: String

    init(privateKey: P256.KeyAgreement.PrivateKey = .init(), state: String = AppHandoff.randomState()) {
        self.privateKey = privateKey
        self.state = state
    }

    /// 65-byte uncompressed point (0x04 || X || Y).
    var publicKey: Data { privateKey.publicKey.x963Representation }

    /// `<server>/__app/auth?state=<state>&pk=<base64url public key>`
    func authURL(server: URL) -> URL {
        var c = URLComponents(url: server.appending(path: "__app/auth"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "state", value: state), URLQueryItem(name: "pk", value: Base64URL.encode(publicKey))]
        return c.url!
    }

    /// Check the callback belongs to this attempt and decrypt it.
    func open(callback: URL) throws -> Session {
        guard callback.scheme == Self.callbackScheme,
              let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems else { throw Failure.notACallback }
        func field(_ name: String) throws -> String {
            guard let v = items.first(where: { $0.name == name })?.value, !v.isEmpty else { throw Failure.missingField(name) }
            return v
        }
        guard try field("state") == state else { throw Failure.stateMismatch }
        return try open(epk: try field("epk"), iv: try field("iv"), ct: try field("ct"))
    }

    /// Decrypt the sealed fields (all base64url).
    func open(epk epkB64: String, iv ivB64: String, ct ctB64: String) throws -> Session {
        guard let epk = Base64URL.decode(epkB64), let iv = Base64URL.decode(ivB64), let ct = Base64URL.decode(ctB64),
              ct.count > 16 else { throw Failure.cannotOpen }
        let gateKey: P256.KeyAgreement.PublicKey
        do { gateKey = try P256.KeyAgreement.PublicKey(x963Representation: epk) } catch { throw Failure.badKey }
        do {
            let shared = try privateKey.sharedSecretFromKeyAgreement(with: gateKey)
            let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: epk + publicKey,
                                                     sharedInfo: Self.info, outputByteCount: 32)
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv), ciphertext: ct.dropLast(16), tag: ct.suffix(16))
            let plain = try AES.GCM.open(box, using: key)
            let session = try JSONDecoder().decode(Session.self, from: plain)
            // v1: a gate without its own sign-in. v2 must carry the harness session.
            guard session.v == 1 || session.v == 2 else { throw Failure.unsupportedVersion(session.v) }
            if session.v == 2, (session.hs ?? "").isEmpty { throw Failure.missingField("hs") }
            return session
        } catch let f as Failure {
            throw f
        } catch {
            throw Failure.cannotOpen
        }
    }

    /// 32 random bytes as base64url: 43 characters, inside the gate's 16 to 64.
    static func randomState() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Base64URL.encode(Data(bytes))
    }
}

enum Base64URL {
    static func encode(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func decode(_ s: String) -> Data? {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }
}
