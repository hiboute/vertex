import SwiftUI
import UniformTypeIdentifiers

/// The native Docs editor of the iPhone, iPad and Mac, as Claude Docs (and the web DocEditor of
/// artifacts/client.js): the doc's tabs (add, rename, move, delete), the title, its date and
/// author, the blocks edited in place with their formatting, the floating bottom toolbar of Claude
/// Docs (text styles, table, image, checklist, toggle list, more blocks with charts and diagrams,
/// comment, Ask), a formatting row while a block is edited (Command-B, I, U on the Mac, and Edit
/// with Vertex on a selection), comments with @Vertex, "@Vertex" at an empty line, versions with
/// Restore, the inline Ask bar with its Working pill, Editing or Viewing, Download (Word,
/// Markdown, PDF) and Share. The person's edits are ops sent to the server; the agent's edits
/// show within seconds.
struct DocEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var model: DocEditorModel
    @State private var editing = true
    @State private var showComments = false
    @State private var sharing = false
    @State private var exported: ExportedFile?
    @State private var renamingTab: DocTab?
    @State private var tabName = ""
    @State private var deletingTab: DocTab?
    @State private var restoring: DocVersion?
    @State private var linkOpen = false
    @State private var linkText = "https://"
    @State private var imageOpen = false
    @State private var imageURL = "https://"
    @State private var importing = false

    init(artifact: ArtifactInfo, embedded: Bool = false, close: @escaping () -> Void = {}) {
        self.artifact = artifact
        self.embedded = embedded
        self.close = close
        _model = State(initialValue: DocEditorModel(id: artifact.id, title: artifact.title))
    }

    var body: some View {
        Group {
            if embedded {
                VStack(spacing: 0) {
                    HStack(spacing: 14) {
                        Text(model.title.isEmpty ? "Untitled document" : model.title).font(.headline).lineLimit(1)
                        Text(model.status).font(.caption).foregroundStyle(Theme.tertiary)
                        Spacer()
                        controls
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    Divider()
                    page
                }
            } else {
                NavigationStack {
                    page
                        .navigationTitle(model.status.isEmpty ? "Docs" : model.status)
                        #if os(iOS)
                        .navigationBarTitleDisplayMode(.inline)
                        #endif
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Done") { Task { await model.flush() }; close() }
                            }
                            ToolbarItemGroup(placement: .primaryAction) { controls }
                        }
                }
            }
        }
        .task {
            model.rpc = store.rpc
            model.me = store.account?.name ?? "You"
            if !model.loaded { await model.load() }
            await model.pollLoop()
        }
        .onDisappear { Task { await model.flush() } }
        .inspector(isPresented: $showComments) {
            DocCommentsPanel(model: model, editing: editing)
                .inspectorColumnWidth(min: 260, ideal: 320, max: 420)
        }
        .sheet(isPresented: $sharing) {
            ArtifactShareView(artifactId: artifact.id, title: model.title)
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url])
                #if os(iOS)
                .presentationDetents([.medium, .large])
                #endif
        }
        .alert("Rename tab", isPresented: Binding(get: { renamingTab != nil }, set: { if !$0 { renamingTab = nil } })) {
            TextField("Tab name", text: $tabName)
            Button("Rename") {
                if let t = renamingTab { model.renameTab(t.id, to: tabName) }
                renamingTab = nil
            }
            Button("Cancel", role: .cancel) { renamingTab = nil }
        }
        .confirmationDialog("Delete this tab?", isPresented: Binding(get: { deletingTab != nil }, set: { if !$0 { deletingTab = nil } }),
                            presenting: deletingTab) { t in
            Button("Delete \"\(t.name)\"", role: .destructive) { model.deleteTab(t.id) }
        } message: { t in
            Text("The tab \"\(t.name)\" and everything in it are removed. An earlier version keeps them.")
        }
        .confirmationDialog("Restore this version?", isPresented: Binding(get: { restoring != nil }, set: { if !$0 { restoring = nil } }),
                            presenting: restoring) { v in
            Button("Restore version \(v.number)") { Task { await model.restore(v.number) } }
        } message: { _ in
            Text("It becomes the newest version. Nothing is lost.")
        }
        .alert("Link", isPresented: $linkOpen) {
            TextField("https://", text: $linkText)
            Button("Add link") {
                let url = linkText.trimmingCharacters(in: .whitespaces)
                if url.hasPrefix("http://") || url.hasPrefix("https://") || url.hasPrefix("mailto:") { model.handle?.setLink(url) }
            }
            Button("Remove link", role: .destructive) { model.handle?.setLink("") }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Image from a link", isPresented: $imageOpen) {
            TextField("https://", text: $imageURL)
            Button("Add image") {
                let url = imageURL.trimmingCharacters(in: .whitespaces)
                if url.hasPrefix("https://") || url.hasPrefix("http://") { model.addImage(src: url, alt: "") }
            }
            Button("Cancel", role: .cancel) {}
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.png, .jpeg, .gif, .webP]) { result in
            if case .success(let url) = result { addImageFile(url) }
        }
    }

    // MARK: - Bar

    /// Mode, comments, versions, share: the toolbar's items (the embedded pane's bar).
    @ViewBuilder private var controls: some View {
        Picker("Mode", selection: $editing) {
            Label("Editing", systemImage: "pencil").tag(true)
            Label("Viewing", systemImage: "eye").tag(false)
        }
        .pickerStyle(.menu)
        .accessibilityIdentifier("doc.mode")
        Button {
            showComments.toggle()
        } label: {
            let open = model.comments.filter { !$0.resolved }.count
            Label(open > 0 ? "\(open)" : "Comments", systemImage: "text.bubble")
        }
        .help("Comments")
        .accessibilityIdentifier("doc.comments")
        Menu {
            ForEach(model.versions.reversed()) { v in
                Button {
                    if v.number != model.version { restoring = v }
                } label: {
                    Text("Version \(v.number)" + (v.number == model.version ? " (current)" : ""))
                    Text([v.authorName, v.label, Ago.text(v.createdAt)].filter { !$0.isEmpty }.joined(separator: " \u{00B7} "))
                }
            }
        } label: {
            Label("Version \(model.version)", systemImage: "clock.arrow.circlepath")
        }
        .help("Version history")
        .accessibilityIdentifier("doc.versions")
        downloadMenu
        Button { sharing = true } label: { Label("Share", systemImage: "square.and.arrow.up") }
            .accessibilityIdentifier("doc.share")
    }

    /// Download: Word, Markdown, or a PDF to print, save or share.
    private var downloadMenu: some View {
        Menu {
            ForEach(DocExportFormat.allCases) { f in
                Button {
                    Task {
                        if let url = await model.download(f) { exported = ExportedFile(url: url) }
                    }
                } label: {
                    Label {
                        Text(f.title)
                        Text(f.detail)
                    } icon: {
                        Image(systemName: f.symbol)
                    }
                }
            }
        } label: {
            if model.exporting != nil {
                ProgressView().controlSize(.small)
            } else {
                Label("Download", systemImage: "arrow.down.circle")
            }
        }
        .disabled(model.exporting != nil)
        .help("Download or print")
        .accessibilityIdentifier("doc.download")
    }

    // MARK: - Page

    private var page: some View {
        let numbers = DocBlockTypes.numbers(model.blocks)
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if editing || model.hasTabs { tabStrip }
                    header
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(model.blocks.enumerated()), id: \.element.id) { i, b in
                            DocBlockRow(model: model, block: b, number: i < numbers.count ? numbers[i] : 0, editing: editing,
                                        onlyBlock: model.blocks.count == 1, openComments: { showComments = true })
                        }
                    }
                    if model.loaded && model.isEmpty {
                        ArtifactTipStage(type: "doc")
                            .frame(maxWidth: .infinity)
                            .padding(.top, 48)
                    }
                    if editing {
                        Color.clear.frame(height: 160).contentShape(Rectangle())
                            .onTapGesture { model.appendParagraph() }
                            .accessibilityHidden(true)
                    }
                }
                .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 40)
                .frame(maxWidth: model.wide ? 1180 : 760, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .onChange(of: model.scrollTarget) { _, target in
                guard let target else { return }
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(target, anchor: .top) }
                model.scrollTarget = nil
            }
        }
        .background(Theme.bg)
        .overlay {
            if !model.loaded { ProgressView() }
        }
        .safeAreaInset(edge: .top, spacing: 0) { banners }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if editing { bottomBar } else { EmptyView() }
        }
    }

    // MARK: - Tabs

    /// The doc's tabs, as the web editor's strip: tap to open, + to add, the open tab's menu to
    /// rename, move or delete it (also on a long press or a right click).
    private var tabStrip: some View {
        HStack(spacing: 4) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(model.tabs) { t in
                        Button { model.openTab(t.id) } label: {
                            Text(t.name)
                                .font(.subheadline.weight(t.id == model.tabId ? .semibold : .regular))
                                .foregroundStyle(t.id == model.tabId ? Theme.ink : Theme.secondary)
                                .lineLimit(1)
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .overlay(alignment: .bottom) {
                                    if t.id == model.tabId { Rectangle().fill(Theme.ink).frame(height: 2) }
                                }
                        }
                        .buttonStyle(.plain)
                        .contextMenu { if editing { tabMenuItems(t) } }
                        .accessibilityAddTraits(t.id == model.tabId ? .isSelected : [])
                        .accessibilityIdentifier("doc.tab.\(t.id)")
                    }
                }
            }
            if editing {
                if let current = model.tabs.first(where: { $0.id == model.tabId }) {
                    Menu { tabMenuItems(current) } label: {
                        Image(systemName: "ellipsis").frame(minWidth: 24, minHeight: 24)
                    }
                    .menuIndicator(.hidden)
                    .fixedSize()
                    .accessibilityLabel("Tab options")
                }
                Button {
                    if model.addTab() != nil, let t = model.tabs.last { tabName = t.name; renamingTab = t }
                } label: {
                    Image(systemName: "plus").frame(minWidth: 24, minHeight: 24)
                }
                .buttonStyle(.borderless)
                .help("Add a tab")
                .accessibilityLabel("Add a tab")
                .accessibilityIdentifier("doc.tab.add")
            }
        }
        .foregroundStyle(Theme.secondary)
        .padding(.bottom, 14)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.bottom, 14) }
    }

    @ViewBuilder private func tabMenuItems(_ t: DocTab) -> some View {
        Button("Rename", systemImage: "pencil") { tabName = t.name; renamingTab = t }
        if model.canMoveTab(t.id, by: -1) {
            Button("Move left", systemImage: "arrow.left") { model.moveTab(t.id, by: -1) }
        }
        if model.canMoveTab(t.id, by: 1) {
            Button("Move right", systemImage: "arrow.right") { model.moveTab(t.id, by: 1) }
        }
        if model.hasTabs {
            Button("Delete tab", systemImage: "trash", role: .destructive) { deletingTab = t }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Title", text: Binding(get: { model.title }, set: { model.setTitle($0) }))
                .font(.scaled(size: DocTextRole.h1.designSize + 4, weight: .bold, design: .serif))
                .textFieldStyle(.plain)
                .disabled(!editing)
                .onSubmit { if let first = model.blocks.first { model.requestFocus(first.id, offset: 0) } }
                .accessibilityIdentifier("doc.title")
            HStack(spacing: 8) {
                chip(model.createdAt.map { $0.formatted(date: .abbreviated, time: .omitted) } ?? "", symbol: "calendar")
                chip(model.author, symbol: model.author == "Vertex" ? "sparkle" : "person.crop.circle")
                if !model.projectName.isEmpty { chip(model.projectName, symbol: "folder") }
            }
        }
        .padding(.bottom, 18)
    }

    @ViewBuilder private func chip(_ text: String, symbol: String) -> some View {
        if !text.isEmpty {
            Label(text, systemImage: symbol).font(.caption).foregroundStyle(Theme.secondary)
                .padding(.horizontal, 8).padding(.vertical, 4)
                .background(Theme.sunken, in: Capsule())
        }
    }

    @ViewBuilder private var banners: some View {
        VStack(spacing: 6) {
            if let e = model.error {
                HStack {
                    Image(systemName: "exclamationmark.triangle").foregroundStyle(Theme.danger)
                    Text(e).font(.callout).lineLimit(3)
                    Spacer()
                    Button("Dismiss") { model.error = nil }.buttonStyle(.borderless)
                }
                .padding(10)
                .background(Theme.dangerTint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            ArtifactWorkingPill(artifactId: model.id)
        }
        .padding(.horizontal, 12)
        .padding(.top, model.error != nil ? 8 : 0)
    }

    // MARK: - The floating toolbar, the formatting row and Ask

    @ViewBuilder private var bottomBar: some View {
        VStack(spacing: 8) {
            if model.asking {
                ArtifactAskBar(artifactId: model.id,
                               placeholder: model.askTarget?.placeholder
                                   ?? (model.selectedText.isEmpty ? "Describe a change" : "Describe a change to the selection"),
                               onAsk: { text in try await model.ask(text) },
                               onClose: { model.asking = false; model.askTarget = nil })
                    .id(model.askTarget?.placeholder ?? "")
                    .padding(.horizontal, 12)
            }
            if model.focusedId != nil && !model.asking {
                formatBar
                    .background(.regularMaterial, in: Capsule())
                    .padding(.horizontal, 12)
            }
            toolBar
                .background(.regularMaterial, in: Capsule())
                .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
                .shadow(color: Color.black.opacity(0.12), radius: 10, y: 3)
                .padding(.horizontal, 12)
        }
        .padding(.bottom, 10)
        .frame(maxWidth: .infinity)
    }

    /// The floating bar, as Claude Docs: Tt, table, image, checklist, toggle list, more, comment, Ask.
    private var toolBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 18) {
                styleMenu
                Button { model.addTable() } label: { Image(systemName: "tablecells") }
                    .accessibilityLabel("Table")
                    .help("Table")
                Menu {
                    Button("Image from a file", systemImage: "photo") { importing = true }
                    Button("Image from a link", systemImage: "link") { imageURL = "https://"; imageOpen = true }
                } label: { Image(systemName: "photo") }
                    .accessibilityLabel("Image")
                    .accessibilityIdentifier("doc.insert")
                Button { model.place("todo") } label: { Image(systemName: "checklist") }
                    .accessibilityLabel("Checklist")
                    .help("Checklist")
                Button { model.place("toggle") } label: { Image(systemName: "list.triangle") }
                    .accessibilityLabel("Toggle list")
                    .help("Toggle list")
                moreMenu
                Divider().frame(height: 20)
                Button {
                    model.draft = DocDraft(blockId: model.anchorId ?? "", quote: String(model.selectedText.prefix(600)))
                    showComments = true
                } label: { Image(systemName: "text.bubble") }
                    .accessibilityLabel("Comment")
                    .help("Comment")
                ArtifactAskButton(action: {
                    model.askTarget = nil
                    model.asking.toggle()
                })
            }
            .padding(.horizontal, 18).padding(.vertical, 10)
        }
        .buttonStyle(.borderless)
        .font(.system(size: 17))
        .fixedSize(horizontal: false, vertical: true)
    }

    /// While a block is edited: inline formatting, links, list indent, alignment, keyboard.
    private var formatBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 16) {
                fmt("bold", "Bold", .vxBold, key: "b")
                fmt("italic", "Italic", .vxItalic, key: "i")
                fmt("underline", "Underline", .vxUnderline, key: "u")
                fmt("strikethrough", "Strikethrough", .vxStrike, key: "x", modifiers: [.command, .shift])
                fmt("chevron.left.forwardslash.chevron.right", "Code", .vxCode, key: "e")
                colorMenu
                Button { linkText = "https://"; linkOpen = true } label: { Image(systemName: "link") }
                    .keyboardShortcut("k", modifiers: .command)
                    .accessibilityLabel("Link")
                if !model.selectedText.isEmpty {
                    Button { model.editSelectionWithVertex() } label: {
                        Label("Edit with Vertex", systemImage: "sparkle").labelStyle(.titleAndIcon).font(.subheadline)
                    }
                    .foregroundStyle(Theme.accentText)
                    .help("Edit the selection with Vertex")
                    .accessibilityIdentifier("doc.selection.ask")
                }
                if let id = model.focusedId, let i = model.index(id), model.blocks[i].isList {
                    Button { model.indent(id, by: -1) } label: { Image(systemName: "decrease.indent") }.accessibilityLabel("Outdent")
                    Button { model.indent(id, by: 1) } label: { Image(systemName: "increase.indent") }.accessibilityLabel("Indent")
                }
                if let id = model.focusedId, let i = model.index(id), DocBlock.alignable.contains(model.blocks[i].t) {
                    Button { model.cycleAlign(id) } label: { Image(systemName: alignSymbol(model.blocks[i].align)) }.accessibilityLabel("Align")
                }
                Button {
                    UIApplication.dismissKeyboard()
                    model.focusedId = nil
                } label: { Image(systemName: "keyboard.chevron.compact.down") }
                    .accessibilityLabel("Done editing")
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
        }
        .buttonStyle(.borderless)
        .font(.system(size: 16))
        .fixedSize(horizontal: false, vertical: true)
    }

    private func fmt(_ symbol: String, _ label: String, _ key: NSAttributedString.Key, key shortcut: Character,
                     modifiers: EventModifiers = .command) -> some View {
        Button { model.handle?.toggle(key) } label: { Image(systemName: symbol) }
            .keyboardShortcut(KeyEquivalent(shortcut), modifiers: modifiers)
            .accessibilityLabel(label)
            .help(label)
    }

    private func alignSymbol(_ align: String) -> String {
        switch align {
        case "center": return "text.aligncenter"
        case "right": return "text.alignright"
        default: return "text.alignleft"
        }
    }

    /// Tt: Title, Heading 1 to 3, Body, Small.
    private var styleMenu: some View {
        Menu {
            ForEach(DocBlockTypes.styles.indices, id: \.self) { i in
                Button(DocBlockTypes.styles[i].1) { model.place(DocBlockTypes.styles[i].0) }
            }
        } label: {
            Image(systemName: "textformat.size")
        }
        .accessibilityLabel("Text style")
        .help("Text style")
    }

    /// The "..." menu: the counts, more blocks, the date, and the page width.
    private var moreMenu: some View {
        Menu {
            Section {
                Text("\(model.wordCount) words, \(model.characterCount) characters")
            }
            Button("Bulleted list", systemImage: "list.bullet") { model.place("ul") }
            Button("Numbered list", systemImage: "list.number") { model.place("ol") }
            Button("Toggle list", systemImage: "list.triangle") { model.place("toggle") }
            Button("Quote", systemImage: "text.quote") { model.place("quote") }
            Button("Code block", systemImage: "chevron.left.forwardslash.chevron.right") { model.place("code") }
            Button("Chart", systemImage: "chart.bar") { model.addChart() }
            Button("Diagram", systemImage: "arrow.triangle.branch") { model.addDiagram() }
            Button("Divider", systemImage: "minus") { model.addDivider() }
            Button("Table of contents", systemImage: "list.bullet.indent") { model.addToc() }
            Button("Date", systemImage: "calendar") { model.insertDate(Date.now.formatted(date: .abbreviated, time: .omitted)) }
            Divider()
            Button(model.wide ? "Make page narrow" : "Make page wide",
                   systemImage: model.wide ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right") {
                model.setWide(!model.wide)
            }
        } label: {
            Image(systemName: "ellipsis")
                .frame(minWidth: 20, minHeight: 20)
        }
        .accessibilityLabel("More")
        .accessibilityIdentifier("doc.more")
    }

    private var colorMenu: some View {
        Menu {
            Section("Text colour") {
                ForEach(DocColors.text.indices, id: \.self) { i in
                    Button { model.handle?.setColor(DocColors.text[i].1, background: false) } label: {
                        Label(DocColors.text[i].0, systemImage: "circle.fill")
                    }
                    .tint(DocColors.text[i].1.isEmpty ? Color.primary : DocColors.swiftUI(DocColors.text[i].1))
                }
            }
            Section("Highlight") {
                ForEach(DocColors.highlights.indices, id: \.self) { i in
                    Button(DocColors.highlights[i].0) { model.handle?.setColor(DocColors.highlights[i].1, background: true) }
                }
            }
            Button("Clear formatting") { model.handle?.clearFormatting() }
        } label: {
            Image(systemName: "paintpalette")
        }
        .accessibilityLabel("Colour")
    }

    // MARK: - Actions

    /// A picked image goes in the doc as a data URL (PNG, JPEG, GIF or WebP, up to 2 MB).
    private func addImageFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { model.error = "Could not read the image."; return }
        guard data.count <= 2_000_000 else { model.error = "This image is larger than 2 MB: pick a smaller one, or add it from a link."; return }
        let ext = url.pathExtension.lowercased()
        let mime: String
        switch ext {
        case "png": mime = "image/png"
        case "gif": mime = "image/gif"
        case "webp": mime = "image/webp"
        default: mime = "image/jpeg"
        }
        model.addImage(src: "data:\(mime);base64," + data.base64EncodedString(), alt: url.deletingPathExtension().lastPathComponent)
    }
}
