import XCTest
@testable import Harness

/// The native Slides editor on par with the web's (Artifacts 1.1.0): slide size, slide backgrounds,
/// transitions and click steps, the deck's look (themes, design systems, role colours), Present and
/// the presenter view's position, and charts laid out as slides-chart.js lays them out.
final class SlidesNativeParityTests: XCTestCase {
    private func deck(_ v: JSONValue) -> SlideDeck { SlideDeck(v) }

    func testDeckReadsSizeHeadingFontAndSlideProps() {
        let d = deck(["format": "vx-slides", "v": 1, "size": "4:3",
                      "theme": ["name": "paper", "bg": "#f6f3ee", "fg": "#1d1b18", "accent": "#b4442c", "font": "sans", "heading": "serif"],
                      "slides": [["id": "s1", "layout": "quote", "bg": "invert", "transition": "fade", "build": true, "elements": [], "notes": "Hi"],
                                 ["id": "s2", "layout": "blank", "elements": [], "notes": ""]]])
        XCTAssertEqual(d.size, "4:3")
        XCTAssertEqual(d.width, 1200)
        XCTAssertEqual(d.theme.heading, "serif")
        XCTAssertEqual(d.slides[0].bg, "invert")
        XCTAssertEqual(d.slides[0].transition, "fade")
        XCTAssertTrue(d.slides[0].build)
        XCTAssertNil(d.slides[1].bg)
        XCTAssertNil(d.slides[1].transition)
        XCTAssertFalse(d.slides[1].build)
        XCTAssertEqual(d.slides[0].json["bg"]?.string, "invert")
        XCTAssertEqual(d.slides[0].json["build"]?.bool, true)
        XCTAssertNil(d.slides[1].json["transition"])
    }

    func testAnOlderDeckStaysSixteenByNine() {
        let d = deck(["theme": ["name": "light"], "slides": [["id": "s1", "elements": []]]])
        XCTAssertNil(d.size)
        XCTAssertEqual(d.width, 1600)
        XCTAssertNil(d.system)
    }

    func testResizeKeepsPlacesInProportion() {
        var d = deck(["slides": [["id": "s1", "elements": [["id": "e1", "kind": "text", "x": 400, "y": 100, "w": 800, "h": 200]]]]])
        d.resize(to: "4:3")
        XCTAssertEqual(d.size, "4:3")
        XCTAssertEqual(d.slides[0].elements[0].x, 300)
        XCTAssertEqual(d.slides[0].elements[0].w, 600)
        XCTAssertEqual(d.slides[0].elements[0].y, 100)
        d.resize(to: "16:9")
        XCTAssertNil(d.size)
        XCTAssertEqual(d.slides[0].elements[0].x, 400)
        XCTAssertEqual(d.slides[0].elements[0].w, 800)
    }

    func testSlideBackgroundsReadOnTheirColour() {
        let look = SlideLook(theme: SlideTheme(["name": "light", "bg": "#ffffff", "fg": "#1f1f1f", "accent": "#2a62d1", "font": "sans"]))
        XCTAssertEqual(look.muted, "#efefef")
        XCTAssertEqual(look.soft, "#676767")
        func slide(_ bg: String?) -> Slide { var s = Slide(id: "s", layout: "blank", elements: [], notes: ""); s.bg = bg; return s }
        XCTAssertEqual(look.on(slide(nil)), look)
        XCTAssertEqual(look.on(slide("default")), look)
        let inverted = look.on(slide("invert"))
        XCTAssertEqual(inverted.bg, "#1f1f1f")
        XCTAssertEqual(inverted.fg, "#ffffff")
        let accent = look.on(slide("accent"))
        XCTAssertEqual(accent.bg, "#2a62d1")
        XCTAssertEqual(accent.fg, "#ffffff")
        XCTAssertEqual(accent.accent, "#ffffff")
        XCTAssertEqual(look.on(slide("muted")).bg, "#efefef")
        XCTAssertEqual(look.on(slide("#000000")).fg, "#ffffff")
    }

    func testDesignSystemDrawsTheDeck() {
        let system: JSONValue = ["id": "acme", "name": "Acme",
                                 "colors": ["background": "#FAFAFA", "text": "#111111", "primary": "#0B3D91", "accent": "#FF6600", "muted": "#EEEEEE"],
                                 "fonts": ["heading": "Playfair Display", "body": "Inter"], "radius": 6]
        let look = SlideLook(theme: SlideTheme(), system: system)
        XCTAssertEqual(look.system, "Acme")
        XCTAssertEqual(look.bg, "#fafafa")
        XCTAssertEqual(look.primary, "#0b3d91")
        XCTAssertEqual(look.muted, "#eeeeee")
        XCTAssertEqual(look.headingFont, "serif")
        XCTAssertEqual(look.bodyFont, "sans")
        XCTAssertEqual(look.headingFamily, "Playfair Display")
        XCTAssertEqual(look.radius, 12)
        var title = SlideElement(id: "t", kind: "text", x: 0, y: 0, w: 10, h: 10)
        title.role = "title"
        XCTAssertEqual(look.textColor(title), "#0b3d91")
        XCTAssertEqual(SlideLook(theme: SlideTheme()).textColor(title), "#1f1f1f")
    }

