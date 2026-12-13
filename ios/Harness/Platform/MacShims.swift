#if os(macOS)
import AppKit
import SwiftUI
import WebKit

// The iOS screens are shared with the Mac app. These shims give the handful of
// UIKit names they use an AppKit meaning, so the views compile unchanged and
// only the genuinely phone-only parts (camera, share sheet, background tasks)
// sit behind `#if os(iOS)`.

/// The Mac's centered content column (chat, new session, composer), as the Claude desktop app.
enum MacLayout {
    /// The chat's reading column: the transcript, the composer and the
    /// new-session hero sit centered at this width however wide the window is,
    /// as the web app's chat does.
    static let column: CGFloat = 952
    /// dsh-client-ui-conversation uses clamp(680px, 64%, 920px) plus 32px
    /// for the composer. The outer frame can still shrink in a split window.
    static func columnWidth(for width: CGFloat) -> CGFloat {
        min(column, max(680, width * 0.64) + 32)
    }
    /// The web manager measures 960 points inside its gutters. All pane chrome
    /// and scroll content use the same outer width, even with a side panel open.
    static let content: CGFloat = 960
    static let gutter: CGFloat = 28
    static let page = content + 2 * gutter
    /// User bubbles stay readable however wide the window is.
    static let bubble: CGFloat = 680
}

private struct MacColumnKey: EnvironmentKey { static let defaultValue = MacLayout.column }

extension EnvironmentValues {
    var macColumnWidth: CGFloat {
        get { self[MacColumnKey.self] }
        set { self[MacColumnKey.self] = newValue }
    }
}

struct MacColumn: ViewModifier {
    @Environment(\.macColumnWidth) private var width

    func body(content: Content) -> some View {
        content.frame(maxWidth: width + 2 * Space.xl).frame(maxWidth: .infinity)
    }
}

/// A Mac editor sheet: a 17 pt title in the content, a grouped form, and Cancel
/// and the confirm button at the bottom right (Escape and Return). No title
/// band, no footer band.
struct MacSheet<Content: View>: View {
    var title: String
    var confirm: String
    var confirmDisabled = false
    var width: CGFloat = 600
    /// A fixed height; by default the sheet fits its form (see `fittedHeight`).
    var height: CGFloat? = nil
    /// A destructive action at the bottom left (e.g. Delete when editing).
    var destructive: (String, () -> Void)? = nil
    var onCancel: () -> Void
    var onConfirm: () -> Void
    @ViewBuilder var content: Content

    /// How far the form's content reaches, measured by a marker after the last section.
    @State private var formHeight: CGFloat?

    /// The title row and the button row around the form.
    private static var chrome: CGFloat { 56 + 61 }
    /// The most a sheet takes: the screen, less room for the window's title bar and a margin.
    static var tallest: CGFloat { (NSScreen.main?.visibleFrame.height ?? 900) - 140 }

    /// Slack so rounding never leaves the form scrolling by a point.
    private static var slack: CGFloat { 16 }

    private var needed: CGFloat? { formHeight.map { $0 + Self.chrome + Self.slack } }

    /// True when the whole form shows: no scrolling and no scroll bar, even with
    /// "Show scroll bars: Always".
    private var fits: Bool {
        guard let needed else { return true }
        return needed <= (height ?? Self.tallest)
    }

    private var fittedHeight: CGFloat {
        if let height { return height }
        guard let needed else { return 420 }
        return min(Self.tallest, needed)
    }

    var body: some View {
        VStack(spacing: 0) {
            Text(title).font(.ui(size: 17, weight: .semibold)).foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 4)
                .frame(height: 56, alignment: .bottom)
            // The form scrolls only when it is taller than the screen allows;
            // the button row stays put under a hairline.
            Form {
                content
                Section {} footer: {
                    Color.clear.frame(height: 1)
                        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(Self.space)).maxY } action: { y in
                            // Measured with the form at the top: its full content height.
                            if formHeight == nil || abs((formHeight ?? 0) - y) > 1 { formHeight = y + 8 }
                        }
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .textFieldStyle(.roundedBorder)
            .multilineTextAlignment(.leading)
            .coordinateSpace(.named(Self.space))
            .scrollDisabled(fits)
            .scrollIndicators(fits ? .never : .automatic)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            HStack(spacing: 8) {
                if let destructive {
                    Button(destructive.0, role: .destructive, action: destructive.1).controlSize(.large)
                        .foregroundStyle(Theme.danger)
                }
                Spacer()
                Button("Cancel", action: onCancel).keyboardShortcut(.cancelAction).controlSize(.large)
                Button(confirm, action: onConfirm).keyboardShortcut(.defaultAction)
                    .buttonStyle(.borderedProminent).controlSize(.large).disabled(confirmDisabled)
            }
            .padding(.horizontal, 20).padding(.vertical, 14)
        }
        .frame(width: width, height: fittedHeight)
        .background(Theme.bg)
        .font(.ui(size: 13))
        #if DEBUG
        .onChange(of: fittedHeight) { _, h in MacSnapshot.note("sheet \(title): \(Int(h)) pt") }
        #endif
    }

    private static var space: String { "macSheetForm" }
}

