import AuthenticationServices
import Observation
import SwiftUI

/// The system-sheet sign-in to an https harness, shared by the iPhone sign-in
/// screen and the Mac welcome window: ASWebAuthenticationSession on the gate's
/// `/__app/auth`, then the sealed handoff back to this app (`AppHandoff`).
@MainActor
@Observable
final class CloudSignIn {
    private(set) var signingIn = false
    var error: String?

    /// A sheet open this long went through GitHub, not a tap on Cancel.
    static let longVisit: TimeInterval = 8

    func start(webAuth: WebAuthenticationSession, auth: AuthStore, retry: Bool = false) {
        error = nil
        signingIn = true
        Task {
            defer { signingIn = false }
            // At its old address the sign-in would finish on the new one, which this app then refuses.
            await auth.followMove()
            let handoff = AppHandoff()
            let opened = Date()
            do {
                let callback = try await webAuth.authenticate(
                    using: handoff.authURL(server: Config.baseURL),
                    callbackURLScheme: AppHandoff.callbackScheme,
                    preferredBrowserSession: .shared)
                try await auth.completeHandoff(try handoff.open(callback: callback))
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
                // A first GitHub sign-in can end on GitHub's "install the app" step,
                // which returns to the web app instead of to this app, so the person
                // closes the sheet. The harness session now exists: one quiet retry
                // completes the handoff. A quick close is a real cancel.
                if !retry, Date().timeIntervalSince(opened) > Self.longVisit {
                    start(webAuth: webAuth, auth: auth, retry: true)
                } else if retry {
                    error = "Finished signing in with GitHub? Tap Sign in again."
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
