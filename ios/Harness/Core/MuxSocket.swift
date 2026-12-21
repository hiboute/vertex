import Foundation
import Observation

/// The single multiplexed WebSocket `/api/remote.mux`.
///
/// Client frames: `open {streamId, endpoint, payload:{args}}` and `cancel {streamId}`.
/// Server frames: `item {streamId, value}`, `end {streamId}`, `error {streamId, error}`.
/// Streams belong to one socket generation. After a reconnect every live
/// stream is opened again, so each subscriber receives a fresh baseline or
/// snapshot and must treat it as a reset.
@MainActor
@Observable
final class MuxSocket {
    enum Status: Equatable { case idle, connecting, connected, waiting(retryIn: Double) }

    private(set) var status: Status = .idle
    /// Since when the connection is down; nil while it is up or was never wanted.
    private(set) var downSince: Date?

    @MainActor
    final class Stream {
        let id = UUID().uuidString.lowercased()
        let endpoint: String
        let args: JSONValue
        let onItem: (JSONValue) -> Void
        let onClose: (HarnessError?) -> Void
        fileprivate(set) var closed = false
        fileprivate weak var socket: MuxSocket?

        init(endpoint: String, args: JSONValue, onItem: @escaping (JSONValue) -> Void,
             onClose: @escaping (HarnessError?) -> Void) {
            self.endpoint = endpoint; self.args = args; self.onItem = onItem; self.onClose = onClose
        }

        /// Stop the stream. Safe to call twice.
        func cancel() { socket?.cancel(self) }
    }

    private let auth: AuthStore
    private let urlSession: URLSession
    @ObservationIgnored private var task: URLSessionWebSocketTask?
    private var generation = 0
    @ObservationIgnored private var streams: [String: Stream] = [:]
    private var attempt = 0
    @ObservationIgnored private var reconnectTask: Task<Void, Never>?
    @ObservationIgnored private var pingTask: Task<Void, Never>?
    private var wanted = false
    /// The ping whose answer is awaited (`checkAlive`).
    @ObservationIgnored private var awaitedPong: UUID?
    /// How long a ping may stay unanswered: generous while the app is open (a long
    /// snapshot on a slow network holds the answer back), short on returning to it.
    private static let pongDeadline: Double = 60, returnDeadline: Double = 6

    init(auth: AuthStore) {
        self.auth = auth
        let cfg = URLSessionConfiguration.default
        cfg.httpShouldSetCookies = false
        urlSession = URLSession(configuration: cfg)
    }

    // MARK: Public

    func start() {
        wanted = true
        if task == nil { connect() }
    }

    func stop() {
        wanted = false
        reconnectTask?.cancel()
        pingTask?.cancel()
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        status = .idle
        downSince = nil
    }

    /// The app is back on screen: a socket iOS froze or a network change killed can still
    /// look connected, so ask it for an answer and reconnect without one.
    func resume() {
        // The time spent in the background is not an outage the person saw.
        if downSince != nil { downSince = Date() }
        attempt = 0
        kick()
        if status == .connected { checkAlive(gen: generation, within: Self.returnDeadline) }
    }

    /// Reconnect now (app came to the foreground, or the user tapped retry).
    func kick() {
        guard wanted else { return }
        if case .waiting = status { reconnectTask?.cancel(); connect() }
        if task == nil, status != .connecting { connect() }
    }

    @discardableResult
    func open(_ endpoint: String, _ args: JSONValue = [:],
              onItem: @escaping (JSONValue) -> Void,
              onClose: @escaping (HarnessError?) -> Void = { _ in }) -> Stream {
        let s = Stream(endpoint: endpoint, args: args, onItem: onItem, onClose: onClose)
        s.socket = self
        streams[s.id] = s
        if status == .connected { sendOpen(s) }
        return s
    }

    // MARK: Internals

    fileprivate func cancel(_ s: Stream) {
        guard !s.closed else { return }
        s.closed = true
        streams[s.id] = nil
        if status == .connected { send(["type": "cancel", "streamId": .string(s.id)]) }
    }

