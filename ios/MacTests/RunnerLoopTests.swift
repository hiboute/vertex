import XCTest
@testable import Vertex

/// The Mac runner's connection loop: posts cut to size, per-op sequence
/// numbers, dedupe of redelivered ops, ordering per request id, backoff, and
/// how a failed post is handled.
final class RunnerLoopTests: XCTestCase {
    // MARK: Batching

    func testPostsHoldAtMost500Events() {
        let ranges = EventBatching.split(Array(repeating: 10, count: 1201))
        XCTAssertEqual(ranges, [0..<500, 500..<1000, 1000..<1201])
    }

    func testPostsHoldAtMostAboutOneMiB() {
        let ranges = EventBatching.split([400_000, 400_000, 400_000, 10], maxBytes: 1_000_000)
        XCTAssertEqual(ranges, [0..<2, 2..<4])
    }

    func testALargerEventGoesAlone() {
        XCTAssertEqual(EventBatching.split([10, 3_000_000, 10], maxBytes: 1_000_000), [0..<1, 1..<2, 2..<3])
        XCTAssertEqual(EventBatching.prefix([]), 0)
    }

    // MARK: Sink

    func testSinkNumbersEventsAndKeepsTheFinal() {
        let budget = EventBudget(limit: 300)
        let sink = EventSink(op: "op1", budget: budget)
        sink.add(["type": "stdout", "text": .string(String(repeating: "a", count: 100))])
        sink.add(["type": "stdout", "text": .string(String(repeating: "b", count: 400))])  // over the budget
        sink.add(["type": "result", "exitCode": 0])  // kept even over the budget
        sink.add(["type": "stdout", "text": "late"])  // after the final: ignored
        XCTAssertTrue(sink.isFinished)
        let batch = sink.peek()!
        XCTAssertEqual(batch.events.map { $0["seq"]?.int }, [1, 2])
        XCTAssertEqual(batch.events.map { $0["op"]?.string }, ["op1", "op1"])
        XCTAssertEqual(batch.events.last?["event"]?["type"]?.string, "result")
        XCTAssertTrue(batch.hasFinal)
        XCTAssertEqual(sink.takeDropped(), 1)
        XCTAssertEqual(sink.takeDropped(), 0)
        sink.commit(batch)
        XCTAssertNil(sink.peek())
        XCTAssertEqual(sink.bytes, 0)
        XCTAssertEqual(budget.used, 0)
    }

    func testSinkPeeksInPostSizedBatchesInOrder() {
        let sink = EventSink(op: "op")
        for i in 0..<700 { sink.add(["type": "stdout", "text": .string("\(i)")]) }
        let first = sink.peek()!
        XCTAssertEqual(first.count, 500)
        XCTAssertFalse(first.hasFinal)
        sink.commit(first)
        let second = sink.peek()!
        XCTAssertEqual(second.count, 200)
        XCTAssertEqual(second.events.first?["seq"]?.int, 501)
        XCTAssertEqual(second.events.first?["event"]?["text"]?.string, "500")
    }

    func testFinishAddsOneErrorAndCallsOnFirstOnce() {
        let calls = Recorder()
        let sink = EventSink(op: "op") { calls.add("first") }
        XCTAssertTrue(sink.finish(error: "Vertex stopped serving on this Mac."))
        XCTAssertFalse(sink.finish(error: "again"))
        sink.add(["type": "result"])
        let batch = sink.peek()!
        XCTAssertEqual(batch.count, 1)
        XCTAssertEqual(batch.events[0]["event"]?["error"]?.string, "Vertex stopped serving on this Mac.")
        XCTAssertEqual(calls.items, ["first"])
    }

    func testRefusedFinalIsReplacedOnce() {
        let sink = EventSink(op: "op")
        sink.add(["type": "result", "base64": "AAAA"])
        sink.commit(sink.peek()!)
        sink.replaceFinal("could not deliver")
        sink.replaceFinal("twice")
        let batch = sink.peek()!
        XCTAssertEqual(batch.count, 1)
        XCTAssertEqual(batch.events[0]["seq"]?.int, 2)
        XCTAssertEqual(batch.events[0]["event"]?["type"]?.string, "error")
    }

    func testAbandonDropsEverything() {
        let budget = EventBudget(limit: 1 << 20)
        let sink = EventSink(op: "op", budget: budget)
        sink.add(["type": "output", "base64": "AAAA"])
        sink.add(["type": "output", "base64": "BBBB"])
        XCTAssertEqual(sink.abandon(), 2)
        XCTAssertNil(sink.peek())
        XCTAssertTrue(sink.isFinished)
        XCTAssertEqual(budget.used, 0)
    }

    // MARK: Dedupe

    func testRecentIdsDedupeWithinTheirLifetime() {
        var ids = RecentIds(ttl: 600, cap: 3)
        let t0 = ContinuousClock.now
        XCTAssertTrue(ids.insert("a", now: t0))
        XCTAssertFalse(ids.insert("a", now: t0 + .seconds(10)))
        XCTAssertTrue(ids.insert("b", now: t0 + .seconds(20)))
        // Past the lifetime, "a" is forgotten.
        XCTAssertTrue(ids.insert("a", now: t0 + .seconds(700)))
        XCTAssertEqual(ids.count, 1)
    }

    func testRecentIdsStayBounded() {
        var ids = RecentIds(ttl: 600, cap: 3)
        let t0 = ContinuousClock.now
        for id in ["a", "b", "c", "d"] { _ = ids.insert(id, now: t0) }
        XCTAssertEqual(ids.count, 3)
        XCTAssertFalse(ids.contains("a"))
        XCTAssertTrue(ids.contains("d"))
    }

    // MARK: Scheduler

    func testSameIdWaitsForThePreviousOpToStart() async throws {
        let s = OpScheduler(limit: 16)
        let pty = s.enqueue(key: "t1", heavy: true)
        let input = s.enqueue(key: "t1", heavy: false)
        let other = s.enqueue(key: "t2", heavy: false)
        let log = Recorder()
        let waiting = Task { if await s.begin(input) { log.add("input") } }
        let otherReady = await s.begin(other)
        XCTAssertTrue(otherReady, "another id does not wait")
        let ptyReady = await s.begin(pty)
        XCTAssertTrue(ptyReady)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(log.items, [])
        s.started(pty)  // the terminal registered: its input may go
        await waiting.value
        XCTAssertEqual(log.items, ["input"])
        for t in [input, other, pty] { s.finished(t) }
        XCTAssertEqual(s.running, 0)
    }

    func testSameIdRunsInArrivalOrder() async {
        let s = OpScheduler(limit: 16)
        let tickets = (0..<5).map { _ in s.enqueue(key: "t", heavy: false) }
        let log = Recorder()
        let tasks = Array(tickets.enumerated()).reversed().map { pair in
            Task {
                _ = await s.begin(pair.element)
                log.add("\(pair.offset)")
                s.finished(pair.element)
            }
        }
        for task in tasks { await task.value }
        XCTAssertEqual(log.items, ["0", "1", "2", "3", "4"])
    }

