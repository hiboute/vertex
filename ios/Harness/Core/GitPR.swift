import Foundation

/// The `git-pr-status` plugin (git-pr-status/ in this repository):
/// a branch per session, its pull request above the composer, Create PR,
/// and issues / pull requests to start a session from. HTTP routes behind
/// the same sign-in as dsh's own.
enum GitPR {
    static let base = "api/git-pr-status"

    /// `GET /session?sessionId=&cwd=`: `{repo, branch, pending, pr, create?}`.
    struct Session: Equatable {
        var repo: String?
        var branch: String?
        var pr: PullRequest?
        /// Offered when the branch has commits not on its base and no pull request yet.
        var create: Create?

        init(_ v: JSONValue) {
            repo = v["repo"]?.string
            branch = v["branch"]?.string
            pr = v["pr"].flatMap(PullRequest.init)
            if let c = v["create"], let base = c["base"]?.string, let ahead = c["ahead"]?.int, ahead > 0, let branch {
                create = Create(base: base, ahead: ahead, branch: branch)
            }
        }
    }

    struct PullRequest: Equatable {
        enum State: String { case open, draft, merged, closed }
        var number: Int
        var title: String
        var url: URL?
        var state: State
        var branch: String
        /// The branch it merges into.
        var base: String
        /// The head commit the chip saw: sent with Merge, so a branch that moved is not merged.
        var headSha: String
        /// GitHub computes it on demand: nil until a later poll has it.
        var mergeable: Bool?
        var mergeState: String
        var conflicts: Bool
        var checks: Checks?
        /// The squash commit GitHub would get: title and message, while open.
        var merge: Suggestion?

        init?(_ v: JSONValue) {
            guard let n = v["number"]?.int else { return nil }
            number = n
            title = v["title"]?.string ?? ""
            url = v["url"]?.string.flatMap(URL.init(string:))
            state = State(rawValue: v["state"]?.string ?? "") ?? .open
            branch = v["branch"]?.string ?? ""
            base = v["base"]?.string ?? ""
            headSha = v["headSha"]?.string ?? ""
            mergeable = v["mergeable"]?.bool
            mergeState = v["mergeState"]?.string ?? ""
            conflicts = v["conflicts"]?.bool ?? false
            checks = v["checks"].flatMap(Checks.init)
            merge = v["merge"].flatMap(Suggestion.init)
        }

        var stateName: String {
            switch state { case .open: "Open"; case .draft: "Draft"; case .merged: "Merged"; case .closed: "Closed" }
        }

        /// Open or draft: the only states that show conflicts, CI and an action.
        var isActive: Bool { state == .open || state == .draft }
        var showsConflicts: Bool { isActive && conflicts }
        /// The CI badge, as the web: none for no checks (or merged / closed).
        var checksBadge: Checks.Badge? { isActive ? checks?.badge : nil }
        /// Merge is offered on an open pull request; enabled once GitHub says it can merge.
        var canMerge: Bool { state == .open && mergeable == true && !conflicts }
        /// The base the merge lands on, "main" when unknown.
        var baseName: String { base.isEmpty ? "main" : base }

        /// Why Merge is enabled or not (the web's button title).
        var mergeHint: String {
            conflicts ? "This branch conflicts with its base branch."
                : mergeable == true ? "Merge pull request #\(number)"
                : "GitHub is still checking whether this pull request can merge."
        }
    }

    /// The head commit's check runs and statuses, in one state.
    struct Checks: Equatable {
        enum Badge: String, Equatable { case success, failure, pending, unknown }
        /// none, pending, success, failure or unknown (the checks API refused).
        var state: String
        var total: Int
        var failing: Int
        var pending: Int
        var url: URL?

        init?(_ v: JSONValue) {
            guard let state = v["state"]?.string else { return nil }
            self.state = state
            total = v["total"]?.int ?? 0
            failing = v["failing"]?.int ?? 0
            pending = v["pending"]?.int ?? 0
            url = v["url"]?.string.flatMap(URL.init(string:))
        }

        var badge: Badge? { state == "none" ? nil : Badge(rawValue: state) ?? .unknown }

        /// "3 checks: 1 failing, 0 pending".
        var detail: String { "\(total) checks: \(failing) failing, \(pending) pending" }
    }

    struct Suggestion: Equatable {
        var method: String
        var title: String
        var message: String

        init?(_ v: JSONValue) {
            guard v.object != nil else { return nil }
            method = v["method"]?.string ?? "squash"
            title = v["title"]?.string ?? ""
            message = v["message"]?.string ?? ""
        }
    }

