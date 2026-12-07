import XCTest
@testable import Harness

/// The mark after a workspace's name in the drawer and the Mac sidebar, the
/// same as the web sidebar's (environments/client.js placeRules).
final class WorkspacePlaceTests: XCTestCase {
    private func environment(_ kind: String, control: String) -> HarnessEnvironment {
        var e = HarnessEnvironment(kind: kind)
        e.id = kind
        e.name = kind
        e.controlPath = control
        if kind == "device" { e.root = "/Users/me/code/rea"; e.deviceName = "Mac mini" }
        if kind == "ssh" { e.ssh = .init(host: "box.example", user: "me", port: 22, root: "/srv/site", identity: "") }
        return e
    }

    func testCloudSshAndMacFolders() {
        let envs = [environment("device", control: "/data/dsh/environments/control/mac"),
                    environment("ssh", control: "/data/dsh/environments/control/box")]
        let cloud = WorkspacePlace.of(path: "/data/home/repos/o/app", title: "app", environments: envs, localHarness: false)
        XCTAssertEqual(cloud.icon, "cloud")
        let mac = WorkspacePlace.of(path: "/data/dsh/environments/control/mac", title: "rea · Mac mini", environments: envs, localHarness: false)
        XCTAssertEqual(mac.title, "rea")
        XCTAssertEqual(mac.detail, "~/code")
        XCTAssertEqual(mac.icon, "laptopcomputer")
        let ssh = WorkspacePlace.of(path: "/data/dsh/environments/control/box", title: "site", environments: envs, localHarness: false)
        XCTAssertEqual(ssh.icon, "terminal")
        XCTAssertEqual(ssh.detail, "me@box.example")
    }

    /// A sandbox is placed like its kind (the computer for a container on a Mac), never as the cloud.
    func testSandboxes() {
        var mac = environment("device", control: "/data/dsh/environments/control/sbx-mac")
        mac.sandboxed = true
        var coder = environment("ssh", control: "/data/dsh/environments/control/sbx-coder")
        coder.sandboxed = true
        coder.name = "workspace (sandbox)"
        let local = WorkspacePlace.of(path: "/data/dsh/environments/control/sbx-mac", title: "rea (sandbox on Mac mini)", environments: [mac, coder], localHarness: false)
        XCTAssertEqual(local.icon, "laptopcomputer")
        XCTAssertEqual(local.title, "rea")
        XCTAssertEqual(local.detail, "sandbox · ~/code")
        let server = WorkspacePlace.of(path: "/data/dsh/environments/control/sbx-coder", title: "workspace (sandbox)", environments: [mac, coder], localHarness: false)
        XCTAssertEqual(server.icon, "terminal")
        XCTAssertEqual(server.detail, "sandbox · box.example")
        // Parsed from the state answer's sandboxes.
        let parsed = HarnessEnvironment(["id": "s", "kind": "device", "sandbox": ["key": "k", "via": "docker", "state": "ready"]])
        XCTAssertEqual(parsed?.sandboxed, true)
    }
}
