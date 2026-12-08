import CryptoKit
import Darwin
import Foundation
import Observation

// MARK: - Worker: one runtime operation, as runtime-tools/worker.py

/// Runs the harness's runtime operations (preflight, read, write, list, exec,
/// cancel, pty and its controls) on this Mac, inside the folder picked for the
/// session. Mirrors `runtime-tools/worker.py`: the same request fields, the same
/// events, and the same workspace boundary (a convenience boundary, not a sandbox).
/// Blocking system calls run on their own threads, never on Swift's shared pool.
final class RunnerWorker: @unchecked Sendable {
    static let limit = 4 * 1024 * 1024
    /// Output is sent in chunks of at most this many bytes.
    static let chunk = 32 * 1024
    /// How long command output may wait to be joined with more before it is sent.
    static let execFlush = 0.05
    /// Same for a terminal, kept short so typing stays responsive.
    static let ptyFlush = 0.015
    /// A terminal stops reading its output while this much is waiting to be sent.
    static let backlogLimit = 1024 * 1024
    /// How long `pty.input` waits for a terminal that is not reading its input.
    static let inputTimeout = 10.0
    /// How long a cancel that came before its operation is remembered.
    static let tombstoneLife = 300.0

    /// Exec output past `limit` keeps only this many last bytes per stream.
    static let tailLimit = 256 * 1024

    /// A failed operation: `message` is for people, `code` (ENOENT, EISDIR,
    /// ENOTDIR, ETOOBIG, EOUTSIDE, EACCES, EINVAL, ENOSPC, EDQUOT, EROFS) for the server.
    struct Failure: Error, LocalizedError {
        var message: String
        var code: String? = nil
        var errorDescription: String? { message }
    }

    /// The stable code for an errno value, when the protocol has one.
    static func code(errno value: Int32) -> String? {
        switch value {
        case ENOENT: return "ENOENT"
        case EISDIR: return "EISDIR"
        case ENOTDIR: return "ENOTDIR"
        case EACCES, EPERM: return "EACCES"
        case EINVAL, ELOOP: return "EINVAL"
        case EFBIG: return "ETOOBIG"
        case ENOSPC: return "ENOSPC"
        case EDQUOT: return "EDQUOT"
        case EROFS: return "EROFS"
        default: return nil
        }
    }

    /// A Failure for a failed system call: "`what`: <strerror>", with its code.
    static func failure(_ what: String, errno value: Int32) -> Failure {
        Failure(message: "\(what): \(String(cString: strerror(value)))", code: code(errno: value))
    }

    /// The stable code of any error thrown by an operation: a Failure's own,
    /// or the POSIX error behind a Foundation one.
    static func code(of error: Error) -> String? {
        if let failure = error as? Failure { return failure.code }
        let ns = error as NSError
        if ns.domain == NSPOSIXErrorDomain { return code(errno: Int32(ns.code)) }
        if let underlying = ns.userInfo[NSUnderlyingErrorKey] as? NSError, underlying.domain == NSPOSIXErrorDomain {
            return code(errno: Int32(underlying.code))
        }
        guard ns.domain == NSCocoaErrorDomain else { return nil }
        switch CocoaError.Code(rawValue: ns.code) {
        case .fileNoSuchFile, .fileReadNoSuchFile: return "ENOENT"
        case .fileReadNoPermission, .fileWriteNoPermission: return "EACCES"
        case .fileReadTooLarge: return "ETOOBIG"
        case .fileWriteOutOfSpace: return "ENOSPC"
        case .fileWriteVolumeReadOnly: return "EROFS"
        default: return nil
        }
    }

    /// About how many bytes `value` takes as JSON, from its string lengths,
    /// without encoding it: each string byte counts once, or more for what
    /// JSONEncoder escapes (quote, backslash, slash, control characters), so
    /// the estimate is never below the encoded size by much. For sizing posts.
    static func estimatedSize(of value: JSONValue) -> Int {
        switch value {
        case .null: return 4
        case .bool: return 5
        case .number: return 24
        case .string(let s): return quotedSize(s)
        case .array(let a): return 2 + a.reduce(0) { $0 + estimatedSize(of: $1) + 1 }
        case .object(let o): return 2 + o.reduce(0) { $0 + quotedSize($1.key) + estimatedSize(of: $1.value) + 2 }
        }
    }

    private static func quotedSize(_ s: String) -> Int {
        var n = 2
        for b in s.utf8 {
            n += b < 0x20 ? 6 : (b == 0x22 || b == 0x5C || b == 0x2F ? 2 : 1)
        }
        return n
    }

    /// Places a session's folder can't be: these folders themselves (`exact`)
    /// or anything inside them (`tree`). Everything else the user picks is fine;
    /// paths and symlinks leading out of the picked folder are refused.
    struct Protected { var exact: [String]; var tree: [String] }
    static let system = Protected(
        exact: ["/", "/Applications", "/Users", "/Volumes", "/Network"],
        tree: ["/System", "/Library", "/usr", "/bin", "/sbin", "/private", "/etc", "/var", "/tmp", "/dev", "/cores"])
    let protected: Protected
    /// PATH for commands and tool checks: the login environment's once read
    /// (see `environment(wait:)`), else the one set here; with the known tool
    /// folders that exist added. Setting it changes only that fallback. Safe
    /// from any thread.
    var path: String {
        get {
            let (login, fallback) = envLock.withLock { (self.login?["PATH"], storedPath) }
            return Self.mergedPath(login ?? fallback, extra: Self.knownDirectories(), exists: Self.isDirectory)
        }
        set { envLock.withLock { storedPath = newValue } }
    }
    private var storedPath: String
    /// Guards `storedPath` and the login environment below.
    private let envLock = NSLock()
    /// Whether this worker reads the user's login environment (the app's does; tests don't).
    let readsLoginEnvironment: Bool
    /// The last login environment read, when one was.
    private var login: [String: String]?
    /// When the last read ended (monotonic seconds), whether or not it worked.
    private var loginReadAt: Double?
    /// The read under way, if one is: left when it ends.
    private var loginRead: DispatchGroup?
    /// Concurrent `read` and `download` operations (each holds up to 4 MiB, twice,
    /// in memory). A read running over `staleRead` seconds (stuck on a hung
    /// mount) stops counting, so stuck reads never block every later one.
    private let readGate = RunnerGate(RunnerWorker.maxReads, stale: RunnerWorker.staleRead)
    static let maxReads = 4
    static let staleRead = 60.0
    /// Running exec jobs, by request id.
    private var jobs: [String: Job] = [:]
    /// Exec jobs that ended while their group lives on (`npm run dev &`), by
    /// request id: still reached by `cancel` and `cancelAll`.
    private var lingering: [String: Lingering] = [:]

    /// A group left running by an ended exec job; `start` is its leader's
    /// start time, so a reused pgid is never signalled.
    private struct Lingering: Sendable { var pgid: pid_t; var start: UInt64 }
    /// Open terminals (pty operations), by request id.
    private var ptys: [String: Terminal] = [:]
    /// Cancels that arrived before their operation registered, by id, with when they came.
    private var tombstones: [String: Double] = [:]
    /// Bumped by `cancelAll`: an operation that began before it must not start anything.
    private var epoch = 0
    private var epochReason = ""
    private let lock = NSLock()

    final class Job: @unchecked Sendable {
        let pid: pid_t
        var reason: String?
        var stoppedAt: Double?
        init(pid: pid_t) { self.pid = pid }
    }

    /// One interactive terminal: a login shell on a pseudo-terminal.
    final class Terminal: @unchecked Sendable {
        let id: String
        let pid: pid_t
        let master: Int32
        /// Guards the master descriptor: writes, ioctls and closing.
        private let io = NSLock()
        private var closed = false
        private let state = NSLock()
        private var stopping = false
        private var reaped = false
        private var why: String?
        /// Wakes the reader blocked in poll(2) (a stop or a hang-up): a byte on this pipe.
        private let wakeRead: Int32, wakeWrite: Int32
        /// Wakes the supervisor: the shell exited, or a hang-up began.
        let events = DispatchSemaphore(value: 0)

        init(id: String, pid: pid_t, master: Int32) {
            self.id = id; self.pid = pid; self.master = master
            var fds: [Int32] = [-1, -1]
            if pipe(&fds) == 0 {
                for fd in fds {
                    _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
                    _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
                }
            } else {
                fds = [-1, -1]
            }
            wakeRead = fds[0]; wakeWrite = fds[1]
        }

        /// Closed only here, once nothing can call `wake` any more.
        deinit {
            if wakeRead >= 0 { Darwin.close(wakeRead) }
            if wakeWrite >= 0 { Darwin.close(wakeWrite) }
        }

        /// The reader's wake descriptor, -1 when the pipe could not be made.
        var wakeFd: Int32 { wakeRead }

        /// Wakes the reader; a full pipe means it is already due to wake.
        func wake() {
            guard wakeWrite >= 0 else { return }
            var byte: UInt8 = 1
            _ = Darwin.write(wakeWrite, &byte, 1)
        }

        /// Empties the wake pipe (the reader, after poll said it is readable).
        func drainWake() {
            guard wakeRead >= 0 else { return }
            var buf = [UInt8](repeating: 0, count: 64)
            while Darwin.read(wakeRead, &buf, 64) > 0 {}
        }

        /// Runs `body` with the master, unless the terminal has closed.
        func withMaster<T>(_ body: (Int32) throws -> T) throws -> T {
            io.lock(); defer { io.unlock() }
            guard !closed else { throw Failure(message: "This terminal has closed.") }
            return try body(master)
        }

        /// Closes the master once; callers make sure the reader has ended first.
        func closeMaster() {
            io.lock(); defer { io.unlock() }
            guard !closed else { return }
            closed = true
            Darwin.close(master)
        }

        var isStopping: Bool { state.lock(); defer { state.unlock() }; return stopping }
        func stopReading() { state.lock(); stopping = true; state.unlock(); wake() }
        var reason: String? { state.lock(); defer { state.unlock() }; return why }
        /// When the hang-up began, if it has.
        var hungUpAt: Double? { state.lock(); defer { state.unlock() }; return hangUpTime }
        private var hangUpTime: Double?
        /// Records why the terminal is being closed; false if it already was.
        func mark(_ reason: String) -> Bool {
            state.lock()
            guard why == nil else { state.unlock(); return false }
            why = reason
            hangUpTime = RunnerWorker.now()
            state.unlock()
            // The supervisor times the release from now; the reader stops
            // holding back for a backlog (see `pump`).
            events.signal()
            wake()
            return true
        }

        /// waitpid(WNOHANG) on the shell, with errno. Done under the state lock,
        /// so `signalGroup` can never signal the shell's group id once it is reaped.
        func reap(_ status: inout Int32) -> (pid: pid_t, error: Int32) {
            state.lock(); defer { state.unlock() }
            let r = waitpid(pid, &status, WNOHANG)
            let error = r == -1 ? errno : 0
            if r == pid || (r == -1 && error == ECHILD) { reaped = true }
            return (r, error)
        }

        /// Signals process group `group` (the shell's when 0), unless the shell has been reaped.
        func signalGroup(_ signal: Int32, group: pid_t = 0) {
            state.lock(); defer { state.unlock() }
            guard !reaped else { return }
            kill(group > 0 ? -group : -pid, signal)
        }
    }

    /// `loginEnvironment`: read the user's login environment now (on a thread
    /// of its own) and again every `environmentLife` seconds; `path` is the
    /// PATH used until a read works, or always when not reading one.
    init(protected: Protected = RunnerWorker.system, path: String = RunnerWorker.fallbackPath, shell: String? = nil,
         activityInterval: Double = 2.0, children: RunnerChildren? = nil, loginEnvironment: Bool = false) {
        self.protected = protected
        self.storedPath = path
        self.shell = shell
        self.activityInterval = activityInterval
        self.children = children
        self.readsLoginEnvironment = loginEnvironment
        if loginEnvironment { refreshEnvironment() }
    }

    /// Where the process groups of running jobs and terminals are recorded, so
    /// the next launch can end them after a crash; nil records nothing (tests).
    let children: RunnerChildren?

    /// The shell terminals run; nil for the user's login shell (tests pass one).
    let shell: String?
    /// How often, in seconds, an open terminal checks whether a program runs
    /// in its foreground (tests pass a shorter one).
    let activityInterval: Double

    /// Running exec jobs only.
    var jobCount: Int { lock.withLock { jobs.count } }

    /// Running exec jobs plus open terminals.
    var activeCount: Int { lock.withLock { jobs.count + ptys.count } }

