import Foundation

/// The Steel plugin's panel API (hiboute/vertex-plugins, steel-browser panel.js),
/// as the app's own native Steel screen uses it: the chat's browser and its
/// pages (`state`), the live page as JPEG frames (`stream`), the person's lease
/// on the browser (`control`), and pointer, key and navigation messages
/// (`input`, `open`). Every call goes through the harness gate with the app's
/// cookies, like the web panel's.
///
/// Everything here is plain logic (paths, answers, page choice, coordinates,
/// messages, the event stream's lines); the network is SteelLiveClient and the
/// screen SteelNativeView.
enum SteelLive {
    static let statePath = "api/steel-browser/state"
    static let streamPath = "api/steel-browser/stream"
    static let controlPath = "api/steel-browser/control"
    static let inputPath = "api/steel-browser/input"
    static let openPath = "api/steel-browser/open"

    /// The web panel's pace (client.js): the lease lasts 60 s and is renewed every 20 s.
    static let renewEvery: Duration = .seconds(20)
    static let renewRetry: Duration = .seconds(3)
    /// The browser's pages and the lease are asked again this often.
    static let pollEvery: Duration = .seconds(3)
    /// Answers that mean the person's lease is gone (client.js LEASE_LOST).
    static let leaseLost: Set<Int> = [401, 403, 404, 409, 410, 423]
    /// `input` takes at most 50 messages a request; pasted text goes 2000 characters a message.
    static let inputBatch = 50
    static let textChunk = 2000

    // MARK: Answers

    struct Page: Equatable, Identifiable {
        var id: String
        var url: String
        var title: String
    }

    /// A Steel browser the person may switch to (`steel.sessions`, `steel.parked`).
    struct Session: Equatable, Identifiable {
        var id: String
        var name: String
        /// "live", "parked", "idle", "none"…
        var status: String
        /// The chat's own browser.
        var mine: Bool

        init(id: String, name: String = "", status: String = "", mine: Bool = false) {
            self.id = id; self.name = name; self.status = status; self.mine = mine
        }

        init?(json: Any?) {
            guard let o = json as? [String: Any], let id = o["id"] as? String, !id.isEmpty else { return nil }
            self.init(id: id, name: o["name"] as? String ?? "", status: o["status"] as? String ?? "", mine: o["mine"] as? Bool ?? false)
        }
    }

    /// The chat's browser, as `GET state?sessionId=` answers it.
    struct State: Equatable {
        var enabled: Bool
        /// The Steel session shown, nil when the chat has none yet.
        var steel: String?
        /// "live", "parked", "none"…
        var status: String?
        var pages: [Page]
        /// The page of the agent's last Steel tool call.
        var usedURL: String?
        var error: String?
        /// Steel refused the person's key, or there is none.
        var keyNeeded: Bool
        /// Steel's own viewer, where reviews are approved.
        var viewerURL: URL?
        /// The agent's last Steel tool call: its tool and when.
        var usedTool: String?
        var usedAt: Date?
        /// The browsers the person may switch to, the chat's own marked `mine`.
        var sessions: [Session] = []
        /// Browsers saved for later.
        var parked: [Session] = []

        init(enabled: Bool, steel: String? = nil, status: String? = nil, pages: [Page] = [],
             usedURL: String? = nil, error: String? = nil, keyNeeded: Bool = false) {
            self.enabled = enabled; self.steel = steel; self.status = status; self.pages = pages
            self.usedURL = usedURL; self.error = error; self.keyNeeded = keyNeeded
        }

