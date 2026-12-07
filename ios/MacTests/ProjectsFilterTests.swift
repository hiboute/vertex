import XCTest
@testable import Vertex

/// The Mac's Projects and Artifacts pages: search, sort and the type filter.
final class ProjectsFilterTests: XCTestCase {
    private func project(_ id: String, _ name: String, description: String = "", minutesAgo: Double) -> HarnessProject {
        let at = (Date().timeIntervalSince1970 - minutesAgo * 60) * 1000
        return HarnessProject(["id": .string(id), "name": .string(name), "description": .string(description),
                               "lastActiveAt": .number(at)])!
    }

    private func file(_ id: String, _ name: String, _ mime: String, project: String = "Infra") -> ProjectFile {
        ProjectFile(["id": .string(id), "filename": .string(name), "mime": .string(mime), "projectName": .string(project)])!
    }

    func testProjectsSortByRecentActivityThenName() {
        let list = [project("a", "Zeta", minutesAgo: 60), project("b", "alpha", minutesAgo: 5), project("c", "Beta", minutesAgo: 600)]
        XCTAssertEqual(HarnessProject.filtered(list, query: "", sort: .recent).map(\.id), ["b", "a", "c"])
        XCTAssertEqual(HarnessProject.filtered(list, query: "", sort: .name).map(\.id), ["b", "c", "a"])
    }

    func testProjectSearchMatchesNameOrDescription() {
        let list = [project("a", "Home office", minutesAgo: 1), project("b", "Vertex", description: "The home of the harness", minutesAgo: 2),
                    project("c", "Steel", minutesAgo: 3)]
        XCTAssertEqual(HarnessProject.filtered(list, query: " home ", sort: .recent).map(\.id), ["a", "b"])
        XCTAssertTrue(HarnessProject.filtered(list, query: "nothing", sort: .recent).isEmpty)
    }

    func testArtifactsFilterByCategoryAndSearch() {
        let files = [file("1", "plan.md", "text/markdown"), file("2", "shot.png", "image/png"),
                     file("3", "page.html", "text/html", project: "Sparks"), file("4", "RootView.swift", "text/plain")]
        XCTAssertEqual(ProjectFile.filtered(files, category: .all, query: "").count, 4)
        XCTAssertEqual(ProjectFile.filtered(files, category: .images, query: "").map(\.id), ["2"])
        XCTAssertEqual(ProjectFile.filtered(files, category: .code, query: "").map(\.id), ["4"])
        XCTAssertEqual(ProjectFile.filtered(files, category: .all, query: "sparks").map(\.id), ["3"])
        XCTAssertTrue(ProjectFile.filtered(files, category: .pages, query: "plan").isEmpty)
    }
}
