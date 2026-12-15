import Foundation

// MARK: - Environments (@local/environments)

/// An environment of the harness's `@local/environments` bundle: where a new
/// session's commands and files run. On the Mac the picker follows the Claude
/// app: Local (This Mac, a folder chosen in the chip next to it), Cloud
/// (Default and the server and repository environments, with repositories
/// picked per session) and SSH.
struct HarnessEnvironment: Identifiable, Equatable {
    struct Folder: Equatable, Hashable { var path: String; var worktree: Bool }
    struct SSH: Equatable { var host = ""; var user = ""; var port = 22; var root = ""; var identity = "" }

    var id: String
    var name: String
    var kind: String
    var folders: [Folder] = []
    var repos: [String] = []
    var ssh = SSH()
    var deviceId: String?
    var deviceName: String?
    var root: String?
    /// The harness workspace a device or SSH environment's sessions live in.
    var controlPath: String?
    /// The Mac's home folder, from the device list (not saved): the folder when none is picked.
    var deviceHome: String?
    var env = ""
    var setup = ""
    /// A sandbox (a container of one session): never offered in the picker, only placed in the sidebar.
    var sandboxed = false
    /// What a session can start from here (`modes` of the state); nil from an older harness (see `modes`).
    var sourceModes: [SessionSourceMode]?
    /// The plugin that keeps this environment (`managed.by`, "coder" for the Coder dev box) and its
    /// name: its kind and destination are the plugin's, so they are never sent back.
    var managedBy: String?
    var managedLabel: String?

    init(kind: String = "server") { id = ""; name = ""; self.kind = kind }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Environment"
        kind = v["kind"]?.string ?? "server"
        folders = (v["folders"]?.array ?? []).compactMap { f in
            f["path"]?.string.map { Folder(path: $0, worktree: f["worktree"]?.bool ?? true) }
        }
        repos = (v["repos"]?.array ?? []).compactMap(\.string)
        if let s = v["ssh"], s.object != nil {
            ssh = SSH(host: s["host"]?.string ?? "", user: s["user"]?.string ?? "", port: s["port"]?.int ?? 22,
                      root: s["root"]?.string ?? "", identity: s["identity"]?.string ?? "")
        }
        deviceId = v["device"]?["id"]?.string
        deviceName = v["device"]?["name"]?.string
        root = v["device"]?["root"]?.string
        controlPath = v["controlPath"]?.string
        env = v["env"]?.string ?? ""
        setup = v["setup"]?.string ?? ""
        sandboxed = v["sandbox"]?.object != nil
        sourceModes = SessionSourceMode.parse(v["modes"])
        managedBy = v["managed"]?["by"]?.string
        managedLabel = v["managed"]?["label"]?.string
    }

    /// A Mac running Vertex ("This Mac" on the Mac itself); its folder is
    /// chosen in the chip next to the environment chip.
    static func thisMac(deviceId: String, root: String?, deviceName: String = HarnessEnvironment.hostName) -> HarnessEnvironment {
        var e = HarnessEnvironment(kind: "device")
        e.name = deviceName
        e.deviceId = deviceId
        e.deviceName = deviceName
        e.root = root
        return e
    }

    /// This computer's name, for a Mac environment made here.
    static var hostName: String {
        #if os(macOS)
        MacRunner.macName
        #else
        "Mac"
        #endif
    }

    var isLocal: Bool { kind == "device" }
    var isCloud: Bool { kind == "server" || kind == "repos" }

    /// The body of `act` create and update.
    var json: JSONValue {
        var o: [String: JSONValue] = ["name": .string(name), "kind": .string(kind), "env": .string(env), "setup": .string(setup)]
        switch kind {
        case "server": o["folders"] = .array(folders.map { ["path": .string($0.path), "worktree": .bool($0.worktree)] })
        case "repos": o["repos"] = .array(repos.map(JSONValue.string))
        case "ssh":
            var s: [String: JSONValue] = ["host": .string(ssh.host), "user": .string(ssh.user), "port": .number(Double(ssh.port)), "root": .string(ssh.root)]
            if !ssh.identity.isEmpty { s["identity"] = .string(ssh.identity) }
            o["ssh"] = .object(s)
        case "device":
            o["device"] = ["id": .string(deviceId ?? ""), "name": .string(deviceName ?? Self.hostName),
                           "root": .string(root ?? Self.defaultRoot)]
        default: break
        }
        // A plugin's environment: the server refuses its kind or destination from anyone else.
        if managedBy != nil { o["kind"] = nil; o["ssh"] = nil }
        return .object(o)
    }

    /// The Mac's home folder when no folder is picked (on the phone, the device's first root).
    static var defaultRoot: String {
        #if os(macOS)
        NSHomeDirectory()
        #else
        ""
        #endif
    }

    var title: String {
        #if os(macOS)
        isLocal ? "This Mac" : name
        #else
        isLocal ? (deviceName ?? name) : name
        #endif
    }

    var subtitle: String? {
        switch kind {
        case "device": return deviceName
        case "server": return folders.first.map { $0.path + (folders.count > 1 ? " +\(folders.count - 1)" : "") }
        case "repos": return repos.first.map { $0 + (repos.count > 1 ? " +\(repos.count - 1)" : "") }
        case "ssh": return ssh.host.isEmpty ? nil : "\(ssh.user)@\(ssh.host)"
        default: return nil
        }
    }

    var icon: String {
        switch kind {
        case "device": "laptopcomputer"
        case "ssh": "terminal"
        case "repos": "book.closed"
        default: "cloud"
        }
    }

    /// Whether sessions get their own branch and worktree (git-pr-status), as the web decides.
    var worktree: Bool {
        switch kind {
        case "ssh", "device": false
        case "server": folders.first?.worktree ?? true
        default: true
        }
    }
}

