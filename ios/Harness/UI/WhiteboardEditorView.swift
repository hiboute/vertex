import ImageIO
import PhotosUI
import SwiftUI
import WebKit

/// The tools of the native whiteboard editor, as the web editor's tool bar.
enum WBTool: String, CaseIterable, Identifiable {
    case select, hand, sticky, shape, text, frame, table, arrow, line, pen, image, comment
    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .select: return "cursorarrow"
        case .hand: return "hand.raised"
        case .sticky: return "note"
        case .shape: return "square.on.circle"
        case .text: return "textformat"
        case .frame: return "square.dashed"
        case .table: return "tablecells"
        case .arrow: return "arrow.up.right"
        case .line: return "line.diagonal"
        case .pen: return "scribble"
        case .image: return "photo"
        case .comment: return "bubble.left"
        }
    }

    var label: String {
        switch self {
        case .select: return "Select"
        case .hand: return "Pan"
        case .sticky: return "Sticky note"
        case .shape: return "Shapes"
        case .text: return "Text"
        case .frame: return "Section"
        case .table: return "Table"
        case .arrow: return "Arrow"
        case .line: return "Line"
        case .pen: return "Pen"
        case .image: return "Image"
        case .comment: return "Comment"
        }
    }

    /// Tools that place a new item where the person taps.
    var makesItem: Bool { [.sticky, .shape, .text, .frame, .table].contains(self) }
}

/// The text being written in an item, or in a cell of a table.
struct WBTextEdit: Identifiable {
    var id: String
    var value: String
    var cell: WBCellRef? = nil
}

/// Where a new comment goes: an item, or a point of the board.
struct WBCommentTarget: Identifiable {
    var item: String?
    var point: CGPoint?
    var id: String { item ?? "pt:\(Int(point?.x ?? 0)),\(Int(point?.y ?? 0))" }
}

/// An arrow or a line being drawn, in board coordinates.
struct WBDraftLine {
    var from: String?
    var start: CGPoint
    var end: CGPoint
    var isArrow: Bool
}

/// A page being named: a new one, or one renamed.
struct WBPageNaming: Identifiable {
    var page: WBPage?
    var id: String { page?.id ?? "new" }
}

