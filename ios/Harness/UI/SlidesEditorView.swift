import SwiftUI

/// The native Slides editor (ArtifactKinds.swift), as Claude's Slides on the iPhone, iPad and Mac:
/// the filmstrip (a sidebar on a wide screen, a strip under the slide on a narrow one), the slide
/// drawn at scale with SwiftUI shapes and text, tap an element to select it and tap again to edit
/// its text, drag to move, the corner handle to resize; add, duplicate, delete and reorder slides,
/// speaker notes, the theme, Present (full screen paging), comments and Ask. It reads and writes
/// `api/artifacts/slides` (artifacts/kinds/slides.js) and polls like the web editor.
struct SlidesEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var info: ArtifactInfo?
    @State private var deck = SlideDeck()
    @State private var loaded = false
    @State private var comments: [SlideComment] = []
    @State private var templates: [String: Slide] = [:]
    @State private var themes: [SlideTheme] = []
    @State private var stamp: String?
    @State private var error: String?
    @State private var status = ""
    @State private var current: String?
    @State private var selected: String?
    @State private var pending: [PendingOp] = []
    @State private var flushing = false
    @State private var flushTask: Task<Void, Never>?
    @State private var liveId: String?
    @State private var liveRect: CGRect = .zero
    @State private var editingElement: SlideElement?
    @State private var presenting = false
    @State private var showComments = false
    @State private var asking = false
    /// The slide list at the left on a wide screen; the person can hide it.
    @AppStorage("slides.rail") private var showRail = false
    @State private var addingImage = false
    @State private var imageURL = "https://"
    @State private var addingVideo = false
    @State private var videoURL = "https://"
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var restoreVersion: Int?

    struct PendingOp {
        var key: String
        var op: JSONValue
    }

    private static let layouts: [(String, String)] = [("title", "Title"), ("title_body", "Title and body"), ("two_column", "Two columns"),
                                                     ("section", "Section"), ("image", "Image"), ("chart", "Chart"), ("blank", "Blank")]

    private var currentIndex: Int { deck.slides.firstIndex { $0.id == current } ?? 0 }
    private var currentSlide: Slide? { deck.slides.isEmpty ? nil : deck.slides[min(currentIndex, deck.slides.count - 1)] }
    private var selectedElement: SlideElement? { currentSlide?.elements.first { $0.id == selected } }
    private var title: String { info?.title ?? artifact.title }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(title)
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar { toolbar }
        }
        .task(id: artifact.id) { await load() }
        .task(id: "poll-" + artifact.id) { await poll() }
        .sheet(item: $editingElement) { e in
            SlideElementEditor(element: e, theme: deck.theme) { updated in
                replaceElement(updated)
                editingElement = nil
            } cancel: { editingElement = nil }
        }
        .sheet(isPresented: $showComments) {
            SlideCommentsView(comments: comments, slides: deck.slides, current: current ?? "", selected: selected,
                              act: { body in await commentAct(body) }, jump: { id in current = id; selected = nil })
                #if os(macOS)
                .frame(minWidth: 440, minHeight: 520)
                #endif
        }
        .fullScreenCover(isPresented: $presenting) {
            SlidesPresentView(deck: deck, start: currentIndex) { presenting = false }
        }
        .alert("Video from a link", isPresented: $addingVideo) {
            TextField("https://...", text: $videoURL)
            Button("Add") { addVideo(videoURL) }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A YouTube, Vimeo or video file link; it plays when the deck is opened on the web.") }
        .alert("Image from a link", isPresented: $addingImage) {
            TextField("https://...", text: $imageURL)
            Button("Add") { addImage(imageURL) }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Rename", isPresented: $renaming) {
            TextField("Title", text: $newTitle)
            Button("Rename") { Task { await rename(newTitle) } }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Restore this version?", isPresented: Binding(get: { restoreVersion != nil }, set: { if !$0 { restoreVersion = nil } }), titleVisibility: .visible) {
            Button("Restore version \(restoreVersion ?? 0)") { Task { await restore() } }
            Button("Cancel", role: .cancel) { restoreVersion = nil }
        } message: { Text("It becomes the newest version; nothing is lost.") }
        .accessibilityIdentifier("slides.editor")
    }

    // MARK: Layout

    @ViewBuilder private var content: some View {
        if !loaded, let error {
            ContentUnavailableView("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
        } else if !loaded {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(spacing: 0) {
                GeometryReader { geo in
                    if deck.slides.isEmpty {
                        emptyDeck
                            .frame(width: geo.size.width, height: geo.size.height)
                    } else if geo.size.width > 700 {
                        HStack(spacing: 0) {
                            if showRail {
                                sidebar.frame(width: 200)
                                Divider()
                            }
                            editorColumn
                        }
                    } else {
                        VStack(spacing: 0) {
                            editorColumn
                            if showRail {
                                Divider()
                                strip
                            }
                        }
                    }
                }
                .background(Theme.bg)
                .overlay(alignment: .top) {
                    VStack(spacing: 6) {
                        banner
                        ArtifactWorkingPill(artifactId: artifact.id)
                    }
                    .padding(.top, 6)
                }
                if asking {
                    ArtifactAskBar(artifactId: artifact.id,
                                   placeholder: selected != nil ? "Describe a change to the selection" : "Describe a change",
                                   onAsk: { text in try await ask(text) }, onClose: { asking = false })
                        .padding(.horizontal, 12).padding(.vertical, 6)
                }
                Divider()
                bottomBar
            }
        }
    }

    /// A deck without slides, as Claude's: an icon, the message and Add slide (the tips and the
    /// design system picker are in the chat beside it).
    /// The slide before or after the current one, for the pager shown while the list is hidden.
    private func go(_ step: Int) {
        let i = min(max(0, currentIndex + step), deck.slides.count - 1)
        guard deck.slides.indices.contains(i) else { return }
        current = deck.slides[i].id
        selected = nil
    }

    private var emptyDeck: some View {
        VStack(spacing: 16) {
                Image(systemName: "rectangle.on.rectangle")
                    .font(.system(size: 34, weight: .light))
                    .foregroundStyle(Theme.secondary)
                Text("This presentation has no slides yet. Add one, or let the agent add some.")
                    .font(.callout)
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                Menu {
                    layoutButtons
                } label: {
                    Label("Add slide", systemImage: "plus")
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(Theme.sunken, in: Capsule())
                }
                .accessibilityIdentifier("slides.addFirst")
            }
        .padding(24)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// The bottom toolbar: text, image, video, table, shapes, comment, Ask.
    private var bottomBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 18) {
                if !deck.slides.isEmpty {
                    Button { showRail.toggle() } label: { Image(systemName: "sidebar.left") }
                        .accessibilityLabel(showRail ? "Hide the slide list" : "Show the slide list")
                        .help(showRail ? "Hide the slide list" : "Show the slide list")
                    if !showRail {
                        Button { go(-1) } label: { Image(systemName: "chevron.left") }
                            .disabled(currentIndex <= 0)
                            .accessibilityLabel("Previous slide")
                        Text("\(min(currentIndex, deck.slides.count - 1) + 1) / \(deck.slides.count)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(Theme.secondary)
                        Button { go(1) } label: { Image(systemName: "chevron.right") }
                            .disabled(currentIndex >= deck.slides.count - 1)
                            .accessibilityLabel("Next slide")
                    }
                }
                Button { addText() } label: { Image(systemName: "textformat") }
                    .accessibilityLabel("Text")
                    .help("Text")
                Button { imageURL = "https://"; addingImage = true } label: { Image(systemName: "photo") }
                    .accessibilityLabel("Image")
                    .help("Image")
                Button { videoURL = "https://"; addingVideo = true } label: { Image(systemName: "play.rectangle") }
                    .accessibilityLabel("Video")
                    .help("Video")
                Button { addTable() } label: { Image(systemName: "tablecells") }
                    .accessibilityLabel("Table")
                    .help("Table")
                Menu {
                    Button { addShape("rect") } label: { Label("Rectangle", systemImage: "rectangle.fill") }
                    Button { addShape("round") } label: { Label("Rounded rectangle", systemImage: "app.fill") }
                    Button { addShape("ellipse") } label: { Label("Ellipse", systemImage: "circle.fill") }
                    Button { addShape("line") } label: { Label("Line", systemImage: "line.diagonal") }
                    Button { addChart() } label: { Label("Chart", systemImage: "chart.bar") }
                } label: { Image(systemName: "square.on.circle") }
                    .accessibilityLabel("Shapes")
                Divider().frame(height: 20)
                Button { showComments = true } label: {
                    Image(systemName: comments.contains { !$0.resolved } ? "text.bubble.fill" : "text.bubble")
                }
                .accessibilityLabel("Comment")
                .help("Comment")
                ArtifactAskButton(action: { asking.toggle() })
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
        }
        .buttonStyle(.borderless)
        .font(.system(size: 17))
        .background(.bar)
    }

    @ViewBuilder private var banner: some View {
        if let error {
            HStack {
                Text(error).font(.footnote).lineLimit(3)
                Spacer()
                Button("Dismiss") { self.error = nil }.font(.footnote)
            }
            .padding(10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
            .padding(8)
        }
    }

    private var editorColumn: some View {
        VStack(spacing: 0) {
            stage
            Divider()
            notesField
        }
    }

    private var stage: some View {
        GeometryReader { g in
            let scale = max(0.05, min((g.size.width - 24) / 1600, (g.size.height - 24) / 900))
            ZStack {
                Color.gray.opacity(0.08)
                    .contentShape(Rectangle())
                    .onTapGesture { selected = nil }
                if let slide = currentSlide {
                    SlideCanvas(slide: slide, theme: deck.theme, scale: scale, interactive: true, selected: selected,
                                liveId: liveId, liveRect: liveRect,
                                tap: { e in tapElement(e) },
                                tapBackground: { selected = nil },
                                drag: { e, t, ended, resize in dragElement(e, t, ended: ended, resize: resize, scale: scale) })
                        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
                }
            }
            .frame(width: g.size.width, height: g.size.height)
        }
        .frame(minHeight: 200)
    }

    private var notesField: some View {
        TextField("Speaker notes", text: Binding(
            get: { currentSlide?.notes ?? "" },
            set: { setNotes($0) }), axis: .vertical)
            .lineLimit(2...5)
            .font(.callout)
            .textFieldStyle(.plain)
            .padding(10)
            .accessibilityIdentifier("slides.notes")
    }

    private var sidebar: some View {
        List {
            ForEach(Array(deck.slides.enumerated()), id: \.element.id) { pair in
                thumb(pair.element, index: pair.offset, width: 150)
                    .listRowBackground(Color.clear)
            }
            .onMove { from, to in moveSlides(from: from, to: to) }
            Menu {
                layoutButtons
            } label: {
                Label("New slide", systemImage: "plus")
            }
            .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .accessibilityIdentifier("slides.strip")
    }

    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(deck.slides.enumerated()), id: \.element.id) { pair in
                    thumb(pair.element, index: pair.offset, width: 96)
                }
                Menu {
                    layoutButtons
                } label: {
                    Image(systemName: "plus").frame(width: 44, height: 54)
                        .background(RoundedRectangle(cornerRadius: 6).strokeBorder(Color.gray.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [4])))
                }
            }
            .padding(8)
        }
        .frame(height: 80)
        .accessibilityIdentifier("slides.strip")
    }

    private func thumb(_ slide: Slide, index: Int, width: CGFloat) -> some View {
        let on = slide.id == (currentSlide?.id ?? "")
        let open = comments.filter { !$0.resolved && $0.slide == slide.id }.count
        return HStack(alignment: .top, spacing: 4) {
            if width > 100 {
                Text("\(index + 1)").font(.caption2).foregroundStyle(.secondary).frame(width: 16, alignment: .trailing)
            }
            SlideCanvas(slide: slide, theme: deck.theme, scale: width / 1600)
                .clipShape(RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(on ? Color.orange : Color.gray.opacity(0.35), lineWidth: on ? 2 : 1))
                .overlay(alignment: .bottomLeading) {
                    if open > 0 {
                        Text("\(open)").font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 5).background(Capsule().fill(Color.orange)).padding(3)
                    }
                }
        }
        .contentShape(Rectangle())
        .onTapGesture { current = slide.id; selected = nil }
        .contextMenu {
            Button { duplicateSlide(slide) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
            if index > 0 { Button { moveSlides(from: IndexSet(integer: index), to: index - 1) } label: { Label("Move up", systemImage: "arrow.up") } }
            if index < deck.slides.count - 1 { Button { moveSlides(from: IndexSet(integer: index), to: index + 2) } label: { Label("Move down", systemImage: "arrow.down") } }
            if deck.slides.count > 1 { Button(role: .destructive) { deleteSlide(slide) } label: { Label("Delete slide", systemImage: "trash") } }
        }
        .accessibilityIdentifier("slides.thumb")
    }

    @ViewBuilder private var layoutButtons: some View {
        ForEach(Self.layouts, id: \.0) { item in
            Button(item.1) { addSlide(layout: item.0) }
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if !embedded {
            ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if !status.isEmpty {
                Text(status).font(.caption).foregroundStyle(.secondary)
            }
            if let e = selectedElement {
                if e.isTexty {
                    Button { editingElement = e } label: { Label("Edit text", systemImage: "character.cursor.ibeam") }
                }
                Button(role: .destructive) { deleteElement(e) } label: { Label("Delete element", systemImage: "trash") }
            }
            Menu {
                Menu("New slide") { layoutButtons }
                Button { addText() } label: { Label("Text box", systemImage: "textformat") }
                Button { addShape("rect") } label: { Label("Rectangle", systemImage: "rectangle.fill") }
                Button { addShape("ellipse") } label: { Label("Ellipse", systemImage: "circle.fill") }
                Button { addChart() } label: { Label("Chart", systemImage: "chart.bar") }
                Button { imageURL = "https://"; addingImage = true } label: { Label("Image from a link", systemImage: "photo") }
            } label: { Label("Add", systemImage: "plus") }
            Menu {
                ForEach(themes, id: \.name) { t in
                    Button { setTheme(t.name) } label: {
                        Text((deck.theme.name == t.name ? "\u{2713} " : "") + t.name.capitalized)
                    }
                }
            } label: { Label("Theme", systemImage: "paintpalette") }
            Button { showComments = true } label: {
                Label("Comments", systemImage: comments.contains { !$0.resolved } ? "text.bubble.fill" : "text.bubble")
            }
            Button { Task { await flush(); presenting = true } } label: { Label("Present", systemImage: "play.fill") }
                .accessibilityIdentifier("slides.present")
            Menu {
                Button { newTitle = title; renaming = true } label: { Label("Rename", systemImage: "pencil") }
                Section("Versions") {
                    ForEach(Array((info?.versions ?? []).reversed())) { v in
                        Button {
                            if v.number != info?.version { restoreVersion = v.number }
                        } label: {
                            Text("Version \(v.number)" + (v.number == info?.version ? " (current)" : "") + (v.label.isEmpty ? "" : ": " + v.label))
                        }
                    }
                }
            } label: { Label("More", systemImage: "ellipsis.circle") }
        }
    }

    // MARK: Interaction

    private func tapElement(_ e: SlideElement) {
        if selected == e.id && e.isTexty { editingElement = e } else { selected = e.id }
    }

    private func dragElement(_ e: SlideElement, _ t: CGSize, ended: Bool, resize: Bool, scale: CGFloat) {
        let dx = Double(t.width / scale), dy = Double(t.height / scale)
        var r = CGRect(x: e.x, y: e.y, width: e.w, height: e.h)
        if resize {
            r.size.width = max(20, e.w + dx); r.size.height = max(20, e.h + dy)
        } else {
            r.origin.x = e.x + dx; r.origin.y = e.y + dy
        }
        if ended {
            liveId = nil
            var next = e
            next.x = Double(r.origin.x).rounded(); next.y = Double(r.origin.y).rounded()
            next.w = Double(r.size.width).rounded(); next.h = Double(r.size.height).rounded()
            replaceElement(next)
        } else {
            selected = e.id
            liveId = e.id
            liveRect = r
        }
    }

    // MARK: Edits (applied here at once, sent in batches)

    private func queue(_ op: JSONValue, key: String? = nil) {
        if let key { pending.removeAll { $0.key == key } }
        pending.append(PendingOp(key: key ?? SlidesText.newId("k"), op: op))
        status = "Editing\u{2026}"
        flushTask?.cancel()
        flushTask = Task {
            try? await Task.sleep(nanoseconds: 600_000_000)
            if Task.isCancelled { return }
            await flush()
        }
    }

    private func updateSlide(_ id: String, _ change: (inout Slide) -> Void) {
        guard let i = deck.slides.firstIndex(where: { $0.id == id }) else { return }
        change(&deck.slides[i])
    }

    private func replaceElement(_ e: SlideElement) {
        guard let s = currentSlide else { return }
        updateSlide(s.id) { slide in
            if let i = slide.elements.firstIndex(where: { $0.id == e.id }) { slide.elements[i] = e }
        }
        queue(["op": "set_element", "slide": .string(s.id), "element": e.json], key: "e:" + s.id + ":" + e.id)
    }

    private func addElement(_ e: SlideElement) {
        guard let s = currentSlide else { return }
        updateSlide(s.id) { $0.elements.append(e) }
        queue(["op": "add_element", "slide": .string(s.id), "element": e.json])
        selected = e.id
    }

    private func deleteElement(_ e: SlideElement) {
        guard let s = currentSlide else { return }
        updateSlide(s.id) { slide in slide.elements.removeAll { $0.id == e.id } }
        queue(["op": "delete_element", "slide": .string(s.id), "id": .string(e.id)])
        selected = nil
    }

    private func addText() {
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "text", x: 400, y: 380, w: 800, h: 140, text: "Text", style: ["size": 40]))
    }

    private func addShape(_ shape: String) {
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "shape", x: 650, y: 300, w: 300, h: 300, text: "",
                                style: ["shape": .string(shape), "fill": "accent", "color": "#ffffff", "align": "center", "size": 32]))
    }

    private func addChart() {
        let chart: JSONValue = ["kind": "bar", "title": "Chart", "labels": ["A", "B", "C", "D"], "series": [["name": "Series 1", "values": [4, 7, 3, 6]]]]
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "chart", x: 300, y: 220, w: 1000, h: 560, chart: chart))
    }

    private func addImage(_ link: String) {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.hasPrefix("https://") || url.hasPrefix("http://"), url.count > 10 else { error = "Give an image address that starts with https://."; return }
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "image", x: 400, y: 150, w: 800, h: 600, src: url))
    }

    private func addVideo(_ link: String) {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.hasPrefix("https://"), url.count > 10 else { error = "Give a video address that starts with https://."; return }
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "video", x: 320, y: 135, w: 960, h: 540, src: url))
    }

    private func addTable() {
        let rows: [[String]] = [["Column 1", "Column 2", "Column 3"], ["", "", ""], ["", "", ""]]
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "table", x: 200, y: 250, w: 1200, h: 400, style: ["size": 28], rows: rows))
    }

    private func addSlide(layout: String) {
        let base = templates[layout] ?? Slide(id: "x", layout: layout, elements: [], notes: "")
        insertSlide(base.renewed(), after: currentSlide?.id)
    }

    private func duplicateSlide(_ slide: Slide) { insertSlide(slide.renewed(), after: slide.id) }

    private func insertSlide(_ slide: Slide, after: String?) {
        let at = after.flatMap { a in deck.slides.firstIndex { $0.id == a } }.map { $0 + 1 } ?? 0
        deck.slides.insert(slide, at: at)
        queue(["op": "insert_slide", "after": after.json, "slide": slide.json])
        current = slide.id
        selected = nil
    }

    private func deleteSlide(_ slide: Slide) {
        guard deck.slides.count > 1, let i = deck.slides.firstIndex(where: { $0.id == slide.id }) else { return }
        deck.slides.remove(at: i)
        queue(["op": "delete_slide", "id": .string(slide.id)])
        if current == slide.id { current = deck.slides[max(0, i - 1)].id }
    }

    private func moveSlides(from: IndexSet, to: Int) {
        deck.slides.move(fromOffsets: from, toOffset: to)
        for i in from {
            guard i < deck.slides.count else { continue }
            // The slide that moved, wherever it landed: tell the server what it now follows.
            let moved = to > i ? to - 1 : to
            guard moved >= 0, moved < deck.slides.count else { continue }
            let s = deck.slides[moved]
            let after: String? = moved > 0 ? deck.slides[moved - 1].id : nil
            queue(["op": "move_slide", "id": .string(s.id), "after": after.json])
        }
    }

    private func setNotes(_ text: String) {
        guard let s = currentSlide, s.notes != text else { return }
        updateSlide(s.id) { $0.notes = text }
        queue(["op": "set_notes", "slide": .string(s.id), "notes": .string(text)], key: "n:" + s.id)
    }

    private func setTheme(_ name: String) {
        guard let t = themes.first(where: { $0.name == name }) else { return }
        deck.theme = t
        queue(["op": "set_theme", "theme": .string(name)], key: "theme")
    }

    // MARK: Server

    private func adopt(_ v: JSONValue) {
        if let s = v["stamp"]?.string { stamp = s }
        if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
        if v["deck"] != nil { deck = SlideDeck(v["deck"]) }
        if let list = v["comments"]?.array { comments = list.compactMap { SlideComment($0) } }
        if let t = v["templates"]?.object {
            var out: [String: Slide] = [:]
            for (k, value) in t { if let s = Slide(value) { out[k] = s } }
            templates = out
        }
        if let t = v["themes"]?.object {
            themes = t.values.map { SlideTheme($0) }.sorted { $0.name < $1.name }
        }
        if !deck.slides.contains(where: { $0.id == current }) { current = deck.slides.first?.id }
        if let sel = selected {
            let still = currentSlide?.elements.contains(where: { $0.id == sel }) ?? false
            if !still { selected = nil }
        }
        loaded = true
    }

    private func load() async {
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/slides", query: ["id": artifact.id])
            adopt(v)
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Read again every 2.5 s: the agent's edits and replies show while the person works.
    private func poll() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if Task.isCancelled { return }
            guard loaded, pending.isEmpty, !flushing, liveId == nil, editingElement == nil, let stamp else { continue }
            if let v = try? await store.rpc.http("GET", "api/artifacts/slides", query: ["id": artifact.id, "stamp": stamp]) {
                if v["same"]?.bool == true || !pending.isEmpty || flushing || liveId != nil { continue }
                adopt(v)
            }
        }
    }

    private func flush() async {
        if flushing || pending.isEmpty { return }
        let ops = pending.map { $0.op }
        pending.removeAll()
        flushing = true
        status = "Saving\u{2026}"
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/slides/ops", json: ["id": .string(artifact.id), "ops": .array(ops)])
            if pending.isEmpty && liveId == nil {
                adopt(v)
            } else {
                if let s = v["stamp"]?.string { stamp = s }
                if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
            }
            status = "Saved"
        } catch {
            self.error = error.localizedDescription
            status = ""
        }
        flushing = false
        if !pending.isEmpty { await flush() }
    }

    private func commentAct(_ body: [String: JSONValue]) async -> Bool {
        var input = body
        input["id"] = .string(artifact.id)
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/slides/comment", json: .object(input))
            if let list = v["comments"]?.array { comments = list.compactMap { SlideComment($0) } }
            stamp = nil
            await load()
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask about the deck, the current slide and the selected element; the Ask bar shows the error.
    private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        await flush()
        var body: [String: JSONValue] = ["id": .string(artifact.id), "text": .string(text)]
        if let c = currentSlide?.id { body["slide"] = .string(c) }
        if let s = selected { body["element"] = .string(s) }
        _ = try await store.rpc.http("POST", "api/artifacts/slides/ask", json: .object(body))
        status = "Vertex is editing\u{2026}"
    }

    private func rename(_ t: String) async {
        let name = t.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        await flush()
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/slides/ops", json: ["id": .string(artifact.id), "title": .string(name), "ops": []])
            if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func restore() async {
        guard let n = restoreVersion else { return }
        restoreVersion = nil
        await flush()
        do {
            _ = try await store.rpc.http("POST", "api/artifacts/slides/restore", json: ["id": .string(artifact.id), "version": .number(Double(n))])
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - The slide

/// A slide drawn at a scale (1600 x 900 points times `scale`). Interactive on the stage: tap,
/// drag and the corner handle of the selected element report to the editor.
struct SlideCanvas: View {
    var slide: Slide
    var theme: SlideTheme
    var scale: CGFloat
    var interactive = false
    var selected: String? = nil
    var liveId: String? = nil
    var liveRect: CGRect = .zero
    var tap: (SlideElement) -> Void = { _ in }
    var tapBackground: () -> Void = {}
    /// (element, translation, ended, resize)
    var drag: (SlideElement, CGSize, Bool, Bool) -> Void = { _, _, _, _ in }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Rectangle().fill(theme.bgColor)
                .frame(width: 1600 * scale, height: 900 * scale)
                .onTapGesture { tapBackground() }
            ForEach(slide.elements) { e in
                let r = rect(e)
                SlideElementBody(element: e, theme: theme, scale: scale, placeholder: interactive)
                    .frame(width: max(1, r.width * scale), height: max(1, r.height * scale))
                    .overlay {
                        if interactive && selected == e.id {
                            Rectangle().strokeBorder(Color.accentColor, lineWidth: 2)
                        }
                    }
                    .contentShape(Rectangle())
                    .onTapGesture { tap(e) }
                    .gesture(DragGesture(minimumDistance: 4)
                        .onChanged { g in drag(e, g.translation, false, false) }
                        .onEnded { g in drag(e, g.translation, true, false) })
                    .position(x: r.midX * scale, y: r.midY * scale)
            }
            if interactive, let e = slide.elements.first(where: { $0.id == selected }) {
                let r = rect(e)
                Circle()
                    .fill(Color.white)
                    .overlay(Circle().strokeBorder(Color.accentColor, lineWidth: 2))
                    .frame(width: 22, height: 22)
                    .contentShape(Rectangle().inset(by: -10))
                    .gesture(DragGesture(minimumDistance: 1)
                        .onChanged { g in drag(e, g.translation, false, true) }
                        .onEnded { g in drag(e, g.translation, true, true) })
                    .position(x: r.maxX * scale, y: r.maxY * scale)
                    .accessibilityLabel("Resize")
            }
        }
        .frame(width: 1600 * scale, height: 900 * scale, alignment: .topLeading)
        .clipped()
        .allowsHitTesting(interactive)
        .environment(\.colorScheme, .light)
    }

    private func rect(_ e: SlideElement) -> CGRect {
        if e.id == liveId { return liveRect }
        return CGRect(x: e.x, y: e.y, width: e.w, height: e.h)
    }
}

/// One element: text (with bullets), a shape, an image or a chart.
struct SlideElementBody: View {
    var element: SlideElement
    var theme: SlideTheme
    var scale: CGFloat
    var placeholder = false

    var body: some View {
        switch element.kind {
        case "image":
            SlideImage(src: element.src)
        case "chart":
            SlidesChart(chart: element.chart, color: theme.fgColor, scale: scale)
        case "video":
            SlideVideo(src: element.src, scale: scale)
        case "table":
            SlideTable(rows: element.rows, theme: theme, scale: scale, size: element.size)
        case "shape":
            ZStack {
                shapeFill
                textBody
            }
        default:
            textBody
                .background(element.fill(theme) ?? Color.clear)
        }
    }

    @ViewBuilder private var shapeFill: some View {
        let c = element.fill(theme) ?? theme.accentColor
        switch element.shape {
        case "ellipse": Ellipse().fill(c)
        case "round": RoundedRectangle(cornerRadius: 32 * scale).fill(c)
        case "line":
            VStack(spacing: 0) {
                Rectangle().fill(c).frame(height: max(1, CGFloat(element.h) / 8 * scale))
                Spacer(minLength: 0)
            }
        default: Rectangle().fill(c)
        }
    }

    private var lines: [String] {
        element.text.components(separatedBy: "<br>").filter { !SlidesText.plain($0).trimmingCharacters(in: .whitespaces).isEmpty || element.list == nil }
    }

    private var styledText: Text {
        var out = Text("")
        let all = lines
        for (i, line) in all.enumerated() {
            if i > 0 { out = out + Text("\n") }
            if element.list == "bullet" { out = out + Text("\u{2022}  ").foregroundColor(theme.accentColor) }
            if element.list == "number" { out = out + Text("\(i + 1).  ").foregroundColor(theme.accentColor) }
            out = out + SlidesText.styled(line)
        }
        return out
    }

    private var hAlign: Alignment {
        let v = element.style["valign"]?.string ?? (element.kind == "shape" ? "middle" : "top")
        let vertical: VerticalAlignment = v == "middle" ? .center : v == "bottom" ? .bottom : .top
        switch element.align {
        case "center": return Alignment(horizontal: .center, vertical: vertical)
        case "right": return Alignment(horizontal: .trailing, vertical: vertical)
        default: return Alignment(horizontal: .leading, vertical: vertical)
        }
    }

    private var textAlign: TextAlignment {
        switch element.align {
        case "center": return .center
        case "right": return .trailing
        default: return .leading
        }
    }

    @ViewBuilder private var textBody: some View {
        let empty = SlidesText.plain(element.text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let font = Font.system(size: max(1, CGFloat(element.size) * scale), weight: element.bold ? .bold : .regular, design: theme.design)
        Group {
            if empty && placeholder && element.kind == "text" {
                Text(element.role == "title" ? "Tap to add title" : element.role == "subtitle" ? "Tap to add subtitle" : "Tap to add text")
                    .opacity(0.38)
            } else if empty {
                Text("")
            } else {
                styledText
            }
        }
        .font(element.italic ? font.italic() : font)
        .foregroundColor(element.color(theme))
        .multilineTextAlignment(textAlign)
        .lineSpacing(CGFloat(element.size) * scale * 0.15)
        .padding(.horizontal, 10 * scale)
        .padding(.vertical, 6 * scale)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: hAlign)
        .clipped()
    }
}

/// A video element: a dark frame with a play mark and the video's host (it plays on the web).
struct SlideVideo: View {
    var src: String
    var scale: CGFloat

    var body: some View {
        ZStack {
            Rectangle().fill(Color.black.opacity(0.85))
            VStack(spacing: 10 * scale) {
                Image(systemName: "play.circle.fill")
                    .font(.system(size: max(8, 96 * scale)))
                    .foregroundStyle(Color.white.opacity(0.9))
                Text(URL(string: src)?.host ?? "Video")
                    .font(.system(size: max(4, 24 * scale)))
                    .foregroundStyle(Color.white.opacity(0.7))
                    .lineLimit(1)
            }
        }
        .accessibilityLabel("Video")
    }
}

/// A table element: rows of plain cells, the first row as the header.
struct SlideTable: View {
    var rows: [[String]]
    var theme: SlideTheme
    var scale: CGFloat
    var size: Double

    var body: some View {
        let columns = max(1, rows.map { $0.count }.max() ?? 1)
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                HStack(spacing: 0) {
                    ForEach(0..<columns, id: \.self) { c in
                        Text(c < row.count ? row[c] : "")
                            .font(.system(size: max(1, CGFloat(size) * scale), weight: r == 0 ? .semibold : .regular, design: theme.design))
                            .foregroundColor(theme.fgColor)
                            .lineLimit(2)
                            .padding(.horizontal, 10 * scale)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                            .background(r == 0 ? theme.accentColor.opacity(0.14) : Color.clear)
                            .overlay(Rectangle().stroke(theme.fgColor.opacity(0.25), lineWidth: max(0.5, 2 * scale)))
                    }
                }
            }
        }
    }
}

