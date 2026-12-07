#if DEBUG
import AppKit
import Foundation

/// Debug-only live check of the web parity features (Chat mode, drafts,
/// search, projects, @ mentions, the palette's sources, the Chat / Code
/// switch) against the signed-in harness, with the app's own session. It
/// never reads or prints cookies or other secrets.
///   -VertexE2EParity YES -VertexE2EOut /path/report.txt
/// Writes `PASS <step> <detail>` or `FAIL <step> <detail>` lines, goes on
/// after a failure, then `signedOutDuringRun <bool>` and `done`.
/// Snapshots: `<out>.chat.png` and `<out>.code.png`. It creates one chat (the
/// "PONG" chat, archived at the end) and no project.
enum MacE2EParity {
    static var d: UserDefaults { .standard }
    static var isOn: Bool { d.bool(forKey: "VertexE2EParity") }
    @MainActor private static var started = false

    /// Whether the sign-in was lost at any moment of the run, and at which step.
    @MainActor final class Watch {
        var step = "start"
        var lostAt: [String] = []
        var task: Task<Void, Never>?
    }

    @MainActor static func run(connection: Connection) {
        guard isOn, !started, let out = d.string(forKey: "VertexE2EOut") else { return }
        started = true
        Task { @MainActor in
            let r = MacE2E.Report(path: out)
            r.line("start parity \(Date())")
            let store = connection.store
            for _ in 0..<60 where store.auth.state != .signedIn {
                if case .signedOut = store.auth.state { break }
                try? await Task.sleep(for: .milliseconds(500))
            }
            guard store.auth.state == .signedIn else {
                r.line("FAIL signin not signed in (\(store.auth.state == .checking ? "checking" : "signed out"))")
                r.line("signedOutDuringRun true")
                r.line("done \(Date())")
                return
            }
            r.line("signed-in")
            // Let the first refresh and the window settle.
            await store.refresh()
            try? await Task.sleep(for: .seconds(2))

            let watch = Watch()
            watch.task = Task { @MainActor in
                while !Task.isCancelled {
                    if store.auth.state != .signedIn, watch.lostAt.last != watch.step { watch.lostAt.append(watch.step) }
                    try? await Task.sleep(for: .milliseconds(200))
                }
            }

            watch.step = "chatmode"
            await chatMode(r, store: store)
            watch.step = "chat"
            let chat = await chatStep(r, store: store, out: out)
            watch.step = "drafts"
            if let chat { await draftsStep(r, store: store, sid: chat) } else { r.line("FAIL drafts no chat from the chat step") }
            watch.step = "search"
            if let chat { await searchStep(r, store: store, sid: chat) } else { r.line("FAIL search no chat from the chat step") }
            watch.step = "projects"
            await projectsStep(r, store: store)
            watch.step = "mentions"
            let code = await mentionsStep(r, store: store, exclude: chat)
            watch.step = "palette-state"
            await paletteState(r, store: store)
            watch.step = "mode"
            await modeStep(r, store: store, code: code, chat: chat, out: out)
            watch.step = "cleanup"
            if let chat {
                store.closeCurrent()
                store.lastError = nil
                await store.archive(chat)
                await store.refresh()
                let ok = store.archived.contains(chat)
                r.line("\(ok ? "PASS" : "FAIL") cleanup archived=\(ok) session=\(chat)\(store.lastError.map { " error=" + clip($0) } ?? "")")
            } else {
                r.line("FAIL cleanup no chat to archive")
            }
            try? await Task.sleep(for: .milliseconds(400))
            watch.task?.cancel()
            if store.auth.state != .signedIn, watch.lostAt.last != watch.step { watch.lostAt.append(watch.step) }
            let lost = !watch.lostAt.isEmpty
            r.line("signedOutDuringRun \(lost)\(lost ? " at=" + watch.lostAt.joined(separator: ",") : "")")
            r.line("done \(Date())")
        }
    }

    // MARK: 1. Chat mode

    @MainActor private static func chatMode(_ r: MacE2E.Report, store: HarnessStore) async {
        await ChatModeAvailability.shared.check(store)
        let offered = ChatModeAvailability.shared.offered
        r.line("\(offered ? "PASS" : "FAIL") chatmode offered=\(offered)")
    }

    // MARK: 2. A chat that answers PONG

