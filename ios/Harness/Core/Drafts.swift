import Foundation
import Observation

/// Drafts kept per chat on the server (the workbench plugin's
/// `workbench/drafts.js`), so what was typed and not sent comes back on
/// another device, as on the web (`createDraftKeeper` in `workbench/client.js`).
///
/// Routes (plain HTTP, the workbench plugin):
/// - `GET api/workbench/draft?sessionId=<id>` → `{draft: {text, at} | null}`;
///   404 `{error}` when the chat is not one of the person's.
/// - `POST api/workbench/draft` `{sessionId, text}` with `x-harness: 1` →
///   `{sessionId, text, at}`. An empty text records that the draft was sent or
///   erased; more than 20000 characters answers 413 ("... stays on this device only").
/// Without the plugin the route answers 404: drafts then stay off for that server.
enum Drafts {
    /// What to do when a chat opens: take the server's text, empty the
    /// composer (the draft was sent from another device), send the text here,
    /// or nothing. The web's `draftChoice`.
    enum Choice: String, Equatable { case adopt, clear, push, same }

    /// What this device last exchanged with the server, against the text here:
    /// never anything (`never`), this very text (`same`), or another one (`changed`).
    enum Synced: Equatable { case never, same, changed }

    /// The web's `draftChoice({local, synced, server})`. `server` is the
    /// server's text, nil when it holds nothing about the chat. A change made
    /// on this device is never replaced.
    static func choice(local: String, synced: Synced, server: String?) -> Choice {
        guard let there = server else { return local.isEmpty ? .same : .push }
        if local == there { return .same }
        switch synced {
        case .never: return local.isEmpty ? .adopt : .push
        case .same: return there.isEmpty ? .clear : .adopt
        case .changed: return .push
        }
    }

    /// The app's rule on opening a chat. The app does not keep the composer's
    /// text once the chat is closed, so an empty composer is not a change made
    /// here: it takes the server's draft whatever this device sent last.
    /// Otherwise the web's rule.
    static func openChoice(local: String, synced: Synced, server: String?) -> Choice {
        if local.isEmpty, let there = server, !there.isEmpty { return .adopt }
        return choice(local: local, synced: synced, server: server)
    }

    /// Only spaces and line breaks: nothing a person would want back.
    static func blank(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : text
    }

    /// The web's `draftPrint`: a short print of a text over its UTF-16 code
    /// units, so the device remembers what it exchanged without a second copy.
    static func print(_ text: String) -> String {
        var a: UInt32 = 5381, b: UInt32 = 52711
        var count = 0
        for code in text.utf16 {
            a = (a &* 33) ^ UInt32(code)
            b = (b &* 31) &+ UInt32(code)
            count += 1
        }
        return "\(count):" + String(a, radix: 36) + ":" + String(b, radix: 36)
    }

    /// An adopted text comes from another device only when it is not what
    /// this device last exchanged (`lastPrint`, from `printOf`).
    static func fromAnotherDevice(_ text: String, lastPrint: String?) -> Bool {
        lastPrint != print(text)
    }

    /// The wait before the next try of a failed save or reading: doubles, a minute at most.
    static func backoff(_ seconds: Double) -> Double {
        min(seconds * 2, 60)
    }

    /// `{draft: {text, at} | null}` → the server's text, nil when it holds nothing.
    static func serverText(_ v: JSONValue) -> String? {
        v["draft"]?["text"]?.string
    }

    // MARK: What this device exchanged (prints, by server and chat)

    private static func printsKey(_ server: String) -> String { "drafts.prints." + server }

    /// Ordered oldest first, `id\tprint`, at most 200.
    static func printOf(_ id: String, server: String) -> String? {
        let all = UserDefaults.standard.stringArray(forKey: printsKey(server)) ?? []
        let prefix = id + "\t"
        return all.last { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) }
    }

    static func remember(_ id: String, text: String, server: String) {
        let prefix = id + "\t"
        var all = (UserDefaults.standard.stringArray(forKey: printsKey(server)) ?? []).filter { !$0.hasPrefix(prefix) }
        all.append(prefix + print(text))
        if all.count > 200 { all.removeFirst(all.count - 200) }
        UserDefaults.standard.set(all, forKey: printsKey(server))
    }
}

/// One open chat's draft on the server: read when the chat opens, saved
/// about 800 ms after typing stops (at once when the composer is emptied, as
/// after a send), and saved on leaving.
@MainActor
@Observable
final class DraftSync {
    let sessionId: String
    private let rpc: RPCClient
    /// "This draft comes from another of your devices.", or the server's refusal.
    private(set) var note: String? = nil

    private let server: String
    /// The composer's text, as last told.
    @ObservationIgnored private var latest = ""
    @ObservationIgnored private var apply: ((String) -> Void)? = nil
    /// The text the server holds, as far as this chat knows; nil before it knows.
    @ObservationIgnored private var sent: String? = nil
    @ObservationIgnored private var ready = false
    @ObservationIgnored private var reading = false
    @ObservationIgnored private var busy = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private var off = false
    @ObservationIgnored private var edits = 0
    /// The composer changed here before the first reading answered (typed or sent):
    /// this device's text then wins over the server's.
    @ObservationIgnored private var touched = false
    @ObservationIgnored private var pending: Task<Void, Never>? = nil
    @ObservationIgnored private var retry: Task<Void, Never>? = nil
    @ObservationIgnored private var wait: Double = 2
    /// A save that failed (network, server error) is tried again on its own.
    @ObservationIgnored private var saveRetry: Task<Void, Never>? = nil
    @ObservationIgnored private var saveWait: Double = 2

    static let delay: Duration = .milliseconds(800)
    /// Servers without the workbench plugin (the route answered 404).
    private static var disabled: Set<String> = []