    func testRolesTakeTheirColoursAndFonts() {
        let look = SlideLook(theme: SlideTheme())
        var stat = SlideElement(id: "a", kind: "text", x: 0, y: 0, w: 10, h: 10)
        stat.role = "stat"
        var caption = SlideElement(id: "b", kind: "text", x: 0, y: 0, w: 10, h: 10)
        caption.role = "caption"
        let own = SlideElement(id: "c", kind: "text", x: 0, y: 0, w: 10, h: 10, style: ["color": "accent"])
        XCTAssertEqual(look.textColor(stat), look.accent)
        XCTAssertEqual(look.textColor(caption), look.soft)
        XCTAssertEqual(look.textColor(own), look.accent)
        XCTAssertEqual(look.paint("muted"), look.muted)
        XCTAssertEqual(look.paint("#123456"), "#123456")
        XCTAssertNil(look.paint("nope"))
        XCTAssertTrue(stat.isHeading)
        XCTAssertFalse(caption.isHeading)
        let arrow = SlideElement(id: "d", kind: "shape", x: 0, y: 0, w: 500, h: 60, style: ["shape": "arrow"])
        XCTAssertFalse(arrow.isTexty)
        let g = SlideArrow.geometry(w: 500, h: 60)
        XCTAssertEqual(g.t, 10)
        XCTAssertEqual(g.head, 40)
        XCTAssertEqual(g.y, 30)
    }

    private func builtSlide() -> Slide {
        var title = SlideElement(id: "title", kind: "text", x: 100, y: 50, w: 1400, h: 120, text: "Title")
        title.role = "title"
        let list = SlideElement(id: "list", kind: "text", x: 100, y: 200, w: 600, h: 300, text: "One<br>Two<br><br>Three", style: ["list": "bullet"])
        let card = SlideElement(id: "card", kind: "shape", x: 800, y: 200, w: 400, h: 300, style: ["shape": "round", "fill": "muted"])
        let onCard = SlideElement(id: "onCard", kind: "text", x: 820, y: 220, w: 300, h: 100, text: "On the card")
        var stat = SlideElement(id: "stat", kind: "text", x: 100, y: 600, w: 300, h: 150, text: "41%")
        stat.role = "stat"
        var caption = SlideElement(id: "caption", kind: "text", x: 100, y: 760, w: 300, h: 80, text: "faster")
        caption.role = "caption"
        let arrow = SlideElement(id: "arrow", kind: "shape", x: 600, y: 700, w: 300, h: 60, style: ["shape": "arrow"])
        var s = Slide(id: "s1", layout: "blank", elements: [title, list, card, onCard, stat, caption, arrow], notes: "")
        s.build = true
        return s
    }

    func testBuildStepsFollowTheWeb() {
        let b = SlideBuild(builtSlide())
        XCTAssertEqual(b.count, 6)
        XCTAssertNil(b.map["title"])
        XCTAssertEqual(b.map["list"], .lines([1, 2, 3]))
        XCTAssertEqual(b.map["card"], .one(4))
        XCTAssertEqual(b.map["onCard"], .one(4))
        XCTAssertEqual(b.map["stat"], .one(5))
        XCTAssertEqual(b.map["caption"], .one(5))
        XCTAssertEqual(b.map["arrow"], .one(6))
        XCTAssertFalse(b.hides("title", at: 0))
        XCTAssertTrue(b.hides("list", at: 0))
        XCTAssertFalse(b.hides("list", at: 1))
        XCTAssertEqual(b.hiddenLines("list", at: 2), [false, false, true])
        XCTAssertTrue(b.hides("onCard", at: 3))
        XCTAssertFalse(b.hides("onCard", at: 4))
        var plain = builtSlide()
        plain.build = false
        XCTAssertEqual(SlideBuild(plain).count, 0)
        XCTAssertFalse(SlideBuild(plain).hides("list", at: 0))
    }

    func testPresentWalksStepsThenSlides() {
        let other = Slide(id: "s2", layout: "blank", elements: [], notes: "")
        let slides = [builtSlide(), other]
        var at = SlidePresentAt(index: 0)
        XCTAssertTrue(at.isStart)
        for step in 1...6 { at = at.forward(slides); XCTAssertEqual(at.index, 0); XCTAssertEqual(at.step, step) }
        XCTAssertEqual(at.next(slides), SlidePresentAt(index: 1, step: 0, dir: 1))
        at = at.forward(slides)
        XCTAssertEqual(at, SlidePresentAt(index: 1, step: 0, dir: 1))
        XCTAssertNil(at.next(slides))
        XCTAssertEqual(at.forward(slides), at)
        at = at.back(slides)
        XCTAssertEqual(at, SlidePresentAt(index: 0, step: 6, dir: -1))
        XCTAssertEqual(SlidesPresenterView.position(at, slides: slides), "Slide 1 of 2 \u{00b7} step 6 of 6")
        XCTAssertEqual(SlidesPresenterView.position(SlidePresentAt(index: 1), slides: slides), "Slide 2 of 2")
        XCTAssertEqual(SlidePresentAt(index: 0).back(slides), SlidePresentAt(index: 0))
    }