    private func connect() {
        guard wanted else { return }
        status = .connecting
        generation += 1
        let gen = generation
        var req = URLRequest(url: Config.muxURL)
        // No Origin header on purpose: dsh rejects a mismatched Origin, and a
        // native client has none to offer.
        if let c = auth.cookieHeader { req.setValue(c, forHTTPHeaderField: "Cookie") }
        let t = urlSession.webSocketTask(with: req)
        t.maximumMessageSize = 64 * 1024 * 1024
        task = t
        t.resume()
        // URLSessionWebSocketTask has no open callback; the first successful
        // receive or ping confirms the upgrade.
        t.sendPing { [weak self] error in
            Task { @MainActor in self?.handshake(gen: gen, error: error) }
        }
        receive(gen: gen)
    }

    private func handshake(gen: Int, error: Error?) {
        guard gen == generation else { return }
        if let error { fail(gen: gen, error: error); return }
        guard status != .connected else { return }
        status = .connected
        downSince = nil
        auth.starting = false
        attempt = 0
        for s in streams.values { sendOpen(s) }
        pingTask?.cancel()
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(25))
                guard let self, gen == self.generation else { return }
                self.checkAlive(gen: gen, within: Self.pongDeadline)
            }
        }
    }

    /// Ping the server; without an answer or any other frame in time the socket is dead: reconnect.
    private func checkAlive(gen: Int, within seconds: Double) {
        let ping = UUID()
        awaitedPong = ping
        task?.sendPing { [weak self] error in
            Task { @MainActor in
                guard let self, gen == self.generation else { return }
                if let error { self.fail(gen: gen, error: error) } else { self.awaitedPong = nil }
            }
        }
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard let self, gen == self.generation, self.awaitedPong == ping else { return }
            self.fail(gen: gen, error: URLError(.timedOut))
        }
    }

    private func receive(gen: Int) {
        task?.receive { [weak self] result in
            // Read on the socket's queue: a long session's snapshot is megabytes of JSON.
            let frame = result.map { msg -> JSONValue? in
                switch msg {
                case .string(let s): try? JSONValue.parse(Data(s.utf8))
                case .data(let d): try? JSONValue.parse(d)
                @unknown default: nil
                }
            }
            Task { @MainActor in
                guard let self, gen == self.generation else { return }
                switch frame {
                case .success(let frame):
                    self.awaitedPong = nil
                    if self.status != .connected { self.handshake(gen: gen, error: nil) }
                    if let frame { self.handle(frame) }
                    self.receive(gen: gen)
                case .failure(let e):
                    self.fail(gen: gen, error: e)
                }
            }
        }
    }

    private func handle(_ frame: JSONValue) {
        guard let id = frame["streamId"]?.string, let s = streams[id] else { return }
        switch frame["type"]?.string {
        case "item":
            s.onItem(frame["value"] ?? .null)
        case "end":
            s.closed = true; streams[id] = nil; s.onClose(nil)
        case "error":
            s.closed = true; streams[id] = nil
            s.onClose(.remote(code: frame.at("error.code")?.string ?? "stream",
                              message: frame.at("error.message")?.string ?? "Stream failed"))
        default: break
        }
    }

    private func fail(gen: Int, error: Error) {
        guard gen == generation else { return }
        pingTask?.cancel()
        awaitedPong = nil
        let code = (task?.response as? HTTPURLResponse)?.statusCode
        task?.cancel(with: .abnormalClosure, reason: nil)
        task = nil
        // A 401 on the upgrade is the gate's sign-out (dsh's own cookie expiring
        // ends the same way: sign in again). 503: the person's dsh is starting.
        if code == 401 { auth.gateSignedOut() }
        auth.starting = code == 503
        if code == 403 || code == 302 { auth.markExpired(.accessExpired) }
        if code == 401 || code == 403 || code == 302 { status = .idle; wanted = false; downSince = nil; return }
        scheduleReconnect()
    }

    /// Same backoff as the Web UI: 0.5, 1, 2, 4, 8, then 10 s, with jitter.
    private func scheduleReconnect() {
        guard wanted else { status = .idle; return }
        let base = min(10, 0.5 * pow(2, Double(attempt)))
        let delay = base * Double.random(in: 0.8...1.2)
        attempt += 1
        if downSince == nil { downSince = Date() }
        status = .waiting(retryIn: delay)
        reconnectTask?.cancel()
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            self?.connect()
        }
    }

    private func sendOpen(_ s: Stream) {
        send(["type": "open", "streamId": .string(s.id), "endpoint": .string(s.endpoint),
              "payload": ["args": s.args]])
    }

    private func send(_ frame: JSONValue) {
        guard let data = try? frame.encoded(), let text = String(data: data, encoding: .utf8) else { return }
        task?.send(.string(text)) { _ in }
    }
}
