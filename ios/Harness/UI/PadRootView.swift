#if os(iOS)
import SwiftUI

/// iPad sizes. The 13-inch iPad Pro is 1032 x 1376 pt: in landscape the
/// sidebar and a readable chat column fit side by side with room to spare.
enum PadLayout {
    /// The sessions sidebar: the phone drawer's content at a fixed width.
    static let sidebarWidth: CGFloat = 340
    /// The chat column (transcript, composer, cards) in the detail area.
    static let column: CGFloat = 760
}

private struct PadLayoutKey: EnvironmentKey { static let defaultValue = false }
private struct PadBrowserKey: EnvironmentKey { static let defaultValue: PadBrowserToggle? = nil }

/// The header's browser button on the iPad: whether the panel shows, and the toggle.
struct PadBrowserToggle {
    var open: Bool
    var toggle: () -> Void
}
private struct PadSidebarOpenKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
    /// True under the iPad layout (regular width): screens center a column
    /// and the header shows the sidebar toggle instead of the drawer button.
    var padLayout: Bool {
        get { self[PadLayoutKey.self] }
        set { self[PadLayoutKey.self] = newValue }
    }

    /// The browser panel's toggle, under the iPad layout only.
    var padBrowser: PadBrowserToggle? {
        get { self[PadBrowserKey.self] }
        set { self[PadBrowserKey.self] = newValue }
    }

    /// Whether the iPad sidebar is showing (for the toggle's label).
    var padSidebarOpen: Bool {
        get { self[PadSidebarOpenKey.self] }
        set { self[PadSidebarOpenKey.self] = newValue }
    }
}

/// The iPad window, laid out like the Mac app: the sessions sidebar on the
/// left (the phone drawer, always there), the chat or new session in the
/// detail area, and the drawer's pages (Automation tasks, Plugins, Sparks...)
/// opening in the detail area instead of sheets. Settings stays a sheet.
/// A hardware keyboard gets the usual shortcuts (hold Command to list them).
struct PadRootView: View {
    @Environment(HarnessStore.self) private var store
    @AppStorage("pad.sidebarOpen") private var sidebarOpen = true
    /// A drawer page shown in the detail area instead of the chat.
    @State private var page: RootView.Sheet?
    /// A web-only sidebar entry (Red Team, Shortcut Extensions...) shown in the detail area.
    @State private var webPage: String?
    @State private var showSettings = false
    /// The project a new chat starts in, from a project's New chat.
    @State private var chatProject: HarnessProject?
    /// A code session started from a project's page.
    @State private var codeStart: ProjectCodeStart?
    /// The remote Steel browser on the right (PadBrowserPanel).
    @AppStorage("pad.browserOpen") private var browserOpen = false
    @AppStorage(PadBrowser.widthKey) private var browserWidth = PadBrowser.defaultWidth
    @State private var windowWidth: CGFloat = 1376

    /// Whether sidebar, chat and browser fit side by side (landscape, not portrait).
    private var threePanesFit: Bool {
        Double(windowWidth) - PadBrowser.minDetail - Double(PadLayout.sidebarWidth) >= PadBrowser.minWidth
    }

    /// Where they do not fit, the open browser takes the sidebar's place. Worked
    /// out on every layout, so it also holds after a rotation or a relaunch.
    private var showSidebar: Bool { sidebarOpen && (!browserOpen || threePanesFit) }

    /// The widest the browser can be while the chat keeps its minimum room.
    private var browserMax: Double {
        Double(windowWidth) - PadBrowser.minDetail - (showSidebar ? Double(PadLayout.sidebarWidth) : 0)
    }

    var body: some View {
        HStack(spacing: 0) {
            if showSidebar {
                DrawerView(open: { sid in leavePage(); store.open(sid) },
                           newSession: { leavePage(); store.closeCurrent() },
                           openPanel: { webPage = $0; page = nil },
                           show: { show($0) },
                           openProject: { id in store.projectIndex.openRequest = id; show(.projects) })
                    .frame(width: PadLayout.sidebarWidth)
                    .overlay(alignment: .trailing) {
                        Rectangle().fill(Theme.hairline).frame(width: 0.5).ignoresSafeArea()
                    }
                    .transition(.move(edge: .leading))
            }
            detail
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.bg.ignoresSafeArea())
                .overlay(alignment: .top) { ConnectionBanner() }
            if browserOpen {
                PadPanelDivider(width: $browserWidth, maxWidth: max(PadBrowser.minWidth, browserMax))
                PadBrowserPanel(close: toggleBrowser)
                    .frame(width: max(PadBrowser.minWidth, min(browserWidth, browserMax)))
                    .transition(.move(edge: .trailing))
            }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { windowWidth = $0 }
        .background(Theme.bg.ignoresSafeArea())
        .environment(\.padLayout, true)
        .environment(\.padSidebarOpen, showSidebar)
        .environment(\.padBrowser, PadBrowserToggle(open: browserOpen, toggle: toggleBrowser))
        .background { shortcuts }
        .sheet(isPresented: $showSettings) { SettingsView().dsSheet() }
        .onChange(of: store.current?.sessionId) { _, id in if id != nil { leavePage() } }
        // A plugin removed since: its page closes.
        .onChange(of: FeatureAvailability.shared.states) { _, _ in
            if let p = page, !p.isOffered(FeatureAvailability.shared) { leavePage() }
        }
        .onAppear(perform: demo)
        .alert("Something went wrong", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(store.lastError ?? "") }
    }

