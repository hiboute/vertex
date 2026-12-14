import SwiftUI
import WebKit

/// A doc's print page (GET /api/artifacts/doc/export?format=html, the page the web editor's
/// "Print or save as PDF" opens) made into a PDF here: A4 pages on the iPhone and iPad (UIKit's
/// print renderer, so the page's print styles apply), one long page on the Mac (WebKit's
/// createPDF). Rendered in an off-screen WKWebView with no base URL and a private data store.
@MainActor
final class DocPDF: NSObject, WKNavigationDelegate {
    /// A4 in points.
    static let paper = CGRect(x: 0, y: 0, width: 595.2, height: 841.8)

    private var loaded: CheckedContinuation<Void, Never>?

    static func make(html: String) async throws -> Data {
        try await DocPDF().render(html)
    }

    private func render(_ html: String) async throws -> Data {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: CGRect(origin: CGPoint(x: -20000, y: 0), size: Self.paper.size), configuration: config)
        web.navigationDelegate = self
        #if os(iOS)
        // A web view draws only inside a window: off its edge, where nobody sees it.
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        window?.addSubview(web)
        defer { web.removeFromSuperview() }
        #endif
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            loaded = c
            web.loadHTMLString(html, baseURL: nil)
            // A page that never finishes is printed as it is.
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(10))
                self.finish()
            }
        }
        try? await Task.sleep(for: .milliseconds(300))
        #if os(iOS)
        return Self.paged(web)
        #else
        return try await withCheckedThrowingContinuation { (c: CheckedContinuation<Data, Error>) in
            web.createPDF(configuration: WKPDFConfiguration()) { result in c.resume(with: result) }
        }
        #endif
    }

    #if os(iOS)
    private static func paged(_ web: WKWebView) -> Data {
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(web.viewPrintFormatter(), startingAtPageAt: 0)
        renderer.setValue(NSValue(cgRect: paper), forKey: "paperRect")
        renderer.setValue(NSValue(cgRect: paper.insetBy(dx: 42, dy: 48)), forKey: "printableRect")
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, paper, nil)
        let pages = renderer.numberOfPages
        if pages > 0 { renderer.prepare(forDrawingPages: NSRange(location: 0, length: pages)) }
        let bounds = UIGraphicsGetPDFContextBounds()
        for i in 0..<pages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: i, in: bounds)
        }
        UIGraphicsEndPDFContext()
        return data as Data
    }
    #endif

    private func finish() {
        guard let c = loaded else { return }
        loaded = nil
        c.resume()
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in self.finish() }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Task { @MainActor in self.finish() }
    }

    /// The print page loads; nothing else does.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        navigationAction.navigationType == .other ? .allow : .cancel
    }
}

/// A diagram's (or any) SVG drawn by the server, shown in a small web view that does not scroll:
/// no base URL, a private data store, as the artifact viewer.
#if os(iOS)
struct DocSVGView: UIViewRepresentable {
    var svg: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.loadHTMLString(DocDiagram.page(svg), baseURL: nil)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}
}
#else
struct DocSVGView: NSViewRepresentable {
    var svg: String

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.makeTransparent()
        web.loadHTMLString(DocDiagram.page(svg), baseURL: nil)
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {}
}
#endif
