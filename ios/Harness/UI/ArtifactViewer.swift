import SwiftUI
import WebKit
import QuickLook

/// The artifact viewer of the iPhone, iPad and Mac, as the Claude apps': the artifact
/// rendered (a page, a document, a diagram, code), its versions, Preview / Code, Copy,
/// and Share or save. It reads the harness routes of artifacts/ (`api/artifacts/item`,
/// `/render`, `/raw`); a page runs in a WKWebView with no base URL and a private data
/// store, so it has no harness origin, cookies or API.
struct ArtifactTarget: Identifiable, Hashable {
    var id: String
    /// The version to open; nil opens the newest.
    var version: Int? = nil
    /// The artifact's type when the caller knows it (an editable kind opens full screen at once);
    /// nil: `artifactViewer` reads it first.
    var type: String? = nil
}

struct ArtifactVersion: Identifiable, Hashable {
    var id: String
    var number: Int
    var label: String
    var createdAt: Date?
    var mime: String
    var filename: String
}

struct ArtifactInfo: Equatable {
    var id: String
    var title: String
    var type: String
    var projectName: String
    var version: Int
    var versions: [ArtifactVersion]
    /// The project the artifact is in ("" for none): it can be pinned to that project's panel.
    var projectId: String = ""

    init(id: String, title: String, type: String, projectName: String, version: Int, versions: [ArtifactVersion], projectId: String = "") {
        self.id = id; self.title = title; self.type = type; self.projectName = projectName
        self.version = version; self.versions = versions; self.projectId = projectId
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        title = v["title"]?.string ?? "Untitled"
        type = v["type"]?.string ?? "file"
        projectName = v["projectName"]?.string ?? ""
        projectId = v["projectId"]?.string ?? ""
        versions = (v["versions"]?.array ?? []).compactMap { x in
            guard let vid = x["id"]?.string, let n = x["number"]?.int else { return nil }
            return ArtifactVersion(id: vid, number: n, label: x["label"]?.string ?? "", createdAt: Dates.parse(x["createdAt"]),
                                   mime: x["mime"]?.string ?? "", filename: x["filename"]?.string ?? "")
        }
        version = v["version"]?.int ?? versions.last?.number ?? 1
    }

    /// Page, Document, Image, Code, Text or File, as the cards say.
    var typeLabel: String {
        switch type {
        case "html": "Page"
        case "markdown": "Document"
        case "svg": "Image"
        case "code": "Code"
        case "text": "Text"
        default: ArtifactKinds.label(type) ?? "File"
        }
    }
}

/// What `/api/artifacts/render` answers: `html` (show `html`), `image` (also `html`), `pdf` or `binary` (open the file).
struct ArtifactRender: Equatable {
    var kind: String
    var html: String?
    var mime: String
    var filename: String
    var version: Int
}

enum Artifacts {
    static func item(_ rpc: RPCClient, id: String) async throws -> ArtifactInfo {
        #if DEBUG
        if Demo.isOn, let f = Demo.projectFiles.first(where: { $0.id == id }) ?? Demo.projectFiles.first {
            return ArtifactInfo(id: f.id, title: f.title, type: f.mime == "text/markdown" ? "markdown" : "text", projectName: f.projectName, version: 2,
                                versions: [ArtifactVersion(id: "v1", number: 1, label: "", createdAt: f.updatedAt, mime: f.mime, filename: f.filename),
                                           ArtifactVersion(id: "v2", number: 2, label: "Shorter", createdAt: f.updatedAt, mime: f.mime, filename: f.filename)])
        }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/item", query: ["id": id])
        guard let info = v["artifact"].flatMap(ArtifactInfo.init) else { throw HarnessError.badResponse("no artifact in the answer") }
        return info
    }

