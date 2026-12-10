#if DEBUG
import AppKit
import SwiftUI

/// Debug-only: render this app's own window to a PNG and quit, for the
/// documentation screenshots. No screen recording: the window's view
/// tree draws itself into a bitmap (web content stays blank).
///   -VertexSnapshot /path/out.png [-VertexSnapshotSize 1280x800]
///   [-VertexSnapshotSettings YES] [-VertexSnapshotDelay 4]
///   [-VertexSnapshotTheme /folder]  a server theme (theme.json + its assets, ServerTheme.localName)
/// Without -HarnessDemo the window stays signed out (the welcome window) and
/// never reads saved cookies.
enum MacSnapshot {
    static var d: UserDefaults { .standard }
    static var path: String? { d.string(forKey: "VertexSnapshot") }
    static var isOn: Bool { path != nil }

    @MainActor static func run(connection: Connection) {
        guard let path else { return }
        if let folder = d.string(forKey: "VertexSnapshotTheme"), !ServerTheme.shared.adoptForTesting(folder: URL(fileURLWithPath: folder)) {
            note("no theme in \(folder)")
        }
        if d.bool(forKey: "VertexSnapshotEnvironmentPicker") {
            // The environment picker's content, with an environment of each kind.
            func env(_ v: JSONValue) -> HarnessEnvironment { HarnessEnvironment(v)! }
            let id = connection.runner.deviceId
            let envs = [
                env(["id": "m1", "name": "Mac mini · vertex-ios", "kind": "device", "device": ["id": .string(id), "name": "Ada's Mac mini", "root": .string(NSHomeDirectory() + "/vertex-ios")]]),
                env(["id": "s1", "name": "Infra", "kind": "server", "folders": [["path": "/data/home/infra", "worktree": true]]]),
                env(["id": "s2", "name": "Red team", "kind": "server", "folders": [["path": "/data/home/redteam", "worktree": false], ["path": "/data/home/notes", "worktree": false]]]),
                env(["id": "r1", "name": "vertex", "kind": "repos", "repos": ["acme/vertex"]]),
                env(["id": "r2", "name": "Apps", "kind": "repos", "repos": ["acme/jobhub", "acme/infra"]]),
                env(["id": "h1", "name": "DGX", "kind": "ssh", "ssh": ["host": "gpu.example.com", "user": "agent", "port": 22, "root": "/srv/agent"]]),
            ]
            let thisMac = EnvironmentPicker.Row(id: "this-mac", title: "This Mac", subtitle: nil, icon: "laptopcomputer") {}
            let picker = EnvironmentPicker(environments: envs, selection: nil, error: nil, localTitle: "Local", localRows: [thisMac],
                                           pick: { _ in }, edit: { _ in }, create: {})
            let host = NSHostingView(rootView: picker.padding(1).background(Theme.surface))
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotPlusMenu") {
            let rows = CommandMenu.rows(commands: [], session: false, camera: false)
            let host = NSHostingView(rootView: MacCommandMenu(rows: rows) { _ in }.padding(1).background(Theme.surface))
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotPermissionMenu") || d.bool(forKey: "VertexSnapshotModelMenu") {
            let store = connection.store
            let menu: AnyView = d.bool(forKey: "VertexSnapshotModelMenu")
                ? AnyView(ModelMenu(current: store.model(for: nil).choice ?? store.models.first, effort: store.model(for: nil).effort) { _, _ in })
                : AnyView(PermissionMenu(current: store.defaultPreset) { _ in })
            let host = NSHostingView(rootView: menu.padding(1).background(Theme.surface).environment(store))
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotFolderMenu") {
            let recent = ["vertex-ios", "vertex", "Projects/jobhub"].map { NSHomeDirectory() + "/" + $0 }
            let host = NSHostingView(rootView: FolderMenu(current: recent[0], recent: recent) { _ in }.padding(1).background(Theme.surface))
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotRepoPicker") {
            // The repository popover with a sample account (the real list needs the harness's GitHub sign-in).
            func repo(_ n: String, _ d: String, _ p: Bool = false) -> GitWorkspace.Repo {
                GitWorkspace.Repo(fullName: n, isPrivate: p, summary: d, defaultBranch: "main", updatedAt: nil)
            }
            let sample = [repo("acme/vertex", "The agent server", true), repo("acme/vertex-ios", "Vertex for iPhone and Mac", true),
                          repo("acme/jobhub", "Job search tracker"), repo("acme/infra", "Home lab infrastructure", true),
                          repo("acme/dotfiles", ""), repo("acme/notes", "Notes and drafts", true)]
            struct Holder: View {
                @State var picked = ["acme/vertex", "acme/vertex-ios", "acme/jobhub"]
                var sample: [GitWorkspace.Repo]
                var body: some View { RepoPicker(picked: $picked, gear: {}, preset: sample) }
            }
            let host = NSHostingView(rootView: Holder(sample: sample).padding(1).background(Theme.surface)
                .environment(connection.store).environment(connection))
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotEnvironmentEditor") {
            var draft = HarnessEnvironment(kind: d.string(forKey: "VertexSnapshotEditorKind") ?? "server")
            draft.name = ""
            draft.folders = [.init(path: "/data/home/infra", worktree: true), .init(path: "/data/home/notes", worktree: false)]
            draft.repos = draft.kind == "repos" ? ["acme/vertex", "acme/vertex-ios"] : []
            let editor = EnvironmentEditor(initial: draft) { _ in }
                .environment(connection.store).environment(connection)
            let host = NSHostingView(rootView: editor)
            let size = host.fittingSize
            sidebarWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        if d.bool(forKey: "VertexSnapshotSidebarOnly") {
            // Verification only: the sidebar outside the glass split view, which bitmaps can't draw.
            let host = NSHostingView(rootView: MacSidebar(openPanel: { _ in }, show: { _ in }, toggleSidebar: {})
                .environment(connection.store).environment(connection).frame(width: 280, height: 760).background(Theme.drawerScrim))
            sidebarWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 280, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
            sidebarWindow?.contentView = host
            sidebarWindow?.orderFront(nil)
        }
        let dark = d.string(forKey: "appearance") == "dark"
        NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let delay = d.double(forKey: "VertexSnapshotDelay")
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            NSApp.activate(ignoringOtherApps: true)
            mainWindow?.makeKeyAndOrderFront(nil)
            if let size = d.string(forKey: "VertexSnapshotSize")?.split(separator: "x").compactMap({ Double($0) }), size.count == 2,
               let w = mainWindow {
                w.setContentSize(NSSize(width: size[0], height: size[1]))
                w.center()
            }
            if d.bool(forKey: "VertexSnapshotSettings") {
                NotificationCenter.default.post(name: .vertexShowSheet, object: RootView.Sheet.settings)
            }
            try? await Task.sleep(for: .seconds(delay > 0 ? delay : 4))
            let settings = d.bool(forKey: "VertexSnapshotSettings")
                ? NSApp.windows.first { $0.isVisible && $0 !== mainWindow && $0.contentView != nil && $0.frame.width > 300 }
                : mainWindow
            let sheet = d.bool(forKey: "VertexSnapshotSheet") ? mainWindow?.attachedSheet : nil
            if let w = sidebarWindow ?? sheet ?? settings { w.makeKeyAndOrderFront(nil); try? await Task.sleep(for: .milliseconds(300)); save(w, to: path) }
            exit(0)  // terminate can wait on an open sheet
        }
    }

    @MainActor private static var sidebarWindow: NSWindow?

    /// Writes a line next to the snapshot (e.g. a sheet's measured height).
    @MainActor static func note(_ line: String) {
        guard let path else { return }
        let url = URL(fileURLWithPath: path + ".txt")
        let old = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(to: url, atomically: true, encoding: .utf8)
    }

    @MainActor private static var mainWindow: NSWindow? {
        NSApp.windows.first { $0.isVisible && $0.title != "Settings" && $0.frame.width > 500 && !$0.isSheet }
    }

    @MainActor static func save(_ window: NSWindow, to path: String) {
        guard let view = window.contentView?.superview ?? window.contentView,
              let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width * 2), pixelsHigh: Int(view.bounds.height * 2),
                                         bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                         colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return }
        rep.size = view.bounds.size  // 2x, for people to look at
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
}

extension AuthStore {
    /// The welcome window for snapshots, without reading the keychain.
    func snapshotSignedOut() { setSnapshotState(.signedOut(nil)) }
}
#endif
