import SwiftUI

/// Sizes for the environment pickers: the Mac's compact popovers, larger and
/// easier to tap on the phone.
enum EnvUI {
    #if os(macOS)
    static let isMac = true
    #else
    static let isMac = false
    #endif

    static func font(_ size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> Font {
        let size = isMac ? size : size + 3
        // The server theme's face (Font.ui) unless monospaced or another design is asked for.
        return design == .default ? .ui(size: size, weight: weight) : .system(size: size, weight: weight, design: design)
    }
    static var rowV: CGFloat { isMac ? 6 : 10 }
    /// A fixed width on the Mac; the sheet's width on the phone.
    static func width(_ w: CGFloat) -> CGFloat? { isMac ? w : nil }
}

extension View {
    /// A picker in a popover on the Mac, in a half-height sheet on the phone.
    func envPopoverPresentation() -> some View {
        #if os(macOS)
        self
        #else
        self.padding(.top, 14).frame(maxHeight: .infinity, alignment: .top)
            .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
            .presentationBackground(Theme.surface)
        #endif
    }
}

// MARK: - Environment chip

/// The Environment chip of the new-session row: Claude's picker (search,
/// Local / Cloud / SSH, More, Edit, New environment). Local is This Mac on the
/// Mac and, on the phone, each Mac running Vertex (offline ones greyed).
struct EnvironmentChip: View {
    @Binding var selection: HarnessEnvironment?
    /// The Sandboxed switch at the top of the picker (a container of its own for the session).
    @Binding var sandboxed: Bool
    var note: String?
    @Environment(HarnessStore.self) private var store
    #if os(macOS)
    @Environment(Connection.self) private var connection
    #endif
    @State private var environments: [HarnessEnvironment] = []
    @State private var devices: [HarnessDevice] = []
    @State private var sandbox = SandboxOptions()
    /// Cloud Default's modes, when the harness knows Git sources: each place is tagged "Folder · Git" or "Git".
    @State private var defaultModes: [SessionSourceMode]?
    @State private var open = false
    @State private var error: String?
    @State private var editing: HarnessEnvironment?

    var body: some View {
        ChipButton(icon: sandboxOn ? "lock.shield" : selection?.icon ?? "cloud", title: selection?.title ?? "Default", active: open) { open.toggle() }
            .help(sandboxOn ? "Sandboxed: this session runs in a container of its own" : "Where the session's commands and files run")
            .accessibilityValue(sandboxOn ? "Sandboxed" : "")
            .popover(isPresented: $open, arrowEdge: .bottom) {
                EnvironmentPicker(environments: environments, selection: selection, error: error,
                                  localTitle: EnvUI.isMac ? "Local" : "Mac", localRows: localRows,
                                  pick: { pick($0) },
                                  edit: { e in open = false; editing = e },
                                  create: { open = false; editing = HarnessEnvironment(kind: "repos") },
                                  sandbox: sandbox, sandboxed: $sandboxed, defaultModes: defaultModes)
                    .envPopoverPresentation()
            }
            .overlay(alignment: .topLeading) {
                // Progress only; a load error shows inside the popover.
                if let note {
                    Text(note).font(EnvUI.font(11)).foregroundStyle(Theme.secondary)
                        .fixedSize().offset(y: EnvUI.isMac ? 28 : 38)
                }
            }
            .sheet(item: Binding(get: { editing.map(EditTarget.init) }, set: { if $0 == nil { editing = nil } })) { t in
                EnvironmentEditor(initial: t.env) { saved in
                    if let saved {
                        environments.removeAll { $0.id == saved.id }
                        environments.append(saved)
                        if selection?.id == saved.id || t.env.id.isEmpty { selection = saved }
                    } else if !t.env.id.isEmpty {
                        environments.removeAll { $0.id == t.env.id }
                        if selection?.id == t.env.id { selection = nil }
                    }
                }
            }
            .task { await load() }
    }

    struct EditTarget: Identifiable { var env: HarnessEnvironment; var id: String { env.id.isEmpty ? "new" : env.id } }

    /// Sandboxed, and this harness can sandbox something.
    private var sandboxOn: Bool { sandboxed && sandbox.any }

    private var localRows: [EnvironmentPicker.Row] {
        #if os(macOS)
        return [.init(id: "this-mac", title: "This Mac", subtitle: nil, icon: "laptopcomputer", checked: selection?.isLocal == true, place: "device",
                      tag: defaultModes == nil ? nil : SessionSourceMode.tag([.folder, .git])) {
            pick(.thisMac(deviceId: connection.runner.deviceId, root: connection.runner.recent.first))
        }]
        #else
        return devices.map { d in
            .init(id: "device-" + d.id, title: d.name, subtitle: d.online ? nil : "Offline · open Vertex on it", icon: "laptopcomputer",
                  checked: selection?.isLocal == true && selection?.deviceId == d.id, disabled: !d.online, place: "device",
                  tag: defaultModes == nil ? nil : SessionSourceMode.tag([.folder, .git])) {
                pick(Self.mac(d))
            }
        }
        #endif
    }

    private static func mac(_ d: HarnessDevice) -> HarnessEnvironment {
        var e = HarnessEnvironment.thisMac(deviceId: d.id, root: nil, deviceName: d.name)
        e.deviceHome = d.home
        return e
    }

