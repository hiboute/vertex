import AppKit
import IOKit
import Network
import Security
import ServiceManagement
import SystemConfiguration
import UserNotifications

/// What the Mac runner needs from the system: this Mac's identity, other
/// copies of the app, wake and network changes, App Nap and idle sleep, and a
/// notification when it stops on its own.
enum RunnerSystem {
    /// IOPlatformUUID: the hardware's id. Preferences copied by Migration
    /// Assistant or a restore do not bring it along.
    static func hardwareUUID() -> String? {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
        guard service != 0 else { return nil }
        defer { IOObjectRelease(service) }
        let value = IORegistryEntryCreateCFProperty(service, "IOPlatformUUID" as CFString, kCFAllocatorDefault, 0)?
            .takeRetainedValue()
        return value as? String
    }

    /// The computer name (Settings > General > Sharing), without the DNS
    /// lookups `Host.current()` can block on.
    static func computerName() -> String? {
        guard let name = SCDynamicStoreCopyComputerName(nil, nil) else { return nil }
        let s = name as String
        return s.isEmpty ? nil : s
    }

    /// SwiftUI previews and unit-test hosts never serve.
    static var isPreviewOrTestHost: Bool {
        let env = ProcessInfo.processInfo.environment
        return env["XCODE_RUNNING_FOR_PREVIEWS"] == "1" || env["XCTestConfigurationFilePath"] != nil
            || NSClassFromString("XCTestCase") != nil
    }

    /// An exclusive lock on ~/Library/Application Support/Vertex/runner-<device id>.lock,
    /// held while serving: one app per device id serves (a Debug build next to
    /// the installed app shares its preferences, so its id). The kernel drops
    /// it when the process ends, even on a crash.
    final class RunnerLock {
        private var fd: Int32

        private init(fd: Int32) { self.fd = fd }

        /// The lock, or nil when another process holds it. When the file
        /// cannot be opened at all, serving goes on without a lock.
        static func take(deviceId: String) -> RunnerLock? {
            let name = "runner-" + String(deviceId.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" }.map(Character.init)) + ".lock"
            guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
                return RunnerLock(fd: -1)
            }
            let dir = base.appending(path: "Vertex", directoryHint: .isDirectory)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let fd = open(dir.appending(path: name).path, O_RDWR | O_CREAT | O_CLOEXEC, 0o644)
            guard fd >= 0 else { return RunnerLock(fd: -1) }
            guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
                close(fd)
                return nil
            }
            return RunnerLock(fd: fd)
        }

        func release() {
            guard fd >= 0 else { return }
            _ = flock(fd, LOCK_UN)
            close(fd)
            fd = -1
        }

