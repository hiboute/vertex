import XCTest
@testable import Harness

/// Settings > Brand (ServerBrand): how the gate's `GET /__harness/api/brand` reads,
/// in the order Settings shows it, and what an upload is from its bytes.
final class BrandTests: XCTestCase {
    private let sample = """
    {"name":"Acme","customName":true,"defaultName":"Vertex",
     "images":{
      "font":{"label":"Font file","hint":"","accept":["font/woff2"],"max":2097152,"custom":false,"url":null,"type":null},
      "mark-dark":{"label":"Logo mark, dark mode","hint":"","accept":["image/svg+xml","image/png"],"max":1048576,"custom":false,"url":"/__harness/brand/mark-dark?v=abc","type":"image/png"},
      "mark":{"label":"Logo mark","hint":"Top of the sidebar.","accept":["image/svg+xml","image/png","image/webp"],"max":1048576,"custom":true,"url":"/__harness/brand/mark?v=abc","type":"image/png"},
      "later":{"label":"A new slot","hint":"","accept":["image/png"],"max":1,"custom":false,"url":null,"type":null}},
     "colors":{"primary":{"label":"Primary","hint":"","value":""},"accent":{"label":"Accent","hint":"","value":"#d6336c"}},
     "fonts":{"code":{"label":"Code font","hint":"","value":""},"text":{"label":"Text font","hint":"","value":"Inter"}}}
    """

    func testReadsTheBrandInSettingsOrder() throws {
        let brand = ServerBrand(try JSONValue.parse(Data(sample.utf8)))
        XCTAssertEqual(brand.name, "Acme")
        XCTAssertTrue(brand.customName)
        XCTAssertEqual(brand.slots.map(\.id), ["mark", "mark-dark", "font", "later"])
        XCTAssertEqual(brand.pictures.map(\.id), ["mark", "mark-dark", "later"])
        XCTAssertEqual(brand.fontFiles.map(\.id), ["font"])
        XCTAssertEqual(brand.colors.map(\.id), ["accent", "primary"])
        XCTAssertEqual(brand.fonts.map(\.id), ["text", "code"])
        let dark = try XCTUnwrap(brand.slot("mark-dark"))
        XCTAssertEqual(dark.lightId, "mark")
        XCTAssertEqual(dark.version, "abc")
        XCTAssertEqual(dark.picturePath, "__harness/brand/mark-dark")
        XCTAssertEqual(brand.slot("mark")?.kinds, "SVG, PNG or WebP")
        XCTAssertFalse(brand.slot("font")?.takesPhoto ?? true)
    }

    func testColorsAreHexOrEmpty() {
        XCTAssertTrue(ServerBrand.isColor(""))
        XCTAssertTrue(ServerBrand.isColor("#A1b2C3"))
        XCTAssertFalse(ServerBrand.isColor("#abc"))
        XCTAssertFalse(ServerBrand.isColor("red"))
        XCTAssertEqual(ServerBrand.rgb("#ff0080"), 0xFF0080)
    }

    func testSniffsWhatAFileIs() {
        XCTAssertEqual(ServerBrand.sniff(Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0])), ServerBrand.png)
        XCTAssertEqual(ServerBrand.sniff(Data([0xFF, 0xD8, 0xFF, 0xE0])), ServerBrand.jpeg)
        XCTAssertEqual(ServerBrand.sniff(Data("RIFF\0\0\0\0WEBPVP8 ".utf8)), ServerBrand.webp)
        XCTAssertEqual(ServerBrand.sniff(Data("wOF2xxxx".utf8)), "font/woff2")
        XCTAssertEqual(ServerBrand.sniff(Data("<?xml version=\"1.0\"?>\n<svg viewBox=\"0 0 1 1\"></svg>".utf8)), ServerBrand.svg)
        XCTAssertNil(ServerBrand.sniff(Data("hello".utf8)))
    }
}