    private func pick(_ e: HarnessEnvironment?) {
        selection = e
        let key = e.map { $0.isLocal ? (EnvUI.isMac ? HarnessEnvironments.thisMacKey : "device:" + ($0.deviceId ?? "")) : $0.id }
        if let key { UserDefaults.standard.set(key, forKey: HarnessEnvironments.lastKey) }
        else { UserDefaults.standard.removeObject(forKey: HarnessEnvironments.lastKey) }
        open = false
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            environments = Demo.environments; devices = Demo.devices; defaultModes = [.folder, .git]
            try? await Task.sleep(for: .milliseconds(600))
            switch Demo.openPicker {
            case "env": open = true
            case "folder": var e = Self.mac(devices[0]); e.root = devices[0].folders[0]; selection = e
            // One repository already cloned on the server (the demo's vertex-ios workspace): the branch chip shows.
            case "cloned": selection = { var e = HarnessEnvironment(kind: "repos"); e.id = "r-cloned"; e.name = "vertex-ios"; e.repos = ["agent/vertex-ios"]; return e }()
            case "editor-local": editing = { var e = Self.mac(devices[0]); e.name = ""; e.id = ""; return e }()
            case "editor-cloud": editing = { var e = HarnessEnvironment(kind: "repos"); e.repos = ["acme/vertex", "acme/vertex-ios"]; return e }()
            default: break
            }
            return
        }
        #endif
        #if os(iOS)
        devices = (try? await HarnessEnvironments.devices(store.rpc)) ?? []
        #endif
        do {
            let state = try await SessionSources.state(store.rpc)
            environments = state.environments
            sandbox = state.sandbox
            defaultModes = state.supportsGit ? state.defaultModes : nil
            // A harness that cannot sandbox anything: the switch is gone, and so is its effect.
            if !sandbox.any { sandboxed = false }
            // The last pick again, as the web does for a new blank session.
            if selection == nil, let last = UserDefaults.standard.string(forKey: HarnessEnvironments.lastKey) {
                #if os(macOS)
                selection = last == HarnessEnvironments.thisMacKey
                    ? .thisMac(deviceId: connection.runner.deviceId, root: connection.runner.recent.first)
                    : environments.first { $0.id == last && !$0.isLocal }
                #else
                if last.hasPrefix("device:") {
                    selection = devices.first { "device:" + $0.id == last && $0.online }.map(Self.mac)
                } else {
                    selection = environments.first { $0.id == last && !$0.isLocal }
                }
                #endif
            }
        } catch HarnessError.remote(code: "http-404", _) {
            environments = []
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Folder chip (a Mac from the phone)

#if os(iOS)
/// The folder chip next to a Mac on the phone: No folder, Recent (that Mac's
/// folders), and a typed path, since the phone can't browse the Mac.
struct DeviceFolderChip: View {
    @Binding var environment: HarnessEnvironment?
    @Environment(HarnessStore.self) private var store
    @State private var open = false
    @State private var typing = false
    @State private var typed = ""
    @State private var device: HarnessDevice?

    var body: some View {
        ChipButton(icon: "folder", title: environment?.root.map(WorkspacePlace.name) ?? "No folder", active: open) { open.toggle() }
            .popover(isPresented: $open, arrowEdge: .bottom) {
                FolderMenu(current: environment?.root, recent: Array((device?.folders ?? []).prefix(8)), openTitle: "Folder on the Mac…") { c in
                    open = false
                    switch c {
                    case .none: environment?.root = nil
                    case .folder(let f): environment?.root = f
                    case .open: typed = ""; typing = true
                    }
                }
                .envPopoverPresentation()
            }
            .alert("Folder on the Mac", isPresented: $typing) {
                TextField("~/GIT/app", text: $typed).autocorrectionDisabled().textInputAutocapitalization(.never)
                Button("Use") { if !typed.isEmpty { environment?.root = HarnessDevice.expand(typed, home: environment?.deviceHome ?? device?.home) } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("The session's commands and files run in this folder on \(environment?.deviceName ?? "the Mac").") }
            .task(id: environment?.deviceId) {
                #if DEBUG
                if Demo.isOn {
                    device = Demo.devices.first
                    if Demo.openPicker == "folder" { try? await Task.sleep(for: .milliseconds(500)); open = true }
                    return
                }
                #endif
                device = try? await HarnessEnvironments.devices(store.rpc).first { $0.id == environment?.deviceId }
            }
    }
}
#endif

/// A multi-line monospaced editor for setup scripts and variables.
struct CodeEditor: View {
    @Binding var text: String
    var placeholder: String
    var minHeight: CGFloat = 100
    var monospaced = false

    var body: some View {
        #if os(macOS)
        MacTextEditor(text: $text, placeholder: placeholder, minHeight: minHeight, monospaced: monospaced)
        #else
        TextEditor(text: $text)
            .font(EnvUI.font(12, design: monospaced ? .monospaced : .default))
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .scrollContentBackground(.hidden)
            .padding(6)
            .frame(minHeight: minHeight)
            .overlay(alignment: .topLeading) {
                if text.isEmpty {
                    Text(placeholder).font(EnvUI.font(12, design: monospaced ? .monospaced : .default))
                        .foregroundStyle(Theme.tertiary).padding(.horizontal, 11).padding(.top, 14).allowsHitTesting(false)
                }
            }
        #endif
    }
}

/// A chip of the new-session row, as the Claude app's: icon, title, chevron,
/// no border; a soft grey fill while hovered or open.
struct ChipButton: View {
    var icon: String
    var title: String
    var detail: String? = nil
    var active = false
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon).foregroundStyle(Theme.secondary)
                Text(title).lineLimit(1).truncationMode(.tail).frame(maxWidth: EnvUI.isMac ? 220 : 150, alignment: .leading).fixedSize(horizontal: title.count < 30, vertical: false)
                if let detail { Text(detail).foregroundStyle(Theme.tertiary) }
                Image(systemName: "chevron.down").font(EnvUI.font(8, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
            .font(EnvUI.font(12))
            .padding(.horizontal, EnvUI.isMac ? 8 : 10).frame(height: EnvUI.isMac ? 24 : 34)
            .background(active || hovered ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink)
        .onHover { hovered = $0 }
    }
}

/// The popover: search; Local (This Mac, or the Macs on the phone), Cloud (Default, server and repository
/// environments), SSH; three rows each then "More N"; Edit on hover; New environment.
struct EnvironmentPicker: View {
    var environments: [HarnessEnvironment]
    var selection: HarnessEnvironment?
    var error: String?
    /// "Local" on the Mac (This Mac), "Mac" on the phone (each Mac running Vertex).
    var localTitle: String
    var localRows: [Row]
    var pick: (HarnessEnvironment?) -> Void
    var edit: (HarnessEnvironment) -> Void
    var create: () -> Void
    /// What can be sandboxed here; the switch shows only when something can.
    var sandbox = SandboxOptions()
    var sandboxed: Binding<Bool> = .constant(false)
    /// Cloud Default's modes; nil (an older harness) shows no "Folder · Git" / "Git" tags.
    var defaultModes: [SessionSourceMode]? = nil

    @State private var query = ""
    @State private var expanded: Set<String> = []
    @FocusState private var searchFocused: Bool

    struct Row: Identifiable {
        var id: String
        var title: String
        var subtitle: String?
        var icon: String? = nil
        var checked = false
        var env: HarnessEnvironment? = nil
        var disabled = false
        /// The kind of place, for what can be sandboxed: device, default, repos, server or ssh.
        var place = ""
        /// "Folder · Git" or "Git": what a session can start from there.
        var tag: String? = nil
        var run: () -> Void
    }

    var body: some View {
        PopoverFrame(search: $query, prompt: "Search environments", focused: $searchFocused) {
            if sandbox.any {
                SandboxSwitch(on: sandboxed)
                PopoverDivider()
            }
            let groups = [(localTitle, localRows), ("Cloud", cloudRows), ("SSH", sshRows)]
            let shown = groups.filter { !filtered($0.1).isEmpty }
            ForEach(Array(shown.enumerated()), id: \.offset) { i, g in
                if i > 0 { PopoverDivider() }
                section(g.0, rows: filtered(g.1))
            }
            if shown.isEmpty { PopoverNote(text: "No environment matches \u{201C}\(query)\u{201D}") }
            if let error { PopoverNote(text: error, danger: true) }
        } footer: {
            PopoverRow(action: create) { Label("New environment", systemImage: "plus").font(EnvUI.font(13)) }
        }
        .onAppear { if EnvUI.isMac { searchFocused = true } }
    }

    private var cloudRows: [Row] {
        [Row(id: "default", title: "Default", subtitle: "Will use the server workspace", checked: selection == nil, place: "default",
             tag: defaultModes.map(SessionSourceMode.tag)) { pick(nil) }]
            + environments.filter(\.isCloud).map { e in
                Row(id: e.id, title: e.name, subtitle: e.subtitle, checked: selection?.id == e.id, env: e, place: e.kind, tag: modesTag(e)) { pick(e) }
            }
    }

    private var sshRows: [Row] {
        environments.filter { $0.kind == "ssh" }.map { e in
            Row(id: e.id, title: e.name, subtitle: e.subtitle, checked: selection?.id == e.id, env: e, place: "ssh", tag: modesTag(e)) { pick(e) }
        }
    }

    private func modesTag(_ e: HarnessEnvironment) -> String? {
        defaultModes == nil ? nil : SessionSourceMode.tag(e.modes)
    }

    /// With the switch on, a place that cannot be sandboxed is greyed, saying why.
    private func sandboxing(_ rows: [Row]) -> [Row] {
        guard sandboxed.wrappedValue && sandbox.any else { return rows }
        return rows.map { r in
            var place = HarnessEnvironment(kind: r.place)
            place.id = r.id
            guard let why = sandbox.refusal(r.place == "default" ? nil : place, deviceOnline: !r.disabled) else {
                // Where its sandbox runs.
                var out = r
                out.subtitle = r.place == "device" ? "Sandbox: a Docker container on this Mac" : "Sandbox: a Coder workspace of its own, on the server"
                // Nothing persists in a sandbox: Git only.
                if r.tag != nil { out.tag = SessionSourceMode.tag([.git]) }
                return out
            }
            var out = r
            out.subtitle = why
            out.disabled = true
            return out
        }
    }

    private func filtered(_ rows: [Row]) -> [Row] {
        guard !query.isEmpty else { return rows }
        return rows.filter { $0.title.localizedCaseInsensitiveContains(query) || ($0.subtitle ?? "").localizedCaseInsensitiveContains(query) }
    }

    @ViewBuilder private func section(_ title: String, rows: [Row]) -> some View {
        let open = expanded.contains(title) || !query.isEmpty
        let rows = sandboxing(rows)
        let shown = open ? rows : Array(rows.prefix(3))
        PopoverHeader(text: title)
        ForEach(shown) { r in PickerRow(row: r, edit: r.env.map { e in { edit(e) } }) }
        if !open && rows.count > 3 {
            PopoverRow(action: { expanded.insert(title) }) {
                HStack {
                    Text("More").font(EnvUI.font(13))
                    Spacer()
                    Text("\(rows.count - 3)").font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
                    Image(systemName: "chevron.right").font(EnvUI.font(10, weight: .semibold)).foregroundStyle(Theme.tertiary)
                }
            }
        }
    }
}


/// The Sandboxed switch at the top of the picker, as on the web.
struct SandboxSwitch: View {
    var on: Binding<Bool>
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "lock.shield").font(EnvUI.font(12)).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 1) {
                Text("Sandboxed").font(EnvUI.font(13))
                Text("A container of its own, deleted when the session is archived")
                    .font(EnvUI.font(11)).foregroundStyle(Theme.tertiary).lineLimit(2)
            }
            Spacer(minLength: 8)
            Toggle("Sandboxed", isOn: on)
            .labelsHidden().toggleStyle(.switch).controlSize(.mini)
            .accessibilityIdentifier("environment.sandboxed")
        }
        .padding(.horizontal, 14).padding(.vertical, EnvUI.rowV + 2)
    }
}

