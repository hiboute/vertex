import SwiftUI
#if os(iOS)
import UIKit
#endif

/// The DeepSeek Harness design system, ported from the dsh web app
/// (`@deepseek-ai/dsh-client-ui-theme`). Palette names follow its `--dsw-static-*`
/// scale; the semantic names below follow its `--dsw-alias-*` tokens.
enum Palette {
    // neutral-bluish
    static let n00: UInt32 = 0xFFFFFF, n50: UInt32 = 0xF9FAFB, n60: UInt32 = 0xF5F6F7, n75: UInt32 = 0xF1F3F5
    static let n100: UInt32 = 0xEBEEF2, n150: UInt32 = 0xE9ECF2, n200: UInt32 = 0xE1E5EE, n300: UInt32 = 0xCFD3D6
    static let n400: UInt32 = 0xADB2B8, n500: UInt32 = 0x979DA6, n600: UInt32 = 0x81858C, n700: UInt32 = 0x61666B
    static let n750: UInt32 = 0x43454A, n800: UInt32 = 0x353638, n850: UInt32 = 0x2C2C2E, n875: UInt32 = 0x232324
    static let n900: UInt32 = 0x1B1B1C, n950: UInt32 = 0x151517, n1000: UInt32 = 0x0F1115
    // deepseek blue
    static let ds50: UInt32 = 0xEDF3FE, ds100: UInt32 = 0xE4EDFD, ds200: UInt32 = 0xD3E2FF, ds400: UInt32 = 0x7AAAFF
    static let ds450: UInt32 = 0x5686FE, ds500: UInt32 = 0x4176E6, ds600: UInt32 = 0x4868B2, ds800: UInt32 = 0x34415B
    // states
    static let green100: UInt32 = 0xE6FAED, green400: UInt32 = 0x4ED17E, green500: UInt32 = 0x22C55E, green900: UInt32 = 0x233C2C
    static let amber100: UInt32 = 0xFEF5E7, amber400: UInt32 = 0xF7AD31, amber500: UInt32 = 0xF59E0B, amber600: UInt32 = 0xDD8629, amber900: UInt32 = 0x27241F
    static let red50: UInt32 = 0xFEF2F2, red400: UInt32 = 0xF25A5A, red600: UInt32 = 0xEC1313, red900: UInt32 = 0x570C0C
}

enum Theme {
    typealias P = Palette

    // MARK: Backgrounds (alias-bg-*)
    #if os(macOS)
    // vertex-look/client.js. Server-supplied colors still win through dynA.
    static let bg = dyn("bg", P.n00, 0x1F1F1E)
    static let surface = dyn("surface", P.n00, 0x262625)
    static let sunken = dyn("sunken", 0xF5F5F5, 0x343432)
    static let drawerScrim = dyn("drawerScrim", P.n00, 0x1F1F1E)
    static let selected = dynA("selected", 0x1F1E1D0F, 0xFFFFFF12)
    static let hover = dynA("hover", 0x1F1E1D0A, 0xFFFFFF0F)
    static let buttonSurface = dyn("buttonSurface", P.n00, 0x212120)
    static let tabSurface = dyn("tabSurface", P.n60, 0x11141C)
    static let tabSelection = dyn("tabSelection", P.n00, 0x222733)
    static var usesBrandGradient: Bool { ThemeOverrides.current.usesBrandGradient }
    static var primaryFill: AnyShapeStyle {
        guard usesBrandGradient else { return AnyShapeStyle(accent) }
        return AnyShapeStyle(LinearGradient(colors: [Color(hex: 0x9B3BD9), accent],
                                            startPoint: .leading, endPoint: .trailing))
    }
    #else
    /// The page: alias-bg-base.
    static let bg = dyn("bg", P.n00, P.n950)
    /// Cards and sheets: alias-bg-layer-1.
    static let surface = dyn("surface", P.n00, P.n875)
    /// Filled controls, selects, search fields: specific-selector.
    static let sunken = dyn("sunken", P.n60, P.n800)
    /// The sidebar (drawer): specific-sidebar-fill.
    static let drawerScrim = dyn("drawerScrim", P.n50, P.n900)
    /// Active nav item in the sidebar: specific-sidebar-nav-item-active.
    static let selected = dyn("selected", P.n100, P.n750)
    #endif