struct SlideImage: View {
    var src: String

    var body: some View {
        if let image = SlidesText.dataImage(src) {
            Image(uiImage: image).resizable().scaledToFit()
        } else if src.hasPrefix("https://") || src.hasPrefix("http://"), let url = URL(string: src) {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFit()
                } else {
                    Color.gray.opacity(0.15).overlay(Image(systemName: "photo").foregroundStyle(.secondary))
                }
            }
        } else {
            Color.gray.opacity(0.15).overlay(Image(systemName: "photo").foregroundStyle(.secondary))
        }
    }
}

/// A Docs chart (bar, line, area, pie) drawn natively, as chartSvg draws it on the web.
struct SlidesChart: View {
    var chart: JSONValue?
    var color: Color
    var scale: CGFloat

    private static let palette: [Color] = [Color(slidesHex: "#3b6fd8") ?? .blue, Color(slidesHex: "#e07a2e") ?? .orange, Color(slidesHex: "#2f9e6e") ?? .green,
                                           Color(slidesHex: "#c2417a") ?? .pink, Color(slidesHex: "#7a5af5") ?? .purple, Color(slidesHex: "#c9a227") ?? .yellow]

    private var kind: String { chart?["kind"]?.string ?? "bar" }
    private var labels: [String] { (chart?["labels"]?.array ?? []).map { $0.string ?? "" } }
    private var series: [[Double]] {
        (chart?["series"]?.array ?? []).map { s in (s["values"]?.array ?? []).map { $0.double ?? 0 } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4 * scale) {
            if let t = chart?["title"]?.string, !t.isEmpty {
                Text(t).font(.system(size: max(1, 26 * scale), weight: .semibold)).foregroundColor(color)
            }
            Canvas { ctx, size in draw(ctx, size) }
        }
        .padding(8 * scale)
    }

