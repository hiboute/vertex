import Foundation
import Security

// Writing help shared by the app and the Vertex keyboard (Keyboard/): the actions, the call to
// the server's Writing help plugin (`/api/writing`, hiboute/vertex-plugins-public
// plugins/writing), the word diff that marks what changed, and the link through which the app
// hands the keyboard its server, sign-in, model and a dictated text. Foundation and Security
// only: the keyboard extension compiles this file too.

/// What the keyboard can do with the text of the field.
enum WritingAction: String, CaseIterable, Identifiable, Sendable {
    case fix, improve, rephrase, tone, fluent, translate, ask

    var id: String { rawValue }

    var title: String {
        switch self {
        case .fix: "Fix mistakes"
        case .improve: "Improve"
        case .rephrase: "Rewrite"
        case .tone: "Tone"
        case .fluent: "Fluent English"
        case .translate: "Translate"
        case .ask: "Ask Vertex"
        }
    }

    var symbol: String {
        switch self {
        case .fix: "checkmark.circle"
        case .improve: "sparkles"
        case .rephrase: "arrow.triangle.2.circlepath"
        case .tone: "theatermasks"
        case .fluent: "character.bubble"
        case .translate: "globe"
        case .ask: "wand.and.stars"
        }
    }

    /// The heading of the result card, as the keyboard shows it.
    func heading(tone: WritingTone?, language: String?) -> String {
        switch self {
        case .fix: "Fix spelling and grammar"
        case .improve: "Improve clarity and punctuation"
        case .rephrase: "Rewrite full sentences"
        case .tone: "Sound \(tone?.title.lowercased() ?? "different")"
        case .fluent: "Write fluently in English"
        case .translate: "Translate into \(language ?? "another language")"
        case .ask: "Vertex wrote"
        }
    }
}

/// The tones the server's plugin knows (prompts.js TONES).
enum WritingTone: String, CaseIterable, Identifiable, Sendable {
    case formal, friendly, confident, concise, persuasive, empathetic, casual, longer
    var id: String { rawValue }
    var title: String {
        switch self {
        case .concise: "Shorter"
        case .longer: "Longer"
        default: rawValue.capitalized
        }
    }
}

enum WritingLanguages {
    static let all = ["English", "French", "Hindi", "Spanish", "German", "Italian", "Portuguese", "Arabic",
                      "Chinese", "Japanese", "Korean", "Dutch", "Russian", "Tamil", "Malayalam", "Bengali"]
}

/// A model the plugin can use (`GET /api/writing/models`).
struct WritingModel: Codable, Hashable, Identifiable, Sendable {
    var provider: String
    var id: String
    var name: String
    var providerName: String?
    var key: String { "\(provider)/\(id)" }
}

struct WritingResult: Equatable, Sendable {
    var text: String
    var note: String
}

enum WritingError: LocalizedError, Equatable {
    /// No server or sign-in handed over by the app yet.
    case notLinked
    /// The server answered that the person is signed out, or Access expired.
    case signedOut
    /// The Writing help plugin is not installed for this account (a plain 404).
    case noPlugin
    /// Network access is off for the keyboard (Allow Full Access).
    case noFullAccess
    case offline
    case server(String)

    var errorDescription: String? {
        switch self {
        case .notLinked: "Open Vertex and sign in: the keyboard uses your Vertex server."
        case .signedOut: "Your Vertex sign-in ended. Open Vertex to sign in again."
        case .noPlugin: "Install Writing help from Discover in Vertex's Plugins: the keyboard needs it."
        case .noFullAccess: "Turn on Allow Full Access for the Vertex keyboard, so it can reach your server."
        case .offline: "Your Vertex server cannot be reached."
        case .server(let m): m
        }
    }
}

/// The calls to the server's Writing help plugin.
struct WritingClient: Sendable {
    var server: URL
    var cookie: String?
    var session: URLSession = WritingClient.defaultSession

