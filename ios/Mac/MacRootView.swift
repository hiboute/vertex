import AppKit
import SwiftUI

/// The Mac window, laid out like the Claude desktop app: a full-height tinted
/// sidebar under the traffic lights, the chat or new session in the middle with
/// its own header row (no toolbar band), and the Steel browser as a resizable
/// panel on the right.
struct MacRootView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(Connection.self) private var connection
    @AppStorage("mac.browserOpen") private var browserOpen = false
    @AppStorage("mac.sidebarOpen") private var sidebarOpen = true
    /// The sidebar's width, dragged at its right edge and kept across launches.
    @AppStorage(MacChrome.sidebarWidthKey) private var sidebarWidth = Double(MacChrome.sidebarWidth)
    @AppStorage("mac.browserWidth") private var browserWidth = 560.0
    /// The Session Log panel (the chat header's cube), in the browser's place.
    @AppStorage("mac.logOpen") private var logOpen = false
    @AppStorage("mac.logWidth") private var logWidth = 640.0
    /// A sidebar page (Automation tasks, Plugins, Sparks, Settings...) shown in
    /// the main area instead of the chat, as the Claude desktop app does.
    @State private var page: RootView.Sheet? = MacRootView.initialPage
    /// A web-only sidebar entry (Red Team, Shortcut Extensions...) shown as a page.
    @State private var webPage: String? = {
        #if DEBUG
        return UserDefaults.standard.string(forKey: "VertexSnapshotWebPage")
        #else
        return nil
        #endif
    }()
    @Environment(\.openSettings) private var openSettings
    /// Chat or Code (the sidebar's switch): which new-session screen shows.
    @AppStorage(MacMode.key) private var mode: MacMode = .code
    /// The ⌘K command palette (CommandPalette), over the whole window.
    @State private var paletteOpen: Bool = {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "VertexSnapshotPalette")
        #else
        return false
        #endif
    }()
    /// The project a new chat starts in (a project page's New chat).
    @State private var chatProject: HarnessProject?
    /// A code session started from a project's page (its repository, sandboxed).
    @State private var codeStart: ProjectCodeStart?
    /// This view's window: the menu's ⌘K and New reach every window, only
    /// the frontmost one acts on them.
    @State private var host = HostWindow()
    @State private var columnWidth = MacLayout.column

    var body: some View {
        HStack(spacing: 0) {
            if sidebarOpen {
                MacSidebar(openPanel: { webPage = $0; page = nil }, show: { show($0) },
                           toggleSidebar: toggleSidebar, page: page, webPage: webPage,
                           leavePage: { page = nil; webPage = nil; chatProject = nil },
                           width: MacChrome.clampSidebar(sidebarWidth))
                    // Leading: whatever does not fit is cut on the right, never the left.
                    .frame(width: MacChrome.clampSidebar(sidebarWidth), alignment: .leading)
                    .clipped()
                    // The grab zone straddles the sidebar's edge; the tint change is the only line, as before.
                    .overlay(alignment: .trailing) {
                        PanelResizeHandle(width: $sidebarWidth, range: MacChrome.sidebarRange, grows: .trailing,
                                          label: "Resize the sidebar")
                            .offset(x: PanelResizeHandle.grab / 2)
                    }
                    .zIndex(1)
                    .transition(.move(edge: .leading))
            }
            main
                .frame(minWidth: 480, maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGFloat.self) { MacLayout.columnWidth(for: $0.size.width) } action: { columnWidth = $0 }
                .environment(\.macColumnWidth, columnWidth)
                .background(Theme.bg)
                .environment(\.macHeader, MacHeaderInsets(leading: sidebarOpen ? 16 : MacChrome.trafficLights + 36,
                                                           trailing: 48))
                // The sidebar toggle by the traffic lights when the sidebar is hidden, the browser toggle on the right.
                .overlay(alignment: .topLeading) {
                    if !sidebarOpen {
                        MacIconButton("sidebar.left", help: "Show sidebar (⌃⌘S)", action: toggleSidebar)
                            .padding(.leading, MacChrome.trafficLights).frame(height: MacChrome.header).padding(.top, 1)
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if connection.browserOffered { MacIconButton("globe", help: browserOpen ? "Hide the browser (⌥⌘B)" : "Show the browser (⌥⌘B)") {
                        withAnimation(Motion.standard) { browserOpen.toggle(); if browserOpen { logOpen = false } }
                    }
                    .padding(.trailing, 12).frame(height: MacChrome.header).padding(.top, 1) }
                }
                .overlay(alignment: .top) { VStack(spacing: 0) { ConnectionBanner(); TalkPill() }.padding(.top, MacChrome.header + MacChrome.headerGap) }
            if logOpen {
                PanelDivider(width: $logWidth)
                SessionLogPanel(controller: store.current, close: { withAnimation(Motion.standard) { logOpen = false } })
                    .frame(width: logWidth)
                    .transition(.move(edge: .trailing))
            } else if browserOpen, connection.browserOffered {
                PanelDivider(width: $browserWidth)
                SteelPanel()
                    .frame(width: browserWidth)
                    .transition(.move(edge: .trailing))
            }
        }
        .ignoresSafeArea(.container, edges: .top)
        .background(Theme.bg)
        .overlay {
            if paletteOpen {
                CommandPalette(openPanel: { webPage = $0; page = nil }, show: { show($0) }, toggleSidebar: toggleSidebar,
                               leavePage: { page = nil; webPage = nil; chatProject = nil }, close: { paletteOpen = false })
                    // The scrim covers the header row under the traffic lights too.
                    .ignoresSafeArea()
            }
        }
        .background(HostWindow.Reader(host: host))
        .onReceive(NotificationCenter.default.publisher(for: .vertexCommandPalette)) { _ in
            if host.isFront { paletteOpen.toggle() }
        }
        .navigationTitle(store.current?.title ?? "Vertex")
        .alert("Something went wrong", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(store.lastError ?? "") }
        .onReceive(NotificationCenter.default.publisher(for: .vertexNewSession)) { _ in
            guard host.isFront else { return }
            page = nil; webPage = nil; chatProject = nil
        }
        .onReceive(NotificationCenter.default.publisher(for: .vertexShowSheet)) { n in
            // Every window hears it: only the one in front opens the page.
            if host.isFront, let s = n.object as? RootView.Sheet { show(s) }
        }
        .onChange(of: store.current?.sessionId) { _, id in
            if id != nil { page = nil; webPage = nil; chatProject = nil; codeStart = nil }
            followSession()
        }
        // A plugin removed since: its page closes.
        .onChange(of: FeatureAvailability.shared.states) { _, _ in
            if let p = page, !p.isOffered(FeatureAvailability.shared) { page = nil }
        }
        // A session's preset can arrive after it opens (session/control): follow it then too.
        .onChange(of: store.current?.status.agentPreset) { _, _ in followSession() }
        // Whether this harness offers its Steel panel to this account (the globe).
        .task(id: "\(store.auth.state == .signedIn)|\(store.account?.login ?? "")") { await SteelAvailability.shared.check(store) }
    }

    @ViewBuilder private var main: some View {
        if let w = webPage {
            // The web app's own panel, at desktop width, under the page header.
            WebPanelView(label: w)
                .macPageHeader(w)
                .environment(\.macPageClose, { webPage = nil })
                .padding(.top, MacChrome.header)
                .overlay(alignment: .top) { MacTitlebarArea().frame(height: MacChrome.header) }
                .onExitCommand { webPage = nil }
                .id("web:" + w)
        } else if let p = page {
            MacPage(page: p, close: { page = nil }) {
                switch p {
                case .settings: SettingsView()
                case .workspaces: WorkspacePicker(onPick: { _ in page = nil })
                case .jobs: JobsView()
                case .plugins: PluginsView()
                case .connectors: ConnectorsView()
                case .sparks: SparksView()
                case .studio: StudioView()
                case .voice: VoiceView()
                case .train: TrainView()
                case .knowledge: KnowledgeView()
                case .redteam: RedTeamView()
                case .missions: EmptyView()
                case .compute: ComputeView()
                case .today: TodayView()
                case .investigations: InvestigationsView()
                case .nod: NodView()
                case .openbot: OpenBotView()
                case .computer: ComputerView()
                case .capabilities: CapabilitiesView()
                case .runners: RunnersView()
                case .automation: AutomationTasksView(onOpen: { sid in page = nil; store.open(sid) })
                case .archived: ArchivedView(onOpen: { sid in page = nil; store.open(sid) })
                case .projects: MacProjectsView(newChat: { project in newChat(in: project) }, newCode: { start in newCode(start) })
                case .artifacts: MacArtifactsView()
                }
            }
            .id(p)
        } else if let c = store.current {
            ChatView(controller: c, openDrawer: toggleSidebar, newSession: { store.closeCurrent() })
                .id(c.sessionId)
        } else if let p = chatProject {
            NewSessionView(openDrawer: toggleSidebar, style: .chat, project: p, clearProject: { chatProject = nil })
                .id("project:" + p.id)
        } else if newStyle == .code {
            // The environment and source menus sit below the composer.
            MacNewSessionView(openDrawer: toggleSidebar, start: codeStart)
                .id(codeStart.map { "project-code:" + $0.id.uuidString } ?? "code")
        } else {
            NewSessionView(openDrawer: toggleSidebar, style: newStyle)
                .id(newStyle)
        }
    }

    private var newStyle: NewSessionView.Style {
        ChatModeAvailability.shared.offered && mode == .chat ? .chat : .code
    }

    /// Opening a session moves the switch to its mode, as the web does. A
    /// subagent thread keeps its parent's mode.
    private func followSession() {
        guard ChatModeAvailability.shared.offered, let c = store.current, c.subagent == nil else { return }
        let preset = c.status.agentPreset ?? store.sessions[c.sessionId]?.agentPreset
        // A session the list knows without a preset runs the default one: a code session.
        // Unknown yet (opened from a link before the list has it): wait for its preset.
        guard preset != nil || store.sessions[c.sessionId] != nil else { return }
        let m: MacMode = preset == ChatMode.preset ? .chat : .code
        if m != mode { mode = m }
    }

    /// A new chat in a project: Chat mode's new chat screen, with the project's chip.
    private func newChat(in p: HarnessProject) {
        page = nil; webPage = nil
        store.closeCurrent()
        if mode != .chat { mode = .chat }
        chatProject = p
    }

    /// A code session from a project: Code mode's new session screen, from the project's repository.
    private func newCode(_ start: ProjectCodeStart) {
        page = nil; webPage = nil
        store.closeCurrent()
        chatProject = nil
        if mode != .code { mode = .code }
        codeStart = start
    }

    static var initialPage: RootView.Sheet? {
        #if DEBUG
        if let raw = UserDefaults.standard.string(forKey: "VertexSnapshotPage") { return RootView.Sheet(rawValue: raw) }
        #endif
        return nil
    }

    /// Settings is its own window; the other sidebar entries are pages.
    private func show(_ s: RootView.Sheet) {
        guard s.isOffered(FeatureAvailability.shared) else { return }
        if s == .settings { openSettings() } else { page = s; webPage = nil }
    }

    private func toggleSidebar() {
        withAnimation(Motion.standard) { sidebarOpen.toggle() }
    }
}

