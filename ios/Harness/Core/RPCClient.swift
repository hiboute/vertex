import Foundation

enum HarnessError: LocalizedError, Equatable {
    /// Cloudflare Access session expired (gate 403, or a redirect to the Access login page).
    case accessExpired
    /// dsh cookie missing or expired (401 from /api/*).
    case unauthorized
    /// The harness's own GitHub sign-in ended (gate 401 `Sign in at /__harness/login`).
    case harnessSignedOut
    /// Cookies from before the harness had its own sign-in.
    case harnessSignInRequired
    case remote(code: String, message: String)
    case badResponse(String)
    case offline

    var errorDescription: String? {
        switch self {
        case .accessExpired: "Your sign-in expired."
        case .unauthorized: "The server asked to sign in again."
        case .harnessSignedOut: "You were signed out of Vertex."
        case .harnessSignInRequired: "Vertex now has its own GitHub sign-in."
        case .remote(_, let m): m
        case .badResponse(let s): "Unexpected answer from the server: \(s)"
        case .offline: "The server is unreachable."
        }
    }

    var needsSignIn: Bool { [.accessExpired, .unauthorized, .harnessSignedOut, .harnessSignInRequired].contains(self) }
}

/// Unary calls: `POST /api/<method>` with the client-request envelope.
@MainActor
final class RPCClient {
    let projectIndex = ProjectIndex()
    private let auth: AuthStore
    private let session: URLSession

    init(auth: AuthStore, configuration: URLSessionConfiguration = .default) {
        self.auth = auth
        let cfg = configuration
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 60
        session = URLSession(configuration: cfg, delegate: NoRedirects(), delegateQueue: nil)
    }

    /// Send through the gate: wait out a cold start (503 + retry-after, shown as
    /// "Starting your harness") and turn its signed-out 401 into a sign-out.
    /// `runner`: a refused or reset connection (the harness restarting) is
    /// told apart from other network failures (see `connectionCode`).
    private func perform(_ req: URLRequest, runner: Bool = false) async throws -> (Data, HTTPURLResponse) {
        let deadline = Date().addingTimeInterval(HarnessGate.startBudget)
        while true {
            let data: Data, resp: URLResponse
            do { (data, resp) = try await session.data(for: req) } catch {
                auth.starting = false
                if runner, let code = Self.connectionCode(error) {
                    throw HarnessError.remote(code: code, message: HarnessError.offline.localizedDescription)
                }
                throw HarnessError.offline
            }
            guard let http = resp as? HTTPURLResponse else { throw HarnessError.badResponse("no HTTP response") }
            if let wait = HarnessGate.retryAfter(status: http.statusCode, header: http.value(forHTTPHeaderField: "Retry-After")),
               Date().addingTimeInterval(wait) < deadline {
                auth.starting = true
                try await Task.sleep(for: .seconds(wait))
                continue
            }
            auth.starting = false
            if HarnessGate.isSignedOut(status: http.statusCode, body: data) {
                auth.gateSignedOut()
                throw HarnessError.harnessSignedOut
            }
            return (data, http)
        }
    }

    /// Call one method. `args` is the `payload.args` object.
    @discardableResult
    func call(_ method: String, _ args: JSONValue = [:]) async throws -> JSONValue {
        try await callWithBytes(method, args).value
    }

