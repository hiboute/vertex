import XCTest
@testable import Harness

/// A project chat or thread opens inside its project, never in the app's tabs (ProjectRouting).
final class ProjectRoutingTests: XCTestCase {
    @MainActor func testTreesPlaceTheProjectChatAndItsThreads() {
        let p = ProjectThreadTree.Project(["projectId": "p1", "coordinators": ["c2", "c1"],
                                           "threads": [["id": "t1", "title": "Reduce CI", "state": "working"]]])!
        XCTAssertEqual(ProjectRouting.place(of: "c2", in: [p]), .init(projectId: "p1", threadId: nil), "the project chat")
        XCTAssertEqual(ProjectRouting.place(of: "t1", in: [p]), .init(projectId: "p1", threadId: "t1"))
        XCTAssertEqual(ProjectRouting.place(of: "c1", in: [p]), .init(projectId: "p1", threadId: "c1"), "an earlier project chat opens as a thread")
        XCTAssertNil(ProjectRouting.place(of: "mine", in: [p]), "a session of the person's own stays in the tabs")
    }

    @MainActor func testRolePlacesTheSession() {
        let chat = SessionProjectRole(["role": "coordinator", "projectId": "p1", "coordinatorId": "c1"])
        XCTAssertEqual(ProjectRouting.place(of: "c1", role: chat), .init(projectId: "p1", threadId: nil))
        let earlier = SessionProjectRole(["role": "coordinator", "projectId": "p1", "coordinatorId": "c2"])
        XCTAssertEqual(ProjectRouting.place(of: "c1", role: earlier), .init(projectId: "p1", threadId: "c1"))
        let thread = SessionProjectRole(["role": "thread", "projectId": "p1", "startedBy": "person"])
        XCTAssertEqual(ProjectRouting.place(of: "t9", role: thread), .init(projectId: "p1", threadId: "t9"))
        XCTAssertNil(ProjectRouting.place(of: "x", role: nil))
    }

    @MainActor func testOpenedOutsideOnPurposeStaysOutside() {
        XCTAssertFalse(ProjectRouting.isKeptOutside("t-out"))
        ProjectRouting.keepOutside("t-out")
        XCTAssertTrue(ProjectRouting.isKeptOutside("t-out"))
    }
}
