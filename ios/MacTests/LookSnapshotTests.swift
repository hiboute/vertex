import AppKit
import SwiftUI
import XCTest
@testable import Vertex

/// Renders the Mac window's main screens to PNG files, offscreen, in the
/// windowless test host: no Vertex window opens and the installed app is left
/// alone. Off unless the run asks for it (TEST_RUNNER_VERTEX_LOOK_DIR=/path),
/// so CI skips it. The demo store (-HarnessDemo) supplies the content.
@MainActor
final class LookSnapshotTests: XCTestCase {
    private var dir: String? { ProcessInfo.processInfo.environment["VERTEX_LOOK_DIR"] }

    override func setUp() async throws {
        guard dir != nil else { throw XCTSkip("Set TEST_RUNNER_VERTEX_LOOK_DIR to render the look snapshots.") }
        // Never with the installed app's bundle id: its defaults would change.
        guard Bundle.main.bundleIdentifier != "dev.vertex.mac" else { throw XCTSkip("Run with a test-only bundle id.") }
        UserDefaults.standard.register(defaults: ["HarnessDemo": true])
        UserDefaults.standard.set("pinnable", forKey: "HarnessDemoSidebar")
    }

    private func render<V: View>(_ name: String, size: CGSize, dark: Bool, settle: Double = 2.5, @ViewBuilder _ view: () -> V) async throws {
        let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)!
        let host = NSHostingView(rootView: view().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = appearance
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = appearance
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .seconds(settle))
        host.layoutSubtreeIfNeeded()
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return XCTFail("no bitmap") }
        let scaled = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2),
                                      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) ?? rep
        scaled.size = size
        host.cacheDisplay(in: host.bounds, to: scaled)
        let url = URL(fileURLWithPath: dir!).appending(path: "\(name)-\(dark ? "dark" : "light").png")
        try scaled.representation(using: .png, properties: [:])?.write(to: url)
        window.contentView = nil
    }

    private func window(_ connection: Connection) -> some View {
        MacRootView()
            .environment(connection)
            .environment(connection.store)
            .tint(Theme.accent)
            .toggleStyle(DSToggleStyle())
    }

    func testCachedProjectsAndPinnedProject() async throws {
        let connection = Connection()
        let store = connection.store
        store.start()
        let index = store.projectIndex
        await index.load(store)
        let project = try XCTUnwrap(index.pinned.first)
        let size = CGSize(width: 1160, height: 800)
        for detail in [false, true] {
            if detail { index.openRequest = project.id }
            try await render(detail ? "project-pinned" : "projects-cached", size: size, dark: false) {
                MacProjectsView(newChat: { _ in })
                    .environment(connection)
                    .environment(store)
            }
            XCTAssertNil(index.openRequest)
        }
        XCTAssertNotNil(index.content(project.id).files.value)
        XCTAssertNotNil(index.content(project.id).threads.value)
    }

    func testSidebarPanelLinks() async throws {
        let connection = Connection()
        connection.store.start()
        UserDefaults.standard.set("code", forKey: MacMode.key)
        for height in [540, 800] {
            try await render("sidebar-\(height)", size: CGSize(width: 380, height: height), dark: true, settle: 1) {
                MacSidebar(openPanel: { _ in }, show: { _ in }, toggleSidebar: {},
                           webPage: "Shortcut Extensions", width: 380)
                    .environment(connection)
                    .environment(connection.store)
            }
        }
    }

    func testCompactWindow() async throws {
        let connection = Connection()
        connection.store.start()
        connection.store.open(Demo.chatId)
        try await render("compact-session", size: CGSize(width: 860, height: 540), dark: true, settle: 1) {
            window(connection)
        }
        connection.store.closeCurrent()
        for mode in ["code", "chat"] {
            UserDefaults.standard.set(mode, forKey: MacMode.key)
            try await render("compact-" + mode, size: CGSize(width: 860, height: 540), dark: mode == "code", settle: 1) {
                window(connection)
            }
        }
    }

    func testPluginUpdates() async throws {
        let store = HarnessStore()
        let model = store.pluginUpdates
        await model.load { method, _ in
            if method == "pluginMarket/listIndexes" { return [["url": "example", "title": "Vertex"]] }
            let entries: [JSONValue] = ["Projects", "Artifacts", "Runners & environments"].map { name in
                ["name": .string(name), "installation": ["installedVersion": "2.0.0"],
                 "versions": [["version": "2.0.1", "update": true, "compatibility": ["compatible": true],
                               "install": ["spec": "example"]]]]
            }
            return ["entries": .array(entries)]
        }
        for dark in [false, true] {
            let width: CGFloat = dark ? 480 : 760
            try await render("plugin-updates", size: CGSize(width: width, height: 560), dark: dark, settle: 0.4) {
                VStack {
                    MacPluginUpdateSections(model: model, installed: {}, changed: {})
                    Spacer()
                }.padding(24).background(Theme.bg).environment(store).tint(Theme.accent)
            }
        }
    }

    func testRenderLook() async throws {
        let connection = Connection()
        let store = connection.store
        store.start()
        let size = CGSize(width: 1440, height: 900)
        for dark in [false, true] {
            // Code: the new-session screen.
            UserDefaults.standard.set("code", forKey: MacMode.key)
            store.closeCurrent()
            try await render("code-new", size: size, dark: dark) { window(connection) }
            // Chat: the new-chat screen.
            UserDefaults.standard.set("chat", forKey: MacMode.key)
            store.closeCurrent()
            try await render("chat-new", size: size, dark: dark) { window(connection) }
            // An open session's transcript.
            UserDefaults.standard.set("code", forKey: MacMode.key)
            store.open(Demo.chatId)
            try await render("session", size: size, dark: dark, settle: 4) { window(connection) }
            store.closeCurrent()
            // The sidebar's pages.
            if !dark {
                for page in ["projects", "automation", "sparks", "studio", "voice", "plugins", "connectors"] {
                    UserDefaults.standard.set(page, forKey: "VertexSnapshotPage")
                    try await render("page-" + page, size: size, dark: dark) { window(connection) }
                }
                UserDefaults.standard.removeObject(forKey: "VertexSnapshotPage")
            }
            // Settings, every pane.
            for pane in MacSettingsView.Pane.allCases {
                UserDefaults.standard.set(pane.rawValue, forKey: "mac.settingsPane")
                try await render("settings-" + pane.rawValue, size: CGSize(width: 980, height: 700), dark: dark) {
                    MacSettingsView().environment(connection).environment(AppUpdater()).environment(store)
                        .tint(Theme.accent).toggleStyle(DSToggleStyle())
                }
            }
        }
    }
}
