import SwiftUI
import UniformTypeIdentifiers
import WebKit

// Live artboards (artifacts/kinds/design.js): an artboard drawn by its own HTML and CSS, shown in
// a web view with no base URL and a private data store, as ArtifactViewer shows pages. Its tweaks
// and pictures go to the loaded page as messages, so a slider does not reload it. Play shows one
// artboard on its own and follows prototype links; Print loads GET api/artifacts/design/print.

/// One live artboard's web view. It reloads only when its HTML, the design system's CSS or the
/// mode changes; tweaks and pictures are sent to the page.
struct DesignLiveWebView: UIViewRepresentable {
    var html: String
    var systemCss: String
    var edit: Bool
    var props: [DesignProp]
    var pictures: [String: String]
    /// The person clicks, types and scrolls in it (Interact, Play); otherwise it only shows.
    var interactive: Bool
    var onMessage: (DesignLiveMessage) -> Void

    func makeCoordinator() -> DesignLiveBridge { DesignLiveBridge() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(source: DesignArtboard.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(context.coordinator, name: DesignArtboard.handlerName)
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        context.coordinator.onMessage = onMessage
        apply(web, context.coordinator)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.onMessage = onMessage
        apply(web, context.coordinator)
    }

    #if os(iOS)
    static func dismantleUIView(_ web: WKWebView, coordinator: DesignLiveBridge) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: DesignArtboard.handlerName)
    }
    #else
    static func dismantleNSView(_ web: WKWebView, coordinator: DesignLiveBridge) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: DesignArtboard.handlerName)
    }
    #endif

    private func apply(_ web: WKWebView, _ bridge: DesignLiveBridge) {
        #if os(iOS)
        web.scrollView.isScrollEnabled = interactive
        #endif
        let propsJSON = DesignArtboard.jsonScript(DesignArtboard.propsJSON(props))
        let picturesJSON = DesignArtboard.jsonScript(DesignArtboard.picturesJSON(pictures))
        if bridge.html != html || bridge.css != systemCss || bridge.edit != edit || !bridge.loaded {
            bridge.html = html
            bridge.css = systemCss
            bridge.edit = edit
            bridge.loaded = true
            bridge.props = propsJSON
            bridge.pictures = picturesJSON
            web.loadHTMLString(DesignArtboard.doc(html: html, props: props, pictures: pictures, systemCss: systemCss, edit: edit), baseURL: nil)
            return
        }
        if bridge.props != propsJSON {
            bridge.props = propsJSON
            web.evaluateJavaScript(DesignArtboard.messageScript("props", propsJSON)) { _, _ in }
        }
        if bridge.pictures != picturesJSON {
            bridge.pictures = picturesJSON
            web.evaluateJavaScript(DesignArtboard.messageScript("pictures", picturesJSON)) { _, _ in }
        }
    }
}

/// The live web view's delegate: the runtime's messages, the tweaks sent again once the page has
/// loaded, and links the person follows opened in the browser.
final class DesignLiveBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var onMessage: (DesignLiveMessage) -> Void = { _ in }
    var loaded = false
    var html = ""
    var css = ""
    var edit = false
    var props = "[]"
    var pictures = "{}"

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, let data = text.data(using: .utf8),
              let v = try? JSONValue.parse(data), let m = DesignLiveMessage(v) else { return }
        onMessage(m)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Changes made while it loaded.
        webView.evaluateJavaScript(DesignArtboard.messageScript("props", props)) { _, _ in }
        webView.evaluateJavaScript(DesignArtboard.messageScript("pictures", pictures)) { _, _ in }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.navigationType == .linkActivated, let url = action.request.url,
              ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") else {
            decisionHandler(action.navigationType == .linkActivated ? .cancel : .allow)
            return
        }
        decisionHandler(.cancel)
        #if os(iOS)
        Task { @MainActor in UIApplication.shared.open(url) }
        #else
        Task { @MainActor in NSWorkspace.shared.open(url) }
        #endif
    }
}

/// A live artboard at its own size (w by h points), as the canvas and Play show it.
struct DesignLiveArtboard: View {
    var frame: DesignFrame
    var systemCss: String
    var edit: Bool
    var interactive: Bool
    var onMessage: (DesignLiveMessage) -> Void = { _ in }

    var body: some View {
        DesignLiveWebView(html: frame.html, systemCss: systemCss, edit: edit, props: frame.tweaks, pictures: frame.pictures,
                          interactive: interactive, onMessage: onMessage)
            .allowsHitTesting(interactive)
            .accessibilityLabel(frame.name)
    }
}

// MARK: - Play

