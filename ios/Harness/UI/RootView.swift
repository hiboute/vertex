import SwiftUI

/// Drawer on the left, the current chat (or a new session) on the right,
/// the same arrangement as the mockups.
struct RootView: View {
    @Environment(HarnessStore.self) private var store
    @State private var drawerOpen = false
    @State private var drag: CGFloat = 0
    @State private var sheet: Sheet?
    /// A plugin's page, shown where a chat shows (as a chat or a thread), never as a sheet.
    @State private var page: Sheet?

    enum Sheet: String, Identifiable, CaseIterable {
        case settings, workspaces, jobs, plugins, archived, connectors, automation, sparks, studio, voice, train, projects, artifacts, knowledge, runners, capabilities, nod, openbot, computer, investigations, today, compute, redteam, missions
        var id: String { rawValue }

        /// The optional plugin behind a page, nil for the pages every harness has.
        var feature: ServerFeature? {
            switch self {
            case .projects, .knowledge, .capabilities: .projects
            case .artifacts: .artifacts
            case .automation: .automations
            case .today: .workbench
            case .runners: .runners
            case .connectors: .connectors
            default: nil
            }
        }

        /// Whether the page may open: not when its plugin is known missing.
        @MainActor func isOffered(_ availability: FeatureAvailability) -> Bool {
            feature.map { availability.offers($0) } ?? true
        }
    }

    @State private var screenWidth: CGFloat = 440
    private var width: CGFloat { min(Size.drawerMaxWidth, screenWidth * Size.drawerWidthRatio) }

    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The iPhone Duo opened like a book: the fold between its two pages (DuoLayout).
    @State private var hinge: DuoHinge?
    #endif
    /// The open Duo's drawer, put away with the header's sessions button.
    @State private var duoDrawerHidden = false
    /// The open Duo's split between the drawer and the tabs, as a distance from the
    /// fold (0: the drawer ends at the fold). Dragging the divider moves it.
    @AppStorage("duoSplitOffset") private var duoSplit: Double = 0
    @State private var duoSplitDrag: CGFloat = 0
    /// A project's chat and a thread side by side on the open Duo (DuoColumnsKey):
    /// they take both pages, the drawer slides over them as on a phone.
    @State private var duoColumns = false
    /// The Steel browser: on the open Duo's left page in place of the drawer, elsewhere
    /// in the chat's place (as a page, the menu and tab bar staying), never a cover.
    /// `-HarnessDemoOpen duoBrowser` (or `browser`) opens it for the demo screenshots.
    @State private var duoBrowserOpen: Bool = {
        #if DEBUG
        return Demo.openPicker == "duoBrowser" || Demo.openPicker == "browser"
        #else
        return false
        #endif
    }()

    var body: some View {
        #if os(iOS)
        // The iPad at full width or a wide split: a sidebar beside the chat.
        // Narrow splits and Slide Over keep the phone's drawer.
        // The iPhone Duo's inner display is regular width too, but stays an
        // iPhone: the phone's screens, the drawer pinned on the left page.
        if sizeClass == .regular && !DuoLayout.isPhone {
            PadRootView()
        } else if DuoLayout.isPhone {
            phone.environment(\.horizontalSizeClass, .compact)
        } else {
            phone
        }
        #else
        phone
        #endif
    }

    /// The sessions drawer: slid over from the left on a phone, the left page of an open Duo.
    private var drawer: some View {
        #if os(iOS)
        DrawerView(open: { sid in leavePage(); store.open(sid); close() },
                   newSession: { leavePage(); store.closeCurrent(); close() },
                   newSessionClose: { leavePage(); close() },
                   show: { show($0) }, tabbed: true, mode: drawerMode,
                   openProject: { id in openProject(id) },
                   hideSidebar: book == nil ? nil : { hideDuoMenu() },
                   padTabs: true,
                   padTab: store.current == nil ? PhoneTab.shown(tab, FeatureAvailability.shared) : nil,
                   selectTab: { selectFromDrawer($0) })
        #else
        DrawerView(open: { sid in store.open(sid); close() },
                   newSession: { store.closeCurrent(); close() },
                   newSessionClose: { close() },
                   show: { show($0) }, tabbed: true, mode: drawerMode,
                   openProject: { id in openProject(id) })
        #endif
    }

    #if os(iOS)
    /// A tab row of the drawer: the same as tapping that tab in the tab bar, then the drawer closes.
    private func selectFromDrawer(_ t: PhoneTab) {
        leavePage()
        if store.current != nil { store.closeCurrent() }
        if t == tab {
            if t == .code { withAnimation(Motion.standard) { composingCode = false } }
            if t == .projects { projectsHome += 1 }
        } else {
            withAnimation(Motion.standard) { tab = t }
        }
        close()
    }
    #endif

    /// The open Duo's drawer is pinned on its left page, except while a project
    /// shows a thread beside its chat: then it slides over, as on a phone.
    private var pinnedBook: DuoHinge? { duoColumns ? nil : book }

