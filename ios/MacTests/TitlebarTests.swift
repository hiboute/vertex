import XCTest
@testable import Vertex

/// What a header double-click does, read from the system setting.
final class TitlebarTests: XCTestCase {
    private func defaults(_ values: [String: Any]) -> UserDefaults {
        let name = "TitlebarTests.\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        for (k, v) in values { d.set(v, forKey: k) }
        return d
    }

    func testSettingValues() {
        XCTAssertEqual(MacTitlebarArea.action(defaults(["AppleActionOnDoubleClick": "Maximize"])), .zoom)
        XCTAssertEqual(MacTitlebarArea.action(defaults(["AppleActionOnDoubleClick": "Fill"])), .zoom)
        XCTAssertEqual(MacTitlebarArea.action(defaults(["AppleActionOnDoubleClick": "Minimize"])), .minimize)
        XCTAssertEqual(MacTitlebarArea.action(defaults(["AppleActionOnDoubleClick": "None"])), .none)
    }
}
