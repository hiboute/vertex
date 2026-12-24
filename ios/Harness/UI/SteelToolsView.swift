#if os(iOS)
import SwiftUI
import UIKit

/// Everything the Steel plugin's web panel offers around the live browser
/// (steel-browser client.js), for the native Steel screen (SteelNativeView):
/// what the browser waits for, the agent's handoff to a person, the lease,
/// park and resume, the person's other and saved browsers, comments on the page
/// for the chat, acceptance checks, recorded demonstrations, and the pages of
/// the browser tools sheet (work inbox, procedures, completion receipts,
/// activity with screenshots, downloads). Models and requests: SteelTools.
@MainActor @Observable
final class SteelToolsModel {
    enum Page: Hashable { case inbox, procedures, run, receipts, activity, downloads, browsers, check, recording }

    let live: SteelLiveModel
    let sessionId: String

    private(set) var explanation: SteelTools.Explanation?
    private(set) var handoff: SteelTools.Handoff?
    private(set) var lease: SteelTools.Lease?
    /// The agent's Steel connector is missing or not working (nil: fine, or not known).
    private(set) var connector: SteelTools.ConnectorProblem?
    private(set) var busy = false
    /// A short line about the last thing done or refused, cleared after a while.
    private(set) var note: (text: String, problem: Bool)?

    /// The browser tools sheet and the page it shows.
    var toolsOpen = false
    var path: [Page] = []

    /// Comment mode: the region dragged (frame pixels), then the sheet that writes the comment.
    var commenting = false
    var region: SteelTools.Region?
    var writing = false
    struct Pin: Identifiable, Equatable { var n: Int; var x: Int; var y: Int; var url: String; var id: Int { n } }
    private(set) var pins: [Pin] = []
    private var count = 0

    /// The acceptance check being written, and its last result.
    var check: SteelTools.CheckDraft?
    private(set) var checkResult: SteelTools.CheckResult?

    /// The recording, while recording (`recording`) and while it is reviewed.
    private(set) var demonstration: SteelTools.Demonstration?
    private(set) var recording = false
    var demoName = ""
    var demoSelector = ""
    var demoExpected = ""

    /// The procedure the run page configures.
    var running: SteelTools.Procedure?

    @ObservationIgnored private var noteTask: Task<Void, Never>?

    init(live: SteelLiveModel, sessionId: String) {
        self.live = live
        self.sessionId = sessionId
    }

    var steel: String? { live.state.steel }
    var api: SteelLiveClient { live.api }

    /// "Agent used browser_click 3 min ago".
    var agentLine: String? {
        guard let tool = live.state.usedTool, let at = live.state.usedAt else { return nil }
        return "Agent used \(tool) \(SteelTools.ago(at))"
    }

    /// Steel's own viewer on this browser.
    var viewerURL: URL? {
        guard let viewer = live.state.viewerURL else { return nil }
        var c = URLComponents(url: viewer, resolvingAgainstBaseURL: false)
        if let steel { c?.queryItems = [URLQueryItem(name: "session", value: steel)] }
        return c?.url
    }