/// The plugin stylesheets set their own maximum width and inner padding.
/// Share the result with the header, filters, scroll content and pushed pages.
struct MacPageMetrics: Equatable {
    let width: CGFloat
    let gutter: CGFloat
    let heading: CGFloat
    let available: CGFloat

    init(_ page: RootView.Sheet? = nil, available: CGFloat = MacLayout.page) {
        self.available = available
        let responsive = min(48, max(16, available * 0.04))
        switch page {
        case .projects: (width, gutter, heading) = (1080, available < 720 ? 16 : 32, 28)
        case .artifacts: (width, gutter, heading) = (1080, 24, 28)
        case .knowledge: (width, gutter, heading) = (1080, available < 720 ? 16 : 24, 25)
        case .automation, .studio: (width, gutter, heading) = (1080, responsive, 20)
        case .train: (width, gutter, heading) = (1180, responsive, 20)
        case .sparks: (width, gutter, heading) = (1480, responsive, 20)
        case .voice: (width, gutter, heading) = (.infinity, available <= 760 ? 16 : 32, 24)
        case .compute: (width, gutter, heading) = (1280, 24, 24)
        case .investigations: (width, gutter, heading) = (1100, 24, 24)
        case .today: (width, gutter, heading) = (1060, 24, 24)
        default: (width, gutter, heading) = (MacLayout.page, MacLayout.gutter, 28)
        }
    }

