#if os(iOS)
import SwiftUI
import UIKit

/// The chat's Steel browser drawn by the app itself: the live page as video,
/// with native controls around it (address, back, forward, reload, the pages,
/// Take control, tap, scroll and type). It talks to the Steel plugin's panel
/// API (SteelLive) through the harness gate; nothing of the web app loads.
/// Steel's inbox, procedures, receipts, activity, downloads, comments,
/// acceptance checks and demonstrations are SteelToolsView's, around it.
@MainActor @Observable
final class SteelLiveModel {
    enum Phase: Equatable {
        case loading
        /// Steel answered: `state` holds the browser (or none yet).
        case ready
        /// The plugin has no Steel set up, or refused the key.
        case unavailable(String)
        case failed(String)
    }

    private(set) var phase: Phase = .loading
    private(set) var state = SteelLive.State(enabled: true)
    private(set) var pageId: String?
    private(set) var image: UIImage?
    private(set) var frameURL = ""
    private(set) var frameTitle = ""
    /// Someone holds the browser's lease (usually the agent).
    private(set) var leased = false
    /// The person's own lease token, while they hold control.
    private(set) var token: String?
    private(set) var busy = false
    /// A short line about the last thing that went wrong (a refused action).
    var flash: String?
    /// The live stream is between connections.
    private(set) var reconnecting = false
    /// The browser the person picked (another of theirs, a saved one); empty: the chat's.
    private(set) var steelPick = ""
    /// The demonstration being recorded: input sent meanwhile is recorded too.
    var demonstrationId: String?
    /// Each answer of `input` while recording (`{demonstration}`).
    @ObservationIgnored var onDemonstration: ((Any) -> Void)?

    private let client: SteelLiveClient
    private let sessionId: String
    private var picked = false
    private var seenPages: [String]?
    private var streamTask: Task<Void, Never>?
    private var renewTask: Task<Void, Never>?
    private var inputTail: Task<Void, Never>?
    private var heldGeneration: String?

    init(client: SteelLiveClient, sessionId: String) {
        self.client = client
        self.sessionId = sessionId
    }

    var hasControl: Bool { token != nil }
    /// The panel API, for the tools around the browser (SteelToolsView).
    var api: SteelLiveClient { client }

    /// Shows another of the person's browsers (or the chat's own, with ""), letting go of control.
    func choose(steel: String) async {
        guard steel != steelPick else { return }
        if token != nil { await releaseControl() }
        steelPick = steel
        picked = false
        seenPages = nil
        show(nil)
        await poll()
    }

    /// Reads the browser again now (after parking or resuming it).
    func refresh() async { await poll() }

    /// Waits for the input sent so far to arrive.
    func settled() async { await inputTail?.value }
    var pages: [SteelLive.Page] { state.pages }
    var page: SteelLive.Page? { pages.first { $0.id == pageId } }
    /// What the address field shows when the person is not typing.
    var address: String { frameURL.isEmpty ? (page?.url ?? "") : frameURL }
    var title: String { frameTitle.isEmpty ? (page?.title ?? "") : frameTitle }

    // MARK: Running

    /// Polls the browser and its lease until cancelled, then lets go of control.
    func run() async {
        while !Task.isCancelled {
            await poll()
            try? await Task.sleep(for: SteelLive.pollEvery)
        }
        stop()
    }

    func stop() {
        streamTask?.cancel(); streamTask = nil
        renewTask?.cancel(); renewTask = nil
        if let token, let steel = state.steel {
            let client = client
            Task.detached { _ = try? await client.control(steel: steel, action: "release", token: token) }
        }
        token = nil
    }