    @MainActor private static func chatStep(_ r: MacE2E.Report, store: HarnessStore, out: String) async -> String? {
        let sid: String
        do {
            sid = try await store.createChat()
        } catch {
            r.line("FAIL chat create \(describe(error))")
            return nil
        }
        r.line("chat session \(sid)")
        await store.refresh()
        store.open(sid)
        d.set(MacMode.chat.rawValue, forKey: MacMode.key)
        guard let c = store.current, c.sessionId == sid else {
            r.line("FAIL chat no controller after open")
            return sid
        }
        // The preset: the session list's, else the controller's status (it can come a little later).
        var preset = store.sessions[sid]?.agentPreset ?? c.status.agentPreset
        for _ in 0..<20 where preset == nil {
            try? await Task.sleep(for: .milliseconds(500))
            preset = c.status.agentPreset ?? store.sessions[sid]?.agentPreset
        }
        r.line("\(preset == ChatMode.preset ? "PASS" : "FAIL") chat-preset agentPreset=\(preset ?? "nil")")

        let sent = await c.send("Reply with exactly the word PONG and nothing else.", attachments: [])
        if !sent || c.sendError != nil { r.line("FAIL chat-send sent=\(sent) error=\(clip(c.sendError ?? ""))") }
        try? await Task.sleep(for: .seconds(3))
        var waited = 3
        while c.isRunning && waited < 180 {
            try? await Task.sleep(for: .seconds(1))
            waited += 1
        }
        try? await Task.sleep(for: .seconds(1))
        let answer = lastAssistantText(c)
        let ok = answer?.uppercased().contains("PONG") ?? false
        r.line("\(ok ? "PASS" : "FAIL") chat-reply running=\(c.isRunning) waited=\(waited)s answer=\(clip(answer ?? "nil"))")
        if let w = mainWindow { MacSnapshot.save(w, to: out + ".chat.png"); r.line("snapshot \(out).chat.png") }
        else { r.line("FAIL chat-snapshot no window") }
        return sid
    }

    /// The last assistant text of the transcript (the live reply when one is still streaming).
    @MainActor private static func lastAssistantText(_ c: SessionController) -> String? {
        if let live = c.transcript.live, !live.text.isEmpty { return live.text }
        for item in c.transcript.items.reversed() {
            if case .text(_, let markdown) = item { return markdown }
        }
        return nil
    }

    // MARK: 3. Drafts

    @MainActor private static func draftsStep(_ r: MacE2E.Report, store: HarnessStore, sid: String) async {
        let rpc = store.rpc
        let token = "e2e draft " + UUID().uuidString.lowercased()
        // POST, then GET it back.
        do {
            let v = try await rpc.http("POST", "api/workbench/draft",
                                       json: ["sessionId": .string(sid), "text": .string(token)],
                                       headers: ["x-harness": "1"])
            let echoed = v["text"]?.string
            r.line("\(echoed == token ? "PASS" : "FAIL") drafts-post echoed=\(echoed == token)")
        } catch {
            r.line("FAIL drafts-post \(describe(error))")
        }
        do {
            let v = try await rpc.http("GET", "api/workbench/draft", query: ["sessionId": sid])
            let there = Drafts.serverText(v)
            r.line("\(there == token ? "PASS" : "FAIL") drafts-get same=\(there == token) got=\(clip(there ?? "nil"))")
        } catch {
            r.line("FAIL drafts-get \(describe(error))")
        }
        // A fresh DraftSync with an empty composer adopts it.
        let sync = DraftSync(sessionId: sid, rpc: rpc)
        var applied: String? = nil
        await sync.open(local: "") { text in applied = text }
        r.line("\(applied == token ? "PASS" : "FAIL") drafts-adopt applied=\(clip(applied ?? "nil")) note=\(clip(sync.note ?? "nil"))")
        // Clear it.
        do {
            try await rpc.http("POST", "api/workbench/draft",
                               json: ["sessionId": .string(sid), "text": ""], headers: ["x-harness": "1"])
            let v = try await rpc.http("GET", "api/workbench/draft", query: ["sessionId": sid])
            let there = Drafts.serverText(v)
            let empty = there == nil || there == ""
            r.line("\(empty ? "PASS" : "FAIL") drafts-clear got=\(there.map { clip($0) } ?? "null")")
        } catch {
            r.line("FAIL drafts-clear \(describe(error))")
        }
        // Too long: 413 (or the "stays on this device" message), and not stored.
        let long = String(repeating: "x", count: 20001)
        do {
            try await rpc.http("POST", "api/workbench/draft",
                               json: ["sessionId": .string(sid), "text": .string(long)], headers: ["x-harness": "1"])
            r.line("FAIL drafts-413 accepted a 20001-character draft")
        } catch HarnessError.remote(let code, let message) where code == "http-413" || message.contains("stays on this device") {
            r.line("PASS drafts-413 code=\(code) message=\(clip(message))")
        } catch {
            r.line("FAIL drafts-413 \(describe(error))")
        }
        do {
            let v = try await rpc.http("GET", "api/workbench/draft", query: ["sessionId": sid])
            let there = Drafts.serverText(v)
            let stored = there?.count ?? 0
            r.line("\(stored < 20001 ? "PASS" : "FAIL") drafts-413-not-stored length=\(stored)")
        } catch {
            r.line("FAIL drafts-413-not-stored \(describe(error))")
        }
    }

