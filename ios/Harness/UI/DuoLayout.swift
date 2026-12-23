import SwiftUI
#if os(iOS)
import UIKit
#endif

/// The fold of the iPhone Duo's inner display, in the root view's coordinates.
/// Opened like a book (landscape, 951 x 669 pt), the fold runs down the middle
/// and splits the screen into two phone-sized pages: RootView pins the phone's
/// drawer on the left page and shows the phone's tabs on the right one.
/// Folded, the outer display is a compact iPhone screen and the phone layout applies.
struct DuoHinge: Equatable {
    /// Where the left page ends: the fold's region starts here.
    var minX: CGFloat
    /// Where the right page starts: the fold's region ends here.
    var maxX: CGFloat

    /// The fold that divides `proxy`'s area into a left and a right page, or nil:
    /// no fold (any iPad, a folded Duo), a fold across the screen (the open Duo
    /// held upright), or a system before iOS 27.1. Inactive folds count too, so
    /// the pages keep their widths while the phone is held flat.
    static func vertical(in proxy: GeometryProxy) -> DuoHinge? {
        #if os(iOS) && compiler(>=6.3)
        if #available(iOS 27.1, *) {
            let width = proxy.size.width
            for region in proxy.reservedRegions(kind: .division, options: .includeInactive) {
                let f = region.frame
                guard f.width.isFinite, f.height.isFinite, f.height > f.width,
                      f.minX > width * 0.25, f.maxX < width * 0.75 else { continue }
                return DuoHinge(minX: f.minX.rounded(.down), maxX: f.maxX.rounded(.up))
            }
        }
        #endif
        return nil
    }
}

#if os(iOS)
enum DuoLayout {
    /// The iPhone idiom: on the Duo's inner display (regular width) the app keeps
    /// the phone's screens rather than the iPad's sidebar layout (RootView).
    @MainActor static var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
}

extension View {
    /// Keeps `hinge` set to the vertical fold under this view (DuoHinge.vertical).
    func readsDuoHinge(_ hinge: Binding<DuoHinge?>) -> some View {
        background { DuoHingeReader(hinge: hinge) }
    }
}

/// Reads the fold under its area. The system reports the fold a few layout passes
/// after a launch or a size change (open, fold, turn), and a later report brings no
/// new size, so the reader asks again a few times after each size change.
private struct DuoHingeReader: View {
    @Binding var hinge: DuoHinge?
    @State private var pass = 0
    @State private var size: CGSize = .zero

    var body: some View {
        GeometryReader { proxy in
            let _ = pass
            Color.clear
                .onChange(of: DuoHinge.vertical(in: proxy), initial: true) { _, new in
                    guard hinge != new else { return }
                    // The pages appear in place: a late report must not slide the drawer
                    // in over the chat page.
                    var t = Transaction()
                    t.disablesAnimations = true
                    withTransaction(t) { hinge = new }
                }
                .onChange(of: proxy.size, initial: true) { _, new in size = new }
        }
        .task(id: size) {
            for _ in 0..<8 {
                try? await Task.sleep(for: .milliseconds(250))
                if Task.isCancelled { return }
                pass += 1
            }
        }
    }
}

#endif

/// The fold between the two pages: the chat's background with a hairline on
/// the crease, so the pages read as two sheets of one book.
struct DuoCrease: View {
    var width: CGFloat
    /// The divider is being dragged: its grip stands out.
    var dragging = false

    /// The divider's width away from the fold.
    static let divider: CGFloat = 16
    /// How close to the fold a dragged split sticks to it.
    static let snap: CGFloat = 32
    /// The narrowest drawer and the narrowest tabs page a drag leaves.
    static let minDrawer: CGFloat = 260
    static let minMain: CGFloat = 360
    /// A project's chat and its open thread side by side (the open Duo's columns).
    static let minChat: CGFloat = 260
    static let minThread: CGFloat = 300

    var body: some View {
        Theme.bg
            .overlay { Rectangle().fill(Theme.hairline).frame(width: 0.5) }
            .overlay {
                Capsule()
                    .fill(dragging ? Theme.tertiary : Theme.borderStrong)
                    .frame(width: dragging ? 6 : 4, height: 44)
            }
            .frame(width: width)
            .contentShape(Rectangle().inset(by: -8))
            .ignoresSafeArea()
    }
}

