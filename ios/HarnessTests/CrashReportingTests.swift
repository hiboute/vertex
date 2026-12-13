import XCTest
@testable import Harness

/// Crash reports are on only when the build carries a real DSN.
final class CrashReportingTests: XCTestCase {
    func testNoDSNMeansOff() {
        XCTAssertNil(CrashReporting.dsn(in: nil))
        XCTAssertNil(CrashReporting.dsn(in: [:]))
        XCTAssertNil(CrashReporting.dsn(in: ["VertexSentryDSN": ""]))
        XCTAssertNil(CrashReporting.dsn(in: ["VertexSentryDSN": "  "]))
        // The build setting left unexpanded, or something that is not an https URL.
        XCTAssertNil(CrashReporting.dsn(in: ["VertexSentryDSN": "$(VERTEX_SENTRY_DSN)"]))
        XCTAssertNil(CrashReporting.dsn(in: ["VertexSentryDSN": "http://key@o1.ingest.sentry.io/1"]))
    }

    func testDSNIsTrimmed() {
        let dsn = "https://abc123@o1.ingest.us.sentry.io/42"
        XCTAssertEqual(CrashReporting.dsn(in: ["VertexSentryDSN": " \(dsn)\n"]), dsn)
    }
}
