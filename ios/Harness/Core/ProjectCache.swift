import Foundation
import Observation

/// A completed read stays visible while the next one runs. Concurrent consumers
/// (sidebar, list, inspector, prefetch) wait on the same request.
@MainActor @Observable
final class ProjectRead<Value> {
    private(set) var value: Value?
    @ObservationIgnored private var fetchedAt: Date?
    @ObservationIgnored private var pending: Task<Void, Error>?
    private let lifetime: TimeInterval
    private let now: () -> Date

    init(seconds: TimeInterval, now: @escaping () -> Date = Date.init) {
        lifetime = seconds
        self.now = now
    }

    var isFresh: Bool {
        guard let fetchedAt else { return false }
        return (0..<lifetime).contains(now().timeIntervalSince(fetchedAt))
    }

    func load(force: Bool = false, fetch: @escaping @MainActor () async throws -> Value,
              onSuccess: @escaping @MainActor (Value) -> Void = { _ in }) async throws {
        if let pending { return try await pending.value }
        if !force && isFresh { return }
        // A cancelled SwiftUI task must not cancel another screen's read.
        let task = Task { @MainActor in
            defer { if !Task.isCancelled { self.pending = nil } }
            try Task.checkCancellation()
            let result: Value
            do { result = try await fetch() }
            catch {
                try Task.checkCancellation()
                throw error
            }
            // An edit, deletion or change of account supersedes even a fetch
            // whose transport ignored cancellation.
            try Task.checkCancellation()
            value = result
            fetchedAt = now()
            onSuccess(result)
        }
        pending = task
        try await task.value
    }

    func invalidate(keeping snapshot: Value? = nil) {
        pending?.cancel()
        pending = nil
        fetchedAt = nil
        value = snapshot
    }
}

/// Only list presentation is restored across launches. Full records must come
/// from the current server before opening a project or making an edit.
struct ProjectListSnapshot: Codable {
    let scope: String
    let saved: Date
    let rows: [HarnessProject]
    let recent: [String]

    init(scope: String, rows: [HarnessProject], recent: [String], saved: Date = Date()) {
        self.scope = scope
        self.saved = saved
        self.recent = recent
        self.rows = rows.map { project in
            var row = project
            row.instructions = ""
            row.root = ""
            row.workspaceId = nil
            row.sessionIds = []
            row.environmentId = nil
            row.repo = ""
            return row
        }
    }
}

/// One account at a time, in the OS-purgeable cache directory. Serialize
/// writes and erasure so an older write cannot outlive sign-out.
struct ProjectListDisk {
    private static let queue = DispatchQueue(label: "Vertex.ProjectList", qos: .utility)
    let url: URL

    init(url: URL = URL.cachesDirectory
        .appending(path: Bundle.main.bundleIdentifier ?? "dev.vertex.harness")
        .appending(path: "projects-v1.json")) {
        self.url = url
    }

    func read(scope: String) async -> ProjectListSnapshot? {
        await withCheckedContinuation { continuation in
            Self.queue.async {
                guard let data = try? Data(contentsOf: url),
                      let snapshot = try? JSONDecoder().decode(ProjectListSnapshot.self, from: data),
                      snapshot.scope == scope, (0..<86400).contains(-snapshot.saved.timeIntervalSinceNow)
                else { return continuation.resume(returning: nil) }
                continuation.resume(returning: snapshot)
            }
        }
    }

    func write(_ snapshot: ProjectListSnapshot?) {
        Self.queue.async {
            guard let snapshot else { try? FileManager.default.removeItem(at: url); return }
            do {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                let data = try JSONEncoder().encode(snapshot)
                #if os(iOS)
                try data.write(to: url, options: [.atomic, .completeFileProtection])
                #else
                try data.write(to: url, options: .atomic)
                #endif
            } catch {
                // A failed replacement (including an out-of-space error) must
                // not restore a previously deleted project on the next launch.
                try? FileManager.default.removeItem(at: url)
            }
        }
    }
}

struct ProjectOverview {
    let sessions: [ProjectSessionRow]
    let linkedIds: [String]
    let memories: Int?
    let review: Int?

    init(_ response: JSONValue) {
        let chats = response["chats"]?.array ?? []
        sessions = chats.compactMap(ProjectSessionRow.init)
        linkedIds = chats.compactMap { $0["linked"]?.bool == true ? $0["id"]?.string : nil }
        memories = response["counts"]?["memories"]?.int
        review = response["counts"]?["review"]?.int
    }
}

/// File metadata, project overview and thread summaries live in memory only.
/// Live chat controllers are always opened against the server.
@MainActor
final class ProjectContent {
    let id: String
    let overview = ProjectRead<ProjectOverview>(seconds: 15)
    let files = ProjectRead<[ProjectFile]>(seconds: 15)
    let threads = ProjectRead<ProjectThreadsPage>(seconds: 15)

    init(id: String) { self.id = id }

    func loadOverview(_ rpc: RPCClient, force: Bool = false) async {
        try? await overview.load(force: force) { [id] in
            #if DEBUG
            if Demo.isOn {
                return ProjectOverview(["chats": [["id": "demo-chat", "title": "Plan the Steel cookie sync"]]])
            }
            #endif
            let response = try await rpc.http("GET", "api/project-memory/overview", query: ["projectId": id])
            guard response["chats"]?.array != nil else { throw HarnessError.badResponse("project overview") }
            return ProjectOverview(response)
        }
    }

    func loadFiles(_ rpc: RPCClient, force: Bool = false) async {
        try? await files.load(force: force) { [id] in try await Projects.files(rpc, projectId: id) }
    }

    func loadThreads(_ rpc: RPCClient, force: Bool = false) async throws {
        try await threads.load(force: force) { [id] in
            try await ProjectThreads.project(rpc, projectId: id)
        }
    }

    func load(_ rpc: RPCClient, force: Bool = false) async {
        async let info: Void = loadOverview(rpc, force: force)
        async let documents: Void = loadFiles(rpc, force: force)
        _ = await (info, documents)
    }

    func markStale() {
        overview.invalidate(keeping: overview.value)
        files.invalidate(keeping: files.value)
        threads.invalidate(keeping: threads.value)
    }

    func invalidate() {
        overview.invalidate()
        files.invalidate()
        threads.invalidate()
    }
}