/// The iPhone Duo's side strip: the band on the trailing edge that holds the clock
/// and the camera, on both screens. iOS keeps it out of the safe area; Vertex puts
/// the header's actions and the tab bar in it, as the system's vertical bars do,
/// so the screens keep their full height.
struct DuoRail: Equatable {
    /// The strip's width (the trailing safe-area inset).
    var width: CGFloat
    /// From the top of the screen to the actions, past the clock and the status icons:
    /// those end 150 pt down on the outer screen and 98 pt down on the inner one (open flat).
    static func actionsTop(inner: Bool) -> CGFloat { inner ? 116 : 168 }

    /// The strip under a view whose trailing safe-area inset is `trailing`: on an
    /// iPhone held upright, only the Duo leaves a trailing inset this wide.
    @MainActor static func under(trailing: CGFloat) -> DuoRail? {
        #if os(iOS)
        DuoLayout.isPhone && trailing >= 44 ? DuoRail(width: trailing.rounded(.down)) : nil
        #else
        nil
        #endif
    }
}

/// A draggable divider between two columns on the open Duo: `moved` gets the drag's
/// horizontal translation while it moves, `ended` once at its end; a double tap
/// resets the split and VoiceOver steps it with `step`.
struct DuoDivider: View {
    var width: CGFloat = DuoCrease.divider
    var label: String
    var moved: (CGFloat) -> Void
    var ended: (CGFloat) -> Void
    var reset: () -> Void
    var step: (CGFloat) -> Void
    @State private var dragging = false

    var body: some View {
        DuoCrease(width: width, dragging: dragging)
            .gesture(
                DragGesture(minimumDistance: 2, coordinateSpace: .global)
                    .onChanged { dragging = true; moved($0.translation.width) }
                    .onEnded { dragging = false; ended($0.translation.width) }
            )
            .onTapGesture(count: 2) { reset() }
            .accessibilityElement()
            .accessibilityLabel(label)
            .accessibilityHint("Drag to resize. Double-tap to reset.")
            .accessibilityAdjustableAction { step($0 == .increment ? 40 : -40) }
    }
}

/// The open Duo shows a project's chat and a thread side by side, across both
/// pages: the drawer stops being pinned and slides over them (RootView).
struct DuoColumnsKey: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

private struct DuoRailKey: EnvironmentKey { static let defaultValue: DuoRail? = nil }

extension EnvironmentValues {
    /// The side strip the header actions and the tab bar move into (DuoRail), nil elsewhere.
    var duoRail: DuoRail? {
        get { self[DuoRailKey.self] }
        set { self[DuoRailKey.self] = newValue }
    }
}

/// A screen header's actions, laid out for the side strip (a column).
struct DuoRailActions {
    var view: AnyView
}

/// The actions of the screen on top: the last header that publishes them wins.
struct DuoRailActionsKey: PreferenceKey {
    static let defaultValue: DuoRailActions? = nil
    static func reduce(value: inout DuoRailActions?, nextValue: () -> DuoRailActions?) {
        if let next = nextValue() { value = next }
    }
}

extension View {
    /// Hosts the side strip over this screen: measures it, tells the headers below
    /// (\.duoRail) and draws their actions and `bar` (a vertical tab bar) in it.
    /// `enabled` false: a screen shown inside another host's screen draws nothing.
    func duoRailHost<Bar: View>(_ enabled: Bool = true, @ViewBuilder bar: @escaping (DuoRail) -> Bar) -> some View {
        modifier(DuoRailHost(enabled: enabled, bar: bar))
    }

    /// A header's actions: in the side strip when there is one (published as a column).
    func duoRailActions<Actions: View>(_ rail: DuoRail?, @ViewBuilder _ actions: () -> Actions) -> some View {
        preference(key: DuoRailActionsKey.self, value: rail.map { rail in
            DuoRailActions(view: AnyView(
                VStack(spacing: Space.xs) { actions() }
                    // Plain glyphs in the pill, as the system's vertical bars draw them.
                    .environment(\.roundIconBare, true)
                    .padding(.vertical, Space.s)
                    .frame(width: min(rail.width - Space.s * 2, Size.iconButton + Space.s * 2))
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
                    .foregroundStyle(Theme.ink)))
        })
    }
}

