import XCTest
@testable import Harness

/// The Steel panel logic the iPad, the iPhone and the Mac share: the scripts it
/// runs in the web app, how it reads the harness's answers, where its web view may go, and when the globe shows.
final class SteelWebPanelTests: XCTestCase {
    private let base = URL(string: "https://harness.example.com")!

    private func json(_ s: String) -> Data { Data(s.utf8) }

    // MARK: Scripts

    func testSelectScriptQuotesTheSessionId() {
        let script = SteelWebPanel.selectScript("abc-123")
        XCTAssertTrue(script.contains("localStorage.setItem('dsh.sessions.current'"))
        XCTAssertTrue(script.contains("sessionId: \"abc-123\""))
        // A quote or a backslash in the id cannot break out of the string.
        let odd = SteelWebPanel.selectScript("a\"b\\c")
        XCTAssertTrue(odd.contains("sessionId: \"a\\\"b\\\\c\""), odd)
    }

    func testOpenScriptLooksForTheSteelTool() {
        XCTAssertTrue(SteelWebPanel.openScript.contains("button[data-sidebar-tool=\"steel-browser\"]"))
        XCTAssertTrue(SteelWebPanel.openScript.contains("'missing'"))
        XCTAssertTrue(SteelWebPanel.openScript.contains("'ready'"))
    }

    /// A wide panel shows the Steel tab alone, not the web app's sidebar and chat beside it.
    func testOpenScriptShowsTheSteelTabAlone() {
        let script = SteelWebPanel.openScript
        XCTAssertTrue(script.contains("button[data-sidebar-right-mode=\"fullscreen\"]"))
        XCTAssertTrue(script.contains("!== 'fullscreen'"), "a panel already full screen (under 768 pt) is left alone")
        XCTAssertTrue(script.contains(SteelWebPanel.styleId))
        XCTAssertTrue(script.contains(SteelWebPanel.onlySteelStyle))
        XCTAssertTrue(SteelWebPanel.onlySteelStyle.contains("[data-dockkit-strip]"))
    }

    // MARK: Opening the tab

    private final class Answers {
        var queue: [String?]
        var asked = 0
        init(_ queue: [String?]) { self.queue = queue }
        func next() -> String? {
            asked += 1
            return queue.isEmpty ? "wait" : queue.removeFirst()
        }
    }

    @MainActor
    func testOpenReturnsReadyOnceTheTabShows() async {
        let a = Answers(["wait", nil, "wait", "ready", "missing"])
        let outcome = await SteelWebPanel.open(evaluate: { a.next() }, pause: {})
        XCTAssertEqual(outcome, .ready)
        XCTAssertEqual(a.asked, 4)
    }

    @MainActor
    func testOpenGivesUpOnAHeaderWithoutSteel() async {
        let a = Answers(Array(repeating: "missing", count: 20))
        let outcome = await SteelWebPanel.open(missingLimit: 12, evaluate: { a.next() }, pause: {})
        XCTAssertEqual(outcome, .missing)
        XCTAssertEqual(a.asked, 12)
    }

    @MainActor
    func testOpenTimesOutOnAPageThatNeverComes() async {
        let a = Answers([])
        let outcome = await SteelWebPanel.open(attempts: 5, evaluate: { a.next() }, pause: {})
        XCTAssertEqual(outcome, .timedOut)
        XCTAssertEqual(a.asked, 5)
    }

    func testOutcomeToLoadState() {
        XCTAssertEqual(SteelWebPanel.LoadState(.ready), .ready)
        XCTAssertEqual(SteelWebPanel.LoadState(.missing), .missing)
        XCTAssertEqual(SteelWebPanel.LoadState(.timedOut), .timedOut)
        XCTAssertNil(SteelWebPanel.LoadState(.cancelled))
    }

    // MARK: Navigation

    private func nav(_ s: String, main: Bool = true, clicked: Bool = false) -> SteelWebPanel.Navigation {
        SteelWebPanel.navigation(to: URL(string: s), base: base, mainFrame: main, userClicked: clicked)
    }

    func testHarnessPagesStayInThePanel() {
        XCTAssertEqual(nav("https://harness.example.com/"), .allow)
        XCTAssertEqual(nav("https://HARNESS.example.com/api/steel-browser/state"), .allow)
        XCTAssertEqual(nav("about:blank"), .allow)
        XCTAssertEqual(nav("blob:https://harness.example.com/1234", clicked: true), .allow)
    }