    static func render(_ rpc: RPCClient, id: String, version: Int) async throws -> ArtifactRender {
        #if DEBUG
        if Demo.isOn {
            let f = Demo.projectFiles.first(where: { $0.id == id }) ?? Demo.projectFiles.first
            let body = (f?.excerpt ?? "").replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            return ArtifactRender(kind: "html", html: "<!DOCTYPE html><meta name=viewport content='width=device-width'><body style='font:16px -apple-system;padding:20px'><h1 style='font-family:Georgia'>\(f?.title ?? "")</h1><pre style='white-space:pre-wrap'>\(body)</pre>",
                                  mime: f?.mime ?? "text/plain", filename: f?.filename ?? "file.txt", version: version)
        }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/render", query: ["id": id, "version": String(version)])
        return ArtifactRender(kind: v["kind"]?.string ?? "binary", html: v["html"]?.string, mime: v["mime"]?.string ?? "",
                              filename: v["filename"]?.string ?? "artifact", version: v["version"]?.int ?? version)
    }

    /// The version's file in a temporary folder (Share, Code, a PDF).
    static func file(_ rpc: RPCClient, id: String, version: Int, filename: String) async throws -> URL {
        #if DEBUG
        if Demo.isOn {
            let url = FileManager.default.temporaryDirectory.appending(path: filename.isEmpty ? "artifact.txt" : filename)
            try? Data((Demo.projectFiles.first(where: { $0.id == id })?.excerpt ?? "").utf8).write(to: url)
            return url
        }
        #endif
        return try await rpc.download("api/artifacts/raw", query: ["id": id, "version": String(version), "download": "1"],
                                      filename: filename.isEmpty ? "artifact" : filename, folder: "artifact-\(id)-\(version)", htmlIsSignIn: false)
    }
}

struct ArtifactViewer: View {
    var target: ArtifactTarget
    /// Inside a tab of a project's right panel (a pinned artifact): a slim bar, no Done.
    var embedded = false
    /// Embedded: takes it off the project's panel.
    var unpin: (() -> Void)? = nil
    /// Closes the viewer when it is not presented as a sheet (the Mac's main-area overlay); nil: dismiss.
    var onClose: (() -> Void)? = nil

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var info: ArtifactInfo?
    @State private var version: Int?
    @State private var shown: ArtifactRender?
    @State private var showCode = false
    @State private var source: String?
    @State private var error: String?
    @State private var preview: URL?
    @State private var copied = false
    @State private var sharing = false
    /// The page's connectors (ArtifactConnectors.swift), one per artifact.
    @State private var connectors: ArtifactConnectorBridge?
    @State private var shareOpen = false
    /// Whether it is pinned to its project's panel (nil: not read yet, or no project).
    @State private var pinned: Bool?

    private var number: Int? { version ?? info?.version }
    private var current: ArtifactVersion? { info?.versions.first { $0.number == number } }
    private var isText: Bool {
        let m = current?.mime ?? shown?.mime ?? ""
        return m.hasPrefix("text/") || m == "image/svg+xml" || m == "application/json" || m == "application/xml"
    }

    var body: some View {
        Group {
            if let info, ArtifactKinds.editable.contains(info.type) {
                // Docs, Slides, Sheets, Design, Data, Whiteboard: their native editor (ArtifactKinds.swift),
                // with the artifact's chat beside it (ArtifactWorkspace.swift); in a project's panel, the editor alone.
                if embedded {
                    ArtifactKinds.editor(info, embedded: true, close: closeViewer)
                } else {
                    ArtifactWorkspaceView(info: info, close: closeViewer)
                }
            } else if embedded {
                VStack(spacing: 0) {
                    embeddedBar
                    Divider()
                    content.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .background(Theme.bg)
            } else {
                NavigationStack {
                    content
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Theme.bg)
                        #if os(iOS)
                        .navigationBarTitleDisplayMode(.inline)
                        #endif
                        .toolbar { toolbar }
                }
            }
        }
        .sheet(isPresented: $shareOpen) {
            ArtifactShareView(artifactId: target.id, title: info?.title ?? "Artifact")
                #if os(macOS)
                .frame(minWidth: 420, minHeight: 380)
                #endif
        }
        .task(id: info?.projectId ?? "") { await loadPinned() }
        .task(id: target) { await loadInfo() }
        // Keyed on the metadata too: an explicit version (a chat card) is set before the metadata arrives.
        .task(id: "\(info?.id ?? "")#\(number ?? 0)") { await loadVersion() }
        .onChange(of: showCode) { _, code in if code { Task { await loadSource() } } }
        .quickLookPreview($preview)
        .onDisappear { connectors?.close() }
        .accessibilityIdentifier("artifact.viewer")
    }