    var contentWidth: CGFloat { max(0, min(available, width) - 2 * gutter) }
}

private enum MacPageMetricsKey: EnvironmentKey {
    static let defaultValue = MacPageMetrics()
}

extension EnvironmentValues {
    var macPageMetrics: MacPageMetrics {
        get { self[MacPageMetricsKey.self] }
        set { self[MacPageMetricsKey.self] = newValue }
    }
}

/// A sidebar page in the main area. Its phone toolbar (Done, the + menu, the
/// search drawer) is left out on the Mac; each page draws its header
/// (`macPageHeader`) in its content instead.
struct MacPage<Content: View>: View {
    var page: RootView.Sheet
    var close: () -> Void
    @ViewBuilder var content: Content
    var body: some View {
        GeometryReader { geometry in
            Group {
                if page.hasOwnMacHeader {
                    content
                } else {
                    nativeBody.macPageHeader(page.macTitle, subtitle: page.macSubtitle)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .environment(\.macPageMetrics, MacPageMetrics(page, available: geometry.size.width))
        }
        .environment(\.macPageClose, close)
        .scrollIndicators(.never)
        .font(Typo.body)
        .foregroundStyle(Theme.ink)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bg)
        .padding(.top, MacChrome.header)
        // The band above the page header stands in for the hidden title bar.
        .overlay(alignment: .top) { MacTitlebarArea().frame(height: MacChrome.header) }
        .onExitCommand(perform: close)
    }

    @ViewBuilder private var nativeBody: some View {
        switch page {
        case .archived:
            content // PageList supplies the margins.
        default:
            content
                .macPageForm()
        }
    }
}

extension RootView.Sheet {
    /// Pages that draw their own header (search, actions, filters).
    var hasOwnMacHeader: Bool {
        self == .automation || self == .sparks || self == .studio || self == .voice || self == .train || self == .connectors
            || self == .projects || self == .artifacts || self == .plugins || self == .knowledge || self == .capabilities
            || self == .nod || self == .openbot || self == .computer || self == .today || self == .workspaces || self == .compute || self == .jobs
    }
    var macTitle: String {
        switch self {
        case .settings: "Settings"
        case .workspaces: "Workspaces"
        case .jobs: "Jobs"
        case .plugins: "Plugins"
        case .connectors: "Connectors"
        case .sparks: "Sparks"
        case .studio: "Studio"
        case .voice: "Voice"
        case .train: "Train"
        case .knowledge: "Knowledge"
        case .redteam: "Red team"
        case .missions: "Missions"
        case .compute: "Compute"
        case .today: "Today"
        case .investigations: "Investigations"
        case .nod: "Nod"
        case .openbot: "OpenBot"
        case .computer: "Computer"
        case .capabilities: "Capabilities"
        case .runners: "Runners & previews"
        case .automation: "Automation tasks"
        case .archived: "Archived"
        case .projects: "Projects"
        case .artifacts: "Artifacts"
        }
    }
    var macSubtitle: String? {
        switch self {
        case .workspaces: "Folders on the host where sessions run."
        case .jobs: "Background commands the agent started."
        case .plugins: "Install, enable, and configure plugins."
        case .connectors: "MCP servers the agent can use."
        case .archived: "Sessions you archived. Unarchive to bring one back."
        default: nil
        }
    }
}


/// The room the window chrome takes around a screen's header row.
struct MacHeaderInsets: Equatable {
    var leading: CGFloat = 16
    var trailing: CGFloat = 16
}

private struct MacHeaderKey: EnvironmentKey { static let defaultValue = MacHeaderInsets() }

extension EnvironmentValues {
    var macHeader: MacHeaderInsets {
        get { self[MacHeaderKey.self] }
        set { self[MacHeaderKey.self] = newValue }
    }
}

/// The browser panel's left edge: a hairline that resizes the panel when dragged.
private struct PanelDivider: View {
    @Binding var width: Double