/// The native Whiteboard editor (ArtifactKinds.swift), as Claude's Whiteboard and the web editor
/// (artifacts/kinds/whiteboard.client.js): an infinite canvas of SwiftUI shapes with pan (drag the
/// empty board) and pinch zoom, pages, tap to select, drag to move, sticky notes, shapes of many
/// kinds, text, sections, tables, pictures (uploads, links and the agent's drawings) and embeds
/// placed with a tap, a pen drawn with a drag, arrows dragged from one item to another that route
/// in straight lines, right angles or curves, colours (the palette or any colour), text size and
/// alignment, votes, lock, comments pinned to an item or a point (an @mention asks the agent),
/// where the agent is working (its claim), the inline Ask bar with its Working pill, the tips on
/// an empty board, Export (PNG, SVG) and versions. Edits go item by item to
/// /api/artifacts/whiteboard/ops; the board is read again every 2.5 s (every second while the
/// agent works), as on the web.
struct WhiteboardEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var info: ArtifactInfo?
    @State private var items: [WBItem] = []
    @State private var comments: [WBComment] = []
    @State private var pages: [WBPage] = [WBPage(id: "p1", name: "Page 1")]
    @State private var page = "p1"
    @State private var claim: WBClaim?
    @State private var stamp: String?
    @State private var loaded = false
    @State private var error: String?
    @State private var status = ""

    @State private var scale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var baseScale: CGFloat?
    @State private var baseOffset: CGSize?
    @State private var canvasSize: CGSize = .zero
    @State private var fitted = false

    @State private var tool: WBTool = .select
    @State private var shapeKind = "rect"
    @State private var selection: Set<String> = []
    @State private var cellSel: WBCellRef?
    @State private var moveOrigin: [String: WBItem]?
    @State private var resizeOrigin: WBItem?
    @State private var penPoints: [CGPoint] = []
    @State private var draftLine: WBDraftLine?
    @State private var draftBox: CGRect?
    @State private var textEdit: WBTextEdit?

    @State private var pending: [String: JSONValue] = [:]
    @State private var pendingOrder: [String] = []
    @State private var flushTask: Task<Void, Never>?
    @State private var inflight = false

    @State private var commentTarget: WBCommentTarget?
    @State private var openThread: String?
    @State private var showComments = false
    @State private var asking = false
    @State private var restoreVersion: Int?

    @State private var choosingPhoto = false
    @State private var photo: PhotosPickerItem?
    @State private var linkPrompt = false
    @State private var linkDraft = ""
    @State private var naming: WBPageNaming?
    @State private var nameDraft = ""
    @State private var deletingPage: WBPage?
    @State private var exported: ExportedFile?
    @State private var exportBusy = false
    @State private var sentPresence = ""

    private var title: String { info?.title ?? artifact.title }
    private var me: String {
        let name = store.account?.name ?? ""
        return name.isEmpty ? "You" : name
    }
    private var byId: [String: WBItem] { Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
    private var firstPage: String { pages.first?.id ?? "p1" }
    private var pageItems: [WBItem] { items.filter { ($0.page ?? firstPage) == page } }
    private var pageName: String { pages.first { $0.id == page }?.name ?? "Page 1" }
    private var busy: Bool { moveOrigin != nil || resizeOrigin != nil || !penPoints.isEmpty || draftLine != nil || draftBox != nil || textEdit != nil }
    private var selected: [WBItem] { let map = byId; return selection.sorted().compactMap { map[$0] } }
    /// The agent's claim, when it is on this page.
    private var shownClaim: WBClaim? {
        guard let claim, (claim.page ?? firstPage) == page else { return nil }
        return claim
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let error {
                    HStack {
                        Text(error).font(.footnote).foregroundStyle(.red).lineLimit(2)
                        Spacer()
                        Button("Dismiss") { self.error = nil }.font(.footnote)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 6)
                }
                if loaded {
                    pictureAndPageDialogs(canvas)
                        .overlay {
                            if pageItems.isEmpty && shownClaim == nil {
                                ArtifactTipStage(type: "whiteboard").allowsHitTesting(false)
                            }
                        }
                        .overlay(alignment: .topLeading) { pageMenu.padding(10) }
                        .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: artifact.id).padding(.top, 8) }
                    if asking {
                        ArtifactAskBar(artifactId: artifact.id,
                                       placeholder: selection.isEmpty ? "Describe a change" : "Describe a change to the selection",
                                       onAsk: { text in try await ask(text) }, onClose: { asking = false })
                            .padding(.horizontal, 12).padding(.vertical, 6)
                    }
                    if !selection.isEmpty {
                        Divider()
                        selectionBar
                    }
                    Divider()
                    toolBar
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle(title)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { toolbarContent }
        }
        .sheet(item: $textEdit) { edit in
            WBTextSheet(initial: edit.value, multiline: edit.cell != nil || !(byId[edit.id]?.kind == "arrow" || byId[edit.id]?.kind == "frame"),
                        onSave: { value in saveText(edit, value) }, onCancel: { textEdit = nil })
                #if os(macOS)
                .frame(minWidth: 420, minHeight: 260)
                #endif
        }
        .sheet(isPresented: $showComments) {
            WBCommentsSheet(comments: comments, items: byId, target: commentTarget, focus: openThread,
                            act: { body in await commentAct(body) },
                            done: { showComments = false; commentTarget = nil; openThread = nil })
                #if os(macOS)
                .frame(minWidth: 460, minHeight: 480)
                #endif
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url])
                #if os(iOS)
                .presentationDetents([.medium, .large])
                #endif
        }
        .confirmationDialog("Restore this version?", isPresented: Binding(get: { restoreVersion != nil }, set: { if !$0 { restoreVersion = nil } }), titleVisibility: .visible) {
            Button("Restore version \(restoreVersion ?? 0)") { if let v = restoreVersion { Task { await restore(v) } } }
            Button("Cancel", role: .cancel) { restoreVersion = nil }
        } message: {
            Text("It becomes the newest version; nothing is lost.")
        }
        .task(id: artifact.id) {
            await load()
            await poll()
        }
        .onDisappear { Task { await flush() } }
        .accessibilityIdentifier("whiteboard.editor")
    }

    /// The image and page prompts, apart from the body so it stays quick to type-check.
    private func pictureAndPageDialogs<Content: View>(_ content: Content) -> some View {
        content
            .photosPicker(isPresented: $choosingPhoto, selection: $photo, matching: .images)
            .onChange(of: photo) { _, item in
                guard let item else { return }
                photo = nil
                Task { await addPhoto(item) }
            }
            .alert("Image from a link", isPresented: $linkPrompt) {
                TextField("https://", text: $linkDraft)
                Button("Cancel", role: .cancel) { linkDraft = "" }
                Button("Add") { addLink(linkDraft); linkDraft = "" }
            } message: {
                Text("The address of a picture on the web (https).")
            }
            .alert(naming?.page == nil ? "New page" : "Rename page", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
                TextField("Page name", text: $nameDraft)
                Button("Cancel", role: .cancel) { naming = nil }
                Button(naming?.page == nil ? "Add" : "Rename") {
                    let target = naming
                    let name = nameDraft
                    naming = nil
                    Task { await namePage(target?.page, name) }
                }
            }
            .confirmationDialog("Delete this page?", isPresented: Binding(get: { deletingPage != nil }, set: { if !$0 { deletingPage = nil } }), titleVisibility: .visible) {
                Button("Delete \(deletingPage?.name ?? "the page")", role: .destructive) {
                    if let p = deletingPage { Task { await deletePage(p) } }
                    deletingPage = nil
                }
                Button("Cancel", role: .cancel) { deletingPage = nil }
            } message: {
                Text("What is on it is deleted too. You can go back to an earlier version.")
            }
    }

    // MARK: - Toolbars

    @ToolbarContentBuilder private var toolbarContent: some ToolbarContent {
        if !embedded {
            ToolbarItem(placement: .cancellationAction) {
                Button("Done") { Task { await flush() }; close() }
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if !status.isEmpty || shownClaim != nil {
                Text(claim != nil ? "Vertex is drawing\u{2026}" : status).font(.caption).foregroundStyle(.secondary)
            }
            Button {
                commentTarget = nil
                openThread = nil
                showComments = true
            } label: {
                Label("\(comments.filter { !$0.resolved }.count)", systemImage: "bubble.left")
            }
            .accessibilityLabel("Comments")
            Menu {
                Button("PNG image (this page)") { Task { await exportPNG() } }
                Button("SVG image (this page)") { Task { await exportSVG() } }
            } label: {
                Label("Export", systemImage: "square.and.arrow.up")
            }
            .disabled(exportBusy)
            .accessibilityIdentifier("whiteboard.export")
            Menu {
                ForEach(Array((info?.versions ?? []).reversed())) { v in
                    Button {
                        if v.number != (info?.version ?? 0) { restoreVersion = v.number }
                    } label: {
                        Text(versionTitle(v))
                    }
                }
            } label: {
                Label("Versions", systemImage: "clock.arrow.circlepath")
            }
        }
    }

    private func versionTitle(_ v: ArtifactVersion) -> String {
        var out = "Version \(v.number)"
        if v.number == (info?.version ?? 0) { out += " (current)" }
        if !v.label.isEmpty { out += ": " + v.label }
        return out
    }

    /// The page picker, as the web's "Page 1" menu at the top left.
    private var pageMenu: some View {
        Menu {
            ForEach(pages) { p in
                Button {
                    goPage(p.id)
                } label: {
                    if p.id == page { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                }
            }
            Divider()
            Button {
                nameDraft = "Page \(pages.count + 1)"
                naming = WBPageNaming(page: nil)
            } label: { Label("New page", systemImage: "plus") }
            Button {
                nameDraft = pageName
                naming = WBPageNaming(page: pages.first { $0.id == page })
            } label: { Label("Rename page", systemImage: "pencil") }
            if pages.count > 1 {
                Button(role: .destructive) {
                    deletingPage = pages.first { $0.id == page }
                } label: { Label("Delete page", systemImage: "trash") }
            }
        } label: {
            HStack(spacing: 4) {
                Text(pageName).font(.callout.weight(.semibold)).lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 10).fill(Theme.bg).shadow(color: .black.opacity(0.12), radius: 6, y: 2))
        }
        .menuIndicator(.hidden)
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Pages")
        .accessibilityIdentifier("whiteboard.pages")
    }

    private func toolButton(_ t: WBTool) -> some View {
        Button {
            tool = t
        } label: {
            Image(systemName: t.symbol)
                .frame(width: 34, height: 34)
                .background(RoundedRectangle(cornerRadius: 8).fill(tool == t ? Color.accentColor.opacity(0.16) : Color.clear))
        }
        .buttonStyle(.plain)
        .foregroundStyle(tool == t ? Color.accentColor : Theme.ink)
        .accessibilityLabel(t.label)
    }

    private func shapeIcon(_ s: String) -> some View {
        WBShapePath(shape: s).stroke(lineWidth: 1.4).frame(width: 18, height: 13)
    }

    private var shapeTool: some View {
        Menu {
            ForEach(WBPalette.shapes) { s in
                Button {
                    shapeKind = s.id
                    tool = .shape
                } label: {
                    if tool == .shape && shapeKind == s.id { Label(s.label, systemImage: "checkmark") } else { Text(s.label) }
                }
            }
        } label: {
            shapeIcon(shapeKind)
                .frame(width: 34, height: 34)
                .background(RoundedRectangle(cornerRadius: 8).fill(tool == .shape ? Color.accentColor.opacity(0.16) : Color.clear))
        }
        .menuIndicator(.hidden)
        .foregroundStyle(tool == .shape ? Color.accentColor : Theme.ink)
        .accessibilityLabel("Shapes")
        .accessibilityIdentifier("whiteboard.shapes")
    }

    private var imageTool: some View {
        Menu {
            Button { choosingPhoto = true } label: { Label("Upload an image", systemImage: "photo.on.rectangle") }
            Button { linkPrompt = true } label: { Label("Image from a link", systemImage: "link") }
        } label: {
            Image(systemName: WBTool.image.symbol).frame(width: 34, height: 34)
        }
        .menuIndicator(.hidden)
        .foregroundStyle(Theme.ink)
        .accessibilityLabel("Image")
    }

    private var toolBar: some View {
        HStack(spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(WBTool.allCases) { t in
                        switch t {
                        case .shape: shapeTool
                        case .image: imageTool
                        default: toolButton(t)
                        }
                    }
                }
                .padding(.horizontal, 8)
            }
            Divider().frame(height: 24)
            Button { zoom(by: 1 / 1.25) } label: { Image(systemName: "minus.magnifyingglass") }.buttonStyle(.plain)
            Text("\(Int((scale * 100).rounded()))%").font(.caption).monospacedDigit().frame(minWidth: 40)
            Button { zoom(by: 1.25) } label: { Image(systemName: "plus.magnifyingglass") }.buttonStyle(.plain)
            Button("Fit") { fit() }.font(.callout)
            ArtifactAskButton(action: { asking.toggle() })
                .padding(.trailing, 10)
        }
        .padding(.vertical, 6)
        .background(Theme.bg)
    }

    // MARK: - The selection bar

    private var cellPicked: WBCellRef? {
        guard let c = cellSel, selection == [c.id], byId[c.id]?.kind == "table" else { return nil }
        return c
    }

    /// The colour shown as chosen: the picked cell's, else the first selected item's.
    private var colorNow: String {
        if let c = cellPicked, let it = byId[c.id] { return it.fills["\(c.r),\(c.c)"] ?? "" }
        return selected.first?.color ?? ""
    }

    private var customColor: Binding<Color> {
        Binding(get: { Color(hex: WBPalette.hex(colorNow) ?? 0x3B6FD8) },
                set: { c in if let hex = WBColors.hex(of: c) { recolor(hex) } })
    }

    private func barButton(_ label: String, systemImage: String, on: Bool = false, role: ButtonRole? = nil, action: @escaping () -> Void) -> some View {
        Button(role: role, action: action) {
            Image(systemName: systemImage)
                .frame(width: 34, height: 34)
                .background(RoundedRectangle(cornerRadius: 8).fill(on ? Color.accentColor.opacity(0.16) : Color.clear))
        }
        .buttonStyle(.plain)
        .foregroundStyle(role == .destructive ? Color.red : (on ? Color.accentColor : Theme.ink))
        .accessibilityLabel(label)
    }

    private func textButton(_ label: String, on: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).font(.callout)
                .padding(.horizontal, 8).frame(height: 34)
                .background(RoundedRectangle(cornerRadius: 8).fill(on ? Color.accentColor.opacity(0.16) : Color.clear))
        }
        .buttonStyle(.plain)
        .foregroundStyle(on ? Color.accentColor : Theme.ink)
    }

    private var colorMenu: some View {
        Menu {
            ForEach(WBPalette.names, id: \.self) { name in
                Button {
                    recolor(name)
                } label: {
                    Label(name.capitalized + (colorNow == name ? " (current)" : ""), systemImage: "circle.fill")
                }
            }
            if cellPicked != nil {
                Divider()
                Button("No colour") { recolor("") }
            }
        } label: {
            Circle().fill(WBPalette.isColor(colorNow) ? WBPalette.swatch(colorNow) : Color.white)
                .overlay(Circle().stroke(WBPalette.isColor(colorNow) ? WBPalette.line(colorNow) : Color.gray, lineWidth: 1.5))
                .frame(width: 22, height: 22)
                .frame(width: 34, height: 34)
        }
        .menuIndicator(.hidden)
        .accessibilityLabel(cellPicked != nil ? "Cell colour" : "Colour")
    }

    private var selectionBar: some View {
        let list = selected
        let one = list.count == 1 ? list.first : nil
        let blocks = list.filter { $0.isBlock }
        let texty = list.filter { $0.isTexty }
        let arrows = list.filter { $0.kind == "arrow" }
        let votable = list.filter { $0.canVote }
        let allLocked = !list.isEmpty && list.allSatisfy { $0.locked }
        let mine = !votable.isEmpty && votable.allSatisfy { $0.votes.contains(me) }
        let voteCount = votable.reduce(0) { $0 + $1.votes.count }
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
                Group {
                    colorMenu
                    ColorPicker("Any colour", selection: customColor, supportsOpacity: false)
                        .labelsHidden()
                        .frame(width: 34, height: 34)
                        .accessibilityLabel("Any colour")
                    Divider().frame(height: 24)
                }
                Group {
                if let b = blocks.first {
                    Menu {
                        ForEach(WBPalette.shapes) { s in
                            Button { reshape(s.id) } label: {
                                if b.shapeName == s.id { Label(s.label, systemImage: "checkmark") } else { Text(s.label) }
                            }
                        }
                    } label: {
                        shapeIcon(b.shapeName).frame(width: 34, height: 34)
                    }
                    .menuIndicator(.hidden)
                    .foregroundStyle(Theme.ink)
                    .accessibilityLabel("Shape")
                    textButton("Outline", on: blocks.allSatisfy { $0.hollow }) {
                        let on = !blocks.allSatisfy { $0.hollow }
                        patch { it in if it.isBlock { it.hollow = on } }
                    }
                }
                if let t = texty.first {
                    Menu {
                        ForEach(Array(Set(WBPalette.fontSizes + [t.fontSize])).sorted(), id: \.self) { n in
                            Button {
                                resize(text: n)
                            } label: {
                                if n == t.fontSize { Label("\(Int(n)) px", systemImage: "checkmark") } else { Text("\(Int(n)) px") }
                            }
                        }
                    } label: {
                        Text("\(Int(t.fontSize)) px").font(.callout).padding(.horizontal, 6).frame(height: 34)
                    }
                    .menuIndicator(.hidden)
                    .foregroundStyle(Theme.ink)
                    .accessibilityLabel("Text size")
                }
                if let t = texty.first(where: { $0.kind != "table" }) {
                    barButton("Align", systemImage: t.alignment == "left" ? "text.alignleft" : t.alignment == "right" ? "text.alignright" : "text.aligncenter") {
                        let order = ["left", "center", "right"]
                        let next = order[((order.firstIndex(of: t.alignment) ?? 1) + 1) % 3]
                        patch { it in if ["sticky", "rect", "ellipse", "diamond", "text"].contains(it.kind) { it.align = next } }
                    }
                }
                if let a = arrows.first {
                    Menu {
                        ForEach(WBPalette.routes) { r in
                            Button {
                                patch { it in if it.kind == "arrow" { it.route = r.id == "straight" ? nil : r.id } }
                            } label: {
                                if (a.route ?? "straight") == r.id { Label(r.label, systemImage: "checkmark") } else { Text(r.label) }
                            }
                        }
                    } label: {
                        Text(WBColors.routeLabel(a.route)).font(.callout).padding(.horizontal, 6).frame(height: 34)
                    }
                    .menuIndicator(.hidden)
                    .foregroundStyle(Theme.ink)
                    .accessibilityLabel("Route")
                    Menu {
                        ForEach(WBPalette.heads) { hd in
                            Button {
                                patch { it in if it.kind == "arrow" { it.head = hd.id == "end" ? nil : hd.id } }
                            } label: {
                                if (a.head ?? "end") == hd.id { Label(hd.label, systemImage: "checkmark") } else { Text(hd.label) }
                            }
                        }
                    } label: {
                        Image(systemName: WBColors.headSymbol(a.head)).frame(width: 34, height: 34)
                    }
                    .menuIndicator(.hidden)
                    .foregroundStyle(Theme.ink)
                    .accessibilityLabel("Arrowheads")
                    textButton("Dashed", on: arrows.allSatisfy { $0.dash }) {
                        let on = !arrows.allSatisfy { $0.dash }
                        patch { it in if it.kind == "arrow" { it.dash = on } }
                    }
                }
                if let t = one, t.kind == "table" {
                    textButton("+ Row") { tableEdit("row+") }.accessibilityLabel("Add a row")
                    textButton("+ Column") { tableEdit("col+") }.accessibilityLabel("Add a column")
                    textButton("\u{2212} Row") { tableEdit("row-") }.disabled(t.rows.count < 2).accessibilityLabel("Delete the row")
                    textButton("\u{2212} Column") { tableEdit("col-") }.disabled(t.cols.count < 2).accessibilityLabel("Delete the column")
                    if let c = cellPicked {
                        barButton("Edit cell", systemImage: "character.cursor.ibeam") {
                            textEdit = WBTextEdit(id: t.id, value: c.r < t.rows.count && c.c < t.rows[c.r].count ? t.rows[c.r][c.c] : "", cell: c)
                        }
                    }
                }
                }
                Divider().frame(height: 24)
                Group {
                if let it = one, it.hasText {
                    barButton("Edit text", systemImage: "character.cursor.ibeam") { textEdit = WBTextEdit(id: it.id, value: it.text) }
                }
                if !votable.isEmpty {
                    Button { vote() } label: {
                        HStack(spacing: 3) {
                            Image(systemName: mine ? "hand.thumbsup.fill" : "hand.thumbsup")
                            Text("\(voteCount)").font(.callout).monospacedDigit()
                        }
                        .padding(.horizontal, 6).frame(height: 34)
                        .background(RoundedRectangle(cornerRadius: 8).fill(mine ? Color.accentColor.opacity(0.16) : Color.clear))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(mine ? Color.accentColor : Theme.ink)
                    .accessibilityLabel("Vote")
                    .accessibilityIdentifier("whiteboard.vote")
                }
                barButton(allLocked ? "Unlock" : "Lock", systemImage: allLocked ? "lock.fill" : "lock.open", on: allLocked) {
                    patch { it in it.locked = !allLocked }
                }
                .accessibilityIdentifier("whiteboard.lock")
                if let it = one, it.kind != "arrow" {
                    barButton("Comment", systemImage: "text.bubble") {
                        commentTarget = WBCommentTarget(item: it.id, point: nil)
                        openThread = nil
                        showComments = true
                    }
                }
                }
                Group {
                barButton("Bring to front", systemImage: "square.3.layers.3d.top.filled") { toFront(true) }
                barButton("Send to back", systemImage: "square.3.layers.3d.bottom.filled") { toFront(false) }
                barButton("Duplicate", systemImage: "plus.square.on.square") { duplicate() }
                barButton("Delete", systemImage: "trash", role: .destructive) { remove(selection) }
                    .disabled(allLocked)
                }
            }
            .padding(.horizontal, 8)
        }
        .padding(.vertical, 4)
        .background(Theme.bg)
        .accessibilityIdentifier("whiteboard.selection")
    }

    // MARK: - The canvas

    private var canvas: some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                boardBackground
                ForEach(WBGeometry.sorted(pageItems.filter { !$0.isStroke })) { it in
                    itemView(it)
                }
                strokes
                    .allowsHitTesting(false)
                claimLayer
                    .allowsHitTesting(false)
                selectionLayer
                pins
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipped()
            .coordinateSpace(name: "wb")
            .simultaneousGesture(magnify)
            .onAppear { canvasSize = geo.size; if !fitted { fitted = true; fit(in: geo.size) } }
            .onChange(of: geo.size) { _, size in canvasSize = size }
        }
    }

    private func screen(_ p: CGPoint) -> CGPoint {
        CGPoint(x: p.x * scale + offset.width, y: p.y * scale + offset.height)
    }

    private func board(_ p: CGPoint) -> CGPoint {
        CGPoint(x: (p.x - offset.width) / scale, y: (p.y - offset.height) / scale)
    }

    private var boardBackground: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color(hex: 0xFBFAF7)))
            let step = 24 * scale
            if step >= 8 {
                var x = offset.width.truncatingRemainder(dividingBy: step)
                if x < 0 { x += step }
                while x < size.width {
                    var y = offset.height.truncatingRemainder(dividingBy: step)
                    if y < 0 { y += step }
                    while y < size.height {
                        ctx.fill(Path(ellipseIn: CGRect(x: x - 0.8, y: y - 0.8, width: 1.6, height: 1.6)), with: .color(Color(hex: 0xD6D3CA)))
                        y += step
                    }
                    x += step
                }
            }
        }
        .contentShape(Rectangle())
        .gesture(SpatialTapGesture(coordinateSpace: .named("wb")).onEnded { v in tapBackground(at: v.location) })
        .simultaneousGesture(backgroundDrag)
    }

    @ViewBuilder private func itemView(_ it: WBItem) -> some View {
        let origin = screen(CGPoint(x: it.x, y: it.y))
        let w: CGFloat = max(1, CGFloat(it.w) * scale)
        let h: CGFloat = max(1, CGFloat(it.h) * scale)
        let active = tool == .select && selection == [it.id]
        WBItemShape(item: it, scale: scale, live: true, active: active,
                    onEmbedSave: { state in saveEmbed(it.id, state) })
            .frame(width: w, height: h)
            .overlay(alignment: .topTrailing) {
                if !it.votes.isEmpty {
                    Text("\(it.votes.count)")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(Color(hex: 0x7A5AF5)))
                        .overlay(Circle().stroke(Color.white, lineWidth: 2))
                        .offset(x: 8, y: -8)
                        .accessibilityLabel("\(it.votes.count) votes: " + it.votes.joined(separator: ", "))
                }
            }
            .overlay(alignment: .topLeading) {
                if it.locked {
                    Image(systemName: "lock.fill").font(.system(size: max(8, 11 * scale))).foregroundStyle(Color(hex: 0x8A8F98))
                        .padding(4 * scale)
                        .accessibilityLabel("Locked")
                }
            }
            .rotationEffect(.degrees(it.rot))
            .position(x: origin.x + w / 2, y: origin.y + h / 2)
            .onTapGesture(count: 2, coordinateSpace: .named("wb")) { location in doubleTapItem(it, at: board(location)) }
            .onTapGesture(count: 1, coordinateSpace: .named("wb")) { location in tapItem(it, at: board(location)) }
            .gesture(itemDrag(it))
    }

    private var strokes: some View {
        let map = byId
        let s = scale
        let o = offset
        let all = WBGeometry.sorted(pageItems.filter { $0.isStroke })
        let pen = penPoints
        let draft = draftLine
        let box = draftBox
        return Canvas { ctx, _ in
            func sp(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * s + o.width, y: p.y * s + o.height) }
            WBDraw.strokes(ctx, all, map, scale: s, offset: o)
            if pen.count > 1 {
                var path = Path()
                path.move(to: sp(pen[0]))
                for p in pen.dropFirst() { path.addLine(to: sp(p)) }
                ctx.stroke(path, with: .color(Color(hex: 0x1F1F1F)), style: StrokeStyle(lineWidth: max(1, 3 * s), lineCap: .round, lineJoin: .round))
            }
            if let draft {
                var start = draft.start
                if let f = draft.from, let item = map[f] { start = WBGeometry.edgePoint(item, toward: draft.end) }
                if draft.isArrow {
                    WBDraw.arrow(ctx, WBRoute(pts: [start, draft.end]), head: nil, dash: false, color: .accentColor, width: 2, stroke: 2, map: sp)
                } else {
                    var path = Path()
                    path.move(to: sp(start))
                    path.addLine(to: sp(draft.end))
                    ctx.stroke(path, with: .color(.accentColor), lineWidth: 2)
                }
            }
            if let box {
                let r = CGRect(x: box.minX * s + o.width, y: box.minY * s + o.height, width: box.width * s, height: box.height * s)
                ctx.stroke(Path(roundedRect: r, cornerRadius: 4), with: .color(.accentColor), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            }
        }
    }

    /// Where the agent works: a dashed frame and its label, as the web's claim.
    @ViewBuilder private var claimLayer: some View {
        if let c = shownClaim, let b = c.frame(byId) {
            let o = screen(b.origin)
            let w = b.width * scale
            let h = b.height * scale
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 14)
                    .fill(Color(hex: 0xD97757).opacity(0.05))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color(hex: 0xD97757), style: StrokeStyle(lineWidth: 2, dash: [8, 6])))
                    .frame(width: w, height: h)
                    .position(x: o.x + w / 2, y: o.y + h / 2)
                HStack(spacing: 6) {
                    Circle().fill(Color.white).frame(width: 7, height: 7)
                    Text(c.label).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 10).frame(height: 24)
                .background(Capsule().fill(Color(hex: 0xD97757)))
                .fixedSize()
                .offset(x: max(8, o.x), y: max(30, o.y - 30))
                .accessibilityIdentifier("whiteboard.claim")
            }
        }
    }

    @ViewBuilder private var selectionLayer: some View {
        let map = byId
        ForEach(Array(selection).sorted(), id: \.self) { id in
            if let it = map[id] {
                if it.kind == "arrow" {
                    WBGeometry.route(it, map).path { screen($0) }
                        .stroke(Color.accentColor.opacity(0.35), lineWidth: CGFloat(it.stroke) * scale + 6)
                        .allowsHitTesting(false)
                } else {
                    let o = screen(CGPoint(x: it.x, y: it.y))
                    let w: CGFloat = CGFloat(it.w) * scale + 8
                    let h: CGFloat = CGFloat(it.h) * scale + 8
                    Rectangle()
                        .stroke(it.locked ? Color(hex: 0x8A8F98) : Color.accentColor, style: StrokeStyle(lineWidth: 1.5, dash: selection.count > 1 || it.locked ? [4, 3] : []))
                        .frame(width: w, height: h)
                        .rotationEffect(.degrees(it.rot))
                        .position(x: o.x + w / 2 - 4, y: o.y + h / 2 - 4)
                        .allowsHitTesting(false)
                    if let c = cellSel, c.id == it.id, it.kind == "table", c.r < it.rows.count {
                        let cb = WBTable.cellBox(it, c.r, c.c)
                        let co = screen(cb.origin)
                        Rectangle()
                            .stroke(Color.accentColor, lineWidth: 2)
                            .frame(width: max(1, cb.width * scale - 2), height: max(1, cb.height * scale - 2))
                            .position(x: co.x + cb.width * scale / 2, y: co.y + cb.height * scale / 2)
                            .allowsHitTesting(false)
                    }
                    if selection.count == 1 && it.rot == 0 && !it.locked {
                        Circle()
                            .fill(Color.white)
                            .overlay(Circle().stroke(Color.accentColor, lineWidth: 1.5))
                            .frame(width: 14, height: 14)
                            .position(x: o.x + w - 4, y: o.y + h - 4)
                            .gesture(resizeDrag(it))
                            .accessibilityLabel("Resize")
                    }
                }
            }
        }
    }

    @ViewBuilder private var pins: some View {
        let map = byId
        ForEach(comments.filter { !$0.resolved && onThisPage($0, map) }) { c in
            if let p = pinPoint(c, map) {
                let s = screen(p)
                Button {
                    openThread = c.id
                    commentTarget = nil
                    showComments = true
                } label: {
                    Text("\(c.messages.count)")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(c.messages.last?.author == "agent" ? Color(hex: 0xD97757) : Color(hex: 0xE0A43A)))
                        .overlay(Circle().stroke(Color.white, lineWidth: 2))
                }
                .buttonStyle(.plain)
                .position(x: s.x, y: s.y - 12)
                .accessibilityLabel("Comment thread")
            }
        }
    }

    /// A thread on an item shows on the item's page; one on a point, on the first page.
    private func onThisPage(_ c: WBComment, _ map: [String: WBItem]) -> Bool {
        if let it = map[c.anchor] { return (it.page ?? firstPage) == page }
        return page == firstPage
    }

    private func pinPoint(_ c: WBComment, _ map: [String: WBItem]) -> CGPoint? {
        if let p = c.point { return p }
        guard let it = map[c.anchor] else { return nil }
        if it.kind == "arrow" { return WBGeometry.route(it, map).middle }
        return CGPoint(x: it.x + it.w, y: it.y)
    }

    // MARK: - Gestures

    private var magnify: some Gesture {
        MagnifyGesture(minimumScaleDelta: 0.01)
            .onChanged { v in
                let base = baseScale ?? scale
                let bo = baseOffset ?? offset
                if baseScale == nil { baseScale = scale; baseOffset = offset }
                let k = min(4, max(0.1, base * v.magnification))
                let at = v.startLocation
                offset = CGSize(width: at.x - (at.x - bo.width) * (k / base), height: at.y - (at.y - bo.height) * (k / base))
                scale = k
            }
            .onEnded { _ in baseScale = nil; baseOffset = nil }
    }

    private var backgroundDrag: some Gesture {
        DragGesture(minimumDistance: 4, coordinateSpace: .named("wb"))
            .onChanged { v in
                let p = board(v.location)
                switch tool {
                case .pen:
                    if penPoints.isEmpty { penPoints = [board(v.startLocation)] }
                    if let last = penPoints.last, hypot(Double(p.x - last.x), Double(p.y - last.y)) * Double(scale) >= 2 { penPoints.append(p) }
                case .arrow, .line:
                    draftLine = WBDraftLine(from: nil, start: board(v.startLocation), end: p, isArrow: tool == .arrow)
                case .sticky, .shape, .text, .frame, .table:
                    let s = board(v.startLocation)
                    draftBox = CGRect(x: min(s.x, p.x), y: min(s.y, p.y), width: abs(p.x - s.x), height: abs(p.y - s.y))
                default:
                    if baseOffset == nil { baseOffset = offset }
                    let bo = baseOffset ?? offset
                    offset = CGSize(width: bo.width + v.translation.width, height: bo.height + v.translation.height)
                }
            }
            .onEnded { v in
                let p = board(v.location)
                switch tool {
                case .pen: finishPen()
                case .arrow, .line: finishLine(at: p)
                case .sticky, .shape, .text, .frame, .table:
                    if let box = draftBox, box.width * scale > 8, box.height * scale > 8 { makeItem(tool, box: box) }
                    draftBox = nil
                default: baseOffset = nil
                }
            }
    }

    private func itemDrag(_ it: WBItem) -> some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .named("wb"))
            .onChanged { v in
                let p = board(v.location)
                if tool == .arrow || tool == .line {
                    draftLine = WBDraftLine(from: tool == .arrow ? it.id : nil, start: board(v.startLocation), end: p, isArrow: tool == .arrow)
                    return
                }
                if tool == .pen {
                    if penPoints.isEmpty { penPoints = [board(v.startLocation)] }
                    penPoints.append(p)
                    return
                }
                if moveOrigin == nil {
                    if !selection.contains(it.id) { selection = [it.id]; cellSel = nil }
                    moveOrigin = movers()
                }
                let dx = Double(v.translation.width / scale)
                let dy = Double(v.translation.height / scale)
                guard let origin = moveOrigin else { return }
                for (id, o) in origin {
                    guard let i = items.firstIndex(where: { $0.id == id }) else { continue }
                    var n = o
                    if o.kind == "arrow" {
                        if case .point(let q)? = o.from { n.from = .point(CGPoint(x: Double(q.x) + dx, y: Double(q.y) + dy)) }
                        if case .point(let q)? = o.to { n.to = .point(CGPoint(x: Double(q.x) + dx, y: Double(q.y) + dy)) }
                    } else {
                        n.x = WBGeometry.round(o.x + dx)
                        n.y = WBGeometry.round(o.y + dy)
                    }
                    items[i] = n
                }
            }
            .onEnded { v in
                if tool == .arrow || tool == .line { finishLine(at: board(v.location)); return }
                if tool == .pen { finishPen(); return }
                if let origin = moveOrigin {
                    for id in origin.keys { if let it2 = items.first(where: { $0.id == id }) { queue(set: it2) } }
                }
                moveOrigin = nil
            }
    }

    /// What moves with the selection: a frame takes along what is in it; locked items stay.
    private func movers() -> [String: WBItem] {
        var out: [String: WBItem] = [:]
        let here = pageItems
        for id in selection {
            guard let it = byId[id], !it.locked else { continue }
            out[id] = it
            if it.kind == "frame" {
                for o in here where o.kind != "arrow" && o.id != it.id && !o.locked && it.rect.contains(o.rect) { out[o.id] = o }
            }
        }
        return out
    }

    private func resizeDrag(_ it: WBItem) -> some Gesture {
        DragGesture(minimumDistance: 1, coordinateSpace: .named("wb"))
            .onChanged { v in
                if resizeOrigin == nil { resizeOrigin = it }
                guard let o = resizeOrigin, let i = items.firstIndex(where: { $0.id == o.id }) else { return }
                var n = o
                n.w = WBGeometry.round(max(8, o.w + Double(v.translation.width / scale)))
                n.h = WBGeometry.round(max(8, o.h + Double(v.translation.height / scale)))
                if !o.points.isEmpty {
                    let sx = n.w / max(1, o.w)
                    let sy = o.h > 0 ? n.h / o.h : 1
                    n.points = o.points.map { CGPoint(x: Double($0.x) * sx, y: Double($0.y) * sy) }
                }
                if o.kind == "table" {
                    // A table's columns grow with it; its height follows its words.
                    let sx = n.w / max(1, o.w)
                    n.cols = o.cols.map { max(40, ($0 * sx).rounded()) }
                    WBTable.fit(&n)
                }
                items[i] = n
            }
            .onEnded { _ in
                if let o = resizeOrigin, let n = items.first(where: { $0.id == o.id }) { queue(set: n) }
                resizeOrigin = nil
            }
    }

    // MARK: - Taps and making things

    private func tapItem(_ it: WBItem, at p: CGPoint) {
        switch tool {
        case .comment:
            commentTarget = WBCommentTarget(item: it.id, point: nil)
            openThread = nil
            showComments = true
            tool = .select
        default:
            if tool.makesItem { tool = .select }
            cellSel = it.kind == "table" ? WBTable.cell(it, at: p) : nil
            if selection.contains(it.id) && selection.count == 1 { return }
            selection = [it.id]
        }
    }

    private func doubleTapItem(_ it: WBItem, at p: CGPoint) {
        selection = [it.id]
        if it.kind == "table" {
            guard let c = WBTable.cell(it, at: p), c.r < it.rows.count, c.c < it.rows[c.r].count else { return }
            cellSel = c
            textEdit = WBTextEdit(id: it.id, value: it.rows[c.r][c.c], cell: c)
            return
        }
        if it.hasText { textEdit = WBTextEdit(id: it.id, value: it.text) }
    }

    private func tapBackground(at location: CGPoint) {
        let p = board(location)
        if tool == .comment {
            commentTarget = WBCommentTarget(item: nil, point: CGPoint(x: p.x.rounded(), y: p.y.rounded()))
            openThread = nil
            showComments = true
            tool = .select
            return
        }
        if tool.makesItem {
            let s = WBPalette.defaultSize(tool == .shape ? (["ellipse", "diamond"].contains(shapeKind) ? shapeKind : "rect") : tool.rawValue)
            makeItem(tool, box: CGRect(x: p.x - s.width / 2, y: p.y - s.height / 2, width: s.width, height: s.height))
            return
        }
        // A tap near an arrow, a line or a stroke selects it.
        let map = byId
        let tolerance = 10 / Double(scale)
        cellSel = nil
        for it in WBGeometry.sorted(pageItems.filter { $0.isStroke }).reversed() {
            if it.kind == "arrow" {
                if WBGeometry.distance(p, along: WBGeometry.route(it, map).samples) <= tolerance { selection = [it.id]; return }
            } else {
                let pts = it.points.map { CGPoint(x: it.x + Double($0.x), y: it.y + Double($0.y)) }
                if pts.count > 1, WBGeometry.distance(p, along: pts) <= tolerance + it.stroke {
                    selection = [it.id]
                    return
                }
            }
        }
        selection = []
    }

    private func topZ() -> Double { items.map { $0.z }.max() ?? 0 }
    private func lowZ() -> Double { items.map { $0.z }.min() ?? 0 }

    @discardableResult
    private func add(_ item: WBItem) -> WBItem {
        var it = item
        it.z = it.kind == "frame" ? lowZ() - 1 : topZ() + 1
        it.page = page == firstPage ? nil : page
        items.append(it)
        queue(op: "add", item: it)
        return it
    }

    private func makeItem(_ t: WBTool, box: CGRect) {
        var kind = t.rawValue
        if t == .shape { kind = ["ellipse", "diamond"].contains(shapeKind) ? shapeKind : "rect" }
        var it = WBItem(id: WBGeometry.newId(), kind: kind)
        it.x = WBGeometry.round(box.minX)
        it.y = WBGeometry.round(box.minY)
        // A table takes the size of its cells.
        if t != .table {
            it.w = WBGeometry.round(box.width)
            it.h = WBGeometry.round(box.height)
        }
        if kind == "rect" && shapeKind != "rect" && t == .shape { it.shape = shapeKind }
        if t == .frame { it.text = "Section" }
        let made = add(it)
        selection = [made.id]
        cellSel = nil
        tool = .select
        if t == .sticky || t == .text { textEdit = WBTextEdit(id: made.id, value: "") }
    }

    private func finishPen() {
        let pts = penPoints
        penPoints = []
        guard pts.count > 1 else { return }
        let minX = pts.map { $0.x }.min() ?? 0
        let minY = pts.map { $0.y }.min() ?? 0
        let maxX = pts.map { $0.x }.max() ?? 0
        let maxY = pts.map { $0.y }.max() ?? 0
        var it = WBItem(id: WBGeometry.newId(), kind: "pen")
        it.x = WBGeometry.round(minX)
        it.y = WBGeometry.round(minY)
        it.w = WBGeometry.round(max(1, maxX - minX))
        it.h = WBGeometry.round(max(1, maxY - minY))
        it.points = pts.map { CGPoint(x: WBGeometry.round($0.x - minX), y: WBGeometry.round($0.y - minY)) }
        add(it)
    }

    private func finishLine(at p: CGPoint) {
        guard let d = draftLine else { return }
        draftLine = nil
        let far = hypot(Double(p.x - d.start.x), Double(p.y - d.start.y)) * Double(scale) > 8
        if d.isArrow {
            let target = itemAt(p, skip: d.from)
            if !far && !(target != nil && d.from != nil) { return }
            var it = WBItem(id: WBGeometry.newId(), kind: "arrow")
            it.from = d.from.map { WBEnd.item($0) } ?? .point(d.start)
            it.to = target.map { WBEnd.item($0.id) } ?? .point(p)
            // An arrow between two items takes right angles, as on the web.
            if d.from != nil && target != nil { it.route = "elbow" }
            let made = add(it)
            selection = [made.id]
        } else if far {
            let x = min(d.start.x, p.x)
            let y = min(d.start.y, p.y)
            var it = WBItem(id: WBGeometry.newId(), kind: "line")
            it.x = WBGeometry.round(x)
            it.y = WBGeometry.round(y)
            it.w = WBGeometry.round(max(1, abs(p.x - d.start.x)))
            it.h = WBGeometry.round(abs(p.y - d.start.y))
            it.points = [CGPoint(x: d.start.x - x, y: d.start.y - y), CGPoint(x: p.x - x, y: p.y - y)]
            let made = add(it)
            selection = [made.id]
        }
        tool = .select
    }

    private func itemAt(_ p: CGPoint, skip: String?) -> WBItem? {
        for it in WBGeometry.sorted(pageItems).reversed() where !it.isStroke && it.id != skip && it.rect.contains(p) { return it }
        return nil
    }

    /// The middle of what the person sees, on the board.
    private var viewCentre: CGPoint { board(CGPoint(x: canvasSize.width / 2, y: canvasSize.height / 2)) }

    private func addPicture(src: String, text: String, size: CGSize) {
        let w = Double(min(480, max(80, size.width)))
        let h = (w * Double(size.height) / Double(max(1, size.width))).rounded()
        var it = WBItem(id: WBGeometry.newId(), kind: "image")
        it.src = src
        it.text = text
        let c = viewCentre
        it.x = WBGeometry.round(Double(c.x) - w / 2)
        it.y = WBGeometry.round(Double(c.y) - h / 2)
        it.w = WBGeometry.round(w)
        it.h = WBGeometry.round(max(40, h))
        let made = add(it)
        selection = [made.id]
        tool = .select
    }

    private func addLink(_ input: String) {
        let url = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.lowercased().hasPrefix("https://"), url.count <= 2000, !url.contains(" ") else {
            error = "An image link starts with https://."
            return
        }
        addPicture(src: url, text: "", size: CGSize(width: 320, height: 220))
    }

    /// A photo as a picture on the board: made a JPEG small enough for the board (2 MB at most).
    private func addPhoto(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            error = "The image could not be read."
            return
        }
        for side in [1600.0, 1024.0, 640.0] {
            guard let jpeg = ImageResize.jpeg(data, maxSide: CGFloat(side)) else { break }
            let src = "data:image/jpeg;base64," + jpeg.base64EncodedString()
            if src.count <= 1_900_000 {
                addPicture(src: src, text: "", size: WBPictures.pixelSize(jpeg) ?? CGSize(width: 320, height: 220))
                return
            }
        }
        error = "The image could not be added: it is too large."
    }

    // MARK: - Selection actions

    /// Applies a change to every selected item.
    private func patch(_ change: (inout WBItem) -> Void) {
        for id in selection.sorted() {
            guard var it = byId[id] else { continue }
            let before = it
            change(&it)
            if it != before { replace(it) }
        }
    }

    private func recolor(_ name: String) {
        if let c = cellPicked, var it = byId[c.id] {
            if name.isEmpty { it.fills["\(c.r),\(c.c)"] = nil } else { it.fills["\(c.r),\(c.c)"] = name }
            replace(it)
            return
        }
        guard !name.isEmpty else { return }
        patch { it in it.color = name }
    }

    private func reshape(_ s: String) {
        patch { it in
            guard it.isBlock else { return }
            it.kind = ["ellipse", "diamond"].contains(s) ? s : "rect"
            it.shape = ["ellipse", "diamond", "rect"].contains(s) ? nil : s
        }
    }

    private func resize(text n: Double) {
        patch { it in
            guard it.isTexty else { return }
            it.size = n
            if it.kind == "table" { WBTable.fit(&it) }
        }
    }

    private func tableEdit(_ action: String) {
        guard selection.count == 1, let id = selection.first, var it = byId[id], it.kind == "table" else { return }
        WBTable.edit(&it, action, at: cellSel?.id == id ? cellSel : nil)
        if let c = cellSel, c.id == id {
            cellSel = WBCellRef(id: id, r: min(c.r, it.rows.count - 1), c: min(c.c, max(0, (it.rows.first?.count ?? 1) - 1)))
        }
        replace(it)
    }

    private func vote() {
        let list = selected.filter { $0.canVote }
        let all = list.allSatisfy { $0.votes.contains(me) }
        for var it in list {
            it.votes.removeAll { $0 == me }
            if !all { it.votes.append(me) }
            replace(it)
        }
    }

    private func toFront(_ front: Bool) {
        var z = front ? topZ() : lowZ()
        for id in selection.sorted() {
            guard var it = byId[id] else { continue }
            z += front ? 1 : -1
            it.z = z
            replace(it)
        }
    }

    private func duplicate() {
        var made: Set<String> = []
        var map: [String: String] = [:]
        for id in selection.sorted() {
            guard var it = byId[id], it.kind != "arrow" else { continue }
            let nid = WBGeometry.newId()
            map[id] = nid
            it.id = nid
            it.x += 24
            it.y += 24
            it.votes = []
            it.locked = false
            made.insert(add(it).id)
        }
        for id in selection.sorted() {
            guard var it = byId[id], it.kind == "arrow" else { continue }
            it.id = WBGeometry.newId()
            it.from = shifted(it.from, map)
            it.to = shifted(it.to, map)
            it.votes = []
            it.locked = false
            made.insert(add(it).id)
        }
        selection = made
        cellSel = nil
    }

    private func shifted(_ end: WBEnd?, _ map: [String: String]) -> WBEnd? {
        guard let end else { return nil }
        switch end {
        case .item(let id): return .item(map[id] ?? id)
        case .point(let p): return .point(CGPoint(x: p.x + 24, y: p.y + 24))
        }
    }

    /// Deletes the items (locked ones stay) and the arrows on them.
    private func remove(_ ids: Set<String>) {
        let map = byId
        let free = Set(ids.filter { map[$0]?.locked != true })
        var gone = free
        for it in items where it.kind == "arrow" {
            if let f = it.from?.itemId, free.contains(f) { gone.insert(it.id) }
            if let t = it.to?.itemId, free.contains(t) { gone.insert(it.id) }
        }
        items.removeAll { gone.contains($0.id) }
        for id in gone { queueDelete(id) }
        selection = selection.subtracting(gone)
        cellSel = nil
    }

    private func replace(_ it: WBItem) {
        guard let i = items.firstIndex(where: { $0.id == it.id }) else { return }
        items[i] = it
        queue(set: it)
    }

    private func saveText(_ edit: WBTextEdit, _ value: String) {
        textEdit = nil
        guard var it = byId[edit.id] else { return }
        if let c = edit.cell {
            guard it.kind == "table", c.r < it.rows.count, c.c < it.rows[c.r].count, it.rows[c.r][c.c] != value else { return }
            it.rows[c.r][c.c] = value
            WBTable.fit(&it)
            replace(it)
            return
        }
        guard it.text != value else { return }
        it.text = value
        // Words that no longer fit make the block taller, as on the server.
        if ["sticky", "rect", "ellipse", "diamond", "text"].contains(it.kind) {
            var least = it.h
            if it.kind == "text" { least = max(least, (it.fontSize * 1.35 + 8).rounded()) }
            it.h = max(least, WBGeometry.neededHeight(it))
        }
        replace(it)
    }

    private func saveEmbed(_ id: String, _ state: JSONValue) {
        guard var it = byId[id], it.kind == "embed", it.state != state else { return }
        if let data = try? state.encoded(), data.count > 16000 { return }
        it.state = state
        replace(it)
    }

    // MARK: - The view

    private func fit(in given: CGSize? = nil) {
        let size = given ?? canvasSize
        guard size.width > 0, size.height > 0 else { return }
        guard let b = WBGeometry.bounds(pageItems, byId) else {
            scale = 1
            offset = CGSize(width: size.width / 2, height: size.height / 2)
            return
        }
        let kw: CGFloat = (size.width - 60) / max(1, b.width)
        let kh: CGFloat = (size.height - 80) / max(1, b.height)
        let k: CGFloat = max(0.1, min(1.5, min(kw, kh)))
        scale = k
        offset = CGSize(width: size.width / 2 - b.midX * k, height: size.height / 2 - b.midY * k)
    }

    private func zoom(by factor: CGFloat) {
        let k = min(4, max(0.1, scale * factor))
        let c = CGPoint(x: canvasSize.width / 2, y: canvasSize.height / 2)
        offset = CGSize(width: c.x - (c.x - offset.width) * (k / scale), height: c.y - (c.y - offset.height) * (k / scale))
        scale = k
    }

    private func goPage(_ id: String) {
        guard id != page else { return }
        page = id
        selection = []
        cellSel = nil
        fit()
    }

    // MARK: - Pages

    private func namePage(_ target: WBPage?, _ input: String) async {
        let name = input.trimmingCharacters(in: .whitespacesAndNewlines)
        var list = pages
        var go: String?
        if let target {
            guard !name.isEmpty, let i = list.firstIndex(where: { $0.id == target.id }) else { return }
            list[i].name = name
        } else {
            let id = WBPage.freeId(list)
            list.append(WBPage(id: id, name: name.isEmpty ? "Page \(list.count + 1)" : name))
            go = id
        }
        if await sendPageOps([.object(["op": "pages", "pages": .array(list.map { $0.json })])]), let go { goPage(go) }
    }

    private func deletePage(_ p: WBPage) async {
        if await sendPageOps([.object(["op": "deletePage", "id": .string(p.id)])]), page == p.id || !pages.contains(where: { $0.id == page }) {
            page = firstPage
            selection = []
            fit()
        }
    }

    /// Page changes go after the item edits waiting to be saved.
    private func sendPageOps(_ ops: [JSONValue]) async -> Bool {
        await flush()
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/whiteboard/ops", json: .object(["id": .string(artifact.id), "ops": .array(ops)]))
            adopt(v, keepComments: true)
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    // MARK: - Export

    private var exportName: String {
        let base = title.isEmpty ? "Whiteboard" : title
        return pages.count > 1 ? base + " - " + pageName : base
    }

    /// The page as the server draws it (the same SVG the web exports).
    private func exportSVG() async {
        exportBusy = true
        defer { exportBusy = false }
        await flush()
        do {
            let url = try await store.rpc.download("api/artifacts/whiteboard/export", query: ["id": artifact.id, "page": page, "format": "svg"],
                                                   filename: exportName + ".svg", folder: "whiteboard")
            exported = ExportedFile(url: url)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The page drawn here as a PNG picture.
    @MainActor private func exportPNG() async {
        exportBusy = true
        defer { exportBusy = false }
        await flush()
        let list = pageItems
        let map = byId
        guard let b = WBGeometry.bounds(list, map) else {
            error = "This page is empty."
            return
        }
        let box = b.insetBy(dx: -40, dy: -40)
        let k = max(0.25, min(2, 8000 / max(box.width, box.height, 1)))
        let renderer = ImageRenderer(content: WBBoardPicture(items: list, byId: map, box: box))
        renderer.scale = k
        guard let cg = renderer.cgImage else {
            error = "The PNG could not be made."
            return
        }
        do {
            let url = try WBPictures.writePNG(cg, name: exportName)
            exported = ExportedFile(url: url)
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: - Saving, item by item

    private func queue(set item: WBItem) { queue(op: "set", item: item) }

    private func queue(op: String, item: WBItem) {
        var kind = op
        if op == "set", let prev = pending[item.id], prev["op"]?.string == "add" { kind = "add" }
        // A set sends the whole item (full): fields this app does not know come back as read.
        var body: [String: JSONValue] = ["op": .string(kind), "item": item.json]
        if kind == "set" { body["full"] = .bool(true) }
        pending[item.id] = .object(body)
        pendingOrder.removeAll { $0 == item.id }
        pendingOrder.append(item.id)
        schedule()
    }

    private func queueDelete(_ id: String) {
        let wasNew = pending[id]?["op"]?.string == "add"
        pendingOrder.removeAll { $0 == id }
        if wasNew {
            pending[id] = nil
        } else {
            pending[id] = .object(["op": "delete", "id": .string(id)])
            pendingOrder.append(id)
        }
        schedule()
    }

    private func schedule() {
        status = "Editing\u{2026}"
        flushTask?.cancel()
        flushTask = Task {
            try? await Task.sleep(nanoseconds: 500_000_000)
            if Task.isCancelled { return }
            await flush()
        }
    }

    private func flush() async {
        if inflight || pendingOrder.isEmpty { return }
        let ops: [JSONValue] = pendingOrder.compactMap { pending[$0] }
        pending = [:]
        pendingOrder = []
        inflight = true
        status = "Saving\u{2026}"
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/whiteboard/ops", json: .object(["id": .string(artifact.id), "ops": .array(ops)]))
            stamp = v["stamp"]?.string
            if pendingOrder.isEmpty && !busy { adopt(v, keepComments: true) } else if let a = v["artifact"], let i = ArtifactInfo(a) { info = i }
            status = "Saved"
        } catch {
            status = ""
            self.error = error.localizedDescription
        }
        inflight = false
        if !pendingOrder.isEmpty { schedule() }
    }

    // MARK: - Reading

    private func adopt(_ v: JSONValue, keepComments: Bool = false) {
        if let s = v["stamp"]?.string { stamp = s }
        if let a = v["artifact"], let i = ArtifactInfo(a) { info = i }
        if let b = v["board"] {
            if let list = b["items"]?.array { items = list.compactMap { WBItem($0) } }
            pages = WBPage.list(b)
            if !pages.contains(where: { $0.id == page }) { page = firstPage }
        }
        if let c = v["claim"] { claim = WBClaim(c) }
        if !keepComments, let list = v["comments"]?.array { comments = list.compactMap { WBComment($0) } }
        let ids = Set(items.map { $0.id })
        selection = selection.filter { ids.contains($0) }
        if let c = cellSel, !ids.contains(c.id) { cellSel = nil }
    }

    private func load() async {
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/whiteboard", query: ["id": artifact.id])
            adopt(v)
            loaded = true
        } catch {
            self.error = error.localizedDescription
            loaded = true
        }
    }

    private func poll() async {
        while !Task.isCancelled {
            // Every second while the agent works where the person can see it, as on the web.
            try? await Task.sleep(nanoseconds: claim != nil ? 1_000_000_000 : 2_500_000_000)
            if Task.isCancelled { return }
            await sendPresence()
            if inflight || !pendingOrder.isEmpty || busy || showComments { continue }
            var query: [String: String] = ["id": artifact.id]
            if let stamp { query["stamp"] = stamp }
            guard let v = try? await store.rpc.http("GET", "api/artifacts/whiteboard", query: query) else { continue }
            if v["same"]?.bool == true { continue }
            if inflight || !pendingOrder.isEmpty || busy { continue }
            adopt(v)
        }
    }

    /// What the person looks at (the page, the part of the board in view, the selection), for the
    /// agent's read; sent when it changes.
    private func sendPresence() async {
        guard canvasSize.width > 0, scale > 0 else { return }
        let x = Int((-offset.width / scale).rounded()), y = Int((-offset.height / scale).rounded())
        let w = Int((canvasSize.width / scale).rounded()), h = Int((canvasSize.height / scale).rounded())
        let sel = selection.sorted()
        let key = "\(page)|\(x),\(y),\(w),\(h)|" + sel.joined(separator: ",")
        guard key != sentPresence else { return }
        sentPresence = key
        let body: JSONValue = .object(["id": .string(artifact.id), "page": .string(page),
                                       "view": .object(["x": .number(Double(x)), "y": .number(Double(y)), "w": .number(Double(w)), "h": .number(Double(h))]),
                                       "selected": .array(sel.map { JSONValue.string($0) })])
        _ = try? await store.rpc.http("POST", "api/artifacts/whiteboard/presence", json: body)
    }

    private func reload() async {
        if let v = try? await store.rpc.http("GET", "api/artifacts/whiteboard", query: ["id": artifact.id]) { adopt(v) }
    }

    // MARK: - Comments, Ask, versions

    private func commentAct(_ body: [String: JSONValue]) async -> Bool {
        var json = body
        json["id"] = .string(artifact.id)
        json["name"] = .string(me)
        json["page"] = .string(page)
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/whiteboard/comment", json: .object(json))
            if let list = v["comments"]?.array { comments = list.compactMap { WBComment($0) } }
            stamp = nil
            if v["asked"]?.bool == true { status = "Vertex is on it\u{2026}" }
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask about the board (or the selected items) on this page; the Ask bar shows the error when it throws.
    private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        await flush()
        let ids: [JSONValue] = selection.sorted().map { JSONValue.string($0) }
        _ = try await store.rpc.http("POST", "api/artifacts/whiteboard/ask", json: .object(["id": .string(artifact.id), "text": .string(text), "items": .array(ids), "page": .string(page)]))
        status = "Vertex is drawing\u{2026}"
        stamp = nil
    }

    private func restore(_ version: Int) async {
        restoreVersion = nil
        await flush()
        do {
            _ = try await store.rpc.http("POST", "api/artifacts/whiteboard/restore", json: .object(["id": .string(artifact.id), "version": .number(Double(version))]))
            await reload()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Small helpers of the selection bar.
enum WBColors {
    /// A colour as #rrggbb (sRGB), for the "Any colour" picker.
    static func hex(of color: Color) -> String? {
        let cg = color.resolve(in: EnvironmentValues()).cgColor
        guard let srgb = CGColorSpace(name: CGColorSpace.sRGB),
              let c = cg.converted(to: srgb, intent: .defaultIntent, options: nil),
              let parts = c.components, parts.count >= 3 else { return nil }
        let v = parts.prefix(3).map { UInt32(max(0, min(255, (Double($0) * 255).rounded()))) }
        return WBPalette.hexString((v[0] << 16) | (v[1] << 8) | v[2])
    }

    static func routeLabel(_ route: String?) -> String {
        switch route {
        case "elbow": return "Elbow"
        case "curve": return "Curve"
        default: return "Straight"
        }
    }

    static func headSymbol(_ head: String?) -> String {
        switch head {
        case "both": return "arrow.left.and.right"
        case "start": return "arrow.left"
        case "none": return "minus"
        default: return "arrow.right"
        }
    }
}

/// Lines drawn on the board: arrows along their route, lines and pen strokes.
enum WBDraw {
    static func strokes(_ ctx: GraphicsContext, _ items: [WBItem], _ map: [String: WBItem], scale s: CGFloat, offset o: CGSize) {
        func sp(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * s + o.width, y: p.y * s + o.height) }
        for it in items {
            let color = WBPalette.line(it.color)
            let width = max(1, CGFloat(it.stroke) * s)
            if it.kind == "arrow" {
                let r = WBGeometry.route(it, map)
                arrow(ctx, r, head: it.head, dash: it.dash, color: color, width: width, stroke: it.stroke * Double(s), map: sp)
                if !it.text.isEmpty {
                    let mid = sp(r.middle)
                    let label = Text(WBText.attributed(it.text)).font(.system(size: max(6, 13 * s))).foregroundColor(WBPalette.text(it.color))
                    let resolved = ctx.resolve(label)
                    let size = resolved.measure(in: CGSize(width: 400, height: 100))
                    let bg = CGRect(x: mid.x - size.width / 2 - 6, y: mid.y - size.height / 2 - 3, width: size.width + 12, height: size.height + 6)
                    ctx.fill(Path(roundedRect: bg, cornerRadius: 5), with: .color(.white))
                    ctx.draw(resolved, at: mid)
                }
            } else {
                var path = Path()
                for (k, p) in it.points.enumerated() {
                    let q = sp(CGPoint(x: it.x + Double(p.x), y: it.y + Double(p.y)))
                    if k == 0 { path.move(to: q) } else { path.addLine(to: q) }
                }
                ctx.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            }
        }
    }

    /// An arrow along its route, dashed or not, with its heads.
    static func arrow(_ ctx: GraphicsContext, _ r: WBRoute, head: String?, dash: Bool, color: Color, width: CGFloat, stroke: Double,
                      map: (CGPoint) -> CGPoint) {
        let line = r.path(map)
        ctx.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round, dash: dash ? [width * 3, width * 2.5] : []))
        for h in r.heads(head) {
            let tip = map(h.tip)
            let (p1, p2) = WBGeometry.head(map(h.from), tip, stroke)
            var wings = Path()
            wings.move(to: p1)
            wings.addLine(to: tip)
            wings.addLine(to: p2)
            ctx.stroke(wings, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
        }
    }
}

/// Pictures on the board: uploads kept in the board (data: URLs) decoded once, and the export's PNG.
enum WBPictures {
    private static var cache: [String: UIImage] = [:]

    /// The picture of a data: URL (not an SVG drawing), or nil.
    static func image(_ src: String) -> UIImage? {
        guard src.hasPrefix("data:image/"), !src.hasPrefix("data:image/svg"), let comma = src.firstIndex(of: ",") else { return nil }
        let key = "\(src.count)-" + String(src.suffix(80))
        if let found = cache[key] { return found }
        guard let data = Data(base64Encoded: String(src[src.index(after: comma)...])), let img = UIImage(data: data) else { return nil }
        if cache.count > 60 { cache.removeAll() }
        cache[key] = img
        return img
    }

    /// The pixel size of an image's bytes.
    static func pixelSize(_ data: Data) -> CGSize? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Double, let h = props[kCGImagePropertyPixelHeight] as? Double else { return nil }
        return CGSize(width: w, height: h)
    }

    /// Writes a PNG to a temporary file named after the board.
    static func writePNG(_ image: CGImage, name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "exports", directoryHint: .isDirectory)
            .appending(path: "whiteboard", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: FilePaths.safeName(name, fallback: "Whiteboard") + ".png")
        try? FileManager.default.removeItem(at: url)
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else {
            throw HarnessError.badResponse("The PNG could not be written.")
        }
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else { throw HarnessError.badResponse("The PNG could not be written.") }
        return url
    }

    /// An agent's drawing (an SVG data: URL) as a page that shows it at its box.
    static func svgPage(_ src: String) -> String {
        let safe = src.replacingOccurrences(of: "\"", with: "%22")
        return "<!DOCTYPE html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>html,body{margin:0;height:100%;background:transparent}img{width:100%;height:100%;object-fit:contain;display:block}</style></head><body><img src=\"" + safe + "\" alt=\"\"></body></html>"
    }

    /// An embed's page with the vertexEmbed bridge (load, save, onLoad), as the web's sandbox:
    /// scripts and styles inline, no network; save posts to the app, which keeps the state.
    static func embedPage(_ html: String, state: JSONValue?) -> String {
        var stateText = "null"
        if let state, let data = try? state.encoded(), let s = String(data: data, encoding: .utf8) { stateText = s.replacingOccurrences(of: "<", with: "\\u003c") }
        let runtime = "(function(){var st=" + stateText + ";var ls=[];var copy=function(v){return v==null?null:JSON.parse(JSON.stringify(v));};"
            + "var api={load:function(){return copy(st);},save:function(o){try{var t=JSON.stringify(o);if(!o||typeof o!=='object'||t.length>16000)return false;st=JSON.parse(t);"
            + "window.webkit.messageHandlers.vxEmbed.postMessage(t);return true;}catch(e){return false;}},onLoad:function(f){if(typeof f==='function')ls.push(f);}};"
            + "window.vertexEmbed=api;window.appifactEmbed=api;})();"
        let csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"
        let head = "<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><script>" + runtime
            + "</script><style>html,body{margin:0;min-height:100%;font:14px/1.45 -apple-system,BlinkMacSystemFont,sans-serif;color:#1f1f1f;background:#fff}</style>"
        if let r = html.range(of: "<head[^>]*>", options: [.regularExpression, .caseInsensitive]) {
            return html.replacingCharacters(in: r, with: html[r] + head)
        }
        if let r = html.range(of: "<html[^>]*>", options: [.regularExpression, .caseInsensitive]) {
            return html.replacingCharacters(in: r, with: html[r] + "<head>" + head + "</head>")
        }
        return "<!DOCTYPE html><html><head>" + head + "</head><body>" + html + "</body></html>"
    }
}

/// A page of the board drawn without the editor around it, for the PNG export: the items in `box`
/// (board coordinates), one point a board unit.
struct WBBoardPicture: View {
    var items: [WBItem]
    var byId: [String: WBItem]
    var box: CGRect

    var body: some View {
        let o = CGSize(width: -box.minX, height: -box.minY)
        ZStack(alignment: .topLeading) {
            Color(hex: 0xFBFAF7)
            ForEach(WBGeometry.sorted(items.filter { !$0.isStroke })) { it in
                WBItemShape(item: it, scale: 1, live: false)
                    .frame(width: max(1, CGFloat(it.w)), height: max(1, CGFloat(it.h)))
                    .rotationEffect(.degrees(it.rot))
                    .position(x: CGFloat(it.x) + o.width + CGFloat(it.w) / 2, y: CGFloat(it.y) + o.height + CGFloat(it.h) / 2)
            }
            Canvas { ctx, _ in
                WBDraw.strokes(ctx, WBGeometry.sorted(items.filter { $0.isStroke }), byId, scale: 1, offset: o)
            }
        }
        .frame(width: box.width, height: box.height)
    }
}

/// One item drawn at its size on screen (the editor sets its frame and position). `live` shows
/// pictures from the web and embeds working; `active` lets the person use the embed.
struct WBItemShape: View {
    var item: WBItem
    var scale: CGFloat
    var live = true
    var active = false
    var onEmbedSave: (JSONValue) -> Void = { _ in }

    var body: some View {
        switch item.kind {
        case "sticky":
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 4 * scale).fill(Color.black.opacity(0.08)).offset(x: 2 * scale, y: 3 * scale)
                RoundedRectangle(cornerRadius: 4 * scale).fill(WBPalette.fill(item.color))
                words(item.rect, color: WBPalette.ink(item.color))
            }
        case "rect", "ellipse", "diamond":
            let outline = item.kind == "rect" ? (item.shape ?? "rect") : item.kind
            ZStack(alignment: .topLeading) {
                WBShapePath(shape: outline).fill(item.hollow ? Color.clear : WBPalette.fill(item.color))
                WBShapePath(shape: outline).stroke(WBPalette.line(item.color), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                if outline == "cylinder" {
                    WBShapePath(shape: outline, rim: true).stroke(WBPalette.line(item.color), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                }
                words(WBGeometry.textArea(item), color: item.hollow ? Color(hex: 0x1F1F1F) : WBPalette.ink(item.color))
            }
        case "text":
            if item.text.isEmpty {
                Text("Text")
                    .font(.system(size: max(4, CGFloat(item.fontSize) * scale)))
                    .foregroundStyle(Color.gray)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(4 * scale)
                    .contentShape(Rectangle())
            } else {
                Text(WBText.attributed(item.text))
                    .font(.system(size: max(4, CGFloat(item.fontSize) * scale)))
                    .foregroundStyle(WBPalette.text(item.color))
                    .multilineTextAlignment(Self.textAlignment(item.alignment))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Self.frameAlignment(item.alignment, top: true))
                    .padding(4 * scale)
                    .contentShape(Rectangle())
            }
        case "frame":
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 10 * scale).fill(Color.white)
                RoundedRectangle(cornerRadius: 10 * scale).stroke(WBPalette.line(item.color).opacity(0.55), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                Text(item.text.isEmpty ? "Section" : item.text)
                    .font(.system(size: max(4, 15 * scale), weight: .semibold))
                    .foregroundStyle(WBPalette.text(item.color))
                    .lineLimit(1)
                    .fixedSize()
                    .offset(x: 4 * scale, y: -24 * scale)
            }
        case "table":
            table
        case "embed":
            embed
        case "image":
            picture
        default:
            Color.clear
        }
    }

    static func textAlignment(_ a: String) -> TextAlignment {
        a == "left" ? .leading : a == "right" ? .trailing : .center
    }

    static func frameAlignment(_ a: String, top: Bool) -> Alignment {
        switch a {
        case "left": return top ? .topLeading : .leading
        case "right": return top ? .topTrailing : .trailing
        default: return top ? .top : .center
        }
    }

    /// The words of a block in `area` (board coordinates), centred up and down.
    private func words(_ area: CGRect, color: Color) -> some View {
        let ax = (area.minX - CGFloat(item.x)) * scale
        let ay = (area.minY - CGFloat(item.y)) * scale
        let left = item.alignment == "left"
        return Text(WBText.attributed(item.text))
            .font(.system(size: max(4, CGFloat(item.fontSize) * scale)))
            .foregroundStyle(color)
            .multilineTextAlignment(Self.textAlignment(item.alignment))
            .padding(.horizontal, (left ? 4 : 12) * scale)
            .padding(.vertical, 10 * scale)
            .frame(width: max(1, area.width * scale), height: max(1, area.height * scale), alignment: Self.frameAlignment(item.alignment, top: false))
            .clipped()
            .offset(x: ax, y: ay)
    }

    private static func numeric(_ s: String) -> Bool {
        s.trimmingCharacters(in: .whitespaces).range(of: "^[-+$\u{20AC}\u{00A3}]?\\s?\\d[\\d,.\\s]*%?$", options: .regularExpression) != nil
    }

    private var table: some View {
        let hs = WBTable.rowHeights(item)
        let fs = CGFloat(item.fontSize) * scale
        let grid = Color(hex: 0xE2DFD7)
        return ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 6 * scale).fill(Color.white)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(item.rows.enumerated()), id: \.offset) { ri, row in
                    HStack(spacing: 0) {
                        ForEach(Array(row.enumerated()), id: \.offset) { ci, cell in
                            let fill = item.fills["\(ri),\(ci)"]
                            let num = ri > 0 && Self.numeric(cell)
                            Text(WBText.attributed(cell))
                                .font(.system(size: max(4, fs), weight: ri == 0 ? .semibold : .regular))
                                .foregroundStyle(fill.map { WBPalette.ink($0) } ?? Color(hex: 0x1F1F1F))
                                .multilineTextAlignment(num ? .trailing : .leading)
                                .padding(.horizontal, 6 * scale)
                                .frame(width: max(1, CGFloat(ci < item.cols.count ? item.cols[ci] : 120) * scale),
                                       height: max(1, CGFloat(ri < hs.count ? hs[ri] : 30) * scale),
                                       alignment: num ? .trailing : .leading)
                                .background(fill.map { WBPalette.fill($0) } ?? (ri == 0 ? Color(hex: 0xF2F0EA) : Color.white))
                                .overlay(Rectangle().stroke(grid, lineWidth: 0.5))
                                .clipped()
                        }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 6 * scale))
            RoundedRectangle(cornerRadius: 6 * scale).stroke(Color(hex: 0xD8D5CC), lineWidth: 1)
        }
    }

    private var embed: some View {
        let bar = 26 * scale
        return ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 8 * scale).fill(Color.white)
            VStack(spacing: 0) {
                Text(String((item.text.isEmpty ? "Embed" : item.text).prefix(60)))
                    .font(.system(size: max(4, 12.5 * scale), weight: .semibold))
                    .foregroundStyle(Color(hex: 0x4A4D52))
                    .lineLimit(1)
                    .padding(.horizontal, 10 * scale)
                    .frame(maxWidth: .infinity, minHeight: bar, maxHeight: bar, alignment: .leading)
                    .background(Color(hex: 0xF2F0EA))
                if live {
                    WBEmbedWeb(html: WBPictures.embedPage(item.html, state: item.state), onSave: onEmbedSave)
                        .id(item.html)
                        .allowsHitTesting(active)
                } else {
                    Text("A small working page: open the board in Vertex to use it")
                        .font(.system(size: max(4, 13 * scale)))
                        .foregroundStyle(Color(hex: 0x8A8F98))
                        .multilineTextAlignment(.center)
                        .padding(12 * scale)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8 * scale))
            RoundedRectangle(cornerRadius: 8 * scale).stroke(Color(hex: 0xC9C6BE), lineWidth: 1)
        }
    }

    private var picture: some View {
        ZStack {
            Rectangle().fill(Color(hex: 0xECEAE4))
            if item.src.hasPrefix("https://"), let url = URL(string: item.src) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFit()
                    } else {
                        Image(systemName: "photo").foregroundStyle(.secondary)
                    }
                }
            } else if item.src.hasPrefix("data:image/svg") {
                if live {
                    ArtifactWebView(html: WBPictures.svgPage(item.src), connectors: nil)
                        .id(item.src.count)
                        .allowsHitTesting(false)
                } else {
                    Image(systemName: "scribble.variable").foregroundStyle(.secondary)
                }
            } else if let img = WBPictures.image(item.src) {
                Image(uiImage: img).resizable().scaledToFit()
            } else {
                Image(systemName: "photo").foregroundStyle(.secondary)
            }
            Rectangle().stroke(Color(hex: 0xC9C6BE), lineWidth: 1)
        }
        .accessibilityLabel(item.text.isEmpty ? "Image" : item.text)
    }
}