/// A Mac page's empty state: centered in the page, a quiet icon, a 15 pt title,
/// a 13 pt line and the primary action.
struct MacEmptyState<Action: View>: View {
    var icon: String
    var title: String
    var message: String
    @ViewBuilder var action: Action

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: icon).font(.ui(size: 28)).foregroundStyle(Theme.tertiary).padding(.bottom, 4)
            Text(title).font(.ui(size: 15, weight: .semibold)).foregroundStyle(Theme.ink)
            Text(message).font(.ui(size: 13)).foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center).frame(maxWidth: 380)
            action.padding(.top, 8)
        }
        .frame(maxWidth: .infinity, minHeight: 380)
    }
}

/// A read-only Mac sheet (configuration, logs): a title, the content in a
/// sunken scroll area, and Close at the bottom right (Escape or Return).
struct MacViewerSheet<Content: View>: View {
    var title: String
    var close: () -> Void
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.ui(size: 17, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            ScrollView {
                content
                    .font(.system(size: 12, design: .monospaced))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
            }
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.hairline, lineWidth: 1))
            HStack {
                Spacer()
                Button("Close", action: close).keyboardShortcut(.defaultAction).controlSize(.large)
            }
        }
        .padding(20)
        .frame(width: 720, height: 560)
        .background(Theme.bg)
        .onExitCommand(perform: close)
    }
}

/// A bordered multi-line field with its placeholder drawn in tertiary when empty.
struct MacTextEditor: View {
    @Binding var text: String
    var placeholder: String
    var minHeight: CGFloat = 100
    var monospaced = false

    var body: some View {
        TextEditor(text: $text)
            .font(monospaced ? .system(size: 12, design: .monospaced) : .system(size: 13))
            .multilineTextAlignment(.leading)
            .scrollContentBackground(.hidden)
            // No track inside the box (legacy "always" scroll bars draw one); it still scrolls.
            .scrollIndicators(.never)
            .padding(6)
            .frame(minHeight: minHeight)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.borderStrong, lineWidth: 1))
            .overlay(alignment: .topLeading) {
                if text.isEmpty {
                    Text(placeholder).font(monospaced ? .system(size: 12, design: .monospaced) : .system(size: 13))
                        .foregroundStyle(Theme.tertiary)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 11).padding(.top, 6).allowsHitTesting(false)
                }
            }
    }
}



typealias UIImage = NSImage
typealias UIFont = NSFont

extension NSImage {
    /// `UIImage(data:scale:)`: AppKit sizes images in points already.
    convenience init?(data: Data, scale: CGFloat) { self.init(data: data) }
    var cgImageValue: CGImage? { cgImage(forProposedRect: nil, context: nil, hints: nil) }
}

extension Image {
    init(uiImage: NSImage) { self.init(nsImage: uiImage) }
}

/// `UIColor` as NSColor, with the trait-collection initialiser the theme uses.
typealias UIColor = NSColor

struct MacTraits {
    enum Style { case light, dark }
    var userInterfaceStyle: Style
}

extension NSColor {
    /// `UIColor { traits in ... }`: resolved against the view's appearance.
    convenience init(_ provider: @escaping (MacTraits) -> NSColor) {
        self.init(name: nil) { appearance in
            let dark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            return provider(MacTraits(userInterfaceStyle: dark ? .dark : .light))
        }
    }
}

extension Color {
    init(uiColor: NSColor) { self.init(nsColor: uiColor) }
}

/// Dynamic Type has no Mac equivalent: sizes stay at their design value.
struct UIFontMetrics {
    enum TextStyle { case body, headline, subheadline, footnote, caption1, caption2, title1, title2, title3, callout, largeTitle }
    init(forTextStyle: TextStyle) {}
    func scaledValue(for value: CGFloat) -> CGFloat { value }
}

/// `UIScreen.main.scale`, for rasterising at the display's density.
struct UIScreen {
    static let main = UIScreen()
    var scale: CGFloat { NSScreen.main?.backingScaleFactor ?? 2 }
}

/// Pasteboard with the one call the views make.
struct UIPasteboard {
    static let general = UIPasteboard()
    var string: String? {
        get { NSPasteboard.general.string(forType: .string) }
        nonmutating set {
            NSPasteboard.general.clearContents()
            if let newValue { NSPasteboard.general.setString(newValue, forType: .string) }
        }
    }
}