// MARK: - Popover pieces

/// A popover: a search field on top, a scrolling body, a footer.
struct PopoverFrame<Accessory: View, Content: View, Footer: View>: View {
    @Binding var search: String
    var prompt: String
    var focused: FocusState<Bool>.Binding
    var width: CGFloat = 340
    var boxed = false
    @ViewBuilder var accessory: Accessory
    @ViewBuilder var content: Content
    @ViewBuilder var footer: Footer

    var body: some View {
        VStack(spacing: 0) {
            if boxed {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(EnvUI.font(11)).foregroundStyle(Theme.secondary)
                    TextField(prompt, text: $search).textFieldStyle(.plain).font(EnvUI.font(13)).focused(focused)
                    accessory
                }
                .padding(.horizontal, 10).frame(height: 30)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.brand.opacity(0.7), lineWidth: 1))
                .padding(6)
            } else {
                HStack(spacing: 8) {
                    TextField(prompt, text: $search).textFieldStyle(.plain).font(EnvUI.font(13)).focused(focused)
                    accessory
                }
                .padding(.horizontal, 14).padding(.vertical, 11)
                Rectangle().fill(Theme.hairline).frame(height: 1)
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) { content }.padding(.vertical, 6)
            }
            .frame(maxHeight: EnvUI.isMac ? 460 : .infinity)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            footer.padding(.vertical, 6)
        }
        .frame(width: EnvUI.width(width))
        .fixedSize(horizontal: false, vertical: EnvUI.isMac)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
    }
}

