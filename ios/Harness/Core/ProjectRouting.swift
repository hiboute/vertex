import Foundation

/// Where a project's chat or thread opens on the iPhone (his bug 2026-12-07: "if I'm in a thread
/// or chat, clicking project gets me back to the root project page; clicking chat opens the chat
/// mode page, not the coordinator chat of the project"). A session of a project opened from the
/// side menu, the Code tab or a notification goes inside its project's home, whose bar is the
/// project's (Project chat, Threads, Code, Artifacts), never in the app's tabs.
@MainActor
enum ProjectRouting {
    /// Where a session belongs inside its project.
    struct Place: Equatable {
        var projectId: String
        /// nil for the project chat (the coordinator), else the thread to open.
        var threadId: String?
    }

    /// Sessions the person opened outside their project on purpose ("Open outside the project",
    /// the iPad's "Open as a full chat"): they stay in the app's tabs.
    private static var outside: Set<String> = []

    static func keepOutside(_ sessionId: String) { outside.insert(sessionId) }
    static func isKeptOutside(_ sessionId: String) -> Bool { outside.contains(sessionId) }

    /// From the session trees the side menu already read: no round trip.
    static func place(of sessionId: String, in projects: [ProjectThreadTree.Project]) -> Place? {
        for p in projects {
            if p.coordinators.first == sessionId { return Place(projectId: p.projectId, threadId: nil) }
            // A thread, or an earlier project chat: opened over the project as a thread is.
            if p.threads.contains(where: { $0.id == sessionId }) || p.coordinators.dropFirst().contains(sessionId) {
                return Place(projectId: p.projectId, threadId: sessionId)
            }
        }
        return nil
    }

    /// From what the harness says the session is to a project. An earlier project chat (one the
    /// coordinator was restarted from) opens as a thread would, so it is not taken for the current one.
    static func place(of sessionId: String, role: SessionProjectRole?) -> Place? {
        guard let role else { return nil }
        switch role.role {
        case .coordinator:
            let current = role.coordinatorId == nil || role.coordinatorId == sessionId
            return Place(projectId: role.projectId, threadId: current ? nil : sessionId)
        case .thread:
            return Place(projectId: role.projectId, threadId: sessionId)
        }
    }

    /// The trees first, then the harness.
    static func place(of sessionId: String, store: HarnessStore) async -> Place? {
        if isKeptOutside(sessionId) || !FeatureAvailability.shared.offers(.projects) { return nil }
        if let p = place(of: sessionId, in: ProjectThreadTree.shared.projects) { return p }
        return place(of: sessionId, role: await ProjectThreads.role(store.rpc, sessionId: sessionId))
    }
}