    /// Seconds on a clock that does not advance while the Mac sleeps (as time.monotonic).
    static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000_000 }

    // MARK: Paths

    /// `root` resolved (symlinks too): an existing folder, not a system location.
    func resolveRoot(_ root: String) throws -> URL {
        let missing = "Choose an existing workspace directory other than /."
        guard let real = Self.realpath(root) else { throw Failure(message: missing, code: "ENOENT") }
        var dir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: real, isDirectory: &dir) else { throw Failure(message: missing, code: "ENOENT") }
        guard dir.boolValue else { throw Failure(message: missing, code: "ENOTDIR") }
        guard real != "/" else { throw Failure(message: missing, code: "EINVAL") }
        let system = protected.exact.contains(real) || protected.tree.contains { Self.contains($0, real) }
        guard !system else { throw Failure(message: "Choose a folder of yours: \(real) is a system location.", code: "EINVAL") }
        return URL(fileURLWithPath: real)
    }

    /// A path inside `root`, symlinks resolved; `mustExist: false` resolves the
    /// deepest existing parent and appends the rest.
    func target(_ path: String, root: URL, mustExist: Bool = true) throws -> URL {
        let joined = path.hasPrefix("/") ? path : root.path + "/" + path
        let resolved: String
        if let real = Self.realpath(joined) {
            resolved = real
        } else if mustExist {
            let error = errno
            let code = error == ENOTDIR || error == EACCES || error == EPERM || error == ELOOP ? Self.code(errno: error) : "ENOENT"
            throw Failure(message: "No such file or folder: \(path)", code: code)
        } else {
            // Resolve the deepest existing ancestor, then add the missing components.
            var head = URL(fileURLWithPath: joined).standardizedFileURL
            var tail: [String] = []
            while Self.realpath(head.path) == nil, head.path != "/" {
                tail.insert(head.lastPathComponent, at: 0)
                head.deleteLastPathComponent()
            }
            var base = Self.realpath(head.path) ?? head.path
            for part in tail where part != "." { base = base == "/" ? "/" + part : base + "/" + part }
            resolved = base
        }
        guard Self.contains(root.path, resolved) else { throw Failure(message: "Path leaves the configured workspace.", code: "EOUTSIDE") }
        return URL(fileURLWithPath: resolved)
    }

    static func contains(_ root: String, _ path: String) -> Bool {
        path == root || path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
    }

    static func realpath(_ path: String) -> String? {
        guard let p = Darwin.realpath(path, nil) else { return nil }
        defer { free(p) }
        return String(cString: p)
    }

    static func relative(_ url: URL, to root: URL) -> String {
        let p = url.path, r = root.path
        if p == r { return "." }
        return String(p.dropFirst(r.count + 1))
    }

    // MARK: Login environment

    /// PATH until the login environment has been read (or when it cannot be).
    static let fallbackPath = "/usr/bin:/bin:/usr/sbin:/sbin"
    /// How long a login environment read is used before it is read again.
    static let environmentLife = 15.0 * 60
    /// How long reading one may take, and how long the first exec waits for it.
    static let environmentTimeout = 10.0
    /// Variables of the reading shell itself, never passed on.
    static let shellOnlyVariables: Set<String> = ["PWD", "OLDPWD", "SHLVL", "_", "TERM", "TERM_PROGRAM",
                                                  "TERM_PROGRAM_VERSION", "TERM_SESSION_ID", "COLORTERM"]

    /// Tool folders added to PATH when they exist and it lacks them.
    static func knownDirectories() -> [String] {
        ["/opt/homebrew/bin", "/usr/local/bin", NSHomeDirectory() + "/.local/bin"]
    }

    static func isDirectory(_ path: String) -> Bool {
        var info = stat()
        return stat(path, &info) == 0 && info.st_mode & S_IFMT == S_IFDIR
    }

    /// `path` with each of `extra` that `exists` appended, when not already in it.
    static func mergedPath(_ path: String, extra: [String], exists: (String) -> Bool) -> String {
        var parts = path.split(separator: ":").map(String.init).filter { !$0.isEmpty }
        for dir in extra where !parts.contains(dir) && exists(dir) { parts.append(dir) }
        return parts.joined(separator: ":")
    }

    /// The environment `env -0` printed between `begin` and `end` in `output`
    /// (whatever the profile prints around them is ignored), without the
    /// reading shell's own variables; nil when the markers are missing or
    /// nothing usable is between them.
    static func parseEnvironment(_ output: [UInt8], begin: String, end: String) -> [String: String]? {
        let opening = Array(begin.utf8), closing = Array(end.utf8)
        guard let from = find(opening, in: output, from: 0).map({ $0 + opening.count }),
              let to = find(closing, in: output, from: from) else { return nil }
        var env: [String: String] = [:]
        for entry in output[from..<to].split(separator: 0, omittingEmptySubsequences: true) {
            guard let eq = entry.firstIndex(of: UInt8(ascii: "=")), eq > entry.startIndex else { continue }
            let key = String(decoding: entry[entry.startIndex..<eq], as: UTF8.self)
            guard !shellOnlyVariables.contains(key) else { continue }
            env[key] = String(decoding: entry[(eq + 1)...], as: UTF8.self)
        }
        return env["PATH"] == nil ? nil : env
    }

    /// The first index of `needle` in `hay` at or after `from`.
    private static func find(_ needle: [UInt8], in hay: [UInt8], from: Int) -> Int? {
        guard !needle.isEmpty, hay.count >= needle.count, from <= hay.count - needle.count else { return nil }
        var i = from
        while i <= hay.count - needle.count {
            if hay[i] == needle[0], hay[i..<(i + needle.count)].elementsEqual(needle) { return i }
            i += 1
        }
        return nil
    }

    /// The user's whole login environment, as a new Terminal window has it:
    /// their own shell run as a login and interactive one (`-l -i -c`, so
    /// .zprofile and .zshrc, or bash's and fish's equivalents, set up nvm,
    /// conda, pyenv and the rest), printing `env -0` between unique markers,
    /// stdin /dev/null, TERM=dumb, in a session of its own (no controlling
    /// terminal, so it can never stop on SIGTTIN), each try given up on after
    /// `timeout` seconds. When a try gives nothing usable (an `exec fish` or
    /// `exec tmux` in .zshrc, an rc file that hangs), the next of
    /// `loginAttempts` is tried. `run` runs one argv and returns its stdout
    /// (tests pass their own). Blocks: call it off the shared pool.
    static func readLoginEnvironment(shell: String, timeout: Double = environmentTimeout,
                                     run: (([String]) -> [UInt8])? = nil) -> [String: String]? {
        let tag = UUID().uuidString
        let begin = "__VERTEX_ENV_BEGIN_\(tag)__", end = "__VERTEX_ENV_END_\(tag)__"
        // Plain `printf '%s' '...'; cmd; ...`: the same in sh, bash, zsh, fish and tcsh.
        let script = "printf '%s' '\(begin)'; /usr/bin/env -0; printf '%s' '\(end)'"
        var env = ProcessInfo.processInfo.environment
        env["TERM"] = "dumb"
        let shellEnv = env
        let runOne: ([String]) -> [UInt8] = run ?? { argv in
            capture(argv, cwd: NSHomeDirectory(), env: shellEnv, timeout: timeout, newSession: true).out
        }
        for argv in loginAttempts(shell: shell) {
            if let read = parseEnvironment(runOne(argv + [script]), begin: begin, end: end) { return read }
        }
        return nil
    }

    /// The ways to read the login environment, in order, each to be followed by
    /// the script: the user's shell as a login and interactive one, then as a
    /// login one only, then /bin/zsh as a login one. csh and tcsh take `-l`
    /// only as their sole flag: for them, a plain `-c` (which reads .cshrc or
    /// .tcshrc), then /bin/zsh.
    static func loginAttempts(shell: String) -> [[String]] {
        let name = (shell as NSString).lastPathComponent
        let fallback = ["/bin/zsh", "-l", "-c"]
        var attempts: [[String]] = name == "csh" || name == "tcsh"
            ? [[shell, "-c"]]
            : [[shell, "-l", "-i", "-c"], [shell, "-l", "-c"]]
        if !attempts.contains(fallback) { attempts.append(fallback) }
        return attempts
    }

    /// PATH of a login environment read now (blocks up to 10 s), for callers
    /// that want only that; workers made with `loginEnvironment: true` keep
    /// their own up to date instead.
    static func loginPath() -> String {
        let read = readLoginEnvironment(shell: loginShell())?["PATH"] ?? fallbackPath
        return mergedPath(read, extra: knownDirectories(), exists: isDirectory)
    }

    /// Starts reading the login environment again, unless a read is under way;
    /// the group of that read (left when it ends), or nil when this worker does
    /// not read one.
    @discardableResult
    func refreshEnvironment() -> DispatchGroup? {
        guard readsLoginEnvironment else { return nil }
        let (group, started) = envLock.withLock { () -> (DispatchGroup, Bool) in
            if let loginRead { return (loginRead, false) }
            let group = DispatchGroup()
            group.enter()
            loginRead = group
            return (group, true)
        }
        guard started else { return group }
        let shell = Self.loginShell()
        Thread.detachNewThread { [self] in
            let env = Self.readLoginEnvironment(shell: shell)
            envLock.withLock {
                if let env { login = env }
                loginReadAt = Self.now()
                loginRead = nil
            }
            group.leave()
        }
        return group
    }

    /// The environment commands start from: the login environment when one
    /// has been read, else the app's own; PATH as `path`. Only before the
    /// very first read has ended (none has, but one is under way), waits up
    /// to `wait` seconds for it; never for a later refresh. A read older than
    /// `environmentLife` starts a new one (this call uses the old).
    /// Blocks when `wait` > 0: call it off the shared pool.
    func environment(wait: Double = 0) -> [String: String] {
        let (read, pending, readAt) = envLock.withLock { (login, loginRead, loginReadAt) }
        var env = read
        if env == nil, readAt == nil, let pending, wait > 0 {
            _ = pending.wait(timeout: .now() + wait)
            env = envLock.withLock { login }
        }
        if let readAt, Self.now() - readAt > Self.environmentLife { refreshEnvironment() }
        var result = env ?? ProcessInfo.processInfo.environment
        result["PATH"] = path
        return result
    }

    /// Reads the environment again after a tool was not found (a nvm or conda
    /// change since the last read), at most every 30 s, waiting up to 10 s;
    /// true when a new read ended.
    private func refreshAfterMiss() -> Bool {
        guard readsLoginEnvironment else { return false }
        let recent = envLock.withLock { loginReadAt.map { Self.now() - $0 < 30 } ?? false }
        guard !recent, let group = refreshEnvironment() else { return false }
        return group.wait(timeout: .now() + Self.environmentTimeout) == .success
    }

    // MARK: Operations

    /// Runs one request, calling `emit` for each event; always ends with one
    /// `result` or `error` event. `backlog`, when given, says how many bytes of
    /// this operation's events are still waiting to be sent: a terminal stops
    /// reading output while it is over `backlogLimit`.
    func handle(_ req: JSONValue, backlog: (@Sendable () -> Int)? = nil, emit: @escaping @Sendable (JSONValue) -> Void) async {
        let epoch = lock.withLock { self.epoch }
        do {
            try await run(req, epoch: epoch, backlog: backlog, emit: emit)
        } catch {
            var event: [String: JSONValue] = ["type": "error", "error": .string(String(error.localizedDescription.prefix(1000)))]
            if let code = Self.code(of: error) { event["code"] = .string(code) }
            emit(.object(event))
        }
    }

    private func run(_ req: JSONValue, epoch: Int, backlog: (@Sendable () -> Int)?,
                     emit: @escaping @Sendable (JSONValue) -> Void) async throws {
        let action = req["action"]?.string ?? ""
        if action == "cancel" {
            // Cancel needs no workspace check: it only stops a job this app started.
            // `stopped`: a running exec or open terminal with this id was signalled
            // (it posts its own final event); false when nothing with it runs here.
            let stopped = cancel(req["id"]?.string ?? "")
            emit(["type": "result", "requested": true, "stopped": .bool(stopped)])
            return
        }
        if action == "pty.input" || action == "pty.resize" || action == "pty.signal" {
            // Only an open terminal of this app: no workspace check, so a hung
            // mount under the folder never stops typing into a terminal.
            try await Self.blocking { try self.terminalControl(req, action: action) }
            emit(["type": "result", "ok": true])
            return
        }
        let rootPath = req["root"]?.string ?? ""
        let root = try await Self.blocking { try self.resolveRoot(rootPath) }
        switch action {
        case "preflight":
            let tools = req["tools"]?.array?.compactMap(\.string) ?? []
            emit(try await Self.blocking { self.preflight(root: root, tools: tools) })
        case "read", "download":
            // At most `maxReads` at once: each holds the file and its base64 in memory.
            let ticket = await readGate.enter()
            defer { readGate.leave(ticket) }
            emit(try await Self.blocking { try self.readFile(req, root: root) })
        case "write":
            emit(try await Self.blocking { () throws -> JSONValue in
                // A write that began before cancelAll changes nothing.
                if let refused = self.lock.withLock({ self.refusal(epoch: epoch) }) { throw refused }
                return try self.writeFile(req, root: root)
            })
        case "list":
            emit(try await Self.blocking { try self.list(req, root: root) })
        case "stat":
            emit(try await Self.blocking { try self.statPath(req, root: root) })
        case "exec":
            try await exec(req, root: root, epoch: epoch, emit: emit)
        case "pty":
            try await openTerminal(req, root: root, epoch: epoch, backlog: backlog, emit: emit)
        default:
            throw Failure(message: "Unknown runtime operation.", code: "EINVAL")
        }
    }

    /// Runs blocking work on a GCD thread and waits for it without holding a pool thread.
    static func blocking<T: Sendable>(_ body: @escaping @Sendable () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<T, Error>) in
            DispatchQueue.global(qos: .userInitiated).async { c.resume(with: Result(catching: body)) }
        }
    }

    /// Runs long blocking work (a job's whole life) on a thread of its own.
    static func onThread<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { (c: CheckedContinuation<T, Never>) in
            Thread.detachNewThread { c.resume(returning: body()) }
        }
    }

    /// `read`: the whole file (at most 4 MiB), or with `offset` and/or `length`
    /// (1 byte to 4 MiB) that byte range of a file of any size. The result
    /// gives the file's total `size` and the `offset` actually read from.
    private func readFile(_ req: JSONValue, root: URL) throws -> JSONValue {
        let path = req["path"]?.string ?? ""
        let url = try target(path, root: root)
        // Opened first, then checked and read through the same descriptor, so
        // what is checked is what is read. O_NONBLOCK: a FIFO swapped in cannot
        // hang the open (it is then refused as not a regular file).
        let fd = Darwin.open(url.path, O_RDONLY | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { throw Self.failure("Could not read \(path)", errno: errno) }
        defer { Darwin.close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw Self.failure("Could not read \(path)", errno: errno) }
        let notAFile = "Choose a regular file of at most 4 MiB."
        switch info.st_mode & S_IFMT {
        case S_IFREG: break
        case S_IFDIR: throw Failure(message: notAFile, code: "EISDIR")
        default: throw Failure(message: notAFile, code: "EINVAL")
        }
        let size = max(0, Int(info.st_size))
        let offset = try Self.byteField(req, "offset", min: 0, max: Int.max)
        let length = try Self.byteField(req, "length", min: 1, max: Self.limit)
        let start: Int, count: Int
        if offset == nil, length == nil {
            guard size <= Self.limit else {
                throw Failure(message: "This file is over 4 MiB: read it in parts with offset and length.", code: "ETOOBIG")
            }
            start = 0
            count = size
        } else {
            start = min(offset ?? 0, size)
            count = min(length ?? Self.limit, size - start)
        }
        let data = try Self.readBytes(fd, offset: start, count: count, name: path)
        return ["type": "result", "path": .string(Self.relative(url, to: root)), "size": .number(Double(size)),
                "offset": .number(Double(start)), "base64": .string(data.base64EncodedString())]
    }

    /// An optional whole-number field of `req` within `min...max`; nil when absent
    /// or null. As worker.py, only a JSON number with no fractional part counts:
    /// 1.5, true and "10" are refused.
    private static func byteField(_ req: JSONValue, _ name: String, min: Int, max: Int) throws -> Int? {
        guard let value = req[name], !value.isNull else { return nil }
        guard let n = value.double.flatMap({ Int(exactly: $0) }), n >= min, n <= max else {
            let range = max == Int.max ? "of at least \(min)" : "from \(min) to \(max)"
            throw Failure(message: "\(name) must be a whole number \(range).", code: "EINVAL")
        }
        return n
    }

    /// Up to `count` bytes of the open file `fd` from `offset` (fewer if it
    /// ends sooner), with pread(2). Blocks: call it off the shared pool.
    static func readBytes(_ fd: Int32, offset: Int, count: Int, name: String) throws -> Data {
        var data = Data(count: count)
        var done = 0
        var failed: Int32 = 0
        data.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) -> Void in
            guard let base = raw.baseAddress else { return }
            while done < count {
                let n = pread(fd, base + done, count - done, off_t(offset + done))
                if n > 0 { done += n; continue }
                if n < 0, errno == EINTR { continue }
                if n < 0 { failed = errno }
                return  // 0: the file ended sooner (it shrank since)
            }
        }
        if failed != 0 { throw failure("Could not read \(name)", errno: failed) }
        if done < count { data.count = done }
        return data
    }

    /// `stat`: what `path` is (symlinks inside the workspace resolved, as for
    /// `read`): its kind, size, modification time in ms and permission bits.
    private func statPath(_ req: JSONValue, root: URL) throws -> JSONValue {
        let path = req["path"]?.string ?? "."
        let url = try target(path, root: root)
        var info = stat()
        guard lstat(url.path, &info) == 0 else { throw Self.failure("Could not stat \(path)", errno: errno) }
        let kind: String
        switch info.st_mode & S_IFMT {
        case S_IFREG: kind = "file"
        case S_IFDIR: kind = "directory"
        case S_IFLNK: kind = "symlink"
        default: kind = "other"
        }
        let mtime = Double(info.st_mtimespec.tv_sec) * 1000 + Double(info.st_mtimespec.tv_nsec) / 1_000_000
        // The file's type goes in `kind`: `type` is the event's own ("result").
        return ["type": "result", "path": .string(Self.relative(url, to: root)), "kind": .string(kind),
                "size": .number(Double(info.st_size)), "mtimeMs": .number(mtime),
                "mode": .number(Double(info.st_mode & 0o7777))]
    }

    /// Writes through a temporary file in the same folder, then rename(2), as
    /// os.replace: the target must be a regular file or nothing (never a folder),
    /// and an existing file keeps its permissions.
    private func writeFile(_ req: JSONValue, root: URL) throws -> JSONValue {
        let message = "File is too large or not a file path."
        let refused = Failure(message: message, code: "EISDIR")
        guard let data = Data(base64Encoded: req["base64"]?.string ?? "") else { throw Failure(message: message, code: "EINVAL") }
        guard data.count <= Self.limit else { throw Failure(message: message, code: "ETOOBIG") }
        let path = req["path"]?.string ?? ""
        var url = try target(path, root: root, mustExist: false)
        guard url.path != root.path else { throw refused }
        // The folders this write creates, deepest first: removed again if it fails.
        var created: [String] = []
        var folder = url.deletingLastPathComponent().path
        var probe = stat()
        while Self.contains(root.path, folder), folder != root.path, lstat(folder, &probe) != 0, errno == ENOENT {
            created.append(folder)
            folder = (folder as NSString).deletingLastPathComponent
        }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            // Re-resolve after creating folders, so an existing symlink cannot leave the root.
            url = try target(path, root: root, mustExist: false)
            guard url.path != root.path else { throw refused }
            return try replaceFile(url, with: data, keepingModeOf: path, tag: req["id"]?.string ?? "", root: root)
        } catch {
            for dir in created { _ = rmdir(dir) }  // only empty ones go
            throw error
        }
    }

    /// The rest of `writeFile`: the temporary file, its bytes and mode, the rename.
    private func replaceFile(_ url: URL, with data: Data, keepingModeOf path: String, tag id: String, root: URL) throws -> JSONValue {
        let message = "File is too large or not a file path."
        let refused = Failure(message: message, code: "EISDIR")
        var info = stat()
        var keepMode: mode_t?
        if lstat(url.path, &info) == 0 {
            guard info.st_mode & S_IFMT == S_IFREG else {
                throw info.st_mode & S_IFMT == S_IFDIR ? refused : Failure(message: message, code: "EINVAL")
            }
            keepMode = info.st_mode & 0o7777
        } else if errno != ENOENT {
            throw Self.failure("Could not write \(path)", errno: errno)
        }

        var tag = String(id.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }.prefix(64))
        if tag.isEmpty { tag = UUID().uuidString }
        // Hidden, next to the file: ".<name>.vertex-<id>.tmp", the name cut to keep under NAME_MAX.
        var stem = url.lastPathComponent
        while stem.utf8.count > 160 { stem.removeLast() }
        let temp = url.deletingLastPathComponent().path + "/." + stem + ".vertex-" + tag + ".tmp"
        // A new file gets 0666 less the umask, like any other new file.
        var fd = Darwin.open(temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o666)
        if fd < 0, errno == ENOENT {
            // Its folder was just removed by another write into the same new
            // folder that failed (it removes the folders it created, when empty):
            // make it again, once.
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            fd = Darwin.open(temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o666)
        }
        guard fd >= 0 else { throw Self.failure("Could not write \(path)", errno: errno) }
        var failure: Int32 = 0
        if let keepMode, fchmod(fd, keepMode) != 0 { failure = errno }
        if failure == 0 {
            data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Void in
                guard let base = raw.baseAddress else { return }
                var offset = 0
                while offset < raw.count {
                    let n = Darwin.write(fd, base + offset, raw.count - offset)
                    if n > 0 { offset += n; continue }
                    if n < 0, errno == EINTR { continue }
                    failure = n < 0 ? errno : EIO
                    return
                }
            }
        }
        if Darwin.close(fd) != 0, failure == 0, errno != EINTR { failure = errno }
        if failure == 0, Darwin.rename(temp, url.path) != 0 { failure = errno }
        if failure != 0 {
            unlink(temp)
            throw Self.failure("Could not write \(path)", errno: failure)
        }
        return ["type": "result", "path": .string(Self.relative(url, to: root)), "size": .number(Double(data.count))]
    }

    private func list(_ req: JSONValue, root: URL) throws -> JSONValue {
        let path = req["path"]?.string ?? "."
        let url = try target(path, root: root)
        var info = stat()
        guard stat(url.path, &info) == 0 else { throw Self.failure("Could not list \(path)", errno: errno) }
        guard info.st_mode & S_IFMT == S_IFDIR else { throw Failure(message: "Not a folder: \(path)", code: "ENOTDIR") }
        let names = try FileManager.default.contentsOfDirectory(atPath: url.path).sorted()
        let entries: [JSONValue] = names.prefix(500).map { name in
            let item = url.appending(path: name).path
            let attrs = (try? FileManager.default.attributesOfItem(atPath: item)) ?? [:]
            let kind: String = switch attrs[.type] as? FileAttributeType {
            case .typeSymbolicLink: "symlink"
            case .typeDirectory: "directory"
            default: "file"
            }
            return ["name": .string(name), "type": .string(kind), "size": .number(Double(attrs[.size] as? Int ?? 0))]
        }
        return ["type": "result", "entries": .array(entries), "truncated": .bool(entries.count == 500)]
    }

    /// Blocks (up to 10 s for the login environment, 10 s for git): call it off the shared pool.
    private func preflight(root: URL, tools: [String]) -> JSONValue {
        var checks: [JSONValue] = [["kind": "workspace", "name": .string(root.path), "status": "ready",
                                    "message": "Workspace exists on the selected runner."]]
        var env = environment(wait: Self.environmentTimeout)
        var found = tools.map { Self.which($0, path: env["PATH"] ?? "") }
        // A tool missing may be one installed since the environment was read: read it again once.
        if found.contains(where: { $0 == nil }), refreshAfterMiss() {
            env = environment()
            found = tools.map { Self.which($0, path: env["PATH"] ?? "") }
        }
        for (tool, path) in zip(tools, found) {
            checks.append(["kind": "tool", "name": .string(tool), "status": .string(path == nil ? "failed" : "ready"),
                           "message": .string(path ?? "Install \(tool) on this runner.")])
        }
        // As worker.py: only when git is installed, and for at most 10 seconds.
        var top: String?
        if let git = Self.which("git", path: env["PATH"] ?? "") {
            let run = Self.capture([git, "-C", root.path, "rev-parse", "--show-toplevel"], cwd: root.path,
                                   env: env, timeout: 10)
            if run.code == 0 { top = String(decoding: run.out, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) }
        }
        checks.append(["kind": "repository", "name": "git", "status": .string(top != nil ? "ready" : "unknown"),
                       "message": .string(top ?? "This folder has no readable Git repository.")])
        let ready = !checks.contains { $0["status"]?.string == "failed" }
        return ["type": "result", "checks": .array(checks), "ready": .bool(ready)]
    }

    /// The first executable regular file named `tool` on `path` (never a folder).
    static func which(_ tool: String, path: String) -> String? {
        guard !tool.isEmpty, !tool.contains("/") else { return nil }
        for dir in path.split(separator: ":") where dir.hasPrefix("/") {
            let p = "\(dir)/\(tool)"
            var info = stat()
            if stat(p, &info) == 0, info.st_mode & S_IFMT == S_IFREG, access(p, X_OK) == 0 { return p }
        }
        return nil
    }

    /// Runs a short command and returns its exit code (nil if it timed out or
    /// could not start) and its stdout (at most 1 MiB). Blocks: call it off the shared pool.
    /// `newSession`: the command starts a session of its own (no controlling terminal).
    static func capture(_ argv: [String], cwd: String, env: [String: String], timeout: Double,
                        newSession: Bool = false) -> (code: Int32?, out: [UInt8]) {
        guard let child = try? spawn(argv, cwd: cwd, env: env, newSession: newSession) else { return (nil, []) }
        let deadline = now() + timeout
        let fds = [child.stdout, child.stderr]
        var open = [true, true]
        var out: [UInt8] = []
        let size = 16384
        var buf = [UInt8](repeating: 0, count: size)
        var status: Int32 = 0
        var code: Int32?
        var exitedAt: Double?
        // Read while waiting, so a chatty command never blocks on a full pipe; stop
        // 0.5 s after it exits even if a descendant still holds a pipe.
        while now() < deadline {
            if exitedAt == nil {
                let r = waitpid(child.pid, &status, WNOHANG)
                if r == child.pid {
                    code = exitCode(status)
                    exitedAt = now()
                } else if r == -1, errno != EINTR {
                    exitedAt = now()  // reaped elsewhere: the code is unknown
                }
            }
            if let exitedAt, !(open[0] || open[1]) || now() - exitedAt > 0.5 { break }
            if !(open[0] || open[1]) {
                usleep(20_000)
                continue
            }
            var pfds = fds.indices.filter { open[$0] }.map { pollfd(fd: fds[$0], events: Int16(POLLIN), revents: 0) }
            _ = poll(&pfds, nfds_t(pfds.count), 50)
            for i in fds.indices where open[i] {
                for _ in 0..<16 {
                    let n = Darwin.read(fds[i], &buf, size)
                    if n > 0 {
                        if i == 0, out.count < 1024 * 1024 { out.append(contentsOf: buf[0..<n]) }
                        continue
                    }
                    if n < 0, errno == EINTR { continue }
                    if n < 0, errno == EAGAIN { break }
                    open[i] = false
                    Darwin.close(fds[i])
                    break
                }
            }
        }
        for i in fds.indices where open[i] { Darwin.close(fds[i]) }
        if exitedAt == nil {
            // Timed out: kill its group and reap it on a thread of its own, so a
            // process stuck in the kernel (a hung mount) never holds this caller.
            kill(-child.pid, SIGKILL)
            let pid = child.pid
            Thread.detachNewThread {
                var status: Int32 = 0
                while waitpid(pid, &status, 0) == -1, errno == EINTR {}
            }
        }
        return (code, out)
    }

    /// An exit code as worker.py reports it: the code, or -(signal) when killed by one.
    static func exitCode(_ status: Int32) -> Int32 {
        let signal = status & 0x7f
        return signal == 0 ? (status >> 8) & 0xff : -signal
    }

    /// The length of `bytes[0..<end]` without a trailing, incomplete UTF-8 character.
    static func utf8Boundary(_ bytes: [UInt8], end: Int) -> Int {
        var i = end - 1
        let first = max(0, end - 4)
        while i >= first {
            let b = bytes[i]
            if b & 0xC0 != 0x80 {
                let need: Int = b >= 0xF0 ? 4 : b >= 0xE0 ? 3 : b >= 0xC0 ? 2 : 1
                return i + need > end ? i : end
            }
            i -= 1
        }
        return end
    }

    // MARK: Cancel

    /// Stops the exec job or hangs up the terminal with this id. When nothing
    /// has that id yet, the cancel is remembered for a few minutes and honoured
    /// when the operation registers. True when a running job or open terminal
    /// was found and signalled; false when nothing with this id runs (ended,
    /// never started here, or only queued: a queued exec taken out of the line
    /// posts its own final `cancelled` result).
    /// An exec job that already ended but left its group running (`npm run
    /// dev &`) is stopped too: that group is signalled, with no new event.
    @discardableResult
    func cancel(_ id: String) -> Bool {
        let (job, terminal, left) = lock.withLock { () -> (Job?, Terminal?, Lingering?) in
            let running = jobs[id]
            let open = ptys[id]
            let left = running == nil ? lingering.removeValue(forKey: id) : nil
            if running == nil, open == nil, left == nil, !id.isEmpty {
                pruneTombstones()
                tombstones[id] = Self.now()
            }
            return (running, open, left)
        }
        if let job { stop(job, "cancelled") }
        if let terminal { hangUp(terminal, "cancelled") }
        let ended = left.map { Self.stopLingering($0) } ?? false
        return job != nil || terminal != nil || ended
    }

    /// Stops every exec job and hangs up every terminal; each running `handle`
    /// then ends with its usual final event. Operations still starting up end
    /// with an error saying `reason` instead of starting anything. Groups left
    /// running by ended exec jobs are stopped too.
    func cancelAll(reason: String) {
        let (running, terminals, left) = lock.withLock { () -> ([Job], [Terminal], [Lingering]) in
            epoch += 1
            epochReason = reason
            let left = Array(lingering.values)
            lingering.removeAll()
            return (Array(jobs.values), Array(ptys.values), left)
        }
        for job in running { stop(job, "cancelled") }
        for terminal in terminals { hangUp(terminal, "cancelled") }
        for group in left { Self.stopLingering(group) }
    }

    /// Records `group`, left running by the ended job `id`, forgetting those
    /// whose group has gone since (their pgid may be reused).
    private func keepLingering(_ id: String, _ group: Lingering) {
        lock.withLock {
            lingering = lingering.filter { Self.isStill($0.value) }
            lingering[id] = group
        }
    }

    /// Whether `group` still exists with only processes started at or after its
    /// leader (one older means its pgid was reused).
    private static func isStill(_ group: Lingering) -> Bool {
        let members = RunnerChildren.groupMembers(group.pgid)
        return !members.isEmpty && members.allSatisfy { $0.start >= group.start }
    }

    /// SIGTERM to a lingering group, SIGKILL 2 s later to what is left, then
    /// its drained pipes are closed. False when the group was already gone.
    @discardableResult
    private static func stopLingering(_ group: Lingering) -> Bool {
        guard isStill(group) else {
            RunnerDrainer.shared.closeGroup(group.pgid)
            return false
        }
        killpg(group.pgid, SIGTERM)
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) {
            if Self.isStill(group) { killpg(group.pgid, SIGKILL) }
            RunnerDrainer.shared.closeGroup(group.pgid)
        }
        return true
    }

    /// Call with `lock` held.
    private func pruneTombstones() {
        let now = Self.now()
        tombstones = tombstones.filter { now - $0.value < Self.tombstoneLife }
        if tombstones.count > 1000 {
            let oldest = tombstones.sorted { $0.value < $1.value }.prefix(tombstones.count - 1000)
            for (id, _) in oldest { tombstones[id] = nil }
        }
    }

    /// Call with `lock` held: whether a cancel for `id` is waiting (and forget it).
    private func takeTombstone(_ id: String) -> Bool {
        guard let at = tombstones.removeValue(forKey: id) else { return false }
        return Self.now() - at < Self.tombstoneLife
    }

    /// Call with `lock` held: why an operation that began at `epoch` must not start, if so.
    private func refusal(epoch: Int) -> Failure? {
        epoch != self.epoch ? Failure(message: epochReason) : nil
    }

    /// Before starting `id`: throws if cancelAll came since `epoch`, true if a
    /// cancel for it is waiting (it is then forgotten).
    private func cancelledBeforeStart(_ id: String, epoch: Int) throws -> Bool {
        try lock.withLock { () throws -> Bool in
            if let refused = refusal(epoch: epoch) { throw refused }
            return takeTombstone(id)
        }
    }

    private func stop(_ job: Job, _ why: String) {
        lock.withLock {
            guard job.reason == nil else { return }
            job.reason = why
            job.stoppedAt = Self.now()
            kill(-job.pid, SIGTERM)
        }
    }

    /// Hangs up a terminal like closing a Terminal window: SIGHUP to its whole
    /// session, then SIGKILL 2 s later if it is still the same open terminal.
    private func hangUp(_ terminal: Terminal, _ why: String) {
        guard terminal.mark(why) else { return }
        DispatchQueue.global().async { Self.signalSession(terminal, SIGHUP) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self else { return }
            let same = self.lock.withLock { self.ptys[terminal.id] === terminal }
            if same { Self.signalSession(terminal, SIGKILL) }
        }
    }

    /// Signals every process of the terminal's session (its shell, foreground
    /// and background jobs). The shell's own group is signalled by id only while
    /// the shell has not been reaped, so a reused pid is never hit.
    private static func signalSession(_ terminal: Terminal, _ signal: Int32) {
        terminal.signalGroup(signal)
        for member in sessionMembers(terminal.pid) { kill(member, signal) }
    }

    /// Processes whose session id is `sid`.
    static func sessionMembers(_ sid: pid_t) -> [pid_t] {
        let count = proc_listallpids(nil, 0)
        guard count > 0 else { return [] }
        var pids = [pid_t](repeating: 0, count: Int(count) + 64)
        let found = pids.withUnsafeMutableBytes { proc_listallpids($0.baseAddress, Int32($0.count)) }
        guard found > 0 else { return [] }
        return pids.prefix(min(Int(found), pids.count)).filter { $0 > 0 && getsid($0) == sid }
    }

    // MARK: Exec

    private func exec(_ req: JSONValue, root: URL, epoch: Int, emit: @escaping @Sendable (JSONValue) -> Void) async throws {
        let id = req["id"]?.string ?? UUID().uuidString
        // Path checks and the spawn touch the file system: off the shared pool.
        let cwdPath = req["cwd"]?.string ?? "."
        let cwd = try await Self.blocking { try self.target(cwdPath, root: root) }
        // The login environment (the first exec waits up to 10 s for its first read).
        var env = try await Self.blocking { self.environment(wait: Self.environmentTimeout) }
        // An app started from Finder has no locale: default to UTF-8 as a terminal does.
        if env["LANG"] == nil, env["LC_ALL"] == nil { env["LANG"] = "en_US.UTF-8" }
        for (k, v) in req["env"]?.object ?? [:] { if let s = v.string { env[k] = s } }
        env.merge(["NO_COLOR": "1", "TERM": "dumb", "PAGER": "cat", "GIT_PAGER": "cat"]) { _, new in new }

        if try cancelledBeforeStart(id, epoch: epoch) {
            // Cancelled before it started: nothing runs.
            emit(["type": "result", "exitCode": .null, "status": "cancelled", "truncated": false])
            return
        }

        let command = req["command"]?.string ?? ""
        let spawnEnv = env
        let child = try await Self.blocking { () throws -> Spawned in
            let bash = Self.which("bash", path: spawnEnv["PATH"] ?? "") ?? "/bin/bash"
            return try Self.spawn([bash, "-c", command], cwd: cwd.path, env: spawnEnv)
        }
        let job = Job(pid: child.pid)
        // Its own process group (spawn), recorded until it ends.
        children?.add(leader: child.pid, session: false)
        let leaderStart = RunnerChildren.startTime(child.pid) ?? 0
        let late = lock.withLock { () -> Bool in
            jobs[id] = job
            return takeTombstone(id) || refusal(epoch: epoch) != nil
        }
        emit(["type": "started", "pid": .number(Double(child.pid)), "cwd": .string(cwd.path)])
        if late { stop(job, "cancelled") }

        let timeout = Double(max(0, req["timeoutMs"]?.int ?? 120_000)) / 1000
        let end = await Self.onThread { self.superviseExec(job, child: child, timeout: timeout, emit: emit) }
        if end.stuck {
            // SIGKILLed but not exiting (stuck in the kernel, a hung mount): wait
            // for it on a thread of its own; the slot is free meanwhile.
            let pid = child.pid, children = self.children
            Thread.detachNewThread {
                var status: Int32 = 0
                while waitpid(pid, &status, 0) == -1, errno == EINTR {}
                children?.ended(leader: pid)
            }
        } else {
            // A group still running past its shell (`npm run dev &`) stays
            // recorded, so a crash later still ends it; an empty one is forgotten.
            children?.ended(leader: child.pid)
            // Its pipes stay open, read and discarded, so its next log line is
            // no SIGPIPE; the group stays reachable by `cancel` and `cancelAll`.
            RunnerDrainer.shared.add(end.handedOff, group: child.pid)
            if !end.handedOff.isEmpty || RunnerChildren.groupExists(child.pid) {
                keepLingering(id, Lingering(pgid: child.pid, start: leaderStart))
            }
        }
        lock.withLock { if jobs[id] === job { jobs[id] = nil } }
        emit(end.result)
    }

    /// How an exec job ended: its `result` event, whether its shell was left
    /// unreaped because it did not exit after SIGKILL, and the pipe ends still
    /// open because something left running in its group holds them.
    private struct ExecEnd: Sendable {
        var result: JSONValue
        var stuck = false
        var handedOff: [Int32] = []
    }

    /// After its shell exits, a job's output is read for at most this long
    /// more: a background child (`npm run dev &`) may hold the pipes forever.
    static let drainAfterExit = 2.0
    /// A job SIGKILLed that has still not exited after this long is given up on.
    static let stuckAfterKill = 30.0
    static let stuckMessage = "the process did not exit after SIGKILL (stuck in the kernel?)"

    private struct Output {
        let fd: Int32
        let label: String
        var open = true
        var pending: [UInt8] = []
        var since = 0.0
        /// Bytes of this stream not in its head: those read past the op's
        /// `limit`, plus a partial character moved from the head to the tail.
        var over = 0
        /// The last of those bytes: up to twice `tailLimit` between trims, so
        /// a flood is not copied around on every read.
        var tail: [UInt8] = []
    }

    /// The life of one exec job, on its own thread, as worker.py's loop: read
    /// both pipes until they close (joining output into chunks), reap the shell,
    /// enforce the deadline and the SIGKILL grace after a stop, then answer the
    /// `result` event (sent last, after all output). Past `limit` (both streams
    /// together) output is no longer streamed: each stream keeps its last
    /// `tailLimit` bytes, sent at the end after a `gap` event giving how many
    /// bytes were left out, as output events marked `tail: true`. The head holds
    /// whole characters only: one the limit cuts, or one still partial in the
    /// other stream then, begins that stream's tail instead.
    ///
    /// Once the shell has exited, output is read for `drainAfterExit` more
    /// seconds at most, then the job ends with the shell's exit code: what it
    /// left running in its group (a dev server) keeps running, as in a terminal.
    /// A job SIGKILLed that does not exit within `stuckAfterKill` ends with no
    /// exit code and `stuck` set, its shell left for the caller to reap.
    private func superviseExec(_ job: Job, child: Spawned, timeout: Double,
                               emit: @escaping @Sendable (JSONValue) -> Void) -> ExecEnd {
        let pid = child.pid
        let deadline = Self.now() + timeout
        var streams = [Output(fd: child.stdout, label: "stdout"), Output(fd: child.stderr, label: "stderr")]
        var total = 0
        var status: Int32 = 0
        var exited = false, lost = false, killed = false, stuck = false
        var exitedAt: Double?, killedAt: Double?
        let size = 65536
        var buf = [UInt8](repeating: 0, count: size)

        /// Sends what is pending in events of at most `chunk` bytes, keeping a
        /// trailing partial character for the next read unless the stream ended.
        func flush(_ i: Int, final: Bool, tail: Bool = false) {
            while !streams[i].pending.isEmpty {
                let end = min(streams[i].pending.count, Self.chunk)
                let last = end == streams[i].pending.count
                var cut = Self.utf8Boundary(streams[i].pending, end: end)
                if final, last { cut = end }
                if cut == 0 {
                    if last { break }
                    cut = end  // not UTF-8 at all: never stall on it
                }
                let text = String(decoding: streams[i].pending[0..<cut], as: UTF8.self)
                streams[i].pending.removeFirst(cut)
                var event: [String: JSONValue] = ["type": .string(streams[i].label), "text": .string(text)]
                if tail { event["tail"] = .bool(true) }
                emit(.object(event))
            }
            streams[i].since = Self.now()
        }

        /// Ends the heads, the first time output goes past the limit: each stream
        /// sends its whole characters, and a partial one still pending becomes the
        /// first bytes of its tail, so no head ends in half a character (U+FFFD).
        var spilled = false
        func spill() {
            spilled = true
            for j in streams.indices {
                flush(j, final: false)
                let partial = streams[j].pending
                streams[j].pending = []
                streams[j].over += partial.count
                streams[j].tail.insert(contentsOf: partial, at: 0)
            }
        }

        while streams.contains(where: \.open) || !exited {
            let now = Self.now()
            if now >= deadline { stop(job, "timed_out") }
            let stoppedAt = lock.withLock { job.stoppedAt }
            if let stoppedAt, now - stoppedAt > 2, !killed { kill(-pid, SIGKILL); killed = true; killedAt = now }
            // A detached descendant holding stdout must not keep the job alive.
            if exited, let stoppedAt, now - stoppedAt > 3 { break }
            if let exitedAt, now - exitedAt > Self.drainAfterExit { break }
            // Killed and still not exiting: give up on it, so its slot is freed.
            if !exited, let killedAt, now - killedAt > Self.stuckAfterKill { stuck = true; break }

            var pfds = streams.filter(\.open).map { pollfd(fd: $0.fd, events: Int16(POLLIN), revents: 0) }
            if pfds.isEmpty { usleep(20_000) } else { _ = poll(&pfds, nfds_t(pfds.count), 20) }

            for i in streams.indices where streams[i].open {
                // At most 1 MiB per pass, so a flood cannot starve the checks above.
                for _ in 0..<16 {
                    let n = Darwin.read(streams[i].fd, &buf, size)
                    if n > 0 {
                        let keep = min(n, max(0, Self.limit - total))
                        total += n
                        if keep > 0 {
                            if streams[i].pending.isEmpty { streams[i].since = Self.now() }
                            streams[i].pending.append(contentsOf: buf[0..<keep])
                            if streams[i].pending.count >= Self.chunk { flush(i, final: false) }
                        }
                        if n > keep {
                            if !spilled { spill() }
                            streams[i].over += n - keep
                            streams[i].tail.append(contentsOf: buf[keep..<n])
                            if streams[i].tail.count > 2 * Self.tailLimit {
                                streams[i].tail.removeFirst(streams[i].tail.count - Self.tailLimit)
                            }
                        }
                        continue
                    }
                    if n < 0, errno == EINTR { continue }
                    if n < 0, errno == EAGAIN { break }
                    // End of file, or a read error: this stream is done.
                    streams[i].open = false
                    Darwin.close(streams[i].fd)
                    flush(i, final: true)
                    break
                }
                if !streams[i].pending.isEmpty, Self.now() - streams[i].since >= Self.execFlush { flush(i, final: false) }
            }

            if !exited {
                let r = waitpid(pid, &status, WNOHANG)
                if r == pid {
                    exited = true
                    exitedAt = Self.now()
                } else if r == -1, errno != EINTR {
                    // Someone else reaped it (should not happen): the code is unknown.
                    exited = true
                    exitedAt = Self.now()
                    lost = true
                }
            }
        }
        // A stopped job goes with its whole group; one that ended on its own
        // leaves its background children running, and its pipes still open
        // for the caller to hand to the drainer (closing them would kill a
        // child with SIGPIPE on its next write).
        let stopped = lock.withLock({ job.reason }) != nil
        if stopped { kill(-pid, SIGKILL) }
        var handedOff: [Int32] = []
        for i in streams.indices {
            if streams[i].open {
                streams[i].open = false
                if stopped || stuck { Darwin.close(streams[i].fd) } else { handedOff.append(streams[i].fd) }
            }
            flush(i, final: true)
        }
        // Output past the limit: one gap per stream (even when nothing was left
        // out), then its tail, before the result.
        for i in streams.indices where streams[i].over > 0 {
            let kept = Array(streams[i].tail.suffix(Self.tailLimit))
            // A tail kept whole starts where the head ended, on a whole character.
            // A trimmed one may start inside a character: skip its continuation bytes.
            let trimmed = streams[i].over > kept.count
            let skip = trimmed ? kept.prefix(3).prefix(while: { $0 & 0xC0 == 0x80 }).count : 0
            let bytes = Array(kept.dropFirst(skip))
            emit(["type": "gap", "stream": .string(streams[i].label),
                  "omittedBytes": .number(Double(streams[i].over - bytes.count))])
            streams[i].pending = bytes
            flush(i, final: true, tail: true)
        }
        let reason = lock.withLock { job.reason }
        let code: Int32? = lost || stuck ? nil : Self.exitCode(status)
        var result: [String: JSONValue] = [
            "type": "result", "exitCode": code.map { JSONValue.number(Double($0)) } ?? .null,
            "status": .string(reason ?? (code == 0 ? "done" : "failed")), "truncated": .bool(total > Self.limit)]
        if stuck { result["message"] = .string(Self.stuckMessage) }
        return ExecEnd(result: .object(result), stuck: stuck, handedOff: handedOff)
    }

    // MARK: Terminal

    /// TIOCSWINSZ, _IOW('t', 103, struct winsize): the C macro is not imported into Swift.
    static let setWindowSize: UInt = 0x8008_7467

    /// The user's login shell, as Terminal.app starts it.
    static func loginShell() -> String {
        if let entry = getpwuid(getuid()), let shell = entry.pointee.pw_shell {
            let path = String(cString: shell)
            if FileManager.default.isExecutableFile(atPath: path) { return path }
        }
        return "/bin/zsh"
    }

    /// `pty`: a login shell on a pseudo-terminal in the session's folder. Output
    /// streams as `output` events (base64 bytes) until the shell's session ends,
    /// then one `result` with its exit code. `cancel` hangs it up; `timeoutMs`,
    /// when given, is its longest life.
    private func openTerminal(_ req: JSONValue, root: URL, epoch: Int, backlog: (@Sendable () -> Int)?,
                              emit: @escaping @Sendable (JSONValue) -> Void) async throws {
        let id = req["id"]?.string ?? UUID().uuidString
        var size = winsize(ws_row: UInt16(clamping: max(1, req["rows"]?.int ?? 24)),
                           ws_col: UInt16(clamping: max(2, req["cols"]?.int ?? 80)), ws_xpixel: 0, ws_ypixel: 0)
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = path
        for (k, v) in req["env"]?.object ?? [:] { if let s = v.string { env[k] = s } }
        env["TERM"] = "xterm-256color"
        env["COLORTERM"] = "truecolor"
        if env["LANG"] == nil, env["LC_ALL"] == nil { env["LANG"] = "en_US.UTF-8" }
        env["TERM_PROGRAM"] = "Vertex"
        for key in ["NO_COLOR", "PAGER", "GIT_PAGER"] { env[key] = nil }
        let shell = self.shell ?? Self.loginShell()

        if try cancelledBeforeStart(id, epoch: epoch) {
            // Closed before it opened: no shell starts.
            emit(["type": "result", "exitCode": .null, "status": "cancelled"])
            return
        }

        // Everything the child needs is built before fork, down to raw C arrays:
        // after it, the child makes only async-signal-safe C calls (close, signal,
        // sigprocmask, chdir, execve, _exit), no Swift runtime or generic code.
        let name = "-" + (shell as NSString).lastPathComponent  // a login shell, by argv[0]
        let cPath = strdup(shell), cCwd = strdup(root.path)
        let cArgs: [UnsafeMutablePointer<CChar>?] = [strdup(name), nil]
        let cEnv: [UnsafeMutablePointer<CChar>?] = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { ([cPath, cCwd] + cArgs + cEnv).forEach { free($0) } }
        let argv = UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>.allocate(capacity: cArgs.count)
        argv.initialize(from: cArgs, count: cArgs.count)
        let envp = UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>.allocate(capacity: cEnv.count)
        envp.initialize(from: cEnv, count: cEnv.count)
        let noSignals = UnsafeMutablePointer<sigset_t>.allocate(capacity: 1)
        noSignals.initialize(to: sigset_t())  // the empty set
        defer { argv.deallocate(); envp.deallocate(); noSignals.deallocate() }
        let maxFd = Int32(min(getdtablesize(), 4096))
        let defaultHandler = SIG_DFL

        var master: Int32 = -1
        let pid = forkpty(&master, nil, nil, &size)
        if pid < 0 { throw Failure(message: "Could not open a terminal: \(String(cString: strerror(errno)))") }
        if pid == 0 {
            var fd: Int32 = 3
            while fd < maxFd { close(fd); fd += 1 }
            // Start from default signal handling, whatever the app ignores or blocks.
            var sig: Int32 = 1
            while sig < 32 {
                if sig != SIGKILL, sig != SIGSTOP { _ = signal(sig, defaultHandler) }
                sig += 1
            }
            _ = sigprocmask(SIG_SETMASK, noSignals, nil)
            if chdir(cCwd) != 0 { _exit(126) }
            _ = execve(cPath, argv, envp)
            _exit(127)
        }
        _ = fcntl(master, F_SETFD, FD_CLOEXEC)
        // Non-blocking, so neither input nor output can stall a thread forever.
        _ = fcntl(master, F_SETFL, fcntl(master, F_GETFL) | O_NONBLOCK)
        let terminal = Terminal(id: id, pid: pid, master: master)
        // forkpty made the shell a session leader: its group and session, recorded until it closes.
        children?.add(leader: pid, session: true)
        let late = lock.withLock { () -> Bool in
            ptys[id] = terminal
            return takeTombstone(id) || refusal(epoch: epoch) != nil
        }
        emit(["type": "started", "pid": .number(Double(pid)), "cwd": .string(root.path)])
        // The shell has just started: nothing runs in front of it yet.
        emit(["type": "activity", "busy": false])
        if late { hangUp(terminal, "cancelled") }

        let lifetime: Double? = (req["timeoutMs"]?.int).flatMap { $0 > 0 ? Double($0) / 1000 : nil }
        let result = await Self.onThread {
            self.superviseTerminal(terminal, lifetime: lifetime, backlog: backlog, emit: emit)
        }
        emit(result)
    }

    /// The life of one terminal, on its own thread: wait for the shell, let the
    /// reader drain, clear what is left of the session, and only then forget
    /// the terminal and close its master.
    private func superviseTerminal(_ terminal: Terminal, lifetime: Double?, backlog: (@Sendable () -> Int)?,
                                   emit: @escaping @Sendable (JSONValue) -> Void) -> JSONValue {
        let reader = Latch()
        Thread.detachNewThread {
            Self.pump(terminal, backlog: backlog, emit: emit)
            reader.open()
        }
        // The shell's exit wakes the loop below: waitid(WNOWAIT) blocks until it
        // exits without reaping it, so the reap stays under the terminal's lock.
        let shellPid = terminal.pid, events = terminal.events
        Thread.detachNewThread {
            var info = siginfo_t()
            while waitid(P_PID, id_t(shellPid), &info, WEXITED | WNOWAIT) == -1, errno == EINTR {}
            events.signal()
        }
        let deadline = lifetime.map { Self.now() + $0 }
        var status: Int32 = 0
        var lost = false
        var released = false
        // `openTerminal` already said idle; checked again every `activityInterval`.
        var busy = false
        var checkedAt = Self.now()
        // A shell still alive this long into a hang-up may be stuck closing its terminal.
        let releaseAfter = 5.0
        while true {
            let (r, error) = terminal.reap(&status)
            if r == terminal.pid { break }
            if r == -1 {
                if error == EINTR { continue }
                lost = true
                break
            }
            if let deadline, Self.now() >= deadline { hangUp(terminal, "timed_out") }
            if terminal.reason == nil, Self.now() - checkedAt >= activityInterval {
                checkedAt = Self.now()
                if let state = Self.isBusy(terminal), state != busy {
                    busy = state
                    emit(["type": "activity", "busy": .bool(state)])
                }
            }
            // Stuck closing its terminal: stop reading and close the master to set it free.
            if !released, let since = terminal.hungUpAt, Self.now() - since > releaseAfter {
                released = true
                terminal.stopReading()
                reader.wait()
                terminal.closeMaster()
            }
            // Sleep until there is something to do: the shell exits or a hang-up
            // begins (`events`), the next activity check, the deadline, the release.
            var next: Double?
            func soonest(_ t: Double) { next = min(next ?? t, t) }
            if terminal.reason == nil {
                soonest(checkedAt + activityInterval)
                if let deadline { soonest(deadline) }
            }
            if !released, let since = terminal.hungUpAt { soonest(since + releaseAfter + 0.01) }
            // Nothing timed (hung up and released): wait for the exit, checking each minute anyway.
            _ = events.wait(timeout: .now() + max(0.001, (next ?? Self.now() + 60) - Self.now()))
        }
        // Programs still holding the terminal keep the reader going: hang them up, then kill them.
        if !reader.wait(2) {
            Self.signalSession(terminal, SIGHUP)
            if !reader.wait(1) {
                Self.signalSession(terminal, SIGKILL)
                _ = reader.wait(0.5)
            }
        }
        terminal.stopReading()
        reader.wait()  // stopReading wakes the reader out of poll(2)
        lock.withLock { if ptys[terminal.id] === terminal { ptys[terminal.id] = nil } }
        children?.remove(leader: terminal.pid)
        terminal.closeMaster()
        let code: Int32? = lost ? nil : Self.exitCode(status)
        return ["type": "result", "exitCode": code.map { JSONValue.number(Double($0)) } ?? .null,
                "status": .string(terminal.reason ?? "done")]
    }

    /// Reads a terminal's output into `output` events of up to `chunk` bytes,
    /// joined for at most `ptyFlush` seconds. While `backlog` is over
    /// `backlogLimit` it stops reading, so the shell blocks on a full terminal.
    private static func pump(_ terminal: Terminal, backlog: (@Sendable () -> Int)?,
                             emit: @escaping @Sendable (JSONValue) -> Void) {
        let size = 16384
        var buf = [UInt8](repeating: 0, count: size)
        var pending: [UInt8] = []
        var since = 0.0
        func flush() {
            var start = 0
            while start < pending.count {
                let end = min(start + chunk, pending.count)
                emit(["type": "output", "base64": .string(Data(pending[start..<end]).base64EncodedString())])
                start = end
            }
            pending.removeAll(keepingCapacity: true)
        }
        // Idle, it blocks in poll(2) until output comes or `wake` (a stop or a
        // hang-up): no timer. Without a wake pipe it looks again every 100 ms.
        let idleWait: Int32 = terminal.wakeFd >= 0 ? -1 : 100
        while !terminal.isStopping {
            // Backpressure only while the terminal is open: once hanging up, keep
            // draining so the shell can finish closing its terminal and exit.
            // (The backlog shrinks with no signal here: look again every 20 ms.)
            if pending.isEmpty, let backlog, terminal.reason == nil, backlog() > backlogLimit {
                var wake = pollfd(fd: terminal.wakeFd, events: Int16(POLLIN), revents: 0)
                if poll(&wake, 1, 20) > 0 { terminal.drainWake() }
                continue
            }
            let wait = pending.isEmpty ? idleWait : max(1, Int32((since + ptyFlush - now()) * 1000))
            var pfds = [pollfd(fd: terminal.master, events: Int16(POLLIN), revents: 0),
                        pollfd(fd: terminal.wakeFd, events: Int16(POLLIN), revents: 0)]
            let ready = poll(&pfds, 2, wait)
            if ready < 0, errno != EINTR, errno != EAGAIN { break }
            if pfds[1].revents != 0 { terminal.drainWake() }
            let pfd = pfds[0]
            if ready > 0, pfd.revents != 0 {
                let n = Darwin.read(terminal.master, &buf, size)
                if n > 0 {
                    if pending.isEmpty { since = now() }
                    pending.append(contentsOf: buf[0..<n])
                } else if n == 0 {
                    break
                } else if errno != EINTR, errno != EAGAIN {
                    break  // EIO once every holder of the terminal has gone
                } else if pfd.revents & Int16(POLLHUP | POLLERR | POLLNVAL) != 0 {
                    break
                }
            }
            if pending.count >= chunk || (!pending.isEmpty && now() - since >= ptyFlush) { flush() }
        }
        flush()
    }

    /// Whether a program other than the shell runs in the terminal's foreground
    /// (tcgetpgrp on the master is not the shell's pid); nil when it cannot be
    /// told (the terminal has closed, or has no foreground group yet).
    static func isBusy(_ terminal: Terminal) -> Bool? {
        guard let group = try? terminal.withMaster({ tcgetpgrp($0) }), group > 0 else { return nil }
        return group != terminal.pid
    }

    /// `pty.input` (base64 bytes), `pty.resize` (cols, rows), `pty.signal` (a signal name, to the foreground job).
    private func terminalControl(_ req: JSONValue, action: String) throws {
        let terminal = lock.withLock { ptys[req["id"]?.string ?? ""] }
        guard let terminal else { throw Failure(message: "This terminal has closed.") }
        switch action {
        case "pty.input":
            guard let data = Data(base64Encoded: req["base64"]?.string ?? "") else { throw Failure(message: "Input must be base64.", code: "EINVAL") }
            let deadline = Self.now() + Self.inputTimeout
            var offset = 0
            while offset < data.count {
                // One write under the terminal's lock; waiting for room happens outside it.
                let (n, error) = try terminal.withMaster { (fd: Int32) -> (Int, Int32) in
                    data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> (Int, Int32) in
                        let n = Darwin.write(fd, raw.baseAddress! + offset, raw.count - offset)
                        return (n, n < 0 ? errno : 0)
                    }
                }
                if n > 0 { offset += n; continue }
                if n < 0, error == EINTR { continue }
                if n == 0 || error != EAGAIN {
                    let reason = String(cString: strerror(n == 0 ? EIO : error))
                    throw Failure(message: "Could not write to the terminal: \(reason)")
                }
                // The terminal's input is full: wait for room, up to the deadline.
                guard Self.now() < deadline else { throw Failure(message: "The terminal is not reading its input.") }
                usleep(10_000)
            }
        case "pty.resize":
            var size = winsize(ws_row: UInt16(clamping: max(1, req["rows"]?.int ?? 24)),
                               ws_col: UInt16(clamping: max(2, req["cols"]?.int ?? 80)), ws_xpixel: 0, ws_ypixel: 0)
            try terminal.withMaster { fd in _ = ioctl(fd, Self.setWindowSize, &size) }
        default:
            let signals: [String: Int32] = ["SIGINT": SIGINT, "SIGTERM": SIGTERM, "SIGKILL": SIGKILL, "SIGTSTP": SIGTSTP, "SIGHUP": SIGHUP]
            guard let number = signals[req["signal"]?.string ?? ""] else { throw Failure(message: "Unsupported signal.", code: "EINVAL") }
            let group = try terminal.withMaster { tcgetpgrp($0) }
            terminal.signalGroup(number, group: group)
        }
    }

    private struct Spawned: Sendable { var pid: pid_t; var stdout: Int32; var stderr: Int32 }

    /// posix_spawn in its own process group, with default signal handling and
    /// no blocked signals, stdin from /dev/null, stdout and stderr piped (our
    /// read ends non-blocking). `newSession`: in a new session instead (setsid,
    /// so also its own group, with no controlling terminal).
    private static func spawn(_ argv: [String], cwd: String, env: [String: String], newSession: Bool = false) throws -> Spawned {
        var out: [Int32] = [0, 0], err: [Int32] = [0, 0]
        guard pipe(&out) == 0 else { throw Failure(message: "Could not create pipes.") }
        guard pipe(&err) == 0 else {
            Darwin.close(out[0]); Darwin.close(out[1])
            throw Failure(message: "Could not create pipes.")
        }
        var actions: posix_spawn_file_actions_t? = nil
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_addopen(&actions, 0, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_adddup2(&actions, out[1], 1)
        posix_spawn_file_actions_adddup2(&actions, err[1], 2)
        for fd in [out[0], out[1], err[0], err[1]] { posix_spawn_file_actions_addclose(&actions, fd) }
        posix_spawn_file_actions_addchdir_np(&actions, cwd)
        var attr: posix_spawnattr_t? = nil
        posix_spawnattr_init(&attr)
        defer { posix_spawnattr_destroy(&attr) }
        // setsid makes the child the leader of a new group too: SETPGROUP only without it.
        let grouping = newSession ? Int32(POSIX_SPAWN_SETSID) : Int32(POSIX_SPAWN_SETPGROUP)
        posix_spawnattr_setflags(&attr, Int16(grouping | Int32(POSIX_SPAWN_CLOEXEC_DEFAULT)
                                               | Int32(POSIX_SPAWN_SETSIGDEF) | Int32(POSIX_SPAWN_SETSIGMASK)))
        if !newSession { posix_spawnattr_setpgroup(&attr, 0) }
        var everySignal = sigset_t()
        sigfillset(&everySignal)
        sigdelset(&everySignal, SIGKILL)
        sigdelset(&everySignal, SIGSTOP)
        var noSignals = sigset_t()  // the empty set
        posix_spawnattr_setsigdefault(&attr, &everySignal)
        posix_spawnattr_setsigmask(&attr, &noSignals)
        // CLOEXEC_DEFAULT closes everything not named in the file actions.
        for fd: Int32 in [0, 1, 2] { posix_spawn_file_actions_addinherit_np(&actions, fd) }

        let cArgs = argv.map { strdup($0) } + [nil]
        let cEnv = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { (cArgs + cEnv).forEach { free($0) } }
        var pid: pid_t = 0
        let rc = posix_spawn(&pid, argv[0], &actions, &attr, cArgs, cEnv)
        Darwin.close(out[1]); Darwin.close(err[1])
        guard rc == 0 else {
            Darwin.close(out[0]); Darwin.close(err[0])
            throw Failure(message: "Could not start the command: \(String(cString: strerror(rc)))")
        }
        for fd in [out[0], err[0]] {
            _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
            _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
        }
        return Spawned(pid: pid, stdout: out[0], stderr: err[0])
    }
}

