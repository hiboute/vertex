import XCTest
@testable import Harness

/// Calls that changed between dsh 0.2.2-rc.5 and 0.2.3: the method fallback
/// (`RemoteCompat`, `RPCClient.callFirst`) and the answers whose fields moved.
/// The wire answers below are copied from both versions running locally.
final class RemoteCompatTests: XCTestCase {
    private static let notFound: (Int, [String: String], Data) = (404, ["Content-Type": "text/plain;charset=UTF-8"], Data("not found".utf8))

    private static func ok(_ value: String) -> (Int, [String: String], Data) {
        (200, ["Content-Type": "application/json"],
         Data(#"{"type":"server-response","rpcId":"x","result":{"ok":true,"value":\#(value)}}"#.utf8))
    }

    private static let catalog = #"{"default":{"provider":"deepseek-official","model":"deepseek-flash"},"routableProviders":["deepseek-official"],"groups":[{"id":"deepseek-official","name":"DeepSeek","models":[{"id":"deepseek-flash","name":"DeepSeek-V4.1-Flash"}]}],"failures":[]}"#

    private func methods() -> [String] {
        GateStub.seen.compactMap { req, _ in req.url?.path().components(separatedBy: "/api/").last }
    }

    // MARK: Method fallback

    @MainActor
    func testPlainNotFoundIsMethodMissing() async throws {
        GateStub.script = [Self.notFound]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        do {
            _ = try await rpc.call("session/modelCatalog")
            XCTFail("expected method-not-found")
        } catch HarnessError.remote(let code, _) {
            XCTAssertEqual(code, RPCClient.methodNotFoundCode)
        }
        XCTAssertTrue(RPCClient.isMethodMissing(status: 404, contentType: "text/plain;charset=UTF-8"))
        XCTAssertFalse(RPCClient.isMethodMissing(status: 404, contentType: "application/json"))
        XCTAssertFalse(RPCClient.isMethodMissing(status: 200, contentType: "text/plain"))
    }

    /// 0.2.3 serves `models/catalog`: one request.
    @MainActor
    func testNewMethodFirst() async throws {
        GateStub.script = [Self.ok(Self.catalog)]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        let v = try await rpc.callFirst(RemoteCompat.modelCatalog)
        XCTAssertEqual(methods(), ["models/catalog"])
        let (models, def) = ModelCatalog.parse(v)
        XCTAssertFalse(models.isEmpty)
        XCTAssertNotNil(def)
    }

    /// 0.2.2-rc.5 has only `session/modelCatalog`: fall back, then skip the missing one.
    @MainActor
    func testFallsBackToOldMethodAndRemembers() async throws {
        GateStub.script = [Self.notFound, Self.ok(Self.catalog), Self.ok(Self.catalog)]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        _ = try await rpc.callFirst(RemoteCompat.modelCatalog)
        XCTAssertEqual(methods(), ["models/catalog", "session/modelCatalog"])
        XCTAssertEqual(rpc.missingMethods, ["models/catalog"])
        _ = try await rpc.callFirst(RemoteCompat.modelCatalog)
        XCTAssertEqual(methods(), ["models/catalog", "session/modelCatalog", "session/modelCatalog"])
    }

    /// Any other error is the method's own answer: no fallback.
    @MainActor
    func testOtherErrorsDoNotFallBack() async throws {
        GateStub.script = [(200, ["Content-Type": "application/json"],
                            Data(#"{"type":"server-response","rpcId":"x","result":{"ok":false,"error":{"code":"gateway/input-invalid","message":"bad"}}}"#.utf8))]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        do {
            _ = try await rpc.callFirst(RemoteCompat.sessionEvents(["address": ["kind": "session", "sessionId": "s"]]))
            XCTFail("expected the error")
        } catch HarnessError.remote(let code, _) {
            XCTAssertEqual(code, "gateway/input-invalid")
        }
        XCTAssertEqual(methods(), ["session/events"])
        XCTAssertTrue(rpc.missingMethods.isEmpty)
    }

    /// Neither served: method-not-found, and both are tried again next time.
    @MainActor
    func testNoVariantServed() async throws {
        GateStub.script = [Self.notFound]
        let rpc = RPCClient(auth: AuthStore(), configuration: GateStub.configuration())
        for _ in 0..<2 {
            do {
                _ = try await rpc.callFirst(RemoteCompat.modelCatalog)
                XCTFail("expected method-not-found")
            } catch HarnessError.remote(let code, _) {
                XCTAssertEqual(code, RPCClient.methodNotFoundCode)
            }
        }
        XCTAssertEqual(methods(), ["models/catalog", "session/modelCatalog", "models/catalog", "session/modelCatalog"])
    }

    func testSessionEventsVariantsShareTheRequest() {
        let req: JSONValue = ["address": ["kind": "session", "sessionId": "s"], "maxMessages": 200]
        let v = RemoteCompat.sessionEvents(req)
        XCTAssertEqual(v.map(\.method), ["session/events", "session/page"])
        XCTAssertEqual(v[0].args, ["request": req])
        XCTAssertEqual(v[1].args, ["request": req])
    }

    // MARK: Answers whose fields moved

    /// A catalog entry as 0.2.2-rc.5 and 0.2.3 send it: no top-level `sessionId`.
    func testScheduleEntryWithTarget() throws {
        let entry: JSONValue = ["id": "schedule-1", "kind": "every", "title": "probe task", "prompt": "say hi", "everySeconds": 3600,
                                "scheduledAt": "2026-12-07T07:34:03.850Z", "target": ["kind": "session", "sessionId": "session-1"],
                                "involvedSessionIds": ["session-1"], "status": "active",
                                "createdAt": "2026-12-07T06:34:03.850Z", "updatedAt": "2026-12-07T06:34:03.850Z"]
        let t = try XCTUnwrap(ScheduleTask(entry))
        XCTAssertEqual(t.sessionId, "session-1")
        XCTAssertEqual(t.rule, "Every 1 hour")
        XCTAssertTrue(t.active)
        XCTAssertNotNil(t.nextRun)
        XCTAssertEqual(t.deleteRequest, ["request": ["id": "schedule-1", "action": "delete", "expectedUpdatedAt": "2026-12-07T06:34:03.850Z"]])

        // A task that opens a new Session each time names none; a paused one is inactive.
        let fresh = try XCTUnwrap(ScheduleTask(["id": "schedule-2", "kind": "rrule", "rrule": "FREQ=DAILY", "status": "paused",
                                                "target": ["kind": "new", "create": [:]], "involvedSessionIds": []]))
        XCTAssertNil(fresh.sessionId)
        XCTAssertFalse(fresh.active)
        XCTAssertEqual(fresh.rule, "Repeats (FREQ=DAILY)")
        XCTAssertEqual(fresh.deleteRequest, ["request": ["id": "schedule-2", "action": "delete", "expectedUpdatedAt": .null]])
    }

    func testScheduleDeleteAnswers() {
        XCTAssertNil(ScheduleTask.deleteRefusal(["id": "s", "deleted": true]))
        XCTAssertNil(ScheduleTask.deleteRefusal(["id": "s", "code": "schedule_not_found"]))
        XCTAssertNotNil(ScheduleTask.deleteRefusal(["id": "s", "code": "schedule_conflict"]))
        XCTAssertNotNil(ScheduleTask.deleteRefusal(.null))
    }

    /// A user image as both versions log it, and the reference `session/attachment` takes back.
    func testUserImageReference() throws {
        let block: JSONValue = ["type": "image", "attachment": [
            "attachmentId": "sha256:c414", "mediaType": "image/png", "width": 1, "height": 1, "bytes": 70, "name": "dot.png",
        ]]
        let img = UserImage(block: block)
        XCTAssertEqual(img.attachmentId, "sha256:c414")
        XCTAssertEqual(img.name, "dot.png")
        XCTAssertEqual(img.attachment, ["attachmentId": "sha256:c414", "mediaType": "image/png", "bytes": 70,
                                        "width": 1, "height": 1, "name": "dot.png"])
        // Without the verified fields there is nothing to ask for.
        XCTAssertNil(UserImage(block: ["type": "image", "attachmentId": "a"]).attachment)
        XCTAssertEqual(UserImage(block: ["type": "image", "attachmentId": "a"]).attachmentId, "a")
    }

    /// dsh 0.2.3 side chats stay under their parent, like subagents.
    func testSideChatIsChild() throws {
        let side = try XCTUnwrap(SessionSummary(["sessionId": "s", "origin": "side", "parentSessionId": "p"]))
        XCTAssertTrue(side.isChild)
        XCTAssertFalse(side.isSubagent)
        XCTAssertTrue(try XCTUnwrap(SessionSummary(["sessionId": "c", "origin": "subagent"])).isChild)
        XCTAssertFalse(try XCTUnwrap(SessionSummary(["sessionId": "m"])).isChild)
    }
}
