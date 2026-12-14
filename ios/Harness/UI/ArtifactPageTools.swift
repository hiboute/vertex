import SwiftUI
import WebKit

/// What the viewer does with a plain artifact's versions besides showing them, as the web viewer
/// (artifacts/pages.js): the Code view highlighted, Changes between two versions, Restore this
/// version, Try fixing a page's error, and Download as a web page or a diagram.
enum ArtifactViewMode: String, Hashable {
    case preview, code, changes
}

/// A version's text highlighted (`GET /api/artifacts/source`): lines of tokens, each with the
/// class of its colour (k keyword, s string, c comment, n number, f function, t type, a attribute,
/// g tag; "" plain).
struct ArtifactSourceText: Equatable {
    struct Token: Equatable {
        var kind: String
        var text: String
    }

    var language: String
    var lines: [[Token]]
    var characters: Int
    /// The version is not text (an image, a PDF): nothing to show as code.
    var binary: Bool

    init(language: String = "", lines: [[Token]], characters: Int = 0, binary: Bool = false) {
        self.language = language; self.lines = lines; self.characters = characters; self.binary = binary
    }

    init(_ v: JSONValue) {
        language = v["language"]?.string ?? ""
        binary = v["binary"]?.bool ?? false
        lines = (v["lines"]?.array ?? []).map { line in
            (line.array ?? []).compactMap { t -> Token? in
                guard let pair = t.array, pair.count >= 2, let text = pair[1].string else { return nil }
                return Token(kind: pair[0].string ?? "", text: text)
            }
        }
        characters = v["characters"]?.int ?? 0
    }

    /// A text without highlighting, split as the server splits it (a final newline ends the last
    /// line): for a server without `/source`.
    static func plain(_ text: String) -> ArtifactSourceText {
        var lines = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")
        if lines.count > 1, lines.last == "" { lines.removeLast() }
        return ArtifactSourceText(lines: lines.map { $0.isEmpty ? [] : [Token(kind: "", text: $0)] }, characters: text.count)
    }

    /// The text again, without the colours (Copy).
    var text: String { lines.map { $0.map(\.text).joined() }.joined(separator: "\n") }
}

/// What changed between two versions (`GET /api/artifacts/diff`): hunks of removed, added and
/// kept lines, each numbered as in its version.
struct ArtifactTextDiff: Equatable {
    enum Op: Equatable {
        case same, added, removed
    }

    struct Line: Equatable {
        var op: Op
        var text: String
        /// The line's number in the older version (nil: added).
        var old: Int?
        /// The line's number in the newer version (nil: removed).
        var new: Int?
    }

    struct Hunk: Equatable {
        var oldStart: Int
        var newStart: Int
        var lines: [Line]
    }

    var from: Int
    var to: Int
    var added: Int
    var removed: Int
    /// The versions are not text: open each one to compare them.
    var binary: Bool
    var hunks: [Hunk]

    init(from: Int, to: Int, added: Int = 0, removed: Int = 0, binary: Bool = false, hunks: [Hunk] = []) {
        self.from = from; self.to = to; self.added = added; self.removed = removed; self.binary = binary; self.hunks = hunks
    }

    init(_ v: JSONValue) {
        from = v["from"]?.int ?? 0
        to = v["to"]?.int ?? 0
        added = v["added"]?.int ?? 0
        removed = v["removed"]?.int ?? 0
        binary = v["binary"]?.bool ?? false
        hunks = (v["hunks"]?.array ?? []).map { h -> Hunk in
            var a = h["oldStart"]?.int ?? 1
            var b = h["newStart"]?.int ?? 1
            let lines = (h["lines"]?.array ?? []).compactMap { x -> Line? in
                guard let pair = x.array, pair.count >= 2, let mark = pair[0].string else { return nil }
                let text = pair[1].string ?? ""
                switch mark {
                case "+":
                    defer { b += 1 }
                    return Line(op: .added, text: text, old: nil, new: b)
                case "-":
                    defer { a += 1 }
                    return Line(op: .removed, text: text, old: a, new: nil)
                default:
                    defer { a += 1; b += 1 }
                    return Line(op: .same, text: text, old: a, new: b)
                }
            }
            return Hunk(oldStart: h["oldStart"]?.int ?? 1, newStart: h["newStart"]?.int ?? 1, lines: lines)
        }
    }
}

