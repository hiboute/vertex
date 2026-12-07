import XCTest
@testable import Vertex

/// The Mac runner's worker: the workspace boundary and each operation, as worker.py.
final class RunnerTests: XCTestCase {
    private var base: URL!
    private var root: URL!
    private var worker: RunnerWorker!

    override func setUpWithError() throws {
        base = URL(fileURLWithPath: RunnerWorker.realpath(NSTemporaryDirectory())!).appending(path: "vertex-runner-\(UUID().uuidString)")
        root = base.appending(path: "work")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        // The temporary folder is under /private, a system location for real sessions.
        worker = RunnerWorker(protected: .init(exact: ["/"], tree: ["/System", "/usr"]), path: "/usr/bin:/bin:/usr/sbin:/sbin",
                              shell: "/bin/zsh")
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: base)
    }

    /// Runs one request and returns its events.
    private func run(_ fields: [String: JSONValue]) async -> [JSONValue] {
        var req = fields
        if req["root"] == nil { req["root"] = .string(root.path) }
        if req["id"] == nil { req["id"] = .string(UUID().uuidString) }
        let box = Box()
        await worker.handle(.object(req)) { box.add($0) }
        return box.events
    }

    private func last(_ events: [JSONValue]) -> JSONValue { events.last ?? .null }

    // MARK: Boundary

    /// Any folder the user picks is fine, except system locations.
    func testSystemLocationsAreRefused() async {
        let w = RunnerWorker(path: "/usr/bin:/bin")
        for root in ["/", "/usr/bin", "/System/Library", "/private/etc", "/Applications", "/Users", "/Library/Preferences"] {
            let box = Box()
            await w.handle(["action": "list", "root": .string(root), "id": "x"]) { box.add($0) }
            XCTAssertEqual(box.events.last?["type"]?.string, "error", root)
        }
    }

    func testHomeFolderIsAccepted() throws {
        let w = RunnerWorker(path: "/usr/bin:/bin")
        XCTAssertEqual(try w.resolveRoot(NSHomeDirectory()).path, RunnerWorker.realpath(NSHomeDirectory()))
    }

    func testPickedFolderOutsideHomeIsAccepted() async {
        // The test worker only protects / , /System and /usr: its temporary root is fine.
        let events = await run(["action": "list"])
        XCTAssertEqual(last(events)["type"]?.string, "result")
    }

    func testPathsCannotLeaveTheWorkspace() async {
        for path in ["../outside.txt", "/etc/hosts", "a/../../x"] {
            let events = await run(["action": "write", "path": .string(path), "base64": .string(Data("x".utf8).base64EncodedString())])
            XCTAssertEqual(last(events)["type"]?.string, "error", path)
            XCTAssertEqual(last(events)["error"]?.string, "Path leaves the configured workspace.", path)
            XCTAssertEqual(last(events)["code"]?.string, "EOUTSIDE", path)
        }
    }

    func testSymlinkOutOfTheWorkspaceIsRefused() async throws {
        try FileManager.default.createSymbolicLink(atPath: root.appending(path: "escape").path, withDestinationPath: "/etc")
        let events = await run(["action": "read", "path": "escape/hosts"])
        XCTAssertEqual(last(events)["error"]?.string, "Path leaves the configured workspace.")
        XCTAssertEqual(last(events)["code"]?.string, "EOUTSIDE")
    }

    // MARK: Files

    func testWriteReadAndList() async throws {
        let text = "hello from the runner\n"
        let wrote = await run(["action": "write", "path": "notes/hello.txt", "base64": .string(Data(text.utf8).base64EncodedString())])
        XCTAssertEqual(last(wrote)["type"]?.string, "result")
        XCTAssertEqual(last(wrote)["path"]?.string, "notes/hello.txt")
        XCTAssertEqual(last(wrote)["size"]?.int, text.utf8.count)

        let read = await run(["action": "read", "path": "notes/hello.txt"])
        XCTAssertEqual(last(read)["type"]?.string, "result")
        let data = Data(base64Encoded: last(read)["base64"]?.string ?? "")
        XCTAssertEqual(data.flatMap { String(data: $0, encoding: .utf8) }, text)

        let list = await run(["action": "list", "path": "notes"])
        let entries = last(list)["entries"]?.array ?? []
        XCTAssertEqual(entries.first?["name"]?.string, "hello.txt")
        XCTAssertEqual(entries.first?["type"]?.string, "file")
        XCTAssertEqual(last(list)["truncated"]?.bool, false)
    }

    func testReadRefusesAFolder() async {
        let events = await run(["action": "read", "path": "."])
        XCTAssertEqual(last(events)["error"]?.string, "Choose a regular file of at most 4 MiB.")
        XCTAssertEqual(last(events)["code"]?.string, "EISDIR")
    }

    func testUnknownAction() async {
        let events = await run(["action": "explode"])
        XCTAssertEqual(last(events)["error"]?.string, "Unknown runtime operation.")
        XCTAssertEqual(last(events)["code"]?.string, "EINVAL")
    }

    // MARK: Ranged read, stat, error codes

    /// A file of `count` bytes whose byte i is i % 251, so any range can be checked.
    private func patterned(_ name: String, count: Int) throws -> Data {
        let data = Data((0..<count).map { UInt8($0 % 251) })
        try data.write(to: root.appending(path: name))
        return data
    }

    private func bytes(_ event: JSONValue) -> Data? { Data(base64Encoded: event["base64"]?.string ?? "") }

    func testWholeReadGivesSizeAndOffset() async throws {
        let data = try patterned("small.bin", count: 1000)
        let events = await run(["action": "read", "path": "small.bin"])
        XCTAssertEqual(last(events)["type"]?.string, "result")
        XCTAssertEqual(last(events)["size"]?.int, 1000)
        XCTAssertEqual(last(events)["offset"]?.int, 0)
        XCTAssertEqual(bytes(last(events)), data)
    }

    func testRangedReadOfAFileOverTheLimit() async throws {
        let size = RunnerWorker.limit + 1024 * 1024 + 123
        let data = try patterned("big.bin", count: size)

        // Offset and length: exactly that range.
        let middle = await run(["action": "read", "path": "big.bin", "offset": 4_500_000, "length": 1000])
        XCTAssertEqual(last(middle)["type"]?.string, "result")
        XCTAssertEqual(last(middle)["path"]?.string, "big.bin")
        XCTAssertEqual(last(middle)["size"]?.int, size)
        XCTAssertEqual(last(middle)["offset"]?.int, 4_500_000)
        XCTAssertEqual(bytes(last(middle)), data.subdata(in: 4_500_000..<4_501_000))

        // Length alone: from the start.
        let first = await run(["action": "read", "path": "big.bin", "length": 10])
        XCTAssertEqual(last(first)["offset"]?.int, 0)
        XCTAssertEqual(bytes(last(first)), data.subdata(in: 0..<10))

        // Offset alone: up to 4 MiB from there, here the rest of the file.
        let rest = await run(["action": "read", "path": "big.bin", "offset": .number(Double(size - 500))])
        XCTAssertEqual(last(rest)["offset"]?.int, size - 500)
        XCTAssertEqual(bytes(last(rest)), data.subdata(in: (size - 500)..<size))

        // Offset alone near the start: 4 MiB, not the whole file.
        let capped = await run(["action": "read", "path": "big.bin", "offset": 1])
        XCTAssertEqual(bytes(last(capped)), data.subdata(in: 1..<(1 + RunnerWorker.limit)))

        // A range running past the end stops at the end.
        let tail = await run(["action": "read", "path": "big.bin", "offset": .number(Double(size - 5)), "length": 100])
        XCTAssertEqual(bytes(last(tail)), data.subdata(in: (size - 5)..<size))

        // Past the end: nothing, from the end.
        let beyond = await run(["action": "read", "path": "big.bin", "offset": .number(Double(size + 10)), "length": 10])
        XCTAssertEqual(last(beyond)["type"]?.string, "result")
        XCTAssertEqual(last(beyond)["offset"]?.int, size)
        XCTAssertEqual(bytes(last(beyond))?.count, 0)

        // Without a range a file over the limit is refused, with ETOOBIG.
        let whole = await run(["action": "read", "path": "big.bin"])
        XCTAssertEqual(last(whole)["type"]?.string, "error")
        XCTAssertEqual(last(whole)["code"]?.string, "ETOOBIG")
    }

    func testRangedReadRefusesBadRanges() async throws {
        _ = try patterned("small.bin", count: 100)
        let bad: [[String: JSONValue]] = [["length": 0], ["length": .number(Double(RunnerWorker.limit + 1))],
                                          ["offset": -1], ["offset": "10"], ["length": "x"],
                                          // Whole numbers only, as worker.py: no fractions, no booleans.
                                          ["offset": .number(1.5)], ["offset": .number(-0.5)], ["length": .number(0.5)],
                                          ["offset": true]]
        for fields in bad {
            var req: [String: JSONValue] = ["action": "read", "path": "small.bin"]
            req.merge(fields) { _, new in new }
            let events = await run(req)
            XCTAssertEqual(last(events)["type"]?.string, "error", "\(fields)")
            XCTAssertEqual(last(events)["code"]?.string, "EINVAL", "\(fields)")
        }
        // null counts as absent.
        let plain = await run(["action": "read", "path": "small.bin", "offset": .null, "length": .null])
        XCTAssertEqual(last(plain)["size"]?.int, 100)
    }

    func testStatOfAFile() async throws {
        let file = root.appending(path: "notes/a.txt")
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("12345".utf8).write(to: file)
        XCTAssertEqual(chmod(file.path, 0o640), 0)
        try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1_700_000_000)], ofItemAtPath: file.path)
        let events = await run(["action": "stat", "path": "notes/a.txt"])
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(last(events)["type"]?.string, "result")
        XCTAssertEqual(last(events)["path"]?.string, "notes/a.txt")
        XCTAssertEqual(last(events)["kind"]?.string, "file")
        XCTAssertEqual(last(events)["size"]?.int, 5)
        XCTAssertEqual(last(events)["mtimeMs"]?.double, 1_700_000_000_000)
        XCTAssertEqual(last(events)["mode"]?.int, 0o640)
    }

    func testStatOfAFolder() async throws {
        try FileManager.default.createDirectory(at: root.appending(path: "src/lib"), withIntermediateDirectories: true)
        let events = await run(["action": "stat", "path": "src/lib"])
        XCTAssertEqual(last(events)["type"]?.string, "result")
        XCTAssertEqual(last(events)["path"]?.string, "src/lib")
        XCTAssertEqual(last(events)["kind"]?.string, "directory")
        let top = await run(["action": "stat", "path": "."])
        XCTAssertEqual(last(top)["path"]?.string, ".")
        XCTAssertEqual(last(top)["kind"]?.string, "directory")
    }

    func testStatFollowsASymlinkInsideTheWorkspace() async throws {
        _ = try patterned("target.bin", count: 42)
        try FileManager.default.createSymbolicLink(atPath: root.appending(path: "link.bin").path, withDestinationPath: "target.bin")
        try FileManager.default.createSymbolicLink(atPath: root.appending(path: "dirlink").path, withDestinationPath: root.path)
        let events = await run(["action": "stat", "path": "link.bin"])
        XCTAssertEqual(last(events)["type"]?.string, "result")
        // As read gives it: the target's path and type.
        XCTAssertEqual(last(events)["path"]?.string, "target.bin")
        XCTAssertEqual(last(events)["kind"]?.string, "file")
        XCTAssertEqual(last(events)["size"]?.int, 42)
        let folder = await run(["action": "stat", "path": "dirlink"])
        XCTAssertEqual(last(folder)["kind"]?.string, "directory")
    }

    func testStatOfAMissingPath() async {
        let events = await run(["action": "stat", "path": "nope/missing.txt"])
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(last(events)["type"]?.string, "error")
        XCTAssertEqual(last(events)["code"]?.string, "ENOENT")
        XCTAssertNotNil(last(events)["error"]?.string)
    }

    func testStatOutsideTheWorkspace() async throws {
        try Data("x".utf8).write(to: base.appending(path: "outside.txt"))
        try FileManager.default.createSymbolicLink(atPath: root.appending(path: "escape").path, withDestinationPath: base.path)
        for path in ["../outside.txt", "escape/outside.txt", "/etc/hosts"] {
            let events = await run(["action": "stat", "path": .string(path)])
            XCTAssertEqual(last(events)["code"]?.string, "EOUTSIDE", path)
        }
    }

    func testErrorCodes() async throws {
        try Data("x".utf8).write(to: base.appending(path: "outside.txt"))
        try Data("x".utf8).write(to: root.appending(path: "file.txt"))
        try FileManager.default.createDirectory(at: root.appending(path: "folder"), withIntermediateDirectories: true)
        let x = JSONValue.string(Data("x".utf8).base64EncodedString())
        let cases: [(String, [String: JSONValue])] = [
            ("EISDIR", ["action": "read", "path": "folder"]),
            ("EOUTSIDE", ["action": "read", "path": "../outside.txt"]),
            ("EOUTSIDE", ["action": "read", "path": "/etc/hosts"]),
            ("ENOENT", ["action": "read", "path": "missing.txt"]),
            ("ENOTDIR", ["action": "read", "path": "file.txt/inner"]),
            ("ENOTDIR", ["action": "list", "path": "file.txt"]),
            ("ENOENT", ["action": "list", "path": "missing"]),
            ("EISDIR", ["action": "write", "path": "folder", "base64": x]),
            ("EINVAL", ["action": "write", "path": "new.txt", "base64": "not base64!"]),
            ("ETOOBIG", ["action": "write", "path": "big.txt",
                         "base64": .string(Data(count: RunnerWorker.limit + 1).base64EncodedString())]),
            ("EOUTSIDE", ["action": "write", "path": "../escape.txt", "base64": x]),
            ("ENOENT", ["action": "list", "root": .string(base.appending(path: "no-such-root").path)]),
            ("EINVAL", ["action": "explode"]),
        ]
        for (code, req) in cases {
            let events = await run(req)
            XCTAssertEqual(events.count, 1, "\(req)")
            XCTAssertEqual(last(events)["type"]?.string, "error", "\(req)")
            XCTAssertEqual(last(events)["code"]?.string, code, "\(req)")
        }
    }

    func testReadOfAnUnreadableFileIsEACCES() async throws {
        try XCTSkipIf(getuid() == 0, "root reads any file")
        let file = root.appending(path: "secret.txt")
        try Data("x".utf8).write(to: file)
        XCTAssertEqual(chmod(file.path, 0), 0)
        defer { _ = chmod(file.path, 0o600) }
        let events = await run(["action": "read", "path": "secret.txt"])
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(last(events)["type"]?.string, "error")
        XCTAssertEqual(last(events)["code"]?.string, "EACCES")
    }

    func testPreflight() async {
        let events = await run(["action": "preflight", "tools": ["sh", "definitely-not-a-tool"]])
        let checks = last(events)["checks"]?.array ?? []
        XCTAssertEqual(checks.first?["kind"]?.string, "workspace")
        XCTAssertEqual(checks.first { $0["name"]?.string == "sh" }?["status"]?.string, "ready")
        XCTAssertEqual(checks.first { $0["name"]?.string == "definitely-not-a-tool" }?["status"]?.string, "failed")
        XCTAssertEqual(last(events)["ready"]?.bool, false)
    }

    // MARK: Folder suggestions

    func testFolderScanFindsRepositoriesAndSkipsTheRest() throws {
        let fm = FileManager.default
        for repo in ["code/app", "code/deep/lib", "Library/Caches/repo", "node_modules/pkg", ".hidden/repo", "a/b/c/too-deep"] {
            try fm.createDirectory(at: base.appending(path: repo + "/.git"), withIntermediateDirectories: true)
        }
        try fm.createSymbolicLink(atPath: base.appending(path: "link").path, withDestinationPath: base.appending(path: "code").path)
        let found = FolderScan.repositories(under: base).map { String($0.dropFirst(base.path.count + 1)) }
        XCTAssertEqual(found, ["code/app", "code/deep/lib"])
    }

    func testDeviceRootsStartWithHome() {
        XCTAssertEqual(MacRunner.roots(recent: []), [NSHomeDirectory()])
        XCTAssertEqual(MacRunner.roots(recent: [NSHomeDirectory() + "/GIT/app", "/Volumes/Work/app"]), [NSHomeDirectory(), "/Volumes/Work/app"])
    }

    // MARK: Exec

    func testExecStreamsOutputAndExitCode() async {
        let events = await run(["action": "exec", "command": "echo out; echo err >&2; pwd; exit 3"])
        XCTAssertEqual(events.first?["type"]?.string, "started")
        let stdout = events.filter { $0["type"]?.string == "stdout" }.compactMap { $0["text"]?.string }.joined()
        let stderr = events.filter { $0["type"]?.string == "stderr" }.compactMap { $0["text"]?.string }.joined()
        XCTAssertTrue(stdout.contains("out"))
        XCTAssertTrue(stdout.contains(root.path))
        XCTAssertEqual(stderr, "err\n")
        XCTAssertEqual(last(events)["exitCode"]?.int, 3)
        XCTAssertEqual(last(events)["status"]?.string, "failed")
        XCTAssertEqual(last(events)["truncated"]?.bool, false)
        // Under the limit: no gap and no tail.
        XCTAssertFalse(events.contains { $0["type"]?.string == "gap" || $0["tail"] != nil })
    }

    func testExecEnvironment() async {
        let events = await run(["action": "exec", "command": "echo $FOO $TERM $PAGER", "env": ["FOO": "bar"]])
        let stdout = events.filter { $0["type"]?.string == "stdout" }.compactMap { $0["text"]?.string }.joined()
        XCTAssertEqual(stdout, "bar dumb cat\n")
        XCTAssertEqual(last(events)["status"]?.string, "done")
    }

    func testExecTimeout() async {
        let start = Date()
        let events = await run(["action": "exec", "command": "sleep 30", "timeoutMs": 500])
        XCTAssertEqual(last(events)["status"]?.string, "timed_out")
        XCTAssertLessThan(Date().timeIntervalSince(start), 8)
    }

    func testCancel() async throws {
        let id = "job-\(UUID().uuidString)"
        let box = Box()
        let w = worker!
        let r = root!
        let job = Task.detached {
            await w.handle(["action": "exec", "id": .string(id), "root": .string(r.path), "command": "sleep 30"]) { box.add($0) }
        }
        // Wait until the job has started.
        for _ in 0..<50 where !box.events.contains(where: { $0["type"]?.string == "started" }) {
            try await Task.sleep(for: .milliseconds(50))
        }
        let cancelled = await run(["action": "cancel", "id": .string(id)])
        XCTAssertEqual(last(cancelled)["requested"]?.bool, true)
        // A running job was found and signalled.
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, true)
        await job.value
        XCTAssertEqual(box.events.last?["status"]?.string, "cancelled")
    }

    func testCancelOfAnUnknownIdStopsNothing() async {
        let cancelled = await run(["action": "cancel", "id": .string("nothing-\(UUID().uuidString)")])
        XCTAssertEqual(finals(cancelled).count, 1)
        XCTAssertEqual(last(cancelled)["type"]?.string, "result")
        XCTAssertEqual(last(cancelled)["requested"]?.bool, true)
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, false)
    }

    func testCancelOfAFinishedJobStopsNothing() async {
        let id = "done-\(UUID().uuidString)"
        let events = await run(["action": "exec", "id": .string(id), "command": "true"])
        XCTAssertEqual(last(events)["exitCode"]?.int, 0)
        XCTAssertEqual(worker.activeCount, 0)
        let cancelled = await run(["action": "cancel", "id": .string(id)])
        XCTAssertEqual(last(cancelled)["requested"]?.bool, true)
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, false)
    }

    /// Starts a long request on its own task and waits for its `started` event.
    private func start(_ fields: [String: JSONValue]) async throws -> (Task<Void, Never>, Box) {
        var req = fields
        if req["root"] == nil { req["root"] = .string(root.path) }
        if req["id"] == nil { req["id"] = .string(UUID().uuidString) }
        let box = Box()
        let w = worker!
        let request = JSONValue.object(req)
        let task = Task.detached { await w.handle(request) { box.add($0) } }
        for _ in 0..<100 where !box.events.contains(where: { $0["type"]?.string == "started" }) {
            try await Task.sleep(for: .milliseconds(50))
        }
        return (task, box)
    }

    private func finals(_ events: [JSONValue]) -> [JSONValue] {
        events.filter { $0["type"]?.string == "result" || $0["type"]?.string == "error" }
    }

    func testCancelBeforeStartIsHonoured() async {
        let id = "early-\(UUID().uuidString)"
        let cancelled = await run(["action": "cancel", "id": .string(id)])
        XCTAssertEqual(last(cancelled)["requested"]?.bool, true)
        // Nothing ran yet: nothing stopped, but the tombstone is kept.
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, false)
        let began = Date()
        let events = await run(["action": "exec", "id": .string(id), "command": "sleep 30"])
        XCTAssertEqual(finals(events).count, 1)
        XCTAssertEqual(last(events)["status"]?.string, "cancelled")
        XCTAssertFalse(events.contains { $0["type"]?.string == "started" })
        XCTAssertLessThan(Date().timeIntervalSince(began), 5)
        XCTAssertEqual(worker.activeCount, 0)
    }

    func testCancelAllEndsARunningExecWithOneFinalEvent() async throws {
        let (job, box) = try await start(["action": "exec", "command": "sleep 30"])
        XCTAssertEqual(worker.activeCount, 1)
        let began = Date()
        worker.cancelAll(reason: "Vertex stopped serving on this Mac.")
        await job.value
        XCTAssertLessThan(Date().timeIntervalSince(began), 8)
        XCTAssertEqual(finals(box.events).count, 1)
        XCTAssertEqual(box.events.last?["type"]?.string, "result")
        XCTAssertEqual(box.events.last?["status"]?.string, "cancelled")
        XCTAssertEqual(worker.activeCount, 0)
        // Operations that begin afterwards run normally.
        let after = await run(["action": "exec", "command": "echo ok"])
        XCTAssertEqual(last(after)["status"]?.string, "done")
    }

    func testCancelKillsTheWholeGroup() async throws {
        let id = "group-\(UUID().uuidString)"
        let (job, box) = try await start(["action": "exec", "id": .string(id), "command": "sleep 30 & echo $!; wait"])
        var child: pid_t = 0
        for _ in 0..<100 where child == 0 {
            let out = box.events.filter { $0["type"]?.string == "stdout" }.compactMap { $0["text"]?.string }.joined()
            if let pid = pid_t(out.trimmingCharacters(in: .whitespacesAndNewlines)) { child = pid } else {
                try await Task.sleep(for: .milliseconds(50))
            }
        }
        XCTAssertGreaterThan(child, 0)
        _ = await run(["action": "cancel", "id": .string(id)])
        await job.value
        XCTAssertEqual(box.events.last?["status"]?.string, "cancelled")
        var gone = false
        for _ in 0..<60 where !gone {
            gone = kill(child, 0) == -1 && errno == ESRCH
            if !gone { try await Task.sleep(for: .milliseconds(50)) }
        }
        XCTAssertTrue(gone, "the background sleep survived the cancel")
    }

    func testSignalledExitCodeIsNegative() async {
        let events = await run(["action": "exec", "command": "kill -KILL $$"])
        XCTAssertEqual(last(events)["exitCode"]?.int, -9)
        XCTAssertEqual(last(events)["status"]?.string, "failed")
    }

    func testExecJoinsOutputIntoChunks() async {
        let events = await run(["action": "exec", "command": "for i in $(seq 1 20000); do echo line $i; done"])
        let chunks = events.filter { $0["type"]?.string == "stdout" }
        let text = chunks.compactMap { $0["text"]?.string }.joined()
        XCTAssertEqual(text.split(separator: "\n").count, 20000)
        XCTAssertLessThan(chunks.count, 200)
        XCTAssertEqual(last(events)["status"]?.string, "done")
    }

    /// Text of `stream`'s events: the streamed head, or the tail sent after the gap.
    private func text(_ events: [JSONValue], _ stream: String, tail: Bool) -> String {
        events.filter { $0["type"]?.string == stream && ($0["tail"]?.bool ?? false) == tail }
            .compactMap { $0["text"]?.string }.joined()
    }

    func testExecSendsTheTailPastTheLimit() async {
        let events = await run(["action": "exec", "command": "head -c 6000000 /dev/zero | tr '\\0' a; echo END"])
        let total = 6_000_000 + 4
        let head = text(events, "stdout", tail: false)
        let tail = text(events, "stdout", tail: true)
        XCTAssertEqual(head.utf8.count, RunnerWorker.limit)
        XCTAssertTrue(head.utf8.allSatisfy { $0 == UInt8(ascii: "a") })
        XCTAssertEqual(tail.utf8.count, RunnerWorker.tailLimit)
        XCTAssertTrue(tail.hasSuffix("aEND\n"))
        XCTAssertTrue(tail.utf8.dropLast(4).allSatisfy { $0 == UInt8(ascii: "a") })
        let gaps = events.filter { $0["type"]?.string == "gap" }
        XCTAssertEqual(gaps.count, 1)
        XCTAssertEqual(gaps.first?["stream"]?.string, "stdout")
        XCTAssertEqual(gaps.first?["omittedBytes"]?.int, total - RunnerWorker.limit - RunnerWorker.tailLimit)
        // Order: the head, then the gap, then the tail, then the result.
        let gapAt = events.firstIndex { $0["type"]?.string == "gap" } ?? -1
        let lastHead = events.lastIndex { $0["type"]?.string == "stdout" && $0["tail"] == nil } ?? Int.max
        let firstTail = events.firstIndex { $0["tail"]?.bool == true } ?? -1
        XCTAssertLessThan(lastHead, gapAt)
        XCTAssertLessThan(gapAt, firstTail)
        XCTAssertEqual(events.last?["type"]?.string, "result")
        XCTAssertEqual(last(events)["truncated"]?.bool, true)
        XCTAssertEqual(last(events)["status"]?.string, "done")
        XCTAssertEqual(last(events)["exitCode"]?.int, 0)
        // Chunks of at most `chunk` bytes, as the head.
        XCTAssertTrue(events.allSatisfy { ($0["text"]?.string?.utf8.count ?? 0) <= RunnerWorker.chunk })
    }

    /// The limit counts both streams; each stream past it gets its own gap and tail.
    func testExecTailIsPerStream() async {
        let events = await run(["action": "exec", "command": "head -c 5000000 /dev/zero | tr '\\0' b >&2; echo out"])
        let gaps = events.filter { $0["type"]?.string == "gap" }
        XCTAssertEqual(gaps.compactMap { $0["stream"]?.string }.sorted(), ["stderr", "stdout"])
        let stderrGap = gaps.first { $0["stream"]?.string == "stderr" }
        XCTAssertEqual(stderrGap?["omittedBytes"]?.int, 5_000_000 - RunnerWorker.limit - RunnerWorker.tailLimit)
        XCTAssertEqual(text(events, "stderr", tail: false).utf8.count, RunnerWorker.limit)
        XCTAssertEqual(text(events, "stderr", tail: true).utf8.count, RunnerWorker.tailLimit)
        // stdout came after the limit: all of it is in its tail, nothing left out.
        XCTAssertEqual(gaps.first { $0["stream"]?.string == "stdout" }?["omittedBytes"]?.int, 0)
        XCTAssertEqual(text(events, "stdout", tail: false), "")
        XCTAssertEqual(text(events, "stdout", tail: true), "out\n")
        XCTAssertEqual(last(events)["truncated"]?.bool, true)
    }

    /// A tail never starts in the middle of a character.
    func testExecTailStartsOnACharacter() async {
        // Exactly 4 MiB of "a", then "é" (2 bytes) repeated and a "z": past the
        // limit come 2 * (256 Ki + 1001) + 1 bytes, over twice the tail, so the
        // tail is trimmed while it grows (and may be cut inside an "é" then).
        // The last 256 KiB, an even count ending with "z", begin with the
        // second byte of an "é", which the tail must leave out.
        let pairs = RunnerWorker.tailLimit + 1001
        let command = "head -c \(RunnerWorker.limit) /dev/zero | tr '\\0' a; "
            + "yes 'é' | tr -d '\\n' | head -c \(pairs * 2); printf z"
        let events = await run(["action": "exec", "command": .string(command)])
        XCTAssertEqual(text(events, "stdout", tail: false).utf8.count, RunnerWorker.limit)
        let tail = text(events, "stdout", tail: true)
        XCTAssertFalse(tail.contains("\u{FFFD}"))
        XCTAssertTrue(tail.hasPrefix("éé"))
        XCTAssertTrue(tail.hasSuffix("éz"))
        XCTAssertEqual(tail.utf8.count, RunnerWorker.tailLimit - 1)
        let gap = events.first { $0["type"]?.string == "gap" }
        XCTAssertEqual(gap?["omittedBytes"]?.int, pairs * 2 + 1 - (RunnerWorker.tailLimit - 1))
        XCTAssertEqual(last(events)["status"]?.string, "done")
    }

    /// Whether any output event's text holds U+FFFD.
    private func hasReplacement(_ events: [JSONValue]) -> Bool {
        events.contains { $0["text"]?.string?.unicodeScalars.contains("\u{FFFD}") ?? false }
    }

    /// A character cut in two by the 4 MiB limit is not sent in the head: its
    /// first byte begins the tail, so it arrives whole and nothing is left out.
    func testExecHeadCutInsideACharacter() async {
        // limit - 1 bytes of "a", then "é" (C3 A9) across the limit, then "x\n".
        let command = "head -c \(RunnerWorker.limit - 1) /dev/zero | tr '\\0' a; printf 'é'; echo x"
        let events = await run(["action": "exec", "command": .string(command)])
        let head = text(events, "stdout", tail: false)
        XCTAssertEqual(head.utf8.count, RunnerWorker.limit - 1)
        XCTAssertTrue(head.utf8.allSatisfy { $0 == UInt8(ascii: "a") })
        XCTAssertEqual(text(events, "stdout", tail: true), "éx\n")
        XCTAssertFalse(hasReplacement(events))
        let gaps = events.filter { $0["type"]?.string == "gap" }
        XCTAssertEqual(gaps.count, 1)
        // Sent even though nothing was left out.
        XCTAssertEqual(gaps.first?["stream"]?.string, "stdout")
        XCTAssertEqual(gaps.first?["omittedBytes"]?.int, 0)
        XCTAssertEqual(last(events)["truncated"]?.bool, true)
        XCTAssertEqual(last(events)["status"]?.string, "done")
    }

    /// A partial character pending in the other stream when output goes past
    /// the limit moves to the front of that stream's tail.
    func testExecPartialCharacterInTheOtherStreamMovesToItsTail() async {
        // stderr: E2 (the start of a euro sign), then stdout floods past the
        // limit, then stderr: 82 AC " ok". The sleeps let each part be read in turn.
        let flood = RunnerWorker.limit + 1000
        let command = "printf '\\xe2' >&2; sleep 0.3; head -c \(flood) /dev/zero | tr '\\0' a; sleep 0.3; "
            + "printf '\\x82\\xac ok' >&2"
        let events = await run(["action": "exec", "command": .string(command)])
        XCTAssertFalse(hasReplacement(events))
        XCTAssertEqual(text(events, "stderr", tail: false), "")
        XCTAssertEqual(text(events, "stderr", tail: true), "\u{20AC} ok")
        let gaps = events.filter { $0["type"]?.string == "gap" }
        XCTAssertEqual(gaps.first { $0["stream"]?.string == "stderr" }?["omittedBytes"]?.int, 0)
        // stdout: the 1 byte of stderr counts toward the limit, so its head is
        // limit - 1 bytes and its tail (under `tailLimit`) the other 1001.
        XCTAssertEqual(text(events, "stdout", tail: false).utf8.count, RunnerWorker.limit - 1)
        XCTAssertEqual(text(events, "stdout", tail: true).utf8.count, 1001)
        XCTAssertEqual(gaps.first { $0["stream"]?.string == "stdout" }?["omittedBytes"]?.int, 0)
        XCTAssertEqual(last(events)["truncated"]?.bool, true)
        XCTAssertEqual(last(events)["status"]?.string, "done")
    }

    func testWriteOntoAFolderFailsAndKeepsIt() async throws {
        let folder = root.appending(path: "src")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("keep".utf8).write(to: folder.appending(path: "main.swift"))
        let events = await run(["action": "write", "path": "src", "base64": .string(Data("x".utf8).base64EncodedString())])
        XCTAssertEqual(last(events)["type"]?.string, "error")
        XCTAssertEqual(try String(contentsOf: folder.appending(path: "main.swift"), encoding: .utf8), "keep")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), ["src"])
    }

    func testWriteReplacesAFileAndKeepsItsMode() async throws {
        let file = root.appending(path: "run.sh")
        try Data("old".utf8).write(to: file)
        XCTAssertEqual(chmod(file.path, 0o755), 0)
        let events = await run(["action": "write", "path": "run.sh", "base64": .string(Data("new".utf8).base64EncodedString())])
        XCTAssertEqual(last(events)["type"]?.string, "result")
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "new")
        let mode = try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int
        XCTAssertEqual(mode, 0o755)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), ["run.sh"])
    }

    // MARK: Terminal

    func testTerminalOpensTakesInputAndCloses() async throws {
        let id = "pty-\(UUID().uuidString)"
        let (term, box) = try await start(["action": "pty", "id": .string(id), "cols": 80, "rows": 24, "env": quietShell])
        XCTAssertTrue(box.events.contains { $0["type"]?.string == "started" })
        let input = await run(["action": "pty.input", "id": .string(id),
                               "base64": .string(Data("echo vertex-$((40+2))\n".utf8).base64EncodedString())])
        XCTAssertEqual(last(input)["ok"]?.bool, true)
        var seen = false
        for _ in 0..<200 where !seen {
            let bytes = box.events.filter { $0["type"]?.string == "output" }
                .compactMap { Data(base64Encoded: $0["base64"]?.string ?? "") }.reduce(Data(), +)
            seen = String(decoding: bytes, as: UTF8.self).contains("vertex-42")
            if !seen { try await Task.sleep(for: .milliseconds(50)) }
        }
        XCTAssertTrue(seen)
        let resized = await run(["action": "pty.resize", "id": .string(id), "cols": 100, "rows": 30])
        XCTAssertEqual(last(resized)["ok"]?.bool, true)
        _ = await run(["action": "pty.input", "id": .string(id), "base64": .string(Data("exit 0\n".utf8).base64EncodedString())])
        await term.value
        XCTAssertEqual(finals(box.events).count, 1)
        XCTAssertEqual(box.events.last?["type"]?.string, "result")
        XCTAssertEqual(box.events.last?["exitCode"]?.int, 0)
        let late = await run(["action": "pty.input", "id": .string(id), "base64": "eA=="])
        XCTAssertEqual(last(late)["error"]?.string, "This terminal has closed.")
        XCTAssertEqual(worker.activeCount, 0)
    }

    /// zsh with no user startup files (ZDOTDIR points at an empty folder).
    private var quietShell: JSONValue { ["ZDOTDIR": .string(base.path)] }

    func testTerminalLifetimeEndsIt() async throws {
        let id = "pty-\(UUID().uuidString)"
        let began = Date()
        let (term, box) = try await start(["action": "pty", "id": .string(id), "timeoutMs": 500, "env": quietShell])
        await term.value
        XCTAssertLessThan(Date().timeIntervalSince(began), 10)
        XCTAssertEqual(finals(box.events).count, 1)
        XCTAssertEqual(box.events.last?["status"]?.string, "timed_out")
        XCTAssertEqual(worker.activeCount, 0)
    }

    /// `activity`: idle right after `started`, busy while a program runs in
    /// front of the shell, idle again once it ends (checked every 0.2 s here).
    func testTerminalReportsActivity() async throws {
        worker = RunnerWorker(protected: .init(exact: ["/"], tree: ["/System", "/usr"]), path: "/usr/bin:/bin:/usr/sbin:/sbin",
                              shell: "/bin/zsh", activityInterval: 0.2)
        let id = "pty-\(UUID().uuidString)"
        let (term, box) = try await start(["action": "pty", "id": .string(id), "env": quietShell])
        func states() -> [Bool] {
            box.events.filter { $0["type"]?.string == "activity" }.compactMap { $0["busy"]?.bool }
        }
        // Idle while the shell waits at its prompt (several checks pass).
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(states(), [false])
        let input = await run(["action": "pty.input", "id": .string(id),
                               "base64": .string(Data("sleep 2\n".utf8).base64EncodedString())])
        XCTAssertEqual(last(input)["ok"]?.bool, true)
        for _ in 0..<300 where states() != [false, true, false] {
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertEqual(states(), [false, true, false])
        // The first one comes right after `started`.
        let types = box.events.compactMap { $0["type"]?.string }
        let startedAt = types.firstIndex(of: "started") ?? -1
        XCTAssertEqual(types.firstIndex(of: "activity"), startedAt + 1)
        _ = await run(["action": "pty.input", "id": .string(id), "base64": .string(Data("exit 0\n".utf8).base64EncodedString())])
        await term.value
        XCTAssertEqual(finals(box.events).count, 1)
        XCTAssertEqual(box.events.last?["exitCode"]?.int, 0)
    }

    func testCancelHangsUpATerminal() async throws {
        let id = "pty-\(UUID().uuidString)"
        let (term, box) = try await start(["action": "pty", "id": .string(id), "env": quietShell])
        let cancelled = await run(["action": "cancel", "id": .string(id)])
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, true)
        await term.value
        XCTAssertEqual(finals(box.events).count, 1)
        XCTAssertEqual(box.events.last?["status"]?.string, "cancelled")
        XCTAssertEqual(worker.activeCount, 0)
    }

    // MARK: Lifecycle

    /// A background child holding stdout (`npm run dev &`) does not hold the
    /// job: it ends about 2 s after its shell, with the shell's exit code, and
    /// the child is left running (as in a terminal).
    func testExecReturnsWhileABackgroundChildHoldsStdout() async throws {
        let began = Date()
        let events = await run(["action": "exec", "command": "sleep 30 & echo hi"])
        XCTAssertLessThan(Date().timeIntervalSince(began), 4)
        let pgid = pid_t(try XCTUnwrap(events.first { $0["type"]?.string == "started" }?["pid"]?.int))
        defer { killpg(pgid, SIGKILL) }
        XCTAssertEqual(text(events, "stdout", tail: false), "hi\n")
        XCTAssertEqual(last(events)["exitCode"]?.int, 0)
        XCTAssertEqual(last(events)["status"]?.string, "done")
        XCTAssertEqual(killpg(pgid, 0), 0, "the background sleep should still run")
        XCTAssertEqual(worker.activeCount, 0)
    }

    /// A background child that keeps writing after its job ended is not killed
    /// by SIGPIPE (its pipes are drained), and `cancelAll` still stops it.
    func testBackgroundChildKeepsWritingAfterTheJobEnds() async throws {
        let began = Date()
        let events = await run(["action": "exec",
                                "command": "(sleep 1; while true; do echo tick; sleep 0.2; done) & echo hi"])
        XCTAssertLessThan(Date().timeIntervalSince(began), 4)
        let pgid = pid_t(try XCTUnwrap(events.first { $0["type"]?.string == "started" }?["pid"]?.int))
        defer { killpg(pgid, SIGKILL) }
        XCTAssertTrue(text(events, "stdout", tail: false).hasPrefix("hi\n"))
        XCTAssertEqual(last(events)["exitCode"]?.int, 0)
        // Ticking for 3 s more, into pipes nobody reads but the drainer.
        try await Task.sleep(for: .seconds(3))
        XCTAssertEqual(killpg(pgid, 0), 0, "the background child died (SIGPIPE?)")
        worker.cancelAll(reason: "test")
        var gone = false
        for _ in 0..<100 where !gone {
            gone = killpg(pgid, 0) == -1 && errno == ESRCH
            if !gone { try await Task.sleep(for: .milliseconds(50)) }
        }
        XCTAssertTrue(gone, "cancelAll left the background child running")
    }

    /// `cancel` of an ended job's id reaches the group it left running.
    func testCancelReachesAGroupLeftRunning() async throws {
        let id = "linger-\(UUID().uuidString)"
        let events = await run(["action": "exec", "id": .string(id), "command": "sleep 30 & echo hi"])
        let pgid = pid_t(try XCTUnwrap(events.first { $0["type"]?.string == "started" }?["pid"]?.int))
        defer { killpg(pgid, SIGKILL) }
        XCTAssertEqual(killpg(pgid, 0), 0)
        let cancelled = await run(["action": "cancel", "id": .string(id)])
        XCTAssertEqual(last(cancelled)["stopped"]?.bool, true)
        var gone = false
        for _ in 0..<100 where !gone {
            gone = killpg(pgid, 0) == -1 && errno == ESRCH
            if !gone { try await Task.sleep(for: .milliseconds(50)) }
        }
        XCTAssertTrue(gone)
    }

    /// Terminal controls need no workspace: a missing root does not stand in their way.
    func testTerminalControlsSkipTheWorkspaceCheck() async {
        let events = await run(["action": "pty.input", "id": "no-such-terminal", "base64": "eA==",
                                "root": .string(base.appending(path: "no-such-root").path)])
        XCTAssertEqual(last(events)["error"]?.string, "This terminal has closed.")
    }

    /// A failed write removes the folders it created for the file.
    func testFailedWriteRemovesTheFoldersItCreated() async throws {
        let name = String(repeating: "x", count: 300)  // over NAME_MAX: the write fails
        let events = await run(["action": "write", "path": .string("new/deeper/" + name),
                                "base64": .string(Data("x".utf8).base64EncodedString())])
        XCTAssertEqual(last(events)["type"]?.string, "error")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), [])
    }

    func testFullDiskCodes() {
        XCTAssertEqual(RunnerWorker.code(errno: ENOSPC), "ENOSPC")
        XCTAssertEqual(RunnerWorker.code(errno: EDQUOT), "EDQUOT")
        XCTAssertEqual(RunnerWorker.code(errno: EROFS), "EROFS")
        XCTAssertEqual(RunnerWorker.code(of: CocoaError(.fileWriteOutOfSpace)), "ENOSPC")
    }

    /// More reads than the gate lets through at once all complete.
    func testManyReadsAtOnceAllComplete() async throws {
        let data = try patterned("gate.bin", count: 2000)
        let results = await withTaskGroup(of: Data?.self) { group -> [Data?] in
            for _ in 0..<(RunnerWorker.maxReads * 3) {
                group.addTask { [self] in
                    let events = await self.run(["action": "read", "path": "gate.bin"])
                    return self.bytes(self.last(events))
                }
            }
            var all: [Data?] = []
            for await r in group { all.append(r) }
            return all
        }
        XCTAssertEqual(results.count, RunnerWorker.maxReads * 3)
        XCTAssertTrue(results.allSatisfy { $0 == data })
    }
}