    func testHeavyOpsAreCapped() async throws {
        let s = OpScheduler(limit: 2)
        let a = s.enqueue(key: "a", heavy: true), b = s.enqueue(key: "b", heavy: true), c = s.enqueue(key: "c", heavy: true)
        let aReady = await s.begin(a), bReady = await s.begin(b)
        XCTAssertTrue(aReady && bReady)
        let log = Recorder()
        let third = Task { if await s.begin(c) { log.add("c") } }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(log.items, [], "a third exec waits for a slot")
        XCTAssertEqual(s.running, 2)
        s.finished(a)
        await third.value
        XCTAssertEqual(log.items, ["c"])
        s.finished(b)
        s.finished(c)
        XCTAssertEqual(s.running, 0)
    }

    func testStopReleasesWaitingOps() async throws {
        let s = OpScheduler(limit: 1)
        let a = s.enqueue(key: "a", heavy: true), b = s.enqueue(key: "b", heavy: true)
        _ = await s.begin(a)
        let waiting = Task { await s.begin(b) }
        try await Task.sleep(for: .milliseconds(50))
        s.stop()
        let ran = await waiting.value
        XCTAssertFalse(ran)
    }

    func testOnlyExecTakesASlot() {
        XCTAssertTrue(MacRunner.isHeavy("exec"))
        for action in ["pty", "pty.input", "read", "write", "list", "preflight", "cancel"] {
            XCTAssertFalse(MacRunner.isHeavy(action), action)
        }
    }

    func testCancelTakesAWaitingExecOutOfTheLine() async throws {
        let s = OpScheduler(limit: 1)
        let a = s.enqueue(key: "a", heavy: true), b = s.enqueue(key: "b", heavy: true)
        _ = await s.begin(a)
        let waiting = Task { await s.begin(b) }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(s.waiting, 1)
        XCTAssertFalse(s.cancelWaiting(key: "a"), "a holds its slot: the worker cancels it")
        XCTAssertTrue(s.cancelWaiting(key: "b"))
        let ran = await waiting.value
        XCTAssertFalse(ran)
        XCTAssertTrue(s.wasCancelled(b))
        XCTAssertFalse(s.wasCancelled(a))
        XCTAssertEqual(s.waiting, 0)
        s.finished(b)
        s.finished(a)
        XCTAssertEqual(s.running, 0)
    }

    func testCancelBeforeTheExecWaitsStopsIt() async {
        let s = OpScheduler(limit: 1)
        let b = s.enqueue(key: "b", heavy: true)
        XCTAssertTrue(s.cancelWaiting(key: "b"))
        let ran = await s.begin(b)
        XCTAssertFalse(ran)
        s.finished(b)
        XCTAssertEqual(s.running, 0)
    }

    func testAbandonReleasesAWaitingTicketAndKeepsTheSlotCount() async throws {
        let s = OpScheduler(limit: 1)
        let a = s.enqueue(key: "a", heavy: true), b = s.enqueue(key: "b", heavy: true), c = s.enqueue(key: "c", heavy: true)
        _ = await s.begin(a)
        let waitingB = Task { await s.begin(b) }
        let log = Recorder()
        let waitingC = Task { if await s.begin(c) { log.add("c") } }
        try await Task.sleep(for: .milliseconds(50))
        s.abandon(b)
        let bRan = await waitingB.value
        XCTAssertFalse(bRan)
        s.finished(b)
        s.abandon(a)  // holds its slot: no effect until it finishes
        XCTAssertEqual(s.running, 1)
        s.finished(a)
        await waitingC.value
        XCTAssertEqual(log.items, ["c"])
        s.finished(c)
        XCTAssertEqual(s.running, 0)
    }

    func testAbandonedOpBehindTheSameIdDoesNotRun() async {
        let s = OpScheduler(limit: 16)
        let first = s.enqueue(key: "t", heavy: false)
        let second = s.enqueue(key: "t", heavy: false)
        s.abandon(second)
        _ = await s.begin(first)
        s.finished(first)
        let ran = await s.begin(second)
        XCTAssertFalse(ran)
    }

    func testDroppedStartedStillReleasesTheNextOp() {
        let calls = Recorder()
        let budget = EventBudget(limit: 10)
        let sink = EventSink(op: "op", budget: budget) { calls.add("first") }
        sink.add(["type": "started", "pid": 1])  // vital: kept over the budget
        XCTAssertEqual(calls.items, ["first"])
        XCTAssertEqual(sink.peek()?.count, 1)
        let other = EventSink(op: "op2", budget: budget) { calls.add("second") }
        other.add(["type": "output", "base64": "AAAA"])  // dropped, still counts as the first event
        XCTAssertEqual(calls.items, ["first", "second"])
        XCTAssertNil(other.peek())
    }

    func testStartWindow() {
        XCTAssertEqual(MacRunner.startWindow(action: "pty", timeoutMs: 600_000), 30)
        XCTAssertEqual(MacRunner.startWindow(action: "exec", timeoutMs: 60_000), 80)
        XCTAssertEqual(MacRunner.startWindow(action: "exec", timeoutMs: nil), 140)
        XCTAssertEqual(MacRunner.startWindow(action: "exec", timeoutMs: 30 * 86_400_000), 7 * 86_400 + 20)
    }

    // MARK: Device name

    func testDeviceNameIsWhatTheHarnessAccepts() {
        XCTAssertEqual(MacRunner.deviceName("Ada's Mac mini"), "Ada's Mac mini")
        XCTAssertEqual(MacRunner.deviceName(nil), "Mac")
        XCTAssertEqual(MacRunner.deviceName("  \u{1}\t\n "), "Mac")
        XCTAssertEqual(MacRunner.deviceName("Mac\u{0}\u{1b}book\u{7f}"), "Macbook")
        XCTAssertEqual(MacRunner.deviceName(String(repeating: "a", count: 200)).utf16.count, 80)
        // An emoji is two UTF-16 units: never cut in half.
        let emoji = MacRunner.deviceName(String(repeating: "a", count: 79) + "😀")
        XCTAssertEqual(emoji, String(repeating: "a", count: 79))
    }

    // MARK: Backoff and errors

    func testConflictCounting() {
        func wait(_ n: Int) -> String {
            let w = RunnerBackoff.conflict(count: n)
            return "\(Int(w.seconds)) \(w.blocked)"
        }
        XCTAssertEqual((1...4).map(wait), ["10 false", "10 false", "30 true", "30 true"])
    }

    func testBackoff() {
        XCTAssertEqual((0..<7).map { RunnerBackoff.delay(RunnerBackoff.poll, attempt: $0) }, [1, 2, 5, 10, 30, 30, 30])
        XCTAssertEqual(RunnerBackoff.delay(RunnerBackoff.post, attempt: -1), 0.5)
        XCTAssertEqual((0..<7).map { RunnerBackoff.pace(quickEmpty: $0) }, [0, 1, 2, 3, 4, 5, 5])
    }

