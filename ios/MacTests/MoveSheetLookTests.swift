import AppKit
import SwiftUI
import XCTest
@testable import Vertex

/// Renders the "Move this Session" sheet in each of its states to PNG files,
/// offscreen, in the windowless test host (no Vertex window opens). Off unless
/// the run asks for it (TEST_RUNNER_VERTEX_LOOK_DIR=/path), so CI skips it.
@MainActor
final class MoveSheetLookTests: XCTestCase {
    private var dir: String? { ProcessInfo.processInfo.environment["VERTEX_LOOK_DIR"] }

    override func setUp() async throws {
        guard dir != nil else { throw XCTSkip("Set TEST_RUNNER_VERTEX_LOOK_DIR to render the look snapshots.") }
        guard Bundle.main.bundleIdentifier != "dev.vertex.mac" else { throw XCTSkip("Run with a test-only bundle id.") }
        UserDefaults.standard.register(defaults: ["HarnessDemo": true])
    }

    private func render<V: View>(_ name: String, dark: Bool, @ViewBuilder _ view: () -> V) async throws {
        let size = CGSize(width: 640, height: 820)
        let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)!
        let host = NSHostingView(rootView: view().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = appearance
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = appearance
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .seconds(1.5))
        host.layoutSubtreeIfNeeded()
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2),
                                         bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                         colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return XCTFail("no bitmap") }
        rep.size = size
        host.cacheDisplay(in: host.bounds, to: rep)
        let url = URL(fileURLWithPath: dir!).appending(path: "move-\(name)-\(dark ? "dark" : "light").png")
        try rep.representation(using: .png, properties: [:])?.write(to: url)
        window.contentView = nil
    }

    private func options(_ connection: Connection) -> SessionMoveOptions {
        let me = connection.runner.deviceId
        return SessionMoveOptions([
            "from": ["kind": "cloud", "path": "/data/home/repos/acme/coder/.agents/worktrees/harness-goal-round-objective-for-this-9ef7"],
            "cloud": false,
            "devices": [
                ["id": .string(me), "name": "Ada’s Mac mini", "online": true,
                 "suggested": "/Users/ada/Vertex/harness-goal-round-objective-for-this-9ef7"],
                ["id": "air", "name": "Ada’s MacBook Air", "online": false,
                 "suggested": "/Users/ada/Vertex/harness-goal-round-objective-for-this-9ef7"],
            ],
        ])
    }

    func testRenderMoveSheet() async throws {
        let connection = Connection()
        let store = connection.store
        let o = options(connection)
        let mac = MoveTarget.device(connection.runner.deviceId)
        let done = SessionMoveResult(["moved": ["to": ["kind": "device", "path": "/Users/ada/Vertex/harness-goal-round-objective-for-this-9ef7",
                                                         "device": ["name": "Ada’s Mac mini"]],
                                                 "branch": "harness/goal-round-objective-for-this-9ef7", "stashed": true, "warnings": []]])
        let states: [(String, MoveSessionView)] = [
            ("pick", MoveSessionView(sessionId: "s", preview: o, target: mac)),
            ("copying", MoveSessionView(sessionId: "s", preview: o, target: mac,
                                        working: SessionMoveProgress(state: "running", step: "copying", copied: 31_000_000, size: 52_000_000))),
            ("done", MoveSessionView(sessionId: "s", preview: o, target: mac, done: done)),
            ("error", MoveSessionView(sessionId: "s", preview: o, target: mac,
                                      error: "/Users/ada/Vertex/app on Ada’s Mac mini has uncommitted changes: commit or stash them there, or pick another folder.")),
        ]
        for dark in [false, true] {
            for (name, view) in states {
                try await render(name, dark: dark) {
                    view.environment(connection).environment(store).tint(Theme.accent)
                }
            }
        }
    }
}
