import Foundation

/// The host's git-workspace plugin (git-workspace/):
/// GitHub sign-in and clones run on the host; the token never reaches the phone.
enum GitWorkspace {
    static let base = "api/git-workspace"

    struct Auth: Equatable {
        var signedIn: Bool
        var login: String
        /// none | stored | env (env cannot be signed out from a client)
        var source: String
        var via: String

        init(_ v: JSONValue) {
            signedIn = v["signedIn"]?.bool ?? false
            login = v["login"]?.string ?? ""
            source = v["source"]?.string ?? "none"
            via = v["via"]?.string ?? ""
        }

        var canSignOut: Bool { signedIn && source != "env" }
        /// The token comes from the harness's own GitHub sign-in (one per person
        /// since the gate signs people in): no device flow, no separate sign-out.
        var throughHarness: Bool { signedIn && source == "env" }
        var label: String { login.isEmpty ? (source == "env" ? "Host token" : "Signed in") : "@\(login)" }
        var heading: String { throughHarness ? "Signed in through Vertex as \(label)" : "Signed in as \(label)" }
    }

    struct Config: Equatable {
        var defaultRoot: String
        var depth: Int
        var auth: Auth

        init(_ v: JSONValue) {
            defaultRoot = v["defaultRoot"]?.string ?? "~/repos"
            depth = v["depth"]?.int ?? 0
            auth = Auth(v["auth"] ?? [:])
        }
    }

    /// One device sign-in attempt: `pending`, then `done`, `denied`, `expired` or `error`.
    struct DeviceFlow: Equatable {
        var id: String
        var userCode: String
        var verificationUri: URL
        var state: String
        var login: String?
        var error: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            userCode = v["userCode"]?.string ?? ""
            verificationUri = URL(string: v["verificationUri"]?.string ?? "") ?? URL(string: "https://github.com/login/device")!
            state = v["state"]?.string ?? "pending"
            login = v["login"]?.string
            error = v["error"]?.string
        }

        var isPending: Bool { state == "pending" }
        var failure: String? {
            switch state {
            case "denied": "The sign-in was declined on GitHub."
            case "expired": "The code expired. Start again."
            case "error": error ?? "GitHub sign-in failed."
            default: nil
            }
        }
    }

    struct Repo: Identifiable, Equatable {
        var fullName: String
        var isPrivate: Bool
        var summary: String
        var defaultBranch: String
        var updatedAt: Date?
        var id: String { fullName }
        var owner: String { String(fullName.split(separator: "/").first ?? "") }
        var name: String { String(fullName.split(separator: "/").last ?? "") }

        static func page(_ v: JSONValue) -> (repos: [Repo], hasMore: Bool, page: Int) {
            let repos = (v["repos"]?.array ?? []).compactMap { r -> Repo? in
                guard let n = r["fullName"]?.string, !n.isEmpty else { return nil }
                return Repo(fullName: n, isPrivate: r["private"]?.bool ?? false, summary: r["description"]?.string ?? "",
                            defaultBranch: r["defaultBranch"]?.string ?? "", updatedAt: Dates.parse(r["updatedAt"]))
            }
            return (repos, v["hasMore"]?.bool ?? false, v["page"]?.int ?? 1)
        }
    }

    /// A clone job: `running`, then `done`, `error` or `cancelled`.
    struct CloneStatus: Equatable {
        var state: String
        var lines: [String]
        var truncated: Bool
        var path: String?
        var error: String?

        init(_ v: JSONValue) {
            state = v["state"]?.string ?? "running"
            lines = v["lines"]?.array?.compactMap(\.string) ?? []
            truncated = v["truncated"]?.bool ?? false
            path = v["path"]?.string
            error = v["error"]?.string
        }

        var isRunning: Bool { state == "running" }
    }

    /// Where the host clones by default: `<defaultRoot>/<owner>/<repo>`, with the
    /// plugin's segment cleanup (anything but letters, digits, `.`, `_`, `-` becomes `-`).
    static func defaultDestination(root: String, fullName: String) -> String {
        func seg(_ s: Substring) -> String {
            let cleaned = s.replacingOccurrences(of: "[^A-Za-z0-9._-]+", with: "-", options: .regularExpression)
                .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
            return cleaned.isEmpty ? "repo" : cleaned
        }
        let parts = fullName.replacingOccurrences(of: ".git", with: "").split(separator: "/")
        let owner = parts.count >= 2 ? seg(parts[parts.count - 2]) : "repo"
        let repo = parts.last.map(seg) ?? "repo"
        let r = root.hasSuffix("/") ? String(root.dropLast()) : root
        return "\(r)/\(owner)/\(repo)"
    }

    /// The host's GitHub token is gone or rejected: offer the device flow again.
    static func needsSignIn(_ error: Error) -> Bool {
        guard case HarnessError.remote(let code, let message) = error else { return false }
        let m = message.lowercased()
        return code == "http-401" || m.contains("sign in again") || m.contains("sign in with github")
            || m.contains("bad credentials")
    }

    // MARK: Calls

    @MainActor static func config(_ rpc: RPCClient) async throws -> Config { Config(try await rpc.http("GET", "\(base)/config")) }
    @MainActor static func signOut(_ rpc: RPCClient) async throws -> Auth { Auth(try await rpc.http("DELETE", "\(base)/auth")) }
    @MainActor static func startDevice(_ rpc: RPCClient) async throws -> DeviceFlow {
        guard let f = DeviceFlow(try await rpc.http("POST", "\(base)/auth/device")) else { throw HarnessError.badResponse("device flow") }
        return f
    }
    @MainActor static func device(_ rpc: RPCClient, id: String) async throws -> DeviceFlow {
        guard let f = DeviceFlow(try await rpc.http("GET", "\(base)/auth/device", query: ["id": id])) else { throw HarnessError.badResponse("device flow") }
        return f
    }
    @MainActor static func cancelDevice(_ rpc: RPCClient, id: String) async { _ = try? await rpc.http("DELETE", "\(base)/auth/device", query: ["id": id]) }
    @MainActor static func saveToken(_ rpc: RPCClient, _ token: String) async throws -> Auth {
        Auth(try await rpc.http("POST", "\(base)/auth/token", json: ["token": .string(token)]))
    }
    @MainActor static func repos(_ rpc: RPCClient, page: Int) async throws -> (repos: [Repo], hasMore: Bool, page: Int) {
        Repo.page(try await rpc.http("GET", "\(base)/repos", query: ["page": String(page)]))
    }
    @MainActor static func clone(_ rpc: RPCClient, url: String, branch: String, destination: String) async throws -> String {
        var b: [String: JSONValue] = ["url": .string(url)]
        if !branch.isEmpty { b["branch"] = .string(branch) }
        if !destination.isEmpty { b["destination"] = .string(destination) }
        guard let id = try await rpc.http("POST", "\(base)/clone", json: .object(b))["id"]?.string else { throw HarnessError.badResponse("clone") }
        return id
    }
    @MainActor static func status(_ rpc: RPCClient, id: String) async throws -> CloneStatus {
        CloneStatus(try await rpc.http("GET", "\(base)/status", query: ["id": id]))
    }
    @MainActor static func cancelClone(_ rpc: RPCClient, id: String) async { _ = try? await rpc.http("DELETE", "\(base)/clone", query: ["id": id]) }
}