    func say(_ text: String, problem: Bool = false) {
        note = (text, problem)
        noteTask?.cancel()
        noteTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { self?.note = nil }
        }
    }

    private func fail(_ error: Error) {
        if let f = error as? SteelLiveClient.Failure { say(f.message, problem: true) } else { say(error.localizedDescription, problem: true) }
    }

    // MARK: Polling

    /// What the browser waits for, its handoff and its lease, every 3 s (client.js).
    func run() async {
        #if DEBUG
        var demoShown = false
        #endif
        var tick = 0
        while !Task.isCancelled {
            // The connector every 45 s, as the web panel does.
            if tick % 15 == 0 { await checkConnector() }
            tick += 1
            await poll()
            #if DEBUG
            if !demoShown, steel != nil, let page = SteelDemo.page { demoShown = true; await showDemo(page) }
            #endif
            try? await Task.sleep(for: .seconds(3))
        }
    }

    func poll() async {
        guard let steel, live.state.status != "none" else {
            explanation = nil; handoff = nil; lease = nil
            return
        }
        let api = api
        async let e = try? api.session(steel, "explanation")
        async let h = try? api.session(steel, "handoff")
        async let c = try? api.json("GET", SteelLive.controlPath, query: ["steel": steel])
        let (ev, hv, cv) = await (e, h, c)
        guard steel == self.steel else { return }
        explanation = ev.flatMap(SteelTools.Explanation.init(json:))
        handoff = hv.flatMap(SteelTools.Handoff.init(json:))
        lease = cv.flatMap(SteelTools.Lease.init(json:))
    }

    func checkConnector() async {
        do {
            connector = SteelTools.connectorProblem(try await api.json("GET", SteelTools.connectorsPath))
        } catch let f as SteelLiveClient.Failure where f.status == 404 || f.status == 403 {
            // A server without the connectors route, or not this person's: no false alarm.
            connector = nil
        } catch {}
    }

    // MARK: The browser

    /// park, resume, done (the handoff), cancel (the handoff).
    func session(_ action: String) async {
        guard let steel, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            try await api.session(steel, post: action, token: live.token)
            switch action {
            case "park": say("Browser parked. Resume it to see its pages.")
            case "resume": say("Browser resumed.")
            case "done": say("Done: the agent continues.")
            default: say("Request cancelled.")
            }
            await live.refresh()
            await poll()
        } catch { fail(error) }
    }

    /// Shows another browser of the person's (from the inbox, a receipt, the browsers page).
    func open(steel id: String?) async {
        guard let id, !id.isEmpty else { return }
        toolsOpen = false
        await live.choose(steel: id)
    }

    // MARK: Comments

    func startCommenting() {
        toolsOpen = false
        region = nil
        commenting = true
    }

    func stopCommenting() {
        commenting = false
        region = nil
        writing = false
    }

    /// The person let go of the region: write the comment.
    func picked(_ r: SteelTools.Region) {
        region = r
        writing = true
    }

    var pinsHere: [Pin] { pins.filter { $0.url == live.address } }

    /// Puts the comment, the page, the element under it and a cropped screenshot
    /// into the chat's composer (client.js addComment).
    func addComment(_ text: String) async -> Bool {
        guard let region, let image = live.image, let page = live.pageId, !busy else { return false }
        busy = true
        defer { busy = false }
        count += 1
        let n = count
        let element = (try? await api.inspect(page: page, region: region, token: live.token)) ?? nil
        let png = Self.shot(image, region)
        let prompt = SteelTools.commentPrompt(n: n, note: text, pageTitle: live.title, pageURL: live.address, element: element,
                                              region: region, viewport: (Int(image.size.width), Int(image.size.height)),
                                              screenshot: png != nil)
        SteelComments.shared.add(sessionId: sessionId, text: prompt,
                                 shot: png.map { SteelComments.Shot(name: "steel-comment-\(n).png", png: $0) })
        pins.append(Pin(n: n, x: region.x + region.w / 2, y: region.y + region.h / 2, url: live.address))
        self.region = nil
        writing = false
        say("Added to the chat.")
        return true
    }

    /// The region and some of the page around it, outlined (client.js cropShot).
    static func shot(_ image: UIImage, _ r: SteelTools.Region) -> Data? {
        guard let cg = image.cgImage else { return nil }
        let c = SteelTools.crop(r, frame: (cg.width, cg.height))
        guard let part = cg.cropping(to: CGRect(x: c.x, y: c.y, width: c.w, height: c.h)) else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let out = UIGraphicsImageRenderer(size: CGSize(width: c.w, height: c.h), format: format).image { ctx in
            UIImage(cgImage: part).draw(at: .zero)
            UIColor(red: 77.0 / 255, green: 107.0 / 255, blue: 254.0 / 255, alpha: 1).setStroke()
            let path = r.point
                ? UIBezierPath(arcCenter: CGPoint(x: r.x - c.x, y: r.y - c.y), radius: 14, startAngle: 0, endAngle: .pi * 2, clockwise: true)
                : UIBezierPath(rect: CGRect(x: r.x - c.x, y: r.y - c.y, width: r.w, height: r.h))
            path.lineWidth = 3
            path.stroke()
            _ = ctx
        }
        return out.pngData()
    }

    // MARK: Acceptance checks

    /// From the comment's region: the element's selector becomes a check to write.
    func makeCheck(_ label: String) async {
        guard let region, let page = live.pageId, let token = live.token, !busy else {
            say("Take control to make a check.", problem: true)
            return
        }
        busy = true
        defer { busy = false }
        do {
            guard let element = try await api.inspect(page: page, region: region, token: token), !element.selector.isEmpty else {
                say("Choose a visible page element.", problem: true)
                return
            }
            let l = label.trimmingCharacters(in: .whitespacesAndNewlines)
            check = SteelTools.CheckDraft(label: l.isEmpty ? "Selected element is visible" : l, selector: element.selector,
                                          url: element.url.isEmpty ? live.address : element.url)
            checkResult = nil
            stopCommenting()
            path = [.check]
            // The comment sheet goes away first: one sheet at a time.
            try? await Task.sleep(for: .milliseconds(600))
            toolsOpen = true
        } catch { fail(error) }
    }

    func clearCheckResult() { checkResult = nil }

    /// Check current page (`assertion-check`), or Save as procedure (`assertion-save`).
    func runCheck(save: Bool) async {
        guard let check, let page = live.pageId, let token = live.token, !busy else {
            say("Take control of a live page first.", problem: true)
            return
        }
        busy = true
        defer { busy = false }
        do {
            let out = try await api.work(post: ["action": .string(save ? "assertion-save" : "assertion-check"), "pageId": .string(page),
                                                "controlToken": .string(token), "spec": check.spec, "url": .string(check.url),
                                                "name": .string(check.label)])
            if save {
                self.check = nil
                checkResult = nil
                path = [.procedures]
                say("Saved a versioned acceptance procedure.")
            } else {
                checkResult = SteelTools.CheckResult(json: out)
            }
        } catch { fail(error) }
    }

    // MARK: Demonstrations

    func startRecording() async {
        guard let page = live.pageId, let token = live.token, !busy else {
            say("Take control of a live page to record.", problem: true)
            return
        }
        busy = true
        defer { busy = false }
        do {
            let out = try await api.work(post: ["action": "demonstration-start", "pageId": .string(page), "controlToken": .string(token)])
            guard let d = SteelTools.Demonstration(json: out["demonstration"]) else { throw SteelTools.Problem("Steel did not start a recording.") }
            demonstration = d
            recording = true
            demoName = "Recorded browser workflow"
            demoSelector = ""
            demoExpected = ""
            live.demonstrationId = d.id
            live.onDemonstration = { [weak self] answer in
                guard let self, self.recording,
                      let d = SteelTools.Demonstration(json: JSONValue.from(any: answer)["demonstration"]), d.id == self.demonstration?.id else { return }
                self.demonstration = d
            }
            toolsOpen = false
            say("Recording: use the page, then press Stop.")
        } catch { fail(error) }
    }

    /// Stop: the input sent so far arrives, then the recording is read for review.
    func stopRecording() async {
        guard let d = demonstration, let page = live.pageId, let token = live.token else { endRecording(); return }
        busy = true
        defer { busy = false }
        await live.settled()
        endRecording()
        do {
            let out = try await api.work(post: ["action": "demonstration-read", "id": .string(d.id), "pageId": .string(page),
                                                "controlToken": .string(token)])
            demonstration = SteelTools.Demonstration(json: out["demonstration"]) ?? d
            path = [.recording]
            toolsOpen = true
        } catch { fail(error) }
    }

    private func endRecording() {
        recording = false
        live.demonstrationId = nil
        live.onDemonstration = nil
    }

    func discardRecording() async {
        guard let d = demonstration else { return }
        endRecording()
        demonstration = nil
        guard let page = live.pageId, let token = live.token else { return }
        _ = try? await api.work(post: ["action": "demonstration-discard", "id": .string(d.id), "pageId": .string(page),
                                       "controlToken": .string(token)])
        say("Recording discarded.")
    }

    func saveRecording() async -> Bool {
        guard let d = demonstration, let page = live.pageId, let token = live.token, !busy else {
            say("Take control of the recorded page to save it.", problem: true)
            return false
        }
        busy = true
        defer { busy = false }
        do {
            _ = try await api.work(post: ["action": "demonstration-save", "id": .string(d.id), "expectedRevision": d.revision,
                                          "name": .string(demoName.trimmingCharacters(in: .whitespacesAndNewlines)),
                                          "spec": SteelTools.completionSpec(selector: demoSelector, expected: demoExpected),
                                          "pageId": .string(page), "controlToken": .string(token)])
            demonstration = nil
            path = [.procedures]
            say("Saved the recorded procedure.")
            return true
        } catch {
            fail(error)
            return false
        }
    }

    var canSaveRecording: Bool {
        guard let d = demonstration, !recording else { return false }
        return !d.steps.isEmpty && d.omissions.isEmpty
            && !demoName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !demoSelector.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    // MARK: Demo

    #if DEBUG
    private func showDemo(_ page: String) async {
        switch page {
        case "comment":
            commenting = true
            picked(SteelTools.Region(x: 48, y: 600, w: 260, h: 72))
        case "check", "recording":
            if !live.hasControl { await live.takeControl() }
            if page == "check" {
                check = SteelTools.CheckDraft(label: "Place order is visible", selector: "#place-order", url: live.address)
                path = [.check]
                toolsOpen = true
            } else {
                let out = (try? await api.work(post: ["action": "demonstration-read", "id": "demo-recording"])) ?? .null
                demonstration = SteelTools.Demonstration(json: out["demonstration"])
                demoName = "Recorded browser workflow"
                demoSelector = "#confirmation"
                path = [.recording]
                toolsOpen = true
            }
        case "run":
            running = (try? await api.work("procedures")).map(SteelTools.procedures)?.first
            path = [.procedures, .run]
            toolsOpen = true
        case "tools": toolsOpen = true
        default:
            let pages: [String: Page] = ["inbox": .inbox, "procedures": .procedures, "receipts": .receipts, "activity": .activity,
                                         "downloads": .downloads, "browsers": .browsers]
            if let p = pages[page] { path = [p]; toolsOpen = true }
        }
    }
    #endif
}