/// The login environment's parsing, PATH merging and event size estimate: pure functions.
final class RunnerEnvironmentTests: XCTestCase {
    func testParseEnvironmentIgnoresNoiseAroundTheMarkers() {
        let begin = "__VERTEX_ENV_BEGIN_T__", end = "__VERTEX_ENV_END_T__"
        var blob = Array("Last login: today\nnvm: using node 20\n\u{1b}[1mwelcome\u{1b}[0m\n".utf8)
        blob += Array(begin.utf8)
        for entry in ["PATH=/Users/me/.nvm/versions/node/v20/bin:/usr/bin", "LANG=fr_FR.UTF-8",
                      "MULTI=line one\nline two", "EQ=a=b", "SHLVL=2", "PWD=/Users/me", "_=/usr/bin/env", "=junk", "NOEQUALS"] {
            blob += Array(entry.utf8) + [0]
        }
        blob += Array(end.utf8)
        blob += Array("\nlogout\n__VERTEX_ENV_END_T__ again\0".utf8)
        let env = RunnerWorker.parseEnvironment(blob, begin: begin, end: end)
        XCTAssertEqual(env, ["PATH": "/Users/me/.nvm/versions/node/v20/bin:/usr/bin", "LANG": "fr_FR.UTF-8",
                             "MULTI": "line one\nline two", "EQ": "a=b"])
    }