/// A one-way gate threads can wait on, with a timeout on the monotonic clock
/// (DispatchTime: a change of the wall clock never cuts a wait short or makes
/// it longer). Use only off the shared pool.
private final class Latch: @unchecked Sendable {
    private let semaphore = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var done = false

    func open() {
        let first = lock.withLock { () -> Bool in
            defer { done = true }
            return !done
        }
        if first { semaphore.signal() }
    }

    /// Waits until opened, or for at most `seconds`; true if opened.
    @discardableResult
    func wait(_ seconds: Double? = nil) -> Bool {
        if lock.withLock({ done }) { return true }
        let result: DispatchTimeoutResult
        if let seconds {
            result = semaphore.wait(timeout: .now() + max(0, seconds))
        } else {
            semaphore.wait()
            result = .success
        }
        // Pass the one signal on, so every other waiter wakes as well.
        if result == .success { semaphore.signal(); return true }
        return lock.withLock { done }
    }
}

/// At most `count` holders at once; others wait (without holding a thread) in
/// order. A holder that has held its place over `stale` seconds (stuck in the
/// kernel on a hung mount) no longer counts, so it cannot block the rest
/// forever; when it leaves at last, only its own ticket goes (no double free).
final class RunnerGate: @unchecked Sendable {
    private let lock = NSLock()
    private let count: Int
    private let stale: Double
    /// Holders by ticket, with when they entered (monotonic seconds).
    private var holders: [UInt64: Double] = [:]
    private var nextTicket: UInt64 = 0
    private var waiting: [CheckedContinuation<UInt64, Never>] = []