/// An error a page reported (render.js PAGE_RUNTIME, through the `vxPage` script handler):
/// `kind` "load" when a script or a library did not load, "error" otherwise.
struct ArtifactPageError: Equatable {
    var message: String
    var location: String
    var kind: String

    /// The message of the page runtime (`{vxPage: 1, type: 'error', message, where, kind}`); nil for another one.
    init?(_ v: JSONValue) {
        guard v["type"]?.string == "error", let message = v["message"]?.string, !message.isEmpty else { return nil }
        self.message = String(message.prefix(2000))
        location = String((v["where"]?.string ?? "").prefix(200))
        kind = v["kind"]?.string == "load" ? "load" : "error"
    }

    init(message: String, location: String = "", kind: String = "error") {
        self.message = message; self.location = location; self.kind = kind
    }
}

/// "Try fixing": the page's error sent to the chat that made it, then the version that fixed it.
struct ArtifactFixState: Equatable {
    var message: String
    var sent: Bool
    /// The version the chat saved after the error was sent.
    var done: Int?
}

/// The page shown in the viewer: its errors (the `vxPage` script handler), and printing or
/// reading its drawing as SVG through its web view.
@MainActor @Observable
final class ArtifactPageBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "vxPage"

    /// What the page reported, at most 8, each message once.
    var errors: [ArtifactPageError] = []
    @ObservationIgnored weak var web: WKWebView?

    /// The error the bar shows: the first real error, else the first one that did not load.
    var firstError: ArtifactPageError? { errors.first { $0.kind == "error" } ?? errors.first }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let e = ArtifactPageError(JSONValue.from(any: message.body)) else { return }
        add(e)
    }

    func add(_ e: ArtifactPageError) {
        guard errors.count < 8, !errors.contains(where: { $0.message == e.message }) else { return }
        errors.append(e)
    }

    func reset() { errors = [] }

    /// The page's drawing as SVG text (a Mermaid diagram, an SVG page); nil when there is none yet.
    func svg() async -> String? {
        guard let web else { return nil }
        let js = "(function(){var s=document.querySelector('[data-vx-export] svg')||document.querySelector('body > svg');return s?new XMLSerializer().serializeToString(s):''})()"
        return await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            web.evaluateJavaScript(js) { result, _ in
                let text = result as? String ?? ""
                done.resume(returning: text.isEmpty ? nil : text)
            }
        }
    }

    /// Prints the page, where Save as PDF is one of the choices (the web's Print or save as PDF).
    func printPage(title: String) {
        guard let web else { return }
        #if os(iOS)
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = title
        info.outputType = .general
        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printFormatter = web.viewPrintFormatter()
        controller.present(animated: true, completionHandler: nil)
        #else
        let operation = web.printOperation(with: NSPrintInfo.shared)
        operation.jobTitle = title
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        // A web view's print operation draws nothing until its view has a size.
        operation.view?.frame = web.bounds
        if let window = web.window {
            operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        } else {
            _ = operation.run()
        }
        #endif
    }
}

/// The routes of artifacts/pages.js. A server without them answers 404 (`http-404`).
enum ArtifactPages {
    private static let harness = ["x-harness": "1"]

    static func source(_ rpc: RPCClient, id: String, version: Int) async throws -> ArtifactSourceText {
        #if DEBUG
        if Demo.isOn { return .plain(Demo.projectFiles.first(where: { $0.id == id })?.excerpt ?? "") }
        #endif
        return ArtifactSourceText(try await rpc.http("GET", "api/artifacts/source", query: ["id": id, "version": String(version)]))
    }

    static func diff(_ rpc: RPCClient, id: String, from: Int, to: Int) async throws -> ArtifactTextDiff {
        #if DEBUG
        if Demo.isOn {
            let text = Demo.projectFiles.first(where: { $0.id == id })?.excerpt ?? ""
            let lines = ArtifactSourceText.plain(text).lines.map { $0.map(\.text).joined() }
            let first = lines.first ?? ""
            let next = lines.count > 1 ? lines[1] : ""
            return ArtifactTextDiff(from: from, to: to, added: 2, removed: 1, hunks: [
                ArtifactTextDiff.Hunk(oldStart: 1, newStart: 1, lines: [
                    ArtifactTextDiff.Line(op: .removed, text: first + " (first draft)", old: 1, new: nil),
                    ArtifactTextDiff.Line(op: .added, text: first, old: nil, new: 1),
                    ArtifactTextDiff.Line(op: .added, text: "", old: nil, new: 2),
                    ArtifactTextDiff.Line(op: .same, text: next, old: 2, new: 3),
                ]),
            ])
        }
        #endif
        return ArtifactTextDiff(try await rpc.http("GET", "api/artifacts/diff", query: ["id": id, "from": String(from), "to": String(to)]))
    }

