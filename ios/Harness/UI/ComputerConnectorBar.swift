#if os(iOS)
import AuthenticationServices
import SwiftUI

/// "Use it in chats" on the Computer screen, as the web's computer page: the
/// Computer connector (MCP, `mcpUrl` of `api/computer/enabled`) added to the
/// person's connectors and signed in from here, in the system sign-in sheet.
/// Nothing shows once it is ready, when the server offers no connector, or when
/// the person turned the connector off on purpose.
struct ComputerConnectorBar: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var mcpURL: String?
    @State private var phase: Phase?
    @State private var note: String?
    @State private var busy = false

    enum Phase: Equatable {
        /// No connector of the person's points at the Computer server.
        case missing
        /// Added, waiting for its sign-in (or not ready yet).
        case signIn(Connector)
        case ready
        /// Turned off on purpose: the bar stays away.
        case off
    }

    private var shown: Bool {
        guard mcpURL != nil, let phase else { return false }
        switch phase {
        case .missing, .signIn: return true
        case .ready, .off: return false
        }
    }

    var body: some View {
        Group {
            if shown {
                HStack(spacing: Space.s) {
                    Image(systemName: "powerplug").foregroundStyle(Theme.secondary).accessibilityHidden(true)
                    Text(note ?? "Chats can use these desktops too, once the Computer connector is signed in.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(phase == .missing ? "Use it in chats" : "Sign in") { Task { await go() } }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 30, fill: false))
                        .disabled(busy || !FeatureAvailability.shared.offers(.connectors))
                        .accessibilityIdentifier("computer.connector")
                }
                .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            }
        }
        .task { await load() }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { mcpURL = "https://computer.example.com/mcp"; phase = .missing; return }
        #endif
        guard FeatureAvailability.shared.offers(.connectors) else { phase = nil; return }
        do {
            let enabled = try await store.rpc.http("GET", "api/computer/enabled")
            mcpURL = enabled["mcpUrl"]?.string.flatMap { $0.hasPrefix("https://") ? $0 : nil }
            guard let mcpURL else { phase = nil; return }
            let found = try await ConnectorAPI.list(store.rpc).filter {
                $0.url == mcpURL || $0.name.caseInsensitiveCompare("computer") == .orderedSame
            }
            guard let c = found.first(where: \.enabled) ?? found.first else { phase = .missing; return }
            if !c.enabled { phase = .off }
            else if c.state == "ready" { phase = .ready }
            else { phase = .signIn(c) }
        } catch {
            FeatureAvailability.shared.note(error, for: .connectors)
            phase = nil
        }
    }

    private func go() async {
        busy = true
        defer { busy = false }
        #if DEBUG
        if Demo.isOn { note = "Finish the sign-in in the sheet."; return }
        #endif
        guard let mcpURL else { return }
        do {
            let connector: Connector
            if case .signIn(let c) = phase {
                connector = c
            } else {
                let body: JSONValue = ["name": "computer", "title": "Computer", "transport": "streamable-http",
                                       "url": .string(mcpURL), "auth": "oauth"]
                let v = try await store.rpc.http("POST", "\(ConnectorAPI.base)/connectors", json: body)
                guard let c = Connector(v["connector"] ?? .null) else {
                    note = "The Computer connector could not be added."
                    await load()
                    return
                }
                connector = c
            }
            note = await ConnectorAPI.signIn(connector, rpc: store.rpc, webAuth: webAuth)
        } catch {
            note = error.localizedDescription
        }
        await load()
        // The host may take a moment to connect once signed in: ask again.
        if phase != .ready, note == nil {
            try? await Task.sleep(for: .seconds(5))
            await load()
        }
    }
}
#endif