extension PopoverFrame where Accessory == EmptyView {
    init(search: Binding<String>, prompt: String, focused: FocusState<Bool>.Binding, width: CGFloat = 340,
         @ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer) {
        self.init(search: search, prompt: prompt, focused: focused, width: width, boxed: false, accessory: { EmptyView() }, content: content, footer: footer)
    }
}

struct PopoverHeader: View {
    var text: String
    var body: some View {
        Text(text).font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
            .padding(.horizontal, 14).padding(.top, 6).padding(.bottom, 2)
    }
}

struct PopoverDivider: View {
    var body: some View { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.horizontal, 14).padding(.vertical, 4) }
}

struct PopoverNote: View {
    var text: String
    var danger = false
    var body: some View {
        Text(text).font(EnvUI.font(12)).foregroundStyle(danger ? Theme.danger : Theme.tertiary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14).padding(.vertical, 8)
    }
}

/// A plain popover row with a soft hover fill.
struct PopoverRow<Label: View>: View {
    var action: () -> Void
    @ViewBuilder var label: Label
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            label
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8).padding(.vertical, EnvUI.rowV)
                .background(hovered ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .padding(.horizontal, 6)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

/// A row: icon, title, grey subtitle, the check on the right, Edit on hover.
private struct PickerRow: View {
    var row: EnvironmentPicker.Row
    var edit: (() -> Void)?
    @State private var hovered = false

    var body: some View {
        HStack(spacing: 4) {
            Button(action: row.run) {
                HStack(spacing: 8) {
                    if let icon = row.icon { Image(systemName: icon).font(EnvUI.font(12)).foregroundStyle(Theme.secondary) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(row.title).font(EnvUI.font(13)).lineLimit(1)
                        if let s = row.subtitle {
                            Text(s).font(EnvUI.font(11)).foregroundStyle(row.disabled ? Theme.secondary : Theme.tertiary).lineLimit(1).truncationMode(.middle)
                        }
                    }
                    Spacer(minLength: 0)
                    if let tag = row.tag {
                        Text(tag).font(EnvUI.font(11)).foregroundStyle(Theme.tertiary).lineLimit(1).fixedSize()
                    }
                    if row.checked { Image(systemName: "checkmark").font(EnvUI.font(12, weight: .semibold)).foregroundStyle(Theme.brand) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(row.disabled)
            .opacity(row.disabled ? 0.65 : 1)
            if let edit {
                Button(action: edit) {
                    Image(systemName: "pencil").font(EnvUI.font(11)).foregroundStyle(Theme.secondary)
                        .frame(width: EnvUI.isMac ? 22 : 44, height: EnvUI.isMac ? 22 : 36).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                // Shown under the pointer on the Mac; a touch screen has none, so always.
                .opacity(hovered || !EnvUI.isMac ? 1 : 0)
                .accessibilityLabel("Edit \(row.title)")
                .help("Edit")
            }
        }
        .padding(.horizontal, 8).padding(.vertical, EnvUI.rowV)
        .background(hovered ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        .padding(.horizontal, 6)
        .onHover { hovered = $0 }
        .contextMenu { if let edit { Button("Edit…", action: edit) } }
    }
}


// MARK: - Folder menu

/// No folder, Recent (checked), Open folder…, styled as the Claude app's menu.
struct FolderMenu: View {
    enum Choice { case none, folder(String), open }
    var current: String?
    var recent: [String]
    /// "Open folder…" on the Mac; the phone types a path ("Folder on the Mac…").
    var openTitle = "Open folder…"
    var pick: (Choice) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            item("No folder", checked: current == nil) { pick(.none) }
            if !recent.isEmpty {
                PopoverDivider()
                PopoverHeader(text: "Recent")
                ForEach(recent, id: \.self) { f in
                    item((f as NSString).lastPathComponent, checked: f == current) { pick(.folder(f)) }
                        .help((f as NSString).abbreviatingWithTildeInPath)
                }
            }
            PopoverDivider()
            item(openTitle, checked: false) { pick(.open) }
        }
        .padding(.vertical, 6)
        .frame(width: EnvUI.width(220))
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
    }

    private func item(_ title: String, checked: Bool, run: @escaping () -> Void) -> some View {
        PopoverRow(action: run) {
            HStack {
                Text(title).font(EnvUI.font(13)).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 8)
                if checked { Image(systemName: "checkmark").font(EnvUI.font(12, weight: .semibold)).foregroundStyle(Theme.brand) }
            }
        }
    }
}


// MARK: - Repository chip and picker (Cloud)

/// The repository chip next to a cloud environment: the repositories this
/// session starts with (multi-select), from the GitHub account of the harness.
struct RepoChip: View {
    @Binding var picked: [String]
    var gear: () -> Void
    @State private var open = false

    var body: some View {
        ChipButton(icon: "book.closed", title: picked.first ?? "No repository",
                   detail: picked.count > 1 ? "+\(picked.count - 1)" : nil, active: open) { open.toggle() }
            .help(picked.isEmpty ? "No repository" : picked.joined(separator: ", "))
            .popover(isPresented: $open, arrowEdge: .bottom) {
                RepoPicker(picked: $picked, gear: { open = false; gear() }).envPopoverPresentation()
            }
            #if DEBUG
            .task {
                if Demo.openPicker == "repo" {
                    picked = ["acme/vertex", "acme/vertex-ios", "acme/jobhub"]
                    try? await Task.sleep(for: .milliseconds(700)); open = true
                }
            }
            #endif
    }
}

/// Search, refresh and the gear on top; the picked repositories first, then
/// all of the account's (paged as you scroll or search); No repository.
struct RepoPicker: View {
    @Binding var picked: [String]
    var gear: (() -> Void)? = nil
    /// Snapshots and tests pass a fixed list instead of the GitHub account's.
    var preset: [GitWorkspace.Repo]? = nil
    @Environment(HarnessStore.self) private var store
    @State private var repos: [GitWorkspace.Repo] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var error: String?
    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        PopoverFrame(search: $query, prompt: "Search repositories…", focused: $focused, width: 350, boxed: true) {
            Button { Task { await reload() } } label: { Image(systemName: "arrow.clockwise").font(EnvUI.font(12)) }
                .buttonStyle(.plain).foregroundStyle(Theme.secondary).help("Refresh")
                .font(EnvUI.font(11))
            if let gear {
                Button(action: gear) { Image(systemName: "gearshape").font(EnvUI.font(12)) }
                    .buttonStyle(.plain).foregroundStyle(Theme.secondary).help("Repositories environment")
            }
        } content: {
            let chosen = picked.filter(matches)
            ForEach(chosen, id: \.self) { r in repoRow(r, subtitle: nil, checked: true) }
            if !chosen.isEmpty { PopoverDivider() }
            ForEach(repos.filter { !picked.contains($0.fullName) && matches($0.fullName) }) { r in
                repoRow(r.fullName, subtitle: r.summary.isEmpty ? nil : r.summary, checked: false, isPrivate: r.isPrivate)
                    .onAppear { if r == repos.last { Task { await more() } } }
            }
            if loading { ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(8) }
            if let error { PopoverNote(text: error, danger: true) }
        } footer: {
            PopoverRow(action: { picked = [] }) {
                HStack {
                    Text("No repository").font(EnvUI.font(13))
                    Spacer()
                    if picked.isEmpty { Image(systemName: "checkmark").font(EnvUI.font(12, weight: .semibold)).foregroundStyle(Theme.brand) }
                }
            }
        }
        .onAppear { if EnvUI.isMac { focused = true } }
        .task { if repos.isEmpty { await reload() } }
        .onChange(of: query) { _, q in if !q.isEmpty, hasMore, !loading { Task { await more() } } }
    }

    private func matches(_ name: String) -> Bool { query.isEmpty || name.localizedCaseInsensitiveContains(query) }

    private func repoRow(_ name: String, subtitle: String?, checked: Bool, isPrivate: Bool = false) -> some View {
        PopoverRow(action: { if checked { picked.removeAll { $0 == name } } else { picked.append(name) } }) {
            HStack(spacing: 8) {
                Text(name).font(EnvUI.font(13)).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 8)
                if checked { Image(systemName: "checkmark").font(EnvUI.font(12, weight: .semibold)).foregroundStyle(Theme.brand) }
            }
        }
        .help(subtitle ?? name)
    }

    private func reload() async {
        repos = []; page = 0; hasMore = true; error = nil
        await more()
    }

    private func more() async {
        if let preset { repos = preset; hasMore = false; return }
        #if DEBUG
        if Demo.isOn { repos = Demo.repos; hasMore = false; return }
        #endif
        guard hasMore, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let next = try await GitWorkspace.repos(store.rpc, page: page + 1)
            repos += next.repos.filter { r in !repos.contains { $0.fullName == r.fullName } }
            page = next.page
            hasMore = next.hasMore
        } catch HarnessError.unauthorized, HarnessError.remote(code: "http-401", _) {
            error = "Sign the server in to GitHub (Add workspace, Sign in with GitHub) to list your repositories."
            hasMore = false
        } catch {
            self.error = error.localizedDescription
            hasMore = false
        }
    }
}