    static let defaultSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 70
        return URLSession(configuration: cfg, delegate: WritingNoRedirects(), delegateQueue: nil)
    }()

    /// The body of one request, as the plugin reads it.
    static func body(action: WritingAction, text: String, tone: WritingTone?, language: String?,
                     instruction: String?, model: WritingModel?) -> [String: String] {
        var b = ["action": action.rawValue, "text": text]
        if action == .tone, let tone { b["tone"] = tone.rawValue }
        if action == .translate, let language { b["language"] = language }
        if action == .ask, let instruction { b["instruction"] = instruction }
        if let model { b["provider"] = model.provider; b["model"] = model.id }
        return b
    }

    func run(_ action: WritingAction, text: String, tone: WritingTone? = nil, language: String? = nil,
             instruction: String? = nil, model: WritingModel? = nil) async throws -> WritingResult {
        var req = request("api/writing/run")
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: Self.body(action: action, text: text, tone: tone, language: language, instruction: instruction, model: model))
        let data = try await send(req)
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let t = o["text"] as? String else {
            throw WritingError.server("The server's answer could not be read.")
        }
        return WritingResult(text: t, note: o["note"] as? String ?? "")
    }

    /// The models of this account, and its default.
    func models() async throws -> (models: [WritingModel], fallback: WritingModel?) {
        let data = try await send(request("api/writing/models"))
        struct Answer: Decodable {
            struct Route: Decodable { var provider: String; var model: String }
            var `default`: Route?
            var models: [WritingModel]
        }
        guard let a = try? JSONDecoder().decode(Answer.self, from: data) else { throw WritingError.server("The server's answer could not be read.") }
        let fallback = a.default.map { d in a.models.first { $0.provider == d.provider && $0.id == d.model } ?? WritingModel(provider: d.provider, id: d.model, name: d.model) }
        return (a.models, fallback)
    }

    private func request(_ path: String) -> URLRequest {
        var req = URLRequest(url: server.appending(path: path))
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let cookie { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        return req
    }

    private func send(_ req: URLRequest) async throws -> Data {
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) } catch { throw WritingError.offline }
        guard let http = resp as? HTTPURLResponse else { throw WritingError.offline }
        return try Self.check(status: http.statusCode, contentType: http.value(forHTTPHeaderField: "Content-Type") ?? "", data: data)
    }

    /// The plugin's answer, or the error a person can act on.
    static func check(status: Int, contentType: String, data: Data) throws -> Data {
        let error = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
        switch status {
        case 200..<300:
            if contentType.contains("text/html") { throw WritingError.signedOut }
            return data
        case 401, 403, 301, 302, 303, 307, 308: throw WritingError.signedOut
        case 404 where error == nil: throw WritingError.noPlugin
        case 503 where error == nil: throw WritingError.server("Your Vertex is starting. Try again in a moment.")
        default: throw WritingError.server(error ?? "The server answered \(status).")
        }
    }
}

private final class WritingNoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

// MARK: - What changed

/// Word-level differences between the person's text and the new version, for marking the
/// changes as Grammarly does: each piece of the new text is kept or new.
enum WordDiff {
    struct Piece: Equatable {
        var text: String
        var changed: Bool
    }

    /// Words and punctuation marks, each with the spaces after it, so joining the tokens gives
    /// the text back. Punctuation is a token of its own: "later." against "later" marks the dot.
    static func tokens(_ s: String) -> [String] {
        enum Kind { case word, mark, space }
        var out: [String] = []
        var cur = ""
        var last: Kind?
        for ch in s {
            let kind: Kind = ch.isWhitespace ? .space : (ch.isLetter || ch.isNumber || ch == "'" || ch == "\u{2019}") ? .word : .mark
            if let l = last, kind != .space, l == .space || l != kind || kind == .mark { out.append(cur); cur = "" }
            cur.append(ch)
            last = kind
        }
        if !cur.isEmpty { out.append(cur) }
        return out
    }