    @ViewBuilder private var content: some View {
        if let error {
            ContentUnavailableView("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if let shown {
            if showCode && isText {
                ScrollView([.vertical, .horizontal]) {
                    Text(source ?? "Loading\u{2026}")
                        .font(.system(size: 12.5, design: .monospaced))
                        .foregroundStyle(Color(white: 0.88))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Space.l)
                }
                .background(Color(white: 0.09))
                .accessibilityIdentifier("artifact.source")
            } else if let html = shown.html {
                ArtifactWebView(html: html, connectors: connectors)
                    .id("\(target.id):\(shown.version)")
                    .accessibilityIdentifier("artifact.page")
                    .overlay(alignment: .top) {
                        if let connectors, let server = connectors.ask {
                            ArtifactConnectorAsk(server: server) { allow in Task { await connectors.decide(server, allow: allow) } }
                        }
                    }
            } else {
                ContentUnavailableView {
                    Label(info?.title ?? "File", systemImage: shown.kind == "pdf" ? "doc.richtext" : "doc")
                } description: {
                    Text(shown.kind == "pdf" ? "A PDF opens in the preview." : "This file cannot be shown here. Open it to save or share it.")
                } actions: {
                    Button("Open") { Task { await openFile() } }.buttonStyle(.borderedProminent)
                }
            }
        } else {
            ProgressView()
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Done") { closeViewer() }.accessibilityIdentifier("artifact.done")
        }
        ToolbarItem(placement: .principal) {
            Menu {
                if let info, info.versions.count > 1 {
                    Picker("Version", selection: Binding(get: { number ?? info.version }, set: { version = $0 })) {
                        ForEach(info.versions.reversed()) { v in
                            Text("Version \(v.number)" + (v.number == info.version ? " (latest)" : "") + (v.label.isEmpty ? "" : " \u{00b7} \(v.label)")).tag(v.number)
                        }
                    }
                }
            } label: {
                VStack(spacing: 1) {
                    Text(info?.title ?? "Artifact").font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(subtitle).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            .menuIndicator((info?.versions.count ?? 0) > 1 ? .visible : .hidden)
            .accessibilityIdentifier("artifact.versions")
        }
        ToolbarItem(placement: .primaryAction) {
            Menu {
                optionsItems
            } label: {
                if sharing { ProgressView() } else { Image(systemName: "ellipsis.circle") }
            }
            .accessibilityLabel("Artifact options")
            .accessibilityIdentifier("artifact.menu")
        }
    }

    /// A pinned artifact's own bar in the panel: the title and versions, Share, and the options.
    private var embeddedBar: some View {
        HStack(spacing: Space.s) {
            Menu {
                if let info, info.versions.count > 1 {
                    Picker("Version", selection: Binding(get: { number ?? info.version }, set: { version = $0 })) {
                        ForEach(info.versions.reversed()) { v in
                            Text("Version \(v.number)" + (v.number == info.version ? " (latest)" : "") + (v.label.isEmpty ? "" : " \u{00b7} \(v.label)")).tag(v.number)
                        }
                    }
                }
            } label: {
                VStack(alignment: .leading, spacing: 1) {
                    Text(info?.title ?? "Artifact").font(Typo.calloutStrong).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(subtitle).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
                }
            }
            .menuIndicator((info?.versions.count ?? 0) > 1 ? .visible : .hidden)
            .buttonStyle(.plain)
            Spacer(minLength: 0)
            Button("Share") { shareOpen = true }
                .font(Typo.callout)
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(info == nil)
                .accessibilityIdentifier("artifact.share.open")
            Menu { optionsItems } label: {
                if sharing { ProgressView().controlSize(.small) } else { Image(systemName: "ellipsis.circle") }
            }
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .accessibilityLabel("Artifact options")
            .accessibilityIdentifier("artifact.menu")
        }
        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
    }

    @ViewBuilder private var optionsItems: some View {
                if isText && shown?.html != nil {
                    Picker("View", selection: $showCode) {
                        Label("Preview", systemImage: "eye").tag(false)
                        Label("Code", systemImage: "chevron.left.forwardslash.chevron.right").tag(true)
                    }
                }
                if isText {
                    Button(copied ? "Copied" : "Copy", systemImage: "doc.on.doc") { Task { await copy() } }
                }
                if let connectors {
                    ForEach(connectors.granted, id: \.self) { server in
                        Button("Stop \(ArtifactConnectorBridge.label(server)) for this page", systemImage: "link.badge.plus") { Task { await connectors.stop(server) } }
                    }
                    ForEach(connectors.refused.filter { !connectors.granted.contains($0) }.sorted(), id: \.self) { server in
                        Button("Allow \(ArtifactConnectorBridge.label(server)) for this page", systemImage: "link") { Task { await connectors.decide(server, allow: true) } }
                    }
                }
                Button("Share link", systemImage: "link") { shareOpen = true }
                    .accessibilityIdentifier("artifact.shareLink")
                Button("Share or save the file", systemImage: "square.and.arrow.up") { Task { await openFile() } }
                if let unpin {
                    Button("Unpin from the project", systemImage: "pin.slash") { unpin() }
                        .accessibilityIdentifier("artifact.unpin")
                } else if let info, !info.projectId.isEmpty, let pinned {
                    Button(pinned ? "Unpin from the project" : "Pin to the project", systemImage: pinned ? "pin.slash" : "pin") { Task { await togglePin(info) } }
                        .accessibilityIdentifier("artifact.pin")
                }
    }

    private func closeViewer() {
        if let onClose { onClose() } else { dismiss() }
    }

    private var subtitle: String {
        guard let info else { return "" }
        var parts = [info.typeLabel]
        if info.versions.count > 1, let number { parts.append("Version \(number)") }
        if !info.projectName.isEmpty { parts.append(info.projectName) }
        return parts.joined(separator: " \u{00b7} ")
    }

    private func loadPinned() async {
        pinned = nil
        guard !embedded, let info, !info.projectId.isEmpty else { return }
        pinned = (try? await ArtifactPins.pins(store.rpc, projectId: info.projectId))?.contains { $0.id == info.id }
    }

    private func togglePin(_ info: ArtifactInfo) async {
        let now = !(pinned ?? false)
        do {
            let pins = try await ArtifactPins.set(store.rpc, projectId: info.projectId, id: info.id, title: info.title, pinned: now)
            pinned = pins.contains { $0.id == info.id }
            NotificationCenter.default.post(name: .artifactPinsChanged, object: info.projectId)
        } catch { store.report(error) }
    }

    private func loadInfo() async {
        error = nil; info = nil; shown = nil; source = nil; showCode = false
        version = target.version
        connectors?.close()
        let bridge = ArtifactConnectorBridge(rpc: store.rpc, artifactId: target.id)
        connectors = bridge
        do { info = try await Artifacts.item(store.rpc, id: target.id); await bridge.loadGrants() }
        catch HarnessError.remote(let code, _) where code == "http-404" { error = "This harness has no artifact viewer yet, or the artifact was deleted." }
        catch { self.error = error.localizedDescription }
    }

    private func loadVersion() async {
        guard info != nil, let number else { return }
        shown = nil; source = nil
        do { shown = try await Artifacts.render(store.rpc, id: target.id, version: number) }
        catch { self.error = error.localizedDescription; return }
        if showCode { await loadSource() }
    }

    private func loadSource() async {
        guard source == nil, let number else { return }
        do {
            let url = try await Artifacts.file(store.rpc, id: target.id, version: number, filename: current?.filename ?? "artifact.txt")
            source = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        } catch { self.error = error.localizedDescription }
    }

    private func copy() async {
        await loadSource()
        guard let source else { return }
        #if os(iOS)
        UIPasteboard.general.string = source
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(source, forType: .string)
        #endif
        copied = true
        try? await Task.sleep(for: .seconds(1.5))
        copied = false
    }

    private func openFile() async {
        guard let number else { return }
        sharing = true
        defer { sharing = false }
        do { preview = try await Artifacts.file(store.rpc, id: target.id, version: number, filename: current?.filename ?? shown?.filename ?? "artifact") }
        catch { store.report(error) }
    }
}

extension View {
    /// Presents the artifact viewer for `target` (nil: closed): a page, document or file in a sheet;
    /// an editable kind (Docs, Slides, Sheets...) full screen with its chat beside the editor, as the
    /// Claude app does (a full screen cover on the iPhone and iPad, the main content area on the Mac).
    func artifactViewer(_ target: Binding<ArtifactTarget?>) -> some View {
        modifier(ArtifactPresenter(target: target))
    }
}

/// Where `artifactViewer` shows a target: it reads the artifact's type first when the caller did not give it.
struct ArtifactPresenter: ViewModifier {
    @Binding var target: ArtifactTarget?
    @Environment(HarnessStore.self) private var store
    /// Shown in the sheet (pages, documents, files).
    @State private var page: ArtifactTarget?
    /// Shown full screen (the editable kinds).
    @State private var workspace: ArtifactTarget?

    func body(content: Content) -> some View {
        content
            .onChange(of: target) { _, now in route(now) }
            .onAppear { if target != nil && page == nil && workspace == nil { route(target) } }
            .sheet(item: $page, onDismiss: { if workspace == nil { target = nil } }) { t in
                ArtifactViewer(target: t)
                    #if os(macOS)
                    .frame(minWidth: 760, idealWidth: 960, minHeight: 560, idealHeight: 760)
                    #else
                    .presentationDragIndicator(.visible)
                    #endif
            }
            #if os(iOS)
            .fullScreenCover(item: $workspace, onDismiss: { if page == nil { target = nil } }) { t in
                ArtifactViewer(target: t)
            }
            #else
            .overlay {
                if let t = workspace {
                    ArtifactViewer(target: t, onClose: {
                        workspace = nil
                        target = nil
                    })
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.bg)
                    .transition(.opacity)
                }
            }
            #endif
    }

    @MainActor private func route(_ t: ArtifactTarget?) {
        guard let t else {
            page = nil
            workspace = nil
            return
        }
        if page == t || workspace == t { return }
        if let type = t.type {
            place(t, editable: ArtifactKinds.editable.contains(type))
            return
        }
        Task { @MainActor in
            let info: ArtifactInfo? = try? await Artifacts.item(store.rpc, id: t.id)
            guard target == t else { return }
            let editable: Bool = info.map { ArtifactKinds.editable.contains($0.type) } ?? false
            place(t, editable: editable)
        }
    }

    @MainActor private func place(_ t: ArtifactTarget, editable: Bool) {
        if editable {
            page = nil
            workspace = t
        } else {
            workspace = nil
            page = t
        }
    }
}

/// A sandboxed page: no base URL (no harness origin), a private data store, links open in the browser.
#if os(iOS)
struct ArtifactWebView: UIViewRepresentable {
    var html: String
    var connectors: ArtifactConnectorBridge?
    func makeCoordinator() -> ArtifactWebCoordinator { ArtifactWebCoordinator() }
    static func dismantleUIView(_ web: WKWebView, coordinator: ArtifactWebCoordinator) {
        web.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    func makeUIView(context: Context) -> WKWebView {
        let web = WKWebView(frame: .zero, configuration: ArtifactWebCoordinator.configuration(connectors))
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.loadHTMLString(html, baseURL: nil)
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) {}
}
#else
struct ArtifactWebView: NSViewRepresentable {
    var html: String
    var connectors: ArtifactConnectorBridge?
    func makeCoordinator() -> ArtifactWebCoordinator { ArtifactWebCoordinator() }
    static func dismantleNSView(_ web: WKWebView, coordinator: ArtifactWebCoordinator) {
        web.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    func makeNSView(context: Context) -> WKWebView {
        let web = WKWebView(frame: .zero, configuration: ArtifactWebCoordinator.configuration(connectors))
        web.navigationDelegate = context.coordinator
        web.loadHTMLString(html, baseURL: nil)
        return web
    }
    func updateNSView(_ web: WKWebView, context: Context) {}
}
#endif

final class ArtifactWebCoordinator: NSObject, WKNavigationDelegate {
    @MainActor static func configuration(_ connectors: ArtifactConnectorBridge? = nil) -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        // The page's window.claude.use('mcp') (artifacts/connectors.js) posts here.
        if let connectors {
            config.userContentController.addScriptMessageHandler(connectors, contentWorld: .page, name: ArtifactConnectorBridge.handlerName)
        }
        return config
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // The page itself (about:blank) and its frames load; a link the person follows opens in the browser.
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

/// An artifact the agent published or changed in a turn, read from the `artifact` tool's result.
struct ChatArtifact: Identifiable, Equatable {
    var id: String
    var title: String
    var type: String
    var version: Int