    /// When a way of reading gives nothing usable, the next one is tried, in order.
    func testLoginEnvironmentFallsBackInOrder() {
        var tried: [[String]] = []
        let env = RunnerWorker.readLoginEnvironment(shell: "/opt/homebrew/bin/fish", run: { argv in
            tried.append(Array(argv.dropLast()))
            guard tried.count == 3, let script = argv.last else { return Array("exec tmux: noise only".utf8) }
            // The script: printf '%s' 'BEGIN'; /usr/bin/env -0; printf '%s' 'END'
            let parts = script.components(separatedBy: "'")
            return Array((parts[3] + "PATH=/from/zsh\u{0}" + parts[7]).utf8)
        })
        XCTAssertEqual(tried, [["/opt/homebrew/bin/fish", "-l", "-i", "-c"], ["/opt/homebrew/bin/fish", "-l", "-c"],
                               ["/bin/zsh", "-l", "-c"]])
        XCTAssertEqual(env, ["PATH": "/from/zsh"])
        var count = 0
        XCTAssertNil(RunnerWorker.readLoginEnvironment(shell: "/bin/bash", run: { _ in count += 1; return [] }))
        XCTAssertEqual(count, 3)
    }

    func testLoginAttemptsForEachShell() {
        XCTAssertEqual(RunnerWorker.loginAttempts(shell: "/bin/zsh"), [["/bin/zsh", "-l", "-i", "-c"], ["/bin/zsh", "-l", "-c"]])
        // csh and tcsh: `-l` only alone, so straight to the non-interactive forms.
        XCTAssertEqual(RunnerWorker.loginAttempts(shell: "/bin/tcsh"), [["/bin/tcsh", "-c"], ["/bin/zsh", "-l", "-c"]])
        XCTAssertEqual(RunnerWorker.loginAttempts(shell: "/bin/csh"), [["/bin/csh", "-c"], ["/bin/zsh", "-l", "-c"]])
    }

