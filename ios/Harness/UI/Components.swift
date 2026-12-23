import SwiftUI

// The shared pieces of the dsh design system. Screens build from these
// instead of setting colors, radii and fonts one view at a time.

// MARK: Surfaces

extension Theme {
    /// Grouped lists and forms: the page behind the cards.
    #if os(macOS)
    /// On the Mac, pages sit on the window colour; grouped forms draw their own boxes.
    static let groupedBg = bg
    #else
    static let groupedBg = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: Palette.n950) : UIColor(hex: Palette.n60) })
    #endif
    /// A card on a grouped page: alias-bg-layer-1, like the web settings cards.
    static let card = surface
}

extension View {
    /// A card: layer-1 fill, the 0.5 pt elevation stroke and dsh's soft shadow.
    func dsCard(radius: CGFloat = Radius.lg, stroke: Color = Theme.hairline) -> some View {
        background(Theme.surface, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).stroke(stroke, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.04), radius: 8, y: 3)
    }

    /// A filled field or select: specific-selector fill, medium radius.
    func dsField(radius: CGFloat = Radius.md) -> some View {
        background(Theme.sunken, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }

    /// A grouped List or Form on the dsh page color, with card rows.
    func dsGroupedList() -> some View {
        #if os(macOS)
        // Mac: a grouped Form (labels left, controls right) on the page colour.
        environment(\.defaultMinListRowHeight, Size.listRowHeight)
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .buttonStyle(.borderless)
        #else
        environment(\.defaultMinListRowHeight, Size.listRowHeight)
            .scrollContentBackground(.hidden)
            .background(Theme.groupedBg.ignoresSafeArea())
            .toolbarBackground(Theme.groupedBg, for: .navigationBar)
        #endif
    }

    /// Rows inside a grouped list: apply to a Group around the list content.
    func dsRows() -> some View {
        listRowBackground(Theme.card).listRowSeparatorTint(Theme.hairline)
    }
}

/// Sheets: a visible grabber and the large rounded top corners of the panel radius.
extension View {
    func dsSheet() -> some View {
        #if os(macOS)
        frame(minWidth: 600, minHeight: 440)
            .textFieldStyle(.roundedBorder)
            .formStyle(.grouped)
            .toggleStyle(.switch)
            .tint(Theme.accent)
        #else
        presentationDragIndicator(.visible).presentationCornerRadius(Radius.panel)
            // Sheets do not inherit the root's switch style; without it the
            // dark switch is white on near-white.
            .toggleStyle(DSToggleStyle())
            .tint(Theme.accent)
        #endif
    }
}

/// iPadOS 26 windowed apps: the window's close/minimize controls sit in the
/// top leading corner, over whatever the app draws there. A control in that
/// corner moves out from under them (or, with `sizeToFit`, shrinks to clear
/// them); elsewhere, or full screen, nothing moves.
extension View {
    @ViewBuilder func clearsWindowControls(sizeToFit: Bool = false) -> some View {
        #if os(iOS)
        if #available(iOS 26.0, *) { containerCornerOffset(.leading, sizeToFit: sizeToFit) } else { self }
        #else
        self  // The Mac header leaves room for the traffic lights itself.
        #endif
    }
}

// MARK: Buttons

/// dsh buttons: primary is solid ink, secondary is the soft fill, outline is
/// the "New Session" style, info is DeepSeek blue, danger is red.
struct DSButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, outline, info, danger }
    var kind: Kind = .primary
    var height: CGFloat = Size.buttonHeight
    var fill = true
    #if os(macOS)
    @Environment(\.isEnabled) private var enabled
    #endif

    func makeBody(configuration: Configuration) -> some View {
        #if os(macOS)
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        configuration.label
            .font(.ui(size: kind == .primary ? 14 : 13))
            .lineLimit(1)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .foregroundStyle(kind == .primary && Theme.usesBrandGradient ? .white : foreground)
            .background {
                if kind == .primary { shape.fill(Theme.primaryFill) }
                else { shape.fill(kind == .outline ? Theme.buttonSurface : background) }
            }
            .overlay {
                if kind == .outline || kind == .secondary {
                    shape.strokeBorder(Theme.borderStrong)
                }
            }
            .contentShape(Rectangle())
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.75 : 1)
        #else
        configuration.label
            .font(Typo.bodyStrong)
            .lineLimit(1)
            .padding(.horizontal, Space.xl)
            .frame(maxWidth: fill ? .infinity : nil, minHeight: height)
            .foregroundStyle(foreground)
            .background(background, in: Capsule())
            .overlay {
                if kind == .outline { Capsule().stroke(Theme.hairline, lineWidth: 1) }
            }
            .opacity(configuration.isPressed ? 0.75 : 1)
            .animation(Motion.standard, value: configuration.isPressed)
        #endif
    }

    private var foreground: Color {
        switch kind {
        case .primary: Theme.onAccent
        case .secondary, .outline: Theme.ink
        case .info: .white
        case .danger: .white
        }
    }

    private var background: Color {
        switch kind {
        case .primary: Theme.accent
        case .secondary: Theme.sunken
        case .outline: Theme.surface
        case .info: Theme.brand
        case .danger: Theme.danger
        }
    }
}