    /// Like `call`, but also returns the binary attachment parts of a
    /// multipart answer (typed `Uint8Array` fields such as readBytes `data`).
    func callWithBytes(_ method: String, _ args: JSONValue = [:]) async throws -> (value: JSONValue, bytes: [Data]) {
        let rpcId = UUID().uuidString.lowercased()
        let body: JSONValue = [
            "type": "client-request", "rpcId": .string(rpcId), "method": .string(method),
            "payload": ["args": args],
        ]
        var req = URLRequest(url: Config.baseURL.appending(path: "api/\(method)"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let cookie = auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        req.httpBody = try body.encoded()

        let (data, http) = try await perform(req)

        switch http.statusCode {
        case 401: auth.markExpired(.unauthorized); throw HarnessError.unauthorized
        case 403, 301, 302, 303, 307, 308: auth.markExpired(.accessExpired); throw HarnessError.accessExpired
        default: break
        }
        let type = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        if type.contains("text/html") { auth.markExpired(.accessExpired); throw HarnessError.accessExpired }
        if Self.isMethodMissing(status: http.statusCode, contentType: type) {
            throw HarnessError.remote(code: Self.methodNotFoundCode, message: "This server does not have \(method).")
        }
        if type.contains("multipart/") {
            return try await Task.detached(priority: .userInitiated) { try Multipart.split(data: data, contentType: type) }.value
        }
        let json: JSONValue
        do { json = try await JSONValue.parseInBackground(data) } catch {
            throw HarnessError.badResponse("HTTP \(http.statusCode)")
        }
        return (try Self.unwrap(json), [])
    }

    /// The `HarnessError.remote` code of a method the harness does not serve.
    nonisolated static let methodNotFoundCode = "rpc/method-not-found"

    /// dsh answers `POST /api/<method>` for a method it does not register with
    /// a plain-text 404 ("not found"), never with its JSON envelope.
    nonisolated static func isMethodMissing(status: Int, contentType: String) -> Bool {
        status == 404 && !contentType.contains("json")
    }

    /// Methods this harness answered as missing, skipped by `callFirst`.
    private(set) var missingMethods: Set<String> = []

    /// Call the first variant the harness serves (see `RemoteCompat`): a
    /// variant answered as missing is remembered and skipped next time, and
    /// any other error is thrown as is. When every variant is remembered as
    /// missing (the harness was upgraded meanwhile), all are tried again.
    @discardableResult
    func callFirst(_ variants: [RemoteCompat.Variant]) async throws -> JSONValue {
        var tries = variants.filter { !missingMethods.contains($0.method) }
        if tries.isEmpty { tries = variants }
        var last: Error = HarnessError.remote(code: Self.methodNotFoundCode, message: "This server does not have that feature.")
        for v in tries {
            do {
                let value = try await call(v.method, v.args)
                missingMethods.remove(v.method)
                return value
            } catch HarnessError.remote(let code, let message) where code == Self.methodNotFoundCode {
                missingMethods.insert(v.method)
                last = HarnessError.remote(code: code, message: message)
            }
        }
        throw last
    }

    /// GET a host route (such as `api/session.export`) to a temporary file,
    /// with the same cookies and expiry handling as calls. The file lands in
    /// `exports/<folder>/` (so two downloads of the same name in different
    /// folders keep apart) under `filename`, made safe as one file name.
    /// `htmlIsSignIn` false (a route that can serve an HTML file, such as a
    /// project artifact): an HTML answer is the file, and means the sign-in
    /// expired only when the request was redirected to another host.
    func download(_ path: String, query: [String: String], filename: String,
                  folder: String? = nil, htmlIsSignIn: Bool = true) async throws -> URL {
        var c = URLComponents(url: Config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        var req = URLRequest(url: c.url!)
        req.timeoutInterval = 300
        if let cookie = auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        var tmp: URL, http: HTTPURLResponse
        let deadline = Date().addingTimeInterval(HarnessGate.startBudget)
        while true {
            let resp: URLResponse
            do { (tmp, resp) = try await session.download(for: req) } catch { auth.starting = false; throw HarnessError.offline }
            guard let h = resp as? HTTPURLResponse else { throw HarnessError.badResponse("no HTTP response") }
            http = h
            if let wait = HarnessGate.retryAfter(status: h.statusCode, header: h.value(forHTTPHeaderField: "Retry-After")),
               Date().addingTimeInterval(wait) < deadline {
                auth.starting = true
                try await Task.sleep(for: .seconds(wait))
                continue
            }
            auth.starting = false
            break
        }
        if HarnessGate.isSignedOut(status: http.statusCode, body: try? Data(contentsOf: tmp)) {
            auth.gateSignedOut()
            throw HarnessError.harnessSignedOut
        }
        switch http.statusCode {
        case 200: break
        case 401: auth.markExpired(.unauthorized); throw HarnessError.unauthorized
        case 403, 301, 302, 303, 307, 308: auth.markExpired(.accessExpired); throw HarnessError.accessExpired
        default:
            let body = (try? String(contentsOf: tmp, encoding: .utf8)) ?? ""
            throw HarnessError.remote(code: "http-\(http.statusCode)", message: body.isEmpty ? "Download failed (HTTP \(http.statusCode))" : body)
        }
        let redirectedAway = http.url?.host() != req.url?.host()
        if (http.value(forHTTPHeaderField: "Content-Type") ?? "").contains("text/html"), htmlIsSignIn || redirectedAway {
            auth.markExpired(.accessExpired); throw HarnessError.accessExpired
        }
        var dir = FileManager.default.temporaryDirectory.appending(path: "exports", directoryHint: .isDirectory)
        if let folder { dir = dir.appending(path: FilePaths.safeName(folder, fallback: "file"), directoryHint: .isDirectory) }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appending(path: FilePaths.safeName(filename, fallback: "download"))
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }

    /// Plain JSON over HTTP for host routes outside the RPC envelope (such as
    /// the git-workspace plugin's `/api/git-workspace/...`), with the same
    /// cookies. A JSON `{error}` answer becomes `HarnessError.remote`; a 401
    /// or 403 without one means the session expired, as for calls.
    /// `expiryFirst` (the Mac runner's routes): a 401 or 403 means the session
    /// expired whatever its body says; other routes keep a JSON 401/403 as
    /// their own answer (a GitHub sign-in, a capability refusal). `timeout`
    /// replaces the session's 60 s idle timeout for this request.
    /// `runner` (the Mac runner's poll and events, in place of `expiryFirst`):
    /// a 401, a 403 or a redirect is an expired sign-in only when it comes
    /// from the sign-in itself (see `runnerVerdict`); anything else a proxy or
    /// Cloudflare put in the way is transient (`proxy-<status>`). The sign-in
    /// is never marked expired here: the runner confirms it first.
    @discardableResult
    func http(_ method: String, _ path: String, query: [String: String] = [:], json body: JSONValue? = nil,
              headers: [String: String] = [:], timeout: TimeInterval? = nil,
              expiryFirst: Bool = false, runner: Bool = false) async throws -> JSONValue {
        var c = URLComponents(url: Config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var req = URLRequest(url: c.url!)
        req.httpMethod = method
        if let timeout { req.timeoutInterval = timeout }
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let cookie = auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try body.encoded()
        }
        let (data, http) = try await perform(req, runner: runner)
        if runner {
            if Self.isSecretMismatch(status: http.statusCode, body: data) {
                throw HarnessError.remote(code: Self.secretMismatchCode,
                                          message: Self.errorMessage(try? JSONValue.parse(data)) ?? "This device id belongs to another Vertex app.")
            }
            let type = http.value(forHTTPHeaderField: "Content-Type") ?? ""
            switch Self.runnerVerdict(status: http.statusCode, location: http.value(forHTTPHeaderField: "Location"),
                                      contentType: type, cfMitigated: http.value(forHTTPHeaderField: "cf-mitigated") != nil,
                                      body: data) {
            case .expired(let e): throw e
            case .switchedOff(let message): throw HarnessError.remote(code: Self.switchedOffCode, message: message)
            case .transient(let message): throw HarnessError.remote(code: "proxy-\(http.statusCode)", message: message)
            case .pass: break
            }
            let json = try? JSONValue.parse(data)
            if http.statusCode >= 400, let message = Self.errorMessage(json) {
                throw HarnessError.remote(code: "http-\(http.statusCode)", message: message)
            }
            switch http.statusCode {
            case 200..<300: return json ?? .null
            case 404: throw HarnessError.remote(code: "http-404", message: Self.missingRoute)
            default:
                // Not the harness's JSON: a proxy or a captive portal answered. Never a refusal of the request.
                throw HarnessError.remote(code: "proxy-\(http.statusCode)", message: Self.proxyMessage(status: http.statusCode, contentType: type, body: data))
            }
        }
        if expiryFirst {
            // The one 403 that is the harness's own answer: this runner's device
            // id belongs to another app (round-2 device secret), not an expired sign-in.
            if Self.isSecretMismatch(status: http.statusCode, body: data) {
                throw HarnessError.remote(code: Self.secretMismatchCode,
                                          message: Self.errorMessage(try? JSONValue.parse(data)) ?? "This device id belongs to another Vertex app.")
            }
            switch http.statusCode {
            case 401: auth.markExpired(.unauthorized); throw HarnessError.unauthorized
            case 403, 301, 302, 303, 307, 308: auth.markExpired(.accessExpired); throw HarnessError.accessExpired
            default: break
            }
        }
        let type = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        let json = try? await JSONValue.parseInBackground(data)
        if http.statusCode >= 400, let message = Self.errorMessage(json) {
            throw HarnessError.remote(code: "http-\(http.statusCode)", message: message)
        }
        switch http.statusCode {
        case 200..<300: return json ?? .null
        case 401: auth.markExpired(.unauthorized); throw HarnessError.unauthorized
        case 403, 301, 302, 303, 307, 308: auth.markExpired(.accessExpired); throw HarnessError.accessExpired
        case 404: throw HarnessError.remote(code: "http-404", message: "This server does not have that feature.")
        default:
            throw HarnessError.remote(code: "http-\(http.statusCode)", message: Self.httpFailure(status: http.statusCode, contentType: type, body: data))
        }
    }

    /// A host route that answers bytes (such as speech audio): the body and its
    /// content type. A JSON error answer is thrown with its message, as `http`.
    func httpData(_ method: String, _ path: String, json body: JSONValue? = nil,
                  headers: [String: String] = [:], timeout: TimeInterval = 120) async throws -> (data: Data, contentType: String) {
        var req = URLRequest(url: Config.baseURL.appending(path: path))
        req.httpMethod = method
        req.timeoutInterval = timeout
        if let cookie = auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try body.encoded()
        }
        let (data, http) = try await perform(req)
        let type = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        guard (200..<300).contains(http.statusCode) else {
            if let message = Self.errorMessage(try? JSONValue.parse(data)) { throw HarnessError.remote(code: "http-\(http.statusCode)", message: message) }
            throw HarnessError.remote(code: "http-\(http.statusCode)", message: Self.httpFailure(status: http.statusCode, contentType: type, body: data))
        }
        return (data, type)
    }

    /// POST raw bytes to a host route (such as `api/studio/upload`, or the Voice
    /// page's clone and transcribe with `query`) with their content type; the
    /// JSON answer, errors as `http`. `method`: another verb, as Brand's PUT.
    @discardableResult
    func upload(_ path: String, query: [String: String] = [:], data: Data, contentType: String,
                headers: [String: String] = [:], method: String = "POST") async throws -> JSONValue {
        var c = URLComponents(url: Config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty {
            c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
            // URLComponents leaves "+" as it is, which a server reads as a space (a sample's words).
            c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        var req = URLRequest(url: c.url!)
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        req.httpMethod = method
        req.timeoutInterval = 120
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        if let cookie = auth.cookieHeader { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        req.httpBody = data
        let (body, http) = try await perform(req)
        let json = try? JSONValue.parse(body)
        if http.statusCode >= 400, let message = Self.errorMessage(json) {
            throw HarnessError.remote(code: "http-\(http.statusCode)", message: message)
        }
        switch http.statusCode {
        case 200..<300: return json ?? .null
        case 401: auth.markExpired(.unauthorized); throw HarnessError.unauthorized
        case 403, 301, 302, 303, 307, 308: auth.markExpired(.accessExpired); throw HarnessError.accessExpired
        default: throw HarnessError.remote(code: "http-\(http.statusCode)", message: "The server answered HTTP \(http.statusCode)")
        }
    }

    /// What a runner request's answer means before its body is read.
    enum RunnerVerdict: Equatable {
        /// Read it as usual.
        case pass
        /// The sign-in itself answered: it expired (the runner confirms before stopping).
        case expired(HarnessError)
        /// An admin turned this module off (gate 403 `{error, switchedOff}`).
        case switchedOff(String)
        /// A proxy, a Cloudflare challenge or a captive portal: try again later.
        case transient(String)
    }

    /// The `HarnessError.remote` code of a runner request refused by an admin switch.
    nonisolated static let switchedOffCode = "switched-off"

    /// The message of a runner request's 404 without the harness's JSON (code
    /// `http-404`): a route not registered, as while the harness restarts.
    nonisolated static let missingRoute = "This server does not have that feature."

    /// Why the gate's Access check refuses a request (gate.mjs `verifyAccess`),
    /// sent as a plain-text 403 "Forbidden: <why>".
    nonisolated static let accessRefusals: Set<String> = [
        "no Access token", "malformed token", "unexpected alg", "unknown signing key", "bad signature",
        "expired", "not yet valid", "wrong issuer", "wrong audience", "service token not allowed",
    ]

    /// A runner answer: 401 is the gate's or dsh's own refusal (expired); a
    /// redirect is expired only towards a sign-in page (Cloudflare Access, or
    /// the gate's /__harness/login and /__harness/auth/start); a 403 is expired
    /// only as the gate's Access refusal, an admin switch when its JSON says
    /// `switchedOff`, the route's own answer for any other JSON `{error}`, and
    /// transient otherwise (`cf-mitigated`, an HTML or other proxy page).
    nonisolated static func runnerVerdict(status: Int, location: String?, contentType: String, cfMitigated: Bool,
                                          body: Data) -> RunnerVerdict {
        switch status {
        case 401:
            return .expired(.unauthorized)
        case 301, 302, 303, 307, 308:
            if isSignInLocation(location) { return .expired(.accessExpired) }
            let host = location.flatMap { URL(string: $0)?.host() } ?? "another page"
            return .transient("A proxy redirected the request to \(host)")
        case 403:
            if cfMitigated { return .transient("Cloudflare asked for a challenge") }
            if let json = try? JSONValue.parse(body) {
                if let flag = json["switchedOff"], flag != JSONValue.null, flag != JSONValue.bool(false) {
                    return .switchedOff(errorMessage(json) ?? "An admin turned this off.")
                }
                if errorMessage(json) != nil { return .pass }
            }
            let text = String(decoding: body.prefix(200), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            if !contentType.contains("html"), text.hasPrefix("Forbidden: "),
               accessRefusals.contains(String(text.dropFirst("Forbidden: ".count))) {
                return .expired(.accessExpired)
            }
            return .transient("A proxy refused the request (HTTP 403)")
        default:
            return .pass
        }
    }

    /// A redirect towards a sign-in page: Cloudflare Access, or the gate's own.
    nonisolated static func isSignInLocation(_ location: String?) -> Bool {
        guard let location, let url = URL(string: location, relativeTo: URL(string: "https://harness.invalid")) else { return false }
        let host = (url.host() ?? "").lowercased()
        if host == "cloudflareaccess.com" || host.hasSuffix(".cloudflareaccess.com") { return true }
        let path = url.path()
        return path.hasPrefix("/cdn-cgi/access/login") || path.hasPrefix("/__harness/login") || path.hasPrefix("/__harness/auth/start")
    }

    /// The message of an error answer without the harness's JSON `{error}`. Cloudflare's own
    /// error (its JSON problem details or its HTML page) becomes one readable sentence: it
    /// stands in for the harness's answer, as for an origin's 502 or 504, which Cloudflare
    /// swaps for its "Bad gateway" page. A short plain-text answer (the gate's) is said as is.
    nonisolated static func httpFailure(status: Int, contentType: String, body: Data) -> String {
        let text = String(decoding: body.prefix(4000), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if text.range(of: "cloudflare", options: .caseInsensitive) != nil {
            let json = try? JSONValue.parse(body)
            let title = json?["title"]?.string.map { $0.replacingOccurrences(of: #"^Error \d+:\s*"#, with: "", options: .regularExpression) }
            let what = title.map { "\($0), HTTP \(status)" } ?? "HTTP \(status)"
            return "The server did not answer through Cloudflare (\(what)). It may be restarting or busy: try again in a minute."
        }
        if contentType.contains("html") || text.isEmpty { return "The server answered HTTP \(status)." }
        let line = text.count > 160 ? String(text.prefix(160)) + "…" : text
        return "The server answered HTTP \(status): \(line)"
    }

    /// What a non-harness error page said, for the runner's status.
    nonisolated static func proxyMessage(status: Int, contentType: String, body: Data) -> String {
        let text = String(decoding: body.prefix(200), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = contentType.contains("html") || text.isEmpty ? "" : ": " + text
        return "A proxy answered HTTP \(status)\(plain)"
    }

    /// `connection-refused` or `connection-reset` for a URL error that
    /// usually means the harness is restarting; nil for other failures.
    nonisolated static func connectionCode(_ error: Error) -> String? {
        guard let e = error as? URLError else { return nil }
        switch e.code {
        case .cannotConnectToHost: return "connection-refused"
        case .networkConnectionLost: return "connection-reset"
        default: return nil
        }
    }

    /// New requests open new connections (the pooled ones may be dead after a
    /// network change); requests in flight go on.
    func dropConnections() async {
        let session = self.session
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            session.flush { c.resume() }
        }
    }

    /// The `HarnessError.remote` code of a runner request refused with 403
    /// `{"secretMismatch": true}`.
    nonisolated static let secretMismatchCode = "secret-mismatch"

    /// HTTP 403 whose JSON body says `"secretMismatch": true`.
    nonisolated static func isSecretMismatch(status: Int, body: Data?) -> Bool {
        guard status == 403, let body, let json = try? JSONValue.parse(body) else { return false }
        return json["secretMismatch"]?.bool == true
    }

    /// `{"error": "..."}` (or `{"error": {"message": "..."}}`) from a route's answer,
    /// whatever its content type says.
    nonisolated static func errorMessage(_ json: JSONValue?) -> String? {
        if let s = json?["error"]?.string, !s.isEmpty { return s }
        if let s = json?.at("error.message")?.string, !s.isEmpty { return s }
        return nil
    }

    nonisolated static func unwrap(_ json: JSONValue) throws -> JSONValue {
        guard let result = json["result"] else {
            throw HarnessError.badResponse(String(data: (try? json.encoded()) ?? Data(), encoding: .utf8)?.prefix(200).description ?? "")
        }
        if result["ok"]?.bool == true { return result["value"] ?? .null }
        let err = result["error"]
        throw HarnessError.remote(code: err?["code"]?.string ?? "unknown",
                                  message: err?["message"]?.string ?? "Request failed")
    }
}

/// A 302 from the gate or Access means the session expired; never follow it
/// silently (a followed POST lands on an HTML login page).
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

/// The few file-read methods answer multipart: a JSON `metadata` part plus
/// byte parts, one per binary field, in field order.
enum Multipart {
    static func metadata(data: Data, contentType: String) throws -> JSONValue {
        try split(data: data, contentType: contentType).value
    }

    static func split(data: Data, contentType: String) throws -> (value: JSONValue, bytes: [Data]) {
        guard let b = contentType.components(separatedBy: "boundary=").last?
            .split(separator: ";").first.map(String.init)?
            .trimmingCharacters(in: CharacterSet(charactersIn: "\" ")) else { throw HarnessError.badResponse("multipart") }
        let delimiter = Data("--\(b)".utf8)
        var parts: [Data] = []
        var search = data.startIndex
        var last: Data.Index?
        while let r = data.range(of: delimiter, in: search..<data.endIndex) {
            if let l = last { parts.append(data[l..<r.lowerBound]) }
            last = r.upperBound
            search = r.upperBound
        }
        var meta: JSONValue?
        var bytes: [Data] = []
        for part in parts {
            guard let sep = part.range(of: Data("\r\n\r\n".utf8)) else { continue }
            let head = String(decoding: part[part.startIndex..<sep.lowerBound], as: UTF8.self).lowercased()
            var body = part[sep.upperBound...]
            // Each body ends with the CRLF that precedes the next delimiter.
            if body.suffix(2) == Data("\r\n".utf8) { body = body.dropLast(2) }
            if meta == nil, head.contains("json") || head.contains("metadata") {
                meta = try RPCClient.unwrap(try JSONValue.parse(Data(body)))
            } else {
                bytes.append(Data(body))
            }
        }
        guard let meta else { throw HarnessError.badResponse("multipart without metadata") }
        return (meta, bytes)
    }
}
