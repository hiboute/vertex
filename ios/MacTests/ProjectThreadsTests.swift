import XCTest
@testable import Vertex

/// The Mac project page's inspector: the threads by state, the Done group last.
final class ProjectThreadsInspectorTests: XCTestCase {
    func testInspectorGroupsThreadsAsTheLists() {
        let at = ISO8601DateFormatter().string(from: Date())
        let threads = ["done", "idle", "working", "blocked"].compactMap { s in
            ProjectThread(["id": .string(s), "title": .string(s), "state": .string(s), "updatedAt": .string(at)])
        }
        XCTAssertEqual(ProjectThread.grouped(threads).map(\.state), [.blocked, .working, .idle, .done])
        XCTAssertEqual(MacProjectDetail.inspectorWidth, 380)
    }
}
