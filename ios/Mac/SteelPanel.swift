import AppKit
import Observation
import SwiftUI
import WebKit

/// The browser panel on the right of the window: the harness's own Steel panel
/// (the web app's right-sidebar "Steel browser" tab), for the chat on screen, as
/// on the iPad (SteelWebPanel). It goes through the harness gate with the app's
/// harness session, so live video, Take control, inbox and comments work with
/// no second sign-in. The Steel viewer a server announces (steel.example.com,
/// behind an Access that only offers Google, which refuses embedded web views)
/// opens in the person's browser instead.
struct SteelPanel: View {
    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    @State private var reloadToken = 0
    /// The last load's state, for the load it came from (`loadKey`): a new chat
    /// or a reload starts as `.loading` without waiting for the old web view.
    @State private var result: LoadResult?
    /// The chat and sign-in (`reloadScope`) a "missing" load was reloaded for
    /// on its own: once, so a harness without the tab never loops.
    @State private var autoReloaded: String?
    /// The chat and sign-in a sign-in redirect was retried for with fresh
    /// cookies: once, before the panel says the sign-in expired.
    @State private var signInRetried: String?

    private struct LoadResult: Equatable {
        var key: String
        var state: SteelWebPanel.LoadState
    }

    private var availability: SteelAvailability { SteelAvailability.shared }

    /// The chat the browser follows: a subagent's parent, as the web panel does.
    private var sessionId: String? { store.current?.catalogRoot }

    /// One web view per chat, reload and sign-in: a new key loads the web app again.
    private var loadKey: String {
        "\(sessionId ?? "")#\(reloadToken)#\(store.auth.cookieHeader?.hashValue ?? 0)"
    }

    private var reloadScope: String { "\(sessionId ?? "")#\(store.auth.cookieHeader?.hashValue ?? 0)" }

    private var state: SteelWebPanel.LoadState {
        if let result, result.key == loadKey { return result.state }
        return .loading
    }

    private var unavailable: SteelWebPanel.Unavailable? {
        if case .unavailable(let reason) = availability.status { return reason }
        return nil
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(Theme.hairline)
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Theme.bg)
        .accessibilityIdentifier("mac.browser")
    }

    private var header: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "globe").foregroundStyle(Theme.secondary)
            Text("Browser").font(Typo.calloutStrong)
            Text("Steel").font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
            Spacer()
            if spinning { ProgressView().controlSize(.small) }
            Button(action: retry) { Image(systemName: "arrow.clockwise") }
                .buttonStyle(.borderless).help("Reload").disabled(Demo.isOn)
                .accessibilityIdentifier("mac.browser.reload")
            Menu {
                Button("Open the Harness in Your Browser") { NSWorkspace.shared.open(Config.baseURL) }
                if let viewer = connection.steelURL {
                    Button("Open Steel Viewer") { NSWorkspace.shared.open(viewer) }
                }
            } label: {
                Image(systemName: "arrow.up.forward.square")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Open in your browser")
            .accessibilityIdentifier("mac.browser.open")
        }
        .padding(.horizontal, Space.l).frame(height: 40)
    }

    private var spinning: Bool {
        guard !Demo.isOn else { return false }
        if availability.checking { return true }
        return unavailable == nil && sessionId != nil && state == .loading
    }

    @ViewBuilder private var content: some View {
        if Demo.isOn {
            MacEmptyState(icon: "globe", title: "Steel browser",
                          message: "The agent's browser for this chat, live: watch it, take control, answer its inbox.") { EmptyView() }
        } else if let unavailable {
            notice(icon: "globe", title: unavailable.title, message: unavailable.detail)
        } else if let sessionId {
            web(sessionId)
        } else {
            notice(icon: "bubble.left.and.text.bubble.right", title: "Open a chat",
                   message: "The browser follows the chat on screen: the one its Steel tools use.", retry: false)
        }
    }

    private func web(_ sessionId: String) -> some View {
        let key = loadKey
        return ZStack {
            SteelWeb(sessionId: sessionId, cookieHeader: store.auth.cookieHeader) { s in report(s, key: key) }
                .opacity(state == .ready ? 1 : 0)
                .id(key)
            switch state {
            case .loading: ProgressView()
            case .ready: EmptyView()
            case .missing:
                notice(icon: "globe", title: "No Steel panel for this chat",
                       message: "The harness did not offer its Steel panel. It is for admins, and needs the Steel browser set up on the harness.")
            case .timedOut:
                notice(icon: "clock", title: "The Steel panel did not open",
                       message: "The harness took too long to show it. It may still be starting.")
            case .signedOut:
                notice(icon: "person.crop.circle.badge.exclamationmark", title: "Your harness sign-in expired",
                       message: "Sign in again to see the browser.", signIn: true)
            case .failed(let message):
                notice(icon: "exclamationmark.triangle", title: "Could not load the harness", message: message)
            }
        }
    }

    private func notice(icon: String, title: String, message: String, retry: Bool = true, signIn: Bool = false) -> some View {
        MacEmptyState(icon: icon, title: title, message: message) {
            HStack(spacing: 8) {
                if signIn {
                    Button("Sign In Again") { store.auth.markExpired(.accessExpired) }
                        .buttonStyle(.borderedProminent)
                }
                if retry { Button("Retry", action: self.retry).accessibilityIdentifier("mac.browser.retry") }
                if let viewer = connection.steelURL {
                    Button("Open Steel Viewer") { NSWorkspace.shared.open(viewer) }
                }
            }
        }
        .padding(.horizontal, Space.l)
        .background(Theme.bg)
    }

    /// Reload, and ask the harness again whether it offers Steel.
    private func retry() {
        reloadToken += 1
        Task { await SteelAvailability.shared.check(store, force: true) }
    }

    private func report(_ s: SteelWebPanel.LoadState, key: String) {
        // A web view that is going away (another chat, a reload) has nothing to say.
        guard key == loadKey else { return }
        result = LoadResult(key: key, state: s)
        switch s {
        case .missing:
            // Ask the harness why: an account without Steel gets its reason. When
            // it does offer Steel (its own state probe was slow), load once more.
            let scope = reloadScope
            Task {
                await SteelAvailability.shared.check(store, force: true)
                guard key == loadKey, scope == reloadScope,
                      SteelWebPanel.reloadsAfterMissing(availability: SteelAvailability.shared.status,
                                                        alreadyReloaded: autoReloaded == scope) else { return }
                autoReloaded = scope
                reloadToken += 1
            }
        case .signedOut:
            // The app is signed in, so the panel's own store likely holds an old
            // sign-in: wipe it, seed the app's cookies again and reload, once.
            let scope = reloadScope
            if SteelWebPanel.retriesSignIn(appSignedIn: store.auth.cookieHeader != nil,
                                           alreadyRetried: signInRetried == scope) {
                signInRetried = scope
                result = LoadResult(key: key, state: .loading)
                Task {
                    await WebSession.reset()
                    guard key == loadKey, scope == reloadScope else { return }
                    reloadToken += 1
                }
                return
            }
            Task { await SteelAvailability.shared.check(store, force: true) }
        default: break
        }
    }
}

