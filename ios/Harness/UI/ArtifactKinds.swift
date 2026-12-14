import SwiftUI

/// The editable kinds of artifact, as the Claude app's "Make something new": Docs, Slides, Sheets,
/// Design, Data, Whiteboard. Each is a JSON format the server keeps (artifacts/docs.js, artifacts/kinds/),
/// edited here by a native editor of its own (<Kind>EditorView.swift), never a web view.
enum ArtifactKinds {
    /// Artifact types that open in a native editor instead of the page viewer.
    static let editable: Set<String> = ["doc", "slides", "sheet", "design", "data", "whiteboard"]
    /// Tools whose results are artifact cards in a chat (ChatArtifact.of).
    static let toolNames: Set<String> = ["artifact", "doc", "slides", "sheet", "design", "dashboard", "whiteboard"]
    /// The kinds the Artifacts page offers under "Make something new", in order.
    static let makeable: [String] = ["doc", "slides", "sheet", "design", "data", "whiteboard"]
    /// Kinds shown with a Beta badge.
    static let beta: Set<String> = ["sheet", "whiteboard"]

    static func label(_ type: String) -> String? {
        switch type {
        case "doc": "Docs"
        case "slides": "Slides"
        case "sheet": "Sheets"
        case "design": "Design"
        case "data": "Data"
        case "whiteboard": "Whiteboard"
        default: nil
        }
    }

    static func symbol(_ type: String) -> String? {
        switch type {
        case "doc": "doc.richtext"
        case "slides": "rectangle.on.rectangle"
        case "sheet": "tablecells"
        case "design": "paintbrush.pointed"
        case "data": "chart.bar.xaxis"
        case "whiteboard": "scribble.variable"
        default: nil
        }
    }

    /// The types the `artifact` tool publishes (artifacts/pages.js PLAIN_TYPES): the page viewer
    /// shows them, and their versions can be compared, restored and fixed.
    static let plain: Set<String> = ["html", "react", "markdown", "mermaid", "svg", "code", "text", "file"]

    /// The word under a plain artifact's title, as the web's TYPES: Page, Component, Document,
    /// Diagram, Image, Code, Text, File; nil for another type.
    static func plainLabel(_ type: String) -> String? {
        switch type {
        case "html": "Page"
        case "react": "Component"
        case "markdown": "Document"
        case "mermaid": "Diagram"
        case "svg": "Image"
        case "code": "Code"
        case "text": "Text"
        case "file": "File"
        default: nil
        }
    }

    /// A plain artifact's icon (the web's Icon: a window, React's atom, linked boxes...); nil for another type.
    static func plainSymbol(_ type: String) -> String? {
        switch type {
        case "html": "macwindow"
        case "react": "atom"
        case "markdown": "doc.text"
        case "mermaid": "point.3.connected.trianglepath.dotted"
        case "svg": "photo"
        case "code": "chevron.left.forwardslash.chevron.right"
        case "text": "text.alignleft"
        case "file": "doc"
        default: nil
        }
    }

    /// The plain type a version's content is, from its mime type (pages.js typeOfVersion), for lists
    /// that carry the mime type but not the artifact's type.
    static func plainType(mime: String) -> String? {
        switch mime {
        case "text/html": "html"
        case "text/jsx": "react"
        case "text/markdown": "markdown"
        case "text/vnd.mermaid": "mermaid"
        case "image/svg+xml": "svg"
        default: nil
        }
    }

    /// What a version's source downloads as, as the web's Download menu says it.
    static func sourceLabel(_ type: String) -> String {
        switch type {
        case "html": "HTML file"
        case "react": "Component source"
        case "markdown": "Markdown file"
        case "mermaid": "Mermaid source"
        case "svg": "SVG image"
        case "code": "Source file"
        case "text": "Text file"
        default: "File"
        }
    }

    /// The tile colour of a kind on the Artifacts page.
    static func tint(_ type: String) -> Color {
        switch type {
        case "doc": Color(red: 0.36, green: 0.51, blue: 0.85)
        case "slides": Color(red: 0.89, green: 0.55, blue: 0.27)
        case "sheet": Color(red: 0.30, green: 0.65, blue: 0.45)
        case "design": Color(red: 0.71, green: 0.42, blue: 0.80)
        case "data": Color(red: 0.25, green: 0.62, blue: 0.70)
        case "whiteboard": Color(red: 0.85, green: 0.42, blue: 0.47)
        default: Color.gray
        }
    }

    /// Makes a new, empty artifact of `type` (POST /api/artifacts/<type>/create); its id.
    static func create(_ rpc: RPCClient, type: String, projectId: String = "", title: String? = nil) async throws -> String {
        var body: [String: JSONValue] = ["projectId": .string(projectId)]
        if let title { body["title"] = .string(title) }
        let v = try await rpc.http("POST", "api/artifacts/\(type)/create", json: .object(body))
        guard let id = v["artifact"]?["id"]?.string ?? v["id"]?.string else { throw HarnessError.badResponse("no artifact in the answer") }
        return id
    }

    /// The native editor of an editable artifact.
    @ViewBuilder
    static func editor(_ info: ArtifactInfo, embedded: Bool, close: @escaping () -> Void) -> some View {
        switch info.type {
        case "doc": DocEditorView(artifact: info, embedded: embedded, close: close)
        case "slides": SlidesEditorView(artifact: info, embedded: embedded, close: close)
        case "sheet": SheetEditorView(artifact: info, embedded: embedded, close: close)
        case "design": DesignEditorView(artifact: info, embedded: embedded, close: close)
        case "data": DataEditorView(artifact: info, embedded: embedded, close: close)
        case "whiteboard": WhiteboardEditorView(artifact: info, embedded: embedded, close: close)
        default: EmptyView()
        }
    }
}

/// What an editor shows before it is built: the kind, and Done.
struct ArtifactKindPlaceholder: View {
    var artifact: ArtifactInfo
    var embedded: Bool
    var close: () -> Void

    var body: some View {
        NavigationStack {
            EmptyState(artifact.title, systemImage: ArtifactKinds.symbol(artifact.type) ?? "doc",
                                   description: Text("\(ArtifactKinds.label(artifact.type) ?? "This kind") cannot be edited on this device yet."))
                .toolbar {
                    if !embedded {
                        ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                    }
                }
        }
    }
}
