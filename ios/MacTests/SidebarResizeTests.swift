import SwiftUI
import XCTest
@testable import Vertex

/// The sidebar's draggable edge and the panels' (PanelResizeHandle): the
/// width a drag gives, and a stored width brought back in range.
final class SidebarResizeTests: XCTestCase {
    func testDraggingTheSidebarEdgeRightWidensIt() {
        let r = MacChrome.sidebarRange
        XCTAssertEqual(PanelResizeHandle.resized(from: 272, by: 40, grows: .trailing, range: r), 312)
        XCTAssertEqual(PanelResizeHandle.resized(from: 272, by: -40, grows: .trailing, range: r), 232)
    }

    func testDraggingAPanelEdgeLeftWidensIt() {
        XCTAssertEqual(PanelResizeHandle.resized(from: 560, by: -100, grows: .leading, range: 360...1100), 660)
        XCTAssertEqual(PanelResizeHandle.resized(from: 560, by: 100, grows: .leading, range: 360...1100), 460)
    }

    func testADragStopsAtTheBounds() {
        let r = MacChrome.sidebarRange
        XCTAssertEqual(PanelResizeHandle.resized(from: 272, by: 1000, grows: .trailing, range: r), r.upperBound)
        XCTAssertEqual(PanelResizeHandle.resized(from: 272, by: -1000, grows: .trailing, range: r), r.lowerBound)
    }

    func testTheSidebarLeavesTheMainAreaItsMinimumInTheSmallestWindow() {
        // The window's minimum is 860 pt and the main area's 480 pt.
        XCTAssertLessThanOrEqual(MacChrome.sidebarRange.upperBound + 480, 860)
        XCTAssertTrue(MacChrome.sidebarRange.contains(Double(MacChrome.sidebarWidth)))
    }

    func testAStoredWidthIsBroughtBackInRange() {
        XCTAssertEqual(MacChrome.clampSidebar(300), 300)
        XCTAssertEqual(MacChrome.clampSidebar(5000), CGFloat(MacChrome.sidebarRange.upperBound))
        XCTAssertEqual(MacChrome.clampSidebar(10), CGFloat(MacChrome.sidebarRange.lowerBound))
        XCTAssertEqual(MacChrome.clampSidebar(.nan), MacChrome.sidebarWidth)
    }

    func testTheLogoRowFitsTheNarrowestSidebar() {
        // The logo row (wordmark, gap, the 66 pt Chat/Code switch) inside the list's 8 pt
        // margins: wider than the column, the scroll view centred it and cut the left edge.
        let inner = CGFloat(MacChrome.sidebarRange.lowerBound) - 16
        let row = NSHostingController(rootView: HStack(spacing: 0) {
            HarnessWordmark(size: 19, shrinks: true).layoutPriority(1)
            Spacer(minLength: 8)
            Color.clear.frame(width: 66, height: 28)
        }.padding(.leading, 4))
        XCTAssertLessThanOrEqual(row.sizeThatFits(in: CGSize(width: inner, height: 100)).width, inner)
    }
}