extension View {
    /// A page's action buttons (a +, a More menu, an outside link): in the iPhone Duo's
    /// side strip when the page shows beside one, else at the trailing end of the page's
    /// navigation bar. Apply it inside the page's NavigationStack, where `.toolbar` goes.
    /// `refresh`: a strip-only Reload button, for pages the phone refreshes with a pull.
    func pageActions<Actions: View>(refresh: (() async -> Void)? = nil,
                                    @ViewBuilder _ actions: @escaping () -> Actions) -> some View {
        modifier(PageActions(refresh: refresh, actions: actions))
    }

    /// Only the strip-only Reload button of `pageActions`, for a page without other actions.
    func pageActions(refresh: @escaping () async -> Void) -> some View {
        pageActions(refresh: refresh) { EmptyView() }
    }
}

#if os(iOS)
extension View {
    /// A page's search field. Beside the iPhone Duo's side strip it stays under the title
    /// (the system's bottom search button would sit under the strip's tabs).
    func pageSearchable(text: Binding<String>, prompt: String) -> some View {
        modifier(PageSearchable(text: text, prompt: prompt))
    }
}

private struct PageSearchable: ViewModifier {
    @Binding var text: String
    var prompt: String
    @Environment(\.duoRail) private var rail

    func body(content: Content) -> some View {
        if rail != nil {
            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: prompt)
        } else {
            content.searchable(text: $text, prompt: prompt)
        }
    }
}
#endif

private struct PageActions<Actions: View>: ViewModifier {
    var refresh: (() async -> Void)?
    var actions: () -> Actions
    @Environment(\.duoRail) private var duoRail
    /// A sheet (or a pushed screen) keeps the strip of the page under it in its environment,
    /// but its preferences never reach the strip: it keeps its toolbar.
    @Environment(\.isPresented) private var presented
    private var rail: DuoRail? { presented ? nil : duoRail }

    func body(content: Content) -> some View {
        content
            .toolbar {
                if rail == nil {
                    ToolbarItemGroup(placement: .primaryAction) { actions() }
                }
            }
            .duoRailActions(rail) {
                Group {
                    actions()
                    if let refresh {
                        Button { Task { await refresh() } } label: { Image(systemName: "arrow.clockwise") }
                            .accessibilityLabel("Reload")
                            .accessibilityIdentifier("page.railReload")
                    }
                }
                // Toolbar glyphs, sized and spaced as the strip's other buttons.
                .labelStyle(.iconOnly)
                .font(.scaled(size: Size.iconGlyph, weight: .medium))
                .frame(width: Size.iconButton, height: Size.iconButton)
                .contentShape(Rectangle())
            }
    }
}

private struct DuoRailHost<Bar: View>: ViewModifier {
    var enabled: Bool
    var bar: (DuoRail) -> Bar
    @State private var rail: DuoRail?
    @State private var column: CGFloat = 0
    @State private var columnWidth: CGFloat = 0
    @State private var barHeight: CGFloat = 0
    /// A keyboard is up: the strip keeps the room it had (the column measures shorter above it).
    @State private var typing = false
    @Environment(\.duoInner) private var inner

    /// The strip's height between the clock and the tabs, for the actions (\.duoRailRoom).
    private var room: CGFloat {
        guard column > 0 else { return .infinity }
        return max(0, column - DuoRail.actionsTop(inner: inner) - barHeight - (barHeight > 0 ? Space.m : 0))
    }

    @ViewBuilder func body(content: Content) -> some View {
        if enabled { host(content) } else { content }
    }

