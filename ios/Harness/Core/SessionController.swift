import Foundation
import Observation

/// One open chat: follows the session log, sends prompts, stops turns.
@MainActor
@Observable
final class SessionController {
    let sessionId: String
    /// Set when this chat is a subagent of another session, opened through its parent.
    let subagent: SubagentLink?
    private unowned let store: HarnessStore

    private(set) var transcript = Transcript()
    private(set) var loaded = false
    private(set) var loadingOlder = false
    private(set) var jobs: [Job] = []
    private(set) var commands: [SlashCommand] = []
    var sendError: String?
    /// Streamed chunks for the Session Log panel (the session events are in the transcript).
    private(set) var streamLog: [SessionLogRow] = []
    @ObservationIgnored private var streamCounter = 0
    @ObservationIgnored private var streamContext = SessionLog.StreamContext()
    var sessionLog: [SessionLogRow] { SessionLog.rows(events: transcript.events, stream: streamLog) }

    @ObservationIgnored private var follow: MuxSocket.Stream?
    @ObservationIgnored private var jobStream: MuxSocket.Stream?

    init(sessionId: String, store: HarnessStore, subagent: SubagentLink? = nil) {
        self.sessionId = sessionId
        self.subagent = subagent
        self.store = store
        reopen()
        if subagent == nil { Task { await loadCommands() } }
    }

    private var address: JSONValue { subagent?.address ?? ["kind": "session", "sessionId": .string(sessionId)] }

    /// The session whose subagents the header lists: the parent when this is a child.
    var catalogRoot: String { subagent?.parentSessionId ?? sessionId }

    /// One-shot and unknown-mode children are records; only continuable ones take messages.
    var isReadOnly: Bool { subagent.map { !$0.acceptsMessages } ?? false }

    var isRunning: Bool { store.running.contains(sessionId) || transcript.turnOpen || transcript.live != nil }
    var title: String {
        if let link = subagent, let e = Subagents.catalog(store.projections[link.parentSessionId]).first(where: { $0.id == sessionId }) {
            return e.title
        }
        if let t = transcript.title.map(PlainText.strip), !t.isEmpty { return t }
        return store.sessions[sessionId]?.displayTitle ?? "New session"
    }
    var pending: [PendingRequest] { store.pending(for: sessionId) }
    var status: SessionStatus {
        SessionStatus(store.projections[sessionId] ?? [:], fallbackWindow: store.model(for: sessionId).choice?.contextWindow)
    }

    /// Frames received and not applied yet (`receive`).
    @ObservationIgnored private var waitingFrames: [JSONValue] = []