// MARK: - Under the control bar

/// The handoff, what the browser waits for, a recording, comment mode, and the last note.
struct SteelToolsStrip: View {
    var tools: SteelToolsModel

    var body: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            if let c = tools.connector {
                VStack(alignment: .leading, spacing: 1) {
                    Label(c.text, systemImage: "exclamationmark.triangle").font(Typo.footnote).foregroundStyle(Theme.warnText)
                    if let e = c.error { Text(e).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(2) }
                    Text("Add or fix it under Plugins, Connectors.").font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
                .accessibilityIdentifier("steel.connector")
            }
            if let h = tools.handoff { handoff(h) }
            if tools.recording { recording }
            if tools.commenting { commenting }
            if let e = tools.explanation, tools.handoff == nil {
                VStack(alignment: .leading, spacing: 1) {
                    (Text(e.title).font(Typo.footnoteStrong) + Text(e.detail.isEmpty ? "" : "  " + e.detail).font(Typo.footnote))
                        .foregroundStyle(Theme.secondary).lineLimit(2)
                    if let next = e.next { Text("Next: \(next)").font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1) }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("steel.explanation")
            }
            if let note = tools.note {
                Text(note.text).font(Typo.caption).foregroundStyle(note.problem ? Theme.warnText : Theme.success).lineLimit(2)
                    .accessibilityIdentifier("steel.note")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Space.m)
        .padding(.vertical, shown ? Space.s : 0)
        .overlay(alignment: .bottom) { if shown { Rectangle().fill(Theme.hairline).frame(height: 0.5) } }
    }

    private var shown: Bool {
        tools.connector != nil || tools.handoff != nil || tools.recording || tools.commenting || tools.explanation != nil || tools.note != nil
    }

    private func handoff(_ h: SteelTools.Handoff) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Label(h.reason, systemImage: "person.crop.circle.badge.exclamationmark").font(Typo.footnoteStrong)
            if !h.instructions.isEmpty { Text(h.instructions).font(Typo.footnote).foregroundStyle(Theme.secondary) }
            HStack(spacing: Space.s) {
                Button("Done, continue") { Task { await tools.session("done") } }
                    .buttonStyle(.borderedProminent).controlSize(.small)
                    .tint(Theme.accent).foregroundStyle(Theme.onAccent)
                    .accessibilityIdentifier("steel.handoff.done")
                Button("Cancel request") { Task { await tools.session("cancel") } }
                    .buttonStyle(.bordered).controlSize(.small)
                if !tools.live.hasControl { Text("Take control to answer.").font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
            .disabled(tools.busy || !tools.live.hasControl)
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warnTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .accessibilityIdentifier("steel.handoff")
    }

    private var recording: some View {
        HStack(spacing: Space.s) {
            Circle().fill(Theme.danger).frame(width: 8, height: 8)
            Text("Recording · \(tools.demonstration?.steps.count ?? 0) steps").font(Typo.footnoteStrong)
            Spacer(minLength: 0)
            Button("Stop") { Task { await tools.stopRecording() } }
                .buttonStyle(.bordered).controlSize(.small).disabled(tools.busy)
                .accessibilityIdentifier("steel.recording.stop")
        }
    }

    private var commenting: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "text.bubble").foregroundStyle(Theme.accentText)
            Text("Drag a box over the page, or tap a point, to comment on it.").font(Typo.footnote).foregroundStyle(Theme.secondary)
            Spacer(minLength: 0)
            Button("Cancel") { tools.stopCommenting() }.font(Typo.footnoteStrong)
                .accessibilityIdentifier("steel.comment.cancel")
        }
    }
}

// MARK: - Over the page

/// The numbered pins of the comments made on this page, and in comment mode
/// the box the person drags (or the point they tap).
struct SteelCommentLayer: View {
    var tools: SteelToolsModel
    var image: CGSize
    @State private var start: CGPoint?
    @State private var current: CGPoint?

    var body: some View {
        GeometryReader { geo in
            let frame = SteelLive.fitted(image, in: geo.size)
            let k = image.width > 0 ? frame.width / image.width : 1
            ZStack(alignment: .topLeading) {
                if tools.commenting { Color.black.opacity(0.001) }
                ForEach(tools.pinsHere) { pin in
                    Text("\(pin.n)").font(Typo.captionStrong).foregroundStyle(.white)
                        .frame(width: 22, height: 22).background(Circle().fill(Theme.brand))
                        .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
                        .position(x: frame.minX + CGFloat(pin.x) * k, y: frame.minY + CGFloat(pin.y) * k)
                }
                if let rect = shownRect(frame: frame, k: k) {
                    RoundedRectangle(cornerRadius: 4).fill(Theme.brand.opacity(0.12))
                        .overlay(RoundedRectangle(cornerRadius: 4).stroke(Theme.brand, lineWidth: 2))
                        .frame(width: max(rect.width, 4), height: max(rect.height, 4))
                        .position(x: rect.midX, y: rect.midY)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                guard tools.commenting, !tools.writing else { return }
                if start == nil { start = clamp(g.startLocation, frame) }
                current = clamp(g.location, frame)
            }.onEnded { g in
                guard tools.commenting, !tools.writing, let s = start else { start = nil; current = nil; return }
                let e = clamp(g.location, frame)
                start = nil; current = nil
                guard k > 0 else { return }
                let a = CGPoint(x: (min(s.x, e.x) - frame.minX) / k, y: (min(s.y, e.y) - frame.minY) / k)
                let w = abs(s.x - e.x) / k, h = abs(s.y - e.y) / k
                tools.picked(SteelTools.Region(x: Int(a.x.rounded()), y: Int(a.y.rounded()), w: Int(w.rounded()), h: Int(h.rounded())))
            })
            .allowsHitTesting(tools.commenting)
        }
        .accessibilityHidden(!tools.commenting)
        .accessibilityIdentifier("steel.commentLayer")
    }

