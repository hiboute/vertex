import SwiftUI

/// Opens a workspace file from anywhere in the chat (tool rows, the changes list).
struct OpenFileAction {
    var open: (String) -> Void
    func callAsFunction(_ path: String) { open(path) }
}

private struct OpenFileKey: EnvironmentKey { static let defaultValue: OpenFileAction? = nil }

extension EnvironmentValues {
    var openFile: OpenFileAction? {
        get { self[OpenFileKey.self] }
        set { self[OpenFileKey.self] = newValue }
    }
}

/// Browse the session's workspace on the host.
struct FilesView: View {
    var controller: SessionController
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            DirectoryView(controller: controller, path: controller.root)
                .toolbar { DoneToolbarItem() }
        }
    }
}

struct DirectoryView: View {
    var controller: SessionController
    var path: String
    @State private var entries: [FileEntry] = []
    @State private var truncated = false
    @State private var error: String?
    @State private var loaded = false
    @State private var showHidden = false

    var body: some View {
        List {
            Group {
                if let error {
                    EmptyState {
                        Label("Cannot open this folder", systemImage: "folder.badge.questionmark")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try again") { loaded = false; Task { await load() } }
                            .buttonStyle(.borderless).foregroundStyle(Theme.accentText)
                            .accessibilityIdentifier("files.retry")
                    }
                }
                ForEach(visible) { e in
                    if e.kind == .directory {
                        NavigationLink { DirectoryView(controller: controller, path: e.path) } label: { row(e) }
                    } else {
                        NavigationLink { FileViewer(controller: controller, path: e.path) } label: { row(e) }
                    }
                }
                if loaded && error == nil && visible.isEmpty {
                    Text("Empty folder").foregroundStyle(Theme.secondary)
                }
                if truncated {
                    Text("The host listed only part of this folder.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if !loaded { ProgressView() } }
        .navigationTitle(path == controller.root ? "Files" : (path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // In the navigation bar: a floating bottom bar covered the last file.
            ToolbarItem(placement: .topBarLeading) {
                Toggle(isOn: $showHidden) {
                    Label(showHidden ? "Hide hidden files" : "Show hidden files", systemImage: showHidden ? "eye.slash" : "eye")
                }
                .toggleStyle(.button).labelStyle(.iconOnly)
            }
        }
        .refreshable { await load() }
        .task { if !loaded { await load() } }
    }

    private var visible: [FileEntry] { showHidden ? entries : entries.filter { !$0.name.hasPrefix(".") } }

    private func load() async {
        do {
            (entries, truncated) = try await controller.listFiles(path)
            error = nil
        } catch let e { error = e.localizedDescription }
        loaded = true
    }

    private func row(_ e: FileEntry) -> some View {
        HStack(spacing: 10) {
            Image(systemName: e.kind == .directory ? "folder" : e.isImage ? "photo" : "doc.text")
                .foregroundStyle(e.kind == .directory ? Theme.accentText : Theme.secondary).frame(width: 22)
            Text(e.name).font(.scaled(size: 15)).lineLimit(1)
            Spacer()
            if let s = e.size, e.kind == .file {
                Text(ByteCountFormatter.string(fromByteCount: Int64(s), countStyle: .file))
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Text with line numbers, or a zoomable image.
struct FileViewer: View {
    var controller: SessionController
    var path: String
    @State private var text: FileText?
    @State private var lines: [String] = []
    @State private var image: UIImage?
    @State private var error: String?
    @State private var loadingMore = false
    @State private var wrap = false

    var body: some View {
        Group {
            if let error {
                EmptyState("Cannot show this file", systemImage: "doc.questionmark", description: Text(error))
            } else if let image {
                ZoomableImage(image: image)
            } else if text != nil {
                textView
            } else {
                ProgressView()
            }
        }
        .navigationTitle((path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    if text != nil { Toggle("Wrap lines", isOn: $wrap) }
                    if let image { ShareLink(item: Image(uiImage: image), preview: SharePreview(name, image: Image(uiImage: image))) }
                    else if text != nil { ShareLink(item: lines.joined(separator: "\n"), preview: SharePreview(name)) }
                    Button("Copy path", systemImage: "doc.on.doc") { UIPasteboard.general.string = path }
                } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel("File actions")
            }
        }
        .task { await load() }
    }

    private var name: String { (path as NSString).lastPathComponent }

    private var textView: some View {
        let digits = max(2, String(lines.count).count)
        return ScrollView(wrap ? .vertical : [.vertical, .horizontal]) {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                    HStack(alignment: .top, spacing: 10) {
                        Text(String(i + 1).leftPad(digits)).foregroundStyle(Theme.secondary)
                            .accessibilityHidden(true)
                        Text(line.isEmpty ? " " : line).foregroundStyle(Theme.ink)
                            .fixedSize(horizontal: !wrap, vertical: true)
                    }
                    .font(.scaled(size: 14, design: .monospaced))
                    .padding(.horizontal, 12).padding(.vertical, 1)
                }
                if let t = text, !t.eof {
                    Button(loadingMore ? "Loading…" : "Load more") { Task { await more() } }
                        .font(Typo.footnote).foregroundStyle(Theme.accentText)
                        .padding(12)
                        .onAppear { Task { await more() } }
                }
            }
            .padding(.vertical, 8)
            .textSelection(.enabled)
        }
        .background(Theme.bg)
    }

    private func load() async {
        guard text == nil, image == nil else { return }
        do {
            if FileKinds.isImage(path) {
                let data = try await controller.readBytes(path)
                guard let ui = UIImage(data: data) else { throw HarnessError.badResponse("not an image") }
                image = ui
            } else {
                let t = try await controller.readText(path)
                text = t
                lines = Self.split(t.text)
            }
        } catch HarnessError.remote(let code, let message) {
            error = code == "workspace-file/not-text" ? "This file is not text." :
                code == "workspace-file/too-large" ? "This file is too large to open here." : message
        } catch let e { error = e.localizedDescription }
    }

    private func more() async {
        guard let t = text, !t.eof, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let next = try await controller.readText(path, offset: lines.count + 1)
            lines += Self.split(next.text)
            text = next
        } catch let e { error = e.localizedDescription }
    }

    /// Lines without the empty one a trailing newline leaves.
    static func split(_ s: String) -> [String] {
        var l = s.components(separatedBy: "\n")
        if l.last == "" { l.removeLast() }
        return l
    }
}

extension String {
    func leftPad(_ n: Int) -> String { count >= n ? self : String(repeating: " ", count: n - count) + self }
}

/// Pinch to zoom, double tap to toggle, drag to pan.
struct ZoomableImage: View {
    var image: UIImage
    @State private var scale: CGFloat = 1
    @State private var base: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero

    var body: some View {
        GeometryReader { geo in
            Image(uiImage: image).resizable().scaledToFit()
                .frame(width: geo.size.width, height: geo.size.height)
                .scaleEffect(scale)
                .offset(offset)
                .gesture(
                    MagnifyGesture()
                        .onChanged { scale = max(1, min(6, base * $0.magnification)) }
                        .onEnded { _ in base = scale; if scale == 1 { offset = .zero; lastOffset = .zero } }
                        .simultaneously(with: DragGesture()
                            .onChanged { g in
                                guard scale > 1 else { return }
                                offset = CGSize(width: lastOffset.width + g.translation.width,
                                                height: lastOffset.height + g.translation.height)
                            }
                            .onEnded { _ in lastOffset = offset })
                )
                .onTapGesture(count: 2) {
                    withAnimation(.snappy) {
                        if scale > 1 { scale = 1; base = 1; offset = .zero; lastOffset = .zero } else { scale = 2.5; base = 2.5 }
                    }
                }
                .accessibilityLabel("Image")
                .accessibilityHint("Double tap to zoom")
        }
        .background(Color.black.opacity(0.92).ignoresSafeArea())
    }
}

/// Files this session edited, with on-device diffs, plus anything that
/// changed on disk while the view is open.
struct ChangesView: View {
    var controller: SessionController
    @Environment(\.dismiss) private var dismiss
    @State private var live: [String: Bool] = [:]   // path -> removed
    @State private var watch: MuxSocket.Stream?

    var body: some View {
        NavigationStack {
            List {
                Group {
                    let changes = controller.fileChanges
                    if changes.isEmpty && live.isEmpty {
                        EmptyState("No changes yet", systemImage: "doc.badge.plus",
                                               description: Text("Files the agent edits in this session show up here."))
                    }
                    if !changes.isEmpty {
                        Section("Edited in this session") {
                            ForEach(changes) { c in
                                NavigationLink { DiffScreen(controller: controller, change: c) } label: {
                                    HStack {
                                        Image(systemName: c.wrote ? "doc.badge.plus" : "pencil").foregroundStyle(Theme.secondary)
                                            .frame(width: 22)
                                        Text(FilePaths.display(c.path, root: controller.root))
                                            .font(.scaled(size: 14, design: .monospaced)).lineLimit(1).truncationMode(.head)
                                        Spacer()
                                        Text("+\(c.added)").foregroundStyle(Theme.success)
                                        Text("−\(c.removed)").foregroundStyle(Theme.danger)
                                    }
                                    .font(.scaled(size: 15))
                                }
                            }
                        }
                    }
                    let others = live.keys.sorted().filter { p in !changes.contains { $0.path == p } }
                    if !others.isEmpty {
                        Section("Changed on disk just now") {
                            ForEach(others, id: \.self) { p in
                                if live[p] == true {
                                    Label(FilePaths.display(p, root: controller.root), systemImage: "trash")
                                        .font(.scaled(size: 14, design: .monospaced)).foregroundStyle(Theme.secondary)
                                } else {
                                    NavigationLink { FileViewer(controller: controller, path: p) } label: {
                                        Text(FilePaths.display(p, root: controller.root))
                                            .font(.scaled(size: 14, design: .monospaced)).lineLimit(1)
                                    }
                                }
                            }
                        }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Changes").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
            .onAppear {
                watch = controller.watchChanges { p, removed in live[p] = removed }
            }
            .onDisappear { watch?.cancel(); watch = nil }
        }
    }
}

struct DiffScreen: View {
    var controller: SessionController
    var change: FileChange

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(Array(change.diffs.enumerated()), id: \.offset) { _, d in DiffView(diff: d) }
            }
            .padding(12)
        }
        .background(Theme.bg)
        .navigationTitle((change.path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                NavigationLink { FileViewer(controller: controller, path: change.path) } label: { Text("Open file") }
            }
        }
    }
}

/// Unified diff: red removals, green additions, grey context, @@ separators.
struct DiffView: View {
    var diff: UnifiedDiff

    var body: some View {
        ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(diff.lines) { l in
                    HStack(spacing: 8) {
                        Text(l.kind == .hunk ? "" : (l.oldNumber.map(String.init) ?? "").leftPad(4))
                        Text(l.kind == .hunk ? "" : (l.newNumber.map(String.init) ?? "").leftPad(4))
                        Text(sign(l.kind) + (l.text.isEmpty ? " " : l.text)).fixedSize()
                    }
                    .font(Typo.codeSmall)
                    .foregroundStyle(ink(l.kind))
                    .padding(.horizontal, 8).padding(.vertical, 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    // Rows are as wide as their text inside the horizontal scroll;
                    // paint the tint far past it and let the card clip it.
                    .background(alignment: .leading) { bg(l.kind).frame(width: 4000) }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(label(l))
                }
            }
        }
        .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.borderSoft))
        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
    }

    private func sign(_ k: UnifiedDiff.Line.Kind) -> String {
        switch k { case .added: "+ "; case .removed: "- "; case .context: "  "; case .hunk: "" }
    }

    private func ink(_ k: UnifiedDiff.Line.Kind) -> Color {
        switch k { case .added: Theme.success; case .removed: Theme.danger; case .context: Theme.ink; case .hunk: Theme.secondary }
    }

    private func bg(_ k: UnifiedDiff.Line.Kind) -> Color {
        switch k { case .added: Theme.diffAddedBg; case .removed: Theme.diffDeletedBg; case .hunk: Theme.codeBanner; case .context: .clear }
    }

    private func label(_ l: UnifiedDiff.Line) -> String {
        switch l.kind {
        case .added: "Added: \(l.text)"
        case .removed: "Removed: \(l.text)"
        case .context: l.text
        case .hunk: "Hunk \(l.text)"
        }
    }
}

/// A single file opened from a tool row or link.
struct FileSheet: View {
    var controller: SessionController
    var path: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            FileViewer(controller: controller, path: path)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}
