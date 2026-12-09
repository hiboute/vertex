import SwiftUI

/// The connect step a fresh install starts on: the person types their Vertex
/// server's address, the app checks it (`ServerProbe`) and keeps it. Sign-in
/// (GitHub) comes next, on the same server. Nothing about the server is built
/// into the app: models, plugins and settings all come from it afterwards.
@MainActor
@Observable
final class ServerConnect {
    var address = ""
    private(set) var checking = false
    private(set) var error: String?
    /// An answer from a server whose GitHub sign-in is not set up yet.
    private(set) var notReady: ServerInfo?

    init() { address = Config.server?.host() ?? "" }

    func connect() async {
        error = nil
        notReady = nil
        checking = true
        defer { checking = false }
        do {
            let info = try await ServerProbe.check(address)
            if !info.signInReady { notReady = info; return }
            Config.setServer(info.url)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Keep a server whose sign-in an admin is about to set up.
    func useAnyway() {
        guard let info = notReady else { return }
        Config.setServer(info.url)
        notReady = nil
    }
}

#if os(iOS)
struct ServerConnectView: View {
    @State private var model = ServerConnect()
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            HarnessWordmark(size: 34, builtIn: true)
            Text("Connect to your Vertex server.")
                .font(Typo.body).foregroundStyle(Theme.secondary).multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            Spacer()
            VStack(alignment: .leading, spacing: 6) {
                Text("Server address").font(Typo.footnoteStrong).foregroundStyle(Theme.secondary)
                TextField("vertex.example.com", text: $model.address)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textContentType(.URL)
                    .submitLabel(.go)
                    .focused($focused)
                    .onSubmit { Task { await model.connect() } }
                    .font(.scaled(size: 15))
                    .padding(.horizontal, 14).frame(minHeight: 48)
                    .dsField()
                    .accessibilityIdentifier("server.address")
                Text("The address your admin gave you, or the one you chose when installing the server.")
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, 24)
            if let e = model.error {
                Text(e).font(Typo.footnote).foregroundStyle(Theme.danger)
                    .multilineTextAlignment(.center).padding(.horizontal, 32)
                    .accessibilityIdentifier("server.error")
            }
            if let info = model.notReady {
                VStack(spacing: 8) {
                    Text("\(info.host) is a Vertex server, but its GitHub sign-in isn't set up yet. An admin opens https://\(info.host) in a browser and presses Set up GitHub sign-in.")
                        .font(Typo.footnote).foregroundStyle(Theme.warnText).multilineTextAlignment(.center)
                    Button("Use it anyway") { model.useAnyway() }.font(Typo.footnote)
                }
                .padding(.horizontal, 32)
            }
            Button { Task { await model.connect() } } label: {
                if model.checking { ProgressView().tint(Theme.onAccent) } else { Text("Continue") }
            }
            .buttonStyle(.ds(.primary))
            .disabled(model.checking || model.address.trimmingCharacters(in: .whitespaces).isEmpty)
            .accessibilityIdentifier("server.continue")
            .padding(.horizontal, 24)
            Text("You'll sign in with GitHub next.")
                .font(Typo.footnote).foregroundStyle(Theme.tertiary)
                .padding(.bottom, 24)
        }
        .foregroundStyle(Theme.ink)
        .onAppear { focused = model.address.isEmpty }
    }
}
#endif