extension ButtonStyle where Self == DSButtonStyle {
    static var dsPrimary: DSButtonStyle { DSButtonStyle(kind: .primary) }
    static var dsSecondary: DSButtonStyle { DSButtonStyle(kind: .secondary) }
    static var dsOutline: DSButtonStyle { DSButtonStyle(kind: .outline) }
    static func ds(_ kind: DSButtonStyle.Kind, height: CGFloat = Size.buttonHeight, fill: Bool = true) -> DSButtonStyle {
        DSButtonStyle(kind: kind, height: height, fill: fill)
    }
}

// MARK: Small parts

/// The blue "Experimental" style tag from the plugins page.
struct DSBadge: View {
    var text: String
    var tone: Tone = .info
    enum Tone { case info, warn, danger, neutral }

    var body: some View {
        Text(text).font(Typo.captionStrong)
            .padding(.horizontal, 6).padding(.vertical, 1.5)
            .foregroundStyle(fg)
            .background(bg, in: RoundedRectangle(cornerRadius: Radius.xs + 2, style: .continuous))
    }

    private var fg: Color {
        switch tone { case .info: Theme.brand; case .warn: Theme.warnText; case .danger: Theme.danger; case .neutral: Theme.secondary }
    }
    private var bg: Color {
        switch tone { case .info: Theme.accentTint; case .warn: Theme.warnTint; case .danger: Theme.dangerTint; case .neutral: Theme.sunken }
    }
}

/// The bordered chip with a status dot, as in "• exit code 2".
struct StatusChip: View {
    var text: String
    var color: Color

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 5, height: 5)
            Text(text)
        }
        .font(Typo.caption)
        .foregroundStyle(Theme.secondary)
        .padding(.horizontal, 7).padding(.vertical, 2)
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
    }
}

/// dsh's running indicator: a thin ring with a moving arc, used for sessions,
/// tools and subagents that are working.
struct RingSpinner: View {
    var size: CGFloat = 14
    var color: Color = Theme.secondary
    @State private var spin = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(color.opacity(0.25), lineWidth: 1.5)
            Circle().trim(from: 0, to: 0.28).stroke(color, style: .init(lineWidth: 1.5, lineCap: .round))
                .rotationEffect(.degrees(spin ? 360 : 0))
        }
        .frame(width: size, height: size)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) { spin = true }
        }
        .accessibilityLabel("Running")
    }
}

/// "Deep diving for 3m 12s": the blue working label with a soft shimmer.
struct WorkingLabel: View {
    var text: String
    var icon = "sparkle"
    @State private var phase: CGFloat = -1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon).font(.scaled(size: 12, weight: .semibold))
            Text(text)
        }
        .font(Typo.callout)
        .foregroundStyle(Theme.brand)
        .overlay {
            if !reduceMotion {
                GeometryReader { g in
                    LinearGradient(colors: [.clear, Theme.bg.opacity(0.55), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: g.size.width * 0.5)
                        .offset(x: phase * g.size.width)
                }
                .allowsHitTesting(false)
                .mask { HStack(spacing: 6) { Image(systemName: icon).font(.scaled(size: 12, weight: .semibold)); Text(text) }.font(Typo.callout) }
            }
        }
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { phase = 1.2 }
        }
    }
}