    @ViewBuilder private var detail: some View {
        if let w = webPage {
            WebPanelView(label: w)
                .environment(\.macPageClose, { webPage = nil })
                .id("web:" + w)
        } else if let p = page {
            Group {
                switch p {
                case .settings: SettingsView()
                case .workspaces: WorkspacePicker(onPick: { _ in leavePage() })
                case .jobs: JobsView()
                case .plugins: PluginsView()
                case .connectors: ConnectorsView()
                case .sparks: SparksView()
                case .studio: StudioView()
                case .voice: VoiceView()
                case .train: TrainView()
                case .knowledge: KnowledgeView()
                case .redteam: RedTeamView()
                case .compute: ComputeView()
                case .today: TodayView()
                case .investigations: InvestigationsView()
                case .nod: NodView()
                case .capabilities: CapabilitiesView()
                case .runners: RunnersView()
                case .automation: AutomationTasksView(onOpen: { sid in leavePage(); store.open(sid) })
                case .archived: ArchivedView(onOpen: { sid in leavePage(); store.open(sid) })
                case .projects:
                    ProjectsTabView(openDrawer: toggleSidebar, newChat: { p in
                        leavePage(); store.closeCurrent(); chatProject = p
                    }, newCode: { start in
                        leavePage(); store.closeCurrent(); codeStart = start
                    }, switchTab: { t in
                        // The app bar inside a project: Artifacts is its page, Chat and Code the new session.
                        if t == .artifacts { page = .artifacts } else { leavePage(); store.closeCurrent() }
                    })
                case .artifacts: ArtifactsTabView(openDrawer: toggleSidebar)
                }
            }
            // Done goes back to the chat instead of dismissing a sheet.
            .environment(\.macPageClose, { leavePage() })
            .toggleStyle(DSToggleStyle())
            .id(p)
        } else if let c = store.current {
            ChatView(controller: c, openDrawer: toggleSidebar, newSession: { store.closeCurrent() })
                .id(c.sessionId)
        } else if let p = chatProject {
            NewSessionView(openDrawer: toggleSidebar, style: .chat, project: p, clearProject: { chatProject = nil })
                .id(p.id)
        } else if let start = codeStart {
            NewSessionView(openDrawer: toggleSidebar, start: start)
                .id(start.id)
        } else {
            NewSessionView(openDrawer: toggleSidebar)
        }
    }

    /// Hardware keyboard shortcuts. Invisible buttons, so they also show in
    /// the list iPadOS displays while Command is held.
    private var shortcuts: some View {
        Group {
            Button("New Session") { leavePage(); store.closeCurrent() }
                .keyboardShortcut("n", modifiers: .command)
            Button(showSidebar ? "Hide Sidebar" : "Show Sidebar", action: toggleSidebar)
                .keyboardShortcut("s", modifiers: [.command, .control])
            Button(browserOpen ? "Hide Browser" : "Show Browser", action: toggleBrowser)
                .keyboardShortcut("b", modifiers: [.command, .option])
            Button("Settings") { showSettings = true }
                .keyboardShortcut(",", modifiers: .command)
            if FeatureAvailability.shared.offers(.automations) {
                Button("Automation Tasks") { show(.automation) }
                    .keyboardShortcut("1", modifiers: [.command, .shift])
            }
            Button("Archived Sessions") { show(.archived) }
                .keyboardShortcut("2", modifiers: [.command, .shift])
        }
        .opacity(0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// Settings is a sheet; the other drawer entries are pages in the detail area.
    private func show(_ s: RootView.Sheet) {
        guard s.isOffered(FeatureAvailability.shared) else { return }
        if s == .settings { showSettings = true } else { page = s; webPage = nil }
    }

    private func leavePage() { page = nil; webPage = nil; chatProject = nil; codeStart = nil }

    private func toggleSidebar() {
        UIApplication.dismissKeyboard()
        withAnimation(Motion.standard) {
            if showSidebar {
                sidebarOpen = false
            } else {
                sidebarOpen = true
                // Portrait has no room for all three: the sidebar wins over the browser.
                if browserOpen && !threePanesFit { browserOpen = false }
            }
        }
    }

    private func toggleBrowser() {
        // In portrait the browser hides the sidebar (showSidebar) without
        // forgetting it: closing the browser or turning to landscape brings it back.
        withAnimation(Motion.standard) { browserOpen.toggle() }
    }

    /// Debug screenshots: -HarnessDemoScreen picks the page, as on the phone.
    private func demo() {
        guard Demo.isOn else { return }
        // Set on every demo launch: the sidebar state is stored, so a
        // "nosidebar" run would otherwise hide it in every later launch.
        sidebarOpen = Demo.screen != "nosidebar"
        browserOpen = Demo.screen == "browser"
        guard let screen = Demo.screen else { return }
        switch screen {
        case "settings": showSettings = true
        case "tab-projects": page = .projects
        case "nosidebar", "browser": break
        case "project-code", "project-threads", "project-artifacts":
            #if DEBUG
            store.projectIndex.openRequest = Demo.projects.first?.id
            #endif
            page = .projects
        default:
            if let s = RootView.Sheet(rawValue: screen), s != .settings { page = s }
        }
    }
}
#endif