    // MARK: Labels (alias-label-*)
    static let ink = dyn("ink", P.n1000, P.n50)
    static let secondary = dyn("secondary", P.n700, P.n300)
    /// Captions and hints: alias-label-tertiary.
    static let tertiary = dyn("tertiary", P.n600, P.n400)
    /// Placeholder-level text: alias-label-caption.
    static let caption = dyn("caption", P.n400, P.n600)

    // MARK: Borders (alias-border-l*)
    #if os(macOS)
    static let hairline = dynA("hairline", 0x1F1E1D1F, 0xFFFFFF1F)
    #else
    static let hairline = dynA("hairline", 0x0000001A, 0xFFFFFF1F)
    #endif
    static let borderSoft = dynA("borderSoft", 0x0000000A, 0xFFFFFF0F)
    static let borderStrong = dynA("borderStrong", 0x00000029, 0xFFFFFF33)

    // MARK: Brand and actions
    /// Primary buttons, toggles, the send button: alias-brand-primary (ink, not a hue).
    static let accent = dyn("accent", P.n1000, P.n50)
    static let onAccent = dyn("onAccent", P.n00, P.n1000)
    /// DeepSeek blue: links, the running state, the stop button, focus.
    static let brand = dyn("brand", P.ds500, P.ds400)
    static let accentText = dyn("accentText", P.ds500, P.ds400)
    /// Selected option fill: specific-bubble / state-business-tertiary.
    static let accentTint = dyn("accentTint", P.ds50, P.ds800)

    // MARK: Message surfaces
    #if os(macOS)
    static let userBubble = dyn("userBubble", 0xF4F4F4, 0x2B302E)
    static let inlineCode = dyn("inlineCode", 0xF5F5F5, 0x2C2C2A)
    static let codeBlock = dyn("codeBlock", 0xFAFAFA, 0x262625)
    static let codeBanner = dyn("codeBanner", 0xF5F5F5, 0x2C2C2A)
    #else
    static let userBubble = dyn("userBubble", P.ds50, P.n850)
    static let inlineCode = dyn("inlineCode", P.n75, P.n850)
    static let codeBlock = dyn("codeBlock", P.n50, P.n900)
    static let codeBanner = dyn("codeBanner", P.n60, P.n850)
    #endif
    static let codeInk = dyn("codeInk", P.n1000, P.n50)
    static let codeSecondary = dyn("codeSecondary", P.n600, P.n400)

    // MARK: States (alias-state-*)
    static let success = dyn("success", 0x01A241, 0x41C977)
    static let successTint = dyn("successTint", P.green100, P.green900)
    static let warn = dyn("warn", P.amber500, P.amber500)
    static let warnText = dyn("warnText", P.amber600, P.amber400)
    static let warnTint = dyn("warnTint", P.amber100, P.amber900)
    static let warnBorder = dyn("warnBorder", 0xFAD9A6, 0x4A3B1F)
    static let danger = dyn("danger", P.red600, P.red400)
    static let dangerTint = dyn("dangerTint", P.red50, 0x3C1F1B)
    static let idle = dyn("idle", 0xD4D4D4, 0x545557)

    // MARK: Diffs (alias-file-diff-*)
    static let diffAddedBg = dyn("diffAddedBg", 0xE6F4E7, 0x1F3124)
    static let diffDeletedBg = dyn("diffDeletedBg", 0xFCE6E2, 0x3C1F1B)

    static var mono: Font { .scaled(size: 14, design: .monospaced) }

    /// Point size that follows Dynamic Type, capped at 1.6x so the dense
    /// screens (diffs, code, the drawer) still lay out at accessibility sizes.
    static func scale(_ size: CGFloat) -> CGFloat {
        min(UIFontMetrics(forTextStyle: .body).scaledValue(for: size), size * 1.6)
    }

