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
    /// The iPhone's tabs (Chat, Code, Projects, Artifacts) as the sidebar's first rows,
    /// as the Claude app on the iPad: the detail area shows the picked one.
    @State private var tab: PhoneTab = .chat
    /// The Code tab's new session screen, the environment it starts in and the bar's draft.
    @State private var composingCode = false
    @State private var codeEnvironment: HarnessEnvironment?
    @State private var codeDraft: CodeDraft?
    @State private var codeDraftId = UUID()
    /// The remote Steel browser on the right (PadBrowserPanel).
    @AppStorage("pad.browserOpen") private var browserOpen = false
    @AppStorage(PadBrowser.widthKey) private var browserWidth = PadBrowser.defaultWidth
    @State private var windowWidth: CGFloat = 1376

    /// The iPhone Duo opened like a book: the fold between the left and right pages.
    @State private var hinge: DuoHinge?

    /// The sidebar's width: the left page on an open Duo, narrower on another wide iPhone.
    private var sidebarWidth: CGFloat {
        if let hinge { return hinge.minX }
        return DuoLayout.isPhone ? DuoLayout.sidebarWidth(window: windowWidth) : PadLayout.sidebarWidth
    }

    /// Whether sidebar, chat and browser fit side by side (landscape, not portrait).
    /// Never on the Duo's two pages: the browser takes the sidebar's page there.
    private var threePanesFit: Bool {
        guard hinge == nil else { return false }
        return Double(windowWidth) - PadBrowser.minDetail - Double(sidebarWidth) >= PadBrowser.minWidth
    }

    /// Where they do not fit, the open browser takes the sidebar's place. Worked
    /// out on every layout, so it also holds after a rotation or a relaunch.
    private var showSidebar: Bool { sidebarOpen && (!browserOpen || threePanesFit) }

    /// The widest the browser can be while the chat keeps its minimum room.
    private var browserMax: Double {
        Double(windowWidth) - PadBrowser.minDetail - (showSidebar ? Double(sidebarWidth) : 0)
    }

    var body: some View {
        Group {
            if let hinge { book(hinge) } else { columns }
        }
        .readsDuoHinge($hinge)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { windowWidth = $0 }
        .background(Theme.bg.ignoresSafeArea())
        .environment(\.padLayout, true)
        .environment(\.padSidebarOpen, showSidebar)
        .environment(\.padBrowser, PadBrowserToggle(open: browserOpen, toggle: toggleBrowser))
        .background { shortcuts }
        .sheet(isPresented: $showSettings) { SettingsView().dsSheet() }
        // Also at launch: a conversation restored before the sidebar appears picks its tab too.
        .onChange(of: store.current?.sessionId, initial: true) { old, id in
            guard let id else { return }
            if old != id {
                leavePage()
                // Consume a Code launch as soon as its conversation opens (as the iPhone).
                composingCode = false; codeStart = nil; codeDraft = nil
            }
            // The sidebar shows where the open conversation belongs.
            guard let s = store.sessions[id] else { return }
            let t = PhoneTab.shown(store.kind(of: s) == .chat ? .chat : .code, FeatureAvailability.shared)
            if tab != t && tab != .projects { tab = t }
        }
        // A project chat or thread opens inside its project, on Projects (ProjectRouting), as on the iPhone.
        .task(id: store.current?.sessionId) {
            guard let c = store.current, c.subagent == nil else { return }
            guard let place = await ProjectRouting.place(of: c.sessionId, store: store),
                  store.current?.sessionId == c.sessionId else { return }
            store.closeCurrent()
            store.projectIndex.openThread = place.threadId
            store.projectIndex.openRequest = place.projectId
            leavePage()
            tab = .projects
        }
        // A plugin removed since: its page closes, and its tab goes (the first tab left shows).
        .onChange(of: FeatureAvailability.shared.states, initial: true) { _, _ in
            if let p = page, !p.isOffered(FeatureAvailability.shared) { leavePage() }
            let shown = PhoneTab.shown(tab, FeatureAvailability.shared)
            if shown != tab { tab = shown }
        }
        .onAppear(perform: demo)
        .alert("Something went wrong", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(store.lastError ?? "") }
    }

    /// The iPad (and a wide iPhone with no fold): sidebar, chat, then the browser on the right.
    private var columns: some View {
        HStack(spacing: 0) {
            if showSidebar {
                sidebar
                    .frame(width: sidebarWidth)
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
    }

    /// The open iPhone Duo: two pages split at the fold. The left page holds the
    /// sidebar, or the browser while it is open; the chat fills the right page,
    /// and both pages when the left one is hidden.
    private func book(_ hinge: DuoHinge) -> some View {
        HStack(spacing: 0) {
            if browserOpen {
                PadBrowserPanel(close: toggleBrowser)
                    .frame(width: hinge.minX)
                    .transition(.move(edge: .leading))
                DuoCrease(width: hinge.maxX - hinge.minX)
            } else if showSidebar {
                sidebar
                    .frame(width: hinge.minX)
                    .transition(.move(edge: .leading))
                DuoCrease(width: hinge.maxX - hinge.minX)
            }
            detail
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.bg.ignoresSafeArea())
                .overlay(alignment: .top) { ConnectionBanner() }
        }
    }

    private var sidebar: some View {
        DrawerView(open: { sid in leavePage(); store.open(sid) },
                   newSession: { newSession() },
                   openPanel: { webPage = $0; page = nil },
                   show: { show($0) }, tabbed: true, mode: drawerMode,
                   openProject: { id in openProject(id) },
                   padTabs: true, padTab: tabRowSelection, selectTab: { select($0) })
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
                case .openbot: OpenBotView()
                case .capabilities: CapabilitiesView()
                case .runners: RunnersView()
                case .automation: AutomationTasksView(onOpen: { sid in leavePage(); store.open(sid) })
                case .archived: ArchivedView(onOpen: { sid in leavePage(); store.open(sid) })
                // Tabs, not pages (show(_:) picks the tab); kept for a stored or demo page.
                case .projects, .artifacts: tabContent(p == .projects ? .projects : .artifacts)
                }
            }
            // Done goes back to the chat instead of dismissing a sheet.
            .environment(\.macPageClose, { leavePage() })
            .toggleStyle(DSToggleStyle())
            .id(p)
        } else if let c = store.current {
            ChatView(controller: c, openDrawer: toggleSidebar, newSession: { newSession() })
                .id(c.sessionId)
        } else {
            tabContent(PhoneTab.shown(tab, FeatureAvailability.shared))
        }
    }

    /// The same screens as the iPhone's tabs, in the detail area.
    @ViewBuilder private func tabContent(_ t: PhoneTab) -> some View {
        switch t {
        case .chat:
            NewSessionView(openDrawer: toggleSidebar, style: .chat,
                           project: chatProject, clearProject: { chatProject = nil })
                .id(chatProject?.id ?? "chat")
        case .projects:
            ProjectsTabView(openDrawer: toggleSidebar, newChat: { p in
                chatProject = p
                withAnimation(Motion.standard) { page = nil; tab = .chat }
            }, newCode: { start in
                codeEnvironment = nil; codeStart = start; codeDraft = nil
                page = nil; tab = .code
                withAnimation(Motion.standard) { composingCode = true }
            }, switchTab: { t in select(t) })
        case .code:
            if composingCode {
                NewSessionView(openDrawer: toggleSidebar, style: .code,
                               back: { withAnimation(Motion.standard) { composingCode = false; codeStart = nil; codeDraft = nil } },
                               initialEnvironment: codeEnvironment, start: codeStart, draft: codeDraft)
                    .id(codeStart.map { $0.id.uuidString } ?? "\(codeEnvironment?.id ?? "default")-\(codeDraftId)")
                    .transition(.move(edge: .trailing))
            } else {
                CodeTabView(openDrawer: toggleSidebar, newSession: { e, draft in
                    codeEnvironment = e; codeStart = nil; codeDraft = draft; codeDraftId = UUID()
                    withAnimation(Motion.standard) { composingCode = true }
                }, showArchived: { show(.archived) })
            }
        case .artifacts:
            ArtifactsTabView(openDrawer: toggleSidebar)
        }
    }

    /// The sidebar's highlighted tab row: the tab on screen, none while a page from More is open.
    private var tabRowSelection: PhoneTab? {
        page == nil && webPage == nil ? PhoneTab.shown(tab, FeatureAvailability.shared) : nil
    }

    /// The Recents the sidebar lists follow the tab, as the iPhone's drawer.
    private var drawerMode: DrawerMode {
        switch tab {
        case .chat: .chat
        case .code: .code
        default: .all
        }
    }

    /// A tab row (or the app bar inside a project): its screen, leaving any open conversation or page.
    private func select(_ t: PhoneTab) {
        UIApplication.dismissKeyboard()
        if store.current != nil { store.closeCurrent() }
        page = nil; webPage = nil
        // Tapping Code again leaves the new session screen, as the iPhone's tab bar.
        if t == .code && tab == .code { composingCode = false; codeStart = nil; codeDraft = nil }
        withAnimation(Motion.standard) { tab = PhoneTab.shown(t, FeatureAvailability.shared) }
    }

    /// The sidebar's New session: the tab's own new screen (a new chat on Chat, Code's composer on Code).
    private func newSession() {
        leavePage(); store.closeCurrent()
        switch PhoneTab.shown(tab, FeatureAvailability.shared) {
        case .code:
            codeEnvironment = nil; codeStart = nil; codeDraft = nil; codeDraftId = UUID()
            withAnimation(Motion.standard) { composingCode = true }
        case .chat: break
        default:
            // Projects and Artifacts start a chat where the chat plugin answers, else a code session.
            let t = PhoneTab.shown(.chat, FeatureAvailability.shared)
            if t == .code { composingCode = true }
            tab = t
        }
    }

    /// A pinned project in the sidebar: the Projects tab, on that project's page.
    private func openProject(_ id: String) {
        store.projectIndex.openThread = nil
        store.projectIndex.openRequest = id
        if store.current != nil { store.closeCurrent() }
        page = nil; webPage = nil
        tab = PhoneTab.shown(.projects, FeatureAvailability.shared)
    }

    /// Hardware keyboard shortcuts. Invisible buttons, so they also show in
    /// the list iPadOS displays while Command is held.
    private var shortcuts: some View {
        Group {
            Button("New Session") { newSession() }
                .keyboardShortcut("n", modifiers: .command)
            // The tabs, in the sidebar's order.
            ForEach(Array(PhoneTab.offered(FeatureAvailability.shared).enumerated()), id: \.element) { i, t in
                Button(t.title) { select(t) }
                    .keyboardShortcut(KeyEquivalent(Character(String(i + 1))), modifiers: .command)
            }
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

    /// Settings is a sheet; Projects and Artifacts are tabs (as on the iPhone); the other
    /// entries of the More menu are pages in the detail area.
    private func show(_ s: RootView.Sheet) {
        guard s.isOffered(FeatureAvailability.shared) else { return }
        switch s {
        case .settings: showSettings = true
        case .projects: select(.projects)
        case .artifacts: select(.artifacts)
        default: page = s; webPage = nil
        }
    }

    private func leavePage() { page = nil; webPage = nil; chatProject = nil }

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
        case "tab-projects", "tab-project", "project-thread": tab = .projects
        case "tab-code": tab = .code
        case "tab-code-new": tab = .code; composingCode = true
        case "tab-artifacts": tab = .artifacts
        case "tab-chat": tab = .chat
        case "nosidebar", "browser": break
        case "project-code", "project-threads", "project-artifacts":
            #if DEBUG
            store.projectIndex.openRequest = Demo.projects.first?.id
            #endif
            tab = .projects
        default:
            if let s = RootView.Sheet(rawValue: screen), s != .settings { page = s }
        }
    }
}
#endif
