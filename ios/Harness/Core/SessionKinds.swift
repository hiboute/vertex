import Foundation

/// Chat or code: the Chat tab's conversations and the Code tab's sessions.
enum SessionKind { case chat, code }

enum ChatMode { static let preset = "chat" }

/// When each session was last on screen here, for the drawer's unread dots.
enum SeenSessions {
    private static let key = "seenSessions"

    static func mark(_ sessionId: String, at date: Date = .now) {
        var all = UserDefaults.standard.dictionary(forKey: key) as? [String: Double] ?? [:]
        all[sessionId] = date.timeIntervalSince1970
        // Keep the newest 500.
        if all.count > 500 {
            for (k, _) in all.sorted(by: { $0.value < $1.value }).prefix(all.count - 500) { all[k] = nil }
        }
        UserDefaults.standard.set(all, forKey: key)
    }

    static func seenAt(_ sessionId: String) -> Date? {
        (UserDefaults.standard.dictionary(forKey: key) as? [String: Double])?[sessionId].map(Date.init(timeIntervalSince1970:))
    }
}

extension HarnessStore {
    /// A chat is a session with the "chat" agent preset, wherever it lives (plugins/chat).
    func kind(of s: SessionSummary) -> SessionKind { s.agentPreset == ChatMode.preset ? .chat : .code }

    /// Starts a chat: in `workspaceId` (a project's folder), or in the Chats space.
    /// A harness without the chat plugin gets a plain session in the default workspace.
    func createChat(in workspaceId: String? = nil) async throws -> String {
        // The `chat` preset comes with the chat plugin: without it, a plain session in the project's folder.
        if let workspaceId {
            return try await createSession(in: workspaceId, agentPreset: FeatureAvailability.shared.offers(.chatMode) ? ChatMode.preset : nil)
        }
        // Known without the chat plugin (FeatureAvailability): a plain session, nothing asked.
        if FeatureAvailability.shared.offers(.chatMode) {
            do {
                let v = try await rpc.http("POST", "api/chat-mode/space", json: .object([:]), headers: ["x-harness": "1"])
                if let w = v["workspaceId"]?.string {
                    await refresh()
                    return try await createSession(in: w, agentPreset: ChatMode.preset)
                }
            } catch HarnessError.remote(let code, let message) where code == "http-404" || code == "http-403" {
                // No chat-mode plugin (404) or Chat mode turned off by an admin (403): a plain session.
                FeatureAvailability.shared.note(HarnessError.remote(code: code, message: message), for: .chatMode)
            }
        }
        // No workspace yet (a new harness): one in the server's home folder.
        return try await createSession(in: try await plainWorkspaceId())
    }

    /// Something happened since it was last open here. Sessions never opened on
    /// this phone have no dot, so a fresh install is not a wall of dots.
    func hasUnread(_ s: SessionSummary) -> Bool {
        guard current?.sessionId != s.id, let seen = SeenSessions.seenAt(s.id), let updated = s.updatedAt else { return false }
        return updated.timeIntervalSince(seen) > 5
    }

    /// Recent conversations for the drawer, newest first, pinned and archived left out.
    func recentSessions(limit: Int = 12) -> [SessionSummary] {
        sessions.values
            .filter { !$0.blank && !$0.isChild && !archived.contains($0.id) && !pinned.contains($0.id) }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
            .prefix(limit).map { $0 }
    }
}
