import SwiftUI
import WebKit
import QuickLook

/// The artifact viewer of the iPhone, iPad and Mac, as the Claude apps' and the web's: the
/// artifact rendered (a page, a React component, a document, a Mermaid diagram, code), its
/// versions (previous and next, Restore this version), Preview / Code / Changes, a page's
/// errors with Try fixing, Copy, Download (the source, a web page, SVG, PDF) and Share. It
/// reads the harness routes of artifacts/ (`api/artifacts/item`, `/render`, `/raw`, and
/// pages.js's `/source`, `/diff`, `/restore`, `/fix`, `/export`); a page runs in a WKWebView
/// with no base URL and a private data store, so it has no harness origin, cookies or API.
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

    /// Page, Component, Document, Diagram, Image, Code, Text or File, as the cards say.
    var typeLabel: String { ArtifactKinds.plainLabel(type) ?? ArtifactKinds.label(type) ?? "File" }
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
        // The demo doc (DocEditorModel keeps it on the device): `-HarnessDemoArtifact demo-doc`.
        if Demo.isOn, id == "demo-doc" {
            return ArtifactInfo(id: id, title: "Weekly notes", type: "doc", projectName: "Vertex", version: 1, versions: [])
        }
        if Demo.isOn, let f = Demo.projectFiles.first(where: { $0.id == id }) ?? Demo.projectFiles.first {
            return ArtifactInfo(id: f.id, title: f.title, type: ArtifactKinds.plainType(mime: f.mime) ?? (f.category == .code ? "code" : "text"), projectName: f.projectName, version: 2,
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
            if let f, let page = demoPage(f) {
                return ArtifactRender(kind: "html", html: page, mime: f.mime, filename: f.filename, version: version)
            }
            let body = (f?.excerpt ?? "").replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            return ArtifactRender(kind: "html", html: "<!DOCTYPE html><meta name=viewport content='width=device-width'><body style='font:16px -apple-system;padding:20px'><h1 style='font-family:Georgia'>\(f?.title ?? "")</h1><pre style='white-space:pre-wrap'>\(body)</pre>",
                                  mime: f?.mime ?? "text/plain", filename: f?.filename ?? "file.txt", version: version)
        }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/render", query: ["id": id, "version": String(version)])
        return ArtifactRender(kind: v["kind"]?.string ?? "binary", html: v["html"]?.string, mime: v["mime"]?.string ?? "",
                              filename: v["filename"]?.string ?? "artifact", version: v["version"]?.int ?? version)
    }

    #if DEBUG
    /// Demo pages of a React component and a Mermaid diagram, drawn without the network as the
    /// server's pages look (the diagram inside `data-vx-export`, so Download as SVG finds it).
    private static func demoPage(_ f: ProjectFile) -> String? {
        let head = "<!DOCTYPE html><html><head><meta name=viewport content='width=device-width,initial-scale=1'><style>:root{color-scheme:light dark}body{margin:0;padding:28px;font:15px -apple-system,sans-serif;background:light-dark(#fff,#1e1e1e);color:light-dark(#1f1f1f,#e6e6e6)}</style></head><body>"
        switch f.mime {
        case "text/jsx":
            return head + "<div style='max-width:360px;margin:auto;border:1px solid light-dark(#e4e4e7,#3a3a3a);border-radius:14px;padding:20px'><div style='font-size:13px;opacity:.6'>This month</div><div style='font-size:34px;font-weight:700;margin:6px 0 14px'>1,200</div><div style='height:8px;border-radius:4px;background:light-dark(#f1f1f1,#333)'><div style='width:62%;height:8px;border-radius:4px;background:#4176e6'></div></div><button style='margin-top:18px;padding:8px 14px;border-radius:8px;border:0;background:#18181b;color:#fff;font:inherit'>Add expense</button></div></body></html>"
        case "text/vnd.mermaid":
            let box = { (x: Int, y: Int, t: String) in "<rect x='\(x)' y='\(y)' width='120' height='44' rx='8' fill='#ECECFF' stroke='#9370DB'/><text x='\(x + 60)' y='\(y + 27)' text-anchor='middle' font-size='14' fill='#333'>\(t)</text>" }
            let svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 520 120' width='520'>" + box(10, 38, "Branch") + box(200, 38, "Checks pass?") + box(390, 38, "Merge")
                + "<path d='M130 60H200M320 60H390' stroke='#333' stroke-width='1.5' fill='none'/></svg>"
            return head + "<figure class='vx-mermaid' style='margin:0'><div class='vx-fig' data-vx-export style='display:flex;justify-content:center'>" + svg + "</div></figure></body></html>"
        default:
            return nil
        }
    }
    #endif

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
    /// Preview, Code (highlighted) or Changes (against an earlier version), as the web viewer.
    @State private var mode: ArtifactViewMode = .preview
    /// The version's text, for Copy.
    @State private var source: String?
    /// The version's text highlighted, for Code.
    @State private var code: ArtifactSourceText?
    /// The earlier version Changes compares with (nil: the one before).
    @State private var against: Int?
    @State private var error: String?
    @State private var preview: URL?
    @State private var copied = false
    @State private var sharing = false
    /// The page's connectors (ArtifactConnectors.swift), one per artifact.
    @State private var connectors: ArtifactConnectorBridge?
    /// The page's errors, its printing and its drawing (ArtifactPageTools.swift).
    @State private var page = ArtifactPageBridge()
    /// Try fixing sent, and the version that fixed it.
    @State private var fixing: ArtifactFixState?
    /// A short confirmation over the page ("Restored version 2 as version 4").
    @State private var notice: String?
    @State private var shareOpen = false
    /// Whether it is pinned to its project's panel (nil: not read yet, or no project).
    @State private var pinned: Bool?
    /// The page's comments sheet (ArtifactCommentsView.swift).
    @State private var commenting = false

    private var number: Int? { version ?? info?.version }
    private var current: ArtifactVersion? { info?.versions.first { $0.number == number } }
    private var isText: Bool {
        let m = current?.mime ?? shown?.mime ?? ""
        return m.hasPrefix("text/") || m == "image/svg+xml" || m == "application/json" || m == "application/xml"
    }
    /// A type of the `artifact` tool: its versions restore and its errors take Try fixing.
    private var isPlain: Bool { info.map { ArtifactKinds.plain.contains($0.type) } ?? false }
    /// Code and text are their source: the preview shows it highlighted, so no Code view (File | Changes).
    private var sourceIsPage: Bool { info?.type == "code" || info?.type == "text" }
    private var many: Bool { (info?.versions.count ?? 0) > 1 }
    private var latest: Bool { number == nil || number == info?.version }
    private var framed: Bool { shown?.html != nil }
    /// Whether the bar under the title shows: versions to step through, or views to switch between.
    private var hasSubBar: Bool {
        many || (isText && framed && !sourceIsPage) || (sourceIsPage && (number ?? 0) > 1)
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
                    viewerBody
                }
                .background(Theme.bg)
            } else {
                NavigationStack {
                    viewerBody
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
        #if os(iOS)
        .sheet(isPresented: $commenting) {
            ArtifactCommentsSheet(artifactId: target.id, title: info?.title ?? "Artifact", version: number).dsSheet()
        }
        // Screenshots: the page's comments open (`-HarnessDemoArtifact f4 -HarnessDemoComments YES`).
        .onChange(of: info?.id) { _, id in
            if Demo.isOn, id != nil, UserDefaults.standard.bool(forKey: "HarnessDemoComments"),
               let t = info?.type, ArtifactComments.types.contains(t) { commenting = true }
        }
        #endif
        .task(id: info?.projectId ?? "") { await loadPinned() }
        .task(id: target) { await loadInfo() }
        // Keyed on the metadata too: an explicit version (a chat card) is set before the metadata arrives.
        .task(id: "\(info?.id ?? "")#\(number ?? 0)") { await loadVersion() }
        // A new version made while the viewer is open (the agent's update, a fix) shows up.
        .task(id: "\(info?.id ?? "")#\(info?.version ?? 0)#\(fixing?.sent == true && fixing?.done == nil)") { await followNewVersions() }
        .onChange(of: mode) { _, now in if now == .code { Task { await loadCode() } } }
        .quickLookPreview($preview)
        .onDisappear { connectors?.close() }
        .accessibilityIdentifier("artifact.viewer")
    }

    /// The page and what goes around it: the version and view bar, the older-version bar, the notice.
    private var viewerBody: some View {
        VStack(spacing: 0) {
            if info != nil, hasSubBar {
                subBar
                Divider()
            }
            if let info, many, !latest, let number {
                olderBar(info, number: number)
                Divider()
            }
            if let notice {
                HStack {
                    Text(notice).font(Typo.callout).foregroundStyle(Theme.ink)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                .background(Theme.successTint)
                .accessibilityIdentifier("artifact.notice")
                Divider()
            }
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder private var content: some View {
        if let error {
            EmptyState("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if let shown {
            if mode == .code && isText && !sourceIsPage {
                ArtifactCodeView(source: code)
            } else if mode == .changes, let info, let number, number > 1 {
                ArtifactChangesView(artifactId: info.id, versions: info.versions, number: number, against: $against)
            } else if let html = shown.html {
                ArtifactWebView(html: html, connectors: connectors, page: page)
                    .id("\(target.id):\(shown.version)")
                    .accessibilityIdentifier("artifact.page")
                    .overlay(alignment: .top) {
                        if let connectors, let server = connectors.ask {
                            ArtifactConnectorAsk(server: server) { allow in Task { await connectors.decide(server, allow: allow) } }
                        }
                    }
                    .overlay(alignment: .bottom) {
                        ArtifactPageErrorBar(error: page.firstError, type: info?.type ?? "", count: page.errors.count, fixing: fixing,
                                             canFix: isPlain, tryFixing: { e in Task { await tryFixing(e) } },
                                             dismissError: { page.reset() }, dismissFix: { fixing = nil })
                    }
            } else {
                EmptyState {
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

    /// Previous and next version around the version menu, and Preview | Code | Changes (File | Changes
    /// for code and text), as the web viewer's second row.
    private var subBar: some View {
        HStack(spacing: Space.s) {
            if let info, many, let number {
                Button { version = number - 1 } label: { Image(systemName: "chevron.left") }
                    .disabled(number <= 1)
                    .accessibilityLabel("Previous version")
                    .accessibilityIdentifier("artifact.previousVersion")
                versionMenu(info) {
                    Text("Version \(number)" + (number == info.version ? " (latest)" : "")).font(Typo.callout).lineLimit(1)
                }
                .fixedSize()
                Button { version = number + 1 } label: { Image(systemName: "chevron.right") }
                    .disabled(number >= info.version)
                    .accessibilityLabel("Next version")
                    .accessibilityIdentifier("artifact.nextVersion")
            }
            Spacer(minLength: 0)
            if isText && framed && !sourceIsPage {
                Picker("View", selection: $mode) {
                    Text("Preview").tag(ArtifactViewMode.preview)
                    Text("Code").tag(ArtifactViewMode.code)
                    if (number ?? 0) > 1 { Text("Changes").tag(ArtifactViewMode.changes) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("artifact.mode")
            } else if sourceIsPage && (number ?? 0) > 1 {
                Picker("View", selection: $mode) {
                    Text("File").tag(ArtifactViewMode.preview)
                    Text("Changes").tag(ArtifactViewMode.changes)
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("artifact.mode")
            }
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
    }

    /// An older version is open: which one, Restore this version, and Back to latest.
    private func olderBar(_ info: ArtifactInfo, number: Int) -> some View {
        HStack(spacing: Space.s) {
            Text(olderText(info, number: number))
                .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2)
            Spacer(minLength: 0)
            if isPlain {
                Button("Restore this version") { Task { await restore(number) } }
                    .accessibilityIdentifier("artifact.restore")
            }
            Button("Back to latest") { version = nil; mode = .preview }
                .accessibilityIdentifier("artifact.latest")
        }
        .font(Typo.callout)
        .buttonStyle(.bordered)
        .controlSize(.small)
        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
        .background(Theme.sunken.opacity(0.6))
        .accessibilityIdentifier("artifact.older")
    }

    private func olderText(_ info: ArtifactInfo, number: Int) -> String {
        var parts = ["Version \(number) of \(info.version)"]
        if let c = current {
            if !c.label.isEmpty { parts.append(c.label) }
            let when = Ago.text(c.createdAt)
            if !when.isEmpty { parts.append(when) }
        }
        return parts.joined(separator: " \u{00b7} ")
    }

    private func versionMenu<L: View>(_ info: ArtifactInfo, @ViewBuilder label: () -> L) -> some View {
        let shown = label()
        return Menu {
            Picker("Version", selection: Binding(get: { number ?? info.version }, set: { version = $0 })) {
                ForEach(info.versions.reversed()) { v in
                    Text("Version \(v.number)" + (v.number == info.version ? " (latest)" : "") + (v.label.isEmpty ? "" : " \u{00b7} \(v.label)")).tag(v.number)
                }
            }
        } label: {
            shown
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
                downloadItems
            } label: {
                Image(systemName: "arrow.down.circle")
            }
            .disabled(info == nil || shown == nil)
            .accessibilityLabel("Download")
            .accessibilityIdentifier("artifact.download")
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

    /// The web viewer's Download menu: the source, a web page for Markdown, components and
    /// diagrams, the diagram as SVG, and PDF through printing.
    @ViewBuilder private var downloadItems: some View {
        if let info {
            Button(sourceDownloadLabel(info), systemImage: "doc") { Task { await openFile() } }
                .accessibilityIdentifier("artifact.download.source")
            if ["markdown", "react", "mermaid"].contains(info.type) {
                Button(info.type == "react" ? "Web page (.html), runs on its own" : "Web page (.html)", systemImage: "globe") { Task { await exportPage() } }
                    .accessibilityIdentifier("artifact.download.html")
            }
            if info.type == "mermaid" {
                Button("Diagram (.svg)", systemImage: "point.3.connected.trianglepath.dotted") { Task { await downloadSvg() } }
                    .disabled(mode != .preview)
                    .accessibilityIdentifier("artifact.download.svg")
            }
            if shown?.kind == "html" && mode == .preview {
                Button("PDF (print, then save as PDF)", systemImage: "printer") { page.printPage(title: info.title) }
                    .accessibilityIdentifier("artifact.download.pdf")
            }
        }
    }

    private func sourceDownloadLabel(_ info: ArtifactInfo) -> String {
        let filename = current?.filename ?? ""
        let ext = (filename as NSString).pathExtension
        let label = ArtifactKinds.plain.contains(info.type) ? ArtifactKinds.sourceLabel(info.type) : "File"
        return ext.isEmpty ? label : "\(label) (.\(ext))"
    }

    @ViewBuilder private var optionsItems: some View {
                if isText {
                    Button(copied ? "Copied" : "Copy", systemImage: "doc.on.doc") { Task { await copy() } }
                }
                if embedded, info != nil, shown != nil {
                    Menu("Download") { downloadItems }
                }
                if framed && mode == .preview && shown?.kind == "html" {
                    Button("Print or save as PDF", systemImage: "printer") { page.printPage(title: info?.title ?? "Artifact") }
                        .accessibilityIdentifier("artifact.print")
                }
                if let connectors {
                    ForEach(connectors.granted, id: \.self) { server in
                        Button("Stop \(ArtifactConnectorBridge.label(server)) for this page", systemImage: "link.badge.plus") { Task { await connectors.stop(server) } }
                    }
                    ForEach(connectors.refused.filter { !connectors.granted.contains($0) }.sorted(), id: \.self) { server in
                        Button("Allow \(ArtifactConnectorBridge.label(server)) for this page", systemImage: "link") { Task { await connectors.decide(server, allow: true) } }
                    }
                }
                #if os(iOS)
                if let info, ArtifactComments.types.contains(info.type) {
                    Button("Comments", systemImage: "text.bubble") { commenting = true }
                        .accessibilityIdentifier("artifact.comments")
                }
                #endif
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
        error = nil; info = nil; shown = nil; source = nil; code = nil; mode = .preview; against = nil; fixing = nil; notice = nil
        version = target.version
        connectors?.close()
        let bridge = ArtifactConnectorBridge(rpc: store.rpc, artifactId: target.id)
        connectors = bridge
        do { info = try await Artifacts.item(store.rpc, id: target.id); await bridge.loadGrants() }
        catch HarnessError.remote(let code, _) where code == "http-404" { error = "This server has no artifact viewer yet, or the artifact was deleted." }
        catch { self.error = error.localizedDescription }
    }

    private func loadVersion() async {
        guard info != nil, let number else { return }
        shown = nil; source = nil; code = nil
        page.reset()
        if mode == .changes && number < 2 { mode = .preview }
        do { shown = try await Artifacts.render(store.rpc, id: target.id, version: number) }
        catch { self.error = error.localizedDescription; return }
        if mode == .code { await loadCode() }
    }

    /// Reads the artifact again every few seconds (two while a fix is awaited) and follows a new
    /// version when the newest one was open, as the web viewer does.
    private func followNewVersions() async {
        guard let seen = info, isPlain else { return }
        let waitingForFix = fixing?.sent == true && fixing?.done == nil
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(waitingForFix ? 2 : 5))
            if Task.isCancelled { return }
            guard let now = try? await Artifacts.item(store.rpc, id: seen.id), now.version != seen.version else { continue }
            let wasLatest = version == nil || version == seen.version
            info = now
            if wasLatest { version = nil }
            if fixing?.sent == true { fixing?.done = now.version }
            return
        }
    }

    private func loadSource() async {
        guard source == nil, let number else { return }
        do {
            let url = try await Artifacts.file(store.rpc, id: target.id, version: number, filename: current?.filename ?? "artifact.txt")
            source = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        } catch { self.error = error.localizedDescription }
    }

    /// The Code view's text, highlighted by the server; plain from the file when the server has no `/source`.
    private func loadCode() async {
        guard code == nil, let number else { return }
        do { code = try await ArtifactPages.source(store.rpc, id: target.id, version: number) }
        catch HarnessError.remote(let c, _) where c == "http-404" {
            await loadSource()
            code = .plain(source ?? "")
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

    /// Download as a web page that runs on its own (Markdown, a component, a diagram).
    private func exportPage() async {
        guard let number else { return }
        sharing = true
        defer { sharing = false }
        do { preview = try await ArtifactPages.exportPage(store.rpc, id: target.id, version: number, filename: current?.filename ?? "artifact") }
        catch HarnessError.remote(let c, _) where c == "http-404" { store.report(HarnessError.remote(code: c, message: "This server cannot export a web page yet. Update the artifacts plugin.")) }
        catch { store.report(error) }
    }

    /// Download the drawn diagram as SVG.
    private func downloadSvg() async {
        guard let svg = await page.svg() else {
            store.report(HarnessError.remote(code: "artifact-svg", message: "The diagram is not drawn yet, so there is no SVG to save."))
            return
        }
        do { preview = try ArtifactPages.svgFile(svg, filename: current?.filename ?? "diagram", id: target.id) }
        catch { store.report(error) }
    }

    /// Restore this version: a new version with its content; the viewer shows it.
    private func restore(_ n: Int) async {
        do {
            let now = try await ArtifactPages.restore(store.rpc, id: target.id, version: n)
            info = now
            version = nil
            mode = .preview
            flash("Restored version \(n) as version \(now.version)")
        } catch HarnessError.remote(let c, _) where c == "http-404" {
            store.report(HarnessError.remote(code: c, message: "This server cannot restore a version yet. Update the artifacts plugin."))
        } catch { store.report(error) }
    }

    /// Try fixing: the page's error goes to the chat that made it; the viewer follows the fixed version.
    private func tryFixing(_ e: ArtifactPageError) async {
        guard let number else { return }
        fixing = ArtifactFixState(message: e.message, sent: false)
        do {
            try await ArtifactPages.fix(store.rpc, id: target.id, version: number, error: e)
            fixing = ArtifactFixState(message: e.message, sent: true)
            page.reset()
        } catch {
            fixing = nil
            store.report(error)
        }
    }

    private func flash(_ text: String) {
        notice = text
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            if notice == text { notice = nil }
        }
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
                ArtifactViewer(target: t).themeGlowOverCover()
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
    /// The viewer's page bridge: the page's errors, printing and its SVG (ArtifactPageTools.swift).
    var page: ArtifactPageBridge? = nil
    func makeCoordinator() -> ArtifactWebCoordinator { ArtifactWebCoordinator() }
    static func dismantleUIView(_ web: WKWebView, coordinator: ArtifactWebCoordinator) {
        web.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    func makeUIView(context: Context) -> WKWebView {
        let web = WKWebView(frame: .zero, configuration: ArtifactWebCoordinator.configuration(connectors, page: page))
        page?.web = web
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
    /// The viewer's page bridge: the page's errors, printing and its SVG (ArtifactPageTools.swift).
    var page: ArtifactPageBridge? = nil
    func makeCoordinator() -> ArtifactWebCoordinator { ArtifactWebCoordinator() }
    static func dismantleNSView(_ web: WKWebView, coordinator: ArtifactWebCoordinator) {
        web.configuration.userContentController.removeAllScriptMessageHandlers()
    }
    func makeNSView(context: Context) -> WKWebView {
        let web = WKWebView(frame: .zero, configuration: ArtifactWebCoordinator.configuration(connectors, page: page))
        page?.web = web
        web.navigationDelegate = context.coordinator
        web.loadHTMLString(html, baseURL: nil)
        return web
    }
    func updateNSView(_ web: WKWebView, context: Context) {}
}
#endif

final class ArtifactWebCoordinator: NSObject, WKNavigationDelegate {
    @MainActor static func configuration(_ connectors: ArtifactConnectorBridge? = nil, page: ArtifactPageBridge? = nil) -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        // The page's window.claude.use('mcp') (artifacts/connectors.js) posts here.
        if let connectors {
            config.userContentController.addScriptMessageHandler(connectors, contentWorld: .page, name: ArtifactConnectorBridge.handlerName)
        }
        // The page's runtime (render.js PAGE_RUNTIME) reports its errors here.
        if let page {
            config.userContentController.add(page, contentWorld: .page, name: ArtifactPageBridge.handlerName)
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
    var symbol: String { ArtifactKinds.plainSymbol(type) ?? ArtifactKinds.symbol(type) ?? "doc" }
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