    var body: some View {
        Rectangle().fill(Theme.hairline).frame(width: 1)
            .overlay {
                PanelResizeHandle(width: $width, range: 360...1100, grows: .leading, label: "Resize the panel")
            }
    }
}

/// An invisible grab zone that resizes a panel when dragged, with the
/// left-right resize cursor over it. It is an AppKit view and not a SwiftUI
/// gesture: the title bar is hidden and the content runs under it, so a
/// SwiftUI drag on a clear area also moved the whole window. This view says
/// it cannot move the window, tracks the mouse itself in screen coordinates
/// (the handle moves with the edge it drags, so its own coordinates would
/// feed the move back into the drag), and owns its cursor rect.
struct PanelResizeHandle: View {
    /// Which way the panel grows when the handle is dragged.
    enum Grows { case leading, trailing }

    static let grab: CGFloat = 8

    @Binding var width: Double
    var range: ClosedRange<Double>
    var grows: Grows
    var label: String

    var body: some View {
        Grip(width: $width, range: range, grows: grows)
            .frame(width: Self.grab)
            .frame(maxHeight: .infinity)
            .accessibilityElement()
            .accessibilityLabel(label)
    }

    /// The width after dragging `dx` points from `start`, kept in `range`.
    static func resized(from start: Double, by dx: Double, grows: Grows, range: ClosedRange<Double>) -> Double {
        let w = grows == .trailing ? start + dx : start - dx
        return min(range.upperBound, max(range.lowerBound, w))
    }