    /// The artifacts of a work group, newest version of each, in the order they first appeared.
    static func of(_ tools: [ToolRow]) -> [ChatArtifact] {
        var out: [ChatArtifact] = []
        for t in tools where ArtifactKinds.toolNames.contains(t.name) && !t.isError {
            guard let raw = t.result, let data = raw.data(using: .utf8), let v = try? JSONValue.parse(data),
                  let a = v["artifact"], let id = a["id"]?.string else { continue }
            let item = ChatArtifact(id: id, title: a["title"]?.string ?? "Artifact", type: a["type"]?.string ?? "file",
                                    version: a["version"]?.int ?? 1)
            if let i = out.firstIndex(where: { $0.id == id }) { out[i] = item } else { out.append(item) }
        }
        return out
    }

    var typeLabel: String { ArtifactInfo(id: id, title: title, type: type, projectName: "", version: version, versions: []).typeLabel }
    var symbol: String {
        switch type {
        case "html": "globe"
        case "markdown": "doc.text"
        case "svg": "photo"
        case "code": "chevron.left.forwardslash.chevron.right"
        default: ArtifactKinds.symbol(type) ?? "doc"
        }
    }
}

/// The card under the reply, as the Claude app shows one: tap to open the artifact.
struct ArtifactChatCard: View {
    var artifact: ChatArtifact
    @State private var viewing: ArtifactTarget?

    var body: some View {
        Button { viewing = ArtifactTarget(id: artifact.id, version: artifact.version) } label: {
            HStack(spacing: Space.m) {
                Image(systemName: artifact.symbol)
                    .font(.scaled(size: 16, weight: .medium))
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 40, height: 40)
                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(artifact.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(artifact.typeLabel + (artifact.version > 1 ? " \u{00b7} Version \(artifact.version)" : ""))
                        .font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
                Spacer(minLength: 0)
            }
            .padding(Space.s)
            .frame(maxWidth: 420, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hairline, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open \(artifact.typeLabel.lowercased()) \(artifact.title)")
        .accessibilityIdentifier("artifact.card")
        .artifactViewer($viewing)
    }
}

extension Notification.Name {
    /// A pin changed outside the panel (the viewer's Pin to the project): object is the project id.
    static let artifactPinsChanged = Notification.Name("vx.artifactPinsChanged")
}