/// An embed's page in a web view: scripts run, nothing loads from the network, and what its
/// vertexEmbed.save keeps comes back to the editor.
#if os(iOS)
struct WBEmbedWeb: UIViewRepresentable {
    var html: String
    var onSave: (JSONValue) -> Void
    func makeCoordinator() -> WBEmbedBridge { WBEmbedBridge() }
    static func dismantleUIView(_ web: WKWebView, coordinator: WBEmbedBridge) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: WBEmbedBridge.name)
    }
    func makeUIView(context: Context) -> WKWebView {
        context.coordinator.onSave = onSave
        let web = WKWebView(frame: .zero, configuration: WBEmbedBridge.configuration(context.coordinator))
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.loadHTMLString(html, baseURL: nil)
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) { context.coordinator.onSave = onSave }
}
#else
struct WBEmbedWeb: NSViewRepresentable {
    var html: String
    var onSave: (JSONValue) -> Void
    func makeCoordinator() -> WBEmbedBridge { WBEmbedBridge() }
    static func dismantleNSView(_ web: WKWebView, coordinator: WBEmbedBridge) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: WBEmbedBridge.name)
    }
    func makeNSView(context: Context) -> WKWebView {
        context.coordinator.onSave = onSave
        let web = WKWebView(frame: .zero, configuration: WBEmbedBridge.configuration(context.coordinator))
        web.navigationDelegate = context.coordinator
        web.loadHTMLString(html, baseURL: nil)
        return web
    }
    func updateNSView(_ web: WKWebView, context: Context) { context.coordinator.onSave = onSave }
}
#endif