    private func clamp(_ p: CGPoint, _ r: CGRect) -> CGPoint {
        CGPoint(x: min(max(p.x, r.minX), r.maxX), y: min(max(p.y, r.minY), r.maxY))
    }

    /// The box being dragged, else the region being written about, in view points.
    private func shownRect(frame: CGRect, k: CGFloat) -> CGRect? {
        if let s = start, let c = current {
            return CGRect(x: min(s.x, c.x), y: min(s.y, c.y), width: abs(s.x - c.x), height: abs(s.y - c.y))
        }
        guard tools.commenting, let r = tools.region else { return nil }
        return CGRect(x: frame.minX + CGFloat(r.x) * k, y: frame.minY + CGFloat(r.y) * k, width: CGFloat(r.w) * k, height: CGFloat(r.h) * k)
    }
}

/// What the comment says: Add to chat, or make an acceptance check of it.
struct SteelCommentSheet: View {
    var tools: SteelToolsModel
    @State private var text = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What should change here?", text: $text, axis: .vertical)
                        .lineLimit(3...8)
                        .accessibilityIdentifier("steel.comment.text")
                } footer: {
                    Text("Add to chat puts the comment, the page, the element under it and a screenshot of the region in this chat's message box.")
                }
                Section {
                    Button("Make acceptance check") { Task { await tools.makeCheck(text) } }
                        .disabled(tools.busy || !tools.live.hasControl)
                        .accessibilityIdentifier("steel.comment.check")
                } footer: {
                    Text(tools.live.hasControl ? "Checks that the element is visible, has a text, is checked or enabled, and saves it as a procedure."
                         : "Take control to make an acceptance check of the element.")
                }
            }
            .dsGroupedList()
            .navigationTitle("Comment").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { tools.region = nil; tools.writing = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add to chat") { Task { _ = await tools.addComment(text) } }
                        .disabled(tools.busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityIdentifier("steel.comment.add")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .dsSheet()
    }
}

// MARK: - Presenting

/// The browser tools sheet and the comment sheet of the native Steel screen.
struct SteelToolsPresenter: ViewModifier {
    var tools: SteelToolsModel?

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: Binding(get: { tools?.toolsOpen ?? false }, set: { open in if let tools { tools.toolsOpen = open } })) {
                if let tools { SteelToolsSheet(tools: tools) }
            }
            .sheet(isPresented: Binding(get: { tools?.writing ?? false },
                                        set: { open in if !open, let tools { tools.writing = false; tools.region = nil } })) {
                if let tools { SteelCommentSheet(tools: tools) }
            }
    }
}

/// The entries of the screen's More menu (and the iPhone Duo strip's).
struct SteelToolsMenu: View {
    var tools: SteelToolsModel

    var body: some View {
        Button("Browser tools", systemImage: "square.grid.2x2") { tools.path = []; tools.toolsOpen = true }
        Button("Work inbox", systemImage: "tray") { tools.path = [.inbox]; tools.toolsOpen = true }
        Button("Procedures", systemImage: "list.bullet.rectangle") { tools.path = [.procedures]; tools.toolsOpen = true }
        Button(tools.commenting ? "Stop commenting" : "Comment on the page", systemImage: "text.bubble") {
            if tools.commenting { tools.stopCommenting() } else { tools.startCommenting() }
        }
        .disabled(tools.live.image == nil)
        if tools.recording {
            Button("Stop recording", systemImage: "stop.circle") { Task { await tools.stopRecording() } }
        } else {
            Button("Record demonstration", systemImage: "record.circle") { Task { await tools.startRecording() } }
                .disabled(!tools.live.hasControl || tools.live.pageId == nil || tools.demonstration != nil)
        }
    }
}

// MARK: - The browser tools sheet

struct SteelToolsSheet: View {
    @Bindable var tools: SteelToolsModel
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack(path: $tools.path) {
            PageList {
                Group {
                    browserSection
                    Section("Work") {
                        NavigationLink(value: SteelToolsModel.Page.inbox) { Label("Work inbox", systemImage: "tray") }
                            .accessibilityIdentifier("steel.tools.inbox")
                        NavigationLink(value: SteelToolsModel.Page.procedures) { Label("Procedures", systemImage: "list.bullet.rectangle") }
                            .accessibilityIdentifier("steel.tools.procedures")
                        NavigationLink(value: SteelToolsModel.Page.receipts) { Label("Completion receipts", systemImage: "checkmark.seal") }
                            .accessibilityIdentifier("steel.tools.receipts")
                    }
                    Section("History") {
                        NavigationLink(value: SteelToolsModel.Page.activity) { Label("Activity", systemImage: "clock.arrow.circlepath") }
                            .accessibilityIdentifier("steel.tools.activity")
                        NavigationLink(value: SteelToolsModel.Page.downloads) { Label("Downloads", systemImage: "arrow.down.circle") }
                            .accessibilityIdentifier("steel.tools.downloads")
                    }
                    teachSection
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Browser tools").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { tools.toolsOpen = false } }
            }
            .navigationDestination(for: SteelToolsModel.Page.self) { page in
                switch page {
                case .inbox: SteelInboxPage(tools: tools)
                case .procedures: SteelProceduresPage(tools: tools)
                case .run: SteelRunPage(tools: tools)
                case .receipts: SteelReceiptsPage(tools: tools)
                case .activity: SteelActivityPage(tools: tools)
                case .downloads: SteelDownloadsPage(tools: tools)
                case .browsers: SteelBrowsersPage(tools: tools)
                case .check: SteelCheckPage(tools: tools)
                case .recording: SteelRecordingPage(tools: tools)
                }
            }
        }
        .dsSheet()
    }