    func testPostOutcomes() {
        XCTAssertEqual(EventPost.classify(HarnessError.offline), .retry(HarnessError.offline.localizedDescription))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-400", message: "Unknown device; poll first.")), .unknownDevice)
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-503", message: "down")), .retry("down"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-429", message: "slow")), .retry("slow"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-413", message: "Body too large")), .refused("Body too large"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-400", message: "Events must be a list")), .refused("Events must be a list"))
        XCTAssertEqual(EventPost.classify(HarnessError.unauthorized), .signedOut)
        XCTAssertEqual(EventPost.classify(HarnessError.accessExpired), .signedOut)
        XCTAssertEqual(EventPost.classify(HarnessError.badResponse("x")), .retry(HarnessError.badResponse("x").localizedDescription))
    }

    func testConflictIsHTTP409() {
        XCTAssertTrue(MacRunner.isConflict(HarnessError.remote(code: "http-409", message: "Another Vertex app is serving this device")))
        XCTAssertFalse(MacRunner.isConflict(HarnessError.remote(code: "http-400", message: "x")))
        XCTAssertFalse(MacRunner.isConflict(HarnessError.offline))
    }

    // MARK: Device id

    func testMachineHashIsTheSameForEveryCopyOfTheAppAndHidesTheHardwareId() {
        let a = MacRunner.machineHash("4C4C4544-0000-1010-8000-B9C04F4B4A32")
        XCTAssertEqual(a, MacRunner.machineHash("4C4C4544-0000-1010-8000-B9C04F4B4A32"))
        XCTAssertNotEqual(a, MacRunner.machineHash("4C4C4544-0000-1010-8000-B9C04F4B4A33"))
        XCTAssertEqual(a?.count, 64)
        XCTAssertNil(a?.range(of: "^[a-f0-9]{64}$", options: .regularExpression) == nil ? "bad" : nil)
        XCTAssertFalse(a?.contains("4C4C4544") ?? true)
        XCTAssertNil(MacRunner.machineHash(nil))
        XCTAssertNil(MacRunner.machineHash(""))
    }

    func testDeviceIdFollowsTheHardware() {
        func identity(_ id: String?, _ stored: String?, _ hardware: String?) -> String {
            let r = MacRunner.deviceIdentity(storedId: id, storedHardware: stored, hardware: hardware) { "new" }
            return r.id + "|" + (r.hardware ?? "-")
        }
        // First run ever: a new id, bound to this hardware.
        XCTAssertEqual(identity(nil, nil, "H1"), "new|H1")
        // First run after the update: same id, hardware stored now.
        XCTAssertEqual(identity("old", nil, "H1"), "old|H1")
        // Same Mac.
        XCTAssertEqual(identity("old", "H1", "H1"), "old|H1")
        // Preferences copied to another Mac: a new id.
        XCTAssertEqual(identity("old", "H1", "H2"), "new|H2")
        // Hardware id unreadable: keep what is stored.
        XCTAssertEqual(identity("old", "H1", nil), "old|H1")
    }

    // MARK: Device secret (a file, not the Keychain)

    /// A secrets file in a new temporary folder of this test (`sub` levels
    /// deep, so the store creates the folder itself), removed afterwards.
    private func secretsFile(sub: String = "Vertex") throws -> URL {
        let base = URL(fileURLWithPath: NSTemporaryDirectory()).appending(path: "vertex-secrets-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: base) }
        return base.appending(path: sub, directoryHint: .isDirectory).appending(path: "runner-secrets.json")
    }

    private func mode(_ url: URL) -> mode_t? {
        var info = stat()
        guard stat(url.path, &info) == 0 else { return nil }
        return info.st_mode & 0o777
    }

    private struct NoSecret: Error { let lookup: RunnerSecrets.Lookup }

    /// The secret of a lookup; throws (failing the test) when there is none.
    private func found(_ lookup: RunnerSecrets.Lookup) throws -> String {
        guard case .found(let value) = lookup else { throw NoSecret(lookup: lookup) }
        return value
    }

    func testSecretsAreRandomBase64url() {
        let a = RunnerSecrets.mint(), b = RunnerSecrets.mint()
        XCTAssertNotNil(a)
        XCTAssertNotEqual(a, b)
        for s in [a, b].compactMap({ $0 }) {
            // 32 bytes: 43 base64 characters without padding.
            XCTAssertEqual(s.count, 43)
            XCTAssertTrue(s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }, s)
            // Decodes back to 32 bytes once the base64 alphabet and padding are restored.
            let std = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + "="
            XCTAssertEqual(Data(base64Encoded: std)?.count, 32)
        }
    }

    func testSecretAccountIsServerAndDeviceId() throws {
        let https = try XCTUnwrap(URL(string: "https://vertex.example.com"))
        let port = try XCTUnwrap(URL(string: "http://192.168.1.10:8080"))
        XCTAssertEqual(RunnerSecrets.server(https), "https://vertex.example.com")
        XCTAssertEqual(RunnerSecrets.server(port), "http://192.168.1.10:8080")
        XCTAssertEqual(RunnerSecrets.account(server: RunnerSecrets.server(https), deviceId: "ABC-1"), "https://vertex.example.com|ABC-1")
        XCTAssertEqual(RunnerSecrets.app?.file.lastPathComponent, "runner-secrets.json")
        XCTAssertEqual(RunnerSecrets.app?.file.deletingLastPathComponent().lastPathComponent, "Vertex")
    }

    func testSecretFileRoundTrip() throws {
        let file = try secretsFile()
        let store = RunnerSecrets(file: file)
        XCTAssertEqual(store.all(), [:])
        let account = "https://test.invalid|D1"
        let first = try found(store.secret(for: account))
        XCTAssertEqual(first.count, 43)
        // On disk, as JSON mapping the account to its secret.
        let data = try Data(contentsOf: file)
        XCTAssertEqual(try JSONDecoder().decode([String: String].self, from: data), [account: first])
        XCTAssertEqual(store.all(), [account: first])
        // Every later read gives the same one.
        for _ in 0..<3 { XCTAssertEqual(store.secret(for: account), .found(first)) }
        // No temporary file is left behind.
        let names = try FileManager.default.contentsOfDirectory(atPath: file.deletingLastPathComponent().path)
        XCTAssertFalse(names.contains { $0.contains(".tmp-") }, "\(names)")
    }

    func testSecretIsStableAcrossInstances() throws {
        let file = try secretsFile()
        let account = "https://test.invalid|D1"
        let first = try found(RunnerSecrets(file: file).secret(for: account))
        // A new store on the same file (the next launch, or another copy of the app).
        XCTAssertEqual(RunnerSecrets(file: file).secret(for: account), .found(first))
        XCTAssertEqual(RunnerSecrets(file: file).all()[account], first)
    }

    func testSecretFileAndFolderArePrivate() throws {
        let file = try secretsFile(sub: "a/Vertex")
        _ = try found(RunnerSecrets(file: file).secret(for: "https://test.invalid|D1"))
        XCTAssertEqual(mode(file), 0o600)
        XCTAssertEqual(mode(file.deletingLastPathComponent()), 0o700)
        XCTAssertEqual(mode(URL(fileURLWithPath: file.path + ".lock")).map { $0 & 0o077 }, 0)
    }

    func testTooOpenModesAreRepaired() throws {
        let file = try secretsFile()
        let store = RunnerSecrets(file: file)
        let account = "https://test.invalid|D1"
        let first = try found(store.secret(for: account))
        XCTAssertEqual(chmod(file.path, 0o644), 0)
        XCTAssertEqual(chmod(file.deletingLastPathComponent().path, 0o755), 0)
        // A read fixes the file; any call fixes the folder.
        XCTAssertEqual(store.secret(for: account), .found(first))
        XCTAssertEqual(mode(file), 0o600)
        XCTAssertEqual(mode(file.deletingLastPathComponent()), 0o700)
    }

    func testACorruptFileIsKeptAsideAndReplaced() throws {
        let file = try secretsFile()
        let dir = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let garbage = Data("{not json".utf8)
        try garbage.write(to: file)
        let account = "https://test.invalid|D1"
        let fresh = try found(RunnerSecrets(file: file).secret(for: account))
        XCTAssertEqual(fresh.count, 43)
        XCTAssertEqual(RunnerSecrets(file: file).all(), [account: fresh])
        // The old bytes are kept, private, next to the new file.
        let bad = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasPrefix("runner-secrets.json.bad-") }
        XCTAssertEqual(bad.count, 1)
        let aside = dir.appending(path: try XCTUnwrap(bad.first))
        XCTAssertEqual(try Data(contentsOf: aside), garbage)
        XCTAssertEqual(mode(aside), 0o600)

        // JSON of the wrong shape counts as corrupt too.
        try Data(#"{"a":1}"#.utf8).write(to: file)
        let again = try found(RunnerSecrets(file: file).secret(for: account))
        XCTAssertNotEqual(again, fresh)
    }

    func testAccountsAreIndependent() throws {
        let store = RunnerSecrets(file: try secretsFile())
        let a = try found(store.secret(for: "https://test.invalid|D1"))
        let b = try found(store.secret(for: "https://other.invalid|D1"))
        let c = try found(store.secret(for: "https://test.invalid|D2"))
        XCTAssertEqual(Set([a, b, c]).count, 3)
        XCTAssertEqual(store.secret(for: "https://test.invalid|D1"), .found(a))
        XCTAssertEqual(store.all().count, 3)
    }

    func testConcurrentStoresMintOneSecret() throws {
        let file = try secretsFile()
        let account = "https://test.invalid|D1"
        let results = Recorder()
        // Fresh stores on one file, as the installed app and a Debug build would be.
        DispatchQueue.concurrentPerform(iterations: 16) { _ in
            if case .found(let value) = RunnerSecrets(file: file).secret(for: account) { results.add(value) }
        }
        XCTAssertEqual(results.items.count, 16)
        XCTAssertEqual(Set(results.items).count, 1)
        XCTAssertEqual(RunnerSecrets(file: file).all(), [account: results.items[0]])
    }

    func testResetMintsANewIdAndSecret() throws {
        let file = try secretsFile()
        let store = RunnerSecrets(file: file)
        let suite = "dev.vertex.tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let server = "https://test.invalid"
        let oldId = "old-" + UUID().uuidString
        defaults.set(oldId, forKey: MacRunner.deviceKey)
        defaults.set("H0", forKey: MacRunner.hardwareKey)
        let oldSecret = try found(store.secret(for: RunnerSecrets.account(server: server, deviceId: oldId)))
        // Entries of other servers and ids stay as they are.
        let otherServer = try found(store.secret(for: RunnerSecrets.account(server: "https://other.invalid", deviceId: oldId)))
        let otherId = try found(store.secret(for: RunnerSecrets.account(server: server, deviceId: "someone-else")))

        let newId = "new-" + UUID().uuidString
        let reset = MacRunner.resetIdentity(defaults: defaults, secrets: store, server: server, oldId: oldId, hardware: "H1") { newId }

        XCTAssertEqual(reset.id, newId)
        // The new id is stored, bound to this hardware: the next launch keeps it.
        XCTAssertEqual(defaults.string(forKey: MacRunner.deviceKey), newId)
        XCTAssertEqual(defaults.string(forKey: MacRunner.hardwareKey), "H1")
        let next = MacRunner.deviceIdentity(storedId: defaults.string(forKey: MacRunner.deviceKey),
                                            storedHardware: defaults.string(forKey: MacRunner.hardwareKey), hardware: "H1") { "minted" }
        XCTAssertEqual(next.id, newId)
        // A new secret under the new id, the old id's entry gone, the others kept.
        let newSecret = try XCTUnwrap(reset.secret)
        XCTAssertNotEqual(newSecret, oldSecret)
        XCTAssertEqual(RunnerSecrets(file: file).all(), [
            RunnerSecrets.account(server: server, deviceId: newId): newSecret,
            RunnerSecrets.account(server: "https://other.invalid", deviceId: oldId): otherServer,
            RunnerSecrets.account(server: server, deviceId: "someone-else"): otherId,
        ])
    }

    func testResetNeverReusesASecretLeftUnderTheNewId() throws {
        let store = RunnerSecrets(file: try secretsFile())
        let suite = "dev.vertex.tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let newId = "new-" + UUID().uuidString
        let stale = try found(store.secret(for: RunnerSecrets.account(server: "https://test.invalid", deviceId: newId)))
        // No hardware id readable: the stored one is left as it is.
        defaults.set("H0", forKey: MacRunner.hardwareKey)
        let reset = MacRunner.resetIdentity(defaults: defaults, secrets: store, server: "https://test.invalid", oldId: "old",
                                            hardware: nil) { newId }
        XCTAssertNotEqual(reset.secret, stale)
        XCTAssertEqual(reset.secret?.count, 43)
        XCTAssertEqual(defaults.string(forKey: MacRunner.hardwareKey), "H0")
        // Without a store, the id still changes and the loop mints the secret later.
        let bare = MacRunner.resetIdentity(defaults: defaults, secrets: nil, server: "https://test.invalid", oldId: newId,
                                           hardware: nil) { "third" }
        XCTAssertEqual(bare.id, "third")
        XCTAssertNil(bare.secret)
    }

    // MARK: Request bodies and the start decision

    func testPollBodyCarriesTheSecret() {
        let device: JSONValue = ["id": "D1", "name": "Mac"]
        let body = MacRunner.pollBody(device: device, instance: "I1", received: ["op1", "op2"], secret: "S1")
        XCTAssertEqual(body["secret"]?.string, "S1")
        XCTAssertEqual(body["protocol"]?.int, 2)
        XCTAssertEqual(body["instance"]?.string, "I1")
        XCTAssertEqual(body["replaces"]?.string, "I1")
        XCTAssertEqual(body["received"]?.array?.compactMap(\.string), ["op1", "op2"])
        XCTAssertEqual(body["device"], device)
        XCTAssertEqual(MacRunner.pollBody(device: device, instance: "I1", received: [], secret: "S1")["received"]?.array?.count, 0)
    }

    func testEventsBodyCarriesTheSecret() {
        let events: [JSONValue] = [["op": "op1", "seq": 1, "event": ["type": "started"]]]
        let body = MacRunner.eventsBody(deviceId: "D1", instance: "I1", events: events, secret: "S1")
        XCTAssertEqual(body["secret"]?.string, "S1")
        XCTAssertEqual(body["deviceId"]?.string, "D1")
        XCTAssertEqual(body["instance"]?.string, "I1")
        XCTAssertEqual(body["events"]?.array, events)
    }

    func testStartDecision() {
        let account = "https://test.invalid|D1"
        XCTAssertFalse(MacRunner.startDecision(refused: account, account: account))
        XCTAssertTrue(MacRunner.startDecision(refused: nil, account: account))
        XCTAssertTrue(MacRunner.startDecision(refused: "https://test.invalid|D0", account: account))
        XCTAssertTrue(MacRunner.startDecision(refused: "https://other.invalid|D1", account: account))
    }

    // MARK: 403 secretMismatch vs an expired sign-in

    func testSecretMismatchBodyIsRecognised() {
        let mismatch = Data(#"{"error":"This device id belongs to another Vertex app.","secretMismatch":true}"#.utf8)
        XCTAssertTrue(RPCClient.isSecretMismatch(status: 403, body: mismatch))
        // Only a 403 with the flag set counts.
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 401, body: mismatch))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 409, body: mismatch))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: Data(#"{"error":"Forbidden","secretMismatch":false}"#.utf8)))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: Data(#"{"secretMismatch":"true"}"#.utf8)))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: Data(#"{"error":"Forbidden"}"#.utf8)))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: Data("<html>Access denied</html>".utf8)))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: Data()))
        XCTAssertFalse(RPCClient.isSecretMismatch(status: 403, body: nil))
    }

    func testSecretMismatchIsNotASignInExpiry() {
        let mismatch = HarnessError.remote(code: RPCClient.secretMismatchCode, message: "This device id belongs to another Vertex app.")
        XCTAssertTrue(MacRunner.isSecretMismatch(mismatch))
        XCTAssertFalse(mismatch.needsSignIn)
        XCTAssertFalse(MacRunner.isConflict(mismatch))
        XCTAssertEqual(EventPost.classify(mismatch), .secretMismatch)
        // A plain 403 (Cloudflare Access) is still an expired sign-in.
        XCTAssertFalse(MacRunner.isSecretMismatch(HarnessError.accessExpired))
        XCTAssertEqual(EventPost.classify(HarnessError.accessExpired), .signedOut)
        XCTAssertFalse(MacRunner.isSecretMismatch(HarnessError.remote(code: "http-403", message: "Forbidden")))
        XCTAssertFalse(MacRunner.isSecretMismatch(HarnessError.offline))
    }

    @MainActor
    func testRunnerRouteTurnsA403SecretMismatchIntoItsOwnError() async throws {
        RunnerHTTPStub.answer = (403, ["Content-Type": "application/json; charset=utf-8"],
                                 Data(#"{"error":"This device id belongs to another Vertex app.","secretMismatch":true}"#.utf8))
        let rpc = RPCClient(auth: AuthStore(), configuration: RunnerHTTPStub.configuration())
        do {
            _ = try await rpc.http("POST", "api/runtime-tools/device/poll", json: ["secret": "x"], timeout: 5, expiryFirst: true)
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error as? HarnessError,
                           .remote(code: RPCClient.secretMismatchCode, message: "This device id belongs to another Vertex app."))
            XCTAssertTrue(MacRunner.isSecretMismatch(error))
            XCTAssertFalse((error as? HarnessError)?.needsSignIn ?? true)
            XCTAssertEqual(EventPost.classify(error), .secretMismatch)
        }
    }

    @MainActor
    func testRunnerRouteKeepsAPlain403AsAnExpiredSignIn() async throws {
        for (type, body) in [("text/html", "<html>Forbidden</html>"), ("application/json", #"{"error":"Forbidden"}"#)] {
            RunnerHTTPStub.answer = (403, ["Content-Type": type], Data(body.utf8))
            let rpc = RPCClient(auth: AuthStore(), configuration: RunnerHTTPStub.configuration())
            do {
                _ = try await rpc.http("POST", "api/runtime-tools/device/events", json: ["secret": "x"], timeout: 5, expiryFirst: true)
                XCTFail("expected an expired sign-in")
            } catch {
                XCTAssertEqual(error as? HarnessError, .accessExpired, type)
                XCTAssertFalse(MacRunner.isSecretMismatch(error))
                XCTAssertEqual(EventPost.classify(error), .signedOut)
            }
        }
    }

    @MainActor
    func testOtherRoutesKeepA403SecretMismatchAsTheirOwnAnswer() async throws {
        // Without expiryFirst a JSON 403 is the route's answer, as before.
        RunnerHTTPStub.answer = (403, ["Content-Type": "application/json"],
                                 Data(#"{"error":"This device id belongs to another Vertex app.","secretMismatch":true}"#.utf8))
        let rpc = RPCClient(auth: AuthStore(), configuration: RunnerHTTPStub.configuration())
        do {
            _ = try await rpc.http("GET", "api/git-workspace/config")
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? HarnessError, .remote(code: "http-403", message: "This device id belongs to another Vertex app."))
        }
    }
}

/// Round 3: the loop's lifecycle (sleep, idle sleep, network changes, expiry
/// that is not one, proxies) and the event memory.
final class RunnerLifecycleTests: XCTestCase {
    // MARK: Idle sleep

    func testIdleSleepIsHeldWhileThereIsWork() {
        let now = ContinuousClock.now
        func awake(_ serving: Bool, _ jobs: Int, _ terminals: Int, _ ago: Duration?) -> Bool {
            MacRunner.keepAwake(serving: serving, jobs: jobs, terminals: terminals, lastOp: ago.map { now - $0 }, now: now)
        }
        XCTAssertTrue(awake(true, 1, 0, nil))
        XCTAssertTrue(awake(true, 0, 1, nil))  // an open terminal, nothing running
        XCTAssertTrue(awake(true, 0, 0, .seconds(30)))  // between two commands of a session
        XCTAssertTrue(awake(true, 0, 0, .seconds(599)))
        XCTAssertFalse(awake(true, 0, 0, .seconds(601)))
        XCTAssertFalse(awake(true, 0, 0, nil))
        // Not serving: never.
        XCTAssertFalse(awake(false, 3, 2, .seconds(1)))
        XCTAssertEqual(MacRunner.recentWork, .seconds(600))
    }

    // MARK: Expiry that may not be one

    func testExpiryNeedsTwoAnswers15SecondsApart() {
        let t0 = ContinuousClock.now
        XCTAssertFalse(RunnerBackoff.confirmsExpiry(first: nil, now: t0))
        XCTAssertFalse(RunnerBackoff.confirmsExpiry(first: t0, now: t0 + .seconds(14)))
        XCTAssertTrue(RunnerBackoff.confirmsExpiry(first: t0, now: t0 + .seconds(15)))
        XCTAssertTrue(RunnerBackoff.confirmsExpiry(first: t0, now: t0 + .seconds(90)))
        XCTAssertEqual(RunnerBackoff.expiryRecheck, 15)
    }

    func testRunnerVerdicts() {
        func verdict(_ status: Int, location: String? = nil, type: String = "text/plain", cf: Bool = false,
                     _ body: String = "") -> RPCClient.RunnerVerdict {
            RPCClient.runnerVerdict(status: status, location: location, contentType: type, cfMitigated: cf, body: Data(body.utf8))
        }
        // The sign-in itself.
        XCTAssertEqual(verdict(401, type: "application/json", #"{"error":"x"}"#), .expired(.unauthorized))
        XCTAssertEqual(verdict(302, location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/vertex.example.com?kid=1"),
                       .expired(.accessExpired))
        XCTAssertEqual(verdict(302, location: "/cdn-cgi/access/login/vertex.example.com"), .expired(.accessExpired))
        XCTAssertEqual(verdict(307, location: "/__harness/login?next=%2F"), .expired(.accessExpired))
        XCTAssertEqual(verdict(302, location: "/__harness/auth/start?next=%2F"), .expired(.accessExpired))
        XCTAssertEqual(verdict(403, "Forbidden: expired"), .expired(.accessExpired))
        XCTAssertEqual(verdict(403, "Forbidden: no Access token\n"), .expired(.accessExpired))
        // An admin switch: blocked, not signed out.
        XCTAssertEqual(verdict(403, type: "application/json", #"{"error":"An admin turned devices off.","switchedOff":"devices"}"#),
                       .switchedOff("An admin turned devices off."))
        // The route's own JSON refusal: read as usual.
        XCTAssertEqual(verdict(403, type: "application/json", #"{"error":"cross-site request refused"}"#), .pass)
        // In the way: a WAF challenge, a proxy page, a redirect elsewhere.
        if case .transient = verdict(403, type: "text/html", cf: true, "<html>Just a moment...</html>") {} else { XCTFail("cf-mitigated") }
        if case .transient = verdict(403, type: "text/html", "<html>Forbidden: expired</html>") {} else { XCTFail("html 403") }
        if case .transient = verdict(403, "Forbidden: cross-site request") {} else { XCTFail("another gate refusal") }
        if case .transient = verdict(302, location: "https://portal.hotel.example/login") {} else { XCTFail("captive portal") }
        if case .transient = verdict(301, location: nil) {} else { XCTFail("redirect without a location") }
        // Anything else is read as usual.
        XCTAssertEqual(verdict(200, type: "application/json", #"{"ops":[]}"#), .pass)
        XCTAssertEqual(verdict(409, type: "application/json", #"{"error":"busy"}"#), .pass)
    }

    func testSignInLocations() {
        XCTAssertTrue(RPCClient.isSignInLocation("https://myteam.cloudflareaccess.com/cdn-cgi/access/login/x"))
        XCTAssertTrue(RPCClient.isSignInLocation("https://cloudflareaccess.com/"))
        XCTAssertTrue(RPCClient.isSignInLocation("/__harness/login"))
        XCTAssertFalse(RPCClient.isSignInLocation("https://evilcloudflareaccess.com/"))
        XCTAssertFalse(RPCClient.isSignInLocation("https://proxy.corp.example/block"))
        XCTAssertFalse(RPCClient.isSignInLocation("/api/runtime-tools/device/poll"))
        XCTAssertFalse(RPCClient.isSignInLocation(nil))
    }

    @MainActor
    private func runnerError(_ status: Int, _ headers: [String: String], _ body: String) async -> HarnessError? {
        RunnerHTTPStub.answer = (status, headers, Data(body.utf8))
        let rpc = RPCClient(auth: AuthStore(), configuration: RunnerHTTPStub.configuration())
        do {
            _ = try await rpc.http("POST", "api/runtime-tools/device/events", json: ["secret": "x"], timeout: 5, runner: true)
            return nil
        } catch {
            return error as? HarnessError
        }
    }

    @MainActor
    func testRunnerRouteAnswers() async {
        // A proxy's page becomes proxy-<status>: retried, never a refusal that drops the batch.
        for status in [400, 403, 407, 413, 502] {
            let e = await runnerError(status, ["Content-Type": "text/html"], "<html>Proxy</html>")
            guard case .remote(let code, _)? = e else { XCTFail("\(status): \(String(describing: e))"); continue }
            XCTAssertEqual(code, "proxy-\(status)")
            XCTAssertEqual(EventPost.classify(e!), .retry(e!.localizedDescription), "\(status)")
        }
        // The harness's JSON refusal keeps its http code.
        let refused = await runnerError(413, ["Content-Type": "application/json"], #"{"error":"Body too large"}"#)
        XCTAssertEqual(refused, .remote(code: "http-413", message: "Body too large"))
        XCTAssertEqual(EventPost.classify(refused!), .refused("Body too large"))
        let unknown = await runnerError(400, ["Content-Type": "application/json"], #"{"error":"Unknown device; poll first."}"#)
        XCTAssertEqual(EventPost.classify(unknown!), .unknownDevice)
        // 404 without JSON keeps its special case (routes not registered yet while the harness restarts).
        let missing = await runnerError(404, ["Content-Type": "text/plain"], "not found")
        XCTAssertEqual(missing, .remote(code: "http-404", message: "This harness does not have that feature."))
        XCTAssertEqual(EventPost.classify(missing!), .retry("This harness does not have that feature."))
        // Expired, from the gate's Access check; and a WAF challenge, which is not.
        let expired = await runnerError(403, ["Content-Type": "text/plain; charset=utf-8"], "Forbidden: expired\n")
        XCTAssertEqual(expired, .accessExpired)
        let challenge = await runnerError(403, ["Content-Type": "text/html", "cf-mitigated": "challenge"], "<html></html>")
        XCTAssertEqual(challenge.map { if case .remote(let code, _) = $0 { return code } else { return "" } }, "proxy-403")
        let access = await runnerError(302, ["Location": "https://t.cloudflareaccess.com/cdn-cgi/access/login/x"], "")
        XCTAssertEqual(access, .accessExpired)
        // An admin switch.
        let off = await runnerError(403, ["Content-Type": "application/json"], #"{"error":"Turned off by an admin.","switchedOff":"devices"}"#)
        XCTAssertEqual(off, .remote(code: RPCClient.switchedOffCode, message: "Turned off by an admin."))
        XCTAssertTrue(MacRunner.isSwitchedOff(off!))
        XCTAssertFalse(off!.needsSignIn)
        // The secret mismatch still wins.
        let taken = await runnerError(403, ["Content-Type": "application/json"], #"{"error":"Taken.","secretMismatch":true}"#)
        XCTAssertEqual(taken, .remote(code: RPCClient.secretMismatchCode, message: "Taken."))
    }

    func testClassifyProxyAndHarnessCodes() {
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "proxy-407", message: "A proxy answered HTTP 407")),
                       .retry("A proxy answered HTTP 407"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "proxy-400", message: "p")), .retry("p"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-400", message: "Events must be a list")),
                       .refused("Events must be a list"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "http-404", message: "n")), .retry("n"))
        XCTAssertEqual(EventPost.classify(HarnessError.remote(code: "connection-refused", message: "c")), .retry("c"))
    }

    // MARK: Restart backoff

    func testRestartBackoffIsCappedAt5Seconds() {
        for code in ["http-502", "http-503", "http-504", "proxy-503", "connection-refused", "connection-reset"] {
            XCTAssertTrue(RunnerBackoff.isRestart(HarnessError.remote(code: code, message: "x")), code)
        }
        for e: Error in [HarnessError.remote(code: "http-500", message: "x"), HarnessError.offline, HarnessError.accessExpired,
                         HarnessError.remote(code: "proxy-407", message: "x")] {
            XCTAssertFalse(RunnerBackoff.isRestart(e), "\(e)")
        }
        XCTAssertEqual((0..<7).map { RunnerBackoff.pollDelay(attempt: $0, restarting: true) }, [1, 2, 5, 5, 5, 5, 5])
        XCTAssertEqual((0..<7).map { RunnerBackoff.pollDelay(attempt: $0, restarting: false) }, [1, 2, 5, 10, 30, 30, 30])
    }

    func testCloudflareOriginErrorsAndAMissingRouteAreRestarts() {
        for code in ["proxy-520", "proxy-521", "proxy-522", "proxy-523", "proxy-524", "proxy-530"] {
            XCTAssertTrue(RunnerBackoff.isRestart(HarnessError.remote(code: code, message: "x")), code)
        }
        XCTAssertFalse(RunnerBackoff.isRestart(HarnessError.remote(code: "proxy-525", message: "x")))
        // A 404 without the harness's JSON (routes not registered yet) is a restart; the harness's own 404 is not.
        XCTAssertTrue(RunnerBackoff.isRestart(HarnessError.remote(code: "http-404", message: RPCClient.missingRoute)))
        XCTAssertFalse(RunnerBackoff.isRestart(HarnessError.remote(code: "http-404", message: "no such op")))
    }

    @MainActor
    func testRouteMissingWhileRestartingIsARestart() async {
        let missing = await runnerError(404, ["Content-Type": "text/html"], "<html>404</html>")
        XCTAssertTrue(RunnerBackoff.isRestart(missing ?? HarnessError.offline))
        let refused = await runnerError(404, ["Content-Type": "application/json"], #"{"error":"no such op"}"#)
        XCTAssertFalse(RunnerBackoff.isRestart(refused ?? HarnessError.offline))
    }

    // MARK: Sign-out from the window, sleep without a wake, quitting

    func testOnlyAnExpiryMarkedElsewhereKeepsTheRunnerPolling() {
        XCTAssertTrue(MacRunner.keepsServingSignedOut(reason: .accessExpired))
        XCTAssertTrue(MacRunner.keepsServingSignedOut(reason: .unauthorized))
        // The person signed out (no reason), or the gate dropped the session: stop at once.
        XCTAssertFalse(MacRunner.keepsServingSignedOut(reason: nil))
        XCTAssertFalse(MacRunner.keepsServingSignedOut(reason: .harnessSignedOut))
        XCTAssertFalse(MacRunner.keepsServingSignedOut(reason: .harnessSignInRequired))
    }

    func testAsleepEndsAfter30AwakeSecondsWithoutDidWake() {
        let slept = SuspendingClock.now
        XCTAssertFalse(MacRunner.stillAsleep(since: nil, now: slept))
        XCTAssertTrue(MacRunner.stillAsleep(since: slept, now: slept))
        XCTAssertTrue(MacRunner.stillAsleep(since: slept, now: slept + .seconds(30)))
        XCTAssertFalse(MacRunner.stillAsleep(since: slept, now: slept + .seconds(31)))
    }

    func testTheAppStaysOpenWhileItServesPollsOrIsPaused() {
        XCTAssertFalse(MacAppDelegate.keepsRunning(serving: false, polling: false, paused: false))
        XCTAssertTrue(MacAppDelegate.keepsRunning(serving: true, polling: false, paused: false))
        XCTAssertTrue(MacAppDelegate.keepsRunning(serving: false, polling: true, paused: false))
        XCTAssertTrue(MacAppDelegate.keepsRunning(serving: false, polling: false, paused: true))
    }

    func testConnectionCodes() {
        XCTAssertEqual(RPCClient.connectionCode(URLError(.cannotConnectToHost)), "connection-refused")
        XCTAssertEqual(RPCClient.connectionCode(URLError(.networkConnectionLost)), "connection-reset")
        XCTAssertNil(RPCClient.connectionCode(URLError(.timedOut)))
        XCTAssertNil(RPCClient.connectionCode(URLError(.notConnectedToInternet)))
        XCTAssertNil(RPCClient.connectionCode(HarnessError.offline))
    }

    // MARK: Sign-in reminders

    private func jwt(exp: Double) -> String {
        func b64(_ s: String) -> String {
            Data(s.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return b64(#"{"alg":"RS256"}"#) + "." + b64("{\"exp\":\(Int(exp))}") + ".sig"
    }

    func testAccessExpiryFromTheCookieHeader() {
        let exp = Date(timeIntervalSince1970: 2_000_000_000)
        let header = "harness_session=abc; CF_Authorization=\(jwt(exp: exp.timeIntervalSince1970)); dsh-auth-x=y"
        XCTAssertEqual(MacRunner.accessExpiry(cookieHeader: header), exp)
        XCTAssertNil(MacRunner.accessExpiry(cookieHeader: "harness_session=abc"))
        XCTAssertNil(MacRunner.accessExpiry(cookieHeader: nil))
        XCTAssertNil(MacRunner.accessExpiry(cookieHeader: "CF_Authorization=not-a-jwt"))
    }

    func testRemindersAt60And10MinutesBefore() {
        let exp = Date(timeIntervalSince1970: 2_000_000_000)
        XCTAssertEqual(MacRunner.reminderTimes(exp: exp, now: exp.addingTimeInterval(-7200)),
                       [exp.addingTimeInterval(-3600), exp.addingTimeInterval(-600)])
        XCTAssertEqual(MacRunner.reminderTimes(exp: exp, now: exp.addingTimeInterval(-1800)), [exp.addingTimeInterval(-600)])
        XCTAssertEqual(MacRunner.reminderTimes(exp: exp, now: exp.addingTimeInterval(-60)), [])
    }

    // MARK: Network path

    func testPathKeySeesChangesOnTheSameInterface() {
        func key(_ gateways: [String], expensive: Bool = false, constrained: Bool = false, type: String = "wifi") -> String {
            RunnerSystem.pathKey(satisfied: true, interfaces: [(name: "en0", type: type)], gateways: gateways,
                                 expensive: expensive, constrained: constrained)
        }
        let home = key(["192.168.1.1:0"])
        XCTAssertEqual(home, key(["192.168.1.1:0"]))
        XCTAssertNotEqual(home, key(["10.0.0.1:0"]))  // another Wi-Fi network on en0
        XCTAssertNotEqual(home, key(["192.168.1.1:0"], expensive: true))  // a personal hotspot
        XCTAssertNotEqual(home, key(["192.168.1.1:0"], constrained: true))  // Low Data Mode
        XCTAssertNotEqual(home, key(["192.168.1.1:0"], type: "wiredEthernet"))
        XCTAssertNotEqual(home, RunnerSystem.pathKey(satisfied: false, interfaces: [(name: "en0", type: "wifi")],
                                                     gateways: ["192.168.1.1:0"], expensive: false, constrained: false))
    }

    // MARK: Open at login

    func testLoginItemStates() {
        XCTAssertTrue(RunnerSystem.LoginItem.isOn(.enabled))
        XCTAssertTrue(RunnerSystem.LoginItem.isOn(.requiresApproval))
        XCTAssertFalse(RunnerSystem.LoginItem.isOn(.notRegistered))
        XCTAssertFalse(RunnerSystem.LoginItem.isOn(.notFound))
        XCTAssertTrue(RunnerSystem.LoginItem.label(.requiresApproval).contains("Login Items"))
        XCTAssertNotEqual(RunnerSystem.LoginItem.label(.enabled), RunnerSystem.LoginItem.label(.notRegistered))
    }

    // MARK: Event memory

    func testSizeEstimateIsAnUpperBoundWithoutEncoding() throws {
        let samples: [JSONValue] = [
            ["type": "stdout", "text": "plain ascii output\n"],
            ["type": "stdout", "text": .string("quotes \" and \\ backslashes and /slashes/")],
            ["type": "stdout", "text": .string("\u{1b}[31mred\u{1b}[0m\t\r\n\u{7}")],
            ["type": "stdout", "text": "accents éèà and emoji 🙂"],
            ["type": "result", "exitCode": 0, "truncated": false, "status": .null, "n": .number(-1.2345678901234567e-300)],
            ["type": "result", "entries": .array([["name": "a", "size": 12], ["name": "b", "size": 1_000_000]])],
            ["type": "stdout", "base64": .string(Data(repeating: 0xAB, count: 300_000).base64EncodedString())],
        ]
        for sample in samples {
            let exact = try sample.encoded().count
            let estimate = RunnerWorker.estimatedSize(of: sample)
            XCTAssertGreaterThanOrEqual(estimate, exact, "\(sample)")
            XCTAssertLessThanOrEqual(estimate, exact * 2 + 64, "\(sample)")
        }
    }

    func testFinalsCountTowardTheBudgetAndAreNeverDropped() {
        let budget = EventBudget(limit: 100)
        let sink = EventSink(op: "op1", budget: budget)
        sink.add(["type": "stdout", "text": .string(String(repeating: "x", count: 500))])  // over: dropped
        XCTAssertEqual(sink.takeDropped(), 1)
        sink.add(["type": "result", "exitCode": 0])  // kept
        XCTAssertTrue(sink.isFinished)
        XCTAssertGreaterThan(budget.used, 0)
        let batch = sink.peek()!
        XCTAssertTrue(batch.hasFinal)
        sink.commit(batch)
        XCTAssertEqual(budget.used, 0)
    }

    // MARK: Queued event

    func testQueuedDoesNotLetTheNextOpWithTheIdStart() {
        let released = Recorder()
        let sink = EventSink(op: "op1") { released.add("first") }
        sink.add(["type": "queued", "running": 16, "position": 1])
        XCTAssertEqual(released.items, [])
        sink.add(["type": "started"])
        XCTAssertEqual(released.items, ["first"])
        let batch = sink.peek()!
        XCTAssertEqual(batch.events.map { $0["event"]?["type"]?.string }, ["queued", "started"])
        XCTAssertEqual(batch.events.map { $0["seq"]?.int }, [1, 2])
    }

    func testOnlyAnExecThatWaitsForASlotIsQueued() async throws {
        let s = OpScheduler(limit: 1)
        let log = Recorder()
        let a = s.enqueue(key: "a", heavy: true)
        let aReady = await s.begin(a) { busy, place in log.add("a \(busy) \(place)") }
        XCTAssertTrue(aReady)
        XCTAssertEqual(log.items, [])  // started at once: nothing
        let b = s.enqueue(key: "b", heavy: true)
        let c = s.enqueue(key: "c", heavy: true)
        let bTask = Task { await s.begin(b) { busy, place in log.add("b \(busy) \(place)") } }
        for _ in 0..<100 where s.waiting < 1 { try await Task.sleep(for: .milliseconds(10)) }
        let cTask = Task { await s.begin(c) { busy, place in log.add("c \(busy) \(place)") } }
        for _ in 0..<100 where s.waiting < 2 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(log.items, ["b 1 1", "c 1 2"])
        // A light op (a read, a pty input) never waits for a slot.
        let light = s.enqueue(key: "d", heavy: false)
        let lightReady = await s.begin(light) { _, _ in log.add("light") }
        XCTAssertTrue(lightReady)
        s.finished(a)
        let bReady = await bTask.value
        XCTAssertTrue(bReady)
        s.finished(b)
        let cReady = await cTask.value
        XCTAssertTrue(cReady)
        s.finished(c)
        s.finished(light)
        XCTAssertEqual(log.items, ["b 1 1", "c 1 2"])
    }
}

/// Answers every request with one canned HTTP response.
private final class RunnerHTTPStub: URLProtocol {
    nonisolated(unsafe) static var answer: (Int, [String: String], Data) = (200, [:], Data())

    static func configuration() -> URLSessionConfiguration {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [RunnerHTTPStub.self]
        return c
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let (status, headers, body) = Self.answer
        let resp = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Strings recorded from any thread, in order.
private final class Recorder: @unchecked Sendable {
    private var list: [String] = []
    private let lock = NSLock()
    var items: [String] { lock.lock(); defer { lock.unlock() }; return list }
    func add(_ s: String) { lock.lock(); list.append(s); lock.unlock() }
}