    /// "Restore this version": a new version with the content of `version`; the artifact as it is now.
    static func restore(_ rpc: RPCClient, id: String, version: Int) async throws -> ArtifactInfo {
        #if DEBUG
        if Demo.isOn { return try await Artifacts.item(rpc, id: id) }
        #endif
        let v = try await rpc.http("POST", "api/artifacts/restore", json: .object(["id": .string(id), "version": .number(Double(version))]), headers: harness)
        guard let info = v["artifact"].flatMap(ArtifactInfo.init) else { throw HarnessError.badResponse("no artifact in the answer") }
        return info
    }

    /// "Try fixing": the error goes to the chat that made the artifact; that chat's id when it says.
    @discardableResult
    static func fix(_ rpc: RPCClient, id: String, version: Int, error: ArtifactPageError) async throws -> String? {
        #if DEBUG
        if Demo.isOn { return nil }
        #endif
        let body: JSONValue = .object(["id": .string(id), "version": .number(Double(version)), "message": .string(error.message), "where": .string(error.location)])
        let v = try await rpc.http("POST", "api/artifacts/fix", json: body, headers: harness)
        return v["sessionId"]?.string
    }

    /// The version as a web page that runs on its own (Markdown, a component, a diagram), in a temporary folder.
    static func exportPage(_ rpc: RPCClient, id: String, version: Int, filename: String) async throws -> URL {
        let base = (filename as NSString).deletingPathExtension
        let name = (base.isEmpty ? "artifact" : base) + ".html"
        #if DEBUG
        if Demo.isOn {
            let url = FileManager.default.temporaryDirectory.appending(path: name)
            try? Data("<!DOCTYPE html><title>\(name)</title>".utf8).write(to: url)
            return url
        }
        #endif
        return try await rpc.download("api/artifacts/export", query: ["id": id, "version": String(version), "format": "html"],
                                      filename: name, folder: "artifact-\(id)-\(version)-page", htmlIsSignIn: false)
    }

    /// A diagram's SVG as a file to share or save.
    static func svgFile(_ svg: String, filename: String, id: String) throws -> URL {
        let base = (filename as NSString).deletingPathExtension
        let dir = FileManager.default.temporaryDirectory.appending(path: "artifact-\(id)-svg", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: FilePaths.safeName((base.isEmpty ? "diagram" : base) + ".svg", fallback: "diagram.svg"))
        try Data(("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + svg).utf8).write(to: url)
        return url
    }
}

/// Token colours of the Code and Changes views, light and dark, as the web's HIGHLIGHT_CSS.
enum ArtifactHighlight {
    private static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }

    static let background = pair(0xFBFBFA, 0x1B1B1D)
    static let ink = pair(0x1F2328, 0xE4E4E7)
    static let gutter = Color(hex: 0x8C959F)
    static let addedText = pair(0x1A7F37, 0x3FB950)
    static let removedText = pair(0xCF222E, 0xF85149)
    static let addedRow = Color(red: 46 / 255, green: 160 / 255, blue: 67 / 255).opacity(0.16)
    static let removedRow = Color(red: 248 / 255, green: 81 / 255, blue: 73 / 255).opacity(0.16)

    static func color(_ kind: String) -> Color? {
        switch kind {
        case "k": pair(0xCF222E, 0xFF7B72)
        case "s": pair(0x0A3069, 0xA5D6FF)
        case "c": pair(0x6E7781, 0x8B949E)
        case "n", "a": pair(0x0550AE, 0x79C0FF)
        case "f": pair(0x8250DF, 0xD2A8FF)
        case "t": pair(0x953800, 0xFFA657)
        case "g": pair(0x116329, 0x7EE787)
        default: nil
        }
    }

    /// One line of tokens, coloured (comments in italics).
    static func line(_ tokens: [ArtifactSourceText.Token]) -> AttributedString {
        var out = AttributedString()
        for t in tokens {
            var part = AttributedString(t.text)
            if let c = color(t.kind) { part.foregroundColor = c }
            if t.kind == "c" { part.inlinePresentationIntent = .emphasized }
            out += part
        }
        return out
    }
}

private extension View {
    var artifactMono: some View { font(.system(size: 12.5, design: .monospaced)) }
}

/// The Code view: the version's source highlighted, with line numbers that a selection leaves out.
struct ArtifactCodeView: View {
    var source: ArtifactSourceText?

