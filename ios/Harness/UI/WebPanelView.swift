import SwiftUI
import WebKit

/// A sidebar entry the app has no screen for: the web app, opened on that
/// panel (its sidebar button clicked for it, its sidebar hidden), full screen.
struct WebPanelView: View {
    var label: String
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @State private var opened = false
    @State private var failed = false

    var body: some View {
        VStack(spacing: 0) {
            #if !os(macOS)
            // The Mac shows the panel as a page, with its own header.
            HStack {
                // Full screen on the phone; a page in the iPad's detail area.
                IconButton(systemName: "chevron.left", label: "Back") { if let pageClose { pageClose() } else { dismiss() } }
                Spacer()
                Text(label).font(Typo.bodyStrong).lineLimit(1).accessibilityAddTraits(.isHeader)
                Spacer()
                Color.clear.frame(width: Size.iconButton, height: Size.iconButton)
            }
            .padding(.horizontal, Space.l).padding(.top, Space.xs).padding(.bottom, Space.s)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
            #endif

            ZStack {
                if Demo.isOn {
                    ContentUnavailableView(label, systemImage: "safari",
                                           description: Text("Opens this panel from the web app."))
                } else {
                    WebPanelWeb(label: label, cookieHeader: store.auth.cookieHeader, opened: $opened, failed: $failed)
                        .opacity(opened ? 1 : 0)
                    if failed {
                        ContentUnavailableView("Could not open \(label)", systemImage: "exclamationmark.triangle",
                                               description: Text("The web app did not show this panel."))
                    } else if !opened {
                        ProgressView()
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Theme.bg.ignoresSafeArea())
        .accessibilityIdentifier("webPanel")
    }
}

private struct WebPanelWeb: UIViewRepresentable {
    var label: String
    var cookieHeader: String?
    @Binding var opened: Bool
    @Binding var failed: Bool

    func makeUIView(context: Context) -> WKWebView {
        let web = WebSession.makeWebView(cookieHeader: cookieHeader)
        #if os(iOS)
        // The phone's width, so text stays readable. The Mac keeps the desktop layout.
        web.configuration.userContentController.addUserScript(WKUserScript(source: WebSidebar.viewportScript,
                                                                          injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        #endif
        Task { @MainActor in
            await WebSession.prepare(web, cookieHeader: cookieHeader)
            web.load(URLRequest(url: Config.baseURL))
            // Wait for the sidebar, click the panel's button, hide the sidebar.
            for _ in 0..<60 {
                try? await Task.sleep(for: .milliseconds(500))
                if (try? await web.evaluateJavaScript(WebSidebar.openScript(label))) as? String == "opened" {
                    try? await Task.sleep(for: .milliseconds(300))
                    _ = try? await web.evaluateJavaScript(WebSidebar.layoutScript(label))
                    // A panel that renders late (its data loading) gets the same treatment again.
                    Task { @MainActor in
                        for _ in 0..<4 {
                            try? await Task.sleep(for: .milliseconds(700))
                            _ = try? await web.evaluateJavaScript(WebSidebar.layoutScript(label))
                        }
                    }
                    opened = true
                    return
                }
            }
            failed = true
        }
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

/// A sidebar icon: the web's own SVG when there is one, else an SF Symbol.
struct NavIcon: View {
    var entry: NavEntry
    var size: CGFloat
    @Environment(\.colorScheme) private var scheme
    @State private var image: UIImage?
    /// The web icon could not be drawn: the entry's own symbol stands in.
    @State private var failed = false

    var body: some View {
        Group {
            // Only the icon's shape is used, in the drawer's ink: a web icon with a
            // hard-coded dark fill would otherwise vanish on the dark drawer.
            if let image { Image(uiImage: image).renderingMode(.template).resizable().scaledToFit().foregroundStyle(Theme.ink) }
            else if entry.svg == nil || failed { Image(systemName: entry.icon).font(.scaled(size: size)) }
            else { Color.clear }
        }
        .frame(width: size + 2, height: size + 2)
        .task(id: "\(scheme)|\(entry.svg ?? "")") {
            failed = false
            guard let svg = entry.svg else { image = nil; return }
            let hex = scheme == .dark ? "#F2F3F5" : "#0F1115"
            image = await SVGRaster.shared.image(WebSidebar.iconURL(svg, hex: hex), size: size + 2, dark: scheme == .dark)
            failed = image == nil
        }
    }
}
