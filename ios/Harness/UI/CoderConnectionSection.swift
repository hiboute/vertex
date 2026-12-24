#if os(iOS)
import SwiftUI

/// The coder-devbox plugin's connection, at the top of its page (web: the plugin's
/// Settings section, `plugins.bundle.config`): whether Coder takes the token set in
/// its settings (`api/coder-devbox/status`), a Check connection button, the link
/// to create a token, and, once connected, the dev box's template. The address,
/// token and limit themselves are edited in the plugin's settings form below.
struct CoderConnectionSection: View {
    /// Coder-devbox's package (`@local/coder-devbox`).
    static func handles(_ bundle: PluginBundle) -> Bool { bundle.name.hasSuffix("/coder-devbox") || bundle.name == "coder-devbox" }

    @Environment(HarnessStore.self) private var store
    @State private var status: Status?
    @State private var checking = true

    /// `{url, tokenSet, maxSandboxes, account?, error?}`; nil where the route does not answer.
    struct Status: Equatable {
        var url: String
        var tokenSet: Bool
        var account: String?
        var error: String?

        init(_ v: JSONValue) {
            url = v["url"]?.string ?? ""
            tokenSet = v["tokenSet"]?.bool ?? false
            account = v["account"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            error = v["error"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        }

        init(url: String, tokenSet: Bool, account: String?, error: String?) {
            self.url = url
            self.tokenSet = tokenSet
            self.account = account
            self.error = error
        }

        /// Coder's page for personal tokens, for an address like https://coder.example.com.
        var tokensURL: URL? {
            var address = url.trimmingCharacters(in: .whitespaces)
            while address.hasSuffix("/") { address.removeLast() }
            guard address.range(of: #"^https?://[^\s/?#@]+(:\d+)?$"#, options: .regularExpression) != nil else { return nil }
            return URL(string: address + "/settings/tokens")
        }
    }

    var body: some View {
        Section {
            line
            Button { Task { await check() } } label: {
                Label("Check connection", systemImage: "arrow.clockwise")
            }
            .disabled(checking)
            .accessibilityIdentifier("plugins.coder.check")
            if let url = status?.tokensURL, status?.account == nil {
                Link(destination: url) { Label("Create a token in Coder", systemImage: "arrow.up.right.square") }
            }
            if status?.account != nil { CoderDevboxTemplatePicker() }
        } header: {
            Text("Connection")
        } footer: {
            Text("Set the Coder address and your own Coder token in Settings below. The token is saved in your dsh profile, for you only, and never shown again.")
        }
        .task { await check() }
    }

    @ViewBuilder private var line: some View {
        if checking {
            HStack(spacing: Space.s) { ProgressView(); Text("Checking…").foregroundStyle(Theme.secondary) }
        } else if let account = status?.account {
            Label { Text("Connected to Coder as **\(account)**.") } icon: { dot(Theme.success) }
                .accessibilityIdentifier("plugins.coder.status")
        } else if let error = status?.error {
            Label { Text(error).foregroundStyle(Theme.danger).textSelection(.enabled) } icon: { dot(Theme.danger) }
                .accessibilityIdentifier("plugins.coder.status")
        } else if status == nil {
            Label { Text("The plugin did not answer. Turn it on, then check again.").foregroundStyle(Theme.secondary) } icon: { dot(Theme.idle) }
                .accessibilityIdentifier("plugins.coder.status")
        } else {
            let what = (status?.url ?? "").isEmpty ? "enter the Coder address and your Coder token" : "paste your Coder token"
            Label { Text("Not set up yet: \(what), then Save. Until then the plugin does nothing.") } icon: { dot(Theme.warn) }
                .accessibilityIdentifier("plugins.coder.status")
        }
    }

    private func dot(_ color: Color) -> some View {
        Circle().fill(color).frame(width: 8, height: 8)
    }

    private func check() async {
        checking = true
        defer { checking = false }
        #if DEBUG
        if Demo.isOn {
            status = Status(url: "https://coder.example.com", tokenSet: true, account: "ada", error: nil)
            return
        }
        #endif
        status = (try? await store.rpc.http("GET", "api/coder-devbox/status")).map(Status.init)
    }
}
#endif
