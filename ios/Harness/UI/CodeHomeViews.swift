#if os(iOS)
import SwiftUI

/// The pieces of the Code screen laid out as the Claude app's Code tab: a large title, where
/// sessions run (one row with up/down chevrons), Pinned, Recent sessions (title, a grey status line,
/// a dot), and a composer at the bottom that starts a session. Used by the app's Code tab and a
/// project's Code tab.
enum CodeHome {
    /// The column the page keeps on an iPad, as the Claude app's (a phone is narrower).
    static let columnWidth: CGFloat = 720

    /// The large title under the header.
    static func title(_ text: String) -> some View {
        Text(text).font(Typo.xl).foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Space.xl).padding(.top, Space.s).padding(.bottom, Space.xs)
            .accessibilityAddTraits(.isHeader)
            .codeRow()
    }

    /// A section's grey label: Environment, Pinned, Recent sessions.
    static func label(_ text: String) -> some View {
        Text(text).font(Typo.callout).foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Space.xl).padding(.top, Space.xl).padding(.bottom, Space.s)
            .accessibilityAddTraits(.isHeader)
            .codeRow()
    }

    /// Pinned with nothing pinned: the Claude app's grey card.
    static func pinnedEmpty(_ text: String = "Pin sessions you use often. They'll show here.") -> some View {
        Text(text).font(Typo.callout).foregroundStyle(Theme.secondary).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.vertical, Space.xxl + Space.s).padding(.horizontal, Space.xl)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .padding(.horizontal, Space.xl)
            .accessibilityIdentifier("code.pinnedEmpty")
            .codeRow()
    }
}

extension View {
    /// A List row of the Code screen: no insets, separator or background of its own.
    func codeRow() -> some View {
        listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
}

/// Where new sessions run, as the Claude app's Devices row: an icon (a Mac carries a green dot
/// while it is online), the name, an optional grey line, and up/down chevrons. The row is the
/// label of a menu the caller fills.
struct CodePlaceLabel: View {
    var icon: String
    var title: String
    var subtitle: String? = nil
    /// nil: not a Mac (no dot); true: online (green); false: offline (grey).
    var online: Bool? = nil
    var trailing = "chevron.up.chevron.down"

    var body: some View {
        HStack(spacing: Space.l) {
            Image(systemName: icon).font(.scaled(size: 20)).foregroundStyle(Theme.secondary)
                .frame(width: 28, height: 28)
                .overlay(alignment: .topTrailing) {
                    if let online {
                        Circle().fill(online ? Theme.success : Theme.idle)
                            .frame(width: 8, height: 8)
                            .overlay(Circle().stroke(Theme.bg, lineWidth: 1.5))
                            .offset(x: 3, y: -1)
                    }
                }
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Typo.body).foregroundStyle(Theme.ink).lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            Spacer(minLength: Space.s)
            Image(systemName: trailing).font(.scaled(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, Space.xl).padding(.vertical, Space.m)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(online == false ? "Offline" : "")
    }
}

/// The dot at the end of a session row, as the Claude app's: filled for a session that waits on
/// the person or has news, a spinner while it works, hollow when idle.
enum CodeRowMark: Equatable {
    case attention, running, failed, idle, done

    @ViewBuilder var view: some View {
        switch self {
        case .attention: Circle().fill(Theme.brand).frame(width: 9, height: 9)
        case .running: RingSpinner(size: 13, color: Theme.brand)
        case .failed: Circle().fill(Theme.danger).frame(width: 9, height: 9)
        case .idle: Circle().stroke(Theme.tertiary, lineWidth: 1.5).frame(width: 10, height: 10)
        case .done: Image(systemName: "checkmark").font(.scaled(size: 11, weight: .semibold)).foregroundStyle(Theme.tertiary)
        }
    }

    var spoken: String {
        switch self {
        case .attention: "Needs you"
        case .running: "Working"
        case .failed: "Failed"
        case .idle: "Idle"
        case .done: "Done"
        }
    }
}

/// A session in Pinned or Recent sessions: its title, a grey line (state · where · when), the dot.
struct CodeSessionLine: View {
    var title: String
    var subtitle: String
    var mark: CodeRowMark
    /// A small leading glyph (the project chat's bubbles); nil for a session.
    var leading: String? = nil
    var indent: CGFloat = 0

    var body: some View {
        HStack(spacing: Space.m) {
            if let leading {
                Image(systemName: leading).font(.scaled(size: 15)).foregroundStyle(Theme.tertiary).frame(width: 20)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Typo.body).foregroundStyle(Theme.ink).lineLimit(1)
                if !subtitle.isEmpty {
                    Text(subtitle).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            Spacer(minLength: Space.m)
            mark.view.frame(width: 20)
        }
        .padding(.leading, Space.xl + indent).padding(.trailing, Space.l).padding(.vertical, Space.m)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(mark.spoken)
    }
}

/// The composer pinned at the bottom of the Code screen: type a task and send to start a coding
/// session where the row above says; the + menu also offers the full new session screen.
struct CodeStartBar: View {
    @Binding var text: String
    @Binding var attachments: [SessionController.Attachment]
    var placeholder = "Start a coding session"
    var enabled = true
    /// Send: start now. `false`: open the new session screen with the draft (more options).
    var start: (_ now: Bool) -> Void

    var body: some View {
        Composer(text: $text, attachments: $attachments,
                 placeholder: placeholder, running: false, permission: nil,
                 onCommand: { action in
                     // Model and permissions live on the new session screen: open it with the draft.
                     if action == .model || action == .permission { start(false) }
                 },
                 onSend: { _ in start(true) }, onStop: {})
            .disabled(!enabled)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("code.startBar")
    }
}
#endif