    /// Display text. dsh uses the system face for everything but the wordmark.
    static func display(_ size: CGFloat, weight: Font.Weight = .semibold) -> Font {
        .scaled(size: size, weight: weight)
    }

    /// Montserrat, only for the "harness" wordmark (dsh's --dsw-font-family-brand).
    static func brandFont(_ size: CGFloat) -> Font {
        if UIFont(name: "Montserrat-Medium", size: size) != nil { return Font.custom("Montserrat-Medium", size: scale(size)) }
        return .scaled(size: size, weight: .medium)
    }

    /// A token's light and dark colors, unless a server theme names its own
    /// for `key` (ServerTheme, read each time the color is drawn).
    private static func dyn(_ key: String, _ light: UInt32, _ dark: UInt32) -> Color {
        dynA(key, light << 8 | 0xFF, dark << 8 | 0xFF)
    }

    /// Like `dyn`, with alpha as the last byte (0xRRGGBBAA).
    private static func dynA(_ key: String, _ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor {
            let isDark = $0.userInterfaceStyle == .dark
            return UIColor(rgba: ThemeOverrides.current.rgba(key, dark: isDark) ?? (isDark ? dark : light))
        })
    }
}

/// dsh's type ramp (--dsw-font-*) mapped onto iOS text sizes, on Dynamic Type.
/// The web ramp is for a desktop window; on the phone body copy is 17 pt
/// (the iOS default), labels and meta 15 pt, and code never below 14 pt.
enum Typo {
    /// The iOS ramp, or the Mac's (body 14 pt, as Mac apps), per platform.
    private static func p(_ ios: CGFloat, _ mac: CGFloat) -> CGFloat {
        #if os(macOS)
        mac
        #else
        ios
        #endif
    }
    static var xl: Font { .scaled(size: p(32, 24), weight: .bold) }             // large screen titles
    static var large: Font { .scaled(size: p(22, 18), weight: .semibold) }      // font-l-20
    static var title: Font { .scaled(size: p(19, 20), weight: .semibold) }      // sheet and card titles
    static var bodyStrong: Font { .scaled(size: bodySize, weight: .semibold) } // font-base-strong-16
    static var body: Font { .scaled(size: bodySize) }                          // font-base-16
    /// Replies (markdown base), at the web's conversation font size (Settings > General).
    static var content: Font { .scaled(size: contentSize) }
    static var contentStrong: Font { .scaled(size: contentSize, weight: .semibold) }
    static var contentSize: CGFloat { p(bodySize, 15) * AppPrefs.contentScale }
    /// Body, replies, rows and the composer; 18 pt like the iOS chat app reference, 14 on the Mac.
    static var bodySize: CGFloat { p(18, 14) }
    static var callout: Font { .scaled(size: p(15, 13)) }                       // font-s-14: labels, meta, tool rows
    static var calloutStrong: Font { .scaled(size: p(15, 13), weight: .semibold) }
    static var footnote: Font { .scaled(size: p(15, 12)) }                      // font-xs-13: captions under rows
    static var footnoteStrong: Font { .scaled(size: p(15, 12), weight: .semibold) }
    static var caption: Font { .scaled(size: p(13, 11)) }                       // font-xxs-12
    static var captionStrong: Font { .scaled(size: p(13, 11), weight: .semibold) }
    static var micro: Font { .scaled(size: p(12, 11)) }                         // font-xxxs-11
    static var code: Font { .scaled(size: p(14, 12) * AppPrefs.codeScale, design: .monospaced) }     // markdown-code-block
    static var codeSmall: Font { .scaled(size: p(14, 12) * AppPrefs.codeScale, design: .monospaced) }
}

/// --dsw-radius-*.
enum Radius {
    static let xs: CGFloat = 4, sm: CGFloat = 8, md: CGFloat = 12, lg: CGFloat = 16, xl: CGFloat = 20, panel: CGFloat = 28
}