    enum MergeMethod: String, CaseIterable, Identifiable {
        case squash, merge, rebase
        var id: String { rawValue }
        /// The web's labels.
        var label: String {
            switch self {
            case .squash: "Squash and merge"
            case .merge: "Create a merge commit"
            case .rebase: "Rebase and merge"
            }
        }
    }

    struct Create: Equatable {
        var base: String
        var ahead: Int
        var branch: String
        /// "1 commit ahead of main", "3 commits ahead of main" (the web's copy).
        var summary: String { ahead == 1 ? "1 commit ahead of \(base)" : "\(ahead) commits ahead of \(base)" }
    }

    /// `GET /branches?cwd=`: `{repo, defaultBranch, branches: [{name, at}]}`; `repo` null outside a clone.
    struct Branches: Equatable {
        struct Branch: Equatable, Identifiable { var name: String; var at: Date?; var id: String { name } }
        var repo: String
        var defaultBranch: String
        var branches: [Branch]

        init?(_ v: JSONValue) {
            guard let repo = v["repo"]?.string else { return nil }
            self.repo = repo
            defaultBranch = v["defaultBranch"]?.string ?? "main"
            branches = (v["branches"]?.array ?? []).compactMap { b in
                b["name"]?.string.map { Branch(name: $0, at: Dates.parse(b["at"])) }
            }
        }
    }

    /// The branch picked for a new session (`POST /choice`).
    enum Choice: Equatable {
        /// A new branch from `base` (the default: from the default branch).
        case new(base: String)
        case existing(String)
        /// No branch: work in the clone, on its default branch.
        case none

        var body: [String: JSONValue] {
            switch self {
            case .new(let base): ["mode": "new", "base": .string(base)]
            case .existing(let b): ["mode": "existing", "branch": .string(b)]
            case .none: ["mode": "none"]
            }
        }

        /// The composer label: "New from main", the branch, or the default branch.
        func label(defaultBranch: String) -> String {
            switch self {
            case .new(let base): "New from \(base)"
            case .existing(let b): b
            case .none: defaultBranch
            }
        }
    }

    /// `GET /github?cwd=`: open issues and pull requests to start a session from.
    struct Work: Equatable {
        struct Item: Equatable, Identifiable {
            var number: Int
            var title: String
            var url: String
            var author: String
            var updatedAt: Date?
            var body: String
            var labels: [String] = []
            var comments = 0
            /// Pull requests only.
            var branch: String?
            var fork = false
            var draft = false
            var id: Int { number }
        }

        var repo: String
        var issues: [Item]
        var pulls: [Item]

        init?(_ v: JSONValue) {
            guard let repo = v["repo"]?.string else { return nil }
            self.repo = repo
            issues = (v["issues"]?.array ?? []).compactMap { i in
                i["number"]?.int.map { Item(number: $0, title: i["title"]?.string ?? "", url: i["url"]?.string ?? "",
                                            author: i["author"]?.string ?? "", updatedAt: Dates.parse(i["updatedAt"]),
                                            body: i["body"]?.string ?? "", labels: (i["labels"]?.array ?? []).compactMap(\.string),
                                            comments: i["comments"]?.int ?? 0) }
            }
            pulls = (v["pulls"]?.array ?? []).compactMap { p in
                p["number"]?.int.map { Item(number: $0, title: p["title"]?.string ?? "", url: p["url"]?.string ?? "",
                                            author: p["author"]?.string ?? "", updatedAt: Dates.parse(p["updatedAt"]),
                                            body: p["body"]?.string ?? "", branch: p["branch"]?.string,
                                            fork: p["fork"]?.bool ?? false, draft: p["draft"]?.bool ?? false) }
            }
        }
    }

    /// The draft "Start session" puts in the composer, line for line as the web
    /// writes it, and the branch it picks: a same-repository pull request's own branch.
    static func start(issue: Work.Item) -> (draft: String, choice: Choice?) {
        (draft(["Work on issue #\(issue.number): \(issue.title)", issue.url], body: issue.body), nil)
    }

    static func start(pull: Work.Item) -> (draft: String, choice: Choice?) {
        var lines = ["Continue pull request #\(pull.number): \(pull.title) (branch \(pull.branch ?? ""))", pull.url]
        if pull.fork { lines.append("This pull request comes from a fork: fetch it with `git fetch origin pull/\(pull.number)/head` first.") }
        let choice: Choice? = pull.fork ? nil : pull.branch.flatMap { $0.isEmpty ? nil : .existing($0) }
        return (draft(lines, body: pull.body), choice)
    }

