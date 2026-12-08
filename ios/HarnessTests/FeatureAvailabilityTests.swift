import XCTest
@testable import Harness

/// Optional plugins (FeatureAvailability): how a probe's answer reads, which
/// tabs, pages and entries each feature hides, and what is kept between launches.
final class FeatureAvailabilityTests: XCTestCase {
    private func json(_ s: String) -> Data { Data(s.utf8) }

    // MARK: What a probe's answer says

    func testPlain404IsAMissingPlugin() {
        XCTAssertEqual(FeatureAvailability.verdict(status: 404, contentType: "text/plain", body: json("not found")), .missing)
        XCTAssertEqual(FeatureAvailability.verdict(status: 404, contentType: nil, body: nil), .missing)
    }

    func testTheRoutesOwnAnswersMeanItIsInstalled() {
        XCTAssertEqual(FeatureAvailability.verdict(status: 200, contentType: "application/json", body: json(#"{"projects":[]}"#)), .available)
        // The probe's missing parameters, refused by the plugin itself.
        XCTAssertEqual(FeatureAvailability.verdict(status: 400, contentType: "application/json", body: json(#"{"error":"Pass ?sessionId=."}"#)), .available)
        // A JSON 404 is the route's own answer (nothing to show), not a missing route.
        XCTAssertEqual(FeatureAvailability.verdict(status: 404, contentType: "application/json; charset=utf-8", body: json(#"{"error":"This answer has no text to read."}"#)), .available)
    }

    func testAnAdminSwitchHidesTheFeature() {
        XCTAssertEqual(FeatureAvailability.verdict(status: 403, contentType: "application/json", body: json(#"{"error":"Chat mode is off.","switchedOff":"chat-mode"}"#)), .missing)
        XCTAssertEqual(FeatureAvailability.verdict(status: 200, contentType: "application/json", body: json(#"{"stt":false,"switchedOff":true}"#)), .missing)
    }

    func testUnclearAnswersSayNothing() {
        // A sign-in page, the gate's signed-out answer, a cold start, a proxy's error.
        XCTAssertNil(FeatureAvailability.verdict(status: 200, contentType: "text/html", body: json("<html>")))
        XCTAssertNil(FeatureAvailability.verdict(status: 401, contentType: "application/json", body: json(#"{"error":"signed out"}"#)))
        XCTAssertNil(FeatureAvailability.verdict(status: 503, contentType: "application/json", body: json(#"{"error":"starting"}"#)))
        XCTAssertNil(FeatureAvailability.verdict(status: 502, contentType: "text/html", body: json("<html>Bad gateway</html>")))
        XCTAssertNil(FeatureAvailability.verdict(status: 403, contentType: "text/plain", body: json("Forbidden: expired")))
    }

    func testRouteMissingIsOnlyThePlain404() {
        XCTAssertTrue(FeatureAvailability.isRouteMissing(HarnessError.remote(code: "http-404", message: RPCClient.missingRoute)))
        XCTAssertFalse(FeatureAvailability.isRouteMissing(HarnessError.remote(code: "http-404", message: "No such artifact.")))
        XCTAssertFalse(FeatureAvailability.isRouteMissing(HarnessError.remote(code: "http-500", message: RPCClient.missingRoute)))
        XCTAssertFalse(FeatureAvailability.isRouteMissing(HarnessError.unauthorized))
    }

    // MARK: Which feature

    func testRoutesBelongToTheirPlugin() {
        XCTAssertEqual(ServerFeature.of(path: "/api/project-threads/tree"), .projects)
        XCTAssertEqual(ServerFeature.of(path: "api/capability-profiles/state"), .projects)
        XCTAssertEqual(ServerFeature.of(path: "/api/automations/state"), .automations)
        XCTAssertEqual(ServerFeature.of(path: "/api/git-pr-status/attention"), .gitPRStatus)
        XCTAssertEqual(ServerFeature.of(path: "/api/workbench/state"), .workbench)
        // Runners & environments bundles runtime-tools and environments.
        XCTAssertEqual(ServerFeature.of(path: "api/environments/start"), .runners)
        XCTAssertEqual(ServerFeature.of(path: "/api/environments/move?sessionId=s1"), .runners)
        XCTAssertEqual(ServerFeature.of(path: "api/runtime-tools/device/poll"), .runners)
        XCTAssertEqual(ServerFeature.of(path: "/api/runtime-tools/devices"), .runners)
        XCTAssertEqual(ServerFeature.of(path: "api/mcp-connectors/connectors"), .connectors)
        XCTAssertNil(ServerFeature.of(path: "/api/environmentsx/state"))
        XCTAssertNil(ServerFeature.of(path: "/api/missions/state"))
        XCTAssertNil(ServerFeature.of(path: "/api/artifactsx/list"))
        XCTAssertNil(ServerFeature.of(path: "/api/steel-browser/work?action=inbox"))
        // Every probe is a route of its own feature.
        for f in ServerFeature.allCases { XCTAssertEqual(ServerFeature.of(path: f.probePath), f, f.rawValue) }
    }

    func testEntriesBelongToTheirPlugin() {
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.projects), .projects)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.knowledge), .projects)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.capabilities), .projects)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.artifacts), .artifacts)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.automation), .automations)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.today), .workbench)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.runners), .runners)
        XCTAssertEqual(ServerFeature.of(NavEntry.Kind.connectors), .connectors)
        XCTAssertNil(ServerFeature.of(NavEntry.Kind.plugins))
        XCTAssertNil(ServerFeature.of(NavEntry.Kind.web("Red Team")))
    }

    // MARK: The store

    private func defaults() -> UserDefaults {
        let name = "FeatureAvailabilityTests.\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    @MainActor
    func testOnlyAKnownMissingFeatureIsHidden() {
        let a = FeatureAvailability(defaults: defaults())
        // Before any answer: everything shows, as before.
        for f in ServerFeature.allCases { XCTAssertTrue(a.offers(f)) }
        a.setForTesting([.projects: .missing, .artifacts: .available])
        XCTAssertFalse(a.offers(.projects))
        XCTAssertTrue(a.offers(.artifacts))
        XCTAssertTrue(a.offers(.automations))

        let entries = [NavEntry(kind: .projects, title: "Projects", icon: "", order: 0),
                       NavEntry(kind: .knowledge, title: "Knowledge", icon: "", order: 1),
                       NavEntry(kind: .artifacts, title: "Artifacts", icon: "", order: 2),
                       NavEntry(kind: .web("Red Team"), title: "Red Team", icon: "", order: 3)]
        XCTAssertEqual(a.offered(entries).map(\.title), ["Artifacts", "Red Team"])

        // Installed later: a check finds it again.
        a.setForTesting([.projects: .available])
        XCTAssertTrue(a.offers(.projects))
        XCTAssertEqual(a.offered(entries).count, 4)
    }

    @MainActor
    func testACallThatFindsTheRouteMissingHidesTheFeature() {
        let a = FeatureAvailability(defaults: defaults())
        a.setForTesting([.workbench: .available])
        XCTAssertFalse(a.note(HarnessError.remote(code: "http-404", message: "Not one of yours."), for: .workbench))
        XCTAssertTrue(a.offers(.workbench))
        XCTAssertTrue(a.note(HarnessError.remote(code: "http-404", message: RPCClient.missingRoute), for: .workbench))
        XCTAssertFalse(a.offers(.workbench))
        XCTAssertThrowsError(try a.require(.workbench)) { e in XCTAssertTrue(FeatureAvailability.isRouteMissing(e)) }
        XCTAssertNoThrow(try a.require(.projects))
    }

    @MainActor
    func testAnswersAreKeptPerServerAndAccount() {
        let d = defaults()
        let ada = FeatureAvailability.key(base: Config.baseURL, login: "ada")
        let first = FeatureAvailability(defaults: d)
        first.setForTesting([.artifacts: .missing], key: ada)
        // The next launch starts with them, before its first check.
        let next = FeatureAvailability(defaults: d)
        XCTAssertFalse(next.offers(.artifacts))
        // Another account on the same server does not inherit them.
        next.setForTesting([:], key: FeatureAvailability.key(base: Config.baseURL, login: "bob"))
        XCTAssertTrue(next.offers(.artifacts))
    }

    // MARK: The iPhone's tabs and the pages

    @MainActor
    func testTabsOfAMissingPluginGo() {
        let a = FeatureAvailability(defaults: defaults())
        XCTAssertEqual(PhoneTab.offered(a), [.chat, .projects, .code, .artifacts])
        a.setForTesting([.projects: .missing, .artifacts: .missing])
        XCTAssertEqual(PhoneTab.offered(a), [.chat, .code])
        // A tab left open on a plugin that went away shows Chat.
        XCTAssertEqual(PhoneTab.shown(.projects, a), .chat)
        XCTAssertEqual(PhoneTab.shown(.code, a), .code)
        XCTAssertTrue(PhoneTab.showsBar(a))
    }

    @MainActor
    func testACoreOnlyHarnessShowsCodeOnly() {
        let a = FeatureAvailability(defaults: defaults())
        a.setForTesting(Dictionary(uniqueKeysWithValues: ServerFeature.allCases.map { ($0, .missing) }))
        // No chat plugin: no Chat tab (its chats are the chat preset's); Code starts plain sessions.
        XCTAssertEqual(PhoneTab.offered(a), [.code])
        // The tab the app opens on (Chat), or one left open, falls back to Code.
        for t in PhoneTab.allCases { XCTAssertEqual(PhoneTab.shown(t, a), .code, t.rawValue) }
        // One tab is no choice: no bar.
        XCTAssertFalse(PhoneTab.showsBar(a))
    }

    @MainActor
    func testWithoutChatModeTheFirstTabIsTheFallback() {
        let a = FeatureAvailability(defaults: defaults())
        a.setForTesting([.chatMode: .missing])
        XCTAssertEqual(PhoneTab.offered(a), [.projects, .code, .artifacts])
        // The app opens on Code, which starts the plain sessions Chat would have.
        XCTAssertEqual(PhoneTab.shown(.chat, a), .code)
        XCTAssertEqual(PhoneTab.shown(.artifacts, a), .artifacts)
        // Back once a check finds the plugin.
        a.setForTesting([.chatMode: .available])
        XCTAssertEqual(PhoneTab.shown(.chat, a), .chat)
    }

    @MainActor
    func testPagesOfAMissingPluginDoNotOpen() {
        let a = FeatureAvailability(defaults: defaults())
        a.setForTesting([.automations: .missing, .workbench: .missing, .projects: .missing])
        XCTAssertFalse(RootView.Sheet.automation.isOffered(a))
        XCTAssertFalse(RootView.Sheet.today.isOffered(a))
        XCTAssertFalse(RootView.Sheet.capabilities.isOffered(a))
        XCTAssertFalse(RootView.Sheet.knowledge.isOffered(a))
        XCTAssertTrue(RootView.Sheet.artifacts.isOffered(a))
        XCTAssertTrue(RootView.Sheet.plugins.isOffered(a))
        XCTAssertTrue(RootView.Sheet.voice.isOffered(a))
        XCTAssertTrue(RootView.Sheet.runners.isOffered(a))
    }

    @MainActor
    func testRunnersAndConnectorsPagesGoWithTheirPlugins() {
        let a = FeatureAvailability(defaults: defaults())
        XCTAssertTrue(RootView.Sheet.runners.isOffered(a))
        XCTAssertTrue(RootView.Sheet.connectors.isOffered(a))
        a.setForTesting([.runners: .missing, .connectors: .missing])
        XCTAssertFalse(RootView.Sheet.runners.isOffered(a))
        XCTAssertFalse(RootView.Sheet.connectors.isOffered(a))
        XCTAssertTrue(RootView.Sheet.workspaces.isOffered(a))
        let entries = [NavEntry(kind: .runners, title: "Runners & previews", icon: "", order: 0),
                       NavEntry(kind: .connectors, title: "Connectors", icon: "", order: 1),
                       NavEntry(kind: .plugins, title: "Plugins", icon: "", order: 2)]
        XCTAssertEqual(a.offered(entries).map(\.title), ["Plugins"])
    }

    @MainActor
    func testRunnersCallsAreNotSentWhileThePluginIsMissing() {
        let a = FeatureAvailability(defaults: defaults())
        a.setForTesting([.runners: .missing])
        XCTAssertThrowsError(try a.require(.runners)) { e in XCTAssertTrue(FeatureAvailability.isRouteMissing(e)) }
        // A runners route found missing hides the feature.
        let b = FeatureAvailability(defaults: defaults())
        XCTAssertTrue(b.note(HarnessError.remote(code: "http-404", message: RPCClient.missingRoute), for: .runners))
        XCTAssertFalse(b.offers(.runners))
    }
}