    /// A holder stuck past `stale` stops counting; when it leaves at last it
    /// frees only its own place.
    func testGateLetsWaitersPastAStuckHolder() async throws {
        let gate = RunnerGate(1, stale: 0.3)
        let stuck = await gate.enter()
        let began = Date()
        let second = await gate.enter()
        XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(began), 0.25)
        gate.leave(stuck)  // late: `second` still holds the one place
        let entered = Flag()
        let third = Task { () -> UInt64 in
            let ticket = await gate.enter()
            entered.set()
            return ticket
        }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(entered.isSet, "a stale holder leaving freed a second place")
        gate.leave(second)
        let ticket = await third.value
        XCTAssertTrue(entered.isSet)
        gate.leave(ticket)
    }

    func testParseEnvironmentNeedsBothMarkersAndAPath() {
        let begin = "__B__", end = "__E__"
        XCTAssertNil(RunnerWorker.parseEnvironment(Array("PATH=/bin\0".utf8), begin: begin, end: end))
        XCTAssertNil(RunnerWorker.parseEnvironment(Array("__B__PATH=/bin\0".utf8), begin: begin, end: end))
        XCTAssertNil(RunnerWorker.parseEnvironment(Array("__B__HOME=/x\0__E__".utf8), begin: begin, end: end))
        XCTAssertEqual(RunnerWorker.parseEnvironment(Array("__B__PATH=/bin\0__E__".utf8), begin: begin, end: end),
                       ["PATH": "/bin"])
    }

    func testMergedPathAddsKnownFoldersThatExist() {
        let merged = RunnerWorker.mergedPath("/usr/bin:/opt/homebrew/bin:", extra: ["/opt/homebrew/bin", "/usr/local/bin", "/nope"],
                                             exists: { $0 != "/nope" })
        XCTAssertEqual(merged, "/usr/bin:/opt/homebrew/bin:/usr/local/bin")
    }

    /// The user's shell gives a login environment with a PATH (skipped where none can run).
    func testReadLoginEnvironmentFromTheUsersShell() throws {
        guard let env = RunnerWorker.readLoginEnvironment(shell: RunnerWorker.loginShell()) else {
            throw XCTSkip("the login shell gave no environment here")
        }
        XCTAssertNotNil(env["PATH"])
        XCTAssertNil(env["SHLVL"])
    }

    func testEstimatedSizeIsNotBelowTheEncodedSize() throws {
        let events: [JSONValue] = [
            ["type": "stdout", "text": "line \"one\"\n\ttab \\ slash / é"],
            ["type": "output", "base64": .string(Data(count: 3000).base64EncodedString())],
            ["type": "result", "exitCode": .null, "status": "done", "truncated": false, "list": [1, 2, "x"]],
        ]
        for event in events {
            let encoded = try JSONEncoder().encode(event).count
            let estimate = RunnerWorker.estimatedSize(of: event)
            XCTAssertGreaterThanOrEqual(estimate, encoded, "\(event)")
            XCTAssertLessThan(estimate, encoded * 2 + 64, "\(event)")
        }
    }
}

