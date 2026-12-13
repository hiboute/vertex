import SwiftUI

/// Pick a workspace, or browse the host's folders to add one.
struct WorkspacePicker: View {
    var onPick: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var renaming: Workspace?
    @State private var newTitle = ""
    @State private var deleting: Workspace?

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    Section {
                        ForEach(store.workspaces) { w in
                            Button { store.selectedWorkspaceId = w.id; onPick(w.id) } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(w.title).font(.scaled(size: 17, weight: .medium))
                                        Text(w.path).font(.scaled(size: 14, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(1)
                                    }
                                    Spacer()
                                    if w.id == store.selectedWorkspaceId {
                                        Image(systemName: "checkmark").foregroundStyle(Theme.accentText).accessibilityLabel("Selected")
                                    }
                                }
                                .frame(minHeight: 44).contentShape(Rectangle())
                            }
                            .foregroundStyle(Theme.ink)
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { deleting = w } label: { Label("Delete", systemImage: "trash") }
                                Button { newTitle = w.title; renaming = w } label: { Label("Rename", systemImage: "pencil") }
                                    .tint(Theme.secondary)
                            }
                            .contextMenu {
                                Button("Rename", systemImage: "pencil") { newTitle = w.title; renaming = w }
                                Button("Remove from Vertex", systemImage: "trash", role: .destructive) { deleting = w }
                            }
                        }
                        .onMove(perform: move)
                    } header: {
                        #if os(iOS)
                        Text("Workspaces")
                        #endif
                    } footer: {
                        Text("Removing a workspace only unregisters the folder. Files on the host are not touched.")
                    }
                    #if os(iOS)
                    Section {
                        NavigationLink { AddWorkspaceView(onPick: onPick).macBackHeader("Workspaces", "Add a workspace") } label: {
                            Label("Add workspace…", systemImage: "plus")
                        }
                        .accessibilityIdentifier("workspaces.add")
                    }
                    #endif
                }
                .dsRows()
            }
            .dsGroupedList()
            #if os(macOS)
            .macPageHeader("Workspaces", subtitle: "Folders on the host where sessions run.") {
                NavigationLink { AddWorkspaceView(onPick: onPick).macBackHeader("Workspaces", "Add a workspace") } label: {
                    Label("Add workspace", systemImage: "plus")
                }.buttonStyle(.dsPrimary).accessibilityIdentifier("workspaces.add")
            }
            #endif
            .navigationTitle("Workspaces").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { EditButton() }
                DoneToolbarItem()
            }
            .alert("Rename workspace", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Title", text: $newTitle)
                Button("Cancel", role: .cancel) {}
                Button("Save") {
                    if let w = renaming, !newTitle.trimmingCharacters(in: .whitespaces).isEmpty {
                        Task { await store.renameWorkspace(w.id, to: newTitle) }
                    }
                }
            }
            .confirmationDialog("Remove \(deleting?.title ?? "workspace")?",
                                isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible) {
                Button("Remove", role: .destructive) {
                    if let w = deleting { Task { await store.deleteWorkspace(w.id) } }
                }
            } message: {
                Text("Its sessions stay on the host but leave this list.")
            }
        }
    }

    /// `onMove` gives the destination in the old indexing, which is exactly
    /// insertBefore's `beforeWorkspaceId` (or the end).
    private func move(_ from: IndexSet, _ to: Int) {
        guard let i = from.first, let m = WorkspaceFeed.insertBefore(store.workspaces.map(\.id), from: i, to: to) else { return }
        Task { await store.moveWorkspace(m.id, before: m.before) }
    }
}

struct FolderBrowser: View {
    var path: String?
    var onPick: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var listing: JSONValue?
    @State private var error: String?
    @State private var showHidden = false
    @State private var typed = ""
    @State private var adding = false
    @State private var addError: String?