    @ViewBuilder private var browserSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 2) {
                Text(tools.live.hasControl ? "You control this browser" : (tools.lease?.summary ?? "Observer mode")).font(Typo.bodyStrong)
                if let line = tools.agentLine { Text(line).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                if let e = tools.explanation { Text("\(e.title). \(e.detail)").font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(3) }
            }
            .accessibilityElement(children: .combine)
            if tools.live.state.status == "live" {
                Button("Park browser", systemImage: "parkingsign.circle") { Task { await tools.session("park") } }
                    .disabled(tools.busy || !tools.live.hasControl)
            } else if tools.live.state.status == "parked" {
                Button("Resume this browser", systemImage: "play.circle") { Task { await tools.session("resume") } }
                    .disabled(tools.busy || !tools.live.hasControl)
                    .accessibilityIdentifier("steel.tools.resume")
            }
            NavigationLink(value: SteelToolsModel.Page.browsers) {
                LabeledContent {
                    Text("\(tools.live.state.sessions.count + tools.live.state.parked.count)").foregroundStyle(Theme.tertiary)
                } label: { Label("Your browsers", systemImage: "macwindow.on.rectangle") }
            }
            .accessibilityIdentifier("steel.tools.browsers")
            if let url = tools.viewerURL {
                Button("Open in Steel's viewer", systemImage: "arrow.up.forward.square") { openURL(url) }
            }
        } header: {
            Text("This browser")
        } footer: {
            if !tools.live.hasControl, tools.live.state.status == "live" || tools.live.state.status == "parked" {
                Text("Take control to park or resume the browser.")
            }
        }
    }

    @ViewBuilder private var teachSection: some View {
        Section {
            Button(tools.commenting ? "Stop commenting" : "Comment on the page", systemImage: "text.bubble") {
                if tools.commenting { tools.stopCommenting() } else { tools.startCommenting() }
            }
            .disabled(tools.live.image == nil)
            if tools.recording {
                Button("Stop recording", systemImage: "stop.circle") { Task { await tools.stopRecording() } }
            } else if tools.demonstration != nil {
                NavigationLink(value: SteelToolsModel.Page.recording) { Label("Review the recording", systemImage: "record.circle") }
            } else {
                Button("Record demonstration", systemImage: "record.circle") { Task { await tools.startRecording() } }
                    .disabled(tools.busy || !tools.live.hasControl || tools.live.pageId == nil)
                    .accessibilityIdentifier("steel.tools.record")
            }
            if tools.check != nil {
                NavigationLink(value: SteelToolsModel.Page.check) { Label("Acceptance check", systemImage: "checkmark.circle") }
            }
        } header: {
            Text("Teach")
        } footer: {
            Text("Comments go to this chat. A recording turns your clicks and typing on this page into a reusable procedure; it needs control.")
        }
    }
}

// MARK: Work inbox