    /// The open iPhone Duo's fold (DuoLayout), nil on any other screen.
    private var book: DuoHinge? {
        #if os(iOS)
        hinge
        #else
        nil
        #endif
    }

    /// The open Duo's drawer width for a split `offset` from the fold: at least
    /// `DuoCrease.minDrawer`, leaving at least `DuoCrease.minMain` to the tabs;
    /// within `DuoCrease.snap` of the fold while dragging, it sticks to the fold.
    private func duoSplitWidth(_ fold: DuoHinge, offset: CGFloat, snaps: Bool = true) -> CGFloat {
        let fit = max(DuoCrease.minDrawer, min(screenWidth - DuoCrease.minMain, fold.minX + offset))
        return snaps && abs(fit - fold.minX) < DuoCrease.snap ? fold.minX : fit
    }

    /// The phone: the drawer slides over from the left edge. On the open iPhone Duo
    /// the drawer is pinned on the left page up to the fold and the tabs fill the
    /// right page (both pages while the drawer is put away). One view tree for both,
    /// so folding or turning the phone keeps the screens' state (a draft being typed).
    private var phoneLayout: some View {
        let pinned = pinnedBook
        let offset = pinned == nil ? max(0, min(width, (drawerOpen ? width : 0) + drag)) : 0
        return HStack(spacing: 0) {
            if let pinned, duoBrowserOpen {
                duoBrowserPage(pinned)
            } else if let pinned, !duoDrawerHidden {
                let split = duoSplitWidth(pinned, offset: duoSplit + duoSplitDrag)
                drawer
                    .frame(width: split)
                    .transition(.move(edge: .leading))
                DuoDivider(width: abs(split - pinned.minX) < 1 ? pinned.maxX - pinned.minX : DuoCrease.divider,
                           label: "Sidebar width",
                           moved: { duoSplitDrag = $0 },
                           ended: { t in
                               var end = duoSplitWidth(pinned, offset: duoSplit + t, snaps: false) - pinned.minX
                               // Near the fold, the split goes back onto it.
                               if abs(end) < DuoCrease.snap { end = 0 }
                               withAnimation(Motion.standard) { duoSplit = end; duoSplitDrag = 0 }
                           },
                           reset: { withAnimation(Motion.standard) { duoSplit = 0 } },
                           step: { s in
                               withAnimation(Motion.standard) { duoSplit = duoSplitWidth(pinned, offset: duoSplit + s) - pinned.minX }
                           })
                    .accessibilityIdentifier("duo.sidebarDivider")
            }
            // On the open Duo (a project's two columns showing) the drawer slides over the
            // pages and dims them, as in Claude, rather than pushing them aside: pushed, the
            // pages left the side strip and its tabs fell back to two bottom bars.
            let over = pinned == nil && book != nil
            let shift = over ? 0 : offset
            ZStack(alignment: .leading) {
                if pinned == nil && !over {
                    Theme.drawerScrim.ignoresSafeArea()

                    drawer
                        .frame(width: width)
                        .offset(x: offset - width)
                }

                main
                    // The fold, for the project's chat and thread columns on the open Duo.
                    .environment(\.duoFold, pinned == nil ? book : nil)
                    .environment(\.duoMenuPinned, pinned != nil && !duoDrawerHidden && !duoBrowserOpen)
                    #if os(iOS)
                    .environment(\.duoBrowser, PadBrowserToggle(open: duoBrowserOpen, toggle: toggleDuoBrowser))
                    #endif
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.bg.ignoresSafeArea())
                    // Closed, the clip reaches past the safe areas so the page's background runs under the
                    // status bar and the home indicator (clipping to the frame showed the drawer's scrim there).
                    .clipShape(RoundedRectangle(cornerRadius: shift > 0 ? Radius.panel : 0, style: .continuous)
                        .inset(by: shift > 0 ? 0 : -200))
                    .shadow(color: .black.opacity(shift > 0 ? 0.08 : 0), radius: 16, x: -2)
                    .overlay {
                        if offset > 0 {
                            Color.black.opacity(0.18 * offset / width).ignoresSafeArea()
                                .onTapGesture { close() }
                                .accessibilityLabel("Close sessions")
                        }
                    }
                    .offset(x: shift)

                if over {
                    drawer
                        .frame(width: width)
                        .background(Theme.bg.ignoresSafeArea())
                        .shadow(color: .black.opacity(offset > 0 ? 0.12 : 0), radius: 16, x: 2)
                        .offset(x: offset - width)
                }
            }
        }
        // Lists on the Code screen also recognize drags. Let an edge swipe
        // open the drawer there without taking over vertical scrolling.
        .simultaneousGesture(
            DragGesture(minimumDistance: 18)
                .onChanged { g in
                    guard pinnedBook == nil else { return }
                    guard drag != 0 || abs(g.translation.width) > abs(g.translation.height) else { return }
                    // Open from the left edge, close from anywhere when open.
                    if !drawerOpen && g.startLocation.x < 32 && drag == 0 { dismissKeyboard() }
                    if drawerOpen || g.startLocation.x < 32 { drag = g.translation.width }
                }
                .onEnded { g in
                    guard drag != 0 else { return }
                    let v = g.predictedEndTranslation.width
                    withAnimation(Motion.slow) {
                        if drawerOpen { drawerOpen = v > -width / 3 } else if g.startLocation.x < 32 { drawerOpen = v > width / 3 }
                        drag = 0
                    }
                }
        )
    }

    @ViewBuilder private var phone: some View {
        phoneLayout
        #if os(iOS)
        .readsDuoHinge($hinge)
        // The side strip's actions sit higher on the inner screen, under its clock.
        .environment(\.duoInner, hinge != nil)
        .onChange(of: hinge) { _, _ in
            // Folded, an open browser moves to the chat's place; opened, to the left page.
            drawerOpen = false; drag = 0
        }
        .onChange(of: duoColumns) { _, _ in drawerOpen = false; drag = 0 }
        .backgroundPreferenceValue(DuoColumnsKey.self) { on in
            Color.clear.onChange(of: on, initial: true) { _, on in withAnimation(Motion.standard) { duoColumns = on } }
        }
        #endif

        .sheet(item: $sheet) { s in
            AppPage(page: s, leave: { sheet = nil }, open: { sid in sheet = nil; store.open(sid); close() })
                .dsSheet()
        }
        .overlay(alignment: .top) { VStack(spacing: 0) { ConnectionBanner(); TalkPill() } }
        // A plugin removed since: its page closes.
        .onChange(of: FeatureAvailability.shared.states) { _, _ in
            if let s = sheet, !s.isOffered(FeatureAvailability.shared) { sheet = nil }
            if let p = page, !p.isOffered(FeatureAvailability.shared) { page = nil }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { screenWidth = $0 }
        .onAppear {
            guard Demo.isOn, let screen = Demo.screen else { return }
            switch screen {
            case "drawer": drawerOpen = true
            #if os(iOS)
            case "nosidebar": duoDrawerHidden = true
            #endif
            case "workspaces": sheet = .workspaces
            case "settings", "user-access", "plugin-setup", "plugin-versions", "theme-everyone", "brand": sheet = .settings
            #if os(iOS)
            case "tab-projects", "tab-project", "project-artifacts", "project-thread": tab = .projects
            case "tab-code": tab = .code
            case "tab-code-new": tab = .code; composingCode = true
            case "tab-artifacts": tab = .artifacts
            case "project-code", "project-threads":
                // A project's page: the first demo project, on the tab the screen names.
                tab = .projects
                #if DEBUG
                store.projectIndex.openRequest = Demo.projects.first?.id
                #endif
            #endif
            default:
                // After the demo's conversation opens, which would close the page.
                if let s = Sheet(rawValue: screen) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { show(s) }
                }
            }
        }
        .alert("Something went wrong", isPresented: Binding(get: { store.lastError != nil }, set: { if !$0 { store.lastError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(store.lastError ?? "") }
    }

    @ViewBuilder private var main: some View {
        #if os(iOS)
        // The tab bar stays under an open conversation too, as the Claude app.
        tabs
        #else
        if let c = store.current {
            ChatView(controller: c, openDrawer: openDrawer, newSession: { store.closeCurrent() })
                .id(c.sessionId)
        } else {
            NewSessionView(openDrawer: openDrawer)
        }
        #endif
    }

    #if os(iOS)
    /// The iPhone's tabs, as the Claude app; an open conversation shows above the bar,
    /// on the tab of its kind (a chat on Chat, a code session on Code).
    @State private var tab: PhoneTab = .chat
    /// The Code tab's new session screen, and the environment it starts in.
    @State private var composingCode = false
    /// Projects tapped again on the bar: the open project (shown inline on the open Duo) closes.
    @State private var projectsHome = 0
    private var showsTabBar: Bool { PhoneTab.showsBar(FeatureAvailability.shared) }
    @State private var codeEnvironment: HarnessEnvironment?
    /// A code session started from a project's page.
    @State private var codeStart: ProjectCodeStart?
    /// The Code tab bar's draft: what the new session screen opens with (and sends at once).
    @State private var codeDraft: CodeDraft?
    @State private var codeDraftId = UUID()
    @State private var keyboardUp = false
    /// Chat: the project a new chat starts in, from a project's New chat.
    @State private var chatProject: HarnessProject?

    /// The app's tab bar: along the bottom, or a column of `vertical` width in the Duo's side strip.
    private func tabBar(vertical: CGFloat?) -> some View {
        PhoneTabBar(tab: $tab, tapped: { _ in
            // Any tab leaves the open conversation or page for that tab's screen.
            leavePage()
            if store.current != nil { store.closeCurrent() }
        }, reselect: { t in
            leavePage()
            // Tapping Code again leaves the new session screen; Projects again, the open project.
            if t == .code { withAnimation(Motion.standard) { composingCode = false } }
            if t == .projects { projectsHome += 1 }
        }, vertical: vertical)
    }

    private var tabs: some View {
        DuoRailReader { rail in
        ZStack(alignment: .bottom) {
            Group {
                if let p = page {
                    // A plugin's page takes the chat's place; the menu and the tab bar stay.
                    AppPage(page: p, leave: { leavePage() }, open: { sid in store.open(sid); close() })
                        .environment(\.macPageClose, { leavePage() })
                        // No Done on a page: the menu button where a sheet has it (none beside the open Duo's
                        // pinned menu, nor on the Duo whose side strip already has it).
                        .environment(\.pageMenu, pinnedBook == nil && rail == nil
                                     ? PageMenuButton(systemName: "line.3.horizontal", label: "Open sessions",
                                                      id: "page.menu", action: { openDrawer() })
                                     : nil)
                        // A page's NavigationStack does not take the inset below, so its composer
                        // (Computer, Nod...) sat under the floating bar: room is left here instead.
                        .padding(.bottom, keyboardUp || !showsTabBar || rail != nil ? 0 : TabMetrics.barHeight + TabMetrics.barBottom)
                        .id(p)
                        .transition(.opacity)
                } else if duoBrowserOpen && pinnedBook == nil {
                    // The Steel browser in the chat's place, like a thread; its close button goes back.
                    PadBrowserPanel(close: { closeDuoBrowser() })
                        .transition(.opacity)
                } else if let c = store.current {
                    ChatView(controller: c, openDrawer: openDrawer, newSession: { store.closeCurrent() })
                        .id(c.sessionId)
                } else {
                switch PhoneTab.shown(tab, FeatureAvailability.shared) {
                case .chat:
                    NewSessionView(openDrawer: openDrawer, style: .chat,
                                   project: chatProject, clearProject: { chatProject = nil })
                case .projects:
                    ProjectsTabView(openDrawer: openDrawer, newChat: { p in
                        chatProject = p
                        withAnimation(Motion.standard) { tab = .chat }
                    }, newCode: { start in
                        codeEnvironment = nil; codeStart = start; codeDraft = nil
                        tab = .code
                        withAnimation(Motion.standard) { composingCode = true }
                    }, switchTab: { t in withAnimation(Motion.standard) { tab = t } }, home: projectsHome)
                case .code:
                    if composingCode {
                        NewSessionView(openDrawer: openDrawer, style: .code,
                                       back: { withAnimation(Motion.standard) { composingCode = false; codeStart = nil; codeDraft = nil } },
                                       initialEnvironment: codeEnvironment, start: codeStart, draft: codeDraft)
                            .id(codeStart.map { $0.id.uuidString } ?? "\(codeEnvironment?.id ?? "default")-\(codeDraftId)")
                            .transition(.move(edge: .trailing))
                    } else {
                        CodeTabView(openDrawer: openDrawer, newSession: { e, draft in
                            codeEnvironment = e; codeStart = nil; codeDraft = draft; codeDraftId = UUID()
                            withAnimation(Motion.standard) { composingCode = true }
                        }, showArchived: { sheet = .archived })
                    }
                case .artifacts:
                    ArtifactsTabView(openDrawer: openDrawer)
                }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Composers and lists end above the floating bar.
            // On the iPhone Duo the bar is in the side strip: nothing to leave room for.
            .safeAreaInset(edge: .bottom) { Color.clear.frame(height: keyboardUp || !showsTabBar || rail != nil ? 0 : TabMetrics.barHeight + TabMetrics.barBottom) }

            if !keyboardUp && showsTabBar && rail == nil {
                tabBar(vertical: nil)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        }
        // The iPhone Duo: the header's actions and the tab bar in the side strip, beside the clock.
        .duoRailHost { rail in
            // Hidden under the keyboard, as the bottom bar is.
            if showsTabBar && !keyboardUp { tabBar(vertical: TabMetrics.railBar(rail)) }
        }
        // A plugin removed since (or known missing at launch): its tab goes, and the bar shows the first tab left.
        .onChange(of: FeatureAvailability.shared.states, initial: true) { _, _ in
            let shown = PhoneTab.shown(tab, FeatureAvailability.shared)
            if shown != tab { tab = shown }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
            // Only a keyboard that takes real room: turning the open iPhone Duo upright and back
            // posts a "will show" for a keyboard frame that never appears, which hid the tabs.
            let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
            let screen = (note.object as? UIScreen)?.bounds ?? UIScreen.main.bounds
            let up = end.height > 120 && end.intersects(screen)
            if up != keyboardUp { withAnimation(Motion.standard) { keyboardUp = up } }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(Motion.standard) { keyboardUp = false }
        }
        .onChange(of: store.current?.sessionId) { _, id in
            guard let id else { return }
            // A conversation opened from the menu replaces the page.
            leavePage()
            // Consume a Code launch as soon as its conversation opens. Waiting
            // for close lets SwiftUI recreate the composer and resend its draft.
            composingCode = false
            codeStart = nil
            codeDraft = nil
            chatProject = nil
            // The bar shows where the open conversation belongs.
            guard let s = store.sessions[id] else { return }
            let t = PhoneTab.shown(store.kind(of: s) == .chat ? .chat : .code, FeatureAvailability.shared)
            if tab != t && tab != .projects { tab = t }
        }
        // A project chat or thread opens inside its project, on the Projects tab (ProjectRouting).
        .task(id: store.current?.sessionId) {
            guard let c = store.current, c.subagent == nil else { return }
            guard let place = await ProjectRouting.place(of: c.sessionId, store: store),
                  store.current?.sessionId == c.sessionId else { return }
            openInProject(place)
        }
    }

    private func openInProject(_ place: ProjectRouting.Place) {
        store.closeCurrent()
        store.projectIndex.openThread = place.threadId
        store.projectIndex.openRequest = place.projectId
        tab = .projects
    }
    #endif

    /// The drawer's Recents follow the tab: chats on Chat, code sessions outside projects on Code.
    private var drawerMode: DrawerMode {
        #if os(iOS)
        switch tab {
        case .chat: .chat
        case .code: .code
        default: .all
        }
        #else
        .all
        #endif
    }

    /// A pinned project from the drawer: the Projects tab, on that project's page.
    private func openProject(_ id: String) {
        leavePage()
        store.projectIndex.openThread = nil
        store.projectIndex.openRequest = id
        #if os(iOS)
        if store.current != nil { store.closeCurrent() }
        tab = .projects
        #else
        show(.projects)
        #endif
        close()
    }

    /// The open Duo's side menu button: puts the pinned menu away, or closes it when slid over.
    private func hideDuoMenu() {
        if duoColumns { close() } else { withAnimation(Motion.slow) { duoDrawerHidden = true } }
    }

    /// The open Duo's browser on the left page, the chat on the right page (iOS only:
    /// the Mac never has a fold).
    @ViewBuilder private func duoBrowserPage(_ pinned: DuoHinge) -> some View {
        #if os(iOS)
        PadBrowserPanel(close: { closeDuoBrowser() })
            .frame(width: pinned.minX)
            .transition(.move(edge: .leading))
        DuoCrease(width: pinned.maxX - pinned.minX, dragging: false)
        #endif
    }

    /// The open Duo's globe: the browser takes the left page, or gives it back to the drawer.
    private func toggleDuoBrowser() {
        if duoBrowserOpen { closeDuoBrowser() } else { withAnimation(Motion.slow) { duoBrowserOpen = true } }
    }

    private func closeDuoBrowser() { withAnimation(Motion.slow) { duoBrowserOpen = false } }

    private func openDrawer() {
        dismissKeyboard()
        #if os(iOS)
        // The open Duo's browser gives the left page back to the drawer.
        if hinge != nil && !duoColumns && duoBrowserOpen {
            withAnimation(Motion.slow) { duoBrowserOpen = false; duoDrawerHidden = false }
            return
        }
        // The open Duo keeps the drawer on its left page: the button puts it away and back.
        if hinge != nil && !duoColumns { withAnimation(Motion.slow) { duoDrawerHidden.toggle() }; return }
        #endif
        withAnimation(Motion.slow) { drawerOpen = true }
    }

    /// The composer keeps focus after sending; the drawer never opens under a keyboard.
    private func dismissKeyboard() { UIApplication.dismissKeyboard() }
    private func close() { withAnimation(Motion.slow) { drawerOpen = false } }

    /// A drawer entry: Projects and Artifacts are the phone's tabs, Settings and the
    /// workspace picker are sheets, every other entry is a page where a chat shows.
    private func show(_ s: Sheet) {
        guard s.isOffered(FeatureAvailability.shared) else { close(); return }
        switch s {
        case .settings, .workspaces:
            sheet = s
        #if os(iOS)
        case .projects, .artifacts:
            leavePage()
            if store.current != nil { store.closeCurrent() }
            tab = s == .projects ? .projects : .artifacts
            close()
        #endif
        default:
            withAnimation(Motion.standard) { page = s; if pinnedBook == nil { duoBrowserOpen = false } }
            close()
        }
    }

    private func leavePage() {
        // The browser in the chat's place goes too; on the open Duo's left page it stays.
        if duoBrowserOpen && pinnedBook == nil { withAnimation(Motion.standard) { duoBrowserOpen = false } }
        guard page != nil else { return }
        withAnimation(Motion.standard) { page = nil }
    }
}

/// Shown while the socket stays down, so a dead connection is never silent. The first
/// seconds are quiet: coming back to the app reconnects at once, and the banner flashed each time.
struct ConnectionBanner: View {
    @Environment(HarnessStore.self) private var store
    @State private var down = false
    private static let grace: Double = 3

    var body: some View {
        banner
            .animation(Motion.standard, value: down)
            .task(id: store.mux.downSince) {
                guard let since = store.mux.downSince else { down = false; return }
                try? await Task.sleep(for: .seconds(max(0, Self.grace + since.timeIntervalSinceNow)))
                if !Task.isCancelled { down = true }
            }
    }

    @ViewBuilder private var banner: some View {
        if store.auth.starting {
            HStack(spacing: Space.s) {
                ProgressView().controlSize(.small)
                Text("Starting your server…").font(Typo.footnoteStrong)
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.06), radius: 8, y: 2)
            .foregroundStyle(Theme.ink)
            .padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .opacity))
            .accessibilityIdentifier("banner.starting")
        } else if down {
            Button { store.mux.kick() } label: {
                Label("Reconnecting… tap to retry", systemImage: "wifi.exclamationmark")
                    .font(Typo.footnoteStrong)
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.06), radius: 8, y: 2)
            }
            .foregroundStyle(Theme.ink)
            .padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }
}

/// The header shared by the new-session and chat screens.
struct TopBar<Center: View>: View {
    var openDrawer: () -> Void
    var newSession: (() -> Void)?
    var trailing: AnyView? = nil
    @ViewBuilder var center: Center

    var body: some View {
        #if os(macOS)
        // The Mac header row, as the Claude desktop app: no toolbar band; the
        // title control on the left, the screen's buttons on the right, leaving
        // room for the traffic lights or sidebar toggle and the browser toggle.
        MacTopBar(center: center, trailing: trailing)
        #else
        phoneBar
        #endif
    }

    #if os(iOS)
    @Environment(\.padLayout) private var pad
    @Environment(\.padSidebarOpen) private var sidebarOpen
    @Environment(\.padBrowser) private var browser
    @Environment(\.duoRail) private var rail
    @Environment(\.duoMenuPinned) private var menuPinned
    @Environment(\.duoInner) private var duoInner
    @Environment(\.duoBrowser) private var duoBrowser
    @Environment(HarnessStore.self) private var store

    /// The iPhone chat's globe: for the chat on screen, where the harness offers its Steel panel.
    private var phoneBrowserOffered: Bool {
        !pad && store.current != nil && SteelAvailability.offered(store)
    }
    #endif

    /// Whether the header has buttons after the title (else the side strip shows none).
    private var hasActions: Bool {
        #if os(iOS)
        trailing != nil || newSession != nil || browser != nil || phoneBrowserOffered
        #else
        trailing != nil || newSession != nil
        #endif
    }

    /// Whether the actions sit in the iPhone Duo's side strip (never on the Mac).
    private var inRail: Bool {
        #if os(iOS)
        rail != nil
        #else
        false
        #endif
    }

    /// The header's buttons after the title: in the row, or in the iPhone Duo's side strip.
    @ViewBuilder private var actions: some View {
        if let trailing { trailing }
        #if os(iOS)
        if let browser {
            // The remote Steel browser beside the chat (PadBrowserPanel).
            IconButton(systemName: "globe",
                       label: browser.open ? "Hide the browser" : "Show the browser", action: browser.toggle)
                .accessibilityIdentifier("pad.browserToggle")
        } else if phoneBrowserOffered, let duoBrowser {
            // The browser on the open Duo's left page beside this chat, else in the chat's place.
            IconButton(systemName: "globe",
                       label: duoBrowser.open ? "Hide the browser" : "Show the browser", action: duoBrowser.toggle)
                .accessibilityIdentifier(duoInner ? "duo.browserToggle" : "phone.browserToggle")
        }
        #endif
        if let newSession {
            IconButton(systemName: "square.and.pencil", label: "New session", action: newSession)
        } else if trailing == nil && !inRail {
            // Keeps the title centered against the menu button.
            Color.clear.frame(width: Size.iconButton, height: Size.iconButton)
        }
    }

    private var phoneBar: some View {
        HStack(spacing: Space.s) {
            #if os(iOS)
            if menuPinned {
                // The open Duo's pinned menu has the sidebar button in its own header.
                EmptyView()
            } else if duoInner {
                IconButton(systemName: "sidebar.left", label: "Show sidebar", action: openDrawer)
                    .accessibilityIdentifier("duo.showSidebar")
            } else if pad {
                // The iPad keeps the sessions in a sidebar: this button shows or hides it.
                IconButton(systemName: "sidebar.left", label: sidebarOpen ? "Hide sidebar" : "Show sidebar", action: openDrawer)
                    .accessibilityIdentifier("pad.sidebarToggle")
                    .clearsWindowControls()
            } else {
                IconButton(systemName: "line.3.horizontal", label: "Open sessions", action: openDrawer)
                    .clearsWindowControls()
            }
            #else
            IconButton(systemName: "line.3.horizontal", label: "Open sessions", action: openDrawer)
            #endif
            Spacer(minLength: 0)
            // The title takes the room the buttons leave before it truncates.
            center.layoutPriority(1)
            Spacer(minLength: 0)
            #if os(iOS)
            if rail == nil { actions }
            #else
            actions
            #endif
        }
        #if os(iOS)
        // The iPhone Duo: the actions go to the side strip, under the clock.
        .duoRailActions(hasActions ? rail : nil) { actions }
        #endif
        .padding(.horizontal, Space.l)
        .padding(.top, Space.xs).padding(.bottom, Space.s)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
        #if os(iOS)
        // Whether this harness offers its Steel panel to this account (the globe).
        .task(id: pad ? "" : store.account?.login ?? "") { if !pad { await SteelAvailability.shared.check(store) } }
        #endif
    }
}

extension View {
    /// The centered content column of the Mac and the iPad; the phone keeps the full width.
    @ViewBuilder func macColumn() -> some View {
        #if os(macOS)
        modifier(MacColumn())
        #else
        modifier(PadColumn())
        #endif
    }
}

#if os(iOS)
/// On the iPad (regular width) chat content keeps a readable column in the
/// middle of the detail area, as the Mac does.
private struct PadColumn: ViewModifier {
    @Environment(\.padLayout) private var pad
    func body(content: Content) -> some View {
        if pad {
            content.frame(maxWidth: PadLayout.column + 2 * Space.xl).frame(maxWidth: .infinity)
        } else {
            content
        }
    }
}
#endif

#if os(macOS)
struct MacTopBar<Center: View>: View {
    var center: Center
    var trailing: AnyView?
    @Environment(\.macHeader) private var insets

    var body: some View {
        HStack(spacing: Space.s) {
            center
            Spacer(minLength: 0)
            if let trailing { trailing.fixedSize().layoutPriority(1) }
        }
        .buttonStyle(.plain)
        .menuStyle(.button)
        .padding(.leading, insets.leading).padding(.trailing, insets.trailing)
        .frame(height: MacChrome.header)
        .padding(.top, 1)
        .macTitlebar()
        .padding(.bottom, MacChrome.headerGap)
    }
}
#endif

#if os(macOS)
/// The same inner edges for headings, filters, forms and scrolling content.
private struct MacPageRail: ViewModifier {
    @Environment(\.macPageMetrics) private var metrics
    let inset: CGFloat

    func body(content: Content) -> some View {
        content.frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, max(0, metrics.gutter - inset))
            .frame(maxWidth: metrics.width)
            .frame(maxWidth: .infinity)
    }
}

struct MacPageHeader<Actions: View>: View {
    @Environment(\.macPageMetrics) private var metrics
    var title: String
    var subtitle: String?
    var search: Binding<String>?
    var searchPrompt = "Search"
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    heading.fixedSize(horizontal: true, vertical: false)
                    Spacer(minLength: 0)
                    controls
                }
                VStack(alignment: .leading, spacing: 10) {
                    heading
                    ViewThatFits(in: .horizontal) {
                        controls
                        WrapRow(spacing: 8, leading: true) {
                            searchField
                            actions
                        }
                    }
                }
            }
            if let subtitle {
                HStack(spacing: 8) {
                    Text(subtitle).font(.ui(size: 13)).foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let help {
                        Image(systemName: "info.circle").font(.ui(size: 10)).foregroundStyle(Theme.tertiary)
                            .help(help).accessibilityLabel(help)
                    }
                }
            }
        }
        .buttonStyle(.ds(.outline, fill: false))
        .padding(.top, 0).padding(.bottom, 10)
        .macPageRail()
        .background(Theme.bg)
    }

    var help: String? = nil

    private var heading: some View {
        Text(title).font(.vertexHeading(metrics.heading)).tracking(-0.28).foregroundStyle(Theme.ink)
            .accessibilityAddTraits(.isHeader).frame(height: 34)
    }

    @ViewBuilder private var searchField: some View {
        if let search {
            HStack(spacing: 7) {
                Image(systemName: "magnifyingglass").font(.ui(size: 12)).foregroundStyle(Theme.tertiary)
                TextField(searchPrompt, text: search).textFieldStyle(.plain).font(.ui(size: 13))
                if !search.wrappedValue.isEmpty {
                    Button { search.wrappedValue = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain).foregroundStyle(Theme.tertiary).accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 10).frame(minWidth: 128, maxWidth: 220, minHeight: 32)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.hairline))
        }
    }

    private var controls: some View {
        HStack(spacing: 12) {
            searchField
            actions.fixedSize(horizontal: true, vertical: false)
        }
    }
}