// MARK: - Editor

/// New and Edit environment, laid out as the Claude app's dialog: a title with
/// a close button, underlined Local / Cloud / SSH tabs, Name above its field,
/// the folders or repositories, then card rows (Setup script, Environment
/// variables) that open their editor inside the dialog; Cancel and Create.
/// Local saves a This Mac environment (kind `device`), Cloud a repositories one
/// (kind `repos`); server folder environments made on the web stay editable.
struct EnvironmentEditor: View {
    @State var draft: HarnessEnvironment
    var done: (HarnessEnvironment?) -> Void
    @Environment(HarnessStore.self) private var store
    #if os(macOS)
    @Environment(Connection.self) private var connection
    #else
    @State private var devices: [HarnessDevice] = []
    @State private var typingFolder = false
    @State private var typedFolder = ""
    #endif
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var error: String?
    @State private var confirmDelete = false
    @State private var detail: Detail?
    @State private var addRepo = false
    @State private var newFolder = ""
    private let editing: Bool

    enum Detail { case setup, vars }

    init(initial: HarnessEnvironment, done: @escaping (HarnessEnvironment?) -> Void) {
        _draft = State(initialValue: initial)
        editing = !initial.id.isEmpty
        self.done = done
    }

    private var tab: String { draft.kind == "device" ? "local" : draft.kind == "ssh" ? "ssh" : "cloud" }

