#if os(iOS)
import SwiftUI
import UIKit
import WebKit

/// The remote Steel browser for the chat on screen: beside the chat on the
/// iPad, full screen from the chat header's globe on the iPhone, on the left
/// page of the open iPhone Duo. It shows the native browser (SteelNativeView);
/// "Full web panel" swaps in the harness's own Steel panel (the web app's
/// right-sidebar "Steel browser" tab), for Steel's inbox, procedures and comments,
/// through the harness gate with the app's harness session, so there is no
/// second sign-in; live video, Take control, inbox and comments are the web
/// panel's own. Scripts, states and decisions are shared with the Mac's panel
/// (SteelWebPanel, SteelAvailability). The Steel tab fills the panel alone,
/// whatever its width: never the web app's own sidebar and chat.
struct PadBrowserPanel: View {
    var close: () -> Void
    @Environment(HarnessStore.self) private var store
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
    /// The web app's own Steel panel instead of the native browser: Steel's
    /// inbox, procedures and comments live there.
    @State private var webPanel = false

    private struct LoadResult: Equatable {
        var key: String
        var state: SteelWebPanel.LoadState
    }

    private var availability: SteelAvailability { SteelAvailability.shared }

    /// The chat the browser follows: a subagent's parent, as the web panel does.
    private var sessionId: String? { store.current?.catalogRoot }

    private var viewer: URL? { store.account?.steelViewer ?? ServerLinks.steelViewer }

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

    private var spinning: Bool {
        guard !Demo.isOn else { return false }
        if availability.checking { return true }
        return webPanel && unavailable == nil && sessionId != nil && state == .loading
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.s) {
                Image(systemName: "globe").foregroundStyle(Theme.secondary)
                Text("Browser").font(Typo.calloutStrong)
                Text("Steel").font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                Spacer(minLength: 0)
                if spinning { ProgressView().controlSize(.small) }
                if webPanel {
                    Button("Native") { webPanel = false }
                        .font(Typo.footnoteStrong)
                        .accessibilityIdentifier("pad.browser.native")
                }
                panelButton("arrow.clockwise", "Reload", action: retry)
                    .disabled(Demo.isOn)
                Menu {
                    Button("Open Vertex in Safari") { UIApplication.shared.open(Config.baseURL) }
                    if let viewer {
                        Button("Open Steel Viewer") { UIApplication.shared.open(viewer) }
                    }
                } label: {
                    Image(systemName: "arrow.up.forward.square").font(.scaled(size: 15, weight: .medium))
                        .frame(width: 36, height: 36).contentShape(Rectangle())
                }
                .foregroundStyle(Theme.secondary)
                .accessibilityLabel("Open in Safari")
                panelButton("xmark", "Close the browser", action: close)
                    .accessibilityIdentifier("pad.browser.close")
            }
            .padding(.leading, Space.l).padding(.trailing, Space.s)
            .frame(height: 52)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }

            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundStyle(Theme.ink)
        .background(Theme.bg.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pad.browser")
        .task(id: store.account?.login ?? "") { await SteelAvailability.shared.check(store) }
    }

    @ViewBuilder private var content: some View {
        if Demo.isOn, let stand = Demo.steelServer {
            SteelNativeView(sessionId: Demo.chatId, base: stand, openWeb: {})
        } else if Demo.isOn {
            EmptyState("Steel browser", systemImage: "globe",
                                   description: Text("The agent's browser for this chat, live: watch it, take control, answer its inbox."))
        } else if let unavailable {
            notice("globe", unavailable.title, unavailable.detail)
        } else if let sessionId {
            if webPanel {
                web(sessionId)
            } else {
                SteelNativeView(sessionId: sessionId, cookieHeader: store.auth.cookieHeader, openWeb: { webPanel = true })
                    .id("\(sessionId)#\(reloadToken)")
            }
        } else {
            notice("bubble.left.and.text.bubble.right", "Open a chat",
                   "The browser follows the chat on screen: the one its Steel tools use.", retry: false)
        }
    }

    private func web(_ sessionId: String) -> some View {
        let key = loadKey
        return ZStack {
            PadSteelWeb(sessionId: sessionId, cookieHeader: store.auth.cookieHeader) { s in report(s, key: key) }
                .opacity(state == .ready ? 1 : 0)
                .id(key)
            switch state {
            case .loading: ProgressView()
            case .ready: EmptyView()
            case .missing:
                notice("globe", "No Steel panel for this chat",
                       "The server did not offer its Steel panel. It is for admins, and needs the Steel browser set up on the server.")
            case .timedOut:
                notice("clock", "The Steel panel did not open", "The server took too long to show it. It may still be starting.")
            case .signedOut:
                notice("person.crop.circle.badge.exclamationmark", "Your Vertex sign-in expired",
                       "Sign in again to see the browser.", signIn: true)
            case .failed(let message):
                notice("exclamationmark.triangle", "Could not load Vertex", message)
            }
        }
    }

    private func notice(_ icon: String, _ title: String, _ message: String, retry: Bool = true, signIn: Bool = false) -> some View {
        EmptyState {
            Label(title, systemImage: icon)
        } description: {
            Text(message)
        } actions: {
            if signIn {
                Button("Sign In Again") { store.auth.markExpired(.accessExpired) }
                    .buttonStyle(.borderedProminent)
            }
            if retry { Button("Retry", action: self.retry).accessibilityIdentifier("pad.browser.retry") }
            if let viewer {
                Button("Open Steel Viewer") { UIApplication.shared.open(viewer) }
            }
        }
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

    private func panelButton(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.scaled(size: 15, weight: .medium))
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.secondary)
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
    }
}

