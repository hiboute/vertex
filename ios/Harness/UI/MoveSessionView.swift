import SwiftUI

/// Move the open session between the cloud and a Mac (`/api/environments/move`):
/// the same chat goes on, its folder (branch, commits, changes, new files) is
/// copied to the other place and its tools act there. Files git ignores stay
/// behind, and the old folder keeps its changes in a git stash.
///
/// Laid out as a route: where the session works now, an arrow, where it goes.
/// Each place is a card to pick; the move then shows its steps as a checklist.
struct MoveSessionView: View {
    var sessionId: String
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    #if os(macOS)
    @Environment(Connection.self) private var connection
    #endif

    @State private var options: SessionMoveOptions?
    @State private var folders: [String: String] = [:]
    @State private var target: MoveTarget?
    @State private var working: SessionMoveProgress?
    @State private var movingTo: MoveTarget?
    @State private var error: String?
    @State private var done: SessionMoveResult?

    #if DEBUG
    /// Look snapshots: a sheet in a given state, without the network.
    init(sessionId: String, preview options: SessionMoveOptions?, target: MoveTarget? = nil,
         working: SessionMoveProgress? = nil, error: String? = nil, done: SessionMoveResult? = nil) {
        self.sessionId = sessionId
        _options = State(initialValue: options)
        _target = State(initialValue: target)
        _working = State(initialValue: working)
        _movingTo = State(initialValue: working != nil ? target : nil)
        _error = State(initialValue: error)
        _done = State(initialValue: done)
        previewing = true
    }
    private var previewing = false
    #endif