/// `UIApplication.shared.open(_:)` and `dismissKeyboard()`.
@MainActor
final class UIApplication {
    static let shared = UIApplication()
    static let openNotificationSettingsURLString = "x-apple.systempreferences:com.apple.preference.notifications"
    static func dismissKeyboard() { NSApp.keyWindow?.makeFirstResponder(nil) }
    func open(_ url: URL, options: [String: Any] = [:], completionHandler: ((Bool) -> Void)? = nil) {
        completionHandler?(NSWorkspace.shared.open(url))
    }
    @discardableResult func open(_ url: URL) async -> Bool { NSWorkspace.shared.open(url) }
}

/// Haptics are a phone thing; the Mac stays silent.
final class UISelectionFeedbackGenerator { func selectionChanged() {} }
final class UIImpactFeedbackGenerator {
    enum FeedbackStyle { case light, medium, heavy, rigid, soft }
    init(style: FeedbackStyle) {}
    func impactOccurred() {}
}
final class UINotificationFeedbackGenerator {
    enum FeedbackType { case success, warning, error }
    func notificationOccurred(_ t: FeedbackType) {}
}

/// `UIViewRepresentable` on top of `NSViewRepresentable`, for the WKWebView wrappers.
protocol UIViewRepresentable: NSViewRepresentable where NSViewType == UIViewType {
    associatedtype UIViewType: NSView
    @MainActor func makeUIView(context: Context) -> UIViewType
    @MainActor func updateUIView(_ uiView: UIViewType, context: Context)
}

@MainActor
extension UIViewRepresentable {
    func makeNSView(context: Context) -> UIViewType { makeUIView(context: context) }
    func updateNSView(_ nsView: UIViewType, context: Context) { updateUIView(nsView, context: context) }
}

// MARK: iOS-only view modifiers, as no-ops

enum UIKeyboardType { case `default`, URL, asciiCapable, emailAddress, numberPad, decimalPad, webSearch }

struct TextInputAutocapitalization {
    static let never = TextInputAutocapitalization()
    static let sentences = TextInputAutocapitalization()
    static let words = TextInputAutocapitalization()
    static let characters = TextInputAutocapitalization()
}

enum NavigationBarTitleDisplayModeShim { case inline, large, automatic }

extension View {
    func keyboardType(_ type: UIKeyboardType) -> some View { self }
    func textInputAutocapitalization(_ a: TextInputAutocapitalization?) -> some View { self }
    func navigationBarTitleDisplayMode(_ mode: NavigationBarTitleDisplayModeShim) -> some View { self }

    /// Full-screen covers become sheets sized for a desktop window.
    func fullScreenCover<Item: Identifiable, Content: View>(item: Binding<Item?>, onDismiss: (() -> Void)? = nil,
                                                             @ViewBuilder content: @escaping (Item) -> Content) -> some View {
        sheet(item: item, onDismiss: onDismiss) { content($0).frame(minWidth: 720, minHeight: 560) }
    }

    func fullScreenCover<Content: View>(isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil,
                                        @ViewBuilder content: @escaping () -> Content) -> some View {
        sheet(isPresented: isPresented, onDismiss: onDismiss) { content().frame(minWidth: 720, minHeight: 560) }
    }
}

extension ToolbarItemPlacement {
    static var topBarLeading: ToolbarItemPlacement { .navigation }
    static var topBarTrailing: ToolbarItemPlacement { .primaryAction }
    /// No bottom toolbar on the Mac: the item joins the window toolbar.
    static var bottomBar: ToolbarItemPlacement { .automatic }
}

extension ToolbarPlacement {
    /// The phone's navigation bar is the Mac window toolbar.
    static var navigationBar: ToolbarPlacement { .windowToolbar }
}

enum NavigationBarDrawerDisplayModeShim { case always, automatic }

extension SearchFieldPlacement {
    /// The phone's pull-down search drawer: the Mac puts the field in the toolbar.
    static func navigationBarDrawer(displayMode: NavigationBarDrawerDisplayModeShim) -> SearchFieldPlacement { .automatic }
}

extension View {
    func statusBarHidden(_ hidden: Bool = true) -> some View { self }
}

/// Edit mode is a phone list affordance; Mac lists delete with the Delete key and context menus.
struct EditButton: View {
    var body: some View { EmptyView() }
}

extension WKWebView {
    /// `isOpaque = false; backgroundColor = .clear` on iOS.
    func makeTransparent() { setValue(false, forKey: "drawsBackground") }
}

extension NSView {
    /// `overrideUserInterfaceStyle`: the view's appearance, so CSS prefers-color-scheme follows it.
    var overrideUserInterfaceStyle: MacTraits.Style {
        get { appearance?.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? .dark : .light }
        set { appearance = NSAppearance(named: newValue == .dark ? .darkAqua : .aqua) }
    }
}
#endif
