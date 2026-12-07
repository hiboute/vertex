import Foundation

// MARK: - Where a new session runs, and what it starts from (the Mac's new-session screen)

/// A place a new session can run, as the Mac's environment card lists it:
/// Cloud Default (the server workspace), Sandboxed (a container of its own),
/// a Mac running Vertex, or a saved environment (server folders, repositories,
/// SSH, a Coder dev box).
enum MacPlace: Equatable, Hashable {
    case cloudDefault
    case sandboxed
    case mac(deviceId: String)
    case environment(id: String)

    /// The key kept in the recent places list.
    var key: String {
        switch self {
        case .cloudDefault: "default"
        case .sandboxed: "sandboxed"
        case .mac(let id): "mac:" + id
        case .environment(let id): "env:" + id
        }
    }

    init?(key: String) {
        if key == "default" { self = .cloudDefault }
        else if key == "sandboxed" { self = .sandboxed }
        else if key.hasPrefix("mac:"), key.count > 4 { self = .mac(deviceId: String(key.dropFirst(4))) }
        else if key.hasPrefix("env:"), key.count > 4 { self = .environment(id: String(key.dropFirst(4))) }
        else { return nil }
    }
}

enum MacPlaces {
    /// The recent places, newest first, kept on this Mac.
    static let recentKey = "mac.places.recent"
    /// Folder or Git, as last picked.
    static let modeKey = "mac.source.mode"
    static let recentLimit = 8

    /// `picked` moved to the front of `stored`, once, at most `recentLimit` long.
    static func remember(_ picked: MacPlace, in stored: [String]) -> [String] {
        Array(([picked.key] + stored.filter { $0 != picked.key }).prefix(recentLimit))
    }

    /// The card's lines: "Cloud, Default" always first, then the recent places
    /// that still exist (`exists`), newest first, then the selected one when it
    /// is not among them, `limit` lines at most.
    static func cardPlaces(recent: [String], selected: MacPlace, limit: Int = 4,
                           exists: (MacPlace) -> Bool) -> [MacPlace] {
        var out: [MacPlace] = [.cloudDefault]
        for key in recent {
            guard out.count < limit, let p = MacPlace(key: key), !out.contains(p), exists(p) else { continue }
            out.append(p)
        }
        if !out.contains(selected) {
            if out.count >= limit { out.removeLast() }
            out.append(selected)
        }
        return out
    }

    /// The modes a place offers: a sandbox is git only (nothing persists there);
    /// otherwise what the harness says for the environment (`modes`), Folder and
    /// Git for Cloud Default and a Mac.
    static func modes(for place: MacPlace, environmentModes: [SessionSourceMode]?) -> [SessionSourceMode] {
        if place == .sandboxed { return [.git] }
        return environmentModes ?? [.folder, .git]
    }

    /// The mode in effect: the preferred one when the place offers it, else
    /// the first the place offers (Git when it says nothing).
    static func effectiveMode(preferred: SessionSourceMode, available: [SessionSourceMode]) -> SessionSourceMode {
        available.contains(preferred) ? preferred : (available.first ?? .git)
    }

    /// The tag on an environment row: "Folder · Git", "Git" or "Folder".
    static func tag(_ modes: [SessionSourceMode]) -> String {
        var parts: [String] = []
        if modes.contains(.folder) { parts.append("Folder") }
        if modes.contains(.git) { parts.append("Git") }
        return parts.joined(separator: " \u{00B7} ")
    }
}

/// Text helpers for the source and branch chips.
enum MacSourceText {
    /// "owner/name" from what is typed or pasted: owner/name, a github.com URL
    /// (https, with or without .git, a tree/... tail), or git@github.com:owner/name.git.
    static func repo(from typed: String) -> String? {
        var t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !t.contains(" ") else { return nil }
        if t.hasPrefix("git@github.com:") { t = String(t.dropFirst("git@github.com:".count)) }
        else if let r = t.range(of: "github.com/") { t = String(t[r.upperBound...]) }
        else if t.contains("://") || t.contains(":") { return nil }
        let parts = t.split(separator: "/", omittingEmptySubsequences: true).prefix(2).map(String.init)
        guard parts.count == 2 else { return nil }
        var name = parts[1]
        if name.hasSuffix(".git") { name = String(name.dropLast(4)) }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        guard !parts[0].isEmpty, !name.isEmpty,
              parts[0].unicodeScalars.allSatisfy(allowed.contains), name.unicodeScalars.allSatisfy(allowed.contains)
        else { return nil }
        return parts[0] + "/" + name
    }

    /// The repository's short name, for the chip ("vertex-harness").
    static func shortName(_ repo: String) -> String {
        String(repo.split(separator: "/").last ?? Substring(repo))
    }

    /// "2 h ago", "yesterday", "3 days ago".
    static func relative(_ date: Date?, now: Date = Date()) -> String? {
        guard let date else { return nil }
        let s = max(0, now.timeIntervalSince(date))
        if s < 60 { return "just now" }
        if s < 3600 { return "\(Int(s / 60)) min ago" }
        if s < 86_400 { return "\(Int(s / 3600)) h ago" }
        if s < 2 * 86_400 { return "yesterday" }
        if s < 30 * 86_400 { return "\(Int(s / 86_400)) days ago" }
        return date.formatted(date: .abbreviated, time: .omitted)
    }

    /// The branch row's grey line: "default branch", or "1 h ago · PR #246", "3 days ago · merged".
    static func branchSubtitle(_ b: RepoBranch, isDefault: Bool, now: Date = Date()) -> String? {
        if isDefault { return "default branch" }
        var parts: [String] = []
        if let r = relative(b.at, now: now) { parts.append(r) }
        if b.prState == "merged" { parts.append("merged") }
        else if let n = b.prNumber { parts.append("PR #\(n)") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }

    /// The branches with the default one first, the rest in the harness's order.
    static func ordered(_ branches: [RepoBranch], defaultBranch: String?) -> [RepoBranch] {
        guard let d = defaultBranch, let i = branches.firstIndex(where: { $0.name == d }) else { return branches }
        var out = branches
        let first = out.remove(at: i)
        return [first] + out
    }

    /// The hint under "Work on a new branch".
    static func newBranchHint(base: String) -> String { "vertex/<session title>, made from \(base)" }
}