enum PadBrowser {
    static let widthKey = "pad.browserWidth"
    static let defaultWidth = 520.0
    static let minWidth = 360.0
    /// The chat keeps at least this much room beside the panel.
    static let minDetail = 420.0
}

/// The web app in the harness's signed-in web view store (WebSession), on the
/// chat's Steel tab, as the Mac's SteelWeb. Navigations stay on the harness;
/// links out open in Safari, and a redirect to a sign-in reports `.signedOut`.
private struct PadSteelWeb: UIViewRepresentable {
    var sessionId: String
    var cookieHeader: String?
    var report: (SteelWebPanel.LoadState) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(report: report) }

    func makeUIView(context: Context) -> WKWebView {
        let web = WebSession.makeWebView(cookieHeader: cookieHeader)
        web.configuration.userContentController.addUserScript(
            WKUserScript(source: SteelWebPanel.selectScript(sessionId), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        context.coordinator.start(web, cookieHeader: cookieHeader)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.report = report
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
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

        private func openOutside(_ url: URL) {
            Task { @MainActor in UIApplication.shared.open(url) }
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
                if let url, SteelWebPanel.opensOutside(url) { openOutside(url) }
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

        /// `target=_blank` and `window.open`: Safari, not a second web view.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url, SteelWebPanel.opensOutside(url) {
                openOutside(url)
            }
            return nil
        }
    }
}

/// The panel's left edge: a hairline with a wider grab area that resizes the panel.
struct PadPanelDivider: View {
    @Binding var width: Double
    var maxWidth: Double
    @State private var start: Double?

    var body: some View {
        Rectangle().fill(Theme.hairline).frame(width: 0.5)
            .overlay {
                Color.clear.frame(width: 16).contentShape(Rectangle())
                    .hoverEffect(.highlight)
                    .gesture(DragGesture(minimumDistance: 1)
                        .onChanged { g in
                            let s = start ?? width
                            start = s
                            width = min(maxWidth, max(PadBrowser.minWidth, s - g.translation.width))
                        }
                        .onEnded { _ in start = nil })
                    .accessibilityLabel("Resize the browser")
            }
            .ignoresSafeArea()
    }
}
#endif