        deinit { release() }
    }

    /// A local notification; asks for permission the first time. A later one
    /// with the same `id` replaces it.
    static func notify(title: String, body: String, id: String = "runner.stopped") {
        Task {
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
        }
    }

    /// Calls back on the main actor when the Mac is about to sleep, when it
    /// wakes, and when the network path changes. The first path is the baseline.
    final class Watch {
        private var tokens: [any NSObjectProtocol] = []
        private let monitor = NWPathMonitor()

        init(onSleep: @escaping @MainActor @Sendable () -> Void, onWake: @escaping @MainActor @Sendable () -> Void,
             onPath: @escaping @MainActor @Sendable (Bool) -> Void) {
            let center = NSWorkspace.shared.notificationCenter
            tokens.append(center.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { _ in
                Task { @MainActor in onSleep() }
            })
            tokens.append(center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in
                Task { @MainActor in onWake() }
            })
            let last = PathKey()
            monitor.pathUpdateHandler = { path in
                let ok = path.status == .satisfied
                let key = RunnerSystem.pathKey(satisfied: ok,
                                               interfaces: path.availableInterfaces.map { (name: $0.name, type: "\($0.type)") },
                                               gateways: path.gateways.map { "\($0)" },
                                               expensive: path.isExpensive, constrained: path.isConstrained)
                guard last.changed(to: key) else { return }
                Task { @MainActor in onPath(ok) }
            }
            monitor.start(queue: DispatchQueue(label: "dev.vertex.runner.path"))
        }

        func cancel() {
            let center = NSWorkspace.shared.notificationCenter
            for token in tokens { center.removeObserver(token) }
            tokens = []
            monitor.cancel()
        }
    }

    /// What identifies a network path: a change of any part (another Wi-Fi
    /// on the same interface shows as new gateways) drops the poll in flight.
    static func pathKey(satisfied: Bool, interfaces: [(name: String, type: String)], gateways: [String],
                        expensive: Bool, constrained: Bool) -> String {
        let names = interfaces.map { $0.name + ":" + $0.type }.joined(separator: ",")
        return "\(satisfied)|\(names)|\(gateways.joined(separator: ","))|\(expensive)|\(constrained)"
    }

    /// The last path seen by a Watch.
    private final class PathKey: @unchecked Sendable {
        private var last: String?
        private let lock = NSLock()

        /// False for the first key (the baseline) and for a repeat.
        func changed(to key: String) -> Bool {
            lock.lock(); defer { lock.unlock() }
            let previous = last
            last = key
            return previous != nil && previous != key
        }
    }

    /// ProcessInfo activities: no App Nap while serving (timers keep their
    /// pace with the window hidden); no idle system sleep while `busy` (see
    /// `MacRunner.keepAwake`). The display can still sleep, and so does the
    /// Mac when its lid closes.
    final class Awake {
        private var serving: (any NSObjectProtocol)?
        private var busy: (any NSObjectProtocol)?

        func set(serving on: Bool, busy isBusy: Bool) {
            let p = ProcessInfo.processInfo
            if on, serving == nil {
                serving = p.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Vertex runs sessions on this Mac")
            } else if !on, let activity = serving {
                p.endActivity(activity)
                serving = nil
            }
            if isBusy, busy == nil {
                busy = p.beginActivity(options: .idleSystemSleepDisabled, reason: "Vertex runs sessions' commands on this Mac")
            } else if !isBusy, let activity = busy {
                p.endActivity(activity)
                busy = nil
            }
        }
    }
}

extension RunnerSystem {
    /// Settings > Runner > Open at login (`SMAppService.mainApp`).
    enum LoginItem {
        static var status: SMAppService.Status { SMAppService.mainApp.status }

        /// The toggle is on once registered, even while macOS waits for approval.
        static func isOn(_ status: SMAppService.Status) -> Bool { status == .enabled || status == .requiresApproval }

        static func label(_ status: SMAppService.Status) -> String {
            switch status {
            case .enabled: return "Vertex opens when you log in, and serves this Mac."
            case .requiresApproval: return "Waiting for your approval in System Settings > General > Login Items."
            case .notRegistered: return "Vertex does not open at login."
            case .notFound: return "This copy of Vertex cannot open at login (move it to Applications)."
            @unknown default: return "Unknown login item state."
            }
        }

        /// Registers or unregisters; the error's text when macOS refused.
        static func set(_ on: Bool) -> String? {
            do {
                if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
                return nil
            } catch {
                return error.localizedDescription
            }
        }
    }
}

/// The runner's device secrets: 32 random bytes (base64url) per server and
/// device id, in Application Support/Vertex/runner-secrets.json (the folder
/// of the runner lock), mapping "scheme://host[:port]|device id" to its
/// secret, created on first use. The harness keeps a secret's hash on first
/// use and refuses another app that polls with the same device id (403
/// `secretMismatch`).
///
/// Not the Keychain: this app is ad hoc signed, so every rebuild or update
/// would make the login keychain ask before giving the item, blocking the
/// runner on a dialog. The folder is 0700 and the file 0600 (repaired when
/// found more open). An flock on "<file>.lock" keeps two copies of the app (an
/// installed one and a Debug build) from minting two secrets for one account.
/// A file that cannot be read or parsed is kept aside as
/// "<file>.bad-<ms since 1970>" and a new one started. Every call blocks on
/// the file: never on the main thread.
struct RunnerSecrets: Sendable {
    enum Lookup: Equatable, Sendable {
        case found(String)
        case failed(String)
    }

    let file: URL

    /// The app's file, next to the runner lock.
    static let app: RunnerSecrets? = {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return RunnerSecrets(file: base.appending(path: "Vertex", directoryHint: .isDirectory)
            .appending(path: "runner-secrets.json"))
    }()

