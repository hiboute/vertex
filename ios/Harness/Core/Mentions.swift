import Foundation
import Observation

/// @ mentions of workspace files in the composer, as the dsh web composer
/// writes them: the path relative to the workspace root after an `@`, then a
/// space (`@src/app.ts `). dsh's system prompt reads them as "Tokens prefixed
/// with @ are paths the user explicitly referenced ... @\"...\" quotes a path
/// containing spaces", so the prompt is sent as plain text.
enum Mentions {
    /// The text after an `@` that ends the composer, when that `@` starts the
    /// text or follows a space: what the person is looking for. Nil when the
    /// text does not end with a mention being typed.
    static func query(in text: String) -> String? {
        guard let at = text.lastIndex(of: "@") else { return nil }
        let after = text[text.index(after: at)...]
        if after.contains(where: { $0.isWhitespace }) || after.hasPrefix("\"") { return nil }
        if at != text.startIndex, !text[text.index(before: at)].isWhitespace { return nil }
        return String(after)
    }

    /// The token for one path: quoted when it holds a space. dsh's syntax has
    /// no escape inside the quotes, so a path that itself holds a `"` cannot
    /// be written exactly; it is left as is (unsupported).
    static func token(_ path: String) -> String {
        path.contains(where: { $0.isWhitespace }) ? "@\"" + path + "\"" : "@" + path
    }

    /// Replace the `@query` that ends `text` with the picked path and a space.
    static func insert(_ path: String, into text: String) -> String {
        guard query(in: text) != nil, let at = text.lastIndex(of: "@") else { return text }
        return String(text[..<at]) + token(path) + " "
    }

    /// The files that match `query`, best first, at most `limit`: the file
    /// name equal to the query, then starting with it, then containing it,
    /// then the path containing it, then the query's letters in order in the
    /// path. Ties go to the shorter path, then alphabetical order.
    static func rank(_ files: [String], query: String, limit: Int = 8) -> [String] {
        let q = query.lowercased()
        var scored: [(score: Int, path: String)] = []
        for f in files {
            if let s = score(f, q) { scored.append((score: s, path: f)) }
        }
        scored.sort { a, b in
            if a.score != b.score { return a.score < b.score }
            if a.path.count != b.path.count { return a.path.count < b.path.count }
            return a.path < b.path
        }
        return scored.prefix(limit).map { $0.path }
    }

    /// Lower is better; nil when the path does not match. `q` is lowercased.
    static func score(_ path: String, _ q: String) -> Int? {
        if q.isEmpty { return 0 }
        let p = path.lowercased()
        let name = (p as NSString).lastPathComponent
        if name == q { return 0 }
        if name.hasPrefix(q) { return 1 }
        if name.contains(q) { return 2 }
        if p.contains(q) { return 3 }
        // Letters merely in order are too loose: a message ending in "@here" would
        // have Return pick some file instead of sending.
        return nil
    }

    static func isSubsequence(_ q: String, of s: String) -> Bool {
        var it = q.makeIterator()
        var want = it.next()
        for c in s where c == want { want = it.next(); if want == nil { break } }
        return want == nil
    }

    /// Whether the files of a workspace should be listed again: never listed,
    /// listed more than `ttl` ago, or listed in part (a folder listing failed,
    /// or nothing came) at least `retryAfter` ago.
    static func shouldWalk(loadedAt: Date?, complete: Bool, now: Date = Date(),
                           ttl: TimeInterval = 300, retryAfter: TimeInterval = 10) -> Bool {
        guard let loadedAt else { return true }
        let age = now.timeIntervalSince(loadedAt)
        return age > ttl || (!complete && age >= retryAfter)
    }

    /// Folders not worth offering (dependencies, build output, git's own).
    static let skippedFolders: Set<String> = [
        ".git", "node_modules", ".build", "build", "DerivedData", "Pods", "dist", ".next",
        "__pycache__", ".venv", "venv", "target", ".cache", ".gradle", ".idea", ".turbo",
    ]
}

