import XCTest
@testable import Harness

final class ServerAddressTests: XCTestCase {
    func testTypedAddressesBecomeServerRoots() {
        XCTAssertEqual(ServerAddress.parse("vertex.example.com")?.absoluteString, "https://vertex.example.com")
        XCTAssertEqual(ServerAddress.parse("  Vertex.Example.com/  ")?.absoluteString, "https://vertex.example.com")
        XCTAssertEqual(ServerAddress.parse("https://vertex.example.com/__harness/login?x=1")?.absoluteString, "https://vertex.example.com")
        XCTAssertEqual(ServerAddress.parse("vertex.example.com:8443")?.absoluteString, "https://vertex.example.com:8443")
        XCTAssertEqual(ServerAddress.parse("http://192.168.1.10:8080")?.absoluteString, "http://192.168.1.10:8080")
        XCTAssertEqual(ServerAddress.parse("http://localhost:3080")?.absoluteString, "http://localhost:3080")
    }

    func testNonAddressesAreRefused() {
        XCTAssertNil(ServerAddress.parse(""))
        XCTAssertNil(ServerAddress.parse("vertex"))
        XCTAssertNil(ServerAddress.parse("my server.com"))
        XCTAssertNil(ServerAddress.parse("ftp://vertex.example.com"))
    }

    func testOnlyAPermanentRedirectToAnotherServerIsAMove() {
        let old = URL(string: "https://old.example.com")!
        func moved(_ status: Int, _ location: String?) -> String? {
            ServerProbe.movedAddress(from: old, status: status, location: location)?.absoluteString
        }
        XCTAssertEqual(moved(308, "https://new.example.com/__harness/api/server"), "https://new.example.com")
        XCTAssertEqual(moved(301, "https://New.example.com/"), "https://new.example.com")
        // A sign-in page, the same server, an address without https, no address at all.
        XCTAssertNil(moved(302, "https://login.example.com/"))
        XCTAssertNil(moved(308, "/elsewhere"))
        XCTAssertNil(moved(308, "https://old.example.com/elsewhere"))
        XCTAssertNil(moved(308, "http://new.example.com/"))
        XCTAssertNil(moved(308, nil))
        XCTAssertNil(moved(200, "https://new.example.com/"))
    }

    func testAccountLinksAreOptional() {
        let plain = HarnessAccount(["login": "octocat", "role": "member"])
        XCTAssertNil(plain?.steelViewer)
        XCTAssertNil(plain?.sparkConsole)
        let admin = HarnessAccount(["login": "octocat", "role": "admin",
                                    "links": ["steelViewer": "https://steel.example.com/", "sparkConsole": .null]])
        XCTAssertEqual(admin?.steelViewer?.absoluteString, "https://steel.example.com/")
        XCTAssertNil(admin?.sparkConsole)
    }
}