    private func select(_ t: String) {
        draft.kind = t == "local" ? "device" : t == "ssh" ? "ssh" : (draft.kind == "server" ? "server" : "repos")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if let detail { detailView(detail) } else { form }
            footer
        }
        .padding(.horizontal, 18).padding(.top, 16).padding(.bottom, 16)
        .frame(width: EnvUI.width(570))
        .fixedSize(horizontal: false, vertical: EnvUI.isMac)
        .frame(maxHeight: EnvUI.isMac ? nil : .infinity, alignment: .top)
        .background(Theme.surface)
        .foregroundStyle(Theme.ink)
        .alert("Delete \(draft.name)?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) { delete() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Sessions already started keep working.") }
        #if os(macOS)
        .onAppear {
            if draft.kind == "device" {
                draft.deviceId = draft.deviceId ?? connection.runner.deviceId
                draft.deviceName = draft.deviceName ?? MacRunner.macName
            }
        }
        #else
        .task {
            #if DEBUG
            if Demo.isOn { devices = Demo.devices } else { devices = (try? await HarnessEnvironments.devices(store.rpc)) ?? [] }
            #else
            devices = (try? await HarnessEnvironments.devices(store.rpc)) ?? []
            #endif
            if draft.deviceId == nil, let d = devices.first(where: \.online) ?? devices.first {
                draft.deviceId = d.id; draft.deviceName = d.name; draft.deviceHome = d.home
            }
        }
        .alert("Folder on the Mac", isPresented: $typingFolder) {
            TextField("~/GIT/app", text: $typedFolder).autocorrectionDisabled().textInputAutocapitalization(.never)
            Button("Add") { draft.root = HarnessDevice.expand(typedFolder, home: draft.deviceHome ?? devices.first { $0.id == draft.deviceId }?.home) }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The folder the session starts in, on \(draft.deviceName ?? "the Mac").") }
        #endif
    }

    // MARK: Pieces

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                if detail != nil {
                    Button { withAnimation(Motion.standard) { detail = nil } } label: {
                        Image(systemName: "chevron.left").font(EnvUI.font(13, weight: .medium))
                    }.buttonStyle(.plain).help("Back")
                }
                Text(detail == .setup ? "Setup script" : detail == .vars ? "Environment variables"
                     : editing ? "Edit environment" : "New environment")
                    .font(EnvUI.font(15, weight: .semibold))
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark").font(EnvUI.font(13)) }
                    .buttonStyle(.plain).keyboardShortcut(.cancelAction).help("Close")
            }
            if detail == nil {
                HStack(spacing: 18) {
                    ForEach([("local", EnvUI.isMac ? "Local" : "Mac"), ("cloud", "Cloud"), ("ssh", "SSH")], id: \.0) { t in
                        Button { select(t.0) } label: {
                            VStack(spacing: 6) {
                                Text(t.1).font(EnvUI.font(13, weight: tab == t.0 ? .medium : .regular))
                                    .foregroundStyle(tab == t.0 ? Theme.ink : Theme.secondary)
                                Rectangle().fill(tab == t.0 ? Theme.ink : .clear).frame(height: 2)
                            }
                            .fixedSize()
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(editing && tab != t.0)
                    }
                    Spacer()
                }
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
            }
        }
        .padding(.bottom, 14)
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let error { Text(error).font(EnvUI.font(12)).foregroundStyle(Theme.danger) }
            VStack(alignment: .leading, spacing: 6) {
                Text("Name").font(EnvUI.font(13, weight: .medium))
                FilledField(text: $draft.name, prompt: "My app")
            }
            switch draft.kind {
            case "device": localSection
            case "ssh": sshSection
            case "server": serverSection
            default: cloudSection
            }
            // One card per option, as Claude's dialog.
            VStack(spacing: 8) {
                if draft.kind != "device" {
                    CardRow(title: "Setup script", value: setupSummary) { withAnimation(Motion.standard) { detail = .setup } }
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                }
                CardRow(title: "Environment variables", value: varsSummary) { withAnimation(Motion.standard) { detail = .vars } }
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            }
        }
    }

    @ViewBuilder private func detailView(_ d: Detail) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(d == .setup ? "Bash, run with -e once in the session's folder before the first answer, ten minutes at most."
                             : "KEY=value, one per line. Set for every command of the session.")
                .font(EnvUI.font(12)).foregroundStyle(Theme.secondary)
            CodeEditor(text: d == .setup ? $draft.setup : $draft.env,
                          placeholder: d == .setup ? "npm install" : "NODE_ENV=development", minHeight: 180, monospaced: true)
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            if editing && detail == nil {
                Button("Delete", role: .destructive) { confirmDelete = true }
                    .buttonStyle(.plain).foregroundStyle(Theme.danger).font(EnvUI.font(13))
            }
            Spacer()
            if detail != nil {
                PillButton(title: "Done", prominent: true) { withAnimation(Motion.standard) { detail = nil } }
            } else {
                PillButton(title: "Cancel") { dismiss() }
                PillButton(title: saving ? "Saving…" : (editing ? "Save" : tab == "local" ? "Create environment" : "Add environment"), prominent: true,
                           disabled: saving || problem != nil) { save() }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(.top, 18)
    }

    private var setupSummary: String {
        let n = draft.setup.split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty && !$0.hasPrefix("#") }.count
        return n == 0 ? "Not set" : "\(n) line\(n == 1 ? "" : "s")"
    }

    private var varsSummary: String {
        let n = draft.env.split(separator: "\n").filter { $0.contains("=") && !$0.trimmingCharacters(in: .whitespaces).hasPrefix("#") }.count
        return n == 0 ? "None for this environment" : "\(n) variable\(n == 1 ? "" : "s")"
    }

    private func sectionHeader(_ title: String, optional: Bool = false, add: @escaping () -> Void) -> some View {
        HStack(spacing: 5) {
            Text(title).font(EnvUI.font(13, weight: .medium))
            if optional { Text("(optional)").font(EnvUI.font(12)).foregroundStyle(Theme.tertiary) }
            Spacer()
            PillButton(title: "Add", symbol: "plus", action: add)
        }
    }

    private func dashed(_ text: String) -> some View {
        Text(text).font(EnvUI.font(13)).foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.horizontal, 14)
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
    }

    private func itemRow(icon: String, title: String, subtitle: String? = nil, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon).font(EnvUI.font(12)).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(EnvUI.font(13)).lineLimit(1)
                if let subtitle { Text(subtitle).font(EnvUI.font(11)).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle) }
            }
            Spacer()
            Button(action: remove) { Image(systemName: "xmark").font(EnvUI.font(11)) }.buttonStyle(.plain).foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(spacing: 0) { content() }
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    // MARK: Tabs

    private var localSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            #if os(iOS)
            if devices.count > 1 {
                Menu {
                    ForEach(devices) { d in
                        Button(d.name + (d.online ? "" : " (offline)")) { draft.deviceId = d.id; draft.deviceName = d.name; draft.deviceHome = d.home }
                    }
                } label: {
                    HStack { Image(systemName: "laptopcomputer"); Text(draft.deviceName ?? "Choose a Mac"); Image(systemName: "chevron.down").font(EnvUI.font(9)) }
                        .font(EnvUI.font(13)).foregroundStyle(Theme.ink)
                }
            } else if devices.isEmpty {
                Text("Open Vertex on your Mac to run sessions there.").font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
            }
            #endif
            sectionHeader("Folders", optional: true) {
                #if os(macOS)
                if let p = MacFolderPanel.choose(start: draft.root) { draft.root = p; connection.runner.used(p) }
                #else
                typedFolder = ""; typingFolder = true
                #endif
            }
            if let root = draft.root {
                card { itemRow(icon: "folder", title: (root as NSString).lastPathComponent,
                               subtitle: WorkspacePlace.parent(root + "/x")) { draft.root = nil } }
            } else {
                dashed("Choose the folder the session starts in.")
            }
        }
    }

    private var cloudSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionHeader("Repositories") { addRepo = true }
                .popover(isPresented: $addRepo, arrowEdge: .bottom) { RepoPicker(picked: $draft.repos).envPopoverPresentation() }
            if draft.repos.isEmpty {
                dashed("Add the repositories new sessions start with.")
            } else {
                card {
                    ForEach(Array(draft.repos.enumerated()), id: \.element) { i, r in
                        if i > 0 { Rectangle().fill(Theme.hairline).frame(height: 1) }
                        itemRow(icon: "book.closed", title: r) { draft.repos.removeAll { $0 == r } }
                    }
                }
            }
            Text("New sessions in this environment start with these repositories.")
                .font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
        }
    }

    /// Server folders: environments of this kind made on the web stay editable here.
    private var serverSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Folders on the Vertex server").font(EnvUI.font(13, weight: .medium))
            if !draft.folders.isEmpty {
                card {
                    ForEach(Array(draft.folders.enumerated()), id: \.element.path) { i, f in
                        if i > 0 { Rectangle().fill(Theme.hairline).frame(height: 1) }
                        HStack {
                            Text(f.path).font(EnvUI.font(12, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                            Spacer()
                            Toggle("Worktree", isOn: $draft.folders[i].worktree).toggleStyle(.switch).controlSize(.mini)
                            Button { draft.folders.removeAll { $0.path == f.path } } label: { Image(systemName: "xmark").font(EnvUI.font(11)) }
                                .buttonStyle(.plain).foregroundStyle(Theme.secondary)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 8)
                    }
                }
            }
            HStack {
                FilledField(text: $newFolder, prompt: "/home/agent/project", monospaced: true)
                PillButton(title: "Add", disabled: newFolder.trimmingCharacters(in: .whitespaces).isEmpty) {
                    let p = newFolder.trimmingCharacters(in: .whitespaces)
                    if !p.isEmpty, !draft.folders.contains(where: { $0.path == p }) { draft.folders.append(.init(path: p, worktree: true)) }
                    newFolder = ""
                }
            }
        }
    }

    @ViewBuilder private var sshSection: some View {
        if let by = draft.managedBy {
            // Kept by a plugin (the Coder dev box): no destination to edit; the Coder one picks its template.
            VStack(alignment: .leading, spacing: 10) {
                Text("\(draft.managedLabel ?? by) keeps this machine: it starts it and fills in the connection for each session. Its setup script and variables are yours to edit.")
                    .font(EnvUI.font(12)).foregroundStyle(Theme.secondary)
                if by == "coder" { CoderDevboxTemplatePicker() }
            }
        } else {
            sshFields
        }
    }

    private var sshFields: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                labeled("Host") { FilledField(text: $draft.ssh.host, prompt: "server.example.com") }
                labeled("User") { FilledField(text: $draft.ssh.user, prompt: "deploy") }.frame(width: 130)
                labeled("Port") {
                    TextField("", value: $draft.ssh.port, format: .number.grouping(.never))
                        .textFieldStyle(.plain).font(EnvUI.font(13)).padding(.horizontal, 12).frame(height: 36)
                        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }.frame(width: 70)
            }
            labeled("Workspace") { FilledField(text: $draft.ssh.root, prompt: "/srv/app", monospaced: true) }
            labeled("Identity file (optional)") { FilledField(text: $draft.ssh.identity, prompt: "A path on the Vertex server", monospaced: true) }
            Text("The host's key must already be in the server user's known_hosts. Commands and files run there.")
                .font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
        }
    }

    private func labeled<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) { Text(title).font(EnvUI.font(13, weight: .medium)); content() }
    }

    private var problem: String? {
        switch draft.kind {
        case "repos": draft.repos.isEmpty ? "Add at least one repository." : nil
        case "server": draft.folders.isEmpty ? "Add at least one folder." : nil
        case "ssh": draft.managedBy == nil && (draft.ssh.host.isEmpty || draft.ssh.user.isEmpty || draft.ssh.root.isEmpty) ? "Fill in host, user and workspace." : nil
        default: nil
        }
    }

    private func save() {
        if let problem { error = problem; return }
        if draft.name.trimmingCharacters(in: .whitespaces).isEmpty {
            draft.name = draft.kind == "device" ? ((draft.root ?? NSHomeDirectory()) as NSString).lastPathComponent
                : draft.repos.first.map { String($0.split(separator: "/").last ?? "") } ?? draft.ssh.host
        }
        saving = true
        Task {
            defer { saving = false }
            do {
                let saved = try await HarnessEnvironments.save(store.rpc, draft)
                done(saved)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func delete() {
        Task {
            do {
                try await HarnessEnvironments.delete(store.rpc, id: draft.id)
                done(nil)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// A filled text field, as the Claude app's dialogs.
struct FilledField: View {
    @Binding var text: String
    var prompt: String
    var monospaced = false

    var body: some View {
        TextField("", text: $text)
            .textFieldStyle(.plain)
            .font(EnvUI.font(13, design: monospaced ? .monospaced : .default))
            // The prompt drawn here: the Mac draws a TextField prompt in the text colour.
            .background(alignment: .leading) {
                if text.isEmpty {
                    Text(prompt).font(EnvUI.font(13, design: monospaced ? .monospaced : .default))
                        .foregroundStyle(Theme.tertiary).allowsHitTesting(false)
                }
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

/// A grey pill button (Cancel, + Add); prominent is ink on white, as Create.
struct PillButton: View {
    var title: String
    var symbol: String? = nil
    var prominent = false
    var disabled = false
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let symbol { Image(systemName: symbol).font(EnvUI.font(12)) }
                Text(title).font(EnvUI.font(13))
            }
            .padding(.horizontal, 11).frame(height: 30)
            .foregroundStyle(disabled ? Theme.tertiary : prominent ? Theme.onAccent : Theme.ink)
            .background(disabled ? Theme.sunken : prominent ? Theme.accent : (hovered ? Theme.selected : Theme.sunken),
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .onHover { hovered = $0 }
    }
}

/// A row of a bordered card: title, grey value under it, chevron.
struct CardRow: View {
    var title: String
    var value: String
    var action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(EnvUI.font(13))
                    Text(value).font(EnvUI.font(12)).foregroundStyle(Theme.tertiary)
                }
                Spacer()
                Image(systemName: "chevron.right").font(EnvUI.font(11, weight: .medium)).foregroundStyle(Theme.secondary)
            }
            .padding(.horizontal, 14).padding(.vertical, 11)
            .background(hovered ? Theme.selected.opacity(0.5) : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

/// A sandbox being made, shown just above the composer, next to the chip and the send that
/// started it: each step done with the time it took, the one under way with a spinner and the
/// last line Coder logged, and the time so far, ticking each second.
struct SandboxProgressCard: View {
    var progress: SandboxProgress

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: Space.s) {
                    RingSpinner(size: 14, color: Theme.brand)
                    Text("Making a sandbox for \(progress.name)").font(Typo.footnoteStrong).lineLimit(1)
                    Spacer(minLength: 0)
                    if let start = progress.startedAt {
                        Text(Self.clock(from: start, to: context.date)).font(Typo.footnote.monospacedDigit()).foregroundStyle(Theme.secondary)
                    }
                }
                ForEach(Array(progress.phases.enumerated()), id: \.offset) { i, p in
                    let last = i == progress.phases.count - 1
                    HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                        Image(systemName: last ? "circle.dotted" : "checkmark.circle.fill")
                            .font(.ui(size: 11))
                            .foregroundStyle(last ? Theme.brand : Theme.success)
                            .frame(width: 14)
                        Text(p.text).font(last ? Typo.captionStrong : Typo.caption)
                            .foregroundStyle(last ? Theme.ink : Theme.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        if let from = p.at {
                            let to = last ? context.date : (progress.phases[i + 1].at ?? context.date)
                            Text(Self.clock(from: from, to: to)).font(Typo.caption.monospacedDigit()).foregroundStyle(Theme.tertiary)
                        }
                    }
                }
                if let detail = progress.detail, !detail.isEmpty {
                    Text(detail).font(Typo.codeSmall).foregroundStyle(Theme.secondary)
                        .lineLimit(2).padding(.leading, 14 + Space.s)
                }
            }
            .padding(Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sandbox.progress")
    }

    /// Minutes and seconds, as 2:07.
    static func clock(from: Date, to: Date) -> String {
        let t = max(0, Int(to.timeIntervalSince(from)))
        return "\(t / 60):" + String(format: "%02d", t % 60)
    }
}

/// The Coder dev box's template, or one of the person's workspaces, as the web's Edit environment
/// dialog offers it: coder-devbox's `api/coder-devbox/templates` and `devbox-template` (2.2).
/// Nothing shows where the routes do not answer (an older plugin).
struct CoderDevboxTemplatePicker: View {
    @Environment(HarnessStore.self) private var store
    @State private var data: JSONValue?
    @State private var loaded = false
    @State private var selection = ""
    @State private var busy = false
    @State private var note: String?

    private var templates: [JSONValue] { (data?["templates"]?.array ?? []).filter { $0["name"]?.string != nil } }
    private var workspaces: [JSONValue] { (data?["workspaces"]?.array ?? []).filter { $0["name"]?.string != nil } }

    var body: some View {
        Group {
            if !loaded {
                Text("Loading the templates of your Coder\u{2026}").font(EnvUI.font(12)).foregroundStyle(Theme.secondary)
            } else if data != nil {
                VStack(alignment: .leading, spacing: 6) {
                    if templates.isEmpty && workspaces.isEmpty {
                        Text(data?["error"]?.string ?? "Your Coder has no template that can be a dev box.")
                            .font(EnvUI.font(12)).foregroundStyle(Theme.danger)
                    } else {
                        HStack {
                            Text("Dev box").font(EnvUI.font(13))
                            Spacer(minLength: 8)
                            Picker("Dev box", selection: $selection) {
                                if selection.isEmpty { Text("Choose").tag("") }
                                if !templates.isEmpty {
                                    Section("A dev box made from a template") {
                                        ForEach(Array(templates.enumerated()), id: \.offset) { _, t in
                                            Text(label(t)).tag("t:" + (t["name"]?.string ?? ""))
                                        }
                                    }
                                }
                                if !workspaces.isEmpty {
                                    Section("One of your workspaces") {
                                        ForEach(Array(workspaces.enumerated()), id: \.offset) { _, w in
                                            Text(CoderWorkspaceSection.workspaceLine(w)).tag("w:" + (w["name"]?.string ?? ""))
                                        }
                                    }
                                }
                            }
                            .pickerStyle(.menu)
                            .disabled(busy)
                            .accessibilityIdentifier("coder.devbox.template")
                        }
                        if let d = chosenTemplate?["description"]?.string, !d.isEmpty {
                            Text(d).font(EnvUI.font(11)).foregroundStyle(Theme.secondary)
                        }
                        Text("A template gets its own dev box workspace, kept when you switch. One of your workspaces is used as it is; it gets the plugin\u{2019}s SSH key at its next start.")
                            .font(EnvUI.font(11)).foregroundStyle(Theme.tertiary)
                    }
                    if let note { Text(note).font(EnvUI.font(12)).foregroundStyle(Theme.secondary) }
                }
            }
        }
        .task { await load() }
        .onChange(of: selection) { old, new in
            guard loaded, !new.isEmpty, new != current else { return }
            Task { await save(new, back: old) }
        }
    }

    private var chosenTemplate: JSONValue? {
        guard selection.hasPrefix("t:") else { return nil }
        return templates.first { "t:" + ($0["name"]?.string ?? "") == selection }
    }

    private func label(_ t: JSONValue) -> String {
        let shown = t["displayName"]?.string ?? ""
        return shown.isEmpty ? (t["name"]?.string ?? "") : shown
    }

    /// The saved choice as a selection tag.
    private var current: String {
        if let w = data?["workspace"]?.string, workspaces.contains(where: { $0["name"]?.string == w }) { return "w:" + w }
        if let t = data?["template"]?.string, templates.contains(where: { $0["name"]?.string == t }) { return "t:" + t }
        return ""
    }

    private func load() async {
        do {
            data = try await store.rpc.http("GET", "api/coder-devbox/templates")
        } catch {
            data = nil
        }
        selection = current
        loaded = true
    }

    private func save(_ value: String, back: String) async {
        busy = true
        defer { busy = false }
        let name = String(value.dropFirst(2))
        let body: JSONValue = value.hasPrefix("w:") ? .object(["workspace": .string(name)]) : .object(["template": .string(name)])
        do {
            let v = try await store.rpc.http("POST", "api/coder-devbox/devbox-template", json: body, headers: ["x-harness": "1"])
            if var o = data?.object {
                o["template"] = v["template"] ?? .null
                o["workspace"] = v["workspace"] ?? .null
                data = .object(o)
            }
            if let w = v["workspace"]?.string {
                note = "Saved. The next session started here uses your workspace \(w)."
            } else {
                let t = v["template"]?.string ?? name
                let shown = templates.first { $0["name"]?.string == t }.map(label) ?? t
                note = "Saved. The next session started here uses a \(shown) workspace."
            }
        } catch {
            note = error.localizedDescription
            selection = back
        }
    }
}
