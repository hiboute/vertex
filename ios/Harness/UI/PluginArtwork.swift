import SwiftUI
import WebKit

/// A plugin's artwork in the web's tile: 40 pt, rounded, light border.
/// Built-in settings cards use the web's artwork (vector assets); bundles use
/// the icon their manifest serves (`meta.icon`), else the web's default art.
struct PluginArtwork: View {
    enum Source: Equatable { case asset(String), manifest(String?) }
    var source: Source
    #if os(macOS)
    var tile: CGFloat = 50
    private let radius: CGFloat = 8
    private var surface: Color { Theme.buttonSurface }
    #else
    var tile: CGFloat = 40
    private let radius = Radius.md
    private var surface: Color { Theme.surface }
    #endif
    private var art: CGFloat { tile * 0.75 }

    @State private var rendered: UIImage?
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Group {
            switch source {
            case .asset(let name): Image(name).resizable().scaledToFit()
            case .manifest(let url):
                if let rendered { Image(uiImage: rendered).resizable().scaledToFit() }
                else if url == nil { Image("PluginArtDefault").resizable().scaledToFit() }
                else { Color.clear }
            }
        }
        .frame(width: art, height: art)
        .frame(width: tile, height: tile)
        .background(surface, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .task(id: "\(scheme)|\(String(describing: source))") {
            guard case .manifest(let url?) = source else { return }
            rendered = await SVGRaster.shared.image(url, size: art, dark: scheme == .dark) ?? UIImage(named: "PluginArtDefault")
        }
        .accessibilityHidden(true)
    }
}

/// Rasterizes manifest icons (SVG or bitmap data URLs) once each. iOS has no
/// public SVG decoder, so SVG is drawn onto a canvas in a hidden web view and
/// read back as PNG.
@MainActor
final class SVGRaster {
    static let shared = SVGRaster()
    private var cache: [String: UIImage] = [:]
    private var inFlight: [String: Task<UIImage?, Never>] = [:]
    private let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    private var ready: Task<Void, Never>?

    /// `dark` picks the icon's dark variant when its SVG has one (prefers-color-scheme).
    func image(_ dataURL: String, size: CGFloat, dark: Bool = false) async -> UIImage? {
        let key = "\(Int(size))|\(dark)|\(dataURL)"
        if let hit = cache[key] { return hit }
        if let t = inFlight[key] { return await t.value }
        let t = Task<UIImage?, Never> {
            self.web.overrideUserInterfaceStyle = dark ? .dark : .light
            return await self.render(dataURL, size: size)
        }
        inFlight[key] = t
        let img = await t.value
        inFlight[key] = nil
        if let img { cache[key] = img }
        return img
    }

    private func render(_ dataURL: String, size: CGFloat) async -> UIImage? {
        guard dataURL.hasPrefix("data:image/") else { return nil }
        if !dataURL.hasPrefix("data:image/svg") {
            guard let comma = dataURL.firstIndex(of: ","),
                  let d = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else { return nil }
            return UIImage(data: d)
        }
        if ready == nil {
            web.loadHTMLString("<html><body></body></html>", baseURL: nil)
            ready = Task { @MainActor in
                // A blank page is enough; wait until it is the current, loaded document.
                for _ in 0..<100 {
                    if (try? await web.evaluateJavaScript("document.readyState")) as? String == "complete", web.url != nil { break }
                    try? await Task.sleep(for: .milliseconds(30))
                }
            }
        }
        await ready?.value
        let scale = UIScreen.main.scale
        let px = Int((size * scale).rounded())
        let js = """
        return await new Promise(res => {
          const i = new Image();
          i.onload = () => {
            const c = document.createElement('canvas'); c.width = px; c.height = px;
            c.getContext('2d').drawImage(i, 0, 0, px, px);
            res(c.toDataURL('image/png'));
          };
          i.onerror = () => res(null);
          i.src = src;
        });
        """
        var result: String?
        for attempt in 0..<3 {
            result = try? await web.callAsyncJavaScript(js, arguments: ["src": dataURL, "px": px], contentWorld: .defaultClient) as? String
            if result != nil { break }
            try? await Task.sleep(for: .milliseconds(150 * (attempt + 1)))
        }
        guard let out = result,
              let comma = out.firstIndex(of: ","), let png = Data(base64Encoded: String(out[out.index(after: comma)...])) else { return nil }
        return UIImage(data: png, scale: scale)
    }
}