/// The web app in the harness's signed-in web view store (WebSession), on the
/// chat's Steel tab. Navigations stay on the harness; links out open in the
/// person's browser, and a redirect to a sign-in reports `.signedOut`.
private struct SteelWeb: NSViewRepresentable {
    var sessionId: String
    var cookieHeader: String?
    var report: (SteelWebPanel.LoadState) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(report: report) }

    func makeNSView(context: Context) -> WKWebView {
        let web = WebSession.makeWebView(cookieHeader: cookieHeader)
        web.configuration.userContentController.addUserScript(
            WKUserScript(source: SteelWebPanel.selectScript(sessionId), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        context.coordinator.start(web, cookieHeader: cookieHeader)
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {
        context.coordinator.report = report
    }

    static func dismantleNSView(_ web: WKWebView, coordinator: Coordinator) {
        coordinator.stop()
        web.stopLoading()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var report: (SteelWebPanel.LoadState) -> Void
        private var task: Task<Void, Never>?
        private var last: SteelWebPanel.LoadState?

        init(report: @escaping (SteelWebPanel.LoadState) -> Void) { self.report = report }

        func start(_ web: WKWebView, cookieHeader: String?) {
            task = Task { @MainActor [weak self] in
                await WebSession.prepare(web, cookieHeader: cookieHeader)
                if Task.isCancelled { return }
                web.load(URLRequest(url: Config.baseURL))
                let outcome = await SteelWebPanel.open(
                    evaluate: { (try? await web.evaluateJavaScript(SteelWebPanel.openScript)) as? String },
                    pause: { try? await Task.sleep(for: .milliseconds(500)) })
                if let s = SteelWebPanel.LoadState(outcome) { self?.send(s) }
            }
        }

        func stop() {
            task?.cancel()
            task = nil
        }

        /// Each state once: a page that keeps redirecting to its sign-in says it once.
        private func send(_ s: SteelWebPanel.LoadState) {
            guard s != last else { return }
            last = s
            if s != .ready { stop() }
            report(s)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let url = navigationAction.request.url
            switch SteelWebPanel.navigation(to: url, base: Config.baseURL,
                                            mainFrame: navigationAction.targetFrame?.isMainFrame ?? true,
                                            userClicked: navigationAction.navigationType == .linkActivated) {
            case .allow:
                decisionHandler(.allow)
            case .openOutside:
                decisionHandler(.cancel)
                if let url, SteelWebPanel.opensOutside(url) { NSWorkspace.shared.open(url) }
            case .signedOut:
                decisionHandler(.cancel)
                send(.signedOut)
            case .block:
                decisionHandler(.cancel)
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            if navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse,
               let s = SteelWebPanel.pageAnswer(status: http.statusCode) {
                decisionHandler(.cancel)
                send(s)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        private func failed(_ error: Error) {
            let e = error as NSError
            // A navigation this panel cancelled (a sign-in redirect, a link out), or a newer load.
            if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
            if e.domain == "WebKitErrorDomain" && e.code == 102 { return }
            send(.failed(e.localizedDescription))
        }

        /// `target=_blank` and `window.open`: the person's browser, not a second web view.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url, SteelWebPanel.opensOutside(url) {
                NSWorkspace.shared.open(url)
            }
            return nil
        }
    }
}
