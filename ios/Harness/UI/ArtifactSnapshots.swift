import SwiftUI
import WebKit

/// Rendered previews of artifacts for the Threads page's Artifacts row, as the Claude app's: the
/// top of the page as it shows, never its HTML source. Rendered one at a time in an off-screen
/// WKWebView (no base URL, a private data store, as the viewer), kept in memory and on disk by
/// artifact and revision.
@MainActor
final class ArtifactSnapshots: NSObject, WKNavigationDelegate {
    static let shared = ArtifactSnapshots()

    /// The width a page is laid out at before it is shrunk into a card: a laptop's, as Claude's cards.
    static let pageSize = CGSize(width: 960, height: 600)

    #if os(iOS)
    private var memory: [String: UIImage] = [:]
    #endif
    private var queue: Task<Void, Never>?
    /// The page being rendered, and what waits for its load.
    private var finished: (id: UUID, wait: CheckedContinuation<Void, Never>)?

    /// Files the viewer renders as a page (not uploads, not PDFs).
    nonisolated static func renders(_ f: ProjectFile) -> Bool {
        f.kind != "knowledge" && f.typeLabel != "PDF"
    }

    nonisolated static func key(_ f: ProjectFile) -> String {
        "\(f.id)-\(f.revision)-\(Int(f.updatedAt?.timeIntervalSince1970 ?? 0))"
    }

    private static var folder: URL {
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "artifact-snapshots")
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private static func diskURL(_ key: String) -> URL {
        folder.appending(path: key.replacingOccurrences(of: "/", with: "_") + ".jpg")
    }

    #if os(iOS)
    /// The file's preview; nil when it does not render (not an artifact, a binary, an error).
    func image(_ f: ProjectFile, store: HarnessStore) async -> UIImage? {
        let key = Self.key(f)
        if let m = memory[key] { return m }
        if let d = try? Data(contentsOf: Self.diskURL(key)), let img = UIImage(data: d) {
            memory[key] = img
            return img
        }
        // One page at a time: each takes a web view and a few hundred milliseconds.
        let previous = queue
        let job = Task<UIImage?, Never> { @MainActor in
            await previous?.value
            if let m = memory[key] { return m }
            return await render(f, store: store)
        }
        queue = Task { _ = await job.value }
        let img = await job.value
        if let img {
            memory[key] = img
            if let d = img.jpegData(compressionQuality: 0.8) { try? d.write(to: Self.diskURL(key)) }
        }
        return img
    }

    private func render(_ f: ProjectFile, store: HarnessStore) async -> UIImage? {
        guard let info = try? await Artifacts.item(store.rpc, id: f.id),
              let shown = try? await Artifacts.render(store.rpc, id: f.id, version: info.version),
              shown.kind == "html" || shown.kind == "image", let html = shown.html else { return nil }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: CGRect(origin: CGPoint(x: -20000, y: 0), size: Self.pageSize), configuration: config)
        web.isUserInteractionEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        // A web view draws only inside a window: off its edge, where nobody sees it.
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
        window?.addSubview(web)
        defer { web.removeFromSuperview() }
        let id = UUID()
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            finished = (id, c)
            web.loadHTMLString(html, baseURL: nil)
            // A page that never finishes still gets its picture.
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(6))
                self.finish(id)
            }
        }
        // Scripts draw charts and tables after the load.
        try? await Task.sleep(for: .milliseconds(700))
        let snap = WKSnapshotConfiguration()
        snap.rect = CGRect(origin: .zero, size: Self.pageSize)
        snap.snapshotWidth = 480
        return try? await web.takeSnapshot(configuration: snap)
    }

    private func finish(_ id: UUID? = nil) {
        guard let f = finished, id == nil || f.id == id else { return }
        finished = nil
        f.wait.resume()
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in self.finish() }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Task { @MainActor in self.finish() }
    }

    /// Links in a preview go nowhere.
    nonisolated func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        navigationAction.navigationType == .other ? .allow : .cancel
    }
    #endif
}
