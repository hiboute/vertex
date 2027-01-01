import SwiftUI

/// The voice bar that stands in for the message box while they talk, as the web's and the
/// Claude app's: add, mute, the sound, what is heard, the keyboard, and the end.
struct TalkBar: View {
    @Environment(HarnessStore.self) private var store
    private var talk: Talk { store.talk }

    var body: some View {
        HStack(spacing: Space.s) {
            if talk.progress.phase == .ended {
                Text(talk.progress.error).font(Typo.footnote).foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, Space.s)
                    .accessibilityIdentifier("talk.error")
                round("arrow.clockwise", "Try again") {
                    if let p = talk.projectId, let s = talk.sessionId { talk.start(projectId: p, sessionId: s, auth: store.auth) }
                }
                end("Close")
            } else {
                plusMenu
                round(talk.muted ? "mic.slash.fill" : "mic", talk.muted ? "Unmute" : "Mute", on: talk.muted) { Haptics.tap(); talk.toggleMute() }
                    .accessibilityIdentifier("talk.mute")
                TalkWave(talk: talk)
                    .frame(minWidth: 36, maxWidth: .infinity)
                    .frame(height: 30)
                    .contentShape(Rectangle())
                    .onTapGesture { talk.interrupt() }
                    .accessibilityHidden(true)
                label
                round("keyboard", "Type instead") { withAnimation(Motion.standard) { talk.typing = true } }
                    .accessibilityIdentifier("talk.type")
                end("End the conversation")
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink)
        .padding((Size.composerHeight - Size.composerButton) / 2)
        .frame(minHeight: Size.composerHeight)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Size.composerHeight / 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Size.composerHeight / 2, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.08), radius: 14, y: 4)
        #if os(macOS)
        .frame(maxWidth: MacLayout.column)
        .padding(.horizontal, Space.xl)
        .padding(.bottom, Space.l)
        .frame(maxWidth: .infinity)
        #else
        .padding(.horizontal, Space.l)
        .padding(.bottom, Space.s)
        #endif
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Voice conversation")
        .accessibilityIdentifier("talk.bar")
    }

    @ViewBuilder private var label: some View {
        let p = talk.progress
        // The newest words stay in view: the start is cut.
        Text(p.showsWords ? p.words : p.label(muted: talk.muted))
            .font(Typo.footnote)
            .foregroundStyle(p.showsWords ? Theme.ink : Theme.secondary)
            .lineLimit(1).truncationMode(.head)
            .layoutPriority(1)
            .accessibilityIdentifier("talk.state")
    }

    private var plusMenu: some View {
        Menu {
            Button("Type or add a file", systemImage: "paperclip") { talk.typing = true }
            if talk.voices.count > 1 {
                Picker("Voice", selection: Binding(get: { talk.voice }, set: { talk.choose($0, store.rpc) })) {
                    ForEach(talk.voices) { v in Text(v.language.isEmpty ? v.name : "\(v.name) (\(v.language))").tag(v.id) }
                }
                .pickerStyle(.menu)
            }
        } label: { face("plus") }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .fixedSize()
        .accessibilityLabel("Add, or choose the voice")
        .accessibilityIdentifier("talk.plus")
        .task { await talk.refreshVoices(store.rpc) }
    }

    private func face(_ icon: String, on: Bool = false) -> some View {
        Image(systemName: icon).font(.scaled(size: Size.iconGlyph, weight: .regular))
            .foregroundStyle(on ? Theme.danger : Theme.ink)
            .frame(width: Size.composerButton, height: Size.composerButton)
            .background(on ? Theme.danger.opacity(0.14) : Theme.sunken, in: Circle())
            .contentShape(Circle())
    }

    private func round(_ icon: String, _ name: String, on: Bool = false, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { face(icon, on: on) }
            .help(name)
            .accessibilityLabel(name)
    }

    private func end(_ name: String) -> some View {
        Button { Haptics.stop(); withAnimation(Motion.standard) { talk.close() } } label: {
            Image(systemName: "xmark").font(.scaled(size: Size.iconGlyph, weight: .semibold))
                .foregroundStyle(Theme.onAccent)
                .frame(width: Size.composerButton, height: Size.composerButton)
                .background(Theme.accent, in: Circle())
                .contentShape(Circle())
        }
        .help(name)
        .accessibilityLabel(name)
        .accessibilityIdentifier("talk.end")
    }
}