        init?(json: Any?) {
            guard let o = json as? [String: Any] else { return nil }
            let browser = o["steel"] as? [String: Any]
            let pages = (browser?["pages"] as? [[String: Any]] ?? []).compactMap { p -> Page? in
                guard let id = p["id"] as? String, !id.isEmpty else { return nil }
                return Page(id: id, url: p["url"] as? String ?? "", title: p["title"] as? String ?? "")
            }
            let used = o["used"] as? [String: Any]
            self.init(enabled: o["enabled"] as? Bool ?? false,
                      steel: browser?["id"] as? String,
                      status: browser?["status"] as? String,
                      pages: pages,
                      usedURL: used?["url"] as? String,
                      error: o["error"] as? String,
                      keyNeeded: o["keyNeeded"] as? Bool ?? false)
            viewerURL = (o["viewerUrl"] as? String).flatMap(URL.init(string:))
            usedTool = used?["tool"] as? String
            usedAt = (used?["at"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
            sessions = (browser?["sessions"] as? [Any] ?? []).compactMap(Session.init(json:))
            parked = (browser?["parked"] as? [Any] ?? []).compactMap(Session.init(json:))
        }
    }

    /// A lease, as `GET control` (`{lease}`) and `POST control` (`{token, lease}`) answer it.
    struct Control: Equatable {
        /// The person's own token: only after acquire or transfer.
        var token: String?
        /// Someone holds the browser (the agent, or this person).
        var leased: Bool
        /// Changes when the lease changes hands.
        var generation: String?

        init(token: String? = nil, leased: Bool, generation: String? = nil) {
            self.token = token; self.leased = leased; self.generation = generation
        }

        init?(json: Any?) {
            guard let o = json as? [String: Any] else { return nil }
            // `renew` may answer the lease itself rather than `{lease}`.
            let lease = o["lease"] as? [String: Any] ?? (o["generation"] != nil || o["expiresAt"] != nil ? o : nil)
            let g = lease?["generation"]
            self.init(token: o["token"] as? String,
                      leased: lease != nil,
                      generation: g.map { "\($0)" })
        }
    }

    /// One frame of the live page: a JPEG, with the page's address and title.
    struct Frame: Equatable {
        var jpeg: Data
        var url: String
        var title: String

        init?(json data: String) {
            guard let o = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
                  let b64 = o["data"] as? String, let jpeg = Data(base64Encoded: b64), !jpeg.isEmpty else { return nil }
            self.jpeg = jpeg
            self.url = o["url"] as? String ?? ""
            self.title = o["title"] as? String ?? ""
        }
    }

    /// The message an error answer carries, or a plain one for the status.
    static func message(_ json: Any?, status: Int) -> String {
        if let m = (json as? [String: Any])?["error"] as? String, !m.isEmpty { return m }
        return "The server answered HTTP \(status)."
    }

    // MARK: Which page

    /// The page to show (client.js): the one shown while it is still open, a page
    /// the agent just opened (unless the person picked one or holds control),
    /// the page of the agent's last tool call, else the newest.
    static func page(in pages: [Page], current: String?, previous: [String]?, picked: Bool,
                     controlled: Bool, usedURL: String?) -> String? {
        guard !pages.isEmpty else { return nil }
        if let previous, !picked, !controlled,
           let opened = pages.last(where: { !previous.contains($0.id) }) {
            return opened.id
        }
        if let current, pages.contains(where: { $0.id == current }) { return current }
        if let usedURL, !usedURL.isEmpty,
           let page = pages.first(where: { $0.url == usedURL || $0.url.hasPrefix(usedURL) }) {
            return page.id
        }
        return pages.last?.id
    }

    // MARK: Coordinates

    /// Where a frame of `image` pixels is drawn, fitted and centered in `box`.
    static func fitted(_ image: CGSize, in box: CGSize) -> CGRect {
        guard image.width > 0, image.height > 0, box.width > 0, box.height > 0 else { return .zero }
        let k = min(box.width / image.width, box.height / image.height)
        let size = CGSize(width: image.width * k, height: image.height * k)
        return CGRect(x: (box.width - size.width) / 2, y: (box.height - size.height) / 2,
                      width: size.width, height: size.height)
    }

    /// The frame pixel under `point` of `box`, or nil off the page. Input
    /// messages use frame pixels, as the web panel's pointer does.
    static func pixel(at point: CGPoint, image: CGSize, in box: CGSize) -> CGPoint? {
        let r = fitted(image, in: box)
        guard r.width > 0, r.contains(point) else { return nil }
        let k = image.width / r.width
        return CGPoint(x: min(image.width - 1, max(0, ((point.x - r.minX) * k).rounded())),
                       y: min(image.height - 1, max(0, ((point.y - r.minY) * k).rounded())))
    }

    /// Frame pixels per point of `box`, for a scroll gesture.
    static func pixelsPerPoint(image: CGSize, in box: CGSize) -> CGFloat {
        let r = fitted(image, in: box)
        return r.width > 0 ? image.width / r.width : 1
    }

    // MARK: Messages

    typealias Message = [String: Any]

    static func tap(at p: CGPoint) -> [Message] {
        ["mousePressed", "mouseReleased"].map { type in
            ["type": "mouseEvent", "event": ["type": type, "x": Int(p.x), "y": Int(p.y), "button": "left",
                                              "modifiers": 0, "clickCount": 1]]
        }
    }

    /// A finger moving the page by `dx`, `dy` frame pixels scrolls it the other way.
    static func scroll(at p: CGPoint, dx: CGFloat, dy: CGFloat) -> Message {
        ["type": "mouseEvent", "event": ["type": "mouseWheel", "x": Int(p.x), "y": Int(p.y), "button": "none",
                                          "modifiers": 0, "clickCount": 0,
                                          "deltaX": Int((-dx).rounded()), "deltaY": Int((-dy).rounded())]]
    }

    /// Typed text, inserted as text (a newline never presses Enter).
    static func text(_ s: String) -> [Message] {
        let chars = Array(s.replacingOccurrences(of: "\r\n", with: "\n"))
        return stride(from: 0, to: chars.count, by: textChunk).map { i in
            ["type": "insertText", "event": ["text": String(chars[i..<min(chars.count, i + textChunk)])]]
        }
    }

    enum Key: String, CaseIterable {
        case enter = "Enter", backspace = "Backspace", tab = "Tab"

        var keyCode: Int {
            switch self {
            case .enter: 13
            case .backspace: 8
            case .tab: 9
            }
        }

        var text: String? { self == .enter ? "\r" : nil }
    }

    static func key(_ k: Key) -> [Message] {
        ["keyDown", "keyUp"].map { type in
            var e: [String: Any] = ["type": type, "key": k.rawValue, "code": k.rawValue, "keyCode": k.keyCode, "modifiers": 0]
            if type == "keyDown", let t = k.text { e["text"] = t }
            return ["type": "keyEvent", "event": e]
        }
    }

    enum Move: String { case back, forward, refresh }

    static func navigation(_ m: Move) -> Message { ["type": "navigation", "event": ["action": m.rawValue]] }

    static func navigation(to url: String) -> Message { ["type": "navigation", "event": ["url": url]] }

    /// What the person typed in the address field, as an address (https:// added
    /// to a bare host, panel.js normalizeUrl), or nil.
    static func address(_ typed: String) -> String? {
        var text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count <= 4000 else { return nil }
        if text.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*:"#, options: .regularExpression) == nil { text = "https://" + text }
        guard let u = URL(string: text), let scheme = u.scheme?.lowercased(), ["http", "https"].contains(scheme),
              u.host?.isEmpty == false, u.user == nil, u.password == nil else { return nil }
        return u.absoluteString
    }

    // MARK: The event stream

    /// `text/event-stream` lines: each `data:` line is one event (the stream's
    /// events are one line each), named by the `event:` line before it. Comment
    /// lines (`: keepalive`) and blank lines carry nothing.
    struct Events {
        private var name: String?

        mutating func feed(_ line: String) -> (name: String, data: String)? {
            if line.isEmpty || line.hasPrefix(":") {
                if line.isEmpty { name = nil }
                return nil
            }
            if line.hasPrefix("event:") {
                name = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
                return nil
            }
            if line.hasPrefix("data:") {
                var data = line.dropFirst(5)
                if data.first == " " { data = data.dropFirst() }
                defer { name = nil }
                return (name ?? "message", String(data))
            }
            return nil
        }
    }
}

/// The panel API over the network: plain requests with the app's harness
/// cookies, never following a redirect (one to a sign-in means the session ended).
struct SteelLiveClient: Sendable {
    var base: URL
    var cookie: String?