    private static func draft(_ lines: [String], body: String) -> String {
        var all = lines
        if !body.isEmpty { all += ["", body.trimmingCharacters(in: .whitespacesAndNewlines)] }
        return all.joined(separator: "\n") + "\n"
    }

    // MARK: Calls

    /// Without the Git PR status plugin (FeatureAvailability) nothing is asked:
    /// the chip, the branch picker and the start screen's issues stay hidden.
    @MainActor static func session(_ rpc: RPCClient, sessionId: String, cwd: String) async throws -> Session {
        try await call(rpc) { Session(try await rpc.http("GET", "\(base)/session", query: ["sessionId": sessionId, "cwd": cwd])) }
    }

    /// `body` unless the plugin is known missing; a route found missing hides the feature.
    @discardableResult
    @MainActor private static func call<T>(_ rpc: RPCClient, _ body: () async throws -> T) async throws -> T {
        try FeatureAvailability.shared.require(.gitPRStatus)
        do { return try await body() } catch {
            FeatureAvailability.shared.note(error, for: .gitPRStatus)
            throw error
        }
    }

    /// Pushes the branch and opens the pull request (or answers the existing one).
    @MainActor static func create(_ rpc: RPCClient, sessionId: String, cwd: String, draft: Bool) async throws -> PullRequest {
        let v = try await rpc.http("POST", "\(base)/create", json: ["sessionId": .string(sessionId), "cwd": .string(cwd), "draft": .bool(draft)])
        guard let pr = v["pr"].flatMap(PullRequest.init) else { throw HarnessError.badResponse("create") }
        return pr
    }

    /// `POST /merge`: the body the web sends, with the head commit the chip saw.
    static func mergeBody(sessionId: String, cwd: String, method: MergeMethod, title: String, message: String, sha: String) -> JSONValue {
        var o: [String: JSONValue] = ["sessionId": .string(sessionId), "cwd": .string(cwd), "method": .string(method.rawValue),
                                      "title": .string(title), "message": .string(message)]
        if !sha.isEmpty { o["sha"] = .string(sha) }
        return .object(o)
    }

    /// Merges the session's pull request; answers the new chip summary (Merged).
    @MainActor static func merge(_ rpc: RPCClient, sessionId: String, cwd: String, method: MergeMethod,
                                 title: String, message: String, sha: String) async throws -> PullRequest {
        let v = try await rpc.http("POST", "\(base)/merge", json: mergeBody(sessionId: sessionId, cwd: cwd, method: method, title: title, message: message, sha: sha))
        guard let pr = v["pr"].flatMap(PullRequest.init) else { throw HarnessError.badResponse("merge") }
        return pr
    }

    /// Marks the session's draft pull request ready for review; answers the new chip summary (Open).
    @MainActor static func ready(_ rpc: RPCClient, sessionId: String, cwd: String) async throws -> PullRequest {
        let v = try await rpc.http("POST", "\(base)/ready", json: ["sessionId": .string(sessionId), "cwd": .string(cwd)])
        guard let pr = v["pr"].flatMap(PullRequest.init) else { throw HarnessError.badResponse("ready") }
        return pr
    }

    @MainActor static func branches(_ rpc: RPCClient, cwd: String) async throws -> Branches? {
        try await call(rpc) { Branches(try await rpc.http("GET", "\(base)/branches", query: ["cwd": cwd])) }
    }

    @MainActor static func choose(_ rpc: RPCClient, sessionId: String, _ choice: Choice) async throws {
        var body = choice.body
        body["sessionId"] = .string(sessionId)
        try await call(rpc) { try await rpc.http("POST", "\(base)/choice", json: .object(body)) }
    }

    @MainActor static func work(_ rpc: RPCClient, cwd: String, refresh: Bool = false) async throws -> Work? {
        try await call(rpc) { Work(try await rpc.http("GET", "\(base)/github", query: refresh ? ["cwd": cwd, "refresh": "1"] : ["cwd": cwd])) }
    }

    // MARK: Hidden chips (per device, per pull request)

    static func isHidden(_ pr: PullRequest, session: String) -> Bool {
        UserDefaults.standard.string(forKey: "gitPRHidden.\(session)") == String(pr.number)
    }

    static func hide(_ pr: PullRequest, session: String) {
        UserDefaults.standard.set(String(pr.number), forKey: "gitPRHidden.\(session)")
    }
}