    /// Apply frames in small batches: a reply streams many a second, and each one rebuilt
    /// the transcript and drew the reply again. The snapshot is applied at once.
    private func receive(_ frame: JSONValue) {
        if frame["type"]?.string == "snapshot" {
            waitingFrames = []
            transcript.apply(frame: frame)
            loaded = true
            return
        }
        waitingFrames.append(frame)
        guard waitingFrames.count == 1 else { return }
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(50))
            guard let self, !self.waitingFrames.isEmpty else { return }
            let batch = self.waitingFrames
            self.waitingFrames = []
            self.transcript.apply(frames: batch)
        }
    }

    func reopen() {
        waitingFrames = []
        #if DEBUG
        if Demo.isOn {
            for f in Demo.projectThreadFrames(sessionId) ?? Demo.frames("session-follow") { transcript.apply(frame: f) }
            if subagent == nil, sessionId == Demo.chatId { for f in Demo.subagentFrames { transcript.apply(frame: f) } }
            loaded = true
            commands = Demo.commands.compactMap(SlashCommand.init)
            jobs = [Job(["id": "bash-1", "label": "xcodebuild test -scheme Vertex", "status": "running", "progress": "Compiling 31 of 40",
                         "startedAt": .number((Date().timeIntervalSince1970 - 95) * 1000)]),
                    Job(["id": "bash-2", "label": "swift package resolve", "status": "completed", "detail": "exit code: 0"])].compactMap { $0 }
            return
        }
        #endif
        follow?.cancel()
        jobStream?.cancel()
        follow = store.mux.open("session/follow", [
            "request": [
                "address": address, "assistantStream": true, "maxMessages": 500,
                "turnWindow": ["minMessages": 50, "minTurns": 2],
            ],
        ], onItem: { [weak self] v in
            guard let self else { return }
            self.receive(v)
            #if os(macOS)
            // The Mac's Session Log panel lists the streamed chunks too.
            if v["type"]?.string == "assistant-stream", let f = v["frame"] { self.logStream(f) }
            #endif
        })
        jobStream = store.mux.open("job/list", ["request": ["sessionId": .string(sessionId)]], onItem: { [weak self] v in
            if v["type"]?.string == "rows" { self?.jobs = (v["jobs"]?.array ?? []).compactMap(Job.init) }
        })
    }

    private func logStream(_ f: JSONValue) {
        streamLog += SessionLog.rows(streamFrame: f, counter: &streamCounter, context: &streamContext)
        if streamLog.count > 3000 { streamLog.removeFirst(streamLog.count - 3000) }
    }

    func close() {
        waitingFrames = []
        follow?.cancel(); follow = nil
        jobStream?.cancel(); jobStream = nil
    }

    // MARK: History

    func loadOlder() async {
        guard transcript.hasMore, !loadingOlder, let through = transcript.cursor, let before = transcript.firstSeq else { return }
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let page = try await store.rpc.callFirst(RemoteCompat.sessionEvents([
                "address": address,
                "throughSeq": .number(Double(through)), "beforeSeq": .number(Double(before)),
                "maxMessages": 200, "turnWindow": ["minMessages": 50, "minTurns": 2],
            ]))
            transcript.prepend(page: page)
        } catch { store.report(error) }
    }

    // MARK: Sending

    struct Attachment: Identifiable, Equatable {
        enum Kind: Equatable { case image(mediaType: String), file }
        let id = UUID()
        var name: String
        var data: Data
        var kind: Kind
    }

    /// Send a message. While a turn runs, `steer` injects it into the current
    /// turn; otherwise it is queued for the next one.
    func send(_ text: String, attachments: [Attachment], steer: Bool = false) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !attachments.isEmpty else { return false }
        sendError = nil
        do {
            if subagent == nil, trimmed.hasPrefix("/"), attachments.isEmpty, try await runCommand(trimmed) { return true }
            var content: [JSONValue] = []
            if !trimmed.isEmpty { content.append(["type": "text", "text": .string(trimmed)]) }
            for a in attachments {
                switch a.kind {
                case .image(let mediaType):
                    content.append(["type": "image", "mediaType": .string(mediaType),
                                    "data": .string(a.data.base64EncodedString()), "name": .string(a.name)])
                case .file:
                    let r = try await store.rpc.call("fileUploads/upload", [
                        "agentId": .string(sessionId),
                        "request": ["data": .string(a.data.base64EncodedString()), "name": .string(a.name)],
                    ])
                    guard let receipt = r["receiptId"]?.string else { throw HarnessError.badResponse("upload") }
                    content.append(["type": "file", "receiptId": .string(receipt)])
                }
            }
            if let link = subagent {
                // `subagents/prompt`: delivered through the live parent; text and images only.
                // The request names only the child (dsh 0.2.1-rc.2 dropped `parentSessionId` and `mode`).
                guard link.acceptsMessages else { throw HarnessError.remote(code: "subagent", message: link.readOnlyTitle) }
                guard !content.contains(where: { $0["type"]?.string == "file" }) else {
                    throw HarnessError.remote(code: "subagent", message: "A subagent takes text and images, not files.")
                }
                try await store.rpc.call("subagents/prompt", ["request": [
                    "requestId": .string(UUID().uuidString.lowercased()),
                    "childSessionId": .string(link.childSessionId), "delivery": .string(steer ? "steer" : "queue"),
                    "content": .array(content), "clientTimeZone": .string(Config.timeZone),
                ]])
                return true
            }
            try await store.rpc.call("session/prompt", ["request": [
                "requestId": .string(UUID().uuidString.lowercased()),
                "sessionId": .string(sessionId),
                "mode": .string(steer ? "steer" : "queue"),
                "content": .array(content),
                "clientTimeZone": .string(Config.timeZone),
            ]])
            return true
        } catch {
            // Said in the chat, above the message put back in the field: no alert on top of it.
            sendError = error.localizedDescription
            return false
        }
    }

    /// Slash commands run on the host without going to the model. Returns
    /// false when the host does not know the command, so it is sent as text.
    private func runCommand(_ line: String) async throws -> Bool {
        let name = line.dropFirst().split(separator: " ").first.map(String.init) ?? ""
        guard commands.isEmpty || commands.contains(where: { $0.name == name }) else { return false }
        let v = try await store.rpc.call("commands/execute", [
            "agentId": .string(sessionId), "line": .string(line), "submittedAttachments": [],
        ])
        // `CommandExecution | undefined`: undefined means no command matched.
        if v.isNull { return false }
        if v.at("result.kind")?.string == "error" {
            throw HarnessError.remote(code: "command", message: v.at("result.text")?.string
                                      ?? v.at("result.message")?.string ?? "The command failed")
        }
        return true
    }

    /// Ratings set from this app before their event arrives (nil value: retracted).
    private var feedbackOverride: [String: Transcript.Feedback?] = [:]

    func feedback(for messageId: String) -> Transcript.Feedback? {
        if let o = feedbackOverride[messageId] { return o }
        return transcript.feedback[messageId]
    }

    /// The web's Good/Bad response: tapping the recorded rating retracts it.
    func rate(_ messageId: String, _ rating: String) async {
        let current = feedback(for: messageId)
        do {
            let v: JSONValue
            if let current, current.rating == rating {
                v = try await store.rpc.call("messageFeedback/delete", ["request": [
                    "sessionId": .string(sessionId), "messageId": .string(messageId), "ifVersion": .string(current.version),
                ]])
                if v["ok"]?.bool != false { feedbackOverride[messageId] = .some(nil) }
            } else {
                v = try await store.rpc.call("messageFeedback/put", ["request": [
                    "sessionId": .string(sessionId), "messageId": .string(messageId), "rating": .string(rating),
                    "ifVersion": current.map { JSONValue.string($0.version) } ?? .null,
                ]])
                if let r = v.at("value.rating")?.string, let ver = v.at("value.version")?.string {
                    feedbackOverride[messageId] = Transcript.Feedback(rating: r, version: ver)
                }
            }
            if v["ok"]?.bool == false {
                throw HarnessError.remote(code: v.at("error.code")?.string ?? "feedback",
                                          message: "Could not save the rating (\(v.at("error.code")?.string ?? "error"))")
            }
        } catch { store.report(error) }
    }

    /// Runs a slash command from a button (goal and plan actions), as the web does.
    func runSlash(_ line: String) async {
        do { _ = try await runCommand(line) } catch { store.report(error) }
    }

    func stop() async {
        if let link = subagent {
            do {
                // `interruptByUser` replaced `interruptByParent` in dsh 0.2.1-rc.2.
                try await store.rpc.call("subagents/interruptByUser", ["childSessionId": .string(link.childSessionId)])
            } catch { store.report(error) }
            return
        }
        do { try await store.rpc.call("session/cancel", ["request": ["sessionId": .string(sessionId)]]) }
        catch { store.report(error) }
    }

    func selectModel(_ m: ModelChoice, effort: String?) async {
        var req: [String: JSONValue] = ["sessionId": .string(sessionId), "provider": .string(m.provider), "model": .string(m.model)]
        if let effort { req["reasoningEffort"] = .string(effort) }
        UserDefaults.standard.set(effort, forKey: "effort")
        do { try await store.rpc.call("session/selectModel", ["request": .object(req)]) }
        catch { store.report(error) }
    }

    func setPermission(_ preset: String) async {
        do { _ = try await runCommand("/permission \(preset)") } catch { store.report(error) }
    }

    /// `session/updateQueue`: edit, remove or steer one queued prompt.
    func updateQueue(_ itemId: String, _ action: QueueAction) async {
        let a: JSONValue
        switch action {
        case .edit(let text): a = ["kind": "edit", "content": [["type": "text", "text": .string(text)]]]
        case .remove: a = ["kind": "remove"]
        case .steer: a = ["kind": "steer"]
        }
        do {
            try await store.rpc.call("session/updateQueue", ["request": [
                "sessionId": .string(sessionId), "itemId": .string(itemId), "action": a,
            ]])
        } catch { store.report(error) }
    }

    /// Stream one job's output from the start (or `from`), then its status changes.
    func followJob(_ jobId: String, from: Int? = nil, onFrame: @escaping (JSONValue) -> Void) -> MuxSocket.Stream {
        var req: [String: JSONValue] = ["sessionId": .string(sessionId), "jobId": .string(jobId)]
        if let from { req["from"] = .number(Double(from)) }
        return store.mux.open("job/follow", ["request": .object(req)], onItem: onFrame)
    }

    func killJob(_ id: String) async {
        do { try await store.rpc.call("job/kill", ["request": ["sessionId": .string(sessionId), "jobId": .string(id)]]) }
        catch { store.report(error) }
    }

    // MARK: Files

    /// The workspace root, used as the file browser's start and for display paths.
    var root: String { store.workspace(for: sessionId)?.path ?? store.sessions[sessionId]?.cwd ?? "" }

    /// Every tool call in the loaded transcript, oldest first.
    var tools: [ToolRow] {
        transcript.items.flatMap { item -> [ToolRow] in
            if case .activity(_, let g) = item { return g.tools }
            return []
        }
    }

    var fileChanges: [FileChange] { FileChange.collect(from: tools) }

    private func fileArgs(_ path: String) -> [String: JSONValue] {
        ["workspaceFileScopeId": .string(sessionId), "path": .string(path)]
    }

    func listFiles(_ path: String) async throws -> (entries: [FileEntry], truncated: Bool) {
        FileEntry.parseListing(try await store.rpc.call("workspaceFiles/list", .object(fileArgs(path))), parent: path)
    }

    /// `offset` is the first line to read, counting from 1.
    func readText(_ path: String, offset: Int = 1, limit: Int = 2000) async throws -> FileText {
        var a = fileArgs(path)
        a["range"] = ["offset": .number(Double(offset)), "limit": .number(Double(limit))]
        return FileText(try await store.rpc.call("workspaceFiles/read", .object(a)), path: path)
    }

    /// Whole-file bytes (images). The host caps reads; large files fail with `workspace-file/too-large`.
    func readBytes(_ path: String) async throws -> Data {
        var a = fileArgs(path)
        a["options"] = [:]
        let r = try await store.rpc.callWithBytes("workspaceFiles/readBytes", .object(a))
        if let d = r.bytes.first { return d }
        if let b64 = r.value["data"]?.string, let d = Data(base64Encoded: b64) { return d }
        if let arr = r.value["data"]?.array { return Data(arr.compactMap { $0.int.map(UInt8.init(truncatingIfNeeded:)) }) }
        throw HarnessError.badResponse("readBytes without data")
    }

    func stat(_ path: String) async throws -> JSONValue {
        try await store.rpc.call("workspaceFiles/stat", .object(fileArgs(path)))
    }

    /// Live list of files that changed on disk under the workspace while the view is open.
    func watchChanges(onChange: @escaping (_ path: String, _ removed: Bool) -> Void) -> MuxSocket.Stream {
        store.mux.open("workspaceFiles/changes", .object(fileArgs(root)), onItem: { v in
            guard v["kind"]?.string == "change", let p = v.at("change.absolutePath")?.string else { return }
            onChange(p, v.at("change.absent")?.bool ?? false)
        })
    }

    // MARK: Export

    /// The host's session archive: a ZIP of the session log (and subagents'
    /// logs) plus every attachment, from `GET /api/session.export`, the route
    /// behind the web app's `/export`.
    func exportArchive() async throws -> URL {
        try await store.rpc.download("api/session.export",
                                     query: ["sessionId": sessionId, "includeDescendants": "true"],
                                     filename: SessionExport.archiveName(title: title, sessionId: sessionId))
    }

    /// The loaded transcript as Markdown, written to a temporary file.
    func exportMarkdown() throws -> URL {
        let md = SessionExport.markdown(title: title, items: transcript.items)
        let url = FileManager.default.temporaryDirectory.appending(path: SessionExport.slug(title) + ".md")
        try md.write(to: url, atomically: true, encoding: .utf8)
        return url
    }

    /// `session/attachment` takes the image's whole stored reference (`ImageAttachmentRef`), not its id.
    func imageData(_ attachment: JSONValue) async -> Data? {
        guard let v = try? await store.rpc.call("session/attachment", ["request": [
            "sessionId": .string(sessionId), "attachment": attachment,
        ]]), let b64 = v["data"]?.string else { return nil }
        return Data(base64Encoded: b64)
    }

    private func loadCommands() async {
        guard let v = try? await store.rpc.call("commands/list", ["agentId": .string(sessionId)]) else { return }
        commands = (v.array ?? []).compactMap(SlashCommand.init)
    }
}