    private func host(_ content: Content) -> some View {
        content
            .environment(\.duoRail, rail)
            .environment(\.duoRailRoom, room)
            // Top: above a keyboard the overlay is shorter than the column, which must keep
            // its place under the clock rather than be centred in it.
            .overlayPreferenceValue(DuoRailActionsKey.self, alignment: .topTrailing) { actions in
                if let rail {
                    VStack(spacing: Space.m) {
                        if let actions { actions.view }
                        Spacer(minLength: 0)
                        // The tabs' last height is kept while the keyboard hides them, so the
                        // actions keep their place (and their number) while typing.
                        bar(rail)
                            .onGeometryChange(for: CGFloat.self, of: \.size.height) { if $0 > 0 { barHeight = $0 } }
                    }
                    .padding(.top, DuoRail.actionsTop(inner: inner))
                    .frame(width: rail.width)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    .ignoresSafeArea(.container, edges: [.top, .trailing])
                    // The keyboard covers the strip's foot: the actions keep their place under the clock.
                    .ignoresSafeArea(.keyboard)
                }
            }
            .background {
                // The strip's height, measured apart from the column: a column taller than the
                // strip must not make the room it is given grow.
                Color.clear
                    .ignoresSafeArea(.container, edges: [.top, .trailing])
                    .ignoresSafeArea(.keyboard)
                    .onGeometryChange(for: CGSize.self, of: \.size) { size in
                        // A drop of more than 120 pt at the same width is a keyboard (as RootView
                        // reads one): the layer sizes itself above it before any keyboard notice
                        // arrives. A new width (turning, folding) is a new screen: measured again.
                        let resized = size.width != columnWidth
                        columnWidth = size.width
                        if resized || (!typing && !(column > 0 && column - size.height > 120)) { column = size.height }
                    }
            }
            #if os(iOS)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
                // Only a keyboard that takes real room (as RootView's tab bar).
                let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
                if end.height > 120 { typing = true }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
                typing = false
            }
            #endif
            .background {
                GeometryReader { proxy in
                    Color.clear.onChange(of: proxy.safeAreaInsets.trailing, initial: true) { _, inset in
                        let new = DuoRail.under(trailing: inset)
                        if rail != new { rail = new }
                    }
                }
            }
    }
}

private struct DuoRailRoomKey: EnvironmentKey { static let defaultValue: CGFloat = .infinity }

extension EnvironmentValues {
    /// The height the iPhone Duo's side strip leaves for a screen's actions, between the
    /// clock and the tabs (infinite off the strip): a screen leaves out what does not fit.
    var duoRailRoom: CGFloat {
        get { self[DuoRailRoomKey.self] }
        set { self[DuoRailRoomKey.self] = newValue }
    }
}

/// Hands its content the side strip it is in (DuoRail), nil elsewhere.
struct DuoRailReader<Content: View>: View {
    @Environment(\.duoRail) private var rail
    @ViewBuilder var content: (DuoRail?) -> Content
    var body: some View { content(rail) }
}

private struct DuoFoldKey: EnvironmentKey { static let defaultValue: DuoHinge? = nil }

extension EnvironmentValues {
    /// The open Duo's fold, in the coordinates of a screen that spans both pages
    /// (nil while the drawer is pinned on the left page, and on any other screen).
    var duoFold: DuoHinge? {
        get { self[DuoFoldKey.self] }
        set { self[DuoFoldKey.self] = newValue }
    }
}

private struct DuoMenuPinnedKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    /// The open Duo's side menu is pinned on the left page: its header carries the sidebar
    /// button (as in Claude), so the screens beside it show none.
    var duoMenuPinned: Bool {
        get { self[DuoMenuPinnedKey.self] }
        set { self[DuoMenuPinnedKey.self] = newValue }
    }
}

#if os(iOS)
private struct DuoBrowserKey: EnvironmentKey { static let defaultValue: PadBrowserToggle? = nil }

extension EnvironmentValues {
    /// The phone's Steel browser (RootView): on the open Duo's left page beside the
    /// chat, elsewhere in the chat's place with the menu and tab bar kept. Nil off
    /// the phone layout.
    var duoBrowser: PadBrowserToggle? {
        get { self[DuoBrowserKey.self] }
        set { self[DuoBrowserKey.self] = newValue }
    }
}
#endif

private struct DuoInnerKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    /// The iPhone Duo is open flat (the inner screen, its two pages): set by RootView.
    var duoInner: Bool {
        get { self[DuoInnerKey.self] }
        set { self[DuoInnerKey.self] = newValue }
    }
}

private struct RoundIconBareKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    /// Header buttons drawn without their round face (inside the iPhone Duo's side strip pill).
    var roundIconBare: Bool {
        get { self[RoundIconBareKey.self] }
        set { self[RoundIconBareKey.self] = newValue }
    }
}

/// Clips a horizontal scroller to its frame on the iPhone Duo, so it stops at the side strip.
struct ClipInRail: ViewModifier {
    var rail: DuoRail?
    func body(content: Content) -> some View {
        if rail != nil { content.clipped() } else { content }
    }
}