/// The embed's side of the bridge: its saves, and no navigation away from the page.
final class WBEmbedBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let name = "vxEmbed"
    var onSave: (JSONValue) -> Void = { _ in }

    @MainActor static func configuration(_ bridge: WBEmbedBridge) -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(bridge, name: name)
        return config
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, text.count <= 16000,
              let data = text.data(using: .utf8), let value = try? JSONValue.parse(data) else { return }
        onSave(value)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.navigationType == .other ? .allow : .cancel)
    }
}

struct WBDiamond: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.midX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.minX, y: rect.midY))
        p.closeSubpath()
        return p
    }
}

/// Writing the text of an item.
struct WBTextSheet: View {
    var initial: String
    var multiline: Bool
    var onSave: (String) -> Void
    var onCancel: () -> Void
    @State private var value = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Group {
                if multiline {
                    TextEditor(text: $value)
                        .focused($focused)
                        .padding(8)
                } else {
                    Form {
                        TextField("Text", text: $value)
                            .focused($focused)
                            .onSubmit { onSave(value) }
                    }
                }
            }
            .navigationTitle("Text")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { onSave(value) } }
            }
        }
        .onAppear { value = initial; focused = true }
    }
}

/// The comment threads of a board: a new one (on an item or a point), replies, resolve, and
/// @Vertex to call the agent in.
struct WBCommentsSheet: View {
    var comments: [WBComment]
    var items: [String: WBItem]
    var target: WBCommentTarget?
    var focus: String?
    var act: ([String: JSONValue]) async -> Bool
    var done: () -> Void
    @State private var draft = ""
    @State private var replies: [String: String] = [:]
    @State private var showResolved = false