    func testPresenterClock() {
        XCTAssertEqual(SlidesPresenterView.clock(0), "00:00:00")
        XCTAssertEqual(SlidesPresenterView.clock(3725), "01:02:05")
    }

    func testThemesKeepTheWebOrder() {
        let names = SlideTheme.ordered(["studio", "zeta", "light", "dark", "paper"].map { SlideTheme(["name": .string($0)]) }).map(\.name)
        XCTAssertEqual(names, ["light", "dark", "paper", "studio", "zeta"])
    }

    func testDownloadFileName() {
        XCTAssertEqual(SlidesText.fileName("Q3: plan/review"), "Q3 plan review")
        XCTAssertEqual(SlidesText.fileName("  "), "Deck")
    }

    func testChartValuesAsTheWebFormatsThem() {
        XCTAssertEqual(SlideChartLayout.formatValue(1234), "1234")
        XCTAssertEqual(SlideChartLayout.formatValue(12500), "12.5k")
        XCTAssertEqual(SlideChartLayout.formatValue(250_000), "250k")
        XCTAssertEqual(SlideChartLayout.formatValue(3_400_000), "3.4M")
        XCTAssertEqual(SlideChartLayout.formatValue(2.5, unit: "%"), "2.5%")
        XCTAssertEqual(SlideChartLayout.formatValue(-5, unit: "$"), "-$5")
        XCTAssertEqual(SlideChartLayout.formatValue(42, unit: "\u{20ac}"), "\u{20ac}42")
        XCTAssertEqual(SlideChartLayout.niceStep(1.7), 2)
        XCTAssertEqual(SlideChartLayout.niceStep(230), 250, accuracy: 1e-9)
        XCTAssertEqual(SlideChartLayout.seriesColors("#2a62d1", 3), ["#2a62d1", "#e07a2e", "#2f9e6e"])
    }

    func testChartDataIsCleaned() {
        let c = SlideChartData(["type": "line", "labels": ["A", 2], "series": [["values": [1, "x", 3]]]])
        XCTAssertEqual(c.kind, "line")
        XCTAssertEqual(c.labels, ["A", "2"])
        XCTAssertEqual(c.series.first?.name, "Series 1")
        XCTAssertEqual(c.series.first?.values, [1, 0])
        XCTAssertEqual(SlideChartData(nil).kind, "bar")
        XCTAssertEqual(SlideChartData(nil).series.count, 1)
    }

    func testBarChartPartsLabelOneSeries() {
        let look = SlideLook(theme: SlideTheme())
        let chart = SlideChartData(["kind": "bar", "title": "Output", "labels": ["Q1", "Q2"], "series": [["name": "MWh", "values": [10, 20]]]])
        let parts = SlideChartLayout.parts(chart, w: 1000, h: 560, look: look)
        guard case .text(_, _, let first, _, _, _, true, _)? = parts.first else { return XCTFail("the title comes first") }
        XCTAssertEqual(first, "Output")
        let bars = parts.filter { if case .rect(_, _, _, _, let fill, _) = $0 { return fill == look.accent }; return false }
        XCTAssertEqual(bars.count, 2)
        let values = parts.compactMap { p -> String? in
            if case let .text(_, _, s, _, _, anchor, bold, _) = p, bold, anchor == "middle" { return s }
            return nil
        }
        XCTAssertEqual(values, ["10", "20"])
        let ticks = parts.compactMap { p -> String? in
            if case let .text(_, _, s, _, _, "end", _, _) = p { return s }
            return nil
        }
        XCTAssertEqual(ticks, ["0", "5", "10", "15", "20"])
    }

    func testPieChartIsARingWithShares() {
        let look = SlideLook(theme: SlideTheme())
        let chart = SlideChartData(["kind": "pie", "labels": ["A", "B", "C"], "series": [["values": [1, 1, 2]]]])
        let parts = SlideChartLayout.parts(chart, w: 900, h: 500, look: look)
        let wedges = parts.filter { if case .wedge = $0 { return true }; return false }
        XCTAssertEqual(wedges.count, 3)
        XCTAssertTrue(parts.contains { if case .circle(_, _, _, let fill) = $0 { return fill == look.bg }; return false })
        let shares = parts.compactMap { p -> String? in
            if case let .text(_, _, s, _, _, _, _, _) = p, s.hasSuffix("%") { return s }
            return nil
        }
        XCTAssertEqual(shares, ["25%", "25%", "50%"])
    }
}
