import Foundation

// MARK: - Where a new session's files come from: a folder of the place, or a Git repository

/// A new session is a PLACE (Cloud Default, an environment, optionally sandboxed) and a SOURCE:
/// a folder as it is on that place, or a GitHub repository cloned there at a branch.
enum SessionSourceMode: String {
    case folder, git

    /// "Folder · Git" or "Git": the tag of a place in the environment pickers.
    static func tag(_ modes: [SessionSourceMode]) -> String {
        modes.contains(.folder) ? "Folder · Git" : "Git"
    }

    /// The `modes` array of the environments state; nil when the harness does not send it.
    static func parse(_ v: JSONValue?) -> [SessionSourceMode]? {
        guard let list = v?.array else { return nil }
        let modes = list.compactMap { $0.string.flatMap(SessionSourceMode.init(rawValue:)) }
        return modes.isEmpty ? nil : modes
    }
}

/// The repository a session starts from: cloned at the place, `branch` checked out (nil: the
/// repository's default branch); with `newBranch`, the session works on a fresh vertex/<title>
/// branch made from it.
struct GitSource: Equatable {
    var repo: String
    var branch: String?
    var newBranch: Bool = true

    /// The `git` object of `POST /api/environments/start` and `/bind`.
    var json: JSONValue {
        var o: [String: JSONValue] = ["repo": .string(repo), "newBranch": .bool(newBranch)]
        if let branch, !branch.isEmpty { o["branch"] = .string(branch) }
        return .object(o)
    }

    /// The repository's short name ("vertex-harness" for acme/vertex-harness).
    var name: String { String(repo.split(separator: "/").last ?? Substring(repo)) }

    /// The git-pr-status choice the same pick makes for a session that is already open.
    func choice(defaultBranch: String? = nil) -> GitPR.Choice? {
        if newBranch {
            guard let base = branch ?? defaultBranch else { return nil }
            return .new(base: base)
        }
        guard let b = branch ?? defaultBranch else { return nil }
        return .existing(b)
    }

    /// "owner/name" from what was typed or pasted: owner/name, a github.com URL (https, with
    /// or without .git and a trailing path), or an ssh remote (git@github.com:owner/name.git).
    /// Nil when it is neither.
    static func parse(_ typed: String) -> String? {
        var s = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, !s.contains(" ") else { return nil }
        if let r = s.range(of: "git@github.com:") {
            s = String(s[r.upperBound...])
        } else if let r = s.range(of: "github.com/", options: .caseInsensitive) {
            s = String(s[r.upperBound...])
        } else if s.contains("://") || s.hasPrefix("www.") {
            return nil
        }
        let parts = s.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard parts.count >= 2 else { return nil }
        var name = parts[1]
        if name.hasSuffix(".git") { name = String(name.dropLast(4)) }
        let owner = parts[0]
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
        guard !owner.isEmpty, !name.isEmpty,
              owner.unicodeScalars.allSatisfy(allowed.contains), name.unicodeScalars.allSatisfy(allowed.contains)
        else { return nil }
        // owner/name typed bare: no more than two segments (a path like a/b/c is not a repository).
        if typed.range(of: "github.com", options: .caseInsensitive) == nil, parts.count != 2 { return nil }
        return "\(owner)/\(name)"
    }
}

/// A repository picked lately (`recentRepos` of the environments state), newest first.
struct RecentRepo: Equatable {
    var repo: String
    var branch: String?
    var at: Date?

    init(repo: String, branch: String? = nil, at: Date? = nil) {
        self.repo = repo; self.branch = branch; self.at = at
    }

    init?(_ v: JSONValue) {
        guard let repo = v["repo"]?.string, !repo.isEmpty else { return nil }
        self.repo = repo
        branch = v["branch"]?.string
        at = Dates.parse(v["at"])
    }
}

/// A branch of a repository (`GET /api/git-pr-status/branches?repo=`), with its pull request.
struct RepoBranch: Equatable, Identifiable {
    var id: String { name }
    var name: String
    var at: Date?
    var prNumber: Int?
    var prState: String?

    init(name: String, at: Date? = nil, prNumber: Int? = nil, prState: String? = nil) {
        self.name = name; self.at = at; self.prNumber = prNumber; self.prState = prState
    }