    struct Failure: Error, Equatable {
        var status: Int
        var message: String
    }

    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 20
        return URLSession(configuration: cfg, delegate: SteelLiveNoRedirects(), delegateQueue: nil)
    }()

    /// The live stream: no overall time limit, a keepalive comes every few seconds.
    private static let streaming: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 60
        cfg.timeoutIntervalForResource = 24 * 3600
        return URLSession(configuration: cfg, delegate: SteelLiveNoRedirects(), delegateQueue: nil)
    }()

    private func request(_ path: String, query: [String: String] = [:]) -> URLRequest {
        var c = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var r = URLRequest(url: c.url!)
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        r.cachePolicy = .reloadIgnoringLocalCacheData
        if let cookie { r.setValue(cookie, forHTTPHeaderField: "Cookie") }
        return r
    }

    private func call(_ r: URLRequest) async throws -> Any? {
        #if DEBUG
        if SteelDemo.handles(r.url) { return try SteelDemo.answer(r) }
        #endif
        let (data, response) = try await Self.session.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = try? JSONSerialization.jsonObject(with: data)
        guard (200..<300).contains(status) else { throw Failure(status: status, message: SteelLive.message(json, status: status)) }
        return json
    }

    func get(_ path: String, _ query: [String: String] = [:]) async throws -> Any? {
        try await call(request(path, query: query))
    }