/// A grouped section header in the dsh style: medium weight, secondary ink, no caps.
struct SectionHeader: View {
    var title: String
    var body: some View {
        Text(title).font(Typo.footnoteStrong).foregroundStyle(Theme.tertiary)
            .textCase(nil)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The Vertex wordmark (mark and "vertex"): black on
/// light, its inverted version on dark. `size` is the cap height it lines up with.
struct HarnessWordmark: View {
    var size: CGFloat = 22
    /// Shrinks below `size` when the row is narrower (the Mac sidebar dragged
    /// thin) instead of pushing the row past its edge.
    var shrinks = false
    /// The built-in wordmark even with a server theme: the screens before sign-in.
    var builtIn = false
    var body: some View {
        // 1028x248 artwork: its width follows from the height.
        let w = size * 1.3 * 1028 / 248, h = size * 1.3
        if !builtIn, ServerTheme.shared.file?.logo != nil {
            // The server theme's logo and its tag, as tall as the wordmark; cut at
            // the row's edge when the Mac sidebar is dragged thin.
            ThemeLogo(height: h)
                .frame(minWidth: shrinks ? 0 : nil, alignment: .leading)
                .clipped()
        } else {
            Image("VertexWordmark").resizable().interpolation(.high).antialiased(true).aspectRatio(1028.0 / 248.0, contentMode: .fit)
                .frame(minWidth: shrinks ? 0 : w, maxWidth: w, minHeight: shrinks ? 0 : h, maxHeight: h, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Vertex")
        }
    }
}

// MARK: Switch

/// The native switch on dsh colors: ink when on in light mode, as on the web.
/// In dark mode the web track turns near-white, which hides iOS's white thumb,
/// so the switch uses DeepSeek blue there instead.
struct DSToggleStyle: ToggleStyle {
    /// Ink on light, inverted on dark (light track, dark knob): never the system green or a blue.
    static let on = Theme.accent

    func makeBody(configuration: Configuration) -> some View {
        DSSwitch(configuration: configuration)
    }
}

/// The switch drawn by hand, because the system switch keeps a white knob that
/// disappears on the inverted dark track. VoiceOver and UI tests still see a switch.
private struct DSSwitch: View {
    let configuration: ToggleStyleConfiguration
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        HStack(spacing: Space.m) {
            configuration.label
            Spacer(minLength: 0)
            ZStack(alignment: configuration.isOn ? .trailing : .leading) {
                #if os(macOS)
                Capsule().fill(configuration.isOn ? DSToggleStyle.on : Theme.ink.opacity(0.20))
                Circle().fill(configuration.isOn ? Theme.onAccent : Theme.ink.opacity(0.68))
                    .padding(2)
                #else
                Capsule().fill(configuration.isOn ? DSToggleStyle.on : Color(uiColor: .systemFill))
                Circle().fill(configuration.isOn ? Theme.onAccent : Color.white)
                    .padding(2)
                    .shadow(color: .black.opacity(0.15), radius: 2, y: 1)
                #endif
            }
            #if os(macOS)
            .frame(width: 36, height: 20)
            #else
            .frame(width: 51, height: 31)
            #endif
            .opacity(enabled ? 1 : 0.45)
            .animation(Motion.standard, value: configuration.isOn)
            .onTapGesture { if enabled { configuration.isOn.toggle() } }
        }
        .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label } }
    }
}

private struct MacPageCloseKey: EnvironmentKey { static let defaultValue: (() -> Void)? = nil }

extension EnvironmentValues {
    /// Set when a screen is a page in the Mac window or the iPad detail area
    /// (not a sheet): closing it goes back to the chat instead of dismissing.
    var macPageClose: (() -> Void)? {
        get { self[MacPageCloseKey.self] }
        set { self[MacPageCloseKey.self] = newValue }
    }
}

/// The button a page shows where a sheet has Done: the menu (the phone's drawer, the iPad's sidebar).
struct PageMenuButton {
    var systemName: String
    var label: String
    var id: String
    var action: () -> Void
}

private struct PageMenuKey: EnvironmentKey { static let defaultValue: PageMenuButton? = nil }

extension EnvironmentValues {
    /// Set with `macPageClose` on iPhone and iPad pages whose menu is not already on screen.
    var pageMenu: PageMenuButton? {
        get { self[PageMenuKey.self] }
        set { self[PageMenuKey.self] = newValue }
    }
}