    /// The new text cut into kept and changed pieces (neighbouring pieces of one kind joined).
    static func pieces(old: String, new: String) -> [Piece] {
        let a = tokens(old).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let bt = tokens(new)
        let b = bt.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        // Too long for an LCS table on a phone: mark nothing rather than stall.
        guard a.count * b.count <= 400_000 else { return [Piece(text: new, changed: false)] }
        var lcs = Array(repeating: Array(repeating: 0, count: b.count + 1), count: a.count + 1)
        if !a.isEmpty, !b.isEmpty {
            for i in stride(from: a.count - 1, through: 0, by: -1) {
                for j in stride(from: b.count - 1, through: 0, by: -1) {
                    lcs[i][j] = a[i] == b[j] ? lcs[i + 1][j + 1] + 1 : max(lcs[i + 1][j], lcs[i][j + 1])
                }
            }
        }
        var out: [Piece] = []
        func add(_ t: String, _ changed: Bool) {
            if let last = out.last, last.changed == changed { out[out.count - 1].text += t } else { out.append(Piece(text: t, changed: changed)) }
        }
        var i = 0, j = 0
        while j < b.count {
            if i < a.count, a[i] == b[j] { add(bt[j], false); i += 1; j += 1 }
            else if i < a.count, lcs[i + 1][j] >= lcs[i][j + 1] { i += 1 }
            else { add(bt[j], b[j].isEmpty ? false : true); j += 1 }
        }
        return out
    }

    /// How many changed pieces there are.
    static func changes(old: String, new: String) -> Int { pieces(old: old, new: new).filter(\.changed).count }
}

// MARK: - App to keyboard

/// What the app hands the keyboard, in a Keychain item both can read (the shared access group
/// of Info.plist `VertexSharedKeychainGroup`): the server and sign-in cookies, the model the
/// person picked for the keyboard, and the last text dictated in the app for the keyboard.
enum KeyboardLink {
    struct Link: Codable, Equatable {
        var server: URL
        var cookie: String?
        var model: WritingModel?
    }

    struct Dictated: Codable, Equatable {
        var text: String
        var at: Date
    }

    /// A dictated text older than this is not inserted any more.
    static let dictationLifetime: TimeInterval = 10 * 60

    static var group: String? {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "VertexSharedKeychainGroup") as? String,
              !g.isEmpty, !g.contains("$(") else { return nil }
        return g
    }

    private static let service = "dev.vertex.keyboard"

    static func link() -> Link? { read("link").flatMap { try? JSONDecoder().decode(Link.self, from: $0) } }

    /// The app's server and sign-in changed (or ended: nil cookie). The model choice stays.
    static func publish(server: URL?, cookie: String?, force: Bool = false) {
        #if DEBUG
        // A stand-in server for the keyboard's tests stays until the app is launched without it.
        if !force, UserDefaults.standard.string(forKey: "KeyboardTestServer") != nil { return }
        #endif
        guard let server else { remove("link"); return }
        var l = link() ?? Link(server: server)
        if l.server != server { l.model = nil }
        l.server = server
        l.cookie = cookie
        if l != link() { write("link", try? JSONEncoder().encode(l)) }
    }

    static func setModel(_ model: WritingModel?) {
        guard var l = link() else { return }
        l.model = model
        write("link", try? JSONEncoder().encode(l))
    }

    static func putDictation(_ text: String, now: Date = .now) {
        write("dictation", try? JSONEncoder().encode(Dictated(text: text, at: now)))
    }

    /// The dictated text waiting for the keyboard, taken once.
    static func takeDictation(now: Date = .now) -> String? {
        guard let d = read("dictation").flatMap({ try? JSONDecoder().decode(Dictated.self, from: $0) }) else { return nil }
        remove("dictation")
        guard now.timeIntervalSince(d.at) < dictationLifetime, !d.text.isEmpty else { return nil }
        return d.text
    }

    private static func query(_ account: String) -> [String: Any]? {
        guard let group else { return nil }
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecAttrAccessGroup as String: group]
    }

    private static func read(_ account: String) -> Data? {
        guard var q = query(account) else { return nil }
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    private static func write(_ account: String, _ data: Data?) {
        guard let data, let q = query(account) else { return }
        let attrs: [String: Any] = [kSecValueData as String: data,
                                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        if SecItemUpdate(q as CFDictionary, attrs as CFDictionary) == errSecItemNotFound {
            SecItemAdd(q.merging(attrs) { $1 } as CFDictionary, nil)
        }
    }

    private static func remove(_ account: String) {
        guard let q = query(account) else { return }
        SecItemDelete(q as CFDictionary)
    }
}