/// Leftover jobs of a crashed app: recorded process groups ended on the next launch.
final class RunnerChildrenTests: XCTestCase {
    private var file: URL!
    private var spawned: [pid_t] = []

    override func setUpWithError() throws {
        file = URL(fileURLWithPath: NSTemporaryDirectory()).appending(path: "vertex-children-\(UUID().uuidString)/runner-children.json")
    }

    override func tearDownWithError() throws {
        for pid in spawned {
            kill(pid, SIGKILL)
            var status: Int32 = 0
            _ = waitpid(pid, &status, 0)
        }
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    /// `argv` (by default `sleep 30`) leading its own process group, as an exec job's shell does.
    private func leftover(_ argv: [String] = ["/bin/sleep", "30"]) throws -> pid_t {
        var attr: posix_spawnattr_t? = nil
        posix_spawnattr_init(&attr)
        defer { posix_spawnattr_destroy(&attr) }
        // Default dispositions and an empty mask, as RunnerWorker spawns jobs:
        // the test host may ignore SIGTERM, and a child would inherit that.
        posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))
        posix_spawnattr_setpgroup(&attr, 0)
        var everySignal = sigset_t(), noSignal = sigset_t()
        sigfillset(&everySignal)
        sigdelset(&everySignal, SIGKILL)
        sigdelset(&everySignal, SIGSTOP)
        sigemptyset(&noSignal)
        posix_spawnattr_setsigdefault(&attr, &everySignal)
        posix_spawnattr_setsigmask(&attr, &noSignal)
        let cArgs = argv.map { strdup($0) } + [nil]
        defer { cArgs.forEach { free($0) } }
        let noEnv: [UnsafeMutablePointer<CChar>?] = [nil]
        var pid: pid_t = 0
        let rc = posix_spawn(&pid, argv[0], nil, &attr, cArgs, noEnv)
        guard rc == 0 else { throw XCTSkip("posix_spawn failed: \(rc)") }
        spawned.append(pid)
        return pid
    }

    /// Waits up to 5 s for `pid` to end; the signal that ended it, or nil if it still runs.
    private func endingSignal(_ pid: pid_t) async throws -> Int32? {
        for _ in 0..<100 {
            var status: Int32 = 0
            if waitpid(pid, &status, WNOHANG) == pid {
                spawned.removeAll { $0 == pid }
                return status & 0x7f
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        return nil
    }

    /// An entry of an app that no longer runs (no process has this pid).
    private func entry(_ pid: pid_t, start: UInt64) -> RunnerChildren.Entry {
        .init(pgid: pid, pid: pid, start: start, owner: 99_999_999, ownerStart: 1, session: false)
    }

    func testReapEndsALeftoverGroup() async throws {
        let pid = try leftover()
        let start = try XCTUnwrap(RunnerChildren.startTime(pid))
        RunnerChildren.save([entry(pid, start: start)], to: file)
        let signalled = RunnerChildren.reapLeftovers(file: file, grace: 2)
        XCTAssertEqual(signalled.map(\.pid), [pid])
        let signal = try await endingSignal(pid)
        XCTAssertEqual(signal, SIGTERM)
        XCTAssertEqual(RunnerChildren.load(file), [])
    }

    /// The leader gone, its group lives on (`npm run dev &`): the group is still ended.
    func testReapEndsAGroupWhoseLeaderExited() async throws {
        let leader = try leftover(["/bin/sh", "-c", "/bin/sleep 30 & exit 0"])
        let start = try XCTUnwrap(RunnerChildren.startTime(leader))
        RunnerChildren.save([entry(leader, start: start)], to: file)
        // Reap the shell, so no zombie stands in for the leader.
        var status: Int32 = 0
        XCTAssertEqual(waitpid(leader, &status, 0), leader)
        spawned.removeAll { $0 == leader }
        XCTAssertNil(RunnerChildren.startTime(leader))
        let members = RunnerChildren.groupMembers(leader)
        XCTAssertEqual(members.count, 1, "the background sleep, now under launchd")
        let sleeper = try XCTUnwrap(members.first?.pid)
        XCTAssertGreaterThanOrEqual(members.first?.start ?? 0, start)
        let signalled = RunnerChildren.reapLeftovers(file: file, grace: 2)
        XCTAssertEqual(signalled.map(\.pid), [leader])
        var gone = false
        for _ in 0..<100 where !gone {
            gone = kill(sleeper, 0) == -1 && errno == ESRCH
            if !gone { try await Task.sleep(for: .milliseconds(50)) }
        }
        if !gone { kill(sleeper, SIGKILL) }
        XCTAssertTrue(gone, "the leaderless group survived the reap")
        XCTAssertEqual(RunnerChildren.load(file), [])
    }

    /// A pid now used by another process (another start time) is never signalled.
    func testReapSparesAProcessWithAnotherStartTime() async throws {
        let pid = try leftover()
        let start = try XCTUnwrap(RunnerChildren.startTime(pid))
        RunnerChildren.save([entry(pid, start: start + 1)], to: file)
        let signalled = RunnerChildren.reapLeftovers(file: file, grace: 0.2)
        XCTAssertEqual(signalled, [])
        try await Task.sleep(for: .milliseconds(300))
        var status: Int32 = 0
        XCTAssertEqual(waitpid(pid, &status, WNOHANG), 0, "the process was killed")
        XCTAssertEqual(kill(pid, 0), 0)
        // The stale entry is cleared all the same.
        XCTAssertEqual(RunnerChildren.load(file), [])
    }

    /// Entries of an app still running (here, this test process) are left alone.
    func testReapKeepsTheEntriesOfARunningApp() async throws {
        let pid = try leftover()
        let start = try XCTUnwrap(RunnerChildren.startTime(pid))
        let me = try XCTUnwrap(RunnerChildren.startTime(getpid()))
        let mine = RunnerChildren.Entry(pgid: pid, pid: pid, start: start, owner: getpid(), ownerStart: me, session: false)
        RunnerChildren.save([mine], to: file)
        XCTAssertEqual(RunnerChildren.reapLeftovers(file: file, grace: 0.2), [])
        var status: Int32 = 0
        XCTAssertEqual(waitpid(pid, &status, WNOHANG), 0)
        XCTAssertEqual(RunnerChildren.load(file), [mine])
    }
}

/// JSONValue.int never traps on numbers that do not fit.
final class JSONIntTests: XCTestCase {
    func testIntOfOutOfRangeNumbers() {
        XCTAssertNil(JSONValue.number(1e300).int)
        XCTAssertNil(JSONValue.number(-1e300).int)
        XCTAssertNil(JSONValue.number(.nan).int)
        XCTAssertNil(JSONValue.number(.infinity).int)
        XCTAssertEqual(JSONValue.number(-0.5).int, 0)
        XCTAssertEqual(JSONValue.number(2.9).int, 2)
        XCTAssertEqual(JSONValue.number(-3).int, -3)
        XCTAssertNil(JSONValue.string("1").int)
    }
}

/// Collects events from the worker's threads.
/// A flag set from another task.
private final class Flag: @unchecked Sendable {
    private var value = false
    private let lock = NSLock()
    func set() { lock.lock(); value = true; lock.unlock() }
    var isSet: Bool { lock.lock(); defer { lock.unlock() }; return value }
}

private final class Box: @unchecked Sendable {
    private var list: [JSONValue] = []
    private let lock = NSLock()
    func add(_ e: JSONValue) { lock.lock(); list.append(e); lock.unlock() }
    var events: [JSONValue] { lock.lock(); defer { lock.unlock() }; return list }
}