/// A 4 pt spacing scale.
enum Space {
    static let xxs: CGFloat = 2, xs: CGFloat = 4, s: CGFloat = 8, m: CGFloat = 12, l: CGFloat = 16, xl: CGFloat = 20, xxl: CGFloat = 24, xxxl: CGFloat = 32
}

/// Sizes and proportions for the phone layout (iOS chat app proportions):
/// row heights, control sizes, the drawer share of the width. Colors, fonts and
/// radii stay in Theme, Typo and Radius.
enum Size {
    /// The phone value, or the Mac's native-sized one.
    private static func mac(_ ios: CGFloat, _ mac: CGFloat) -> CGFloat {
        #if os(macOS)
        mac
        #else
        ios
        #endif
    }

    /// Round header and toolbar buttons.
    static var iconButton: CGFloat { mac(46, 28) }
    static var iconGlyph: CGFloat { mac(18, 14) }
    /// Drawer and list rows, nav items included.
    static var rowHeight: CGFloat { mac(52, 28) }
    static var rowIcon: CGFloat { mac(22, 16) }
    static var rowIconGap: CGFloat { mac(16, 8) }
    /// Section labels in lists ("Pinned", a workspace name).
    static var sectionTop: CGFloat { mac(20, 12) }
    /// The drawer covers this share of the screen width, up to `drawerMaxWidth`.
    static let drawerWidthRatio: CGFloat = 0.73
    static let drawerMaxWidth: CGFloat = 360
    /// Primary pill buttons (Sign in, New session, Allow once).
    static var buttonHeight: CGFloat { mac(52, 28) }
    /// The floating composer.
    static var composerHeight: CGFloat { mac(58, 44) }
    static var composerButton: CGFloat { mac(40, 28) }
    /// The drawer footer band: a short fade, then solid under the buttons.
    static var drawerFooterHeight: CGFloat { mac(120, 120) }
    /// The drawer footer's round buttons and search field (settings, Search, new), as the Claude app.
    static var drawerFooterButton: CGFloat { mac(48, 48) }
    /// Avatar in the drawer corner.
    static var avatar: CGFloat { mac(40, 20) }
    /// Chat: user bubbles and reply margins.
    static var bubbleRadius: CGFloat { mac(22, 14) }
    static let bubbleMaxWidthRatio: CGFloat = 0.85
    static var bubblePaddingH: CGFloat { mac(16, 12) }
    static var bubblePaddingV: CGFloat { mac(12, 8) }
    static var contentMargin: CGFloat { mac(20, 20) }
    /// Extra leading for 17 pt replies, about 1.35x line height.
    static var replyLineSpacing: CGFloat { mac(6, 4) }
    /// Inline cards in the transcript (tools, status, approvals, questions).
    static var cardRadius: CGFloat { mac(18, 12) }
    /// Rows in grouped lists, sheets and forms.
    static var listRowHeight: CGFloat { mac(52, 28) }
    /// Segmented controls.
    static var segmentHeight: CGFloat { mac(44, 24) }
}

/// --ds-ease-in-out and the durations the web app uses.
enum Motion {
    static let standard = Animation.timingCurve(0.4, 0, 0.2, 1, duration: 0.2)
    static let slow = Animation.timingCurve(0.4, 0, 0.2, 1, duration: 0.28)
    static let sheet = Animation.spring(response: 0.32, dampingFraction: 0.9)
}

extension Font {
    #if os(macOS)
    /// The web's ui-serif headings, unless the server supplies a text face.
    static func vertexHeading(_ size: CGFloat = 28) -> Font {
        if let name = ThemeOverrides.current.fontName(bold: false) { return .custom(name, fixedSize: size) }
        return .system(size: size, weight: .regular, design: .serif)
    }
    #endif

