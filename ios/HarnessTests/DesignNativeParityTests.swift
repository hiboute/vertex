import XCTest
@testable import Harness

/// Design and design systems as the web's Artifacts 1.1.0: live artboards (their format, the
/// document their web view loads, their messages), Play's links, print, and the design system
/// page's colour themes, contrast checks, cover and type styles.
final class DesignNativeParityTests: XCTestCase {
    private let liveFrame: JSONValue = [
        "id": "f1", "name": "Landing page", "w": 1280, "h": 900, "fill": "#ffffff", "page": "p1", "x": 40, "y": 0,
        "html": "<main><h1 data-prop=\"headline\">Fresh bread</h1><div data-picture-slot=\"hero\"></div><div data-picture-slot='logo'></div><div data-picture-slot=\"hero\"></div></main>",
        "responsive": true,
        "props": [
            ["key": "accent", "label": "Accent", "type": "color", "value": "#1d6b4f"],
            ["key": "gap", "label": "Gap", "type": "number", "value": 32, "min": 0, "max": 64, "step": 4, "unit": "px"],
            ["key": "layout", "label": "Hero layout", "type": "select", "options": ["split", "stacked"], "value": "split"],
            ["key": "dark", "label": "Dark", "type": "boolean", "value": false],
            ["key": "headline", "label": "Headline", "type": "text", "value": "Fresh bread"],
        ],
        "pictures": ["hero": "https://example.com/bread.jpg"],
        "layers": [],
    ]

    func testLiveFrameDecodesItsHtmlTweaksAndPictures() throws {
        let f = try XCTUnwrap(DesignFrame(liveFrame))
        XCTAssertTrue(f.isLive)
        XCTAssertTrue(f.responsive)
        XCTAssertEqual(f.tweaks.map(\.key), ["accent", "gap", "layout", "dark", "headline"])
        XCTAssertEqual(f.tweaks[1].lower, 0)
        XCTAssertEqual(f.tweaks[1].upper, 64)
        XCTAssertEqual(f.tweaks[1].unit, "px")
        XCTAssertEqual(f.tweaks[2].options, ["split", "stacked"])
        XCTAssertEqual(f.pictures["hero"], "https://example.com/bread.jpg")
        XCTAssertEqual(f.props["responsive"], .bool(true))

        let drawn = try XCTUnwrap(DesignFrame(["id": "f2", "name": "Poster", "w": 794, "h": 1123, "html": "   ", "layers": []]))
        XCTAssertFalse(drawn.isLive)
        XCTAssertNil(drawn.props["responsive"])
    }

    func testLiveFrameJSONKeepsUnknownKeysAndItsLiveFields() throws {
        var f = try XCTUnwrap(DesignFrame(liveFrame))
        f.pictures = [:]
        f.responsive = false
        let json = f.json
        XCTAssertEqual(json["page"], "p1")
        XCTAssertEqual(json["x"], 40)
        XCTAssertEqual(json["html"]?.string, f.html)
        XCTAssertNil(json["pictures"])
        XCTAssertNil(json["responsive"])
        XCTAssertEqual(json["props"]?.array?.count, 5)
        XCTAssertEqual(json["layers"], .array([]))
    }

    func testTweakValuesAreCheckedAsTheServerDoes() throws {
        let f = try XCTUnwrap(DesignFrame(liveFrame))
        XCTAssertEqual(f.tweaks[1].checked(500), .number(64))
        XCTAssertEqual(f.tweaks[1].checked(.number(-3)), .number(0))
        XCTAssertEqual(f.tweaks[2].checked("nope"), "split")
        XCTAssertEqual(f.tweaks[2].checked("stacked"), "stacked")
        XCTAssertEqual(f.tweaks[0].checked("not a colour"), "#1d6b4f")
        XCTAssertEqual(f.tweaks[0].checked("#8a2be2"), "#8a2be2")
        XCTAssertEqual(f.tweaks[3].checked("on"), .bool(true))
        XCTAssertNil(DesignProp(["key": "layout", "type": "select", "options": [], "value": "a"]), "a select without options is dropped")
    }

    func testSystemCssAsDesignJS() {
        let system: JSONValue = ["colors": ["background": "#fff", "text": "#111"], "fonts": ["heading": "Fraunces", "body": ""], "radius": 6, "css": ".a{}</style>"]
        XCTAssertEqual(DesignArtboard.systemCss(system),
                       ":root{--ds-background:#fff;--ds-text:#111;--ds-radius:6px;--ds-font-heading:Fraunces,-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif}\n.a{}<\\/style>")
        XCTAssertEqual(DesignArtboard.systemCss(nil), "")
        XCTAssertEqual(DesignArtboard.systemCss(.null), "")
    }