extension View {
    /// The Mac page header above the content (no-op on the phone).
    func macPageHeader(_ title: String, subtitle: String? = nil, search: Binding<String>? = nil,
                       prompt: String = "Search") -> some View {
        macPageHeader(title, subtitle: subtitle, search: search, prompt: prompt) { EmptyView() }
    }

    func macPageHeader<A: View>(_ title: String, subtitle: String? = nil, search: Binding<String>? = nil,
                                prompt: String = "Search", onlyInPage: Bool = false, @ViewBuilder actions: () -> A) -> some View {
        modifier(MacPageHeaderModifier(header: MacPageHeader(title: title, subtitle: subtitle, search: search,
                                                             searchPrompt: prompt, actions: actions),
                                       onlyInPage: onlyInPage))
    }

    /// One alignment guide for titles, tabs, search, breadcrumbs and page rows.
    func macPageRail(inset: CGFloat = 0) -> some View {
        modifier(MacPageRail(inset: inset))
    }

    /// Lists have a 16 pt inset of their own. Grouped forms also need
    /// a scroll container on Mac or their contents shrink to a centered grid.
    func macPageForm() -> some View {
        formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .macPageRail(inset: 16)
            .frame(maxHeight: .infinity, alignment: .top)
    }

    /// A filter row already includes the shared 16 pt padding.
    func macFilterRow() -> some View {
        macPageRail(inset: Space.l)
    }

}
private struct MacPageHeaderModifier<A: View>: ViewModifier {
    var header: MacPageHeader<A>
    var onlyInPage: Bool
    @Environment(\.macPageClose) private var page

