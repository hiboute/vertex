import Foundation

/// One `workspaceFiles/list` entry, with its full path resolved.
struct FileEntry: Identifiable, Hashable {
    enum Kind: String { case file, directory, other }
    var name: String
    var path: String
    var kind: Kind
    var size: Int?
    var id: String { path }

    var isImage: Bool { FileKinds.isImage(name) }

    /// `{path, entries:[{name,type,size}], truncated}`; directories first, then by name.
    static func parseListing(_ v: JSONValue, parent: String) -> (entries: [FileEntry], truncated: Bool) {
        // The host may echo an empty path; keep the one that was asked for.
        let base = (v["path"]?.string).flatMap { $0.isEmpty ? nil : $0 } ?? parent
        let entries = (v["entries"]?.array ?? []).compactMap { e -> FileEntry? in
            guard let n = e["name"]?.string else { return nil }
            return FileEntry(name: n, path: FilePaths.join(base, n),
                             kind: Kind(rawValue: e["type"]?.string ?? "") ?? .other, size: e["size"]?.int)
        }
        .sorted { a, b in
            if (a.kind == .directory) != (b.kind == .directory) { return a.kind == .directory }
            return a.name.localizedStandardCompare(b.name) == .orderedAscending
        }
        return (entries, v["truncated"]?.bool ?? false)
    }
}

/// `workspaceFiles/read`: `{absolutePath, version, bytes, offset, text, lines, eof}`.
/// `offset` is a 1-based line number (the host rejects 0).
struct FileText: Equatable {
    var path: String
    var offset: Int
    var text: String
    var lines: Int
    var eof: Bool
    var bytes: Int?

    init(_ v: JSONValue, path: String) {
        self.path = v["absolutePath"]?.string ?? path
        offset = v["offset"]?.int ?? 1
        text = v["text"]?.string ?? ""
        lines = v["lines"]?.int ?? 0
        eof = v["eof"]?.bool ?? true
        bytes = v["bytes"]?.int
    }
}

enum FilePaths {
    /// One file name from a name the server gave: the last component of a
    /// path, with `:` replaced, never `.` or `..` (so it cannot leave its folder).
    static func safeName(_ name: String, fallback: String) -> String {
        let last = name.replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/").last.map(String.init) ?? ""
        let clean = last.replacingOccurrences(of: ":", with: "_")
            .replacingOccurrences(of: "\0", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty || clean == "." || clean == ".." ? fallback : clean
    }

    static func join(_ dir: String, _ name: String) -> String {
        if dir.isEmpty || dir == "." { return name }
        return dir.hasSuffix("/") ? dir + name : dir + "/" + name
    }

    /// Path shown to the user: relative to the workspace root when inside it.
    static func display(_ path: String, root: String?) -> String {
        guard let root, !root.isEmpty, path.hasPrefix(root) else { return path }
        let rest = path.dropFirst(root.count).drop { $0 == "/" }
        return rest.isEmpty ? (root as NSString).lastPathComponent : String(rest)
    }
}

enum FileKinds {
    static let images: Set<String> = ["png", "jpg", "jpeg", "gif", "heic", "webp", "bmp", "tiff", "ico"]
    static func isImage(_ name: String) -> Bool { images.contains((name as NSString).pathExtension.lowercased()) }
}

/// A unified diff built on the device from two texts (an edit's
/// old_string and new_string), with three lines of context per hunk.
struct UnifiedDiff: Equatable {
    struct Line: Equatable, Identifiable {
        enum Kind: Equatable { case context, added, removed, hunk }
        var id: Int
        var kind: Kind
        var text: String
        var oldNumber: Int?
        var newNumber: Int?
    }

    var lines: [Line]
    var added: Int { lines.filter { $0.kind == .added }.count }
    var removed: Int { lines.filter { $0.kind == .removed }.count }

    init(lines: [Line]) { self.lines = lines }

    /// `startLine` is where `old` begins in the file when known, so numbers match the file.
    init(old: String, new: String, context: Int = 3, startLine: Int = 1) {
        let a = old.isEmpty ? [] : old.components(separatedBy: "\n")
        let b = new.isEmpty ? [] : new.components(separatedBy: "\n")
        // Line-level LCS through CollectionDifference, then walk both sides.
        let diff = b.difference(from: a)
        var removedAt = Set<Int>(), insertedAt = Set<Int>()
        for c in diff {
            switch c {
            case .remove(let o, _, _): removedAt.insert(o)
            case .insert(let o, _, _): insertedAt.insert(o)
            }
        }
        var raw: [(Line.Kind, String, Int?, Int?)] = []
        var i = 0, j = 0
        while i < a.count || j < b.count {
            if i < a.count, removedAt.contains(i) {
                raw.append((.removed, a[i], startLine + i, nil)); i += 1
            } else if j < b.count, insertedAt.contains(j) {
                raw.append((.added, b[j], nil, startLine + j)); j += 1
            } else {
                if i < a.count { raw.append((.context, a[i], startLine + i, startLine + j)) }
                i += 1; j += 1
            }
        }
        // Keep `context` lines around changes, with an @@ header per hunk.
        let changed = raw.indices.filter { raw[$0].0 != .context }
        var keep = Set<Int>()
        for c in changed { for k in max(0, c - context)...min(raw.count - 1, c + context) { keep.insert(k) } }
        var out: [Line] = []
        var prev: Int?
        for k in keep.sorted() {
            if prev == nil || k != prev! + 1 {
                let r = raw[k]
                let o = r.2 ?? (raw[k...].first { $0.2 != nil }?.2 ?? startLine)
                let n = r.3 ?? (raw[k...].first { $0.3 != nil }?.3 ?? startLine)
                out.append(Line(id: out.count, kind: .hunk, text: "@@ -\(o) +\(n) @@", oldNumber: nil, newNumber: nil))
            }
            let r = raw[k]
            out.append(Line(id: out.count, kind: r.0, text: r.1, oldNumber: r.2, newNumber: r.3))
            prev = k
        }
        lines = out
    }
}

/// Files this session changed, folded from its edit and write tool calls.
struct FileChange: Identifiable, Equatable {
    var path: String
    var diffs: [UnifiedDiff]
    var wrote: Bool
    var id: String { path }
    var added: Int { diffs.reduce(0) { $0 + $1.added } }
    var removed: Int { diffs.reduce(0) { $0 + $1.removed } }

    static func collect(from tools: [ToolRow]) -> [FileChange] {
        var order: [String] = []
        var map: [String: FileChange] = [:]
        for t in tools where !t.isError {
            guard let path = t.arguments["file_path"]?.string else { continue }
            let diff: UnifiedDiff
            var wrote = false
            switch t.name {
            case "edit":
                diff = UnifiedDiff(old: t.arguments["old_string"]?.string ?? "", new: t.arguments["new_string"]?.string ?? "")
            case "write":
                diff = UnifiedDiff(old: "", new: t.arguments["content"]?.string ?? "")
                wrote = true
            default: continue
            }
            if map[path] == nil { order.append(path); map[path] = FileChange(path: path, diffs: [], wrote: false) }
            map[path]?.diffs.append(diff)
            if wrote { map[path]?.wrote = true }
        }
        return order.reversed().compactMap { map[$0] }
    }
}