    init(_ count: Int, stale: Double) {
        self.count = count
        self.stale = stale
    }

    /// Holders that still count (entered under `stale` seconds ago). Call with `lock` held.
    private func counted(_ now: Double) -> Int { holders.values.filter { now - $0 < stale }.count }

    /// Seconds until the oldest counted holder goes stale. Call with `lock` held.
    private func nextStale(_ now: Double) -> Double? {
        holders.values.filter { now - $0 < stale }.min().map { $0 + stale - now }
    }

    /// Call with `lock` held.
    private func admit(_ now: Double) -> UInt64 {
        nextTicket += 1
        holders[nextTicket] = now
        return nextTicket
    }

    /// Waits for a place; the ticket to give back to `leave`.
    func enter() async -> UInt64 {
        await withCheckedContinuation { (c: CheckedContinuation<UInt64, Never>) in
            let now = RunnerWorker.now()
            let (ticket, recheck) = lock.withLock { () -> (UInt64?, Double?) in
                if waiting.isEmpty, counted(now) < count { return (admit(now), nil) }
                waiting.append(c)
                return (nil, nextStale(now))
            }
            if let ticket { c.resume(returning: ticket) }
            if let recheck { scheduleAdmit(after: recheck) }
        }
    }

    func leave(_ ticket: UInt64) {
        _ = lock.withLock { holders.removeValue(forKey: ticket) }
        admitWaiting()
    }

