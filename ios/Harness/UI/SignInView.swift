import AuthenticationServices
import SwiftUI
import WebKit

/// Two ways in:
/// - https server: the system sign-in sheet (ASWebAuthenticationSession) on the
///   gate's `/__app/auth`, which Google accepts and which supports passkeys; the
///   gate hands the session back sealed to this app (`AppHandoff`).
/// - local http server, or a gate without `/__app/auth`: the in-app web view,
///   which lets the gate send the browser to `/?token=…` so dsh sets its cookie.
struct SignInView: View {
    var reason: HarnessError?
    @Environment(HarnessStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var showWeb = false
    @State private var cloud = CloudSignIn()
    private var signingIn: Bool { cloud.signingIn }
    private var error: String? { cloud.error }
    @State private var loading = true
    /// The server this app connects to; empty on a fresh install, which starts on the connect step.
    @AppStorage(Config.serverKey) private var server = ""
    /// For a local `dsh web` (plain http, no Access): the printed `/?token=` link.
    @State private var link = ""

    private var isLocal: Bool { Config.baseURL.scheme == "http" }

    /// The system sheet for https servers. Debug builds can force it for a
    /// local gate with `-HarnessHandoff YES`.
    private var usesSystemSheet: Bool {
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HarnessHandoff") { return true }
        #endif
        return !isLocal
    }

    /// The page the web view opens: the pasted dsh link when it is one, else the server root.
    private var startURL: URL {
        let t = link.trimmingCharacters(in: .whitespacesAndNewlines)
        if isLocal, let u = URL(string: t), u.scheme?.hasPrefix("http") == true, u.query()?.contains("token=") == true { return u }
        return Config.baseURL
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            if server.isEmpty {
                connectStep
            } else if showWeb {
                VStack(spacing: 0) {
                    HStack {
                        Button("Cancel") { showWeb = false }.foregroundStyle(Theme.ink)
                        Spacer()
                        Text(Config.baseURL.host() ?? "").font(Typo.calloutStrong)
                        Spacer()
                        ProgressView().opacity(loading ? 1 : 0)
                    }
                    .padding(.horizontal, 16).frame(height: 48)
                    Divider().overlay(Theme.hairline)
                    SignInWebView(loading: $loading, url: startURL) { await store.auth.captureFromWebView() }
                }
            } else {
                VStack(spacing: 18) {
                    Spacer()
                    HarnessWordmark(size: 34, builtIn: true)
                    Text(store.auth.movedFrom.map { "Your server moved from \($0) to \(Config.baseURL.host() ?? "a new address"). Sign in to continue." }
                         ?? reason?.errorDescription.map { "\($0) Sign in to continue." } ?? "Your agent, on \(Config.baseURL.host() ?? "your server").")
                        .font(Typo.body).foregroundStyle(Theme.secondary).multilineTextAlignment(.center)
                        .padding(.horizontal, 32)
                    Spacer()
                    if isLocal && !usesSystemSheet {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Local server link").font(Typo.footnoteStrong).foregroundStyle(Theme.secondary)
                            TextField("http://127.0.0.1:3080/?token=…", text: $link)
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .font(.scaled(size: 14, design: .monospaced))
                                .padding(.horizontal, 14).frame(minHeight: 48)
                                .dsField()
                                .accessibilityIdentifier("signin.link")
                            Text("Paste the sign-in link that dsh web printed when it started.").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                        }
                        .padding(.horizontal, 24)
                    }
                    if let error {
                        Text(error).font(Typo.footnote).foregroundStyle(Theme.danger)
                            .multilineTextAlignment(.center).padding(.horizontal, 32)
                    }
                    Button { start() } label: {
                        if signingIn { ProgressView().tint(Theme.onAccent) } else { Text("Sign in") }
                    }
                    .buttonStyle(.ds(.primary))
                    .disabled(signingIn)
                    .accessibilityIdentifier("signin.button")
                    .padding(.horizontal, 24)
                    if usesSystemSheet {
                        // Gates older than the native handoff only work in the web view.
                        Button("Use the in-app sign-in") { cloud.error = nil; showWeb = true }
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                            .accessibilityIdentifier("signin.webview")
                    }
                    Text(isLocal && !usesSystemSheet ? "Signs in to the server on this network."
                                                     : "Signs in with GitHub, in a secure system sheet.")
                        .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                    Button("Change server") { cloud.error = nil; Config.setServer(nil) }
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                        .accessibilityIdentifier("signin.changeServer")
                        .padding(.bottom, 24)
                }
                .foregroundStyle(Theme.ink)
            }
        }
        // A re-sign-in is usually silent: Safari (or the web view) still has the IdP session.
        .onAppear { if reason != nil, !server.isEmpty { start() } }
    }

    /// The connect step: the iPhone's own screen. The Mac shows its own in MacWelcomeView.
    @ViewBuilder private var connectStep: some View {
        #if os(iOS)
        ServerConnectView()
        #else
        EmptyView()
        #endif
    }

    private func start() {
        cloud.error = nil
        guard usesSystemSheet else { showWeb = true; return }
        cloud.start(webAuth: webAuth, auth: store.auth)
    }
}

struct SignInWebView: UIViewRepresentable {
    @Binding var loading: Bool
    var url: URL = Config.baseURL
    var onPage: () async -> Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        let web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.load(URLRequest(url: url))
        return web
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let parent: SignInWebView
        init(_ p: SignInWebView) { parent = p }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            parent.loading = true
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.loading = false
            // Only the harness host counts: the Access login pages live elsewhere.
            guard webView.url?.host() == Config.baseURL.host() else { return }
            Task { @MainActor in
                // HttpOnly cookies can land a moment after didFinish.
                for _ in 0..<5 {
                    if await parent.onPage() { return }
                    try? await Task.sleep(for: .milliseconds(400))
                }
            }
        }
    }
}
