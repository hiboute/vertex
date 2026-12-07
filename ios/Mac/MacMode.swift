import SwiftUI

/// The Chat / Code switch at the top of the Mac sidebar, as the web's
/// (plugins/chat/chat-mode) and the Claude desktop app's:
///
///  Chat  the sidebar lists chats only (sessions of the `chat` preset), New chat
///        starts one, a chat's composer says "Ask anything" and has no
///        workspace, mode or permission pickers.
///  Code  the sidebar is the usual session tree, without the chats.
///
/// The choice is kept on this Mac; opening a session moves the switch to its mode.
enum MacMode: String {
    case chat, code

    // Not "mac.mode": that key held the removed Cloud/Local choice and is cleared at launch (MacSettings.retired).
    static let key = "mac.sessionMode"

    init(_ kind: SessionKind) { self = kind == .chat ? .chat : .code }

    var newTitle: String { self == .chat ? "New chat" : "New session" }
    var icon: String { self == .chat ? "bubble.left" : "chevron.left.forwardslash.chevron.right" }
    var title: String { self == .chat ? "Chat" : "Code" }
    var hint: String {
        self == .chat ? "Chat: just talk with the model, no repository, files or shell"
                      : "Code: sessions in your workspaces, with the coding tools"
    }
}

/// Whether this harness offers Chat mode: `GET /api/chat-mode/space` answers
/// 404 without the chat plugin and 403 when an admin turned Chat mode off.
/// Unknown (a network error) counts as offered, as the web shows the switcher
/// unless the gate says otherwise.
@MainActor @Observable
final class ChatModeAvailability {
    static let shared = ChatModeAvailability()
    private(set) var offered = true
    private var checkedBase: URL?

    func check(_ store: HarnessStore) async {
        #if DEBUG
        if Demo.isOn { offered = true; return }
        #endif
        guard checkedBase != Config.baseURL else { return }
        do {
            _ = try await store.rpc.http("GET", "api/chat-mode/space", headers: ["x-harness": "1"])
            offered = true
            checkedBase = Config.baseURL
        } catch HarnessError.remote(let code, _) where code == "http-404" || code == "http-403" {
            offered = false
            checkedBase = Config.baseURL
        } catch {
            // Offline or a transient error: keep the switcher, try again next time.
        }
    }
}

/// Two icons in a soft track, the picked one raised: the web's `.cm-modes`.
struct MacModeSwitch: View {
    @Binding var mode: MacMode
    var picked: (MacMode) -> Void = { _ in }

    var body: some View {
        HStack(spacing: 2) {
            button(.chat)
            button(.code)
        }
        .padding(2)
        .background(Theme.selected.opacity(0.7), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Mode")
        .accessibilityIdentifier("sidebar.mode")
    }

    private func button(_ m: MacMode) -> some View {
        Button {
            guard mode != m else { return }
            withAnimation(Motion.standard) { mode = m }
            picked(m)
        } label: {
            Image(systemName: m.icon).font(.system(size: 12, weight: .medium))
                .frame(width: 30, height: 24)
                .foregroundStyle(mode == m ? Theme.ink : Theme.secondary)
                .background(mode == m ? Theme.bg : .clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                .shadow(color: .black.opacity(mode == m ? 0.14 : 0), radius: 1, y: 1)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(m.hint)
        .accessibilityLabel(m.title)
        .accessibilityAddTraits(mode == m ? [.isSelected, .isButton] : .isButton)
        .accessibilityIdentifier("sidebar.mode.\(m.rawValue)")
    }
}

extension HarnessStore {
    /// The sidebar's chats: `chat` preset sessions, newest first, no blanks,
    /// subagents or archived ones.
    func chatSessions(matching query: String = "") -> [SessionSummary] {
        sessions.values
            .filter { kind(of: $0) == .chat && !$0.blank && !$0.isChild && !archived.contains($0.id) }
            .filter { query.isEmpty || $0.displayTitle.localizedCaseInsensitiveContains(query) }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }
}