    private var shown: [WBComment] {
        let list = comments.filter { showResolved || !$0.resolved || $0.id == focus }
        guard let focus else { return list }
        return list.filter { $0.id == focus } + list.filter { $0.id != focus }
    }

    var body: some View {
        NavigationStack {
            List {
                if let target {
                    Section {
                        TextField("Comment, or @Vertex to ask the agent", text: $draft, axis: .vertical)
                            .lineLimit(1...5)
                        Button("Comment") {
                            let text = draft
                            Task {
                                var body: [String: JSONValue] = ["action": "add", "text": .string(text)]
                                if let item = target.item { body["item"] = .string(item) }
                                if let p = target.point { body["x"] = .number(Double(p.x)); body["y"] = .number(Double(p.y)) }
                                if await act(body) { draft = "" }
                            }
                        }
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    } header: {
                        Text(targetLabel(target))
                    }
                }
                ForEach(shown) { c in
                    Section {
                        ForEach(c.messages) { m in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.author == "agent" ? "Vertex" : (m.name.isEmpty ? "You" : m.name))
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(m.author == "agent" ? Color(hex: 0xD97757) : Theme.ink)
                                Text(m.text).font(.callout).textSelection(.enabled)
                            }
                        }
                        if c.resolved {
                            Button("Reopen") { Task { _ = await act(["action": "reopen", "comment": .string(c.id)]) } }
                        } else {
                            TextField("Reply, or @Vertex", text: Binding(get: { replies[c.id] ?? "" }, set: { replies[c.id] = $0 }), axis: .vertical)
                                .lineLimit(1...4)
                            HStack {
                                Button("Reply") {
                                    let text = replies[c.id] ?? ""
                                    Task { if await act(["action": "reply", "comment": .string(c.id), "text": .string(text)]) { replies[c.id] = "" } }
                                }
                                .disabled((replies[c.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                Spacer()
                                Button("Resolve") { Task { _ = await act(["action": "resolve", "comment": .string(c.id)]) } }
                                Button("Delete", role: .destructive) { Task { _ = await act(["action": "delete", "comment": .string(c.id)]) } }
                            }
                            .buttonStyle(.borderless)
                        }
                    } header: {
                        Text(threadLabel(c) + (c.resolved ? " (resolved)" : ""))
                    }
                }
                if comments.isEmpty && target == nil {
                    Text("No comments yet. Pick the comment tool, then tap an item or a spot of the board.")
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Comments")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
                ToolbarItem(placement: .primaryAction) {
                    Toggle("Resolved", isOn: $showResolved)
                }
            }
        }
    }

    private func targetLabel(_ t: WBCommentTarget) -> String {
        if let id = t.item, let it = items[id] { return "On " + (it.text.isEmpty ? "this \(it.kind)" : "\"\(String(it.text.prefix(60)))\"") }
        return "On this spot of the board"
    }

    private func threadLabel(_ c: WBComment) -> String {
        if c.point != nil { return "On a spot of the board" }
        if let it = items[c.anchor] { return "On " + (it.text.isEmpty ? "a \(it.kind)" : "\"\(String(it.text.prefix(60)))\"") }
        return c.quote.isEmpty ? "On a removed item" : "On \"\(String(c.quote.prefix(60)))\""
    }
}