    static func account(server: String, deviceId: String) -> String { server + "|" + deviceId }

    /// "scheme://host[:port]" of a server address: the server part of an account.
    static func server(_ url: URL) -> String {
        var s = (url.scheme ?? "https") + "://" + (url.host() ?? "")
        if let port = url.port { s += ":\(port)" }
        return s
    }

    /// 32 random bytes, base64url without padding (43 characters); nil if
    /// the system has no randomness to give.
    static func mint() -> String? {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// The stored secret of `account`, or a new one stored now.
    func secret(for account: String) -> Lookup {
        withFileLock {
            var all = load()
            if let value = all[account], !value.isEmpty { return .found(value) }
            guard let value = Self.mint() else { return .failed("No random bytes for this Mac's runner key") }
            all[account] = value
            return save(all) ? .found(value) : .failed("Could not save this Mac's runner key")
        }
    }

    /// A new secret for `account`, whatever was stored, and the entries of
    /// `removing` taken out (Reset runner id). Other accounts stay as they are.
    func replace(_ account: String, removing old: [String] = []) -> Lookup {
        withFileLock {
            var all = load()
            for key in old { all[key] = nil }
            guard let value = Self.mint() else { return .failed("No random bytes for this Mac's runner key") }
            all[account] = value
            return save(all) ? .found(value) : .failed("Could not save this Mac's runner key")
        }
    }

    /// Every stored secret, read under the lock (tests and diagnostics).
    func all() -> [String: String] { withFileLock { load() } }

    /// Call with the lock held. Empty when there is no file; a file that
    /// cannot be read or parsed is moved aside. Fixes a mode more open than 0600.
    private func load() -> [String: String] {
        var info = stat()
        guard stat(file.path, &info) == 0 else { return [:] }
        if info.st_mode & 0o077 != 0 { _ = chmod(file.path, 0o600) }
        if let data = try? Data(contentsOf: file),
           let decoded = try? JSONDecoder().decode([String: String].self, from: data) {
            return decoded
        }
        let aside = file.path + ".bad-\(Int(Date().timeIntervalSince1970 * 1000))"
        if Darwin.rename(file.path, aside) == 0 {
            _ = chmod(aside, 0o600)
        } else {
            _ = unlink(file.path)
        }
        return [:]
    }

    /// Call with the lock held. A temporary file in the same folder, 0600
    /// before any byte is written, then rename(2) over the file.
    private func save(_ all: [String: String]) -> Bool {
        guard prepareFolder(), let data = try? JSONEncoder().encode(all) else { return false }
        let temp = file.path + ".tmp-\(getpid())-\(UUID().uuidString)"
        let fd = Darwin.open(temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return false }
        var ok = fchmod(fd, 0o600) == 0
        if ok {
            ok = data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Bool in
                guard var p = raw.baseAddress else { return true }
                var left = raw.count
                while left > 0 {
                    let n = Darwin.write(fd, p, left)
                    if n < 0, errno == EINTR { continue }
                    if n <= 0 { return false }
                    p += n
                    left -= n
                }
                return true
            }
        }
        if ok { ok = fsync(fd) == 0 }
        if Darwin.close(fd) != 0 { ok = false }
        if ok { ok = Darwin.rename(temp, file.path) == 0 }
        if !ok { _ = unlink(temp) }
        return ok
    }

    /// The folder, 0700 (narrowed when found more open). False when it cannot be made.
    @discardableResult
    private func prepareFolder() -> Bool {
        let dir = file.deletingLastPathComponent().path
        var info = stat()
        if stat(dir, &info) != 0 {
            do {
                try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
            } catch {
                return false
            }
            return true
        }
        if info.st_mode & 0o077 != 0 { _ = chmod(dir, 0o700) }
        return true
    }

    /// Runs `body` holding an exclusive flock on "<file>.lock" (0600). When
    /// the lock file cannot be opened, `body` runs without it.
    private func withFileLock<T>(_ body: () -> T) -> T {
        prepareFolder()
        let fd = Darwin.open(file.path + ".lock", O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        if fd >= 0 { while flock(fd, LOCK_EX) == -1, errno == EINTR {} }
        defer { if fd >= 0 { _ = flock(fd, LOCK_UN); Darwin.close(fd) } }
        return body()
    }
}