    /// Lets in waiters while places are free (by count, stale holders aside).
    private func admitWaiting() {
        let now = RunnerWorker.now()
        let (ready, recheck) = lock.withLock { () -> ([(CheckedContinuation<UInt64, Never>, UInt64)], Double?) in
            var ready: [(CheckedContinuation<UInt64, Never>, UInt64)] = []
            while !waiting.isEmpty, counted(now) < count { ready.append((waiting.removeFirst(), admit(now))) }
            return (ready, waiting.isEmpty ? nil : nextStale(now))
        }
        for (c, ticket) in ready { c.resume(returning: ticket) }
        if let recheck { scheduleAdmit(after: recheck) }
    }

    /// Looks again once a holder goes stale (waiters wait no longer than that).
    private func scheduleAdmit(after seconds: Double) {
        DispatchQueue.global().asyncAfter(deadline: .now() + max(0.001, seconds) + 0.001) { [weak self] in
            self?.admitWaiting()
        }
    }
}

/// Reads and discards what background children of ended exec jobs still write
/// to their pipes (`npm run dev &`), so they never get SIGPIPE or EPIPE, on one
/// shared thread blocked in poll(2). Each descriptor is closed at end of file,
/// or when `closeGroup` says its group has gone; only this thread closes them.
final class RunnerDrainer: @unchecked Sendable {
    static let shared = RunnerDrainer()

    private let lock = NSLock()
    /// Descriptor to the process group that writes to it.
    private var fds: [Int32: pid_t] = [:]
    /// Groups whose descriptors go at the next pass.
    private var closing: Set<pid_t> = []
    private var running = false
    private let wakeRead: Int32, wakeWrite: Int32

    private init() {
        var p: [Int32] = [-1, -1]
        if pipe(&p) == 0 {
            for fd in p {
                _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
                _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
            }
        } else {
            p = [-1, -1]
        }
        wakeRead = p[0]; wakeWrite = p[1]
    }

    /// Descriptors being drained (tests).
    var count: Int { lock.withLock { fds.count } }

    /// Takes over `newFds` (non-blocking read ends) of process group `group`.
    func add(_ newFds: [Int32], group: pid_t) {
        guard !newFds.isEmpty else { return }
        let start = lock.withLock { () -> Bool in
            for fd in newFds { fds[fd] = group }
            closing.remove(group)
            defer { running = true }
            return !running
        }
        if start { Thread.detachNewThread { [self] in run() } } else { wake() }
    }

    /// Closes the descriptors of `group` (it has gone, or was stopped).
    func closeGroup(_ group: pid_t) {
        let has = lock.withLock { () -> Bool in
            guard fds.values.contains(group) else { return false }
            closing.insert(group)
            return true
        }
        if has { wake() }
    }

    private func wake() {
        guard wakeWrite >= 0 else { return }
        var byte: UInt8 = 1
        _ = Darwin.write(wakeWrite, &byte, 1)
    }

    private func run() {
        let size = 16384
        var buf = [UInt8](repeating: 0, count: size)
        while true {
            let (watched, doomed) = lock.withLock { () -> ([Int32], [Int32]) in
                let doomed = fds.filter { closing.contains($0.value) }.map(\.key)
                for fd in doomed { fds[fd] = nil }
                closing.removeAll()
                return (Array(fds.keys), doomed)
            }
            for fd in doomed { Darwin.close(fd) }
            var pfds = [pollfd(fd: wakeRead, events: Int16(POLLIN), revents: 0)]
                + watched.map { pollfd(fd: $0, events: Int16(POLLIN), revents: 0) }
            // Without a wake pipe, look for new descriptors every second.
            let ready = poll(&pfds, nfds_t(pfds.count), wakeRead >= 0 ? -1 : 1000)
            if ready < 0 {
                if errno != EINTR { usleep(100_000) }
                continue
            }
            if pfds[0].revents != 0 {
                while Darwin.read(wakeRead, &buf, size) > 0 {}
            }
            for p in pfds.dropFirst() where p.revents != 0 {
                var ended = false
                // At most 1 MiB per pass, so one flood cannot starve the others.
                for _ in 0..<64 {
                    let n = Darwin.read(p.fd, &buf, size)
                    if n > 0 { continue }  // discarded
                    if n < 0, errno == EINTR { continue }
                    if n < 0, errno == EAGAIN { break }
                    ended = true  // end of file, or an error
                    break
                }
                if ended {
                    lock.withLock { fds[p.fd] = nil }
                    Darwin.close(p.fd)
                }
            }
        }
    }
}

// MARK: - Leftover children of a crashed app

/// The process groups of running exec jobs and terminal shells, in a small
/// JSON file (Application Support/Vertex/runner-children.json), so the next
/// launch can end what a crash (kill -9) left running under launchd. Each
/// entry names its leader with the leader's start time, so a reused pid is
/// never signalled, and the app that started it, so a copy of Vertex still
/// running (a Debug build next to the installed app) keeps its own.
final class RunnerChildren: @unchecked Sendable {
    struct Entry: Codable, Equatable, Sendable {
        var pgid: Int32
        /// The group's leader (the job's shell, or the terminal's login shell).
        var pid: Int32
        /// The leader's start time in microseconds since 1970 (kinfo_proc p_starttime).
        var start: UInt64
        /// The app process that started it, and that process's start time.
        var owner: Int32
        var ownerStart: UInt64
        /// A terminal: the leader also leads a session, whose other groups go too.
        var session: Bool
    }

    let file: URL
    private let lock = NSLock()
    private var mine: [Int32: Entry] = [:]
    /// Writes run in order, off the caller's thread.
    private let queue = DispatchQueue(label: "vertex.runner.children")
    private let owner = getpid()
    private let ownerStart: UInt64

    init(file: URL) {
        self.file = file
        ownerStart = Self.startTime(getpid()) ?? 0
    }

    /// The app's file, in the folder the runner lock uses.
    static let app: RunnerChildren? = {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return RunnerChildren(file: base.appending(path: "Vertex", directoryHint: .isDirectory)
            .appending(path: "runner-children.json"))
    }()

    /// Records the group led by `leader` (its pgid is its pid). Nothing is
    /// recorded when the leader has already gone.
    func add(leader: pid_t, session: Bool) {
        guard let start = Self.startTime(leader) else { return }
        let entry = Entry(pgid: leader, pid: leader, start: start, owner: owner, ownerStart: ownerStart, session: session)
        lock.withLock { mine[leader] = entry }
        queue.async { self.write() }
    }

    func remove(leader: pid_t) {
        let had = lock.withLock { () -> Bool in
            lingering.remove(leader)
            return mine.removeValue(forKey: leader) != nil
        }
        if had { queue.async { self.write() } }
    }

    /// A job's shell has been reaped: its entry goes once its group is empty.
    /// A group still running (`npm run dev &`) stays recorded, so a crash later
    /// still ends it, and is looked at again every `sweepInterval` until it empties.
    func ended(leader: pid_t) {
        guard Self.groupExists(leader) else { remove(leader: leader); return }
        let first = lock.withLock { () -> Bool in
            guard mine[leader] != nil else { return false }
            let wasEmpty = lingering.isEmpty
            lingering.insert(leader)
            return wasEmpty
        }
        if first { scheduleSweep() }
    }

    /// Groups whose leader has ended but whose other members still run.
    private var lingering: Set<pid_t> = []
    static let sweepInterval = 30.0

    private func scheduleSweep() {
        queue.asyncAfter(deadline: .now() + Self.sweepInterval) { [weak self] in
            guard let self else { return }
            let (gone, more) = self.lock.withLock { () -> ([pid_t], Bool) in
                let gone = self.lingering.filter { !Self.groupExists($0) }
                for pgid in gone { self.lingering.remove(pgid); self.mine[pgid] = nil }
                return (Array(gone), !self.lingering.isEmpty)
            }
            if !gone.isEmpty { self.write() }
            // Nothing of those groups writes any more: their drained pipes can go.
            for pgid in gone { RunnerDrainer.shared.closeGroup(pgid) }
            if more { self.scheduleSweep() }
        }
    }

    /// Whether process group `pgid` has any member (ours or not).
    static func groupExists(_ pgid: pid_t) -> Bool { killpg(pgid, 0) == 0 || errno == EPERM }

    /// Rewrites this app's entries (the latest ones), keeping other apps'.
    private func write() {
        Self.withFileLock(file) {
            let current = lock.withLock { Array(mine.values) }
            let others = Self.load(file).filter { $0.owner != owner || $0.ownerStart != ownerStart }
            Self.save(others + current, to: file)
        }
    }

    /// Ends what a dead app left: see the static `reapLeftovers(file:grace:)`.
    @discardableResult
    func reapLeftovers(grace: Double = 2) -> [Entry] { Self.reapLeftovers(file: file, grace: grace) }

    /// Takes out of `file` the entries of apps no longer running (pid gone, or
    /// another process under it), then ends the groups still theirs (`reap`).
    /// Entries of a running app, this one included, stay. Blocks for up to `grace` seconds: call it off the
    /// main thread and the shared pool. Returns the entries signalled.
    @discardableResult
    static func reapLeftovers(file: URL, grace: Double = 2) -> [Entry] {
        let dead = withFileLock(file) { () -> [Entry] in
            let all = load(file)
            let alive = all.filter { startTime($0.owner) == $0.ownerStart }
            if alive.count != all.count { save(alive, to: file) }
            return all.filter { startTime($0.owner) != $0.ownerStart }
        }
        return reap(dead, grace: grace)
    }

    /// Ends the groups of `entries` that are still this app's:
    /// - a leader still running with the recorded start time: its group;
    /// - a leader gone (`npm run dev &` outlives its shell): its group, when it
    ///   still has members and every one started at or after the leader (one
    ///   older means the pgid was reused: the group is left alone).
    /// SIGHUP first for a terminal (an interactive shell ignores SIGTERM), with
    /// the rest of its session; SIGTERM; then, `grace` seconds later, SIGKILL to
    /// what is left. A group is signalled by id only while it exists, so its id
    /// cannot have been reused meanwhile; session members only when they started
    /// at or after the leader. Returns the entries signalled.
    @discardableResult
    static func reap(_ entries: [Entry], grace: Double = 2) -> [Entry] {
        let own = getpgrp(), me = getpid()
        func exists(_ e: Entry) -> Bool { killpg(e.pgid, 0) == 0 || errno == EPERM }
        func members(_ e: Entry) -> [pid_t] {
            guard e.session else { return [] }
            return RunnerWorker.sessionMembers(e.pgid).filter { (pid: pid_t) -> Bool in
                guard pid != me, let started = startTime(pid) else { return false }
                return started >= e.start
            }
        }
        let live = entries.filter { (e: Entry) -> Bool in
            guard e.pgid > 1, e.pid > 1, e.pgid != own else { return false }
            if let leader = startTime(e.pid) { return leader == e.start }
            let group = groupMembers(e.pgid)
            if !group.isEmpty { return group.allSatisfy { $0.start >= e.start } }
            return !members(e).isEmpty
        }
        guard !live.isEmpty else { return [] }
        func signal(_ number: Int32, sessionsOnly: Bool = false) {
            for e in live where e.session || !sessionsOnly {
                if exists(e) { killpg(e.pgid, number) }
                for m in members(e) { kill(m, number) }
            }
        }
        signal(SIGHUP, sessionsOnly: true)
        signal(SIGTERM)
        let deadline = RunnerWorker.now() + grace
        while RunnerWorker.now() < deadline, live.contains(where: { exists($0) || !members($0).isEmpty }) {
            usleep(50_000)
        }
        signal(SIGKILL)
        return live
    }

    /// The start time of process `pid` in microseconds since 1970, or nil
    /// when no such process runs.
    static func startTime(_ pid: pid_t) -> UInt64? {
        guard pid > 0 else { return nil }
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0, size > 0, info.kp_proc.p_pid == pid else {
            return nil
        }
        return startTime(of: info)
    }

    private static func startTime(of info: kinfo_proc) -> UInt64 {
        let t = info.kp_proc.p_un.__p_starttime
        return UInt64(max(0, t.tv_sec)) * 1_000_000 + UInt64(max(0, t.tv_usec))
    }

    /// The processes in group `pgid`, with their start times (KERN_PROC_PGRP).
    static func groupMembers(_ pgid: pid_t) -> [(pid: pid_t, start: UInt64)] {
        guard pgid > 0 else { return [] }
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PGRP, pgid]
        var size = 0
        guard sysctl(&mib, u_int(mib.count), nil, &size, nil, 0) == 0, size > 0 else { return [] }
        let stride = MemoryLayout<kinfo_proc>.stride
        // Room for a few more, should the group grow between the two calls.
        var procs = [kinfo_proc](repeating: kinfo_proc(), count: size / stride + 16)
        size = procs.count * stride
        let rc = procs.withUnsafeMutableBytes { sysctl(&mib, u_int(mib.count), $0.baseAddress, &size, nil, 0) }
        guard rc == 0 else { return [] }
        return procs.prefix(min(procs.count, size / stride))
            .filter { $0.kp_eproc.e_pgid == pgid && $0.kp_proc.p_pid > 0 }
            .map { (pid: $0.kp_proc.p_pid, start: startTime(of: $0)) }
    }

    static func load(_ file: URL) -> [Entry] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([Entry].self, from: data)) ?? []
    }

    /// Replaces the file atomically (a temporary file, then rename).
    static func save(_ entries: [Entry], to file: URL) {
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(entries).write(to: file, options: .atomic)
        } catch {
            // A full disk loses the record, not the jobs: say so in the log.
            NSLog("Vertex runner: could not save %@: %@", file.path, error.localizedDescription)
        }
    }

    /// Runs `body` holding an exclusive flock on "<file>.lock", so two copies
    /// of the app never interleave their read-modify-write of the file.
    private static func withFileLock<T>(_ file: URL, _ body: () -> T) -> T {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(file.path + ".lock", O_RDWR | O_CREAT | O_CLOEXEC, 0o644)
        if fd >= 0 { while flock(fd, LOCK_EX) == -1, errno == EINTR {} }
        defer { if fd >= 0 { _ = flock(fd, LOCK_UN); close(fd) } }
        return body()
    }
}

// MARK: - Runner: the long-poll loop

/// Polls the harness for operations meant for this Mac and posts their events.
/// Cloud mode only; off unless enabled in Settings > Runner.
///
/// Protocol 2 (runtime-tools/devices.js): each poll names this loop's
/// `instance` and acks the ops received before (`received`); the harness hands
/// an op again until it is acked, so ops are deduped here by op id. Events
/// carry a per-op `seq`, so a repost after a lost answer is not applied twice.
/// An older harness ignores these fields and keeps working.
@MainActor
@Observable
final class MacRunner {
    /// `paused`: not polling for now (an admin switch, or another app's 409s),
    /// and this app looks again by itself, so it stays open with no window.
    enum Status: Equatable { case off, connecting, connected, waiting(String), blocked(String), paused(String) }

    /// On unless turned off in Settings > Runner (a new key, so it starts on).
    static let enabledKey = "mac.runner.on"
    nonisolated static let deviceKey = "mac.runner.deviceId"
    /// The hardware id (IOPlatformUUID) the device id was minted on.
    nonisolated static let hardwareKey = "mac.runner.hardwareId"
    static let recentKey = "mac.runner.recent"
    /// The final error of every op still running when the runner stops.
    nonisolated static let stopped = "Vertex stopped serving on this Mac."
    static let otherInstance = "Another Vertex app is running on this Mac"
    static let conflict = "Another Vertex app is serving this Mac"
    /// The harness refused this Mac's secret (403 `secretMismatch`).
    nonisolated static let idTaken = "Another Vertex app uses this Mac's id. Reset it in Settings."
    /// Idle sleep stays off this long after the last op arrived (see `keepAwake`).
    nonisolated static let recentWork: Duration = .seconds(600)
    /// At most this many exec ops run at once; the others wait. Terminals
    /// never take a slot (a few long-lived shells must not starve commands).
    static let maxHeavy = 16

    /// The ops that wait for an exec slot.
    nonisolated static func isHeavy(_ action: String) -> Bool { action == "exec" }

    private(set) var status: Status = .off
    /// Ops started and not yet ended (queued ones are not counted).
    private(set) var running = 0 {
        didSet { updateAwake() }
    }
    /// Not serving until something changes: another app instance holds the
    /// runner lock, or the harness gave this id to another app.
    var isBlocked: Bool {
        if case .blocked = status { return true }
        return false
    }
    /// Paused and looking again by itself: closing the last window must not quit.
    var isPaused: Bool {
        if case .paused = status { return true }
        return false
    }
    /// Events that never reached the harness (dropped on overflow, refused, or
    /// given up after a long outage), since launch.
    private(set) var undelivered = 0
    /// Mac folders used by sessions, most recent first.
    private(set) var recent: [String] = UserDefaults.standard.stringArray(forKey: MacRunner.recentKey) ?? []
    /// Git repositories under the home folder, refreshed every 10 minutes.
    private(set) var repositories: [String] = []
    @ObservationIgnored private var scannedAt: ContinuousClock.Instant?

    /// The device's roots for the harness: the home folder first (the folder
    /// when none is picked), then recent folders elsewhere.
    nonisolated static func roots(recent: [String]) -> [String] {
        [NSHomeDirectory()] + recent.filter { !$0.hasPrefix(NSHomeDirectory() + "/") && $0 != NSHomeDirectory() }
    }

    /// Remember a folder a Mac session uses (suggested first next time).
    func used(_ folder: String) {
        recent = [folder] + recent.filter { $0 != folder }
        recent = Array(recent.prefix(20))
        UserDefaults.standard.set(recent, forKey: Self.recentKey)
    }

    /// Suggestions for the "This Mac" picker and the poll: recent folders, then repositories.
    var suggestions: [String] {
        var seen = Set<String>()
        return (recent + repositories).filter { seen.insert($0).inserted }.prefix(200).map { $0 }
    }
    var enabled: Bool {
        didSet {
            UserDefaults.standard.set(enabled, forKey: Self.enabledKey)
            // Settings can change it with no main window open (nothing else calls update then).
            update(store: store, signedIn: store?.auth.state == .signedIn)
        }
    }