    private func poll() async {
        let next: SteelLive.State
        do { next = try await client.state(sessionId: sessionId, steel: steelPick) } catch let f as SteelLiveClient.Failure {
            if phase == .loading || f.status == 401 || f.status == 403 || f.status == 404 || f.status == 503 {
                phase = f.status == 403 || f.status == 404 || f.status == 503 ? .unavailable(f.message) : .failed(f.message)
            }
            return
        } catch {
            if phase == .loading { phase = .failed(error.localizedDescription) }
            return
        }
        guard next.enabled else { phase = .unavailable("This server has no Steel browser set up."); return }
        if next.keyNeeded { phase = .unavailable(next.error ?? "Steel refused your key. Set your own Steel key in the plugin's settings."); return }
        if next.steel != state.steel { lostControl(nil) }
        state = next
        phase = .ready
        let ids = next.pages.map(\.id)
        let chosen = SteelLive.page(in: next.pages, current: pageId, previous: seenPages, picked: picked,
                                    controlled: hasControl, usedURL: next.usedURL)
        seenPages = ids
        if chosen != pageId { show(chosen) }
        if streamTask == nil, pageId != nil { watch() }
        if let steel = next.steel, next.status != "none" {
            if let c = try? await client.control(steel: steel) {
                leased = c.leased
                // The lease changed hands (the agent took it back): this person's token is gone.
                if hasControl, let held = heldGeneration, c.generation != nil, c.generation != held { lostControl("The agent took the browser back.") }
            }
        } else {
            leased = false
        }
    }

    // MARK: The live page

    func pick(_ id: String) {
        picked = true
        show(id)
    }

    private func show(_ id: String?) {
        pageId = id
        image = nil
        frameURL = ""; frameTitle = ""
        watch()
    }

    private func watch() {
        streamTask?.cancel()
        streamTask = nil
        guard let pageId else { return }
        let client = client
        streamTask = Task { [weak self] in
            var attempt = 0
            while !Task.isCancelled {
                var closed = false
                do {
                    for try await event in client.stream(page: pageId) {
                        guard let self else { return }
                        switch event {
                        case .frame(let f):
                            attempt = 0
                            self.reconnecting = false
                            if let image = UIImage(data: f.jpeg) { self.image = image }
                            self.frameURL = f.url
                            self.frameTitle = f.title
                        case .closed: closed = true
                        case .ended: break
                        }
                    }
                } catch {}
                if Task.isCancelled || closed { break }
                self?.reconnecting = true
                // 1 s, 2 s, 4 s… up to 15 s between tries (client.js backoff).
                let wait = min(15.0, pow(2, Double(attempt)))
                attempt += 1
                try? await Task.sleep(for: .seconds(wait))
            }
            if let self, self.pageId == pageId { self.streamTask = nil }
        }
    }

    // MARK: Control

    /// Take control, or take it over from the agent that holds it.
    func takeControl() async {
        guard let steel = state.steel, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let c = try await client.control(steel: steel, action: leased ? "transfer" : "acquire", token: nil)
            guard let t = c.token else { flash = "Steel gave no control token."; return }
            token = t
            heldGeneration = c.generation
            leased = true
            flash = nil
            renew(steel: steel, token: t)
        } catch let f as SteelLiveClient.Failure {
            flash = f.message
        } catch {
            flash = error.localizedDescription
        }
    }

    func releaseControl() async {
        guard let steel = state.steel, let t = token else { return }
        renewTask?.cancel(); renewTask = nil
        token = nil
        flash = nil
        heldGeneration = nil
        _ = try? await client.control(steel: steel, action: "release", token: t)
    }

    private func renew(steel: String, token t: String) {
        renewTask?.cancel()
        let client = client
        renewTask = Task { [weak self] in
            var wait = SteelLive.renewEvery
            var deadline = Date().addingTimeInterval(60)
            while !Task.isCancelled {
                try? await Task.sleep(for: wait)
                if Task.isCancelled { return }
                do {
                    let c = try await client.control(steel: steel, action: "renew", token: t)
                    deadline = Date().addingTimeInterval(60)
                    wait = SteelLive.renewEvery
                    if let g = c.generation { self?.heldGeneration = g }
                } catch let f as SteelLiveClient.Failure where SteelLive.leaseLost.contains(f.status) {
                    self?.lostControl("Control ended: \(f.message)")
                    return
                } catch {
                    if Date().addingTimeInterval(3) >= deadline { self?.lostControl("Control ended: the server did not answer."); return }
                    wait = SteelLive.renewRetry
                }
            }
        }
    }

    private func lostControl(_ why: String?) {
        guard token != nil else { return }
        renewTask?.cancel(); renewTask = nil
        token = nil
        heldGeneration = nil
        if let why { flash = why }
    }

    // MARK: Input

    /// Sends messages in order; a lost lease ends control, other refusals only say why.
    func send(_ messages: [SteelLive.Message]) {
        guard let token, let pageId, !messages.isEmpty else { return }
        let client = client
        let previous = inputTail
        let demonstration = demonstrationId
        inputTail = Task { [weak self] in
            await previous?.value
            do {
                let answer = try await client.input(page: pageId, messages: messages, token: token, demonstrationId: demonstration)
                if demonstration != nil, let answer { self?.onDemonstration?(answer) }
            } catch let f as SteelLiveClient.Failure {
                if SteelLive.leaseLost.contains(f.status) { self?.lostControl(f.message) } else { self?.flash = f.message }
            } catch {
                self?.flash = error.localizedDescription
            }
        }
    }

    func navigate(_ typed: String) async {
        guard let url = SteelLive.address(typed) else { flash = "Type a web address."; return }
        guard let token, let steel = state.steel else { flash = "Take control before going to a page."; return }
        flash = nil
        if pageId == nil {
            do {
                if let id = try await client.open(steel: steel, url: url, token: token) { pick(id) }
            } catch let f as SteelLiveClient.Failure { flash = f.message } catch { flash = error.localizedDescription }
            return
        }
        send([SteelLive.navigation(to: url)])
    }
}