    init(sessionId: String) { self.sessionId = sessionId }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xl) {
                    route
                    if let done {
                        doneCard(done)
                    } else if let working {
                        steps(working)
                    } else if let o = options {
                        if let refusal = o.refusal {
                            banner(refusal, icon: "hourglass", tint: Theme.warnText, fill: Theme.warnTint)
                        } else {
                            destinations(o)
                        }
                    } else if error == nil {
                        HStack { Spacer(); ProgressView(); Spacer() }.padding(.vertical, Space.xl)
                    }
                    if let error { banner(error, icon: "exclamationmark.triangle.fill", tint: Theme.danger, fill: Theme.dangerTint) }
                    if done == nil { whatMoves }
                }
                .padding(Space.xl)
            }
            .background(Theme.bg)
            .navigationTitle("Move this Session")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if done == nil {
                        Button("Cancel") { dismiss() }.disabled(working != nil)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if done != nil {
                        Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
                    } else if options?.refusal == nil, options != nil {
                        Button(moveTitle) { start() }
                            .keyboardShortcut(.defaultAction)
                            .disabled(!canMove)
                            .accessibilityIdentifier("move.go")
                    }
                }
            }
        }
        .task {
            #if DEBUG
            if previewing { return }
            #endif
            await load()
        }
    }

    // MARK: The route: here → there

    private var route: some View {
        HStack(spacing: Space.m) {
            placeCard(caption: "Now", place: options.map(MovePlace.from) ?? .loading, emphasis: false)
            ZStack {
                Circle().fill(Theme.sunken).frame(width: 32, height: 32)
                Image(systemName: done != nil ? "checkmark" : "arrow.right")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(done != nil ? Theme.success : (destination == nil ? Theme.tertiary : Theme.brand))
                    .symbolEffect(.pulse, isActive: working != nil)
            }
            placeCard(caption: done != nil ? "Now here" : "Moving to", place: destination ?? .unpicked, emphasis: destination != nil)
        }
    }

    /// Where the route ends: the place picked (or being moved to, or moved to).
    private var destination: MovePlace? {
        if let done { return MovePlace(done) }
        guard let o = options, let t = movingTo ?? target else { return nil }
        switch t {
        case .cloud: return .cloud(path: nil)
        case .device(let id):
            guard let d = o.devices.first(where: { $0.id == id }) else { return nil }
            return .mac(name: thisMac(d) ? "This Mac" : d.name, icon: MovePlace.icon(for: d.name), path: folder(d))
        }
    }

    private func placeCard(caption: String, place: MovePlace, emphasis: Bool) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Text(caption.uppercased()).font(Typo.micro.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.tertiary)
            HStack(spacing: Space.s) {
                Image(systemName: place.icon)
                    .font(.system(size: 18, weight: .regular))
                    .foregroundStyle(emphasis ? Theme.brand : Theme.secondary)
                    .frame(width: 26)
                Text(place.title).font(Typo.bodyStrong).foregroundStyle(place.isPlaceholder ? Theme.tertiary : Theme.ink).lineLimit(1)
            }
            Text(place.path.map(MovePlace.short) ?? " ")
                .font(Typo.caption.monospaced()).foregroundStyle(Theme.tertiary)
                .lineLimit(1).truncationMode(.middle)
                .help(place.path ?? "")
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(emphasis ? Theme.accentTint : Theme.sunken))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
            .strokeBorder(emphasis ? Theme.brand.opacity(0.45) : Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: place.isPlaceholder ? [4, 3] : [])))
    }

    // MARK: Destinations

    @ViewBuilder
    private func destinations(_ o: SessionMoveOptions) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            sectionTitle("Where to")
            if o.cloud {
                destinationRow(.cloud, icon: "cloud", title: "Cloud", detail: "The harness server, in a clone of the repository", status: .online)
            }
            ForEach(ordered(o.devices)) { d in
                destinationRow(.device(d.id), icon: MovePlace.icon(for: d.name), title: thisMac(d) ? "This Mac" : d.name,
                               detail: thisMac(d) ? d.name : nil, status: d.online ? .online : .offline)
                if target == .device(d.id), d.online { folderField(d) }
            }
            if !o.cloud && o.devices.isEmpty {
                banner("No Mac has connected yet: open Vertex for Mac, signed in to this harness.", icon: "laptopcomputer.slash", tint: Theme.secondary, fill: Theme.sunken)
            }
        }
    }

    private enum Status { case online, offline }

    private func destinationRow(_ t: MoveTarget, icon: String, title: String, detail: String?, status: Status) -> some View {
        let picked = target == t
        let enabled = status == .online
        return Button { target = t } label: {
            HStack(spacing: Space.m) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(picked ? Theme.brand.opacity(0.14) : Theme.sunken)
                    Image(systemName: icon).font(.system(size: 17)).foregroundStyle(picked ? Theme.brand : Theme.secondary)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                    HStack(spacing: 5) {
                        Circle().fill(enabled ? Theme.success : Theme.idle).frame(width: 7, height: 7)
                        Text(enabled ? (detail.map { "Online · \($0)" } ?? "Online") : "Offline · open Vertex on it to move here")
                            .font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 18)).foregroundStyle(picked ? Theme.brand : Theme.hairline)
            }
            .padding(.horizontal, Space.m).padding(.vertical, Space.s + 2)
            .contentShape(Rectangle())
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(picked ? Theme.accentTint : Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(picked ? Theme.brand.opacity(0.5) : Theme.hairline, lineWidth: 1))
            .opacity(enabled ? 1 : 0.55)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(t == .cloud ? "move.cloud" : "move.device.\(t.deviceId ?? "")")
    }

    private func folderField(_ d: SessionMoveOptions.Device) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.s) {
                Image(systemName: "folder").foregroundStyle(Theme.tertiary)
                TextField("Folder on \(d.name)", text: folderBinding(d))
                    .textFieldStyle(.roundedBorder)
                    .font(Typo.callout.monospaced())
                    .accessibilityIdentifier("move.folder.\(d.id)")
                #if os(macOS)
                if thisMac(d) {
                    Button("Choose…") { if let p = MacFolderPanel.choose(start: folders[d.id] ?? d.suggested) { folders[d.id] = p } }
                }
                #endif
            }
            Text("A clean clone of the same repository, or a new or empty folder.")
                .font(Typo.caption).foregroundStyle(Theme.tertiary)
                .padding(.leading, 26)
        }
        .padding(.leading, 50).padding(.trailing, Space.xs).padding(.bottom, Space.xs)
    }

    // MARK: What moves

    private var whatMoves: some View {
        HStack(alignment: .top, spacing: Space.m) {
            column("Comes along", icon: "shippingbox.fill", tint: Theme.success, items: [
                ("arrow.triangle.branch", "The branch and its commits"),
                ("pencil.line", "Staged and unstaged changes"),
                ("doc.badge.plus", "New files"),
                ("bubble.left.and.bubble.right", "The chat, its model and connectors"),
            ])
            column("Stays behind", icon: "archivebox", tint: Theme.tertiary, items: [
                ("eye.slash", "Files git ignores (dependencies, build output)"),
                ("tray.full", "The old folder keeps its changes in a git stash"),
                ("gearshape.2", "Background jobs already running"),
            ])
        }
    }

    private func column(_ title: String, icon: String, tint: Color, items: [(String, String)]) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Label(title, systemImage: icon).font(Typo.captionStrong).foregroundStyle(tint)
            ForEach(items, id: \.1) { item in
                HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                    Image(systemName: item.0).font(Typo.caption).foregroundStyle(Theme.tertiary).frame(width: 16)
                    Text(item.1).font(Typo.caption).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Theme.sunken.opacity(0.6)))
    }

    // MARK: Progress and result

    private func steps(_ p: SessionMoveProgress) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            sectionTitle("Moving").padding(.bottom, Space.s)
            ForEach(Array(SessionMoveProgress.steps.enumerated()), id: \.offset) { i, step in
                let state = p.state(of: step.id)
                HStack(alignment: .top, spacing: Space.m) {
                    VStack(spacing: 0) {
                        ZStack {
                            Circle().fill(state == .done ? Theme.success : state == .current ? Theme.brand.opacity(0.15) : Theme.sunken)
                                .frame(width: 22, height: 22)
                            switch state {
                            case .done: Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
                            case .current: ProgressView().controlSize(.mini)
                            case .waiting: Circle().fill(Theme.idle).frame(width: 6, height: 6)
                            }
                        }
                        if i < SessionMoveProgress.steps.count - 1 {
                            Rectangle().fill(state == .done ? Theme.success.opacity(0.5) : Theme.hairline).frame(width: 2, height: 18)
                        }
                    }
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text(step.title).font(state == .current ? Typo.calloutStrong : Typo.callout)
                            .foregroundStyle(state == .waiting ? Theme.tertiary : Theme.ink)
                        if step.id == "copying", state == .current, let size = p.size, size > 0 {
                            ProgressView(value: Double(min(p.copied, size)), total: Double(size))
                                .tint(Theme.brand).frame(maxWidth: 260)
                            Text("\(ByteCountFormatter.string(fromByteCount: Int64(p.copied), countStyle: .file)) of \(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))")
                                .font(Typo.caption.monospacedDigit()).foregroundStyle(Theme.tertiary)
                        }
                    }
                    .padding(.top, 2)
                    Spacer(minLength: 0)
                }
            }
            Text("This copies the folder and can take a minute. The chat stays as it is.")
                .font(Typo.caption).foregroundStyle(Theme.tertiary).padding(.top, Space.s)
        }
        .padding(Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
    }

    private func doneCard(_ r: SessionMoveResult) -> some View {
        VStack(alignment: .leading, spacing: Space.m) {
            HStack(spacing: Space.s) {
                Image(systemName: "checkmark.seal.fill").font(.system(size: 22)).foregroundStyle(Theme.success)
                Text("Moved to \(r.toKind == "device" ? (r.deviceName ?? "the Mac") : "the cloud")").font(Typo.title)
            }
            VStack(alignment: .leading, spacing: Space.xs) {
                if let branch = r.branch { fact("arrow.triangle.branch", branch) }
                fact("folder", r.path)
                if r.stashed { fact("tray.full", "The old folder's changes are in a git stash there") }
            }
            Text("Send your next message to continue there.").font(Typo.callout).foregroundStyle(Theme.secondary)
            ForEach(r.warnings, id: \.self) { w in
                Label(w, systemImage: "exclamationmark.circle").font(Typo.caption).foregroundStyle(Theme.warnText)
            }
        }
        .padding(Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Theme.successTint))
    }

    private func fact(_ icon: String, _ text: String) -> some View {
        HStack(spacing: Space.s) {
            Image(systemName: icon).font(Typo.caption).foregroundStyle(Theme.tertiary).frame(width: 16)
            Text(text).font(Typo.caption.monospaced()).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
        }
    }

    // MARK: Pieces

    private func sectionTitle(_ s: String) -> some View {
        Text(s.uppercased()).font(Typo.micro.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.tertiary)
    }

    private func banner(_ text: String, icon: String, tint: Color, fill: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
            Image(systemName: icon).foregroundStyle(tint)
            Text(text).font(Typo.callout).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
        }
        .padding(Space.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(fill))
    }

    // MARK: Logic

    private var moveTitle: String {
        guard let d = destination else { return "Move" }
        return "Move to \(d.title)"
    }

    private var canMove: Bool {
        guard working == nil, let o = options, let t = target else { return false }
        switch t {
        case .cloud: return o.cloud
        case .device(let id):
            guard let d = o.devices.first(where: { $0.id == id }), d.online else { return false }
            return !folder(d).trimmingCharacters(in: .whitespaces).isEmpty
        }
    }

    private func thisMac(_ d: SessionMoveOptions.Device) -> Bool {
        #if os(macOS)
        return d.id == connection.runner.deviceId
        #else
        return false
        #endif
    }

    /// This Mac first, then the others online, then the offline ones.
    private func ordered(_ devices: [SessionMoveOptions.Device]) -> [SessionMoveOptions.Device] {
        devices.enumerated().sorted { a, b in
            let ka = (thisMac(a.element) ? 0 : 1, a.element.online ? 0 : 1, a.offset)
            let kb = (thisMac(b.element) ? 0 : 1, b.element.online ? 0 : 1, b.offset)
            return ka < kb
        }.map(\.element)
    }

    private func folder(_ d: SessionMoveOptions.Device) -> String { folders[d.id] ?? d.suggested ?? "" }

    private func folderBinding(_ d: SessionMoveOptions.Device) -> Binding<String> {
        Binding(get: { folder(d) }, set: { folders[d.id] = $0 })
    }

    private func load() async {
        do {
            let o = try await SessionMove.options(store.rpc, sessionId: sessionId)
            options = o
            if target == nil { target = defaultTarget(o) }
        } catch { self.error = error.localizedDescription }
    }

    /// Back to the cloud from a Mac; otherwise this Mac, or the first Mac online.
    private func defaultTarget(_ o: SessionMoveOptions) -> MoveTarget? {
        if o.cloud { return .cloud }
        let online = ordered(o.devices).filter { $0.online && $0.id != o.fromDeviceId }
        return online.first.map { .device($0.id) }
    }

    private func start() {
        guard canMove, let t = target else { return }
        error = nil
        movingTo = t
        working = SessionMoveProgress(state: "running", step: "checking")
        let deviceId = t.deviceId
        let root = options?.devices.first { $0.id == deviceId }.map { folder($0).trimmingCharacters(in: .whitespaces) }
        Task {
            do {
                let result = try await SessionMove.move(store.rpc, sessionId: sessionId, deviceId: deviceId, root: root) { p in
                    working = p
                }
                done = result
                await store.refresh()
            } catch {
                self.error = error.localizedDescription
                movingTo = nil
            }
            working = nil
        }
    }
}