    private struct Grip: NSViewRepresentable {
        @Binding var width: Double
        var range: ClosedRange<Double>
        var grows: Grows

        func makeNSView(context: Context) -> GripView { update(GripView()) }
        func updateNSView(_ view: GripView, context: Context) { _ = update(view) }

        private func update(_ view: GripView) -> GripView {
            let binding = $width, range = range, grows = grows
            view.current = { min(range.upperBound, max(range.lowerBound, binding.wrappedValue)) }
            view.apply = { start, dx in
                binding.wrappedValue = PanelResizeHandle.resized(from: start, by: dx, grows: grows, range: range)
            }
            return view
        }
    }

    final class GripView: NSView {
        var current: () -> Double = { 0 }
        var apply: (Double, Double) -> Void = { _, _ in }
        private var startX: CGFloat?
        private var startWidth: Double = 0

        override var mouseDownCanMoveWindow: Bool { false }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

        override func resetCursorRects() {
            addCursorRect(bounds, cursor: .resizeLeftRight)
        }

        override func mouseDown(with event: NSEvent) {
            startX = NSEvent.mouseLocation.x
            startWidth = current()
            NSCursor.resizeLeftRight.set()
        }

        override func mouseDragged(with event: NSEvent) {
            guard let startX else { return }
            // Keep the cursor while the mouse runs ahead of the edge.
            NSCursor.resizeLeftRight.set()
            apply(startWidth, Double(NSEvent.mouseLocation.x - startX))
        }

        override func mouseUp(with event: NSEvent) {
            startX = nil
            window?.invalidateCursorRects(for: self)
        }
    }
}

/// The window a view sits in, read once AppKit puts the view in it.
@MainActor
final class HostWindow {
    weak var window: NSWindow?

    /// The key window, or the main one while a sheet or a panel holds the
    /// keyboard. Unknown yet: true, as before windows were told apart.
    var isFront: Bool {
        guard let window else { return true }
        return window.isKeyWindow || window.isMainWindow
    }

    struct Reader: NSViewRepresentable {
        let host: HostWindow

        func makeNSView(context: Context) -> NSView {
            let probe = Probe()
            probe.host = host
            return probe
        }

        func updateNSView(_ view: NSView, context: Context) {
            (view as? Probe)?.host = host
            if let w = view.window { host.window = w }
        }

        final class Probe: NSView {
            weak var host: HostWindow?
            override func viewDidMoveToWindow() {
                super.viewDidMoveToWindow()
                if let window { host?.window = window }
            }
        }
    }
}

extension Notification.Name {
    /// Menu commands open the same sheets as the sidebar.
    static let vertexShowSheet = Notification.Name("vertex.showSheet")
    /// The menu bar's New, New Chat and New Code Session: leave any page for the new-session screen.
    static let vertexNewSession = Notification.Name("vertex.newSession")
}