/// The artboard Play opens on.
struct DesignPlayTarget: Identifiable {
    var id: String
}

/// The widths Play shows a page at.
enum DesignPlayWidth: String, CaseIterable, Identifiable {
    case fit = "Fit", desktop = "Desktop", tablet = "Tablet", phone = "Phone"
    var id: String { rawValue }
    var points: CGFloat? {
        switch self {
        case .fit: return nil
        case .desktop: return 1280
        case .tablet: return 834
        case .phone: return 390
        }
    }
}

/// Play: one artboard on its own, as its visitors would see it. A page is shown at a desktop,
/// tablet or phone width; a fixed artboard is scaled to fit. Prototype links and the arrows go
/// from one artboard of the page to the next.
struct DesignPlayView: View {
    var pages: [DesignPage]
    var system: JSONValue?
    var start: String
    /// A drawn artboard at a scale (the editor's rendering).
    var drawn: (DesignFrame, CGFloat) -> AnyView
    var close: () -> Void

    @State private var current = ""
    @State private var width: DesignPlayWidth = .fit
    @FocusState private var focused: Bool

    private var all: [DesignFrame] { pages.flatMap { $0.frames } }
    private var frame: DesignFrame? {
        if let f = all.first(where: { $0.id == current }) { return f }
        if let f = all.first(where: { $0.id == start }) { return f }
        return all.first
    }
    /// The artboards of the shown artboard's page, for the arrows.
    private var siblings: [DesignFrame] {
        guard let f = frame else { return [] }
        return pages.first { p in p.frames.contains { $0.id == f.id } }?.frames ?? [f]
    }
    private var index: Int { frame.flatMap { f in siblings.firstIndex { $0.id == f.id } } ?? 0 }
    private var systemCss: String { DesignArtboard.systemCss(system) }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(Color.white.opacity(0.12))
            GeometryReader { g in
                if let f = frame {
                    stage(f, size: g.size)
                        .frame(width: g.size.width, height: g.size.height)
                } else {
                    Text("No artboards to play.").foregroundStyle(.secondary)
                        .frame(width: g.size.width, height: g.size.height)
                }
            }
        }
        .background(Color(white: 0.106).ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .focusable()
        .focusEffectDisabled()
        .focused($focused)
        .onKeyPress(.leftArrow) { step(-1); return .handled }
        .onKeyPress(.rightArrow) { step(1); return .handled }
        .onKeyPress(.escape) { close(); return .handled }
        .onAppear {
            if current.isEmpty { current = start }
            focused = true
        }
        .accessibilityIdentifier("design.play")
    }

    private func step(_ by: Int) {
        let list = siblings
        let i = index + by
        if list.indices.contains(i) { current = list[i].id }
    }

    private func go(_ ref: String) {
        if let to = DesignArtboard.find(ref, in: all) { current = to.id }
    }

    private var header: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Button { step(-1) } label: { Image(systemName: "chevron.left").frame(width: 28, height: 28) }
                    .disabled(index <= 0)
                    .accessibilityLabel("Previous artboard")
                Text(frame?.name ?? "").font(.headline).lineLimit(1)
                    .accessibilityIdentifier("design.play.name")
                Text("\(index + 1) of \(siblings.count)").font(.caption).foregroundStyle(.secondary).monospacedDigit()
                Button { step(1) } label: { Image(systemName: "chevron.right").frame(width: 28, height: 28) }
                    .disabled(index >= siblings.count - 1)
                    .accessibilityLabel("Next artboard")
                Spacer(minLength: 8)
                Button("Close") { close() }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("design.play.close")
            }
            if let f = frame, f.isLive && f.responsive {
                Picker("Width", selection: $width) {
                    ForEach(DesignPlayWidth.allCases) { w in Text(w.rawValue).tag(w) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(maxWidth: 360)
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(Color.white)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private func stage(_ f: DesignFrame, size: CGSize) -> some View {
        let pad: CGFloat = size.width < 500 ? 12 : 32
        let room = CGSize(width: max(40, size.width - pad * 2), height: max(40, size.height - pad * 2))
        if f.isLive && f.responsive {
            let w = min(width.points ?? room.width, room.width)
            DesignLiveArtboard(frame: f, systemCss: systemCss, edit: false, interactive: true, onMessage: message)
                .id(f.id)
                .frame(width: w, height: room.height)
                .background(Color.white)
                .shadow(color: .black.opacity(0.45), radius: 20, y: 10)
        } else {
            let sc = min(1, room.width / CGFloat(f.w), room.height / CGFloat(f.h))
            Group {
                if f.isLive {
                    DesignLiveArtboard(frame: f, systemCss: systemCss, edit: false, interactive: true, onMessage: message)
                        .id(f.id)
                        .frame(width: CGFloat(f.w), height: CGFloat(f.h))
                        .scaleEffect(sc, anchor: .topLeading)
                        .frame(width: CGFloat(f.w) * sc, height: CGFloat(f.h) * sc, alignment: .topLeading)
                } else {
                    drawn(f, sc)
                        .frame(width: CGFloat(f.w) * sc, height: CGFloat(f.h) * sc, alignment: .topLeading)
                        .allowsHitTesting(false)
                }
            }
            .background(Color.white)
            .clipped()
            .shadow(color: .black.opacity(0.45), radius: 20, y: 10)
        }
    }

    private func message(_ m: DesignLiveMessage) {
        if case .go(let ref) = m { go(ref) }
    }
}

// MARK: - Code

/// A live artboard's code being read or edited.
struct DesignCodeTarget: Identifiable {
    var id: String
    var name: String
    var html: String
}

/// Edit code: the artboard's HTML in a text editor; Save sends it as set_html.
struct DesignCodeSheet: View {
    var target: DesignCodeTarget
    var readOnly: Bool
    var save: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""

    var body: some View {
        NavigationStack {
            TextEditor(text: $text)
                .font(.system(size: 13, design: .monospaced))
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .disabled(readOnly)
                .padding(8)
                .navigationTitle(target.name + " \u{00b7} HTML")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(readOnly ? "Close" : "Cancel") { dismiss() } }
                    if !readOnly {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Save") { save(text); dismiss() }
                                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                .accessibilityIdentifier("design.code.save")
                        }
                    }
                }
        }
        .onAppear { text = target.html }
        #if os(macOS)
        .frame(minWidth: 640, minHeight: 520)
        #endif
    }
}