    // MARK: 4. Search

    @MainActor private static func searchStep(_ r: MacE2E.Report, store: HarnessStore, sid: String) async {
        var inSessions = false, inWorkbench = false
        var sessionCount = 0, workbenchCount = -1
        var notes: [String] = []
        let start = Date()
        while Date().timeIntervalSince(start) < 30 {
            do {
                let hits = try await store.search("PONG")
                sessionCount = hits.count
                if hits.contains(where: { $0.id == sid }) { inSessions = true }
            } catch { notes.append("session/search " + describe(error)) }
            do {
                let v = try await store.rpc.http("GET", "api/workbench/search", query: ["q": "PONG"])
                if let hits = WorkbenchHit.parse(v) {
                    workbenchCount = hits.count
                    if hits.contains(where: { $0.sessionId == sid }) { inWorkbench = true }
                } else { notes.append("workbench: no results list") }
            } catch { notes.append("workbench " + describe(error)) }
            if inSessions || inWorkbench { break }
            try? await Task.sleep(for: .seconds(3))
        }
        let found = inSessions || inWorkbench
        let seconds = Int(Date().timeIntervalSince(start))
        let last = notes.suffix(2).joined(separator: "; ")
        r.line("\(found ? "PASS" : "FAIL") search session/search=\(inSessions) (\(sessionCount) hits) workbench=\(inWorkbench) (\(workbenchCount) hits) after=\(seconds)s\(last.isEmpty ? "" : " notes=" + clip(last))")
    }

    // MARK: 5. Projects

    @MainActor private static func projectsStep(_ r: MacE2E.Report, store: HarnessStore) async {
        do {
            let projects = try await Projects.list(store.rpc)
            r.line("PASS projects-list count=\(projects.count)")
        } catch {
            r.line("FAIL projects-list \(describe(error))")
        }
        let files: [ProjectFile]
        do {
            files = try await Projects.files(store.rpc)
            r.line("PASS projects-files count=\(files.count) downloadable=\(files.filter { $0.downloadPath != nil }.count)")
        } catch {
            r.line("FAIL projects-files \(describe(error))")
            return
        }
        guard let f = files.first(where: { $0.downloadPath != nil }) else {
            r.line("PASS projects-download skipped (no file with a download path)")
            return
        }
        store.lastError = nil
        guard let url = await ArtifactOpener.open(f, store: store) else {
            r.line("FAIL projects-download id=\(f.id) error=\(clip(store.lastError ?? "nil"))")
            return
        }
        let bytes = (try? Data(contentsOf: url))?.count ?? 0
        r.line("\(bytes > 0 ? "PASS" : "FAIL") projects-download id=\(f.id) bytes=\(bytes)")
        try? FileManager.default.removeItem(at: url)
    }

    // MARK: 6. @ mentions

    /// Returns the code session it used, for the mode step.
    @MainActor private static func mentionsStep(_ r: MacE2E.Report, store: HarnessStore, exclude: String?) async -> String? {
        let candidates = store.sessions.values
            .filter { s in
                s.id != exclude && store.kind(of: s) == .code && !s.isChild && !s.blank
                    && !store.archived.contains(s.id) && !(store.workspace(for: s.id)?.path ?? "").isEmpty
            }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
        guard let latest = candidates.first else {
            r.line("FAIL mentions no code session with a workspace (sessions=\(store.sessions.count))")
            return nil
        }
        // A workspace can be empty (a scratch folder): try the next few before failing.
        var tried: [String] = []
        for s in candidates.prefix(5) {
            guard let root = store.workspace(for: s.id)?.path else { continue }
            let (files, partial) = await MentionSource.walk(store.rpc, scope: s.id, root: root)
            // partial: a listing failed (not just an empty folder).
            tried.append("\(s.id)=\(files.count)\(partial ? "(listing failed)" : "") root=\((root as NSString).lastPathComponent)")
            if !files.isEmpty {
                let first = Mentions.rank(files, query: "readme").first
                r.line("PASS mentions session=\(s.id) files=\(files.count) readme=\(first ?? "nil") tried=\(tried.count)")
                return s.id
            }
        }
        r.line("FAIL mentions no files in the latest code workspaces: \(tried.joined(separator: " "))")
        return latest.id
    }

    // MARK: 7. The palette's sources