    func post(_ path: String, _ body: [String: Any]) async throws -> Any? {
        var r = request(path)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await call(r)
    }

    /// The chat's browser, or `steel`, the one the person picked.
    func state(sessionId: String, steel: String = "") async throws -> SteelLive.State {
        let json = try await get(SteelLive.statePath, steel.isEmpty ? ["sessionId": sessionId] : ["sessionId": sessionId, "steel": steel])
        guard let s = SteelLive.State(json: json) else { throw Failure(status: 0, message: "The server's answer was not Steel's.") }
        return s
    }

    func control(steel: String) async throws -> SteelLive.Control {
        SteelLive.Control(json: try await get(SteelLive.controlPath, ["steel": steel])) ?? .init(leased: false)
    }

    func control(steel: String, action: String, token: String?) async throws -> SteelLive.Control {
        var body: [String: Any] = ["steel": steel, "action": action]
        if let token { body["controlToken"] = token }
        return SteelLive.Control(json: try await post(SteelLive.controlPath, body)) ?? .init(leased: false)
    }

    /// Sends input in batches; with `demonstrationId`, the recording learns it
    /// too and the last answer carries it (`{demonstration}`).
    @discardableResult
    func input(page: String, messages: [SteelLive.Message], token: String, demonstrationId: String? = nil) async throws -> Any? {
        var last: Any?
        for i in stride(from: 0, to: messages.count, by: SteelLive.inputBatch) {
            var body: [String: Any] = ["pageId": page, "controlToken": token,
                                       "messages": Array(messages[i..<min(messages.count, i + SteelLive.inputBatch)])]
            if let demonstrationId { body["demonstrationId"] = demonstrationId }
            last = try await post(SteelLive.inputPath, body)
        }
        return last
    }

    func open(steel: String, url: String, token: String) async throws -> String? {
        let json = try await post(SteelLive.openPath, ["steel": steel, "url": url, "controlToken": token])
        return (json as? [String: Any])?["pageId"] as? String
    }

    enum StreamEvent: Equatable {
        case frame(SteelLive.Frame)
        /// The page closed: watching it again is pointless.
        case closed
        /// Steel restarted or the socket failed: connect again.
        case ended
    }

    /// The live page's events until the stream finishes or the task is cancelled.
    func stream(page: String) -> AsyncThrowingStream<StreamEvent, Error> {
        let r = request(SteelLive.streamPath, query: ["pageId": page])
        #if DEBUG
        if SteelDemo.handles(r.url) { return SteelDemo.stream(page: page) }
        #endif
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var req = r
                    req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    let (bytes, response) = try await Self.streaming.bytes(for: req)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard status == 200 else {
                        var body = Data()
                        for try await b in bytes { body.append(b); if body.count > 4096 { break } }
                        throw Failure(status: status, message: SteelLive.message(try? JSONSerialization.jsonObject(with: body), status: status))
                    }
                    var events = SteelLive.Events()
                    for try await line in bytes.lines {
                        guard let e = events.feed(line) else { continue }
                        switch e.name {
                        case "frame": if let f = SteelLive.Frame(json: e.data) { continuation.yield(.frame(f)) }
                        case "closed": continuation.yield(.closed); continuation.finish(); return
                        case "ended": continuation.yield(.ended); continuation.finish(); return
                        default: break
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

private final class SteelLiveNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}
