import WebKit
import XCTest
@testable import Harness

/// The web-panel layout script on a page shaped like the web app: a grid with
/// the sidebar column and the panel, the panel titled like the native header.
@MainActor
final class WebPanelLayoutTests: XCTestCase {
    func testPanelTakesTheWidthAndLosesItsDuplicateTitle() async throws {
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 430, height: 900))
        // In a window, so the page lays out as on the phone.
        let window = UIWindow(frame: web.frame)
        window.addSubview(web)
        window.isHidden = false
        defer { window.isHidden = true }
        let html = """
        <html><head><meta name=viewport content="width=640"></head><body style="margin:0">
        <div id=f style="display:grid;grid-template-columns:260px 1fr;width:100vw">
          <div id=side><nav aria-label="Global panels"><button aria-label="Red Team">R</button></nav></div>
          <div id=main style="padding:0 48px"><div id=inner style="max-width:900px;margin:0 auto;padding-left:40px">
            <h1>Red Team</h1><h2>Targets</h2><p>Body</p></div></div>
          <div id=handle data-side=sidebar style="position:absolute;top:0;bottom:0;width:8px;left:260px;cursor:col-resize;z-index:11"></div>
        </div></body></html>
        """
        web.loadHTMLString(html, baseURL: nil)
        // Until the page is in: `isLoading` can still be false before the load starts,
        // and the script then finds the blank page (no nav).
        for _ in 0..<100 {
            let ready = try? await web.evaluateJavaScript("document.readyState === 'complete' && !!document.querySelector('nav') && !!document.getElementById('inner')") as? Bool
            if ready == true { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try await Task.sleep(for: .milliseconds(200))
        _ = try await web.evaluateJavaScript(WebSidebar.viewportScript)
        let r = try await web.evaluateJavaScript(WebSidebar.layoutScript("Red Team")) as? String
        XCTAssertEqual(r, "laid-out")
        let m = try await web.evaluateJavaScript("""
        (() => { const m = document.getElementById('main').getBoundingClientRect();
          return [Math.round(m.left), Math.round(m.width), document.documentElement.clientWidth,
            getComputedStyle(document.querySelector('h1')).display, getComputedStyle(document.querySelector('h2')).display,
            getComputedStyle(document.getElementById('side')).display, getComputedStyle(document.getElementById('main')).paddingLeft,
            getComputedStyle(document.getElementById("inner")).paddingLeft, document.querySelector('meta[name=viewport]').content,
            getComputedStyle(document.getElementById('handle')).display].join('|'); })()
        """) as? String
        let parts = (m ?? "").split(separator: "|").map(String.init)
        XCTAssertEqual(parts.count, 10, m ?? "")
        XCTAssertEqual(parts[0], "0")            // no left offset
        XCTAssertEqual(parts[1], parts[2])       // full width
        XCTAssertEqual(parts[3], "none")         // duplicate title hidden
        XCTAssertEqual(parts[4], "block")        // other headings stay
        XCTAssertEqual(parts[5], "none")         // sidebar gone
        XCTAssertEqual(parts[6], "16px")         // gutter
        XCTAssertEqual(parts[7], "16px")
        XCTAssertTrue(parts[8].hasPrefix("width=device-width"))
        XCTAssertEqual(parts[9], "none")         // the sidebar's resize handle gone, not stretched over the page
    }
}