    func testArtboardDocumentPutsTheRuntimeFirstInItsHead() {
        let fragment = DesignArtboard.doc(html: "<h1>Hi</h1>", props: [], pictures: [:], systemCss: "", edit: false)
        XCTAssertTrue(fragment.hasPrefix("<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">"))
        XCTAssertTrue(fragment.contains("window.__vxArtboard={"))
        XCTAssertTrue(fragment.contains(DesignArtboard.runtime))
        XCTAssertTrue(fragment.hasSuffix("<body><h1>Hi</h1></body></html>"))
        XCTAssertFalse(fragment.contains(DesignArtboard.editCss))

        let page = DesignArtboard.doc(html: "<!doctype html><html><HEAD lang=\"x\"><title>T</title></HEAD><body><header>x</header></body></html>",
                                      props: [], pictures: ["hero": "</script>"], systemCss: "", edit: true)
        XCTAssertTrue(page.hasPrefix("<!doctype html><html><HEAD lang=\"x\"><meta charset=\"utf-8\">"))
        XCTAssertTrue(page.contains(DesignArtboard.editCss))
        XCTAssertFalse(page.contains("\"hero\":\"</script>\""), "a picture cannot close the script")
        XCTAssertTrue(page.contains("\\u003c/script>"))

        let noHead = DesignArtboard.doc(html: "<html lang=\"fr\"><body><header>x</header></body></html>", props: [], pictures: [:], systemCss: "", edit: false)
        XCTAssertTrue(noHead.hasPrefix("<html lang=\"fr\"><head><meta charset=\"utf-8\">"))
        XCTAssertTrue(noHead.contains("</head><body><header>x</header>"))
    }

    func testPictureSlotsAndPrototypeLinks() throws {
        let f = try XCTUnwrap(DesignFrame(liveFrame))
        XCTAssertEqual(DesignArtboard.pictureSlots(f.html), ["hero", "logo"])
        let other = DesignFrame(id: "f9", name: "Sign up", w: 390, h: 844)
        XCTAssertEqual(DesignArtboard.find("sign-up", in: [f, other])?.id, "f9")
        XCTAssertEqual(DesignArtboard.find("Landing page", in: [f, other])?.id, "f1")
        XCTAssertEqual(DesignArtboard.find("f9", in: [f, other])?.id, "f9")
        XCTAssertNil(DesignArtboard.find("pricing", in: [f, other]))
        XCTAssertEqual(DesignArtboard.slug("Sign up, step 2"), "sign-up-step-2")
    }

    func testRuntimeMessages() {
        XCTAssertEqual(DesignLiveMessage(["vx": "design", "type": "go", "to": "sign-up"]), .go("sign-up"))
        XCTAssertEqual(DesignLiveMessage(["vx": "design", "type": "pick", "slot": "hero"]), .pick("hero"))
        XCTAssertEqual(DesignLiveMessage(["vx": "design", "type": "picture", "slot": "hero", "src": "data:image/png;base64,iVBORw0"]),
                       .picture(slot: "hero", src: "data:image/png;base64,iVBORw0"))
        XCTAssertNil(DesignLiveMessage(["vx": "design", "type": "picture", "slot": "hero", "src": "javascript:alert(1)"]))
        XCTAssertNil(DesignLiveMessage(["vx": "design", "type": "pick", "slot": "bad slot"]))
        XCTAssertNil(DesignLiveMessage(["vx": "design", "type": "size", "h": 900]))
        XCTAssertNil(DesignLiveMessage(["vx": "other", "type": "go", "to": "x"]))
    }

    func testStartersAndPrintQuery() {
        let page = DesignArtboard.starter(page: true)
        XCTAssertTrue(page.isLive)
        XCTAssertTrue(page.responsive)
        XCTAssertEqual(page.w, 1440)
        XCTAssertTrue(page.html.hasSuffix("</style>\n"))
        let screen = DesignArtboard.starter(page: false)
        XCTAssertFalse(screen.responsive)
        XCTAssertEqual(screen.h, 844)
        XCTAssertEqual(screen.json["html"]?.string, screen.html)

        XCTAssertEqual(DesignArtboard.printQuery(id: "d1", page: "p1", frame: nil), ["id": "d1", "auto": "0", "page": "p1"])
        XCTAssertEqual(DesignArtboard.printQuery(id: "d1", page: "p1", frame: "f1"), ["id": "d1", "auto": "0", "frame": "f1"])
        XCTAssertEqual(DesignArtboard.printQuery(id: "d1", page: nil, frame: nil), ["id": "d1", "auto": "0"])
    }

    func testMessageScriptSendsTweaksWithoutReloading() {
        XCTAssertEqual(DesignArtboard.messageScript("props", "[]"), "window.postMessage({vx:\"design\",type:\"props\",props:[]},\"*\");")
    }

    // MARK: - Design systems

    private let tokens: JSONValue = [
        "color": [
            "themes": [["id": "light", "name": "Light"], ["id": "dark", "name": "Dark"]],
            "tokens": [
                ["name": "background", "value": ["light": "#ffffff", "dark": "#111111"], "usage": "Page"],
                ["name": "text", "value": ["light": "#1f1f1f", "dark": "#f2f2f2"]],
                ["name": "text-muted", "value": ["light": "#9a9a9a", "dark": "#8a8a8a"]],
                ["name": "primary", "value": ["light": "#2a62d1"]],
                ["name": "on-primary", "value": ["light": "#ffffff"]],
                ["name": "surface", "value": ["light": "#f4f4f4", "dark": "#1c1c1c"]],
            ],
        ],
        "type": [
            "families": ["sans": "Inter, sans-serif", "serif": "Fraunces, serif"],
            "groups": [["name": "Headings", "family": "serif", "styles": [["name": "Display", "fontSize": 48, "fontWeight": 600, "sample": "Fresh bread", "usage": "Hero"]]]],
        ],
        "spacing": ["note": "4 px grid", "tokens": [["name": "s", "value": "8px", "usage": "Gaps"], ["name": "m", "value": "16px"]]],
    ]

    func testContrastPairsMatchDesignSystemsJS() {
        XCTAssertEqual(DesignContrast.ratio("#000000", "#ffffff") ?? 0, 21, accuracy: 0.0001)
        XCTAssertEqual(DesignContrast.hex("#ABC"), "#aabbcc")
        XCTAssertEqual(DesignContrast.hex("rgba(255, 0, 16, 0.5)"), "#ff0010")
        XCTAssertEqual(DesignContrast.hex("tomato"), "")

        let detail = DesignSystemDetail(["system": ["id": "ds1", "name": "Fournil"], "tokens": tokens])
        let pairs = detail.contrast
        XCTAssertEqual(pairs.map { "\($0.theme) \($0.fg)/\($0.bg) \($0.ratio) \($0.need) \($0.ok)" }, [
            "light text/background 16.48 4.5 true", "light text/surface 14.99 4.5 true",
            "light text-muted/background 2.81 4.5 false", "light text-muted/surface 2.56 4.5 false",
            "light primary/background 5.58 3.0 true", "light on-primary/primary 5.58 4.5 true",
            "dark text/background 16.87 4.5 true", "dark text/surface 15.22 4.5 true",
            "dark text-muted/background 5.47 4.5 true", "dark text-muted/surface 4.94 4.5 true",
        ])
        XCTAssertEqual(pairs[0].ratioText, "16.48:1")
        XCTAssertEqual(pairs[4].needText, "3:1")
    }

    func testServerContrastWinsAndThemesDecode() {
        let detail = DesignSystemDetail(["system": ["id": "ds1", "name": "Fournil", "summary": ["colors": ["background": "#fbf8f3"], "fonts": ["heading": "Fraunces"]]],
                                         "tokens": tokens,
                                         "contrast": [["theme": "light", "fg": "text", "bg": "background", "fgValue": "#000000", "bgValue": "#ffffff", "ratio": 21, "need": .number(4.5), "ok": true]],
                                         "components": [["name": "Cover", "preview": true], ["name": "Button", "preview": false]]])
        XCTAssertEqual(detail.contrast.count, 1)
        XCTAssertTrue(detail.themedColors)
        XCTAssertEqual(detail.themes.map(\.id), ["light", "dark"])
        XCTAssertEqual(detail.colors.map(\.name), ["background", "text", "text-muted", "primary", "on-primary", "surface"])
        let primary = detail.colors[3]
        XCTAssertEqual(primary.value("light", themes: detail.themes), "#2a62d1")
        XCTAssertEqual(primary.value("dark", themes: detail.themes), "")
        XCTAssertEqual(detail.cover?.name, "Cover")
        XCTAssertEqual(detail.shownComponents.map(\.name), ["Button"])
        XCTAssertEqual(detail.system?.palette["background"], "#fbf8f3")
        XCTAssertEqual(detail.system?.headingFont, "Fraunces")
        XCTAssertEqual(detail.count(.colors), 6)
        XCTAssertEqual(detail.count(.components), 1)
    }

    func testTypeStylesAndTokenGroups() {
        let detail = DesignSystemDetail(["system": ["id": "ds1", "name": "Fournil"], "tokens": tokens])
        XCTAssertTrue(detail.groupedType)
        XCTAssertEqual(detail.typeStyles.map(\.name), ["Display"])
        XCTAssertEqual(detail.typeStyles.first?.extra["family"], "Fraunces, serif")
        XCTAssertEqual(detail.typeStyles.first?.extra["sample"], "Fresh bread")
        XCTAssertEqual(detail.typeStyles.first?.number("fontSize"), 48)
        XCTAssertEqual(detail.tokenList(["spacing"]).map(\.name), ["s", "m"])
        XCTAssertEqual(detail.tokenList(["spacing"]).first?.usage, "Gaps")
        XCTAssertEqual(detail.count(.spacing), 2)
        XCTAssertNil(detail.cover)
    }
}