    private func draw(_ ctx: GraphicsContext, _ size: CGSize) {
        let all = series
        guard !all.isEmpty, size.width > 4, size.height > 4 else { return }
        if kind == "pie" {
            let values = (all.first ?? []).map { max(0, $0) }
            let total = max(0.0001, values.reduce(0, +))
            let r = min(size.width, size.height) / 2
            let c = CGPoint(x: size.width / 2, y: size.height / 2)
            var angle = -Double.pi / 2
            for (i, v) in values.enumerated() {
                let next = angle + v / total * 2 * Double.pi
                var p = Path()
                p.move(to: c)
                p.addArc(center: c, radius: r, startAngle: .radians(angle), endAngle: .radians(next), clockwise: false)
                p.closeSubpath()
                ctx.fill(p, with: .color(Self.palette[i % Self.palette.count]))
                angle = next
            }
            return
        }
        let flat = all.flatMap { $0 }
        let top = max(0, flat.max() ?? 0), bottom = min(0, flat.min() ?? 0)
        let span = max(0.0001, top - bottom)
        let n = max(1, labels.count)
        let step = size.width / CGFloat(n)
        func y(_ v: Double) -> CGFloat { size.height - CGFloat((v - bottom) / span) * size.height }
        var base = Path()
        base.move(to: CGPoint(x: 0, y: y(0)))
        base.addLine(to: CGPoint(x: size.width, y: y(0)))
        ctx.stroke(base, with: .color(color.opacity(0.3)), lineWidth: 1)
        if kind == "bar" {
            let w = step * 0.72 / CGFloat(all.count)
            for (k, values) in all.enumerated() {
                for (i, v) in values.enumerated() where i < n {
                    let x = step * CGFloat(i) + step * 0.14 + w * CGFloat(k)
                    let y0 = y(max(0, v)), y1 = y(min(0, v))
                    let r = CGRect(x: x, y: y0, width: max(1, w - 2), height: max(0.5, y1 - y0))
                    ctx.fill(Path(roundedRect: r, cornerRadius: 2), with: .color(Self.palette[k % Self.palette.count]))
                }
            }
        } else {
            for (k, values) in all.enumerated() {
                var p = Path()
                for (i, v) in values.enumerated() where i < n {
                    let pt = CGPoint(x: step * (CGFloat(i) + 0.5), y: y(v))
                    if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
                }
                let c = Self.palette[k % Self.palette.count]
                if kind == "area" {
                    var a = p
                    a.addLine(to: CGPoint(x: step * (CGFloat(min(values.count, n)) - 0.5), y: y(0)))
                    a.addLine(to: CGPoint(x: step * 0.5, y: y(0)))
                    a.closeSubpath()
                    ctx.fill(a, with: .color(c.opacity(0.18)))
                }
                ctx.stroke(p, with: .color(c), lineWidth: max(1, 3 * scale))
            }
        }
    }
}