    func body(content: Content) -> some View {
        if onlyInPage && page == nil {
            content
        } else {
            content.safeAreaInset(edge: .top, spacing: 0) { header }
        }
    }
}

/// A screen pushed inside a Mac page: a back chevron and the breadcrumb
/// ("Automation tasks › Daily briefing") above a page title. Only in pages;
/// in sheets and the Settings window the navigation bar keeps its back button.
private struct MacBackHeader: ViewModifier {
    var parent: String
    var title: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var page

    func body(content: Content) -> some View {
        if page != nil {
            content.safeAreaInset(edge: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Button { dismiss() } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left").font(.ui(size: 11, weight: .semibold))
                                Text(parent)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(Theme.secondary)
                        .keyboardShortcut("[", modifiers: .command)
                        .help("Back (⌘[)")
                        Image(systemName: "chevron.right").font(.ui(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
                        Text(title).foregroundStyle(Theme.secondary).lineLimit(1)
                    }
                    .font(.ui(size: 13))
                    Text(title).font(.vertexHeading()).tracking(-0.28).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader).lineLimit(1)
                }
                .padding(.bottom, 12)
                .macPageRail()
                .background(Theme.bg)
            }
        } else {
            content
        }
    }
}

extension View {
    func macBackHeader(_ parent: String, _ title: String) -> some View {
        modifier(MacBackHeader(parent: parent, title: title))
    }
}
#else
extension View {
    func macBackHeader(_ parent: String, _ title: String) -> some View { self }
    func macPageHeader(_ title: String, subtitle: String? = nil, search: Binding<String>? = nil, prompt: String = "Search") -> some View { self }
    func macPageHeader<A: View>(_ title: String, subtitle: String? = nil, search: Binding<String>? = nil,
                                prompt: String = "Search", onlyInPage: Bool = false, @ViewBuilder actions: () -> A) -> some View { self }
    func macFilterRow() -> some View { self }
}
#endif

