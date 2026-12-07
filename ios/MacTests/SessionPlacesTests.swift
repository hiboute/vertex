import XCTest
@testable import Vertex

/// The Mac's new-session screen: the recent places card (Cloud Default first),
/// which source modes a place offers, and the chips' texts.
final class SessionPlacesTests: XCTestCase {
    func testPlaceKeysRoundTrip() {
        for p: MacPlace in [.cloudDefault, .sandboxed, .mac(deviceId: "mac-1"), .environment(id: "e1")] {
            XCTAssertEqual(MacPlace(key: p.key), p)
        }
        XCTAssertNil(MacPlace(key: "mac:"))
        XCTAssertNil(MacPlace(key: "nonsense"))
    }

    func testRememberMovesToFrontOnceAndCaps() {
        var stored: [String] = []
        for i in 0..<12 { stored = MacPlaces.remember(.environment(id: "e\(i)"), in: stored) }
        XCTAssertEqual(stored.count, MacPlaces.recentLimit)
        XCTAssertEqual(stored.first, "env:e11")
        stored = MacPlaces.remember(.environment(id: "e8"), in: stored)
        XCTAssertEqual(stored.first, "env:e8")
        XCTAssertEqual(stored.filter { $0 == "env:e8" }.count, 1)
    }

    func testCardPutsCloudDefaultFirst() {
        let recent = ["mac:m1", "default", "env:coder", "env:gone", "env:ssh"]
        let card = MacPlaces.cardPlaces(recent: recent, selected: .mac(deviceId: "m1"), limit: 4) { p in
            p != .environment(id: "gone")
        }
        XCTAssertEqual(card, [.cloudDefault, .mac(deviceId: "m1"), .environment(id: "coder"), .environment(id: "ssh")])
    }

    func testCardKeepsTheSelectedPlaceVisible() {
        let recent = ["env:a", "env:b", "env:c", "env:d"]
        let card = MacPlaces.cardPlaces(recent: recent, selected: .environment(id: "z"), limit: 4) { _ in true }
        XCTAssertEqual(card.first, .cloudDefault)
        XCTAssertEqual(card.last, .environment(id: "z"))
        XCTAssertEqual(card.count, 4)
        XCTAssertEqual(MacPlaces.cardPlaces(recent: [], selected: .cloudDefault) { _ in true }, [.cloudDefault])
    }

    func testModesPerPlace() {
        XCTAssertEqual(MacPlaces.modes(for: .cloudDefault, environmentModes: nil), [.folder, .git])
        XCTAssertEqual(MacPlaces.modes(for: .mac(deviceId: "m"), environmentModes: nil), [.folder, .git])
        XCTAssertEqual(MacPlaces.modes(for: .sandboxed, environmentModes: [.folder, .git]), [.git])
        XCTAssertEqual(MacPlaces.modes(for: .environment(id: "coder"), environmentModes: [.git]), [.git])
    }

    func testEffectiveModeFallsBackToGit() {
        XCTAssertEqual(MacPlaces.effectiveMode(preferred: .folder, available: [.folder, .git]), .folder)
        XCTAssertEqual(MacPlaces.effectiveMode(preferred: .folder, available: [.git]), .git)
        XCTAssertEqual(MacPlaces.effectiveMode(preferred: .git, available: []), .git)
    }

    func testTags() {
        XCTAssertEqual(MacPlaces.tag([.folder, .git]), "Folder \u{00B7} Git")
        XCTAssertEqual(MacPlaces.tag([.git]), "Git")
    }

    func testRepoFromTyped() {
        XCTAssertEqual(MacSourceText.repo(from: "acme/vertex-harness"), "acme/vertex-harness")
        XCTAssertEqual(MacSourceText.repo(from: "https://github.com/acme/infra.git"), "acme/infra")
        XCTAssertEqual(MacSourceText.repo(from: "https://github.com/acme/infra/tree/main/deploy"), "acme/infra")
        XCTAssertEqual(MacSourceText.repo(from: "git@github.com:acme/notes.git"), "acme/notes")
        XCTAssertNil(MacSourceText.repo(from: "vertex-harness"))
        XCTAssertNil(MacSourceText.repo(from: "not a repo/at all"))
        XCTAssertNil(MacSourceText.repo(from: "https://gitlab.com/a/b"))
    }

    func testBranchOrderAndSubtitles() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let feature = RepoBranch(name: "claude/x", at: now.addingTimeInterval(-3600), prNumber: 246, prState: "open")
        let merged = RepoBranch(name: "claude/y", at: now.addingTimeInterval(-3 * 86_400), prNumber: 240, prState: "merged")
        let main = RepoBranch(name: "main", at: nil, prNumber: nil, prState: nil)
        let ordered = MacSourceText.ordered([feature, main, merged], defaultBranch: "main")
        XCTAssertEqual(ordered.map(\.name), ["main", "claude/x", "claude/y"])
        XCTAssertEqual(MacSourceText.branchSubtitle(main, isDefault: true, now: now), "default branch")
        XCTAssertEqual(MacSourceText.branchSubtitle(feature, isDefault: false, now: now), "1 h ago \u{00B7} PR #246")
        XCTAssertEqual(MacSourceText.branchSubtitle(merged, isDefault: false, now: now), "3 days ago \u{00B7} merged")
        XCTAssertEqual(MacSourceText.newBranchHint(base: "main"), "vertex/<session title>, made from main")
    }
}