    init(sessionId: String, rpc: RPCClient) {
        self.sessionId = sessionId
        self.rpc = rpc
        server = Config.baseURL.absoluteString
    }

    /// Off for this chat, for this server, or while this person has no workbench plugin.
    private var isOff: Bool { off || Self.disabled.contains(server) || !FeatureAvailability.shared.offers(.workbench) }

    /// Read the server's draft. `local` is the composer's text now; `apply`
    /// puts a text in the composer (adopt or clear).
    func open(local: String, apply: @escaping (String) -> Void) async {
        latest = local
        self.apply = apply
        await sync()
    }

    /// The composer changed.
    func changed(_ text: String) {
        latest = text
        guard !isOff else { return }
        guard ready else { touched = true; later(); return }
        let t = Drafts.blank(text)
        pending?.cancel()
        pending = nil
        // A newer edit makes its own save: the retry of an older one stops.
        saveRetry?.cancel()
        saveRetry = nil
        saveWait = 2
        if t == sent { return }
        edits += 1
        note = nil
        let empty = t.isEmpty
        pending = Task { [weak self] in
            if !empty { try? await Task.sleep(for: DraftSync.delay) }
            if Task.isCancelled { return }
            guard let self else { return }
            self.pending = nil
            await self.flush()
        }
    }

    /// The chat is closing: save a change still waiting, without waiting for the delay.
    func leave() {
        retry?.cancel()
        retry = nil
        if !ready {
            // Typed or sent before the first reading answered: read once more
            // and push this device's text (sync() pushes when touched).
            guard touched, !isOff else { return }
            Task { await self.sync() }
            return
        }
        let unsaved = pending != nil || saveRetry != nil
        pending?.cancel()
        pending = nil
        saveRetry?.cancel()
        saveRetry = nil
        guard unsaved else { return }
        Task { await self.flush() }
    }

    private func sync() async {
        guard !isOff, !reading else { return }
        let before = edits
        reading = true
        let there: String?
        do {
            let v = try await rpc.http("GET", "api/workbench/draft", query: ["sessionId": sessionId])
            there = Drafts.serverText(v)
            reading = false
        } catch {
            reading = false
            if !stopIfAbsent(error) { later() }
            return
        }
        // A change of this device on its way wins over what the server said before it.
        if pending != nil || busy || edits != before { later(); return }
        let local = Drafts.blank(latest)
        let synced: Drafts.Synced
        if let p = Drafts.printOf(sessionId, server: server) {
            synced = p == Drafts.print(local) ? .same : .changed
        } else {
            synced = .never
        }
        ready = true
        if touched {
            // Typed or sent while the reading was on its way (or retried): never bring an older text back.
            sent = there
            await flush()
            return
        }
        switch Drafts.openChoice(local: local, synced: synced, server: there) {
        case .adopt:
            let text = there ?? ""
            let elsewhere = Drafts.fromAnotherDevice(text, lastPrint: Drafts.printOf(sessionId, server: server))
            sent = text
            Drafts.remember(sessionId, text: text, server: server)
            latest = text
            apply?(text)
            // This device's own draft coming back into an empty composer is not news.
            if elsewhere { note = "This draft comes from another of your devices." }
        case .clear:
            sent = ""
            Drafts.remember(sessionId, text: "", server: server)
            latest = ""
            apply?("")
        case .same:
            sent = local
            if there != nil { Drafts.remember(sessionId, text: local, server: server) }
        case .push:
            sent = there
            await flush()
        }
    }

    /// The first reading failed or came too late: ask again a little later each time (a minute at most).
    private func later() {
        guard !ready, !isOff, retry == nil, !reading else { return }
        let seconds = wait
        wait = Drafts.backoff(wait)
        retry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            if Task.isCancelled { return }
            guard let self else { return }
            self.retry = nil
            await self.sync()
        }
    }

    private func flush() async {
        guard ready, !isOff else { return }
        if busy { again = true; return }
        let text = Drafts.blank(latest)
        if text == sent { return }
        busy = true
        do {
            try await rpc.http("POST", "api/workbench/draft",
                               json: ["sessionId": .string(sessionId), "text": .string(text)],
                               headers: ["x-harness": "1"])
            sent = text
            Drafts.remember(sessionId, text: text, server: server)
            saveWait = 2
        } catch {
            if case HarnessError.remote(let code, let message) = error, code == "http-413" || message.contains("stays on this device") {
                // Too long for the server: said once, not tried again until the text changes.
                sent = text
                note = message
            } else if !stopIfAbsent(error) {
                saveLater()
            }
        }
        busy = false
        if again { again = false; await flush() }
    }

    /// A save failed for a passing reason: try again a little later each time
    /// (2 s, doubling, a minute at most) until it lands, the text changes or the chat closes.
    private func saveLater() {
        guard ready, !isOff, saveRetry == nil else { return }
        let seconds = saveWait
        saveWait = Drafts.backoff(saveWait)
        saveRetry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            if Task.isCancelled { return }
            guard let self else { return }
            self.saveRetry = nil
            await self.flush()
        }
    }

    /// A 404: the chat is not one the server keeps drafts for (this chat only),
    /// or the server has no workbench plugin (drafts off for that server).
    private func stopIfAbsent(_ error: Error) -> Bool {
        guard case HarnessError.remote(let code, let message) = error, code == "http-404" else { return false }
        if message.contains("not one of yours") {
            off = true
        } else if !FeatureAvailability.shared.note(error, for: .workbench) {
            // Not the plugin missing (FeatureAvailability then turns drafts back on with it).
            Self.disabled.insert(server)
        }
        pending?.cancel()
        pending = nil
        saveRetry?.cancel()
        saveRetry = nil
        return true
    }
}
