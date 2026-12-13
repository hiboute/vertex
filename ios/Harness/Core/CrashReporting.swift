import Foundation
import Sentry

/// Crash and error reports to Sentry, for the iPhone, iPad and Mac apps.
///
/// Off unless the build sets a DSN: the `VERTEX_SENTRY_DSN` build setting goes
/// into Info.plist as `VertexSentryDSN` (release jobs pass it; a build from
/// source has none and sends nothing). No personal data leaves the app: no IP
/// address, user name, screenshot or view hierarchy, and no performance traces.
enum CrashReporting {
    /// The DSN this build carries, or nil when it carries none.
    static func dsn(in info: [String: Any]? = Bundle.main.infoDictionary) -> String? {
        let raw = (info?["VertexSentryDSN"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // An unexpanded "$(VERTEX_SENTRY_DSN)" or anything that is not an https URL counts as none.
        guard raw.hasPrefix("https://"), URL(string: raw)?.host != nil else { return nil }
        return raw
    }

    /// Starts the SDK once, at launch. Does nothing without a DSN or under XCTest.
    static func start() {
        let env = ProcessInfo.processInfo.environment
        guard env["XCTestConfigurationFilePath"] == nil, let dsn = dsn() else { return }
        SentrySDK.start { options in
            options.dsn = dsn
            #if DEBUG
            options.environment = "debug"
            #else
            options.environment = "production"
            #endif
            options.sendDefaultPii = false
            options.tracesSampleRate = 0
            #if os(iOS)
            options.attachScreenshot = false
            options.attachViewHierarchy = false
            #endif
        }
        // A check that reports arrive: launch with VERTEX_SENTRY_TEST=1.
        if env["VERTEX_SENTRY_TEST"] == "1" {
            SentrySDK.capture(message: "Vertex Sentry test event")
            SentrySDK.flush(timeout: 5)
        }
    }
}