// MARK: - Editing an element

/// The text and style of a text box or shape: the text (lines become bullets in a list), size,
/// bold, italic, alignment, list and colour.
struct SlideElementEditor: View {
    var element: SlideElement
    var theme: SlideTheme
    var save: (SlideElement) -> Void
    var cancel: () -> Void

    @State private var text = ""
    @State private var size: Double = 32
    @State private var bold = false
    @State private var italic = false
    @State private var align = "left"
    @State private var list = "none"
    @State private var color = ""

    private static let swatches = ["", "#1f1f1f", "#ffffff", "#8a8f98", "#c0392b", "#d35400", "#b7950b", "#1e8449", "#2a62d1", "#7d3c98"]

    var body: some View {
        NavigationStack {
            Form {
                Section("Text") {
                    TextField("Text", text: $text, axis: .vertical)
                        .lineLimit(3...12)
                    if SlidesText.hasFormatting(element.text) {
                        Text("Bold or coloured words inside this text become plain when you change it here.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Section("Style") {
                    Stepper("Size \(Int(size))", value: $size, in: 8...300, step: 4)
                    Toggle("Bold", isOn: $bold)
                    Toggle("Italic", isOn: $italic)
                    Picker("Align", selection: $align) {
                        Text("Left").tag("left")
                        Text("Center").tag("center")
                        Text("Right").tag("right")
                    }
                    .pickerStyle(.segmented)
                    if element.kind == "text" {
                        Picker("List", selection: $list) {
                            Text("None").tag("none")
                            Text("Bullets").tag("bullet")
                            Text("Numbers").tag("number")
                        }
                        .pickerStyle(.segmented)
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(Self.swatches, id: \.self) { hex in
                                Circle()
                                    .fill(hex.isEmpty ? theme.fgColor : (Color(slidesHex: hex) ?? .black))
                                    .frame(width: 26, height: 26)
                                    .overlay(Circle().strokeBorder(color == hex ? Color.accentColor : Color.gray.opacity(0.4), lineWidth: color == hex ? 3 : 1))
                                    .onTapGesture { color = hex }
                                    .accessibilityLabel(hex.isEmpty ? "Theme colour" : hex)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
            .navigationTitle(element.kind == "shape" ? "Shape" : "Text")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { save(edited()) } }
            }
        }
        .onAppear {
            text = SlidesText.plain(element.text)
            size = element.size
            bold = element.bold
            italic = element.italic
            align = element.align
            list = element.list ?? "none"
            color = element.style["color"]?.string ?? ""
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 460)
        #endif
    }

    private func edited() -> SlideElement {
        var e = element
        if text != SlidesText.plain(element.text) { e.text = SlidesText.html(text) }
        e.style["size"] = JSONValue.number(size)
        e.style["align"] = JSONValue.string(align)
        if bold { e.style["bold"] = JSONValue.bool(true) } else { e.style.removeValue(forKey: "bold") }
        if italic { e.style["italic"] = JSONValue.bool(true) } else { e.style.removeValue(forKey: "italic") }
        if list == "none" { e.style.removeValue(forKey: "list") } else { e.style["list"] = JSONValue.string(list) }
        if color.isEmpty { e.style.removeValue(forKey: "color") } else { e.style["color"] = JSONValue.string(color) }
        return e
    }
}

// MARK: - Present

/// The deck full screen: one slide at a time, tap or swipe or the arrow keys to page.
struct SlidesPresentView: View {
    var deck: SlideDeck
    var start: Int
    var done: () -> Void

    @State private var index = 0
    @FocusState private var focused: Bool

    var body: some View {
        GeometryReader { g in
            let scale = min(g.size.width / 1600, g.size.height / 900)
            ZStack {
                Color.black.ignoresSafeArea()
                if index < deck.slides.count {
                    SlideCanvas(slide: deck.slides[index], theme: deck.theme, scale: scale)
                }
                VStack {
                    HStack {
                        Spacer()
                        Button("Done", action: done)
                            .buttonStyle(.bordered)
                            .tint(.white)
                            .padding(12)
                    }
                    Spacer()
                    HStack {
                        Spacer()
                        Text("\(index + 1) / \(deck.slides.count)")
                            .font(.caption).foregroundStyle(.white.opacity(0.5))
                            .padding(12)
                    }
                }
            }
            .frame(width: g.size.width, height: g.size.height)
            .contentShape(Rectangle())
            .onTapGesture { go(1) }
            .gesture(DragGesture(minimumDistance: 30).onEnded { v in go(v.translation.width < 0 ? 1 : -1) })
        }
        .focusable()
        .focused($focused)
        .onKeyPress(.rightArrow) { go(1); return .handled }
        .onKeyPress(.downArrow) { go(1); return .handled }
        .onKeyPress(.space) { go(1); return .handled }
        .onKeyPress(.leftArrow) { go(-1); return .handled }
        .onKeyPress(.upArrow) { go(-1); return .handled }
        .onKeyPress(.escape) { done(); return .handled }
        .onAppear { index = min(max(0, start), max(0, deck.slides.count - 1)); focused = true }
        #if os(iOS)
        .statusBarHidden(true)
        #endif
        .accessibilityIdentifier("slides.presenting")
    }

    private func go(_ delta: Int) {
        index = min(max(0, index + delta), max(0, deck.slides.count - 1))
    }
}

// MARK: - Comments

/// Comment threads on the slides: those of the current slide first; a new one anchors to the
/// current slide (and the selected element). "@Vertex" asks the agent.
struct SlideCommentsView: View {
    var comments: [SlideComment]
    var slides: [Slide]
    var current: String
    var selected: String?
    var act: ([String: JSONValue]) async -> Bool
    var jump: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var replyTo: String?
    @State private var sending = false

    private func number(_ slide: String) -> Int { (slides.firstIndex { $0.id == slide } ?? -1) + 1 }

    var body: some View {
        NavigationStack {
            List {
                let here = comments.filter { $0.slide == current && !$0.resolved }
                let other = comments.filter { $0.slide != current && !$0.resolved }
                let done = comments.filter { $0.resolved }
                Section("This slide") {
                    if here.isEmpty { Text("No comments on this slide yet.").foregroundStyle(.secondary) }
                    ForEach(here) { thread($0) }
                }
                if !other.isEmpty { Section("Other slides") { ForEach(other) { thread($0) } } }
                if !done.isEmpty { Section("Resolved") { ForEach(done) { thread($0) } } }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .navigationTitle("Comments")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func thread(_ c: SlideComment) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Slide \(number(c.slide))" + (c.element.isEmpty ? "" : ", an element"))
                .font(.caption).foregroundStyle(.secondary)
            ForEach(c.messages) { m in
                VStack(alignment: .leading, spacing: 2) {
                    Text(m.agent ? "Vertex" : (m.name.isEmpty ? "You" : m.name)).font(.footnote.bold())
                        .foregroundStyle(m.agent ? Color.orange : Color.primary)
                    Text(m.text).font(.callout)
                }
            }
            HStack {
                if c.resolved {
                    Button("Reopen") { Task { _ = await act(["action": "reopen", "comment": .string(c.id)]) } }
                } else {
                    Button(replyTo == c.id ? "Replying" : "Reply") { replyTo = c.id }
                    Button("Resolve") { Task { _ = await act(["action": "resolve", "comment": .string(c.id)]) } }
                }
                Spacer()
                if c.slide != current {
                    Button("Show slide") { jump(c.slide); dismiss() }
                }
            }
            .buttonStyle(.borderless)
            .font(.footnote)
        }
        .padding(.vertical, 4)
        .contextMenu {
            Button(role: .destructive) { Task { _ = await act(["action": "delete", "comment": .string(c.id)]) } } label: { Label("Delete thread", systemImage: "trash") }
        }
    }

    private var composer: some View {
        HStack(spacing: 8) {
            if replyTo != nil {
                Button { replyTo = nil } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Stop replying")
            }
            TextField(replyTo == nil ? "Comment on this slide, or @Vertex" : "Reply, or @Vertex", text: $text, axis: .vertical)
                .lineLimit(1...4)
                .textFieldStyle(.roundedBorder)
            Button(replyTo == nil ? "Comment" : "Reply") { Task { await send() } }
                .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(10)
        .background(.bar)
    }

    private func send() async {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        sending = true
        var input: [String: JSONValue] = ["text": .string(body)]
        if let r = replyTo {
            input["action"] = "reply"
            input["comment"] = .string(r)
        } else {
            input["action"] = "add"
            input["slide"] = .string(current)
            if let s = selected { input["element"] = .string(s) }
        }
        if await act(input) { text = ""; replyTo = nil }
        sending = false
    }
}