/// A place the sheet can move the session to.
enum MoveTarget: Hashable {
    case cloud
    case device(String)
    var deviceId: String? { if case .device(let id) = self { id } else { nil } }
}

/// One end of the route, as its card shows it.
struct MovePlace: Equatable {
    var title: String
    var icon: String
    var path: String?
    var isPlaceholder = false

    static let loading = MovePlace(title: "…", icon: "ellipsis", path: nil, isPlaceholder: true)
    static let unpicked = MovePlace(title: "Pick a place", icon: "questionmark.circle", path: nil, isPlaceholder: true)
    static func cloud(path: String?) -> MovePlace { MovePlace(title: "Cloud", icon: "cloud", path: path) }
    static func mac(name: String, icon: String, path: String?) -> MovePlace { MovePlace(title: name, icon: icon, path: path) }

    static func from(_ o: SessionMoveOptions) -> MovePlace {
        o.fromKind == "device"
            ? .mac(name: o.fromDeviceName ?? "Mac", icon: icon(for: o.fromDeviceName ?? ""), path: o.fromPath)
            : .cloud(path: o.fromPath)
    }

    init(title: String, icon: String, path: String?, isPlaceholder: Bool = false) {
        self.title = title; self.icon = icon; self.path = path; self.isPlaceholder = isPlaceholder
    }

