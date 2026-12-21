import AppKit
// With SwiftUI, brings in the `webAuthenticationSession` environment value.
import AuthenticationServices
import SwiftUI

/// The Mac's welcome window until the harness is signed in: the brand on the
/// left, the harness and one native Sign in button on the right.
struct MacWelcomeView: View {
    var reason: HarnessError?
    @Environment(Connection.self) private var connection
    @Environment(HarnessStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var cloud = CloudSignIn()
    @State private var showWeb = false
    @State private var webLoading = true
    /// Empty on a fresh install: the window asks for the server first.
    @AppStorage(Config.serverKey) private var server = ""
    @State private var connect = ServerConnect()

    var body: some View {
        HStack(alignment: .center, spacing: 56) {
            brand.frame(width: 260)
            Group { if server.isEmpty { connectStep } else { chooser } }.frame(maxWidth: .infinity)
        }
        .frame(maxWidth: 760)
        .padding(.horizontal, 48).padding(.vertical, 40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg.ignoresSafeArea())
        .foregroundStyle(Theme.ink)
        .overlay(alignment: .bottomLeading) {
            Text(Self.version).font(.system(size: 11)).foregroundStyle(Theme.tertiary).padding(Space.xl)
        }
        .background(WindowChrome(transparentTitlebar: true))
        .sheet(isPresented: $showWeb) { webSheet }
    }

    // MARK: Left: the brand

    /// The wordmark (it carries the V) and the tagline, centered against the chooser.
    private var brand: some View {
        VStack(alignment: .leading, spacing: Space.l) {
            // The wordmark, about 220 pt wide.
            Image("VertexWordmark").resizable().aspectRatio(1028.0 / 248.0, contentMode: .fit)
                .frame(width: 355 * 0.62, alignment: .leading)
                .accessibilityLabel("Vertex")
            Text("Your agent on your own server, running on this Mac when you want.")
                .font(.system(size: 15)).foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    static var version: String {
        let i = Bundle.main.infoDictionary
        let v = i?["CFBundleShortVersionString"] as? String ?? "1.0"
        let b = i?["CFBundleVersion"] as? String
        return b.map { "Version \(v) (\($0))" } ?? "Version \(v)"
    }

    // MARK: Right, first: which server

    private var connectStep: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            Text("Connect to your Vertex server").font(.system(size: 17, weight: .semibold))
            Text("The address your admin gave you, or the one you chose when installing the server.")
                .font(.system(size: 12)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("vertex.example.com", text: $connect.address)
                .textFieldStyle(.roundedBorder).controlSize(.large)
                .onSubmit { Task { await connect.connect() } }
                .accessibilityIdentifier("server.address")
            HStack(spacing: Space.m) {
                Button { Task { await connect.connect() } } label: { Text("Continue").frame(minWidth: 72) }
                    .buttonStyle(.borderedProminent).controlSize(.large)
                    .keyboardShortcut(.defaultAction)
                    .disabled(connect.checking || connect.address.trimmingCharacters(in: .whitespaces).isEmpty)
                if connect.checking { ProgressView().controlSize(.small) }
            }
            if let e = connect.error { errorText(e) }
            if let info = connect.notReady {
                Text("\(info.host) is a Vertex server, but its GitHub sign-in isn't set up yet. An admin opens https://\(info.host) in a browser and presses Set up GitHub sign-in.")
                    .font(.system(size: 12)).foregroundStyle(Theme.warnText).fixedSize(horizontal: false, vertical: true)
                Button("Use it anyway") { connect.useAnyway() }.buttonStyle(.borderless).font(.system(size: 12))
            }
            Text("You'll sign in with GitHub next.").font(.system(size: 12)).foregroundStyle(Theme.tertiary)
        }
    }

    // MARK: Right: the harness and Sign in

    private var chooser: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            Text("Sign in to Vertex").font(.system(size: 17, weight: .semibold))
            if let from = store.auth.movedFrom {
                Text("Your server moved from \(from). Sign in at its new address.").font(.system(size: 12)).foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let r = reason?.errorDescription {
                Text("\(r) Sign in to continue.").font(.system(size: 12)).foregroundStyle(Theme.secondary)
            }
            HStack(spacing: Space.m) {
                Image(systemName: "cloud").font(.system(size: 18)).frame(width: 28, height: 24).foregroundStyle(Theme.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(Config.baseURL.host() ?? "").font(.system(size: 13, weight: .semibold))
                    Text("Signs in with GitHub.").font(.system(size: 12)).foregroundStyle(Theme.tertiary)
                }
            }
            .padding(.bottom, Space.s)
            cloudActions
        }
        // A server that moved: show its new address before the person signs in.
        .task(id: reason) { await store.auth.followMove() }
    }

    @ViewBuilder private var cloudActions: some View {
        HStack(spacing: Space.m) {
            Button { cloud.start(webAuth: webAuth, auth: store.auth) } label: {
                Text("Sign in").frame(minWidth: 72)
            }
            .buttonStyle(.borderedProminent).controlSize(.large)
            .keyboardShortcut(.defaultAction)
            .disabled(cloud.signingIn || store.auth.state == .checking)
            if cloud.signingIn || store.auth.state == .checking { ProgressView().controlSize(.small) }
        }
        HStack(spacing: Space.l) {
            Button("Use the in-app sign-in") { cloud.error = nil; showWeb = true }
            Button("Change server") { cloud.error = nil; Config.setServer(nil) }
                .accessibilityIdentifier("signin.changeServer")
        }
        .buttonStyle(.borderless).font(.system(size: 12)).foregroundStyle(Theme.secondary)
        if let e = cloud.error { errorText(e) }
    }

    private func errorText(_ e: String) -> some View {
        Text(e).font(.system(size: 12)).foregroundStyle(Theme.danger)
            .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    }

    // MARK: In-app sign-in

    private var webSheet: some View {
        VStack(spacing: 0) {
            HStack {
                Text(Config.baseURL.host() ?? "").font(.system(size: 13, weight: .semibold))
                Spacer()
                if webLoading { ProgressView().controlSize(.small) }
                Button("Cancel") { showWeb = false }.keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, Space.l).frame(height: 44)
            Divider()
            SignInWebView(loading: $webLoading) { await store.auth.captureFromWebView() }
        }
        .frame(width: 720, height: 640)
        .onChange(of: store.auth.state) { _, s in if s == .signedIn { showWeb = false } }
    }
}

struct WindowChrome: NSViewRepresentable {
    var transparentTitlebar: Bool

    func makeNSView(context: Context) -> NSView { Probe() }
    func updateNSView(_ view: NSView, context: Context) {
        (view as? Probe)?.apply = { w in
            w.titleVisibility = .hidden
            w.titlebarAppearsTransparent = transparentTitlebar
            if transparentTitlebar { w.styleMask.insert(.fullSizeContentView) } else { w.styleMask.remove(.fullSizeContentView) }
        }
        if let w = view.window { (view as? Probe)?.apply?(w) }
    }

    final class Probe: NSView {
        var apply: ((NSWindow) -> Void)?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let window { apply?(window) }
        }
    }
}