/// What this harness can sandbox (`options.sandbox` of the state): a session in a Coder workspace
/// of its own (Default or a Repositories environment) when the Coder dev box plugin runs, in a
/// Docker container on a Mac (a Mac folder) when runtime-tools runs.
struct SandboxOptions: Equatable {
    var coder: String?
    var mac = false

    init(coder: String? = nil, mac: Bool = false) { self.coder = coder; self.mac = mac }
    init(_ v: JSONValue?) {
        coder = v?["coder"]?["label"]?.string
        mac = v?["mac"]?.bool ?? false
    }

    var any: Bool { coder != nil || mac }

    /// Why `env` (nil: Default) cannot be sandboxed here, or nil when it can.
    func refusal(_ env: HarnessEnvironment?, deviceOnline: Bool = true) -> String? {
        switch env?.kind ?? "default" {
        case "device": return mac && deviceOnline ? nil : "Cannot be sandboxed"
        case "default", "repos": return coder != nil ? nil : "Needs the Coder dev box plugin to be sandboxed"
        default: return "Cannot be sandboxed"
        }
    }
}

enum HarnessEnvironments {
    static let lastKey = "mac.environment.last"
    static let thisMacKey = "this-mac"
    /// The Sandboxed switch of the environment picker, kept like the web keeps it.
    static let sandboxedKey = "environment.sandboxed"

    /// `body` unless the Runners & environments plugin is known missing (FeatureAvailability):
    /// then nothing is asked; a route found missing hides the plugin's entry points.
    @discardableResult
    @MainActor static func call<T>(_ body: () async throws -> T) async throws -> T {
        try FeatureAvailability.shared.require(.runners)
        do { return try await body() } catch {
            FeatureAvailability.shared.note(error, for: .runners)
            throw error
        }
    }

    @MainActor static func list(_ rpc: RPCClient) async throws -> [HarnessEnvironment] {
        try await state(rpc).environments
    }

    /// The environments and the sandboxes: what the sidebar needs to say where each workspace runs.
    @MainActor static func places(_ rpc: RPCClient) async throws -> [HarnessEnvironment] {
        let v = try await call { try await rpc.http("GET", "api/environments/state") }
        return ((v["environments"]?.array ?? []) + (v["sandboxes"]?.array ?? [])).compactMap(HarnessEnvironment.init)
    }

    @MainActor static func state(_ rpc: RPCClient) async throws -> (environments: [HarnessEnvironment], sandbox: SandboxOptions) {
        let v = try await call { try await rpc.http("GET", "api/environments/state") }
        return ((v["environments"]?.array ?? []).compactMap(HarnessEnvironment.init), SandboxOptions(v["options"]?["sandbox"]))
    }

