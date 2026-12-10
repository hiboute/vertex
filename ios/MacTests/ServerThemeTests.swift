import XCTest
import SwiftUI
@testable import Vertex

/// A theme plugin's `/vertex-theme.json` (ServerTheme): how the file reads,
/// which assets it needs, and what a theme kept from the last launch applies.
@MainActor
final class ServerThemeTests: XCTestCase {
    private let sample = """
    {"format":1,"id":"loreal","name":"L'Oréal",
     "colors":{"light":{"bg":"#FFFFFF","hairline":"#11182714","accent":"nope"},"dark":{"bg":"#07080D"}},
     "font":{"family":"Jost","files":[{"weight":400,"url":"/loreal-theme/Jost-Regular.ttf"},{"weight":500,"url":"/loreal-theme/Jost-Medium.ttf"}]},
     "logo":{"light":"/loreal-theme/app-logo-beauty-tech-light.png","dark":"/loreal-theme/app-logo-beauty-tech-dark.png","aspect":4.57,"label":"L'Oréal Beauty Tech","tag":"code"},
     "glow":{"light":[{"color":"#D783FF33","x":0,"y":0,"radius":0.6}],"dark":[]}}
    """

    override func tearDown() async throws {
        ThemeOverrides.current.set(colors: nil, regular: nil, medium: nil)
    }

    func testParsesAFormatOneTheme() throws {
        let file = try XCTUnwrap(ServerThemeFile.parse(Data(sample.utf8)))
        XCTAssertEqual(file.id, "loreal")
        XCTAssertEqual(file.logo?.tag, "code")
        XCTAssertEqual(file.font?.files.count, 2)
        XCTAssertEqual(file.glow?.light.first?.radius, 0.6)
    }

    func testRefusesOtherFormatsAndNonThemes() {
        XCTAssertNil(ServerThemeFile.parse(Data(sample.replacingOccurrences(of: "\"format\":1", with: "\"format\":2").utf8)))
        XCTAssertNil(ServerThemeFile.parse(Data(#"{"error":"not found"}"#.utf8)))
        XCTAssertNil(ServerThemeFile.parse(Data("<html></html>".utf8)))
    }

    func testReadsHexColors() {
        XCTAssertEqual(ServerThemeFile.rgba("#1B66C9"), 0x1B66C9FF)
        XCTAssertEqual(ServerThemeFile.rgba("#11182714"), 0x11182714)
        XCTAssertNil(ServerThemeFile.rgba("1B66C9"))
        XCTAssertNil(ServerThemeFile.rgba("#12345"))
        XCTAssertNil(ServerThemeFile.rgba("#GG0000"))
    }

    func testAssetsAreTheFontsAndLogosUnderTheServer() throws {
        let file = try XCTUnwrap(ServerThemeFile.parse(Data(sample.utf8)))
        XCTAssertEqual(ServerTheme.assetPaths(file), [
            "/loreal-theme/Jost-Regular.ttf", "/loreal-theme/Jost-Medium.ttf",
            "/loreal-theme/app-logo-beauty-tech-light.png", "/loreal-theme/app-logo-beauty-tech-dark.png",
        ])
        XCTAssertEqual(ServerTheme.localName("/loreal-theme/Jost-Regular.ttf"), "loreal-theme_Jost-Regular.ttf")
        var other = file
        other.logo?.light = "https://elsewhere.example/logo.png"
        other.logo?.dark = "/../../etc/passwd"
        XCTAssertFalse(ServerTheme.assetPaths(other).contains { !$0.hasPrefix("/loreal-theme/") })
    }

    func testOverridesNameOnlyValidColors() throws {
        let file = try XCTUnwrap(ServerThemeFile.parse(Data(sample.utf8)))
        ThemeOverrides.current.set(colors: file.colors, regular: nil, medium: nil)
        XCTAssertEqual(ThemeOverrides.current.rgba("bg", dark: false), 0xFFFFFFFF)
        XCTAssertEqual(ThemeOverrides.current.rgba("bg", dark: true), 0x07080DFF)
        XCTAssertEqual(ThemeOverrides.current.rgba("hairline", dark: false), 0x11182714)
        XCTAssertNil(ThemeOverrides.current.rgba("accent", dark: false))
        XCTAssertNil(ThemeOverrides.current.rgba("hairline", dark: true))
        XCTAssertNil(ThemeOverrides.current.fontName(bold: false))
    }

    func testAThemeKeptForThisServerAppliesAtLaunchAndClears() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "server-theme-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(sample.utf8).write(to: folder.appending(path: "theme.json"))
        try (Config.baseURL.absoluteString + "|me").write(to: folder.appending(path: "key"), atomically: true, encoding: .utf8)
        let theme = ServerTheme(folder: folder)
        XCTAssertTrue(theme.isActive)
        XCTAssertEqual(ThemeOverrides.current.rgba("bg", dark: true), 0x07080DFF)
        let revision = theme.revision
        theme.signedOut()
        XCTAssertFalse(theme.isActive)
        XCTAssertGreaterThan(theme.revision, revision)
        XCTAssertNil(ThemeOverrides.current.rgba("bg", dark: true))
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func testAThemeKeptForAnotherServerIsIgnored() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "server-theme-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(sample.utf8).write(to: folder.appending(path: "theme.json"))
        try "https://other.example/|me".write(to: folder.appending(path: "key"), atomically: true, encoding: .utf8)
        XCTAssertFalse(ServerTheme(folder: folder).isActive)
        try? FileManager.default.removeItem(at: folder)
    }

    func testChromeFontsTakeTheThemeFace() {
        // Without a theme: the system font (SwiftUI's system fonts do not compare equal).
        XCTAssertNotEqual(Font.ui(size: 13), .custom("Jost-Regular", fixedSize: 13))
        ThemeOverrides.current.set(colors: nil, regular: "Jost-Regular", medium: "Jost-Medium")
        XCTAssertEqual(Font.ui(size: 13), .custom("Jost-Regular", fixedSize: 13))
        XCTAssertEqual(Font.ui(size: 12, weight: .semibold), .custom("Jost-Medium", fixedSize: 12))
        XCTAssertEqual(Font.ui(size: 12, weight: .light), .custom("Jost-Regular", fixedSize: 12))
    }

    /// The Mac app's own screens draw their text in `Font.ui` or the `Theme`
    /// fonts, so a theme's face reaches the sidebar, menus and pages; the
    /// welcome window is drawn before any server is known.
    func testMacScreensUseThemeableFonts() throws {
        let mac = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Mac")
        let files = try FileManager.default.contentsOfDirectory(at: mac, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "MacWelcomeView.swift" }
        XCTAssertFalse(files.isEmpty)
        let fixed = try NSRegularExpression(pattern: #"\.font\(\.system\(size: [^,)]+(, weight: \.[a-z]+)?\)\)"#)
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            let hits = fixed.numberOfMatches(in: text, range: NSRange(text.startIndex..., in: text))
            XCTAssertEqual(hits, 0, "\(file.lastPathComponent): use .font(.ui(size:weight:)) so a server theme's font applies")
        }
    }
}