    var body: some View {
        List {
            // Some hosts only offer a native folder picker on their own screen,
            // so a path can always be typed.
            if path == nil {
                Section {
                    HStack(spacing: Space.s) {
                        TextField("/path/to/project", text: $typed)
                            .font(.scaled(size: 15, design: .monospaced))
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("folder.path")
                        Button("Add") { Task { await add(typed.trimmingCharacters(in: .whitespaces)) } }
                            .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty || adding)
                    }
                } header: {
                    Text("Folder path on the host")
                } footer: {
                    if let addError { Text(addError).foregroundStyle(Theme.danger) }
                    else if error != nil { Text("Browsing folders is not available on this server; type the folder's full path.") }
                }
                .dsRows()
            }
            Group {
                // At the root the path field explains a failed listing; deeper down, show it.
                if let error, path != nil { Text(error).foregroundStyle(Theme.danger) }
                ForEach(entries) { e in
                    NavigationLink(e.name) { FolderBrowser(path: e.path, onPick: onPick).macBackHeader("Workspaces", e.name) }
                }
                if listing != nil && entries.isEmpty { Text("No folders here").foregroundStyle(Theme.secondary) }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if listing == nil && error == nil { ProgressView() } }
        #if os(macOS)
        .macPageForm()
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack {
                Toggle("Show hidden", isOn: $showHidden)
                Button("Use this folder") { Task { await use() } }.buttonStyle(.dsPrimary).disabled(current == nil)
            }.macPageRail().padding(.vertical, 8)
        }
        #endif
        .navigationTitle(current.map { ($0 as NSString).lastPathComponent } ?? "Home")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Use this folder") { Task { await use() } }.disabled(current == nil)
            }
            ToolbarItem(placement: .bottomBar) {
                Toggle("Show hidden", isOn: $showHidden).font(Typo.footnote)
            }
        }
        .task {
            do {
                listing = try await store.rpc.call("directoryPicker/list", path.map { ["path": .string($0)] } ?? [:])
            } catch let e { error = e.localizedDescription }
        }
    }

    private var current: String? { listing?["path"]?.string ?? path }

    struct Entry: Identifiable { var name: String; var path: String; var id: String { path } }

    private var entries: [Entry] {
        (listing?["entries"]?.array ?? []).compactMap { e in
            guard let n = e["name"]?.string, let p = e["path"]?.string else { return nil }
            if !showHidden && (e["hidden"]?.bool ?? n.hasPrefix(".")) { return nil }
            return Entry(name: n, path: p)
        }
    }

    private func add(_ p: String) async {
        guard !p.isEmpty else { return }
        adding = true
        defer { adding = false }
        do {
            if let id = try await store.createWorkspace(path: p) {
                store.selectedWorkspaceId = id
                onPick(id)
            }
        } catch let e { addError = e.localizedDescription }
    }

    private func use() async {
        guard let p = current else { return }
        do {
            if let id = try await store.createWorkspace(path: p) {
                store.selectedWorkspaceId = id
                onPick(id)
            }
        } catch let e { error = e.localizedDescription }
    }
}

struct JobsView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    if let c = store.current {
                        Section("This session") {
                            if c.jobs.isEmpty { Text("No background jobs").foregroundStyle(Theme.secondary) }
                            ForEach(c.jobs) { j in
                                NavigationLink { JobOutputView(controller: c, jobId: j.id).macBackHeader("Jobs", "Output") } label: {
                                    HStack {
                                        StatusDot(color: j.isRunning ? Theme.brand : j.status == "completed" ? Theme.hairline : Theme.danger,
                                                  pulsing: j.isRunning)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(j.label).font(.scaled(size: 14, design: .monospaced)).lineLimit(2)
                                            Text(j.statusText).font(Typo.caption).foregroundStyle(Theme.secondary)
                                        }
                                    }
                                    .accessibilityElement(children: .combine)
                                }
                                #if os(macOS)
                                .contextMenu {
                                    if j.isRunning {
                                        Button("Stop", role: .destructive) { Task { await c.killJob(j.id) } }
                                    }
                                }
                                #endif
                                .swipeActions {
                                    if j.isRunning {
                                        Button("Stop", role: .destructive) { Task { await c.killJob(j.id) } }
                                    }
                                }
                            }
                        }
                    }
                    Section("Running sessions") {
                        let running = store.running.compactMap { store.sessions[$0] }
                        if running.isEmpty { Text("Nothing is running").foregroundStyle(Theme.secondary) }
                        ForEach(running) { s in
                            Button(s.displayTitle) { store.open(s.id) }.foregroundStyle(Theme.ink)
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .macPageHeader("Jobs", subtitle: "Background commands the agent started.", onlyInPage: true) { EmptyView() }
            .navigationTitle("Jobs").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
        }
    }
}