/// A page of the menu (a plugin's screen, Jobs, Archived...): the same screen in a
/// phone's chat area, the iPad's detail area and, for Settings, a sheet.
struct AppPage: View {
    let page: RootView.Sheet
    /// Leaves the page (back to the chat).
    let leave: () -> Void
    /// Opens a session from the page (Automation tasks, Archived).
    let open: (String) -> Void

    var body: some View {
        Group {
            switch page {
            case .settings: SettingsView()
            case .workspaces: WorkspacePicker(onPick: { _ in leave() })
            case .jobs: JobsView()
            case .plugins: PluginsView()
            case .connectors: ConnectorsView()
            case .sparks: SparksView()
            case .studio: StudioView()
            case .voice: VoiceView()
            case .train: TrainView()
            case .knowledge: KnowledgeView()
            case .redteam: RedTeamView()
            case .missions:
                #if os(iOS)
                MissionsView(onOpen: { sid in leave(); open(sid) })
                #else
                EmptyView()
                #endif
            case .compute: ComputeView()
            case .today: TodayView()
            case .investigations: InvestigationsView()
            case .nod: NodView()
            case .openbot: OpenBotView()
            case .computer: ComputerView()
            case .capabilities: CapabilitiesView()
            case .runners: RunnersView()
            case .automation: AutomationTasksView(onOpen: { sid in leave(); open(sid) })
            case .archived: ArchivedView(onOpen: { sid in leave(); open(sid) })
            // Tabs on the phone and the iPad (PhoneTabs), pages on the Mac.
            case .projects, .artifacts: EmptyView()
            }
        }
        .toggleStyle(DSToggleStyle())
    }
}