    init?(_ v: JSONValue) {
        guard let name = v["name"]?.string, !name.isEmpty else { return nil }
        self.name = name
        at = Dates.parse(v["at"])
        prNumber = v["pr"]?["number"]?.int
        prState = v["pr"]?["state"]?.string
    }

    /// "PR #12", "PR #12 · draft": the row's subtitle, nil without a pull request.
    var prLabel: String? {
        guard let prNumber else { return nil }
        guard let prState, !prState.isEmpty, prState != "open" else { return "PR #\(prNumber)" }
        return "PR #\(prNumber) · \(prState)"
    }
}

/// What `GET /api/environments/state` says about sources: the places' modes, Cloud Default's,
/// the repositories picked lately, and whether this harness knows Git sources at all.
struct SessionSourceState: Equatable {
    var environments: [HarnessEnvironment] = []
    var sandbox = SandboxOptions()
    var recentRepos: [RecentRepo] = []
    /// Cloud Default's modes (`defaultModes`); [.folder, .git] when not sent.
    var defaultModes: [SessionSourceMode] = [.folder, .git]
    /// The harness sends `defaultModes` or `recentRepos`: it takes `git` in start and bind.
    /// An older harness does not, and the clients keep the folder and repository chips.
    var supportsGit = false

    init() {}

    init(_ v: JSONValue) {
        environments = (v["environments"]?.array ?? []).compactMap(HarnessEnvironment.init)
        sandbox = SandboxOptions(v["options"]?["sandbox"])
        recentRepos = (v["recentRepos"]?.array ?? []).compactMap(RecentRepo.init)
        let defaults = SessionSourceMode.parse(v["defaultModes"])
        defaultModes = defaults ?? [.folder, .git]
        supportsGit = defaults != nil || v["recentRepos"]?.array != nil
    }
}

enum SessionSources {
    /// The branches of `repo` ("owner/name"): the default branch first, then the most recently
    /// updated. A harness without `?repo=` answers no branches (the default branch is used).
    @MainActor static func branches(_ rpc: RPCClient, repo: String) async throws -> (defaultBranch: String?, branches: [RepoBranch]) {
        let v: JSONValue
        // Without the Git PR status plugin: the default branch only.
        guard FeatureAvailability.shared.offers(.gitPRStatus) else { return (nil, []) }
        do {
            v = try await rpc.http("GET", "\(GitPR.base)/branches", query: ["repo": repo])
        } catch HarnessError.remote(code: "http-404", _) {
            return (nil, [])
        }
        return parseBranches(v)
    }

    /// The repositories picked lately, newest first (empty on a harness that does not keep them).
    @MainActor static func recentRepos(_ rpc: RPCClient) async throws -> [RecentRepo] {
        try await state(rpc).recentRepos
    }

    /// Cloud Default's modes ([.folder, .git] from a harness that does not send them).
    @MainActor static func defaultModes(_ rpc: RPCClient) async throws -> [SessionSourceMode] {
        try await state(rpc).defaultModes
    }

    /// The environments state, read for sources.
    @MainActor static func state(_ rpc: RPCClient) async throws -> SessionSourceState {
        SessionSourceState(try await HarnessEnvironments.call { try await rpc.http("GET", "api/environments/state") })
    }

    /// `{ repo, defaultBranch, branches: [{ name, at, pr }] }`, default branch first.
    static func parseBranches(_ v: JSONValue) -> (defaultBranch: String?, branches: [RepoBranch]) {
        let def = v["defaultBranch"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        var list = (v["branches"]?.array ?? []).compactMap(RepoBranch.init)
        if let def, let i = list.firstIndex(where: { $0.name == def }), i > 0 {
            list.insert(list.remove(at: i), at: 0)
        }
        return (def, list)
    }
}

extension HarnessEnvironment {
    /// What a session can start from here: the state's `modes`, or, from a harness that does not
    /// send them, Folder and Git (sandboxes and repository environments: Git only).
    var modes: [SessionSourceMode] {
        if let sourceModes { return sourceModes }
        return sandboxed || kind == "repos" ? [.git] : [.folder, .git]
    }
}