/// The host's plugins, with on/off toggles when the host allows management,
/// and the current session's skills.
/// Every loader entry and this session's skills: the long technical list, one level down.
struct PluginInventoryView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var inventory = PluginInventory()
    @State private var skills: [SkillInfo] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var busy: Set<String> = []
    @State private var notice: String?
    @State private var query = ""

    var body: some View {
            List {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger) }
                    if let notice {
                        Label(notice, systemImage: "info.circle").font(Typo.footnote).foregroundStyle(Theme.warnText)
                    }
                    Section {
                        if store.current == nil {
                            Text("Open a session to see the skills it can use.").foregroundStyle(Theme.secondary)
                        } else if loaded && skills.isEmpty {
                            Text("No skills for this session.").foregroundStyle(Theme.secondary)
                        }
                        ForEach(skills.filter { matches($0.name, $0.summary) }) { s in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(s.name).font(.scaled(size: 17, weight: .medium))
                                if !s.summary.isEmpty { Text(s.summary).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            }
                            .padding(.vertical, 2)
                            .accessibilityElement(children: .combine)
                        }
                    } header: { Text("Skills") }
    
                    Section {
                        let dupes = Dictionary(grouping: inventory.entries, by: \.title).filter { $0.value.count > 1 }.keys
                        ForEach(inventory.entries.filter { matches($0.title, $0.summary ?? $0.moduleName) }) { p in
                            plugin(p, showId: dupes.contains(p.title))
                        }
                    } header: {
                        Text("Loader entries")
                    } footer: {
                        if loaded && error == nil && !inventory.managementAvailable {
                            Text("This server does not allow turning plugins on and off from a client.")
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            #if os(macOS)
            .macPageForm()
            .safeAreaInset(edge: .top, spacing: 0) {
                TextField("Search inventory", text: $query).textFieldStyle(.roundedBorder).macPageRail().padding(.vertical, 8)
            }
            #else
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic))
            #endif
            .overlay { if !loaded { ProgressView() } }
            .refreshable { await load() }
            .navigationTitle("Plugin inventory").navigationBarTitleDisplayMode(.inline)
            .task { await load() }
    }

    private func matches(_ a: String, _ b: String) -> Bool {
        query.isEmpty || a.localizedCaseInsensitiveContains(query) || b.localizedCaseInsensitiveContains(query)
    }

    @ViewBuilder private func plugin(_ p: PluginInventory.Entry, showId: Bool) -> some View {
        let label = VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Text(p.title).font(.scaled(size: 17, weight: .medium))
                if showId {
                    // Several entries share a name (one per agent preset); the entry id tells them apart.
                    Text(p.id).font(.scaled(size: 13, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                if p.phase == "failed" || p.error != nil {
                    Text("Failed").font(Typo.captionStrong).foregroundStyle(Theme.danger)
                } else if p.phase == "loading" || p.phase == "pending" {
                    ProgressView().controlSize(.mini)
                }
            }
            if let d = p.summary { Text(d).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3) }
            if let e = p.error { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(3) }
        }
        if inventory.managementAvailable {
            Toggle(isOn: Binding(get: { p.enabled }, set: { on in Task { await set(p, on) } })) { label }
                .disabled(busy.contains(p.id))
        } else {
            HStack(alignment: .top, spacing: 10) {
                StatusDot(color: p.enabled ? Theme.success : Theme.hairline).padding(.top, 6)
                label
            }
            .accessibilityElement(children: .combine)
            .accessibilityValue(p.enabled ? "On" : "Off")
        }
    }

    private func load() async {
        do {
            inventory = PluginInventory(try await store.rpc.call("pluginInventory/list"))
            error = nil
        } catch let e { error = e.localizedDescription }
        if let sid = store.current?.sessionId,
           let v = try? await store.rpc.call("skills/list", ["request": ["sessionId": .string(sid)]]) {
            skills = SkillInfo.parse(v)
        }
        loaded = true
    }

    private func set(_ p: PluginInventory.Entry, _ on: Bool) async {
        busy.insert(p.id)
        defer { busy.remove(p.id) }
        do {
            let change = PluginChange(try await store.rpc.call("pluginManager/setPluginEnabled",
                                                               ["id": .string(p.id), "enabled": .bool(on)]))
            notice = change.message
            inventory = PluginInventory(try await store.rpc.call("pluginInventory/list"))
        } catch let e { error = e.localizedDescription }
    }
}

/// Archived sessions, newest first, with unarchive and open.
struct ArchivedView: View {
    var onOpen: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    let list = store.archivedSessions
                    if list.isEmpty {
                        EmptyState("Nothing archived", systemImage: "archivebox",
                                               description: Text("Swipe a session left in the drawer to archive it."))
                            .listRowBackground(Color.clear)
                    }
                    ForEach(list) { s in
                        HStack {
                            archiveRow(s)
                            #if os(macOS)
                            Button("Unarchive") { Task { await store.unarchive(s.id) } }
                                .buttonStyle(.dsOutline)
                            #endif
                        }
                        .contextMenu { SessionMenu(session: s) }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Archived").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
        }
    }

    private func archiveRow(_ s: SessionSummary) -> some View {
        Button { onOpen(s.id) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.displayTitle).font(.scaled(size: 17))
                if let d = s.updatedAt {
                    Text(d, format: .relative(presentation: .named)).font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { Task { await store.unarchive(s.id) } } label: {
                Label("Unarchive", systemImage: "tray.and.arrow.up")
            }
            .tint(Theme.brand)
        }
    }
}