struct SteelInboxPage: View {
    var tools: SteelToolsModel
    @State private var items: [SteelTools.InboxItem]?
    @State private var unavailable: [String] = []
    @State private var error: String?
    @State private var outcomes: [String: String] = [:]
    @State private var evidence: [String: String] = [:]
    @State private var busy = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let items {
                    if items.isEmpty { Section { Text("No work needs attention.").foregroundStyle(Theme.secondary) } }
                    ForEach(items) { item in Section { card(item) } }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
                if !unavailable.isEmpty {
                    Section { Text("Unavailable: \(unavailable.joined(separator: ", "))").font(Typo.footnote).foregroundStyle(Theme.tertiary) }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Work inbox")
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    @ViewBuilder private func card(_ item: SteelTools.InboxItem) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(item.title).font(Typo.bodyStrong)
            if !item.status.isEmpty { Text(item.status).font(Typo.caption).foregroundStyle(item.uncertain ? Theme.warnText : Theme.tertiary) }
            if !item.description.isEmpty { Text(item.description).font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
        if item.kind == "review", let proposal = item.proposal {
            Text(SteelTools.pretty(proposal)).font(Typo.codeSmall).foregroundStyle(Theme.secondary).textSelection(.enabled)
        }
        if item.uncertain {
            let key = item.id + "#" + item.revisionKey
            VStack(alignment: .leading, spacing: Space.s) {
                Text("Check the previous action before resuming. An uncertain result is not a failed action.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
                Picker("Verified outcome", selection: Binding(get: { outcomes[key] ?? "" }, set: { outcomes[key] = $0 })) {
                    Text("Choose after checking").tag("")
                    Text("The action already happened").tag("applied")
                    Text("The action did not happen").tag("not_applied")
                }
                TextField("What you saw (evidence)", text: Binding(get: { evidence[key] ?? "" }, set: { evidence[key] = String($0.prefix(4000)) }),
                          axis: .vertical)
                    .lineLimit(2...6)
            }
        }
        if item.decidedInViewer {
            if let viewer = tools.live.state.viewerURL, let url = SteelTools.reviewURL(viewer: viewer, session: item.sessionId) {
                Button("Approve or reject in Steel's viewer", systemImage: "arrow.up.forward.square") { openURL(url) }
            } else {
                Text("Approve or reject this in Steel's own viewer: your key cannot decide reviews.")
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary)
            }
        }
        ForEach(item.ownActions, id: \.self) { action in
            Button(SteelTools.actionTitle(action)) { Task { await act(item, action) } }
                .disabled(busy || !allowed(item, action))
        }
        if item.ownActions.contains("retry"), !(tools.live.hasControl && tools.steel == item.sessionId) {
            Text("Take control of this task's browser to resume it.").font(Typo.caption).foregroundStyle(Theme.tertiary)
        }
    }

    private func allowed(_ item: SteelTools.InboxItem, _ action: String) -> Bool {
        guard action == "retry" else { return true }
        guard tools.live.hasControl, tools.steel == item.sessionId else { return false }
        guard item.uncertain else { return true }
        let key = item.id + "#" + item.revisionKey
        return !(outcomes[key] ?? "").isEmpty && !(evidence[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func act(_ item: SteelTools.InboxItem, _ action: String) async {
        if action == "open" { await tools.open(steel: item.sessionId); return }
        busy = true
        defer { busy = false }
        let key = item.id + "#" + item.revisionKey
        do {
            let body = try SteelTools.inboxAction(item, decision: action, outcome: outcomes[key], evidence: evidence[key] ?? "",
                                                  token: tools.steel == item.sessionId ? tools.live.token : nil)
            _ = try await tools.api.work(post: body)
            error = nil
            await load()
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }

    private func load() async {
        do {
            let out = try await tools.api.work("inbox")
            items = SteelTools.inbox(out)
            unavailable = SteelTools.unavailable(out)
            error = nil
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

// MARK: Procedures

struct SteelProceduresPage: View {
    var tools: SteelToolsModel
    @State private var procedures: [SteelTools.Procedure]?
    @State private var unavailable: [String] = []
    @State private var error: String?

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let procedures {
                    if procedures.isEmpty {
                        Section {
                            Text("No reusable procedures yet. Record a demonstration, or save an acceptance check from a comment.")
                                .foregroundStyle(Theme.secondary)
                        }
                    }
                    Section {
                        ForEach(procedures) { p in
                            Button {
                                tools.running = p
                                tools.path.append(.run)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack {
                                        Text(p.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                                        Spacer(minLength: 0)
                                        Text("Version \(p.version)").font(Typo.caption).foregroundStyle(Theme.tertiary)
                                    }
                                    if !p.description.isEmpty { Text(p.description).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3) }
                                }
                            }
                            .accessibilityIdentifier("steel.procedure.\(p.id)")
                        }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
                if !unavailable.isEmpty {
                    Section { Text("Unavailable: \(unavailable.joined(separator: ", "))").font(Typo.footnote).foregroundStyle(Theme.tertiary) }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Procedures")
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task { await load() }
    }

    private func load() async {
        do {
            let out = try await tools.api.work("procedures")
            procedures = SteelTools.procedures(out)
            unavailable = SteelTools.unavailable(out)
            error = nil
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

/// Configure run: the procedure's inputs, then Start procedure in a new isolated browser.
struct SteelRunPage: View {
    var tools: SteelToolsModel
    @State private var values: [String: String] = [:]
    @State private var filled = false
    @State private var error: String?
    @State private var busy = false
    /// A network retry keeps the same idempotency key until the inputs change (client.js).
    @State private var attempt: (fingerprint: String, key: String)?

    var body: some View {
        Group {
            if let p = tools.running {
                Form {
                    Section {
                        Text(p.description.isEmpty ? "Runs in a new isolated browser." : p.description + " Runs in a new isolated browser.")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    if p.fields.isEmpty {
                        Section { Text("This procedure takes no inputs.").foregroundStyle(Theme.secondary) }
                    } else {
                        Section("Inputs") { ForEach(p.fields) { field($0) } }
                    }
                    if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                    Section {
                        Button("Start procedure") { Task { await start(p) } }
                            .buttonStyle(.dsPrimary)
                            .disabled(busy)
                            .accessibilityIdentifier("steel.procedure.start")
                    }
                }
                .dsGroupedList()
                .navigationTitle("Run \(p.name)")
                .onAppear {
                    guard !filled else { return }
                    filled = true
                    for f in p.fields where values[f.key] == nil { values[f.key] = f.initialText }
                }
            } else {
                EmptyState("No procedure chosen", systemImage: "list.bullet.rectangle")
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func field(_ f: SteelTools.Field) -> some View {
        let value = Binding(get: { values[f.key] ?? "" }, set: { values[f.key] = $0 })
        VStack(alignment: .leading, spacing: Space.xs) {
            if !f.choices.isEmpty {
                Picker(f.title + (f.required ? " (required)" : ""), selection: value) {
                    Text(f.required ? "Choose" : "None").tag("")
                    ForEach(f.choices.map(SteelTools.text), id: \.self) { Text($0).tag($0) }
                }
            } else if f.type == "boolean" {
                HStack {
                    Text(f.title).font(Typo.body)
                    Spacer()
                    Toggle(isOn: Binding(get: { value.wrappedValue == "true" }, set: { value.wrappedValue = $0 ? "true" : "false" })) { EmptyView() }
                        .accessibilityLabel(f.title).fixedSize()
                }
            } else {
                Text(f.title + (f.required ? " (required)" : "")).font(Typo.footnoteStrong).foregroundStyle(Theme.secondary)
                TextField(placeholder(f), text: value, axis: f.simple ? .horizontal : .vertical)
                    .keyboardType(f.type == "number" || f.type == "integer" ? .decimalPad : .default)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .font(f.simple ? Typo.body : Typo.code)
            }
            if !f.description.isEmpty { Text(f.description).font(Typo.caption).foregroundStyle(Theme.tertiary) }
        }
    }

    private func placeholder(_ f: SteelTools.Field) -> String {
        if !f.simple { return "JSON" }
        return f.type == "number" || f.type == "integer" ? "Number" : "Text"
    }

    private func start(_ p: SteelTools.Procedure) async {
        busy = true
        defer { busy = false }
        do {
            let inputs = try SteelTools.inputs(p.fields, values: values)
            let fingerprint = "\(p.id)#\(p.version)#" + SteelTools.text(inputs)
            if attempt?.fingerprint != fingerprint { attempt = (fingerprint, UUID().uuidString) }
            _ = try await tools.api.work(post: ["action": "procedure-run", "id": .string(p.id), "version": .number(Double(p.version)),
                                                "inputs": inputs, "idempotencyKey": .string(attempt?.key ?? UUID().uuidString)])
            attempt = nil
            error = nil
            tools.say("Started \(p.name).")
            tools.path = [.inbox]
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

// MARK: Completion receipts

struct SteelReceiptsPage: View {
    var tools: SteelToolsModel
    @State private var receipts: [SteelTools.Receipt]?
    @State private var error: String?

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let receipts {
                    if receipts.isEmpty { Section { Text("No completion receipts yet.").foregroundStyle(Theme.secondary) } }
                    ForEach(receipts) { r in
                        Section {
                            VStack(alignment: .leading, spacing: 2) {
                                Label(r.title, systemImage: icon(r.status)).font(Typo.bodyStrong).foregroundStyle(color(r.status))
                                if !r.summary.isEmpty { Text(r.summary).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            }
                            ForEach(r.checks) { c in
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("\(c.label): \(c.status)").font(Typo.callout)
                                    if !c.reason.isEmpty { Text(c.reason).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                                }
                            }
                            if let s = r.sessionId { Button("Open browser") { Task { await tools.open(steel: s) } } }
                        }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Completion receipts")
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task { await load() }
    }

    private func icon(_ s: String) -> String {
        switch s {
        case "verified": "checkmark.seal.fill"
        case "failed": "xmark.octagon"
        case "uncertain": "questionmark.circle"
        default: "hourglass"
        }
    }

    private func color(_ s: String) -> Color {
        switch s {
        case "verified": Theme.success
        case "failed": Theme.danger
        case "uncertain": Theme.warnText
        default: Theme.ink
        }
    }

    private func load() async {
        do {
            receipts = SteelTools.receipts(try await tools.api.work("receipts"))
            error = nil
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

// MARK: Activity

struct SteelActivityPage: View {
    var tools: SteelToolsModel
    @State private var entries: [SteelTools.Entry]?
    @State private var error: String?
    @State private var shown: SteelTools.Entry?

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if tools.steel == nil {
                    Section { Text("This chat has no browser yet.").foregroundStyle(Theme.secondary) }
                } else if let entries {
                    if entries.isEmpty { Section { Text("No activity yet.").foregroundStyle(Theme.secondary) } }
                    Section {
                        ForEach(entries) { e in row(e) }
                    } footer: {
                        if !entries.isEmpty { Text("The 30 latest steps of this browser, newest first.") }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Activity")
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task(id: tools.steel) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .sheet(item: $shown) { e in
            if let steel = tools.steel {
                NavigationStack {
                    SteelShot(api: tools.api, steel: steel, seq: e.seq, height: nil)
                        .padding(Space.m)
                        .navigationTitle(e.label).navigationBarTitleDisplayMode(.inline)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }
                .dsSheet()
            }
        }
    }

    @ViewBuilder private func row(_ e: SteelTools.Entry) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(e.label).font(Typo.bodyStrong)
            Text([e.at.map { $0.formatted(date: .omitted, time: .standard) }, e.detail.isEmpty ? nil : e.detail]
                .compactMap { $0 }.joined(separator: " · "))
                .font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2)
            if e.screenshot, let steel = tools.steel {
                Button { shown = e } label: {
                    SteelShot(api: tools.api, steel: steel, seq: e.seq, height: 100)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Screenshot for \(e.label)")
            }
        }
    }

    private func load() async {
        guard let steel = tools.steel else { return }
        do {
            entries = SteelTools.entries(try await tools.api.session(steel, "timeline"))
            error = nil
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

/// A timeline screenshot, read through the panel's authenticated route.
struct SteelShot: View {
    var api: SteelLiveClient
    var steel: String
    var seq: Int
    /// A thumbnail's height; nil: as wide as there is room.
    var height: CGFloat?
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            } else if failed {
                Label("Screenshot unavailable", systemImage: "photo").font(Typo.caption).foregroundStyle(Theme.tertiary)
            } else {
                RoundedRectangle(cornerRadius: Radius.sm).fill(Theme.sunken).overlay(ProgressView())
                    .frame(width: (height ?? 180) * 1.6)
            }
        }
        .frame(height: height, alignment: .leading)
        .frame(maxWidth: height == nil ? .infinity : nil, alignment: .leading)
        .task(id: "\(steel)#\(seq)") {
            do { image = UIImage(data: try await api.asset(steel: steel, screenshot: seq)); failed = image == nil } catch { failed = true }
        }
    }
}

// MARK: Downloads

struct SteelDownloadsPage: View {
    var tools: SteelToolsModel
    @State private var files: [SteelTools.Download]?
    @State private var error: String?
    @State private var opening: String?
    @State private var share: ShareItem?

    struct ShareItem: Identifiable { var url: URL; var id: URL { url } }

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if tools.steel == nil {
                    Section { Text("This chat has no browser yet.").foregroundStyle(Theme.secondary) }
                } else if let files {
                    if files.isEmpty { Section { Text("No downloads yet.").foregroundStyle(Theme.secondary) } }
                    Section {
                        ForEach(files) { f in
                            Button { Task { await open(f) } } label: {
                                HStack(spacing: Space.m) {
                                    Image(systemName: "doc").foregroundStyle(Theme.secondary)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(f.path).font(Typo.body).foregroundStyle(Theme.ink).lineLimit(2)
                                        Text(f.sizeText).font(Typo.caption).foregroundStyle(Theme.tertiary)
                                    }
                                    Spacer(minLength: 0)
                                    if opening == f.path { ProgressView() } else { Image(systemName: "square.and.arrow.up").foregroundStyle(Theme.tertiary) }
                                }
                            }
                            .disabled(opening != nil)
                        }
                    } footer: {
                        if !files.isEmpty { Text("Files the browser downloaded. Tap one to save or share it.") }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Downloads")
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task(id: tools.steel) { await load() }
        .sheet(item: $share) { ShareSheet(items: [$0.url]) }
    }

    private func open(_ f: SteelTools.Download) async {
        guard let steel = tools.steel else { return }
        opening = f.path
        defer { opening = nil }
        do {
            let data = try await tools.api.asset(steel: steel, file: f.path)
            let dir = FileManager.default.temporaryDirectory.appending(path: "steel-downloads/\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appending(path: f.name)
            try data.write(to: url)
            share = ShareItem(url: url)
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }

    private func load() async {
        guard let steel = tools.steel else { return }
        do {
            files = SteelTools.downloads(try await tools.api.session(steel, "files"))
            error = nil
        } catch {
            self.error = (error as? SteelLiveClient.Failure)?.message ?? error.localizedDescription
        }
    }
}

// MARK: Your browsers

struct SteelBrowsersPage: View {
    var tools: SteelToolsModel

    var body: some View {
        PageList {
            Group {
                Section {
                    if tools.live.state.sessions.isEmpty { Text("Only this chat's browser.").foregroundStyle(Theme.secondary) }
                    ForEach(tools.live.state.sessions) { s in
                        Button { Task { await tools.open(steel: s.id) } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(title(s)).font(Typo.body).foregroundStyle(Theme.ink)
                                    if !s.status.isEmpty { Text(s.status).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                                }
                                Spacer(minLength: 0)
                                if s.id == tools.steel { Image(systemName: "checkmark").foregroundStyle(Theme.accentText) }
                            }
                        }
                    }
                } header: {
                    Text("Browsers")
                } footer: {
                    Text("The browser this chat's agent uses is shown first. Switching lets go of control.")
                }
                if !tools.live.state.parked.isEmpty {
                    Section("Saved for later") {
                        ForEach(tools.live.state.parked) { s in
                            HStack {
                                Text(s.name.isEmpty ? String(s.id.prefix(8)) : s.name).font(Typo.body)
                                Spacer(minLength: 0)
                                Button("Open saved browser") { Task { await tools.open(steel: s.id) } }
                                    .font(Typo.footnoteStrong)
                            }
                        }
                    }
                }
                if !tools.live.steelPick.isEmpty {
                    Section { Button("Back to this chat's browser") { Task { tools.toolsOpen = false; await tools.live.choose(steel: "") } } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Your browsers")
    }

    private func title(_ s: SteelLive.Session) -> String {
        if s.mine { return "This chat" }
        if !s.name.isEmpty { return s.name }
        return s.status == "idle" ? "Idle browser" : "Session \(s.id.prefix(8))"
    }
}

// MARK: Acceptance check

struct SteelCheckPage: View {
    var tools: SteelToolsModel

    var body: some View {
        Group {
            if let check = tools.check {
                form(check)
            } else {
                EmptyState("No check yet", systemImage: "checkmark.circle",
                           description: Text("Comment on the page with control, then choose Make acceptance check."))
            }
        }
        .navigationTitle("Acceptance check").navigationBarTitleDisplayMode(.inline)
    }

    private func binding(_ key: WritableKeyPath<SteelTools.CheckDraft, String>) -> Binding<String> {
        Binding(get: { tools.check?[keyPath: key] ?? "" }, set: { v in tools.check?[keyPath: key] = v; tools.clearCheckResult() })
    }

    @ViewBuilder private func form(_ check: SteelTools.CheckDraft) -> some View {
        Form {
            Section {
                TextField("Check label", text: binding(\.label))
                Picker("Check", selection: Binding(get: { check.kind }, set: { kind in
                    tools.check?.kind = kind
                    tools.check?.expected = kind == "url" ? check.url : ""
                    tools.clearCheckResult()
                })) {
                    ForEach(SteelTools.checkKinds, id: \.self) { Text(SteelTools.kindTitle($0)).tag($0) }
                }
                if check.kind != "url" {
                    TextField("CSS selector", text: binding(\.selector))
                        .font(Typo.code).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if check.kind == "checked" || check.kind == "enabled" {
                    Picker("Expected", selection: Binding(get: { check.expected == "false" ? "false" : "true" }, set: { v in
                        tools.check?.expected = v
                        tools.clearCheckResult()
                    })) {
                        Text("Yes").tag("true")
                        Text("No").tag("false")
                    }
                } else if check.kind != "visible" {
                    TextField(check.kind == "url" ? "Expected address" : "Expected text", text: binding(\.expected))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            } footer: {
                Text("Starts from \(check.url). A selector that matches more than one element cannot be checked.")
            }
            if let r = tools.checkResult { result(r) }
            Section {
                Button("Check current page") { Task { await tools.runCheck(save: false) } }
                    .disabled(tools.busy || !tools.live.hasControl)
                    .accessibilityIdentifier("steel.check.run")
                Button("Save as procedure") { Task { await tools.runCheck(save: true) } }
                    .buttonStyle(.dsPrimary)
                    .disabled(tools.busy || !tools.live.hasControl)
                    .accessibilityIdentifier("steel.check.save")
                Button("Discard check", role: .destructive) { tools.check = nil; tools.clearCheckResult(); tools.path.removeAll { $0 == .check } }
            } footer: {
                if !tools.live.hasControl { Text("Take control to check the page or save the check.") }
            }
        }
        .dsGroupedList()
    }

    @ViewBuilder private func result(_ r: SteelTools.CheckResult) -> some View {
        Section("Result") {
            Label(r.title, systemImage: r.status == "passed" ? "checkmark.circle.fill" : r.status == "failed" ? "xmark.circle" : "questionmark.circle")
                .foregroundStyle(r.status == "passed" ? Theme.success : r.status == "failed" ? Theme.danger : Theme.warnText)
                .font(Typo.bodyStrong)
            if !r.reason.isEmpty { Text(r.reason).font(Typo.footnote) }
            if !r.actual.isEmpty { LabeledContent("Found", value: r.actual) }
            if !r.url.isEmpty { LabeledContent("Page", value: r.url) }
            if let at = r.observed { LabeledContent("Observed", value: at.formatted(date: .abbreviated, time: .standard)) }
            if let data = r.evidence, let image = UIImage(data: data) {
                Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: Radius.sm))
                    .accessibilityLabel("Screenshot evidence")
            }
            if !r.sha256.isEmpty { Text("Screenshot SHA-256: \(r.sha256)").font(Typo.caption).foregroundStyle(Theme.tertiary).textSelection(.enabled) }
        }
    }
}

// MARK: Recorded demonstration

struct SteelRecordingPage: View {
    @Bindable var tools: SteelToolsModel

    var body: some View {
        Group {
            if let d = tools.demonstration {
                Form {
                    Section {
                        Text("Clicks use semantic selectors and need review when replayed. Typed text becomes a run-time input; keystrokes are not saved.")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    if tools.recording {
                        Section { Button("Stop recording") { Task { await tools.stopRecording() } } }
                    }
                    ForEach(d.omissions, id: \.self) { o in
                        Section { Label(o, systemImage: "exclamationmark.triangle").foregroundStyle(Theme.warnText).font(Typo.footnote) }
                    }
                    Section("Steps") {
                        if d.steps.isEmpty { Text("No steps recorded.").foregroundStyle(Theme.secondary) }
                        ForEach(Array(d.steps.enumerated()), id: \.element.id) { i, s in
                            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                                Text("\(i + 1).").font(Typo.footnoteStrong).foregroundStyle(Theme.tertiary)
                                Text(s.summary).font(Typo.callout)
                                Spacer(minLength: 0)
                                if s.reviewed { Text("Review on replay").font(Typo.caption).foregroundStyle(Theme.warnText) }
                            }
                        }
                    }
                    if !d.inputs.isEmpty {
                        Section("Run-time inputs") {
                            ForEach(d.inputs) { f in
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(f.title).font(Typo.callout)
                                    if !f.description.isEmpty { Text(f.description).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                                }
                            }
                        }
                    }
                    if !tools.recording {
                        Section {
                            TextField("Procedure name", text: Binding(get: { tools.demoName }, set: { tools.demoName = String($0.prefix(200)) }))
                            TextField("Completion element (CSS selector)", text: $tools.demoSelector, prompt: Text("#confirmation"))
                                .font(Typo.code).textInputAutocapitalization(.never).autocorrectionDisabled()
                            TextField("Expected text (empty: check it is visible)", text: $tools.demoExpected)
                        } header: {
                            Text("Save as a procedure")
                        } footer: {
                            Text("The completion check must pass on this page before the procedure is saved.")
                        }
                        Section {
                            Button("Save reviewed procedure") { Task { _ = await tools.saveRecording() } }
                                .buttonStyle(.dsPrimary)
                                .disabled(tools.busy || !tools.canSaveRecording || !tools.live.hasControl)
                                .accessibilityIdentifier("steel.recording.save")
                            Button("Discard recording", role: .destructive) {
                                Task { await tools.discardRecording(); tools.path.removeAll { $0 == .recording } }
                            }
                            .disabled(tools.busy)
                        } footer: {
                            if !tools.live.hasControl { Text("Take control of the recorded page to save it.") }
                        }
                    }
                }
                .dsGroupedList()
            } else {
                EmptyState("No recording", systemImage: "record.circle",
                           description: Text("Take control, then choose Record demonstration and use the page."))
            }
        }
        .navigationTitle("Review recorded procedure").navigationBarTitleDisplayMode(.inline)
    }
}
#endif