    static func save(_ rpc: RPCClient, _ env: HarnessEnvironment) async throws -> HarnessEnvironment {
        let body: JSONValue = env.id.isEmpty ? ["action": "create", "environment": env.json]
                                             : ["action": "update", "id": .string(env.id), "environment": env.json]
        let v = try await rpc.http("POST", "api/environments/act", json: body)
        guard let saved = v["environment"].flatMap(HarnessEnvironment.init) else { throw HarnessError.badResponse("environment") }
        return saved
    }

    static func delete(_ rpc: RPCClient, id: String) async throws {
        try await rpc.http("POST", "api/environments/act", json: ["action": "delete", "id": .string(id)])
    }

    /// The harness's environment for a Mac (`deviceId`) and `root`, found or created.
    static func device(_ rpc: RPCClient, deviceId: String, name: String, root: String) async throws -> HarnessEnvironment {
        do {
            let v = try await rpc.http("POST", "api/environments/act", json: [
                "action": "device",
                "device": ["id": .string(deviceId), "name": .string(name), "root": .string(root)],
            ])
            guard let env = v["environment"].flatMap(HarnessEnvironment.init) else { throw HarnessError.badResponse("environment") }
            return env
        } catch HarnessError.remote(code: "http-404", _) {
            throw HarnessError.remote(code: "environment", message: "This server doesn't support Mac sessions yet.")
        } catch HarnessError.remote(_, let m) where m.contains("Unknown action") {
            throw HarnessError.remote(code: "environment", message: "This server doesn't support Mac sessions yet.")
        }
    }

    /// The Macs running Vertex that this harness knows (`runtime-tools/devices`).
    @MainActor static func devices(_ rpc: RPCClient) async throws -> [HarnessDevice] {
        let v = try await call { try await rpc.http("GET", "api/runtime-tools/devices") }
        return (v["devices"]?.array ?? []).compactMap(HarnessDevice.init)
    }

    /// As the web: start (clone, check folders; `repos` picked for this session
    /// replace the environment's), a session in its workspace, bind it when
    /// there is an environment, and no branch of its own when it says so.
    /// With `git`, the repository is cloned at the place and its branch checked out
    /// (start and bind carry `git` instead of `repos`; the harness makes the branch).
    @MainActor static func startSession(_ store: HarnessStore, environment: HarnessEnvironment?, repos: [String] = [],
                                        sandboxed: Bool = false, git: GitSource? = nil,
                                        progress: (@MainActor (SandboxProgress?) -> Void)? = nil,
                                        note: @MainActor (String?) -> Void) async throws -> String {
        try FeatureAvailability.shared.require(.runners)
        var env = environment
        if let e = env, e.isLocal {
            env = try await device(store.rpc, deviceId: e.deviceId ?? "", name: e.deviceName ?? HarnessEnvironment.hostName,
                                   root: e.root ?? e.deviceHome ?? HarnessEnvironment.defaultRoot)
        }
        let label = env.map { $0.isLocal ? (environment?.title ?? "the Mac") : $0.name } ?? git?.repo ?? repos.first ?? "the session"
        if sandboxed { return try await startSandboxed(store, source: env, repos: repos, label: label, git: git, progress: progress, note: note) }
        if git != nil {
            // The repository is cloned when the first message is sent (the session's "Setting up environment" card).
            note("Setting up environment…")
        } else {
            note(!repos.isEmpty || env?.kind == "repos" ? "Cloning \(label)…" : "Getting \(label) ready…")
        }
        defer { note(nil) }
        let body = startBody(environment: env, repos: repos, git: git)
        // Starting a Coder dev box can take minutes (made, started or restarted, then its sshd waited
        // for): the harness answers once it is ready, so wait as long as it may take.
        let started = try await store.rpc.http("POST", "api/environments/start", json: body, timeout: startTimeout)
        guard let workspaceId = started["workspaceId"]?.string else {
            throw HarnessError.remote(code: "environment", message: "The server did not open a workspace for \(label).")
        }
        await store.refresh()
        let sid = try await store.createSession(in: workspaceId)
        if let env {
            try await store.rpc.http("POST", "api/environments/bind", json: bindBody(sessionId: sid, environmentId: env.id, git: git))
        } else if let git, let choice = git.choice(defaultBranch: started["git"]?["branch"]?.string) {
            // Cloud Default has nothing to bind: the branch is picked for the session here.
            try? await GitPR.choose(store.rpc, sessionId: sid, choice)
        }
        let worktree = started["worktree"]?.bool ?? env?.worktree ?? true
        if !worktree { try? await GitPR.choose(store.rpc, sessionId: sid, .none) }
        return sid
    }