/// The files of one workspace, for @ mentions: listed on the first `@`,
/// through the same `workspaceFiles/list` the Files view uses, and listed
/// again after five minutes, or sooner when a listing came back in part.
/// One per server and root, at most `cacheLimit`, the least recently used go.
@MainActor
@Observable
final class MentionSource {
    /// The latest session asking for this root: the listing goes through it.
    @ObservationIgnored private(set) var scope: String
    let root: String
    private let rpc: RPCClient
    /// Paths relative to the workspace root.
    private(set) var files: [String] = []
    private(set) var loading = false
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var complete = false

    private static var cache: [String: MentionSource] = [:]
    /// Keys, least recently used first.
    private static var order: [String] = []
    static let cacheLimit = 20

    private init(rpc: RPCClient, scope: String, root: String) {
        self.rpc = rpc
        self.scope = scope
        self.root = root
    }

    /// `scope` is the `workspaceFileScopeId` (a session id of the workspace), `root` its absolute path.
    static func shared(rpc: RPCClient, scope: String, root: String) -> MentionSource {
        let key = Config.baseURL.absoluteString + "|" + root
        order.removeAll { $0 == key }
        order.append(key)
        if let s = cache[key] {
            // The session that opened this root may be gone: list through the newest one.
            if s.scope != scope { s.scope = scope }
            return s
        }
        let s = MentionSource(rpc: rpc, scope: scope, root: root)
        cache[key] = s
        while order.count > cacheLimit { cache[order.removeFirst()] = nil }
        return s
    }

    func loadIfNeeded() {
        guard !loading, !root.isEmpty, Mentions.shouldWalk(loadedAt: loadedAt, complete: complete) else { return }
        #if DEBUG
        // The offline demo has no host to list: its workspace's files are fixed.
        if Demo.isOn { files = Demo.workspaceFiles; loadedAt = Date(); complete = true; return }
        #endif
        loading = true
        let scope = scope
        Task {
            let (found, partial) = await Self.walk(rpc, scope: scope, root: root)
            // A listing that came back in part keeps what it found; an empty one keeps what was there.
            if !found.isEmpty || !partial { self.files = found }
            self.loading = false
            self.loadedAt = Date()
            // Nothing came, or a folder failed (offline, a scope that is gone): try again at a next @.
            self.complete = !partial && !found.isEmpty
        }
    }

    /// Breadth first from the root, eight folders at a time, so the files near
    /// the root come in even when a large tree is cut short. `partial` is true
    /// when a folder listing failed.
    static func walk(_ rpc: RPCClient, scope: String, root: String,
                     maxFiles: Int = 5000, maxFolders: Int = 400) async -> (files: [String], partial: Bool) {
        var out: [String] = []
        var queue: [String] = [root]
        var folders = 0
        var partial = false
        while !queue.isEmpty, out.count < maxFiles, folders < maxFolders {
            let batch = Array(queue.prefix(8))
            queue.removeFirst(batch.count)
            folders += batch.count
            let listings = await withTaskGroup(of: [FileEntry]?.self) { group -> [[FileEntry]?] in
                for dir in batch {
                    group.addTask {
                        let args: JSONValue = ["workspaceFileScopeId": .string(scope), "path": .string(dir)]
                        guard let v = try? await rpc.call("workspaceFiles/list", args) else { return nil }
                        return FileEntry.parseListing(v, parent: dir).entries
                    }
                }
                var all: [[FileEntry]?] = []
                for await l in group { all.append(l) }
                return all
            }
            for listing in listings {
                guard let entries = listing else { partial = true; continue }
                for e in entries {
                    switch e.kind {
                    case .directory: if !Mentions.skippedFolders.contains(e.name) { queue.append(e.path) }
                    case .file: out.append(FilePaths.display(e.path, root: root))
                    case .other: break
                    }
                }
            }
        }
        return (Array(out.prefix(maxFiles)), partial)
    }
}