    var body: some View {
        Group {
            if let source, source.binary {
                EmptyState("Not text", systemImage: "doc", description: Text("This version is not text. Download it to open it."))
            } else if let source {
                let lines = source.lines.map(ArtifactHighlight.line)
                let width = CGFloat(max(3, String(lines.count).count)) * 8 + 14
                ScrollView([.vertical, .horizontal]) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { k, line in
                            HStack(alignment: .firstTextBaseline, spacing: 16) {
                                Text("\(k + 1)").foregroundStyle(ArtifactHighlight.gutter)
                                    .frame(width: width, alignment: .trailing)
                                    .accessibilityHidden(true)
                                Text(line).foregroundStyle(ArtifactHighlight.ink)
                                    .textSelection(.enabled)
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                            .artifactMono
                            .frame(minHeight: 20, alignment: .leading)
                            .padding(.trailing, Space.l)
                        }
                    }
                    .padding(.vertical, Space.m)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(ArtifactHighlight.background)
        .accessibilityIdentifier("artifact.source")
    }
}

/// The Changes view: what changed since an earlier version (the one before, unless the person
/// picks another), removed and added lines with a few kept ones around each change.
struct ArtifactChangesView: View {
    var artifactId: String
    var versions: [ArtifactVersion]
    var number: Int
    @Binding var against: Int?

    @Environment(HarnessStore.self) private var store
    @State private var diff: ArtifactTextDiff?
    @State private var error: String?

    private var from: Int { against.map { $0 < number ? $0 : number - 1 } ?? number - 1 }
    private var older: [ArtifactVersion] { versions.filter { $0.number < number }.reversed() }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.s) {
                Text("Compared with").font(Typo.callout).foregroundStyle(Theme.secondary)
                Menu {
                    Picker("Compare with", selection: Binding(get: { from }, set: { against = $0 })) {
                        ForEach(older) { v in
                            Text("Version \(v.number)" + (v.label.isEmpty ? "" : " \u{00b7} \(v.label)")).tag(v.number)
                        }
                    }
                } label: {
                    let v = versions.first { $0.number == from }
                    Text("Version \(from)" + ((v?.label ?? "").isEmpty ? "" : " \u{00b7} \(v?.label ?? "")"))
                        .font(Typo.callout).lineLimit(1)
                }
                .fixedSize()
                .accessibilityIdentifier("artifact.changes.against")
                if let diff, !diff.binary {
                    Text("+\(diff.added)").font(Typo.calloutStrong).foregroundStyle(ArtifactHighlight.addedText)
                    Text("\u{2212}\(diff.removed)").font(Typo.calloutStrong).foregroundStyle(ArtifactHighlight.removedText)
                        .accessibilityIdentifier("artifact.changes.summary")
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.m).padding(.vertical, Space.s)
            Divider()
            content
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(ArtifactHighlight.background)
        .task(id: "\(artifactId)#\(from)#\(number)") { await load() }
        .accessibilityIdentifier("artifact.changes")
    }

    @ViewBuilder private var content: some View {
        if let error {
            EmptyState("Could not compare them", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if let diff {
            if diff.binary {
                EmptyState("Not text", systemImage: "doc", description: Text("These versions are not text: open each one to compare them."))
            } else if diff.hunks.isEmpty {
                EmptyState("No change", systemImage: "equal", description: Text("No change in the content between these versions."))
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.m) {
                        ForEach(Array(diff.hunks.enumerated()), id: \.offset) { _, hunk in
                            hunkView(hunk)
                        }
                    }
                    .padding(Space.m)
                }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func hunkView(_ hunk: ArtifactTextDiff.Hunk) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Line \(hunk.newStart)").artifactMono.foregroundStyle(ArtifactHighlight.gutter)
                .padding(.horizontal, Space.s).padding(.vertical, Space.xs)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.sunken.opacity(0.6))
            ForEach(Array(hunk.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    Text(line.old.map { "\($0)" } ?? "").frame(width: 36, alignment: .trailing).foregroundStyle(ArtifactHighlight.gutter)
                    Text(line.new.map { "\($0)" } ?? "").frame(width: 36, alignment: .trailing).foregroundStyle(ArtifactHighlight.gutter)
                    Text(line.op == .added ? "+" : line.op == .removed ? "\u{2212}" : " ").frame(width: 22)
                        .accessibilityLabel(line.op == .added ? "Added" : line.op == .removed ? "Removed" : "")
                    Text(line.text.isEmpty ? " " : line.text).foregroundStyle(ArtifactHighlight.ink)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.trailing, Space.s)
                }
                .artifactMono
                .padding(.vertical, 1)
                .background(line.op == .added ? ArtifactHighlight.addedRow : line.op == .removed ? ArtifactHighlight.removedRow : Color.clear)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radius.xs))
        .overlay(RoundedRectangle(cornerRadius: Radius.xs).stroke(Theme.hairline, lineWidth: 1))
    }