    /// The system font at a design size, scaled with Dynamic Type.
    /// With a server theme's font (ServerTheme), its face for the weight; code stays monospaced.
    static func scaled(size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> Font {
        if design == .default, let name = ThemeOverrides.current.fontName(bold: Self.boldWeights.contains(weight)) {
            return .custom(name, fixedSize: Theme.scale(size))
        }
        return .system(size: Theme.scale(size), weight: weight, design: design)
    }

    /// The system font at a fixed size (the app's chrome: sidebar, menus, rows).
    /// With a server theme's font (ServerTheme), its face for the weight.
    static func ui(size: CGFloat, weight: Font.Weight = .regular) -> Font {
        if let name = ThemeOverrides.current.fontName(bold: Self.boldWeights.contains(weight)) {
            return .custom(name, fixedSize: size)
        }
        return .system(size: size, weight: weight)
    }

    private static let boldWeights: Set<Font.Weight> = [.medium, .semibold, .bold, .heavy, .black]
}

#if os(iOS)
extension UIApplication {
    /// Drop the composer's focus before a drawer, menu or sheet covers it.
    static func dismissKeyboard() {
        shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}
#endif

/// Light taps for the moments that matter: send, approve, reject, stop.
@MainActor
enum Haptics {
    static func tap() { UISelectionFeedbackGenerator().selectionChanged() }
    static func send() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func stop() { UIImpactFeedbackGenerator(style: .rigid).impactOccurred() }
    static func approve() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func reject() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

extension UIColor {
    convenience init(rgba: UInt32) {
        self.init(red: CGFloat((rgba >> 24) & 0xFF) / 255, green: CGFloat((rgba >> 16) & 0xFF) / 255,
                  blue: CGFloat((rgba >> 8) & 0xFF) / 255, alpha: CGFloat(rgba & 0xFF) / 255)
    }
}

extension Color {
    init(hex: UInt32) { self.init(UIColor(hex: hex)) }
}

/// The app mark: an ink tile with an H whose crossbar is DeepSeek blue.
/// The Vertex mark (the V with its orbit and star), in the ink color.
struct HarnessMark: View {
    var size: CGFloat = 44
    var color: Color = Theme.ink
    /// The built-in mark even with a server theme.
    var builtIn = false
    /// The height of a server theme's logo in its place (default: 0.6 of `size`).
    var themedHeight: CGFloat?
    var body: some View {
        if !builtIn, ServerTheme.shared.file?.logo != nil {
            // A server theme's logo in place of the mark (the web hero's logo above the title).
            ThemeLogo(height: themedHeight ?? size * 0.6)
        } else {
            builtInMark
        }
    }

    private var builtInMark: some View {
        Image("VertexMark").renderingMode(.template).resizable().scaledToFit()
            .foregroundStyle(color)
            .frame(width: size * 1.5, height: size)
            .accessibilityHidden(true)
    }
}

struct IconButton: View {
    var systemName: String
    var label: String
    var action: () -> Void
    var body: some View {
        Button(action: action) { RoundIcon(systemName: systemName) }
            .foregroundStyle(Theme.ink)
            .accessibilityLabel(label)
            #if os(iOS)
            .hoverEffect(.highlight)
            #endif
    }
}

/// The round, bordered header button face, shared by buttons and menus.
struct RoundIcon: View {
    var systemName: String
    @Environment(\.roundIconBare) private var bare
    var body: some View {
        #if os(macOS)
        // A toolbar glyph, as Mac apps draw them: no round face.
        Image(systemName: systemName).font(.ui(size: 14, weight: .regular))
            .frame(width: Size.iconButton, height: Size.iconButton)
            .contentShape(Rectangle())
        #else
        Image(systemName: systemName).font(.scaled(size: Size.iconGlyph, weight: .medium))
            .frame(width: Size.iconButton, height: Size.iconButton)
            .background(Theme.surface.opacity(bare ? 0 : 1), in: Circle())
            .overlay(Circle().stroke(Theme.hairline.opacity(bare ? 0 : 1), lineWidth: 1))
            .contentShape(Circle())
        #endif
    }
}

struct StatusDot: View {
    var color: Color
    var pulsing = false
    @State private var on = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Circle().fill(color).frame(width: 8, height: 8)
            .accessibilityHidden(true)
            .opacity(pulsing && on ? 0.35 : 1)
            .onAppear { if pulsing && !reduceMotion { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { on = true } } }
    }
}