/// Done for a screen that is a sheet or a page. A page has none: on the Mac, Escape and the
/// sidebar leave it; on the iPhone and iPad the tabs and the menu do, and the page shows the
/// menu button instead. A sheet opened from a page (Train's log) keeps Done, which closes
/// only that sheet. `action` replaces the default dismiss.
struct DoneToolbarItem: ToolbarContent {
    var placement: ToolbarItemPlacement = .confirmationAction
    var action: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.pageMenu) private var menu
    @Environment(\.isPresented) private var presented

    var body: some ToolbarContent {
        #if os(macOS)
        if pageClose == nil {
            ToolbarItem(placement: placement) { Button("Done") { if let action { action() } else { dismiss() } } }
        }
        #else
        if pageClose == nil || presented {
            ToolbarItem(placement: placement) {
                Button("Done") { if let action { action() } else { dismiss() } }
                    .keyboardShortcut(.escape, modifiers: [])
            }
        } else if let menu {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: menu.action) { Image(systemName: menu.systemName) }
                    .accessibilityLabel(menu.label)
                    .accessibilityIdentifier(menu.id)
            }
        }
        #endif
    }
}

/// macOS grouped Forms impose an extra, fixed inner width even inside a
/// wider page. A List keeps the supplied width and scrolls with its sections.
struct PageForm<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        #if os(macOS)
        List { content }.listStyle(.inset).scrollContentBackground(.hidden)
        #else
        Form { content }
        #endif
    }
}

/// A list screen's container: a List on the phone; on the Mac a page column
/// with the same margins as the page header whose sections stack as cards.
struct PageList<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        #if os(macOS)
        if Self.unscrolled {
            // Laid over the page so a tall page is cut at the window, not stretching it.
            Color.clear.overlay(alignment: .top) { column }.clipped().background(Theme.bg)
        } else {
            ScrollView { column }.background(Theme.bg)
        }
        #else
        List { content }
        #endif
    }

    #if os(macOS)
    private var column: some View {
        VStack(alignment: .leading, spacing: 10) {
            content
        }
        .padding(.vertical, 16)
        .macPageRail()
    }

    /// Debug screenshots draw the page unscrolled: a bitmap of the window skips
    /// scroll views inside a navigation stack.
    private static var unscrolled: Bool {
        #if DEBUG
        UserDefaults.standard.string(forKey: "VertexSnapshot") != nil
        #else
        false
        #endif
    }
    #endif
}

extension View {
    /// A Mac page card: 16 pt padding, the surface colour, radius 12, a hairline.
    /// Unchanged on the phone, where the list draws the rows.
    @ViewBuilder func macCard() -> some View {
        #if os(macOS)
        padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.bg, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        #else
        self
        #endif
    }

    /// A section title on a Mac page (15 pt semibold, room above).
    @ViewBuilder func macSectionTitle() -> some View {
        #if os(macOS)
        font(.ui(size: 15, weight: .semibold)).foregroundStyle(Theme.ink).padding(.top, 14).padding(.bottom, 2)
        #else
        self
        #endif
    }
}

/// A settings pane's container: a List on the phone, a grouped Form on the Mac
/// (rounded inset sections, labels left, footers under each section).
struct PaneList<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        #if os(macOS)
        Form { content }.formStyle(.grouped)
        #else
        List { content }
        #endif
    }
}

/// A labelled text field in a form. The phone keeps the plain `TextField(label, …)`;
/// the Mac puts the label in the left column and a fixed-width, left-aligned
/// rounded field on the right (multi-line fields become a bordered editor).
struct FormTextField: View {
    var label: String
    @Binding var text: String
    var prompt: String? = nil
    var multiline = false
    var monospaced = false

    init(_ label: String, text: Binding<String>, prompt: String? = nil, multiline: Bool = false, monospaced: Bool = false) {
        self.label = label; _text = text; self.prompt = prompt; self.multiline = multiline; self.monospaced = monospaced
    }

    var body: some View {
        #if os(macOS)
        LabeledContent(label) {
            if multiline {
                MacTextEditor(text: $text, placeholder: prompt ?? "", minHeight: 60).frame(width: 320)
            } else {
                TextField("", text: $text, prompt: prompt.map { Text($0) })
                    .textFieldStyle(.roundedBorder).multilineTextAlignment(.leading)
                    .font(monospaced ? .system(size: 12, design: .monospaced) : .system(size: 13))
                    .frame(width: 320)
            }
        }
        #else
        if multiline {
            TextField(label, text: $text, axis: .vertical).lineLimit(2...6).font(monospaced ? Typo.codeSmall : nil)
        } else {
            TextField(label, text: $text).font(monospaced ? Typo.codeSmall : nil)
        }
        #endif
    }
}