    @ObservationIgnored private var loop: Task<Void, Never>?
    /// The poll in flight, cancelled on wake or a network change.
    @ObservationIgnored private var poll: Task<JSONValue, Error>?
    @ObservationIgnored private let worker: RunnerWorker
    @ObservationIgnored private weak var store: HarnessStore?
    /// Bumped on each start and stop: work of an older loop stops touching the status.
    @ObservationIgnored private var generation = 0
    /// This launch's random id for the harness (protocol 2): one per app
    /// launch, so a restart of the loop takes over its own earlier polls.
    @ObservationIgnored private let instance = UUID().uuidString
    /// A wake or network change asked for a new poll at once.
    @ObservationIgnored private var kicked = false
    /// Cancels the poll again 1 s after the last network change (the path may still settle).
    @ObservationIgnored private var kickFollowUp: Task<Void, Never>?
    /// The next poll first drops the pooled connections (they may be dead after a change).
    @ObservationIgnored private var dropPooled = false
    /// Between willSleep and didWake: no poll (the harness drops a waiter at once when its poll is cancelled).
    @ObservationIgnored private var asleep = false
    /// When willSleep came, on the clock that stops while the Mac sleeps (see `stillAsleep`).
    @ObservationIgnored private var sleptAt: SuspendingClock.Instant?
    /// When the last op arrived (idle sleep stays off for `recentWork` after it).
    @ObservationIgnored private var lastOpAt: ContinuousClock.Instant?
    /// Re-evaluates the idle-sleep assertion while serving.
    @ObservationIgnored private var awakeTimer: Task<Void, Never>?
    /// The first of consecutive "sign in again" answers (see `RunnerBackoff.confirmsExpiry`).
    @ObservationIgnored private var expiryFirstAt: ContinuousClock.Instant?
    /// Notifications before the Access sign-in expires, and the expiry they are for.
    @ObservationIgnored private var reminders: Task<Void, Never>?
    @ObservationIgnored private var remindedExp: Date?
    /// The runner lock file, held while serving (see `RunnerSystem.RunnerLock`).
    @ObservationIgnored private var runnerLock: RunnerSystem.RunnerLock?
    /// When live ops were last checked with the harness (see `checkLive`).
    @ObservationIgnored private var checkedAt = ContinuousClock.now
    @ObservationIgnored private var checking = false
    /// Successful polls, so a repost after "Unknown device" waits for the next one.
    @ObservationIgnored private var polls = 0
    /// Op ids received and not yet acked to the harness.
    @ObservationIgnored private var acks: [String] = []
    /// Op ids already started (a redelivered op is acked again, not run again).
    @ObservationIgnored private var seen = RecentIds(ttl: 600, cap: 5000)
    /// Ops received and not yet fully posted, by op id.
    @ObservationIgnored private var active: [String: Active] = [:]
    @ObservationIgnored private var scheduler = OpScheduler(limit: MacRunner.maxHeavy)
    /// All ops' unsent events together stay under 8 MiB (a final event always fits).
    @ObservationIgnored private let budget = EventBudget(limit: 8 * 1024 * 1024)
    @ObservationIgnored private var watch: RunnerSystem.Watch?
    @ObservationIgnored private let awake = RunnerSystem.Awake()
    @ObservationIgnored private var recheck: Task<Void, Never>?
    /// The device secret for the current server and device id (see `RunnerSecrets`).
    @ObservationIgnored private var secretCache: (account: String, value: String)?
    /// The secrets account the harness refused (403 `secretMismatch`): the
    /// runner stays off for it until Reset runner id in Settings.
    private(set) var refusedAccount: String?
    /// Reset runner id is stopping the loop: nothing starts meanwhile.
    @ObservationIgnored private var resetting = false

    /// One op between its arrival and its last posted event.
    private final class Active {
        let op: String
        let request: JSONValue
        let action: String
        let requestId: String?
        let instance: String
        let sink: EventSink
        let ticket: OpScheduler.Ticket
        let scheduler: OpScheduler
        /// The harness's own deadline for the op (timeoutMs + 20 s after delivery), plus 2 minutes.
        let deadline: ContinuousClock.Instant
        /// Past this, the harness has given up on the op: it must not start any
        /// more (an agent may already have retried it).
        let startBy: ContinuousClock.Instant
        init(op: String, request: JSONValue, instance: String, sink: EventSink,
             ticket: OpScheduler.Ticket, scheduler: OpScheduler) {
            self.op = op
            self.request = request
            action = request["action"]?.string ?? ""
            requestId = request["id"]?.string
            self.instance = instance
            self.sink = sink
            self.ticket = ticket
            self.scheduler = scheduler
            let window = MacRunner.startWindow(action: action, timeoutMs: request["timeoutMs"]?.int)
            let now = ContinuousClock.now
            startBy = now + .seconds(window)
            deadline = now + .seconds(window + 120)
        }

        /// An exec or a terminal: the op owns its request id (pty.input and the like name a terminal).
        var ownsId: Bool { action == "exec" || action == "pty" }
    }

    /// Seconds after receipt the harness still waits for an op to start: a
    /// terminal 30 s; anything else its timeout (at most 7 days) plus 20 s.
    nonisolated static func startWindow(action: String, timeoutMs: Int?) -> Double {
        if action == "pty" { return 30 }
        let timeout = Double(max(0, timeoutMs ?? 120_000)) / 1000
        return min(timeout, 7 * 86_400) + 20
    }

    /// The stored id, bound to this Mac's hardware (see `deviceIdentity`);
    /// Reset runner id in Settings replaces it.
    private(set) var deviceId: String

    private static func storedDeviceId() -> String {
        let d = UserDefaults.standard
        let identity = MacRunner.deviceIdentity(storedId: d.string(forKey: MacRunner.deviceKey),
                                                storedHardware: d.string(forKey: MacRunner.hardwareKey),
                                                hardware: RunnerSystem.hardwareUUID()) { UUID().uuidString }
        d.set(identity.id, forKey: MacRunner.deviceKey)
        if let hardware = identity.hardware { d.set(hardware, forKey: MacRunner.hardwareKey) }
        return identity.id
    }

    /// The stored device id, unless the stored hardware id says these
    /// preferences were copied from another Mac (Migration Assistant, a
    /// restore): then a new id, so two Macs never share one. A Mac that never
    /// stored its hardware id keeps its id and stores the hardware id now.
    nonisolated static func deviceIdentity(storedId: String?, storedHardware: String?, hardware: String?,
                                           mint: () -> String) -> (id: String, hardware: String?) {
        guard let storedId, !storedId.isEmpty else { return (mint(), hardware) }
        if let storedHardware, let hardware, storedHardware != hardware { return (mint(), hardware) }
        return (storedId, hardware ?? storedHardware)
    }

    /// A new device id bound to `hardware` (stored in `defaults`), and a new
    /// secret for it in `secrets`, in place of the old id's entry for
    /// `server` (other entries stay). The secret is nil when the file could
    /// not be written (the loop then creates it on first use). Blocks on the
    /// file: never on the main thread.
    nonisolated static func resetIdentity(defaults: UserDefaults, secrets: RunnerSecrets?, server: String, oldId: String,
                                          hardware: String?, mint: () -> String) -> (id: String, secret: String?) {
        let id = mint()
        defaults.set(id, forKey: deviceKey)
        if let hardware { defaults.set(hardware, forKey: hardwareKey) }
        let old = RunnerSecrets.account(server: server, deviceId: oldId)
        // Never an old secret under the new id: a new one.
        guard case .found(let secret)? = secrets?.replace(RunnerSecrets.account(server: server, deviceId: id), removing: [old]) else {
            return (id, nil)
        }
        return (id, secret)
    }

    /// The poll's body. `replaces`: this launch's own earlier poll (a loop
    /// restart) may be taken over, without a 409. `secret`: proves this app
    /// owns the device id (see `RunnerSecrets`).
    nonisolated static func pollBody(device: JSONValue, instance: String, received: [String], secret: String) -> JSONValue {
        ["device": device, "protocol": 2, "instance": .string(instance), "replaces": .string(instance),
         "received": .array(received.map(JSONValue.string)), "secret": .string(secret)]
    }

    /// An events post's body, always with the secret.
    nonisolated static func eventsBody(deviceId: String, instance: String, events: [JSONValue], secret: String) -> JSONValue {
        ["deviceId": .string(deviceId), "instance": .string(instance), "events": .array(events), "secret": .string(secret)]
    }

    /// Whether the loop may start for `account`: not when the harness refused
    /// it (403 `secretMismatch`) until Reset runner id.
    nonisolated static func startDecision(refused: String?, account: String) -> Bool {
        refused != account
    }

    init() {
        enabled = UserDefaults.standard.object(forKey: Self.enabledKey) as? Bool ?? true
        deviceId = Self.storedDeviceId()
        // The worker reads the full login environment itself, on its own thread.
        worker = RunnerWorker(path: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin", children: RunnerChildren.app,
                              loginEnvironment: true)
        // Read the computer name once, off the main thread.
        Task.detached(priority: .utility) { _ = MacRunner.macName }
    }

    /// Serving, or still posting the last events of a stop.
    var isServing: Bool { loop != nil || !active.isEmpty }

    /// Start or stop the loop for the current store and mode.
    func update(store: HarnessStore?, signedIn: Bool) {
        let previous = self.store
        self.store = store
        let should = enabled && signedIn && store != nil && !Demo.isOn && !RunnerSystem.isPreviewOrTestHost
        if should, loop != nil, let previous, let store, previous !== store {
            stop()  // another harness: start over
        }
        if should, loop != nil { scheduleReminders() }  // a new sign-in has a new expiry
        if should, loop == nil {
            if resetting { return }
            // One app per Mac serves: a Debug build next to the installed app
            // shares its preferences, so its device id.
            if !Self.startDecision(refused: refusedAccount, account: secretAccount) {
                // The harness gave this id to another app: only Reset runner id serves again.
                status = .blocked(Self.idTaken)
            } else if let taken = RunnerSystem.RunnerLock.take(deviceId: deviceId) {
                runnerLock = taken
                start()
            } else {
                status = .blocked(Self.otherInstance)
                recheckLater()
            }
        } else if !should {
            // A UI request or the mux WebSocket saw a challenge or a portal and marked
            // the sign-in expired: the runner's own poll confirms it (twice, 15 s apart)
            // before stopping. An explicit sign-out (`signedOut(nil)`) stops at once.
            if loop != nil, enabled, let store, store === previous, !Demo.isOn,
               case .signedOut(let reason) = store.auth.state, Self.keepsServingSignedOut(reason: reason) {
                return
            }
            if loop != nil {
                if case .signedOut(let reason)? = store?.auth.state, reason?.needsSignIn == true {
                    signInExpired()
                } else {
                    stop()
                }
            }
            status = .off
        }
    }