    func testSignInPagesMeanTheSessionEnded() {
        XCTAssertEqual(nav("https://harness.example.com/__harness/login?next=/"), .signedOut)
        XCTAssertEqual(nav("https://harness.example.com/cdn-cgi/access/login/harness.example.com"), .signedOut)
        XCTAssertEqual(nav("https://team.cloudflareaccess.com/cdn-cgi/access/login"), .signedOut)
        // GitHub's OAuth page is the gate's silent hop: it loads in the panel.
        XCTAssertEqual(nav("https://github.com/login/oauth/authorize"), .allow)
        // Another port of the same host is another server.
        XCTAssertEqual(nav("https://harness.example.com:8443/"), .signedOut)
    }

    func testLinksOutOpenInTheBrowser() {
        XCTAssertEqual(nav("https://example.org/page", clicked: true), .openOutside)
        XCTAssertEqual(nav("mailto:someone@example.org", clicked: true), .openOutside)
        // A GitHub page the person clicks (not its sign-in) opens outside, not in the panel.
        XCTAssertEqual(nav("https://github.com/acme/vertex-harness", clicked: true), .openOutside)
        // Frames inside the page load as the page wants.
        XCTAssertEqual(nav("https://steel.example.com/viewer", main: false), .allow)
    }

    func testLocalHarnessKeepsItsPort() {
        let local = URL(string: "http://127.0.0.1:3080")!
        XCTAssertEqual(SteelWebPanel.navigation(to: URL(string: "http://127.0.0.1:3080/"), base: local, mainFrame: true, userClicked: false), .allow)
        XCTAssertEqual(SteelWebPanel.navigation(to: URL(string: "http://127.0.0.1:3000/ui"), base: local, mainFrame: true, userClicked: true), .openOutside)
    }

    func testPageAnswers() {
        XCTAssertNil(SteelWebPanel.pageAnswer(status: 200))
        XCTAssertNil(SteelWebPanel.pageAnswer(status: 304))
        XCTAssertNil(SteelWebPanel.pageAnswer(status: 503))
        XCTAssertEqual(SteelWebPanel.pageAnswer(status: 401), .signedOut)
        XCTAssertEqual(SteelWebPanel.pageAnswer(status: 403), .signedOut)
        XCTAssertEqual(SteelWebPanel.pageAnswer(status: 502), .failed("The server answered HTTP 502."))
    }

    // MARK: Availability

    private func probe(_ status: Int, _ body: String? = nil, type: String? = "application/json",
                       retryAfter: String? = nil) -> SteelWebPanel.ProbeAnswer {
        SteelWebPanel.probeAnswer(status: status, contentType: type, body: body.map(json), retryAfter: retryAfter)
    }