    private func load() async {
        diff = nil; error = nil
        guard from >= 1 else { return }
        do { diff = try await ArtifactPages.diff(store.rpc, id: artifactId, from: from, to: number) }
        catch HarnessError.remote(let code, _) where code == "http-404" { error = "This server cannot compare versions yet. Update the artifacts plugin." }
        catch { self.error = error.localizedDescription }
    }
}

/// The bar over the bottom of a page that hit an error, with Try fixing; then, once sent, what
/// the chat is doing about it.
struct ArtifactPageErrorBar: View {
    var error: ArtifactPageError?
    /// The artifact's type: "react" says component, "mermaid" diagram.
    var type: String
    /// How many errors the page reported.
    var count: Int
    var fixing: ArtifactFixState?
    var canFix: Bool
    var tryFixing: (ArtifactPageError) -> Void
    var dismissError: () -> Void
    var dismissFix: () -> Void

    var body: some View {
        if let fixing, fixing.sent {
            bar(icon: "wand.and.stars", tint: Theme.secondary, border: Theme.hairline,
                title: fixing.done.map { "Fixed in version \($0)" } ?? "Asked the chat to fix it",
                detail: fixing.done != nil ? "The viewer shows the new version." : "The chat that made it is reading the error. A fixed version shows here when it is saved.",
                action: nil, close: dismissFix)
                .accessibilityIdentifier("artifact.fixing")
        } else if let error {
            let load = error.kind == "load"
            let noun = type == "react" ? "component" : type == "mermaid" ? "diagram" : "page"
            let detail = error.message + (error.location.isEmpty ? "" : " (\(error.location))")
                + (count > 1 ? " \u{00b7} \(count - 1) more" : "") + (load ? ". It may need the network." : "")
            bar(icon: "exclamationmark.triangle", tint: load ? Theme.warnText : Theme.danger,
                border: load ? Theme.warnBorder : Theme.danger.opacity(0.4),
                title: load ? "Part of this page did not load" : "This \(noun) hit an error",
                detail: detail,
                action: !load && canFix ? AnyView(
                    Button(fixing == nil ? "Try fixing" : "Sending\u{2026}") { tryFixing(error) }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        .disabled(fixing != nil)
                        .accessibilityIdentifier("artifact.tryFixing")) : nil,
                close: dismissError)
                .accessibilityIdentifier("artifact.pageError")
        }
    }

    private func bar(icon: String, tint: Color, border: Color, title: String, detail: String, action: AnyView?, close: @escaping () -> Void) -> some View {
        HStack(spacing: Space.s) {
            Image(systemName: icon).foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Typo.calloutStrong).foregroundStyle(Theme.ink)
                Text(detail).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2)
            }
            Spacer(minLength: 0)
            if let action { action }
            Button(action: close) { Image(systemName: "xmark").font(.scaled(size: 12, weight: .semibold)) }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.secondary)
                .accessibilityLabel("Dismiss")
        }
        .padding(.vertical, Space.s).padding(.leading, Space.m).padding(.trailing, Space.s)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md))
        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(border, lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 14, y: 6)
        .padding(Space.m)
    }
}