    /// The body of `POST /api/environments/start`: the environment, then `git` (any place) or
    /// the cloud's `repos`, and `sandbox` for the Sandboxed switch.
    static func startBody(environment: HarnessEnvironment?, repos: [String], git: GitSource?, sandboxed: Bool = false) -> JSONValue {
        var body: [String: JSONValue] = [:]
        if sandboxed { body["sandbox"] = .bool(true) }
        if let environment { body["id"] = .string(environment.id) }
        if let git {
            body["git"] = git.json
        } else if !repos.isEmpty, environment?.isCloud ?? true {
            body["repos"] = .array(repos.map(JSONValue.string))
        }
        return .object(body)
    }

    /// The body of `POST /api/environments/bind`, with the session's repository when one was picked.
    static func bindBody(sessionId: String, environmentId: String, git: GitSource?) -> JSONValue {
        var body: [String: JSONValue] = ["sessionId": .string(sessionId), "id": .string(environmentId)]
        if let git { body["git"] = git.json }
        return .object(body)
    }

    static let startTimeout: TimeInterval = 15 * 60
    static let sandboxPoll: Duration = .seconds(2)
    static let sandboxLimit: TimeInterval = 20 * 60

    /// As the web's Sandboxed switch: start makes the sandbox (a Coder workspace, or a container on
    /// the Mac) in the background; it is followed until ready, then a session opens in its
    /// workspace, bound to it, without a branch of its own.
    @MainActor static func startSandboxed(_ store: HarnessStore, source: HarnessEnvironment?, repos: [String] = [],
                                          label: String, git: GitSource? = nil,
                                          progress: (@MainActor (SandboxProgress?) -> Void)? = nil,
                                          note: @MainActor (String?) -> Void) async throws -> String {
        note("Making a sandbox for \(label)…")
        progress?(SandboxProgress(name: label, startedAt: Date()))
        defer { note(nil); progress?(nil) }
        let body = startBody(environment: source, repos: repos, git: git, sandboxed: true)
        var res: JSONValue
        do {
            res = try await store.rpc.http("POST", "api/environments/start", json: body)
        } catch HarnessError.remote(code: "http-404", _) {
            throw HarnessError.remote(code: "environment", message: "This server doesn't support sandboxed sessions yet.")
        }
        let until = Date().addingTimeInterval(sandboxLimit)
        while res["sandbox"]?["state"]?.string == "creating", let key = res["sandbox"]?["key"]?.string {
            note("Making a sandbox for \(label): \(res["sandbox"]?["step"]?.string ?? "…")")
            if let s = res["sandbox"] { progress?(SandboxProgress(name: label, s)) }
            if Date() > until { throw HarnessError.remote(code: "environment", message: "The sandbox is taking too long.") }
            try await Task.sleep(for: sandboxPoll)
            do {
                res = try await store.rpc.http("POST", "api/environments/start", json: ["sandbox": ["key": .string(key)]])
            } catch HarnessError.offline {
                // A dropped poll (Wi-Fi, a harness restart) is not the end of the sandbox: it is still
                // being made on the server, so ask again until the limit.
                continue
            }
        }
        guard res["sandbox"]?["state"]?.string == "ready", let envId = res["environment"]?["id"]?.string,
              let workspaceId = res["workspaceId"]?.string else {
            throw HarnessError.remote(code: "environment", message: res["sandbox"]?["error"]?.string ?? "The sandbox could not be made.")
        }
        await store.refresh()
        let sid = try await store.createSession(in: workspaceId)
        try await store.rpc.http("POST", "api/environments/bind", json: bindBody(sessionId: sid, environmentId: envId, git: git))
        try? await GitPR.choose(store.rpc, sessionId: sid, .none)
        return sid
    }
}

/// A sandbox being made, as the harness follows it (`sandbox` of `POST /api/environments/start`):
/// the steps so far with their start times, the provider's last log line, and when it began.
struct SandboxProgress: Equatable {
    struct Phase: Equatable { var text: String; var at: Date? }
    var name: String
    var phases: [Phase] = []
    var detail: String?
    var startedAt: Date?