/// The last seconds of sound as bars: the person's voice, or the answer's.
struct TalkWave: View {
    var talk: Talk
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var history = History()

    private final class History {
        var bars: [Double] = []
        var last = Date.distantPast
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: still ? 0.25 : 0.055)) { time in
            Canvas { g, size in
                let count = max(1, Int(size.width / 6))
                if history.last != time.date {
                    history.last = time.date
                    history.bars.append(Self.height(talk.level))
                    if history.bars.count > count { history.bars.removeFirst(history.bars.count - count) }
                }
                for i in 0..<count {
                    let at = history.bars.count - count + i
                    let level = at >= 0 ? history.bars[at] : 0
                    let h = max(3, level * size.height)
                    let bar = Path(roundedRect: CGRect(x: CGFloat(i) * 6, y: (size.height - h) / 2, width: 3, height: h), cornerRadius: 1.5)
                    g.fill(bar, with: .color(Theme.brand.opacity(level > 0.03 ? 1 : 0.35)))
                }
            }
        }
    }

    /// Quiet speech shows too: the ear is not linear.
    static func height(_ level: Double) -> Double { min(1, pow(max(0, level) * 5, 0.7)) }
}

/// Starts the conversation (the message box of a project chat), or goes back to its bar.
struct TalkButton: View {
    var live: Bool
    var size: CGFloat = Size.composerButton
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "waveform").font(.scaled(size: size * 0.45, weight: .semibold))
                .foregroundStyle(live ? Color.white : Theme.onAccent)
                .frame(width: size, height: size)
                .background(live ? Theme.brand : Theme.accent, in: Circle())
                .contentShape(Circle())
        }
        .help(live ? "Back to the voice conversation" : "Talk with the project")
        .accessibilityLabel(live ? "Back to the voice conversation" : "Talk with the project")
        .accessibilityIdentifier("composer.voice")
    }
}

/// Everywhere else while they talk: the way back, and the end.
struct TalkPill: View {
    @Environment(HarnessStore.self) private var store
    private var talk: Talk { store.talk }

    var body: some View {
        Group {
            if talk.showsPill, let sid = talk.sessionId {
                HStack(spacing: Space.s) {
                    Button { talk.typing = false; store.open(sid) } label: {
                        Label("Voice conversation", systemImage: "waveform").font(Typo.footnoteStrong)
                            .foregroundStyle(Theme.ink)
                            .contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("talk.back")
                    Button("End") { talk.close() }
                        .font(Typo.footnoteStrong).foregroundStyle(Theme.danger)
                        .accessibilityIdentifier("talk.pill.end")
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Theme.surface, in: Capsule())
                .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                .shadow(color: .black.opacity(0.06), radius: 8, y: 2)
                .padding(.top, 4)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(Motion.standard, value: talk.showsPill)
    }
}

/// Tells talk mode which chat is on screen, and asks a project chat's server whether it has a voice.
struct TalkPresence: ViewModifier {
    @Environment(HarnessStore.self) private var store
    var sessionId: String
    var coordinator: Bool

    func body(content: Content) -> some View {
        content
            .onAppear { store.talk.appeared(sessionId) }
            .onChange(of: sessionId) { old, new in store.talk.disappeared(old); store.talk.appeared(new) }
            .onDisappear { store.talk.disappeared(sessionId) }
            .task(id: coordinator) { if coordinator { await store.talk.refresh(store.rpc) } }
    }
}