    init(_ r: SessionMoveResult) {
        self = r.toKind == "device" ? .mac(name: r.deviceName ?? "Mac", icon: Self.icon(for: r.deviceName ?? ""), path: r.path) : .cloud(path: r.path)
    }

    /// The Mac's picture from its name: a Mac mini, a MacBook, an iMac or a Mac Studio.
    static func icon(for name: String) -> String {
        let n = name.lowercased()
        if n.contains("mini") { return "macmini" }
        if n.contains("macbook") || n.contains("laptop") { return "laptopcomputer" }
        if n.contains("studio") { return "macstudio" }
        if n.contains("imac") { return "desktopcomputer" }
        return "desktopcomputer"
    }

    /// A path for a card: "~" for a Mac home folder, the worktree folder's repository kept.
    static func short(_ path: String) -> String {
        if let r = path.range(of: #"^/Users/[^/]+"#, options: .regularExpression) { return "~" + path[r.upperBound...] }
        return path
    }
}

extension SessionMoveProgress {
    enum StepState { case done, current, waiting }

    /// The steps of a move, in order, as the server names them.
    static let steps: [(id: String, title: String)] = [
        ("checking", "Check both places"),
        ("packing", "Pack the folder"),
        ("copying", "Copy it over"),
        ("unpacking", "Unpack it there"),
        ("finishing", "Clean up the old folder"),
    ]

    func state(of id: String) -> StepState {
        let order = Self.steps.map(\.id)
        if state == "done" || step == "done" { return .done }
        guard let now = order.firstIndex(of: step), let mine = order.firstIndex(of: id) else { return id == order.first ? .current : .waiting }
        return mine < now ? .done : mine == now ? .current : .waiting
    }
}