/// The native Steel browser of `sessionId`'s chat.
struct SteelNativeView: View {
    var sessionId: String
    var cookieHeader: String?
    /// The server the plugin's routes are on (the harness, or the demo's stand-in).
    var base: URL = Config.baseURL
    /// Opens the harness's web panel instead (a fallback).
    var openWeb: () -> Void
    @State private var model: SteelLiveModel?
    /// The inbox, procedures, comments, history… around the browser.
    @State private var tools: SteelToolsModel?
    @State private var typing = ""
    @State private var addressText = ""
    @State private var scrolled: CGSize = .zero
    @FocusState private var addressFocused: Bool
    @FocusState private var typingFocused: Bool
    @Environment(\.duoRail) private var duoRail
    @Environment(\.isPresented) private var presented
    /// The iPhone Duo's side strip, when the browser is in the chat's place under it.
    private var rail: DuoRail? { presented ? nil : duoRail }

    var body: some View {
        Group {
            if let model {
                content(model)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(sessionId)#\(cookieHeader?.hashValue ?? 0)") {
            let m = SteelLiveModel(client: SteelLiveClient(base: base, cookie: cookieHeader), sessionId: sessionId)
            let t = SteelToolsModel(live: m, sessionId: sessionId)
            model = m
            tools = t
            await withTaskGroup(of: Void.self) { group in
                group.addTask { await m.run() }
                group.addTask { await t.run() }
            }
        }
    }

    @ViewBuilder private func content(_ m: SteelLiveModel) -> some View {
        switch m.phase {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .unavailable(let why):
            notice("globe", "Steel is not available", why)
        case .failed(let why):
            notice("exclamationmark.triangle", "Could not reach Steel", why)
        case .ready:
            VStack(spacing: 0) {
                addressBar(m)
                controlBar(m)
                if let tools { SteelToolsStrip(tools: tools) }
                stage(m).frame(maxWidth: .infinity, maxHeight: .infinity)
                    .overlay { if let tools, let image = m.image { SteelCommentLayer(tools: tools, image: image.size) } }
                if m.hasControl { keyboardBar(m) }
            }
            .modifier(SteelToolsPresenter(tools: tools))
            // The iPhone Duo: the page's buttons in the side strip, the address bar keeps the address.
            .duoRailActions(rail) { railButtons(m) }
        }
    }

    // MARK: Address

    private func addressBar(_ m: SteelLiveModel) -> some View {
        HStack(spacing: Space.xs) {
            if rail == nil { navButtons(m) }
            // On the Duo, Reload stays here: the panel header's Reload reconnects the panel.
            else { navButton("arrow.clockwise", "Reload the page", m) { m.send([SteelLive.navigation(.refresh)]) } }
            TextField("Search or type an address", text: Binding(
                get: { addressFocused ? addressText : m.address },
                set: { addressText = $0 }))
                .font(Typo.callout)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .submitLabel(.go)
                .focused($addressFocused)
                .disabled(!m.hasControl)
                .onChange(of: addressFocused) { _, on in if on { addressText = m.address } }
                .onSubmit { let t = addressText; Task { await m.navigate(t) } }
                .padding(.horizontal, Space.m).frame(height: 36)
                .background(Capsule().fill(Theme.sunken))
                .accessibilityIdentifier("steel.address")
            if m.pages.count > 1 {
                Menu {
                    ForEach(m.pages) { p in
                        Button { m.pick(p.id) } label: {
                            if p.id == m.pageId { Label(p.title.isEmpty ? p.url : p.title, systemImage: "checkmark") }
                            else { Text(p.title.isEmpty ? p.url : p.title) }
                        }
                    }
                } label: {
                    Text("\(m.pages.count)").font(Typo.captionStrong)
                        .frame(width: 26, height: 22)
                        .overlay(RoundedRectangle(cornerRadius: 5).stroke(Theme.secondary, lineWidth: 1.5))
                        .frame(width: 36, height: 36).contentShape(Rectangle())
                }
                .foregroundStyle(Theme.secondary)
                .accessibilityLabel("Pages")
            }
        }
        .padding(.horizontal, Space.s).padding(.vertical, Space.xs)
    }

    @ViewBuilder private func navButtons(_ m: SteelLiveModel) -> some View {
        navButton("chevron.backward", "Back", m) { m.send([SteelLive.navigation(.back)]) }
        navButton("chevron.forward", "Forward", m) { m.send([SteelLive.navigation(.forward)]) }
        navButton("arrow.clockwise", "Reload the page", m) { m.send([SteelLive.navigation(.refresh)]) }
    }

    /// The side strip's column: back, forward, then taking or releasing control.
    @ViewBuilder private func railButtons(_ m: SteelLiveModel) -> some View {
        navButton("chevron.backward", "Back", m) { m.send([SteelLive.navigation(.back)]) }
        navButton("chevron.forward", "Forward", m) { m.send([SteelLive.navigation(.forward)]) }
        if m.hasControl {
            IconButton(systemName: "hand.raised.slash", label: "Release control") { Task { await m.releaseControl() } }
                .accessibilityIdentifier("steel.rail.release")
        } else {
            IconButton(systemName: "hand.raised", label: m.leased ? "Take over" : "Take control") { Task { await m.takeControl() } }
                .disabled(m.busy || m.state.steel == nil)
                .accessibilityIdentifier("steel.rail.takeControl")
        }
        if let tools {
            IconButton(systemName: "square.grid.2x2", label: "Browser tools") { tools.path = []; tools.toolsOpen = true }
                .accessibilityIdentifier("steel.rail.tools")
        }
        IconButton(systemName: "rectangle.on.rectangle", label: "Full web panel", action: openWeb)
            .accessibilityIdentifier("steel.rail.web")
    }

    private func navButton(_ icon: String, _ label: String, _ m: SteelLiveModel, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.scaled(size: 15, weight: .medium))
                .frame(width: 34, height: 36).contentShape(Rectangle())
        }
        .foregroundStyle(m.hasControl && m.pageId != nil ? Theme.ink : Theme.caption)
        .disabled(!m.hasControl || m.pageId == nil)
        .accessibilityLabel(label)
    }

    // MARK: Control

    private func controlBar(_ m: SteelLiveModel) -> some View {
        HStack(spacing: Space.s) {
            Circle().fill(m.hasControl ? Theme.success : (m.leased ? Theme.warn : Theme.caption)).frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 0) {
                Text(m.hasControl ? "You have control" : (m.leased ? "The agent is using this browser" : (m.pageId == nil ? "No page open" : "Watching")))
                    .font(Typo.footnoteStrong)
                if let flash = m.flash {
                    Text(flash).font(Typo.caption).foregroundStyle(Theme.warnText).lineLimit(2)
                } else if m.reconnecting {
                    Text("Reconnecting to the live page…").font(Typo.caption).foregroundStyle(Theme.tertiary)
                } else if !m.title.isEmpty {
                    Text(m.title).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if m.hasControl {
                Button("Release") { Task { await m.releaseControl() } }
                    .buttonStyle(.bordered).controlSize(.small)
                    .accessibilityIdentifier("steel.release")
            } else {
                Button(m.leased ? "Take over" : "Take control") { Task { await m.takeControl() } }
                    .buttonStyle(.borderedProminent).controlSize(.small)
                    .tint(Theme.accent).foregroundStyle(Theme.onAccent)
                    .disabled(m.busy || m.state.steel == nil)
                    .accessibilityIdentifier("steel.takeControl")
            }
            Menu {
                if let tools {
                    SteelToolsMenu(tools: tools)
                    Divider()
                }
                Button("Full web panel", systemImage: "rectangle.on.rectangle", action: openWeb)
            } label: {
                Image(systemName: "ellipsis").frame(width: 32, height: 32).contentShape(Rectangle())
            }
            .foregroundStyle(Theme.secondary)
            .accessibilityLabel("More")
        }
        .padding(.horizontal, Space.m).padding(.vertical, Space.xs)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
    }

    // MARK: The page

    @ViewBuilder private func stage(_ m: SteelLiveModel) -> some View {
        GeometryReader { geo in
            ZStack {
                Theme.sunken
                if let image = m.image {
                    let size = image.size
                    Image(uiImage: image).resizable().interpolation(.medium).scaledToFit()
                        .accessibilityLabel(m.title.isEmpty ? "The live page" : m.title)
                    Color.clear.contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { e in
                            guard m.hasControl, let p = SteelLive.pixel(at: e.location, image: size, in: geo.size) else { return }
                            addressFocused = false
                            m.send(SteelLive.tap(at: p))
                        })
                        .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { g in
                            guard m.hasControl, let p = SteelLive.pixel(at: g.startLocation, image: size, in: geo.size) else { return }
                            let k = SteelLive.pixelsPerPoint(image: size, in: geo.size)
                            let dx = g.translation.width - scrolled.width, dy = g.translation.height - scrolled.height
                            scrolled = g.translation
                            m.send([SteelLive.scroll(at: p, dx: dx * k, dy: dy * k)])
                        }.onEnded { _ in scrolled = .zero })
                } else if m.pageId == nil {
                    VStack(spacing: Space.s) {
                        Image(systemName: "globe").font(.scaled(size: 34)).foregroundStyle(Theme.tertiary)
                        Text("No page open").font(Typo.bodyStrong)
                        Text(m.hasControl ? "Type an address above to open one." : "The agent's browser shows here as soon as it opens a page.")
                            .font(Typo.callout).foregroundStyle(Theme.secondary).multilineTextAlignment(.center)
                    }
                    .padding(Space.xl)
                } else {
                    ProgressView()
                }
            }
            .clipped()
        }
    }

    // MARK: Typing

    private func keyboardBar(_ m: SteelLiveModel) -> some View {
        HStack(spacing: Space.xs) {
            TextField("Type into the page", text: $typing)
                .font(Typo.callout)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.send)
                .focused($typingFocused)
                .onSubmit { sendTyping(m, enter: true); typingFocused = true }
                .padding(.horizontal, Space.m).frame(height: 36)
                .background(Capsule().fill(Theme.sunken))
                .accessibilityIdentifier("steel.type")
            keyButton("delete.left", "Delete") { m.send(SteelLive.key(.backspace)) }
            keyButton("arrow.right.to.line", "Tab") { m.send(SteelLive.key(.tab)) }
            keyButton("return", "Enter") { sendTyping(m, enter: true) }
        }
        .padding(.horizontal, Space.s).padding(.vertical, Space.xs)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
    }

    /// The typed text goes in as text, then Enter if asked.
    private func sendTyping(_ m: SteelLiveModel, enter: Bool) {
        var messages = typing.isEmpty ? [] : SteelLive.text(typing)
        if enter { messages += SteelLive.key(.enter) }
        typing = ""
        m.send(messages)
    }

    private func keyButton(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.scaled(size: 15, weight: .medium))
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .accessibilityLabel(label)
    }

    private func notice(_ icon: String, _ title: String, _ message: String) -> some View {
        EmptyState {
            Label(title, systemImage: icon)
        } description: {
            Text(message)
        } actions: {
            Button("Full web panel", action: openWeb)
        }
    }
}
#endif