    init(name: String, phases: [Phase] = [], detail: String? = nil, startedAt: Date? = nil) {
        self.name = name; self.phases = phases; self.detail = detail; self.startedAt = startedAt
    }

    init(name: String, _ v: JSONValue) {
        self.name = name
        phases = (v["phases"]?.array ?? []).compactMap { p in
            p["text"]?.string.map { Phase(text: $0, at: Dates.parse(p["at"])) }
        }
        // An older harness sends only the step: it is the one under way.
        if phases.isEmpty, let step = v["step"]?.string { phases = [Phase(text: step, at: nil)] }
        detail = v["detail"]?.string
        startedAt = Dates.parse(v["startedAt"])
    }
}

/// A Mac running Vertex, as `GET /api/runtime-tools/devices` lists it.
struct HarnessDevice: Identifiable, Equatable {
    var id: String
    var name: String
    var online: Bool
    var roots: [String]
    var folders: [String]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Mac"
        online = v["online"]?.bool ?? false
        roots = (v["roots"]?.array ?? []).compactMap(\.string)
        folders = (v["folders"]?.array ?? []).compactMap(\.string)
    }

    /// The device's home folder (its first root), used when no folder is picked.
    var home: String? { roots.first }

    /// A path typed on the phone: "~" is the Mac's home folder.
    static func expand(_ typed: String, home: String?) -> String {
        let t = typed.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix("~"), let home else { return t }
        return home + t.dropFirst()
    }
}

/// Where a workspace's sessions run, as Claude's sidebar shows it: a Mac
/// folder is "name · ~/parent" with a computer, SSH "name · user@host" with a
/// terminal, the harness server the name with a cloud. Matched by the
/// environment's controlPath, never by the workspace title.
enum WorkspacePlace {
    static func of(path: String, title: String, environments: [HarnessEnvironment], localHarness: Bool)
        -> (title: String, detail: String?, icon: String?) {
        if let e = environments.first(where: { $0.controlPath == path }) {
            switch e.kind {
            case "device":
                let root = e.root ?? path
                return (name(root), e.sandboxed ? "sandbox · \(parent(root))" : parent(root), "laptopcomputer")
            case "ssh":
                if e.sandboxed { return (e.name, "sandbox · \(e.ssh.host)", "terminal") }
                return (e.ssh.root.isEmpty ? e.name : name(e.ssh.root), "\(e.ssh.user)@\(e.ssh.host)", "terminal")
            default: break
            }
        }
        if localHarness { return (title, parent(path), nil) }
        return (title, nil, "cloud")
    }

    static func name(_ path: String) -> String { (path as NSString).lastPathComponent }