    /// Another Vertex app had this Mac (`blocked`), or an admin switch paused it: look again in `seconds`.
    private func recheckLater(after seconds: Double = 30) {
        guard recheck == nil else { return }
        recheck = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard let self else { return }
            self.recheck = nil
            guard self.loop == nil, self.isBlocked || self.isPaused else { return }
            self.update(store: self.store, signedIn: self.store?.auth.state == .signedIn)
        }
    }

    private func start() {
        generation += 1
        let gen = generation
        let instance = self.instance
        scheduler = OpScheduler(limit: Self.maxHeavy)
        // acks survive a stop and restart: the instance is the same, and the
        // harness reads an op missing from `received` as never delivered.
        kicked = false
        asleep = false
        expiryFirstAt = nil
        checkedAt = ContinuousClock.now
        status = .connecting
        watch = RunnerSystem.Watch(onSleep: { [weak self] in self?.willSleep() },
                                   onWake: { [weak self] in self?.didWake() },
                                   onPath: { [weak self] ok in self?.pathChanged(ok) })
        awakeTimer = Task { [weak self] in
            // Remote work does not reset the idle timer: re-evaluate the assertion now and then.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                self?.updateAwake()
            }
        }
        scheduleReminders()
        let children = worker.children
        loop = Task { [weak self] in
            // Before serving: end what an earlier launch that crashed left running.
            await RunnerWorker.onThread { _ = children?.reapLeftovers() }
            await self?.run(generation: gen, instance: instance)
        }
        updateAwake()
    }

    /// Stop serving: the loop ends, every job and terminal is cancelled, and
    /// each op still running gets a final error. The returned task ends once
    /// those last events are posted, or after `budget` seconds (best effort).
    @discardableResult
    func stop(reason: String = MacRunner.stopped, budget: Double = 3) -> Task<Void, Never> {
        generation += 1
        loop?.cancel()
        loop = nil
        poll?.cancel()
        poll = nil
        watch?.cancel()
        watch = nil
        kickFollowUp?.cancel()
        kickFollowUp = nil
        awakeTimer?.cancel()
        awakeTimer = nil
        reminders?.cancel()
        reminders = nil
        remindedExp = nil
        asleep = false
        expiryFirstAt = nil
        scheduler.stop()
        status = .off
        runnerLock?.release()
        runnerLock = nil
        let ops = Array(active.values)
        // The final error goes in first, so it is what the harness gets for each op.
        for a in ops { a.sink.finish(error: reason) }
        worker.cancelAll(reason: reason)
        // cancelAll ends this app's own jobs and terminals (SIGTERM, then SIGKILL
        // 2 s later); whatever outlives a quit stays in the file for the next
        // launch. Here, leftovers of an earlier launch that crashed go too.
        if let children = worker.children { Thread.detachNewThread { _ = children.reapLeftovers() } }
        updateAwake()
        guard !ops.isEmpty else { return Task {} }
        return Task { [weak self] in
            let deadline = ContinuousClock.now + .seconds(budget)
            guard let self else { return }
            while !self.active.isEmpty, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(50)) }
        }
    }

    /// The harness no longer accepts this sign-in: stop, and say so even with no window open.
    private func signInExpired() {
        guard loop != nil else { return }
        stop()
        RunnerSystem.notify(title: "Vertex stopped serving this Mac: sign in again",
                            body: "Sessions that run on this Mac wait until you sign in to Vertex again.")
    }

    /// The harness refused this Mac's secret: another app polls with this
    /// device id. Stop, and stay off until Reset runner id in Settings.
    private func secretRefused() {
        guard loop != nil else { return }
        let account = secretAccount
        stop()
        refusedAccount = account
        status = .blocked(Self.idTaken)
        RunnerSystem.notify(title: "Vertex stopped serving this Mac",
                            body: "Another Vertex app uses this Mac's id. Reset it in Settings > Runner.")
    }

    /// An admin turned the runner's routes off (gate 403 `switchedOff`): stop
    /// without signing out, say so, and look again in 5 minutes.
    private func switchedOff(_ message: String) {
        guard loop != nil else { return }
        stop()
        status = .paused("Blocked by an admin of the harness: \(message)")
        recheckLater(after: 300)
    }

    /// Notifications 60 and 10 minutes before the Cloudflare Access sign-in
    /// (the CF_Authorization cookie's `exp`) ends, when it is known.
    private func scheduleReminders() {
        let exp = Self.accessExpiry(cookieHeader: store?.auth.cookieHeader)
        guard exp != remindedExp || (exp != nil && reminders == nil) else { return }
        remindedExp = exp
        reminders?.cancel()
        reminders = nil
        guard let exp else { return }
        let times = Self.reminderTimes(exp: exp, now: Date())
        guard !times.isEmpty else { return }
        let at = exp.formatted(date: .omitted, time: .shortened)
        reminders = Task {
            for time in times {
                let wait = time.timeIntervalSinceNow
                if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
                if Task.isCancelled { return }
                RunnerSystem.notify(title: "Vertex stops serving this Mac at \(at); sign in again",
                                    body: "Sign in to Vertex again before then, so sessions that run on this Mac keep going.",
                                    id: "runner.signin")
            }
        }
    }

    /// The `exp` of the CF_Authorization cookie in a Cookie header, if any.
    nonisolated static func accessExpiry(cookieHeader: String?) -> Date? {
        guard let cookieHeader else { return nil }
        let name = "CF_Authorization="
        for part in cookieHeader.split(separator: ";") {
            let pair = part.trimmingCharacters(in: .whitespaces)
            if pair.hasPrefix(name) { return SessionCookies.jwtExpiry(String(pair.dropFirst(name.count))) }
        }
        return nil
    }

    /// When to remind before `exp`: 60 and 10 minutes ahead, those still to come.
    nonisolated static func reminderTimes(exp: Date, now: Date) -> [Date] {
        [exp.addingTimeInterval(-3600), exp.addingTimeInterval(-600)].filter { $0 > now }
    }

    /// Settings > Runner > Reset runner id: a new device id (bound to this
    /// Mac's hardware) and a new secret; serving then starts again with them.
    func resetDeviceId() {
        guard !resetting else { return }
        resetting = true
        let stopping = stop()
        Task { [weak self] in
            await stopping.value
            guard let self else { return }
            let server = RunnerSecrets.server(Config.baseURL)
            let oldId = self.deviceId
            // The file lock can wait on another copy of the app: off the main actor.
            let reset = await Task.detached(priority: .userInitiated) {
                MacRunner.resetIdentity(defaults: .standard, secrets: RunnerSecrets.app, server: server, oldId: oldId,
                                        hardware: RunnerSystem.hardwareUUID()) { UUID().uuidString }
            }.value
            self.deviceId = reset.id
            if let secret = reset.secret {
                self.secretCache = (account: RunnerSecrets.account(server: server, deviceId: reset.id), value: secret)
            } else {
                self.secretCache = nil
            }
            self.refusedAccount = nil
            self.resetting = false
            self.status = .off
            self.update(store: self.store, signedIn: self.store?.auth.state == .signedIn)
        }
    }

    /// The secrets account of the device secret: the server (scheme://host[:port]) and the device id.
    private var secretAccount: String {
        RunnerSecrets.account(server: RunnerSecrets.server(Config.baseURL), deviceId: deviceId)
    }

    /// The device secret for the current server and id, created on first use.
    /// The file is read off the main actor; the value is kept for this launch.
    private func runnerSecret() async -> RunnerSecrets.Lookup {
        let account = secretAccount
        if let cached = secretCache, cached.account == account { return .found(cached.value) }
        guard let secrets = RunnerSecrets.app else { return .failed("This Mac has no Application Support folder") }
        let lookup = await Task.detached(priority: .utility) {
            secrets.secret(for: account)
        }.value
        if case .found(let value) = lookup, secretAccount == account {
            secretCache = (account: account, value: value)
        }
        return lookup
    }

    /// Wake from sleep or a network change: drop the poll in flight (it may sit
    /// on a dead connection) at once, and again 1 s after the last change (the
    /// path may still settle); the next poll opens new connections, backoff reset.
    private func kick() {
        guard loop != nil else { return }
        kicked = true
        dropPooled = true
        poll?.cancel()
        kickFollowUp?.cancel()
        kickFollowUp = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, let self, self.loop != nil else { return }
            self.kicked = true
            self.dropPooled = true
            self.poll?.cancel()
        }
    }

    /// The Mac is about to sleep: cancel the poll, so the harness drops this
    /// waiter at once, and poll no more until it wakes.
    private func willSleep() {
        guard loop != nil else { return }
        asleep = true
        sleptAt = SuspendingClock.now
        poll?.cancel()
    }

    private func didWake() {
        asleep = false
        worker.refreshEnvironment()
        kick()
    }

    private func pathChanged(_ satisfied: Bool) {
        guard loop != nil else { return }
        if !satisfied { status = .waiting("No network connection") }
        kick()
    }

    /// App Nap is held off while serving; idle sleep too, see `keepAwake`.
    private func updateAwake() {
        let jobs = worker.jobCount
        let serving = loop != nil
        awake.set(serving: serving, busy: Self.keepAwake(serving: serving, jobs: jobs, terminals: max(0, worker.activeCount - jobs),
                                                         lastOp: lastOpAt, now: ContinuousClock.now))
    }

    /// Idle sleep stays off while serving and a command runs, a terminal is
    /// open, or an op arrived in the last `recentWork` (between the commands
    /// of a session). A closed lid still sleeps the Mac.
    nonisolated static func keepAwake(serving: Bool, jobs: Int, terminals: Int, lastOp: ContinuousClock.Instant?,
                                      now: ContinuousClock.Instant) -> Bool {
        guard serving else { return false }
        if jobs > 0 || terminals > 0 { return true }
        guard let lastOp else { return false }
        return now - lastOp < recentWork
    }

    /// The Mac counts as asleep until this much SuspendingClock time (which
    /// stops during sleep) has passed since willSleep, when no didWake came.
    nonisolated static let wakeGrace: Duration = .seconds(30)

    /// True while the runner waits for didWake: from willSleep until `wakeGrace`
    /// of awake time later. With no willSleep time, not asleep.
    nonisolated static func stillAsleep(since: SuspendingClock.Instant?, now: SuspendingClock.Instant) -> Bool {
        guard let since else { return false }
        return now - since <= wakeGrace
    }

    /// A sign-out the runner does not take at once: `accessExpired` or
    /// `unauthorized` marked by a UI request or the mux WebSocket (a Cloudflare
    /// challenge or a captive portal can cause them). The runner's own poll
    /// confirms an expiry before stopping. An explicit sign-out has no reason.
    nonisolated static func keepsServingSignedOut(reason: HarnessError?) -> Bool {
        reason == .accessExpired || reason == .unauthorized
    }

    private var device: JSONValue {
        var d: [String: JSONValue] = ["id": .string(deviceId), "name": .string(Self.macName),
                                      "roots": .array(Self.roots(recent: recent).map(JSONValue.string)), "platform": "macOS",
                                      "folders": .array(suggestions.map(JSONValue.string)),
                                      "app": .string(Self.appId), "primary": .bool(Self.appId == Self.releaseAppId)]
        if let machine = Self.machine { d["machine"] = .string(machine) }
        return .object(d)
    }

    /// The release app's bundle id. CI and screenshot hosts and debug builds
    /// run under other ids, each with its own preferences and so its own
    /// device id: the harness shows the Mac once, as the release app's row.
    nonisolated static let releaseAppId = "dev.vertex.mac"
    nonisolated static let appId: String = Bundle.main.bundleIdentifier ?? releaseAppId

    /// This Mac for the harness: every copy of Vertex on it sends the same
    /// value, so the pickers show it once (runtime-tools/devices.js
    /// oneRowPerMac). A hash, never the hardware id itself.
    nonisolated static let machine: String? = machineHash(RunnerSystem.hardwareUUID())

    nonisolated static func machineHash(_ hardware: String?) -> String? {
        guard let hardware, !hardware.isEmpty else { return nil }
        return SHA256.hash(data: Data(("vertex-machine|" + hardware).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The computer name (Settings > General > Sharing), read once: `Host`
    /// can block on a slow reverse DNS lookup.
    nonisolated static let macName: String = MacRunner.deviceName(RunnerSystem.computerName())

    /// A name the harness accepts: no control characters, trimmed, at most
    /// 80 UTF-16 units (its length rule), "Mac" when nothing is left.
    nonisolated static func deviceName(_ raw: String?) -> String {
        let clean = String(String.UnicodeScalarView((raw ?? "").unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7f }))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var name = ""
        for c in clean {
            if name.utf16.count + c.utf16.count > 80 { break }
            name.append(c)
        }
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "Mac" : name
    }

    /// Rescan the home folder for repositories when the last scan is older than 10 minutes.
    func refreshRepositories() {
        if let scannedAt, ContinuousClock.now - scannedAt < .seconds(600) { return }
        scannedAt = ContinuousClock.now
        Task.detached(priority: .utility) {
            let found = FolderScan.repositories(under: URL(fileURLWithPath: NSHomeDirectory()))
            await MainActor.run { self.repositories = found }
        }
    }

    private func run(generation gen: Int, instance: String) async {
        var attempt = 0
        var quick = 0
        var conflicts = 0
        var missingRoutes = 0
        while !Task.isCancelled, generation == gen {
            guard let store = self.store else { break }
            if kicked { attempt = 0; quick = 0 }
            kicked = false
            if asleep {
                if Self.stillAsleep(since: sleptAt, now: SuspendingClock.now) {
                    // Until didWake (a kick ends the nap), or 30 s awake without one.
                    await nap(30, generation: gen, kick: true)
                    continue
                }
                asleep = false  // awake although no didWake came
            }
            // No Runners & environments plugin (FeatureAvailability): nothing answers a poll, so
            // none is sent and nothing is reported; its check asks again at most once a minute.
            if !FeatureAvailability.shared.offers(.runners) {
                if status != .off { status = .off }
                await FeatureAvailability.shared.check(store)
                guard !Task.isCancelled, generation == gen else { break }
                if !FeatureAvailability.shared.offers(.runners) {
                    await nap(RunnerBackoff.missingRecheck, generation: gen, kick: false)
                    continue
                }
                attempt = 0
                missingRoutes = 0
                status = .connecting
            }
            if dropPooled {
                dropPooled = false
                await store.rpc.dropConnections()
                guard !Task.isCancelled, generation == gen else { break }
            }
            refreshRepositories()
            // The server this poll is for: a change meanwhile cancels it.
            let server = RunnerSecrets.server(Config.baseURL)
            let lookup = await runnerSecret()
            guard !Task.isCancelled, generation == gen else { break }
            guard case .found(let secret) = lookup else {
                if case .failed(let why) = lookup { status = .waiting(why) }
                await nap(RunnerBackoff.delay(RunnerBackoff.poll, attempt: attempt), generation: gen, kick: true)
                attempt += 1
                continue
            }
            let received = acks
            let body = Self.pollBody(device: device, instance: instance, received: received, secret: secret)
            let started = ContinuousClock.now
            // The harness answers within 25 s; 35 s without a byte means a dead connection.
            let request = Task { () async throws -> JSONValue in
                guard RunnerSecrets.server(Config.baseURL) == server else { throw CancellationError() }
                return try await store.rpc.http("POST", "api/runtime-tools/device/poll", json: body, timeout: 35, runner: true)
            }
            poll = request
            do {
                let answer = try await request.value
                if poll == request { poll = nil }
                guard !Task.isCancelled, generation == gen else { break }
                // A captive portal or a proxy answers 200 without `ops`: not the harness.
                guard let ops = answer["ops"]?.array else { throw HarnessError.badResponse("no operations in the answer") }
                acks.removeFirst(min(received.count, acks.count))
                status = .connected
                attempt = 0
                conflicts = 0
                missingRoutes = 0
                expiryFirstAt = nil
                polls += 1
                for item in ops { receive(item, store: store, generation: gen, instance: instance) }
                if ContinuousClock.now - checkedAt >= .seconds(60) { checkLive(store: store, generation: gen) }
                quick = ops.isEmpty && ContinuousClock.now - started < .seconds(1) ? quick + 1 : 0
                await nap(RunnerBackoff.pace(quickEmpty: quick), generation: gen, kick: true)
            } catch {
                if poll == request { poll = nil }
                guard !Task.isCancelled, generation == gen else { break }
                if asleep || kicked { continue }
                if Self.isSecretMismatch(error) {
                    secretRefused()
                    break
                }
                if Self.isSwitchedOff(error) {
                    switchedOff(error.localizedDescription)
                    break
                }
                if let e = error as? HarnessError, e.needsSignIn {
                    // Only the second "sign in again" in a row, 15 s or more after the
                    // first, ends the work here: one can be a hiccup of the sign-in.
                    let now = ContinuousClock.now
                    if RunnerBackoff.confirmsExpiry(first: expiryFirstAt, now: now) {
                        signInExpired()
                        store.auth.markExpired(e)
                        break
                    }
                    if expiryFirstAt == nil { expiryFirstAt = now }
                    status = .waiting("The harness asked to sign in again; checking once more")
                    await nap(RunnerBackoff.expiryRecheck, generation: gen, kick: false)
                    continue
                }
                expiryFirstAt = nil
                if Self.isConflict(error) {
                    // One or two 409s are usually this app's own poll from before a
                    // sleep or a network change; only a lasting one is another app.
                    conflicts += 1
                    let wait = RunnerBackoff.conflict(count: conflicts)
                    if wait.blocked { status = .paused(Self.conflict) }
                    await nap(wait.seconds, generation: gen, kick: true)
                    continue
                }
                // A plain 404 for a while is not a restart: the plugin may be gone. Its check says,
                // and the loop stops polling while it is missing (above).
                missingRoutes = FeatureAvailability.isRouteMissing(error) ? missingRoutes + 1 : 0
                if missingRoutes >= RunnerBackoff.missingRoutesBeforeCheck {
                    missingRoutes = 0
                    await FeatureAvailability.shared.check(store, force: true)
                    guard !Task.isCancelled, generation == gen else { break }
                    if !FeatureAvailability.shared.offers(.runners) { continue }
                }
                status = .waiting(error.localizedDescription)
                await nap(RunnerBackoff.pollDelay(attempt: attempt, restarting: RunnerBackoff.isRestart(error)),
                          generation: gen, kick: true)
                attempt += 1
            }
        }
    }

    /// Asks the harness, at most once a minute, which live ops it still knows:
    /// items with an op id and no event. A protocol-2 harness lists the ones it
    /// forgot in `unknown` (an op settled or timed out without telling this
    /// Mac); their shells and queued commands are then stopped. An older
    /// harness ignores such items.
    private func checkLive(store: HarnessStore, generation gen: Int) {
        checkedAt = ContinuousClock.now
        let ops = active.values.filter { !$0.sink.isFinished }.map(\.op)
        guard !ops.isEmpty, !checking else { return }
        checking = true
        Task {
            defer { checking = false }
            let outcome = await send(ops.map { JSONValue.object(["op": .string($0)]) }, store: store, instance: instance)
            guard generation == gen, case .delivered(let unknown) = outcome, !unknown.isEmpty else { return }
            forget(unknown)
        }
    }

    /// HTTP 403 `secretMismatch` (see `RPCClient.http`): this device id
    /// belongs to another app. Never an expired sign-in.
    nonisolated static func isSecretMismatch(_ error: Error) -> Bool {
        if case .remote(let code, _)? = error as? HarnessError { return code == RPCClient.secretMismatchCode }
        return false
    }

    /// HTTP 403 `switchedOff` (see `RPCClient.runnerVerdict`): an admin turned this off.
    nonisolated static func isSwitchedOff(_ error: Error) -> Bool {
        if case .remote(let code, _)? = error as? HarnessError { return code == RPCClient.switchedOffCode }
        return false
    }

    /// HTTP 409 to a poll: another app instance with this device id is polling.
    nonisolated static func isConflict(_ error: Error) -> Bool {
        if case .remote(let code, _)? = error as? HarnessError { return code == "http-409" }
        return false
    }

    /// Sleeps up to `seconds`; ends early when the runner stops and, with
    /// `kick`, on a wake or network change.
    private func nap(_ seconds: Double, generation gen: Int, kick: Bool) async {
        guard seconds > 0 else { return }
        let end = ContinuousClock.now + .seconds(seconds)
        while ContinuousClock.now < end, generation == gen, !(kick && kicked), !Task.isCancelled {
            let left = end - ContinuousClock.now
            try? await Task.sleep(for: min(.milliseconds(250), max(.milliseconds(10), left)))
        }
    }

    /// One op from a poll answer: acked, deduped, then queued behind the ops
    /// with the same request id.
    private func receive(_ item: JSONValue, store: HarnessStore, generation gen: Int, instance: String) {
        guard let op = item["op"]?.string, let request = item["request"] else { return }
        lastOpAt = ContinuousClock.now
        acks.append(op)
        if acks.count > 1000 { acks.removeFirst(acks.count - 1000) }
        guard seen.insert(op) else { return }
        let action = request["action"]?.string ?? ""
        let scheduler = self.scheduler
        // A cancel never waits: the worker remembers one that comes before its
        // job, and an exec still waiting for a slot leaves the line now.
        if action == "cancel", let id = request["id"]?.string { scheduler.cancelWaiting(key: id) }
        let key = action == "cancel" ? nil : request["id"]?.string
        let ticket = scheduler.enqueue(key: key, heavy: Self.isHeavy(action))
        let sink = EventSink(op: op, budget: budget) { scheduler.started(ticket) }
        let a = Active(op: op, request: request, instance: instance, sink: sink, ticket: ticket, scheduler: scheduler)
        active[op] = a
        updateAwake()
        Task { await self.perform(a, store: store, generation: gen) }
    }

    /// Runs one operation and posts its events in order, in batches (within
    /// 300 ms of an event, 30 ms for a terminal, or as soon as 32 KB wait).
    private func perform(_ a: Active, store: HarnessStore, generation gen: Int) async {
        let scheduler = a.scheduler, ticket = a.ticket
        var counted = false
        defer {
            if counted { running -= 1 }
            scheduler.finished(ticket)
        }
        let sink = a.sink
        var work: Task<Void, Never>?
        // An exec that waits for a slot says so once, before `started`.
        let ready = await scheduler.begin(ticket) { busy, place in
            sink.add(["type": "queued", "running": .number(Double(busy)), "position": .number(Double(place))])
        }
        if ready, !sink.isFinished, ContinuousClock.now <= a.startBy {
            running += 1
            counted = true
            let worker = self.worker
            let request = a.request
            work = Task.detached {
                await worker.handle(request, backlog: { sink.bytes }) { sink.add($0) }
            }
        } else if ready || scheduler.wasCancelled(ticket) {
            // Cancelled while it waited, or waited past the harness's patience: nothing ran.
            if a.ownsId {
                sink.add(["type": "result", "status": "cancelled", "exitCode": .null, "truncated": false])
            } else {
                sink.finish(error: "Vertex on this Mac did not start this in time; nothing ran.")
            }
        } else {
            sink.finish(error: Self.stopped)
        }
        // A terminal is interactive: its output and short controls go out at once.
        let window: Duration = a.action.hasPrefix("pty") ? .milliseconds(30) : .milliseconds(300)
        var signals = sink.signals.makeAsyncIterator()
        while true {
            if sink.isFinished {
                await flush(a, store: store, generation: gen)
                break
            }
            if sink.isEmpty {
                // Nothing waiting: sleep until the worker adds an event.
                _ = await signals.next()
                continue
            }
            // Gather a batch for one window, unless a post's worth already waits.
            if sink.bytes < 32 * 1024 { try? await Task.sleep(for: window) }
            await flush(a, store: store, generation: gen)
            let dropped = sink.takeDropped()
            if dropped > 0 { undelivered += dropped }
            updateAwake()
        }
        let dropped = sink.takeDropped()
        if dropped > 0 { undelivered += dropped }
        if active[a.op] === a { active[a.op] = nil }
        await work?.value
        updateAwake()
    }

    /// Posts everything `a` has waiting, in order, at most 500 events and
    /// about 1 MiB per post. A failed post is retried with backoff until the
    /// op is about 2 minutes past its deadline (at least 2 minutes of trying);
    /// once the runner stopped, a failed post is not retried.
    private func flush(_ a: Active, store: HarnessStore, generation gen: Int) async {
        var attempt = 0
        var failingSince: ContinuousClock.Instant?
        while let batch = a.sink.peek() {
            let outcome = await send(batch.events, store: store, instance: a.instance)
            switch outcome {
            case .delivered(let unknown):
                a.sink.commit(batch)
                attempt = 0
                failingSince = nil
                if !unknown.isEmpty { forget(unknown) }
            case .refused(let why):
                // Permanent: this batch will never be taken. Never lose the final silently.
                a.sink.commit(batch)
                undelivered += batch.count
                if batch.hasFinal { a.sink.replaceFinal("Vertex on this Mac could not deliver the result: \(why)") }
            case .secretMismatch:
                giveUp(a)
                secretRefused()
                return
            case .retry, .unknownDevice, .signedOut:
                // "Sign in again" too: the poll loop confirms it before anything stops.
                guard generation == gen else {
                    undelivered += a.sink.abandon()
                    return
                }
                let now = ContinuousClock.now
                let since = failingSince ?? now
                failingSince = since
                if now >= max(a.deadline, since + .seconds(120)) {
                    giveUp(a)
                    return
                }
                if outcome == .unknownDevice {
                    // The harness restarted: the next poll registers this Mac again, then repost.
                    let before = polls
                    let end = ContinuousClock.now + .seconds(5)
                    while polls == before, ContinuousClock.now < end, generation == gen {
                        try? await Task.sleep(for: .milliseconds(200))
                    }
                } else {
                    await nap(RunnerBackoff.delay(RunnerBackoff.post, attempt: attempt), generation: gen, kick: false)
                    attempt += 1
                }
            }
        }
    }

    private func send(_ events: [JSONValue], store: HarnessStore, instance: String) async -> EventPost {
        // Never without the secret: the harness would refuse it as another app's.
        guard case .found(let secret) = await runnerSecret() else {
            return .retry("Could not read this Mac's runner key")
        }
        do {
            let body = Self.eventsBody(deviceId: deviceId, instance: instance, events: events, secret: secret)
            let answer = try await store.rpc.http("POST", "api/runtime-tools/device/events", json: body,
                                                  timeout: 30, runner: true)
            // An answer without `accepted` is not the harness (a captive portal, a proxy page).
            guard answer["accepted"] != nil else { return .retry("Unexpected answer from the harness") }
            return .delivered(Set(answer["unknown"]?.array?.compactMap(\.string) ?? []))
        } catch {
            return EventPost.classify(error)
        }
    }

    /// Ops the harness no longer knows (settled, timed out, restarted): stop
    /// posting them, and stop their job or terminal here.
    private func forget(_ ops: Set<String>) {
        for op in ops {
            guard let a = active[op] else { continue }
            _ = stopWork(a)  // the harness wants none of its events: not counted as lost
        }
    }

    /// Posting failed for good (signed out, or long past the op's deadline):
    /// its events are lost, and what it runs is stopped, since nobody sees it any more.
    private func giveUp(_ a: Active) {
        undelivered += stopWork(a)
    }

    /// Stops posting `a`, takes it out of the line if it still waits, and
    /// stops its job or terminal. Returns how many events were dropped.
    private func stopWork(_ a: Active) -> Int {
        let running = !a.sink.isFinished
        let dropped = a.sink.abandon()
        a.scheduler.abandon(a.ticket)
        // Only an exec or a pty owns its request id; pty.input and the like name a terminal.
        if running, a.ownsId, let id = a.requestId { worker.cancel(id) }
        return dropped
    }
}

/// What a post of events came to.
enum EventPost: Equatable {
    /// Taken; `unknown` are op ids the harness no longer knows.
    case delivered(Set<String>)
    /// The network or the harness failed for now: post again later.
    case retry(String)
    /// 400 "Unknown device; poll first." (the harness restarted): poll, then post again.
    case unknownDevice
    /// A permanent refusal (4xx): posting the same batch again cannot work.
    case refused(String)
    /// The sign-in ended: nothing can be posted.
    case signedOut
    /// 403 `secretMismatch`: this device id belongs to another app.
    case secretMismatch

    static func classify(_ error: Error) -> EventPost {
        guard let e = error as? HarnessError else { return .retry(error.localizedDescription) }
        if e.needsSignIn { return .signedOut }
        if MacRunner.isSecretMismatch(e) { return .secretMismatch }
        guard case .remote(let code, let message) = e else { return .retry(e.localizedDescription) }
        // A proxy's or a captive portal's page (not the harness's JSON): never a refusal of the batch.
        if code.hasPrefix("proxy-") { return .retry(message) }
        if message.contains("Unknown device") { return .unknownDevice }
        guard code.hasPrefix("http-"), let status = Int(code.dropFirst(5)) else { return .retry(message) }
        // 404 while the harness restarts (routes not registered yet), 408/425/429 and 409 pass.
        if (400..<500).contains(status), ![404, 408, 409, 425, 429].contains(status) { return .refused(message) }
        return .retry(message)
    }
}

/// Waits of the runner, in seconds.
enum RunnerBackoff {
    static let poll: [Double] = [1, 2, 5, 10, 30]
    static let post: [Double] = [0.5, 1, 2, 5, 10, 15]

    static func delay(_ steps: [Double], attempt: Int) -> Double {
        steps[min(max(attempt, 0), steps.count - 1)]
    }

    /// The poll's wait after `attempt` failures: at most 5 s while the harness
    /// restarts (a deploy), so it reconnects within seconds.
    static func pollDelay(attempt: Int, restarting: Bool) -> Double {
        let d = delay(poll, attempt: attempt)
        return restarting ? min(d, 5) : d
    }

    /// A restart of the harness or its proxy (`restartCodes`), or a 404
    /// without the harness's JSON (its routes not registered yet).
    static func isRestart(_ error: Error) -> Bool {
        guard case .remote(let code, let message)? = error as? HarnessError else { return false }
        if code == "http-404", message == RPCClient.missingRoute { return true }  // routes not registered yet
        return restartCodes.contains(code)
    }

    /// 502-504 from the harness or a proxy, Cloudflare's 520-524 and 530, and a refused or reset connection.
    static let restartCodes: Set<String> = ["http-502", "http-503", "http-504", "proxy-502", "proxy-503", "proxy-504",
                                            "proxy-520", "proxy-521", "proxy-522", "proxy-523", "proxy-524", "proxy-530",
                                            "connection-refused", "connection-reset"]

    /// Seconds between two "sign in again" answers before the runner believes them.
    static let expiryRecheck: Double = 15

    /// Seconds between two looks at FeatureAvailability while the Runners & environments plugin is missing.
    static let missingRecheck: Double = 60

    /// Plain 404s in a row to a poll before the runner asks FeatureAvailability whether the
    /// plugin is gone (a restart's routes come back within a few polls).
    static let missingRoutesBeforeCheck = 5

    /// True for a "sign in again" answer that confirms one seen at `first`, `expiryRecheck` or more before.
    static func confirmsExpiry(first: ContinuousClock.Instant?, now: ContinuousClock.Instant) -> Bool {
        guard let first else { return false }
        return now - first >= .seconds(expiryRecheck)
    }

    /// Pause before the next poll after an answer: none after ops or a long
    /// wait; 1 s, then up to 5 s, after consecutive empty answers that came
    /// back in under a second (a proxy, or a second poller with this id).
    static func pace(quickEmpty: Int) -> Double {
        quickEmpty <= 0 ? 0 : min(Double(quickEmpty), 5)
    }

    /// After the `count`th 409 in a row: the first two are transient (10 s,
    /// status unchanged); from the third on another app serves this Mac (30 s, shown).
    static func conflict(count: Int) -> (seconds: Double, blocked: Bool) {
        count <= 2 ? (10, false) : (30, true)
    }
}

/// Op ids seen in the last `ttl` seconds (at most `cap` of them).
struct RecentIds {
    let ttl: TimeInterval
    let cap: Int
    private var order: [(id: String, at: ContinuousClock.Instant)] = []
    private var ids: Set<String> = []

    init(ttl: TimeInterval, cap: Int) {
        self.ttl = ttl
        self.cap = cap
    }

    var count: Int { ids.count }
    func contains(_ id: String) -> Bool { ids.contains(id) }

    /// Remembers `id`; false when it was already seen.
    mutating func insert(_ id: String, now: ContinuousClock.Instant = ContinuousClock.now) -> Bool {
        prune(now)
        guard ids.insert(id).inserted else { return false }
        order.append((id, now))
        if order.count > cap { ids.remove(order.removeFirst().id) }
        return true
    }

    private mutating func prune(_ now: ContinuousClock.Instant) {
        var drop = 0
        while drop < order.count, now - order[drop].at > .seconds(ttl) {
            ids.remove(order[drop].id)
            drop += 1
        }
        if drop > 0 { order.removeFirst(drop) }
    }
}

/// How events are cut into posts.
enum EventBatching {
    static let maxEvents = 500
    /// Under 1 MiB, with room for the body around the events.
    static let maxBytes = 1_000_000

    /// How many of the leading events go in one post: at most `maxEvents` and
    /// `maxBytes`, but at least one (a single larger event goes alone).
    static func prefix(_ sizes: [Int], maxEvents: Int = EventBatching.maxEvents, maxBytes: Int = EventBatching.maxBytes) -> Int {
        var n = 0, total = 0
        for size in sizes {
            if n >= maxEvents || (n > 0 && total + size + 1 > maxBytes) { break }
            total += size + 1  // the comma
            n += 1
        }
        return n
    }

    /// Every post for `sizes`, in order.
    static func split(_ sizes: [Int], maxEvents: Int = EventBatching.maxEvents, maxBytes: Int = EventBatching.maxBytes) -> [Range<Int>] {
        var ranges: [Range<Int>] = []
        var start = 0
        while start < sizes.count {
            let n = prefix(Array(sizes[start...]), maxEvents: maxEvents, maxBytes: maxBytes)
            ranges.append(start..<(start + n))
            start += n
        }
        return ranges
    }
}

/// Bytes of unsent events across all ops.
final class EventBudget: @unchecked Sendable {
    let limit: Int
    private var n = 0
    private let lock = NSLock()

    init(limit: Int) { self.limit = limit }

    var used: Int { lock.lock(); defer { lock.unlock() }; return n }

    /// Takes `bytes` when they fit (always, with `force`).
    func take(_ bytes: Int, force: Bool = false) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard force || n + bytes <= limit else { return false }
        n += bytes
        return true
    }

    func give(_ bytes: Int) {
        lock.lock(); defer { lock.unlock() }
        n = max(0, n - bytes)
    }
}