    func testProbeReadsTheStateRoute() {
        XCTAssertEqual(probe(200, #"{"enabled":true,"viewerUrl":"","steel":null}"#), .availability(.available))
        XCTAssertEqual(probe(200, #"{"enabled":false}"#), .availability(.unavailable(.notSetUp(nil))))
        XCTAssertEqual(probe(200, "{}"), .availability(.unknown))
    }

    func testProbeReadsTheGatesRefusals() {
        let identity = "This signed-in account has no configured Steel human identity."
        XCTAssertEqual(probe(403, #"{"error":"\#(identity)"}"#), .availability(.unavailable(.notAdmin(identity))))
        XCTAssertEqual(probe(503, #"{"error":"Steel human access is not configured."}"#),
                       .availability(.unavailable(.notSetUp("Steel human access is not configured."))))
        XCTAssertEqual(probe(404, #"{"error":"Not found"}"#), .availability(.unavailable(.notInstalled)))
        XCTAssertEqual(probe(404, "Not found", type: "text/plain"), .availability(.unavailable(.notInstalled)))
    }

    func testProbeLeavesAColdStartOrAnErrorUnknown() {
        XCTAssertEqual(probe(503, "starting", type: "text/plain", retryAfter: "5"), .availability(.unknown))
        XCTAssertEqual(probe(503, #"{"error":"starting"}"#, retryAfter: "5"), .availability(.unknown))
        XCTAssertEqual(probe(503, ""), .availability(.unknown))
        XCTAssertEqual(probe(500, "boom", type: "text/plain"), .availability(.unknown))
    }

    func testProbeSeesAnEndedSession() {
        XCTAssertEqual(probe(401, #"{"error":"Sign in at /__harness/login"}"#), .signedOut(.harnessSignedOut))
        XCTAssertEqual(probe(401, #"{"error":"unauthorized"}"#), .signedOut(.unauthorized))
        XCTAssertEqual(probe(403, "<html>Access</html>", type: "text/html"), .signedOut(.accessExpired))
        XCTAssertEqual(probe(302, nil, type: nil), .signedOut(.accessExpired))
        XCTAssertEqual(probe(200, "<html>Sign in</html>", type: "text/html; charset=utf-8"), .signedOut(.accessExpired))
    }

    func testUnavailableReasonsSayWhy() {
        XCTAssertEqual(SteelWebPanel.Unavailable.notAdmin("No identity.").detail, "No identity.")
        XCTAssertEqual(SteelWebPanel.Unavailable.notAdmin(nil).detail, "The Steel browser is for the server's admins.")
        XCTAssertFalse(SteelWebPanel.Unavailable.notInstalled.title.isEmpty)
    }

    // MARK: The globe

    private func offers(demo: Bool = false, signedIn: Bool = true, _ a: SteelWebPanel.Availability,
                        admin: Bool? = true, viewer: Bool = false) -> Bool {
        SteelWebPanel.offersPanel(demo: demo, signedIn: signedIn, availability: a, isAdmin: admin, hasViewer: viewer)
    }

    func testGlobeShowsForAdminsWhereSteelIsOffered() {
        XCTAssertTrue(offers(.available))
        XCTAssertTrue(offers(.available, admin: false))
        // Not asked yet: an admin (or a harness without accounts) sees it, a non-admin does not.
        XCTAssertTrue(offers(.unknown))
        XCTAssertTrue(offers(.unknown, admin: nil))
        XCTAssertFalse(offers(.unknown, admin: false))
    }

    func testGlobeHidesWhereSteelIsNotOffered() {
        XCTAssertFalse(offers(.unavailable(.notAdmin(nil))))
        XCTAssertFalse(offers(.unavailable(.notInstalled)))
        XCTAssertFalse(offers(signedIn: false, .available))
    }

    func testAnnouncedViewerKeepsTheGlobe() {
        // The panel then says why, and offers Open Steel Viewer.
        XCTAssertTrue(offers(.unavailable(.notSetUp(nil)), viewer: true))
        XCTAssertTrue(offers(.unknown, admin: false, viewer: true))
        XCTAssertFalse(offers(signedIn: false, .unknown, viewer: true))
    }

    func testDemoAlwaysShowsTheGlobe() {
        XCTAssertTrue(offers(demo: true, signedIn: false, .unavailable(.notInstalled), admin: false))
    }

    // MARK: Review fixes

    func testOtherSchemesNeverLeaveTheWebView() {
        XCTAssertEqual(nav("file:///etc/passwd", clicked: true), .block)
        XCTAssertEqual(nav("smb://nas.local/share", clicked: true), .block)
        XCTAssertEqual(nav("x-some-app://open?cmd=1", clicked: true), .block)
        XCTAssertEqual(nav("javascript:alert(1)", clicked: true), .block)
        // Without a click, not even mailto: goes out.
        XCTAssertEqual(nav("mailto:someone@example.org"), .block)
        XCTAssertEqual(nav("x-some-app://open"), .block)
        XCTAssertEqual(nav("data:text/html,hi"), .allow)
    }

    func testOnlyWebAndMailLinksOpenOutside() {
        XCTAssertTrue(SteelWebPanel.opensOutside(URL(string: "https://example.org")!))
        XCTAssertTrue(SteelWebPanel.opensOutside(URL(string: "HTTP://example.org")!))
        XCTAssertTrue(SteelWebPanel.opensOutside(URL(string: "mailto:a@example.org")!))
        XCTAssertFalse(SteelWebPanel.opensOutside(URL(string: "file:///tmp/x")!))
        XCTAssertFalse(SteelWebPanel.opensOutside(URL(string: "smb://nas/share")!))
        XCTAssertFalse(SteelWebPanel.opensOutside(URL(string: "tel:+33100000000")!))
        XCTAssertFalse(SteelWebPanel.opensOutside(URL(string: "x-app://go")!))
    }

    @MainActor
    func testDefaultWaitOutlastsTheWebStateProbe() async {
        XCTAssertEqual(SteelWebPanel.missingLimit, 40)
        // 19.5 s of a header without Steel, then the tab: still found.
        let late = Answers(Array(repeating: "missing", count: 39) + ["ready"])
        let found = await SteelWebPanel.open(evaluate: { late.next() }, pause: {})
        XCTAssertEqual(found, .ready)
        let never = Answers(Array(repeating: "missing", count: 60))
        let gaveUp = await SteelWebPanel.open(evaluate: { never.next() }, pause: {})
        XCTAssertEqual(gaveUp, .missing)
        XCTAssertEqual(never.asked, 40)
    }

    func testReloadsOnceAfterMissingWhenSteelIsOffered() {
        XCTAssertTrue(SteelWebPanel.reloadsAfterMissing(availability: .available, alreadyReloaded: false))
        XCTAssertFalse(SteelWebPanel.reloadsAfterMissing(availability: .available, alreadyReloaded: true))
        XCTAssertFalse(SteelWebPanel.reloadsAfterMissing(availability: .unknown, alreadyReloaded: false))
        XCTAssertFalse(SteelWebPanel.reloadsAfterMissing(availability: .unavailable(.notAdmin(nil)), alreadyReloaded: false))
    }

    private func cookie(_ name: String, _ value: String, domain: String = "harness.example.com") -> HTTPCookie {
        HTTPCookie(properties: [.name: name, .value: value, .domain: domain, .path: "/"])!
    }

    func testSeedsOnlyCookiesTheStoreLacksOrHoldsStale() {
        let wanted = WebSession.cookies("harness_session=new; CF_Authorization=jwt; dsh-auth-1=d", url: base)
        XCTAssertEqual(wanted.count, 3)
        let existing = [cookie("harness_session", "old"), cookie("CF_Authorization", "jwt", domain: ".harness.example.com"),
                        cookie("dsh-auth-1", "d", domain: "other.example.com")]
        let seeded = WebSession.toSeed(wanted, existing: existing).map(\.name)
        // The stale session and the cookie of another host are seeded; the same Access cookie is kept as it is.
        XCTAssertEqual(seeded, ["harness_session", "dsh-auth-1"])
        XCTAssertTrue(WebSession.toSeed(wanted, existing: wanted).isEmpty)
        XCTAssertEqual(WebSession.toSeed(wanted, existing: []).count, 3)
    }

    func testStaleCopiesOfTheAppsCookiesAreDropped() {
        let wanted = WebSession.cookies("harness_session=new; CF_Authorization=jwt", url: URL(string: "https://harness.example.com")!)
        let existing = [cookie("harness_session", "old", domain: ".harness.example.com"),
                        cookie("harness_session", "older", domain: ".example.com"),
                        cookie("CF_Authorization", "jwt"),
                        cookie("harness_session", "x", domain: "other.example.com"),
                        cookie("theme", "dark")]
        let dropped = WebSession.stale(wanted, existing: existing).map(\.value)
        // Old sessions under the host or a parent domain go; the same Access cookie, another host and other names stay.
        XCTAssertEqual(dropped, ["old", "older"])
        XCTAssertTrue(WebSession.stale(wanted, existing: wanted).isEmpty)
    }

    func testCookieDomainsTheHarnessReceives() {
        XCTAssertTrue(WebSession.matches("harness.example.com", host: "harness.example.com"))
        XCTAssertTrue(WebSession.matches(".example.com", host: "harness.example.com"))
        XCTAssertFalse(WebSession.matches("other.example.com", host: "harness.example.com"))
        XCTAssertFalse(WebSession.matches("ample.com", host: "harness.example.com"))
        XCTAssertFalse(WebSession.matches("", host: "harness.example.com"))
    }

    func testASignInRedirectIsRetriedOnceWhileTheAppIsSignedIn() {
        XCTAssertTrue(SteelWebPanel.retriesSignIn(appSignedIn: true, alreadyRetried: false))
        XCTAssertFalse(SteelWebPanel.retriesSignIn(appSignedIn: true, alreadyRetried: true))
        XCTAssertFalse(SteelWebPanel.retriesSignIn(appSignedIn: false, alreadyRetried: false))
    }

    func testTheGatesGitHubHopStaysInThePanel() {
        let gh = { (s: String) in SteelWebPanel.navigation(to: URL(string: s), base: self.base, mainFrame: true, userClicked: false) }
        XCTAssertEqual(gh("https://github.com/login/oauth/authorize?client_id=x"), .allow)
        XCTAssertEqual(gh("https://github.com/login?return_to=x"), .allow)
        XCTAssertEqual(gh("https://github.com/sessions/two-factor"), .allow)
        XCTAssertEqual(gh("https://github.com/acme"), .signedOut)
        XCTAssertEqual(gh("http://github.com/login/oauth/authorize"), .signedOut)
        XCTAssertEqual(gh("https://github.com.evil.example/login"), .signedOut)
        XCTAssertEqual(gh("https://github.com/loginx"), .signedOut)
    }
}