    /// The parent folder, with the home folder as "~" (a Mac path seen from the phone too).
    static func parent(_ path: String) -> String {
        let p = (path as NSString).deletingLastPathComponent
        if let r = p.range(of: #"^/Users/[^/]+"#, options: .regularExpression) { return "~" + p[r.upperBound...] }
        if let r = p.range(of: #"^/home/[^/]+"#, options: .regularExpression), !p.hasPrefix("/home/agent") { return "~" + p[r.upperBound...] }
        return p
    }
}

// MARK: - Moving a started session between the cloud and a Mac

/// Where a session can move (`GET /api/environments/move?sessionId=`): the
/// same chat goes on, its folder (branch, commits, changes, new files) is
/// copied to the other place and its tools act there.
struct SessionMoveOptions: Equatable {
    struct Device: Identifiable, Equatable {
        var id: String
        var name: String
        var online: Bool
        var suggested: String?
        var folders: [String]
    }

    var fromKind: String
    var fromPath: String
    var fromDeviceId: String?
    var fromDeviceName: String?
    /// Why the session cannot move now (an SSH session, an answer still running).
    var refusal: String?
    /// The session is on a Mac and can go back to the cloud.
    var cloud: Bool
    var devices: [Device]
    var progress: SessionMoveProgress?

    init(_ v: JSONValue) {
        fromKind = v["from"]?["kind"]?.string ?? "cloud"
        fromPath = v["from"]?["path"]?.string ?? ""
        fromDeviceId = v["from"]?["device"]?["id"]?.string
        fromDeviceName = v["from"]?["device"]?["name"]?.string
        refusal = v["refusal"]?.string
        cloud = v["cloud"]?.bool ?? false
        devices = (v["devices"]?.array ?? []).compactMap { d in
            guard let id = d["id"]?.string else { return nil }
            return Device(id: id, name: d["name"]?.string ?? "Mac", online: d["online"]?.bool ?? false,
                          suggested: d["suggested"]?.string, folders: (d["folders"]?.array ?? []).compactMap(\.string))
        }
        progress = v["move"].flatMap(SessionMoveProgress.init)
    }
}

/// A move under way, or its end (`move` of the options, or of a POST that is still running).
struct SessionMoveProgress: Equatable {
    var state: String
    var step: String
    var copied: Int
    var size: Int?
    var error: String?
    var result: SessionMoveResult?

    init(state: String, step: String, copied: Int = 0, size: Int? = nil) {
        self.state = state; self.step = step; self.copied = copied; self.size = size
    }

    init?(_ v: JSONValue) {
        guard let state = v["state"]?.string else { return nil }
        self.state = state
        step = v["step"]?.string ?? ""
        copied = v["copied"]?.int ?? 0
        size = v["size"]?.int
        error = v["error"]?.string
        result = v["result"].flatMap(SessionMoveResult.init)
    }

    var text: String {
        let base: String = switch step {
        case "checking": "Checking both places"
        case "packing": "Packing the folder"
        case "copying": "Copying"
        case "unpacking": "Unpacking it there"
        case "finishing": "Cleaning up the old folder"
        default: "Moving"
        }
        if step == "copying", let size, size > 0 { return "\(base) (\(min(100, copied * 100 / size))%)…" }
        return base + "…"
    }
}

/// Where a move landed.
struct SessionMoveResult: Equatable {
    var path: String
    var toKind: String
    var deviceName: String?
    var branch: String?
    var stashed: Bool
    var warnings: [String]

    init?(_ v: JSONValue) {
        guard let moved = v["moved"], let path = moved["to"]?["path"]?.string else { return nil }
        self.path = path
        toKind = moved["to"]?["kind"]?.string ?? "cloud"
        deviceName = moved["to"]?["device"]?["name"]?.string
        branch = moved["branch"]?.string
        stashed = moved["stashed"]?.bool ?? false
        warnings = (moved["warnings"]?.array ?? []).compactMap(\.string)
    }

    var summary: String {
        let place = toKind == "device" ? (deviceName ?? "the Mac") : "the cloud"
        return "Moved to \(place): \(path)\(branch.map { " on \($0)" } ?? ""). Send your next message to continue there."
    }
}

enum SessionMove {
    @MainActor static func options(_ rpc: RPCClient, sessionId: String) async throws -> SessionMoveOptions {
        do {
            return SessionMoveOptions(try await HarnessEnvironments.call {
                try await rpc.http("GET", "api/environments/move", query: ["sessionId": sessionId])
            })
        } catch let e as HarnessError where FeatureAvailability.isRouteMissing(e) {
            throw HarnessError.remote(code: "environment", message: "Install the Runners & environments plugin to move sessions.")
        } catch HarnessError.remote(code: "http-404", _) {
            throw HarnessError.remote(code: "environment", message: "This server can't move sessions yet.")
        }
    }

    /// Move the session (`to` nil: the cloud) and wait for the end, reporting each step.
    @MainActor
    static func move(_ rpc: RPCClient, sessionId: String, deviceId: String?, root: String?,
                     progress: @MainActor (SessionMoveProgress) -> Void) async throws -> SessionMoveResult {
        var to: JSONValue = .string("cloud")
        if let deviceId {
            var o: [String: JSONValue] = ["deviceId": .string(deviceId)]
            if let root, !root.isEmpty { o["root"] = .string(root) }
            to = .object(o)
        }
        let first = try await rpc.http("POST", "api/environments/move",
                                       json: ["sessionId": .string(sessionId), "to": to], timeout: 120)
        if let done = SessionMoveResult(first) { return done }
        var current = first["move"].flatMap(SessionMoveProgress.init)
        while let p = current {
            if p.state == "failed" { throw HarnessError.remote(code: "move", message: p.error ?? "The move failed.") }
            if p.state == "done", let r = p.result { return r }
            progress(p)
            try await Task.sleep(for: .milliseconds(1500))
            current = try await options(rpc, sessionId: sessionId).progress
        }
        throw HarnessError.badResponse("move")
    }
}