/// Orders ops: those with the same request id start in arrival order, each
/// once the one before it sent its first event (an exec or a terminal has then
/// registered, so a later input or resize finds it); different ids run
/// concurrently, with at most `limit` heavy ops (exec) at once. A cancel or a
/// forgotten op takes a waiting ticket out of the line.
final class OpScheduler: @unchecked Sendable {
    /// Opens once; waiters then go on.
    final class Gate: @unchecked Sendable {
        private let lock = NSLock()
        private var open = false
        private var waiters: [CheckedContinuation<Void, Never>] = []

        var isOpen: Bool { lock.lock(); defer { lock.unlock() }; return open }

        func release() {
            lock.lock()
            guard !open else { lock.unlock(); return }
            open = true
            let w = waiters
            waiters = []
            lock.unlock()
            for c in w { c.resume() }
        }

        func wait() async {
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                lock.lock()
                if open {
                    lock.unlock()
                    c.resume()
                } else {
                    waiters.append(c)
                    lock.unlock()
                }
            }
        }
    }

    final class Ticket: @unchecked Sendable {
        let key: String?
        let heavy: Bool
        let after: Gate?
        let gate = Gate()
        /// Guarded by the scheduler's lock.
        fileprivate var holdsSlot = false
        /// Taken out of the line before it ran (guarded by the scheduler's lock).
        fileprivate var cancelled = false
        init(key: String?, heavy: Bool, after: Gate?) {
            self.key = key
            self.heavy = heavy
            self.after = after
        }
    }

    let limit: Int
    private let lock = NSLock()
    private var tails: [String: Gate] = [:]
    private var heavyRunning = 0
    private var slotWaiters: [(Ticket, CheckedContinuation<Bool, Never>)] = []
    /// Heavy tickets not yet holding a slot, by key (for `cancelWaiting`).
    private var waitingHeavy: [String: Ticket] = [:]
    private var stopped = false

    init(limit: Int) { self.limit = limit }

    /// Heavy ops holding a slot.
    var running: Int { lock.lock(); defer { lock.unlock() }; return heavyRunning }
    /// Heavy ops waiting for a slot.
    var waiting: Int { lock.lock(); defer { lock.unlock() }; return slotWaiters.count }
    var isStopped: Bool { lock.lock(); defer { lock.unlock() }; return stopped }

    /// Takes a place in line, in arrival order (call in the order ops arrive).
    func enqueue(key: String?, heavy: Bool) -> Ticket {
        lock.lock(); defer { lock.unlock() }
        let ticket = Ticket(key: key, heavy: heavy, after: key.flatMap { tails[$0] })
        if let key {
            tails[key] = ticket.gate
            if heavy { waitingHeavy[key] = ticket }
        }
        return ticket
    }

    /// Waits for the ticket's turn; false when the scheduler stopped or the
    /// ticket was taken out of the line meanwhile. `onQueued` runs once when a
    /// heavy ticket has to wait for a slot (not when it gets one at once), with
    /// the heavy ops running and its place in line (1 = next).
    func begin(_ ticket: Ticket, onQueued: ((_ running: Int, _ position: Int) -> Void)? = nil) async -> Bool {
        if let after = ticket.after { await after.wait() }
        guard ticket.heavy else {
            return lock.withLock { !stopped && !ticket.cancelled }
        }
        return await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            lock.lock()
            if stopped || ticket.cancelled {
                lock.unlock()
                c.resume(returning: false)
            } else if heavyRunning < limit {
                if let key = ticket.key, waitingHeavy[key] === ticket { waitingHeavy[key] = nil }
                heavyRunning += 1
                ticket.holdsSlot = true
                lock.unlock()
                c.resume(returning: true)
            } else {
                slotWaiters.append((ticket, c))
                let busy = heavyRunning, place = slotWaiters.count
                lock.unlock()
                onQueued?(busy, place)
            }
        }
    }

    /// The op sent its first event: the next op with its id may start.
    func started(_ ticket: Ticket) { ticket.gate.release() }

    /// The op ended: the next op with its id may start, and its slot goes to the next waiting op.
    func finished(_ ticket: Ticket) {
        ticket.gate.release()
        lock.lock()
        if let key = ticket.key, tails[key] === ticket.gate { tails[key] = nil }
        if let key = ticket.key, waitingHeavy[key] === ticket { waitingHeavy[key] = nil }
        var wake: CheckedContinuation<Bool, Never>?
        if ticket.holdsSlot {
            ticket.holdsSlot = false
            if slotWaiters.isEmpty {
                heavyRunning -= 1
            } else {
                let (next, c) = slotWaiters.removeFirst()
                next.holdsSlot = true
                if let key = next.key, waitingHeavy[key] === next { waitingHeavy[key] = nil }
                wake = c
            }
        }
        lock.unlock()
        wake?.resume(returning: true)
    }

    /// Whether the ticket was taken out of the line (cancelled or abandoned).
    func wasCancelled(_ ticket: Ticket) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return ticket.cancelled
    }

    /// A cancel for `key`: a heavy op with that key that has no slot yet
    /// never starts. True when one was waiting.
    @discardableResult
    func cancelWaiting(key: String) -> Bool {
        lock.lock()
        guard let ticket = waitingHeavy.removeValue(forKey: key) else { lock.unlock(); return false }
        let wake = takeOut(ticket)
        lock.unlock()
        wake?.resume(returning: false)
        return true
    }

    /// The op is no longer wanted: if it has not started, it never will.
    func abandon(_ ticket: Ticket) {
        lock.lock()
        guard !ticket.holdsSlot else { lock.unlock(); return }
        if let key = ticket.key, waitingHeavy[key] === ticket { waitingHeavy[key] = nil }
        let wake = takeOut(ticket)
        lock.unlock()
        wake?.resume(returning: false)
    }

    /// Call with `lock` held: marks the ticket cancelled and removes it from
    /// the slot line; returns its continuation to resume (outside the lock).
    private func takeOut(_ ticket: Ticket) -> CheckedContinuation<Bool, Never>? {
        ticket.cancelled = true
        guard let i = slotWaiters.firstIndex(where: { $0.0 === ticket }) else { return nil }
        return slotWaiters.remove(at: i).1
    }

    /// Ops waiting for a slot end without running; later ones too.
    func stop() {
        lock.lock()
        stopped = true
        let waiting = slotWaiters
        slotWaiters = []
        lock.unlock()
        for (_, c) in waiting { c.resume(returning: false) }
    }
}

/// One operation's events, in the order the worker emitted them, each with its
/// `seq` (1, 2, ...). Output past the shared budget is dropped and counted; the
/// final `result` or `error` is always kept, and nothing is taken after it.
final class EventSink: @unchecked Sendable {
    /// The leading events of one post.
    struct Batch {
        let events: [JSONValue]
        let count: Int
        let bytes: Int
        let hasFinal: Bool
    }

    let op: String
    private let budget: EventBudget?
    private var onFirst: (@Sendable () -> Void)?
    private var pending: [(item: JSONValue, bytes: Int, final: Bool)] = []
    private var size = 0
    private var seq = 0
    private var finished = false
    private var replaced = false
    private var dropped = 0
    private let lock = NSLock()
    private let signal: AsyncStream<Void>.Continuation
    /// Yields after each event (at most one waiting): the poster sleeps on it.
    let signals: AsyncStream<Void>

    /// `onFirst` runs once, after the first event arrives (taken or dropped).
    init(op: String, budget: EventBudget? = nil, onFirst: (@Sendable () -> Void)? = nil) {
        self.op = op
        self.budget = budget
        self.onFirst = onFirst
        let pair = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        signals = pair.stream
        signal = pair.continuation
    }

    func add(_ event: JSONValue) {
        let type = event["type"]?.string
        let final = type == "result" || type == "error"
        // `started` is vital too: the next op with this id waits for it.
        let vital = final || type == "started"
        let bytes = size(of: event)
        lock.lock()
        guard !finished else { lock.unlock(); return }
        if budget?.take(bytes, force: vital) ?? true {
            append(event, bytes: bytes, final: final)
        } else {
            dropped += 1
        }
        // `queued` comes before the op starts: the next op with its id still waits for `started`.
        let first = type == "queued" ? nil : onFirst
        if type != "queued" { onFirst = nil }
        lock.unlock()
        first?()
        signal.yield()
    }

    /// Ends the op with an error, unless it already ended. True when added.
    @discardableResult
    func finish(error message: String) -> Bool {
        let event: JSONValue = ["type": "error", "error": .string(message)]
        let bytes = size(of: event)
        lock.lock()
        guard !finished else { lock.unlock(); return false }
        _ = budget?.take(bytes, force: true)
        append(event, bytes: bytes, final: true)
        let first = onFirst
        onFirst = nil
        lock.unlock()
        first?()
        signal.yield()
        return true
    }

    /// The final event was refused: send this error in its place (once).
    func replaceFinal(_ message: String) {
        let event: JSONValue = ["type": "error", "error": .string(String(message.prefix(1000)))]
        let bytes = size(of: event)
        lock.lock(); defer { lock.unlock() }
        guard finished, !replaced else { return }
        replaced = true
        _ = budget?.take(bytes, force: true)
        append(event, bytes: bytes, final: true)
    }

    /// Call with `lock` held.
    private func append(_ event: JSONValue, bytes: Int, final: Bool) {
        seq += 1
        pending.append((["op": .string(op), "seq": .number(Double(seq)), "event": event], bytes, final))
        size += bytes
        if final { finished = true }
    }

    /// The posted size of `event` with its envelope, estimated without encoding it.
    private func size(of event: JSONValue) -> Int {
        RunnerWorker.estimatedSize(of: event) + op.utf8.count + 32
    }

    /// Bytes waiting to be posted.
    var bytes: Int { lock.lock(); defer { lock.unlock() }; return size }
    var isFinished: Bool { lock.lock(); defer { lock.unlock() }; return finished }
    var isEmpty: Bool { lock.lock(); defer { lock.unlock() }; return pending.isEmpty }

    /// The next post's events, left in place until `commit`.
    func peek(maxEvents: Int = EventBatching.maxEvents, maxBytes: Int = EventBatching.maxBytes) -> Batch? {
        lock.lock(); defer { lock.unlock() }
        guard !pending.isEmpty else { return nil }
        let n = EventBatching.prefix(pending.prefix(maxEvents).map { $0.bytes }, maxEvents: maxEvents, maxBytes: maxBytes)
        let slice = pending[0..<n]
        return Batch(events: slice.map { $0.item }, count: n, bytes: slice.reduce(0) { $0 + $1.bytes },
                     hasFinal: slice.contains { $0.final })
    }

    /// Removes a batch from `peek` (posted, or refused for good).
    func commit(_ batch: Batch) {
        lock.lock(); defer { lock.unlock() }
        pending.removeFirst(min(batch.count, pending.count))
        size = max(0, size - batch.bytes)
        budget?.give(batch.bytes)
    }

    /// Drops everything and takes nothing more; returns how many events were dropped.
    @discardableResult
    func abandon() -> Int {
        lock.lock()
        let n = pending.count
        budget?.give(size)
        pending = []
        size = 0
        finished = true
        replaced = true
        let first = onFirst
        onFirst = nil
        lock.unlock()
        first?()
        signal.yield()
        return n
    }

    /// Events dropped on overflow since the last call.
    func takeDropped() -> Int {
        lock.lock(); defer { lock.unlock() }
        let n = dropped
        dropped = 0
        return n
    }
}

// MARK: - Folder suggestions

/// Git repositories under a folder, for the "This Mac" suggestions.
enum FolderScan {
    /// Folders never scanned: system data, the trash, dependencies.
    static let skipped: Set<String> = ["Library", ".Trash", "node_modules", "Applications", "Pictures", "Music", "Movies"]

    static func repositories(under home: URL, depth: Int = 3, cap: Int = 200) -> [String] {
        var found: [String] = []
        func visit(_ dir: URL, _ level: Int) {
            guard found.count < cap else { return }
            let fm = FileManager.default
            if fm.fileExists(atPath: dir.appending(path: ".git").path) { found.append(dir.path); return }
            guard level < depth,
                  let names = try? fm.contentsOfDirectory(atPath: dir.path) else { return }
            for name in names.sorted() where !name.hasPrefix(".") && !skipped.contains(name) {
                let child = dir.appending(path: name)
                var isDir: ObjCBool = false
                // Symlinked folders are not followed (they can loop or leave the home folder).
                let attrs = try? fm.attributesOfItem(atPath: child.path)
                guard attrs?[.type] as? FileAttributeType == .typeDirectory,
                      fm.fileExists(atPath: child.path, isDirectory: &isDir), isDir.boolValue else { continue }
                visit(child, level + 1)
                if found.count >= cap { return }
            }
        }
        visit(home, 0)
        return found
    }
}