    @MainActor private static func paletteState(_ r: MacE2E.Report, store: HarnessStore) async {
        let rpc = store.rpc
        // Through the palette's own fetchers (nil on any error)...
        let attention = await PaletteFetch.attention(rpc)
        let missions = await PaletteFetch.missions(rpc)
        let knowledge = await PaletteFetch.knowledge(rpc, "test")
        r.line("palette-fetchers attention=\(attention.map { "\($0.count)" } ?? "nil") missions=\(missions.map { "\($0.count)" } ?? "nil") knowledge=\(knowledge.map { "\($0.count)" } ?? "nil")")
        // ...then each route again to say how it answered.
        await probe(r, name: "palette-workbench-state", rpc: rpc, path: "api/workbench/state", query: [:]) { v in
            v["attention"]?.array != nil ? "attention=\(AttentionRow.parse(v).count)" : nil
        }
        await probe(r, name: "palette-missions-state", rpc: rpc, path: "api/missions/state", query: [:]) { v in
            v["missions"]?.array != nil ? "missions=\(MissionRow.parse(v).count)" : nil
        }
        await probe(r, name: "palette-knowledge-search", rpc: rpc, path: "api/project-memory/search", query: ["q": "test"]) { v in
            KnowledgeHit.parse(v).map { "results=\($0.count)" }
        }
    }

    /// PASS when the route answers what its parser reads, or a clean 404/403 with a JSON error.
    @MainActor private static func probe(_ r: MacE2E.Report, name: String, rpc: RPCClient, path: String,
                                         query: [String: String], parse: (JSONValue) -> String?) async {
        do {
            let v = try await rpc.http("GET", path, query: query)
            if let detail = parse(v) {
                r.line("PASS \(name) parsed \(detail)")
            } else {
                r.line("FAIL \(name) answered without the expected list keys=\(v.object.map { Array($0.keys).sorted().joined(separator: ",") } ?? "not an object")")
            }
        } catch HarnessError.remote(let code, let message) where code == "http-404" || code == "http-403" {
            r.line("PASS \(name) clean \(code.replacingOccurrences(of: "http-", with: "")) \(clip(message))")
        } catch {
            r.line("FAIL \(name) \(describe(error))")
        }
    }

    // MARK: 8. The Chat / Code switch follows the open session

    @MainActor private static func modeStep(_ r: MacE2E.Report, store: HarnessStore, code: String?, chat: String?, out: String) async {
        guard let code else { r.line("FAIL mode no code session from the mentions step"); return }
        let before = d.string(forKey: MacMode.key) ?? "nil"
        store.open(code)
        try? await Task.sleep(for: .seconds(2))
        var mode = d.string(forKey: MacMode.key) ?? "nil"
        // The preset can arrive with session/control a little later.
        for _ in 0..<6 where mode != MacMode.code.rawValue {
            try? await Task.sleep(for: .milliseconds(500))
            mode = d.string(forKey: MacMode.key) ?? "nil"
        }
        let preset = store.current?.status.agentPreset ?? store.sessions[code]?.agentPreset
        r.line("\(mode == MacMode.code.rawValue ? "PASS" : "FAIL") mode-code before=\(before) after=\(mode) session=\(code) agentPreset=\(preset ?? "nil")")
        if let w = mainWindow { MacSnapshot.save(w, to: out + ".code.png"); r.line("snapshot \(out).code.png") }
        else { r.line("FAIL mode-snapshot no window") }
        guard let chat else { r.line("FAIL mode-chat no chat to reopen"); return }
        store.open(chat)
        try? await Task.sleep(for: .seconds(2))
        var back = d.string(forKey: MacMode.key) ?? "nil"
        for _ in 0..<6 where back != MacMode.chat.rawValue {
            try? await Task.sleep(for: .milliseconds(500))
            back = d.string(forKey: MacMode.key) ?? "nil"
        }
        r.line("\(back == MacMode.chat.rawValue ? "PASS" : "FAIL") mode-chat after=\(back)")
    }

    // MARK: Helpers

    @MainActor private static var mainWindow: NSWindow? {
        NSApp.windows.first { $0.isVisible && $0.title != "Settings" && $0.frame.width > 500 && !$0.isSheet }
    }

    /// One line, at most 160 characters.
    private static func clip(_ s: String) -> String {
        let one = s.split(whereSeparator: { $0.isNewline }).joined(separator: " ")
        return one.count > 160 ? String(one.prefix(160)) + "..." : one
    }

    /// An error without anything secret: its code and message.
    private static func describe(_ error: Error) -> String {
        guard let h = error as? HarnessError else { return clip(error.localizedDescription) }
        switch h {
        case .remote(let code, let message): return "remote \(code) \(clip(message))"
        case .unauthorized: return "unauthorized (401 without JSON: sign-out)"
        case .accessExpired: return "accessExpired (403/redirect without JSON: sign-out)"
        case .harnessSignedOut: return "harnessSignedOut"
        case .offline: return "offline"
        default: return clip(h.localizedDescription)
        }
    }
}
#endif