/// A live artboard as an HTML file to share or save (Export HTML).
struct DesignHTMLExport: Transferable {
    var html: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .html) { item in Data(item.html.utf8) }
            .suggestedFileName("Artboard.html")
    }
}

// MARK: - Print

/// What to print: a page's artboards, or one artboard.
struct DesignPrintTarget: Identifiable {
    var title: String
    var query: [String: String]
    var id: String { query.keys.sorted().map { $0 + "=" + (query[$0] ?? "") }.joined(separator: "&") }
}

/// Print or save as PDF: GET api/artifacts/design/print (one sheet per artboard, each its own
/// size) shown in a web view, then the system's print panel, which also saves a PDF.
struct DesignPrintSheet: View {
    var target: DesignPrintTarget

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var html: String?
    @State private var error: String?
    @State private var printer = DesignPrinter()

    var body: some View {
        NavigationStack {
            Group {
                if let html {
                    DesignPrintWebView(html: html, printer: printer)
                } else if let error {
                    EmptyState("Could not make the PDF", systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle(target.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { printer.run(title: target.title) } label: { Label("Print or save as PDF", systemImage: "printer") }
                        .disabled(html == nil)
                        .accessibilityIdentifier("design.print.run")
                }
            }
        }
        .task {
            do {
                let url = try await store.rpc.download("api/artifacts/design/print", query: target.query, filename: "print.html",
                                                       folder: "design-print", htmlIsSignIn: false)
                html = try String(contentsOf: url, encoding: .utf8)
            } catch {
                self.error = error.localizedDescription
            }
        }
        #if os(macOS)
        .frame(minWidth: 720, minHeight: 560)
        #endif
    }
}

/// Runs the print panel for the print page's web view.
final class DesignPrinter {
    weak var web: WKWebView?

    @MainActor func run(title: String) {
        guard let web else { return }
        #if os(iOS)
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = title
        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printFormatter = web.viewPrintFormatter()
        controller.present(animated: true, completionHandler: nil)
        #else
        guard let window = web.window else { return }
        let info = NSPrintInfo()
        info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
        let operation = web.printOperation(with: info)
        operation.jobTitle = title
        operation.view?.frame = web.bounds
        operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        #endif
    }
}

/// The print page, without its own button bar (the sheet's toolbar prints).
struct DesignPrintWebView: UIViewRepresentable {
    var html: String
    var printer: DesignPrinter

    static let hideBar = "var s=document.createElement('style');s.textContent='.bar{display:none!important}';(document.head||document.documentElement).appendChild(s);"

    func makeCoordinator() -> ArtifactWebCoordinator { ArtifactWebCoordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = ArtifactWebCoordinator.configuration()
        config.userContentController.addUserScript(WKUserScript(source: Self.hideBar, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        printer.web = web
        web.loadHTMLString(html, baseURL: nil)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        printer.web = web
    }
}
