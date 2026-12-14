import SwiftUI

/// The native Slides editor (ArtifactKinds.swift), as Claude's Slides on the iPhone, iPad and Mac:
/// the filmstrip (a sidebar on a wide screen, a strip under the slide on a narrow one), the slide
/// drawn at scale with SwiftUI shapes and text, tap an element to select it and tap again to edit
/// its text, drag to move, the corner handle to resize; add, duplicate, delete and reorder slides,
/// speaker notes, the theme and the slide size (16:9 or 4:3), each slide's background, transition
/// and click steps, Present (full screen, transitions, steps, the notes with N) and the presenter
/// view (notes, next slide, time), Download (PowerPoint, PDF), comments and Ask. Slides are drawn in
/// the deck's design system when it has one, and charts as the web lays them out (SlidesChart.swift).
/// It reads and writes `api/artifacts/slides` (artifacts/kinds/slides.js) and polls like the web editor.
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
    @State private var presenting: SlidePresentMode?
    /// The live design system the server draws the deck in (GET and ops `designSystem`), nil without one.
    @State private var designSystem: JSONValue?
    @State private var exported: ExportedFile?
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
                                                     ("section", "Section"), ("quote", "Quote"), ("stats", "Big numbers"), ("cards", "Cards"),
                                                     ("image", "Image"), ("chart", "Chart"), ("blank", "Blank")]
    private static let backgrounds: [(String, String)] = [("default", "Theme background"), ("invert", "Inverted"), ("accent", "Accent"), ("muted", "Muted")]
    private static let transitions: [(String, String)] = [("none", "No transition"), ("fade", "Fade"), ("push", "Push")]

    private var currentIndex: Int { deck.slides.firstIndex { $0.id == current } ?? 0 }
    private var currentSlide: Slide? { deck.slides.isEmpty ? nil : deck.slides[min(currentIndex, deck.slides.count - 1)] }
    private var selectedElement: SlideElement? { currentSlide?.elements.first { $0.id == selected } }
    private var title: String { info?.title ?? artifact.title }
    /// How the deck looks: its theme, or its design system over it.
    private var look: SlideLook { SlideLook(theme: deck.theme, system: designSystem ?? deck.system) }
    /// The slides' width in their coordinate space: 1600 (16:9) or 1200 (4:3).
    private var deckWidth: Double { deck.width }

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
            SlideElementEditor(element: e, look: look.on(currentSlide)) { updated in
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
        .fullScreenCover(item: $presenting) { mode in
            switch mode {
            case .show(let from):
                SlidesPresentView(deck: deck, look: look, start: from) { presenting = nil }
            case .presenter(let from):
                SlidesPresenterView(deck: deck, look: look, start: from) { presenting = nil }
            }
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url]).presentationDetents([.medium, .large])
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
            EmptyState("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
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
                    Button { addShape("arrow") } label: { Label("Arrow", systemImage: "arrow.right") }
                    Button { addChart() } label: { Label("Chart", systemImage: "chart.bar") }
                } label: { Image(systemName: "square.on.circle") }
                    .accessibilityLabel("Shapes")
                if currentSlide != nil {
                    Menu { slideMenu } label: { Image(systemName: "slider.horizontal.3") }
                        .accessibilityLabel("Slide background, transition and steps")
                        .help("Slide background, transition and steps")
                        .accessibilityIdentifier("slides.slideMenu")
                }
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
            let scale = max(0.05, min((g.size.width - 24) / CGFloat(deckWidth), (g.size.height - 24) / 900))
            ZStack {
                Color.gray.opacity(0.08)
                    .contentShape(Rectangle())
                    .onTapGesture { selected = nil }
                if let slide = currentSlide {
                    SlideCanvas(slide: slide, look: look, width: deckWidth, scale: scale, interactive: true, selected: selected,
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
                    thumb(pair.element, index: pair.offset, width: deckWidth < 1600 ? 72 : 96)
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
            SlideCanvas(slide: slide, look: look, width: deckWidth, scale: width / CGFloat(deckWidth))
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

    /// The current slide's background, transition into it, and step by step (the web's slide toolbar).
    @ViewBuilder private var slideMenu: some View {
        if let s = currentSlide {
            Picker("Background", selection: Binding(get: { Self.backgrounds.contains(where: { $0.0 == (s.bg ?? "default") }) ? (s.bg ?? "default") : "own" },
                                                    set: { v in if v != "own" { setSlideProps(bg: v) } })) {
                ForEach(Self.backgrounds, id: \.0) { item in Text(item.1).tag(item.0) }
                if let bg = s.bg, !Self.backgrounds.contains(where: { $0.0 == bg }) { Text("Own colour").tag("own") }
            }
            .pickerStyle(.menu)
            Picker("Transition", selection: Binding(get: { s.transition ?? "none" }, set: { v in setSlideProps(transition: v) })) {
                ForEach(Self.transitions, id: \.0) { item in Text(item.1).tag(item.0) }
            }
            .pickerStyle(.menu)
            Toggle("Step by step", isOn: Binding(get: { s.build }, set: { v in setSlideProps(build: v) }))
            Text("Step by step shows the elements and list lines one click at a time when presenting.")
        }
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
                } else if e.kind == "shape" {
                    Button { editingElement = e } label: { Label("Colour", systemImage: "paintpalette") }
                }
                Menu {
                    Button { orderElement(e, to: "front") } label: { Label("Bring to front", systemImage: "square.3.layers.3d.top.filled") }
                    Button { orderElement(e, to: "back") } label: { Label("Send to back", systemImage: "square.3.layers.3d.bottom.filled") }
                } label: { Label("Arrange", systemImage: "square.3.layers.3d") }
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
                if let name = look.system {
                    Text("The design system \(name) draws the slides; the theme shows when there is none.")
                }
                Section("Theme") {
                    ForEach(themes, id: \.name) { t in
                        Button { setTheme(t.name) } label: {
                            Text((deck.theme.name == t.name ? "\u{2713} " : "") + t.name.capitalized)
                        }
                    }
                }
                Section("Slide size") {
                    Button { setSize("16:9") } label: { Text((deck.size == nil ? "\u{2713} " : "") + "Widescreen 16:9") }
                    Button { setSize("4:3") } label: { Text((deck.size == "4:3" ? "\u{2713} " : "") + "Standard 4:3") }
                }
            } label: { Label("Theme", systemImage: "paintpalette") }
                .accessibilityIdentifier("slides.theme")
            Button { showComments = true } label: {
                Label("Comments", systemImage: comments.contains { !$0.resolved } ? "text.bubble.fill" : "text.bubble")
            }
            Menu {
                Button { present(.show(currentIndex)) } label: { Label("From this slide", systemImage: "play") }
                Button { present(.show(0)) } label: { Label("From the start", systemImage: "backward.end") }
                Button { present(.presenter(currentIndex)) } label: { Label("Presenter view", systemImage: "person.crop.rectangle") }
            } label: {
                Label("Present", systemImage: "play.fill")
            } primaryAction: {
                present(.show(currentIndex))
            }
            .disabled(deck.slides.isEmpty)
            .accessibilityIdentifier("slides.present")
            Menu {
                Button { newTitle = title; renaming = true } label: { Label("Rename", systemImage: "pencil") }
                if !deck.slides.isEmpty {
                    Section("Download") {
                        Button { Task { await download("pptx") } } label: { Label("PowerPoint (.pptx)", systemImage: "square.and.arrow.down") }
                            .accessibilityIdentifier("slides.downloadPptx")
                        Button { Task { await download("pdf") } } label: { Label("PDF", systemImage: "doc.richtext") }
                            .accessibilityIdentifier("slides.downloadPdf")
                    }
                }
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
        if selected == e.id && (e.isTexty || e.kind == "shape") { editingElement = e } else { selected = e.id }
    }

    private func present(_ mode: SlidePresentMode) {
        guard !deck.slides.isEmpty else { return }
        selected = nil
        Task { await flush(); presenting = mode }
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
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "text", x: deckWidth / 2 - 400, y: 380, w: 800, h: 140, text: "Text", style: ["size": 40]))
    }

    private func addShape(_ shape: String) {
        let long = shape == "line" || shape == "arrow"
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "shape", x: deckWidth / 2 - (long ? 250 : 150), y: long ? 420 : 300, w: long ? 500 : 300,
                                h: shape == "line" ? 20 : shape == "arrow" ? 60 : 300, text: "",
                                style: ["shape": .string(shape), "fill": "accent", "color": "#ffffff", "align": "center", "size": 32]))
    }

    private func addChart() {
        let chart: JSONValue = ["kind": "bar", "title": "Chart", "labels": ["A", "B", "C", "D"], "series": [["name": "Series 1", "values": [4, 7, 3, 6]]]]
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "chart", x: deckWidth / 2 - 500, y: 220, w: 1000, h: 560, chart: chart))
    }

    private func addImage(_ link: String) {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.hasPrefix("https://") || url.hasPrefix("http://"), url.count > 10 else { error = "Give an image address that starts with https://."; return }
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "image", x: deckWidth / 2 - 400, y: 150, w: 800, h: 600, src: url))
    }

    private func addVideo(_ link: String) {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.hasPrefix("https://"), url.count > 10 else { error = "Give a video address that starts with https://."; return }
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "video", x: deckWidth / 2 - 540, y: 160, w: 1080, h: 608, src: url))
    }

    private func addTable() {
        let rows: [[String]] = [["Column 1", "Column 2", "Column 3"], ["", "", ""], ["", "", ""]]
        let w = min(1200, deckWidth - 200)
        addElement(SlideElement(id: SlidesText.newId("e"), kind: "table", x: (deckWidth - w) / 2, y: 220, w: w, h: 420, style: ["size": 28, "header": true], rows: rows))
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

    /// The current slide's background, transition or step by step ("default", "none" and false clear them).
    private func setSlideProps(bg: String? = nil, transition: String? = nil, build: Bool? = nil) {
        guard let s = currentSlide else { return }
        var op: [String: JSONValue] = ["op": "set_slide_props", "slide": .string(s.id)]
        var keys: [String] = []
        updateSlide(s.id) { slide in
            if let bg { slide.bg = bg == "default" ? nil : bg; op["bg"] = .string(bg); keys.append("bg") }
            if let transition { slide.transition = transition == "none" ? nil : transition; op["transition"] = .string(transition); keys.append("transition") }
            if let build { slide.build = build; op["build"] = .bool(build); keys.append("build") }
        }
        guard !keys.isEmpty else { return }
        queue(.object(op), key: "p:" + s.id + ":" + keys.joined(separator: ","))
    }

    /// 16:9 or 4:3: every element keeps its place and width in proportion.
    private func setSize(_ size: String) {
        guard (size == "4:3") != (deck.size == "4:3") else { return }
        deck.resize(to: size)
        liveId = nil
        queue(["op": "set_size", "size": .string(size)], key: "size")
    }

    private func orderElement(_ e: SlideElement, to: String) {
        guard let s = currentSlide else { return }
        updateSlide(s.id) { slide in
            guard let i = slide.elements.firstIndex(where: { $0.id == e.id }) else { return }
            let moved = slide.elements.remove(at: i)
            if to == "back" { slide.elements.insert(moved, at: 0) } else { slide.elements.append(moved) }
        }
        queue(["op": "order_element", "slide": .string(s.id), "id": .string(e.id), "to": .string(to)])
    }

    /// The deck as a PowerPoint or PDF file (the server's export, in its design system), to share or save.
    private func download(_ format: String) async {
        await flush()
        status = "Preparing the download\u{2026}"
        do {
            let url = try await store.rpc.download("api/artifacts/slides/export", query: ["id": artifact.id, "format": format],
                                                   filename: SlidesText.fileName(title) + "." + format, folder: "slides-\(artifact.id)", htmlIsSignIn: false)
            status = ""
            exported = ExportedFile(url: url)
        } catch {
            status = ""
            self.error = error.localizedDescription
        }
    }

    // MARK: Server

    private func adopt(_ v: JSONValue) {
        if let s = v["stamp"]?.string { stamp = s }
        if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
        if v["deck"] != nil { deck = SlideDeck(v["deck"]) }
        if let ds = v["designSystem"] { designSystem = ds.object != nil ? ds : nil }
        if let list = v["comments"]?.array { comments = list.compactMap { SlideComment($0) } }
        if let t = v["templates"]?.object {
            var out: [String: Slide] = [:]
            for (k, value) in t { if let s = Slide(value) { out[k] = s } }
            templates = out
        }
        if let t = v["themes"]?.object {
            themes = SlideTheme.ordered(t.values.map { SlideTheme($0) })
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

/// A slide drawn at a scale (`width` x 900 slide units times `scale`; width is 1600 for 16:9, 1200
/// for 4:3) in its own look (its background over the deck's look). Interactive on the stage: tap,
/// drag and the corner handle of the selected element report to the editor. `step` (presenting a
/// slide built step by step) hides what the click steps have not shown yet.
struct SlideCanvas: View {
    var slide: Slide
    var look: SlideLook
    var width: Double = 1600
    var scale: CGFloat
    var step: Int? = nil
    var interactive = false
    var selected: String? = nil
    var liveId: String? = nil
    var liveRect: CGRect = .zero
    var tap: (SlideElement) -> Void = { _ in }
    var tapBackground: () -> Void = {}
    /// (element, translation, ended, resize)
    var drag: (SlideElement, CGSize, Bool, Bool) -> Void = { _, _, _, _ in }

    var body: some View {
        let own = look.on(slide)
        let build: SlideBuild? = step == nil ? nil : SlideBuild(slide)
        let at = step ?? 0
        ZStack(alignment: .topLeading) {
            Rectangle().fill(own.bgColor)
                .frame(width: CGFloat(width) * scale, height: 900 * scale)
                .onTapGesture { tapBackground() }
            ForEach(slide.elements) { e in
                let r = rect(e)
                SlideElementBody(element: e, look: own, scale: scale, placeholder: interactive, hiddenLines: build?.hiddenLines(e.id, at: at))
                    .frame(width: max(1, r.width * scale), height: max(1, r.height * scale))
                    .opacity(build?.hides(e.id, at: at) == true ? 0 : 1)
                    .animation(.easeInOut(duration: 0.35), value: at)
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
        .frame(width: CGFloat(width) * scale, height: 900 * scale, alignment: .topLeading)
        .clipped()
        .allowsHitTesting(interactive)
        .environment(\.colorScheme, .light)
    }

    private func rect(_ e: SlideElement) -> CGRect {
        if e.id == liveId { return liveRect }
        return CGRect(x: e.x, y: e.y, width: e.w, height: e.h)
    }
}

/// One element: text (with bullets), a shape, an arrow, an image, a video, a table or a chart, in the slide's look.
struct SlideElementBody: View {
    var element: SlideElement
    var look: SlideLook
    var scale: CGFloat
    var placeholder = false
    /// A list shown line by line while presenting: which lines are still hidden.
    var hiddenLines: [Bool]? = nil

    var body: some View {
        switch element.kind {
        case "image":
            SlideImage(src: element.src)
        case "chart":
            SlidesChart(chart: element.chart, w: element.w, h: element.h, look: look, scale: scale)
        case "video":
            SlideVideo(src: element.src, scale: scale)
        case "table":
            SlideTable(rows: element.rows, look: look, scale: scale, size: element.size, header: element.style["header"]?.bool ?? false)
        case "shape":
            if element.shape == "arrow" {
                SlideArrow(w: element.w, h: element.h, color: element.fill(look) ?? look.accentColor)
            } else {
                ZStack {
                    shapeFill
                    textBody
                }
            }
        default:
            textBody
                .background(element.fill(look) ?? Color.clear)
        }
    }

    @ViewBuilder private var shapeFill: some View {
        let c = element.fill(look) ?? look.accentColor
        switch element.shape {
        case "ellipse": Ellipse().fill(c)
        case "round": RoundedRectangle(cornerRadius: CGFloat(look.radius) * scale).fill(c)
        case "line":
            VStack(spacing: 0) {
                Rectangle().fill(c).frame(height: max(1, CGFloat(max(2, (element.h / 8).rounded())) * scale))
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
            let hidden = hiddenLines.map { i < $0.count && $0[i] } ?? false
            if i > 0 { out = out + Text("\n") }
            if element.list == "bullet" { out = out + Text("\u{2022}  ").foregroundColor(hidden ? Color.clear : look.accentColor) }
            if element.list == "number" { out = out + Text("\(i + 1).  ").foregroundColor(hidden ? Color.clear : look.accentColor) }
            out = out + (hidden ? SlidesText.styled(line).foregroundColor(Color.clear) : SlidesText.styled(line))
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

    private var placeholderText: String {
        switch element.role {
        case "title": return "Tap to add title"
        case "subtitle": return "Tap to add subtitle"
        case "quote": return "Tap to add a quote"
        case "stat": return "Tap to add a number"
        case "card": return "Tap to add a heading"
        default: return "Tap to add text"
        }
    }

    @ViewBuilder private var textBody: some View {
        let empty = SlidesText.plain(element.text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let font = look.font(size: max(1, CGFloat(element.size) * scale), bold: element.bold, italic: element.italic, heading: element.isHeading)
        Group {
            if empty && placeholder && element.kind == "text" {
                Text(placeholderText)
                    .opacity(0.38)
            } else if empty {
                Text("")
            } else {
                styledText
            }
        }
        .font(font)
        .foregroundColor(element.color(look))
        .multilineTextAlignment(textAlign)
        .lineSpacing(element.role == "stat" ? 0 : CGFloat(element.size) * scale * 0.15)
        .padding(.horizontal, 10 * scale)
        .padding(.vertical, 6 * scale)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: hAlign)
        .clipped()
    }
}

/// An arrow from the left to the right of its box (slides.js arrowGeometry): a round-capped shaft and a head.
struct SlideArrow: View {
    var w: Double
    var h: Double
    var color: Color

    /// The stroke width, the head's length and the shaft's y, in slide units.
    static func geometry(w: Double, h: Double) -> (t: Double, head: Double, y: Double) {
        let t = max(3, (min(h, 60) / 6).rounded())
        return (t, min(w / 2, t * 4), h / 2)
    }

    var body: some View {
        Canvas { ctx, size in
            guard w > 0, h > 0 else { return }
            let g = Self.geometry(w: w, h: h)
            let sx = Double(size.width) / w, sy = Double(size.height) / h
            var shaft = Path()
            shaft.move(to: CGPoint(x: 0, y: g.y * sy))
            shaft.addLine(to: CGPoint(x: (w - g.head * 0.8) * sx, y: g.y * sy))
            ctx.stroke(shaft, with: .color(color), style: StrokeStyle(lineWidth: g.t * sy, lineCap: .round))
            var head = Path()
            head.move(to: CGPoint(x: (w - g.head) * sx, y: (g.y - g.head * 0.6) * sy))
            head.addLine(to: CGPoint(x: w * sx, y: g.y * sy))
            head.addLine(to: CGPoint(x: (w - g.head) * sx, y: (g.y + g.head * 0.6) * sy))
            head.closeSubpath()
            ctx.fill(head, with: .color(color))
        }
        .accessibilityLabel("Arrow")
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

/// A table element: rows of plain cells, the first row as the header when it is one.
struct SlideTable: View {
    var rows: [[String]]
    var look: SlideLook
    var scale: CGFloat
    var size: Double
    var header = true

    var body: some View {
        let columns = max(1, rows.map { $0.count }.max() ?? 1)
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                HStack(spacing: 0) {
                    ForEach(0..<columns, id: \.self) { c in
                        Text(c < row.count ? SlidesText.plain(row[c]) : "")
                            .font(look.font(size: max(1, CGFloat(size) * scale), bold: header && r == 0, italic: false, heading: false))
                            .foregroundColor(look.fgColor)
                            .lineLimit(2)
                            .padding(.horizontal, 10 * scale)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                            .background(header && r == 0 ? look.accentColor.opacity(0.16) : Color.clear)
                            .overlay(Rectangle().stroke(look.accentColor.opacity(0.45), lineWidth: max(0.5, 2 * scale)))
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

// MARK: - Editing an element

/// The text and style of a text box or shape: the text (lines become bullets in a list), size,
/// bold, italic, alignment, list, text colour and fill (the slide's accent, primary and muted
/// colours, or a colour of its own).
struct SlideElementEditor: View {
    var element: SlideElement
    var look: SlideLook
    var save: (SlideElement) -> Void
    var cancel: () -> Void

    @State private var text = ""
    @State private var size: Double = 32
    @State private var bold = false
    @State private var italic = false
    @State private var align = "left"
    @State private var list = "none"
    @State private var color = ""
    @State private var fill = ""

    private static let hexes = ["#1f1f1f", "#ffffff", "#8a8f98", "#c0392b", "#d35400", "#b7950b", "#1e8449", "#2a62d1", "#7d3c98"]
    /// "" is the role's colour; accent and primary follow the slide.
    private static let colors = ["", "accent"] + hexes
    /// "" is none on a text box, the accent on a shape.
    private static let fills = ["", "accent", "primary", "muted"] + hexes

    var body: some View {
        NavigationStack {
            Form {
                if element.isTexty {
                    Section("Text") {
                        TextField("Text", text: $text, axis: .vertical)
                            .lineLimit(3...12)
                        if SlidesText.hasFormatting(element.text) {
                            Text("Bold or coloured words inside this text become plain when you change it here.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Section("Style") {
                    if element.isTexty {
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
                        swatchRow("Text colour", Self.colors, selection: $color) { key in
                            key.isEmpty ? roleColor : look.color(look.paint(key) ?? look.fg)
                        }
                    }
                    if element.kind == "shape" || element.kind == "text" {
                        swatchRow(element.kind == "shape" ? "Colour" : "Fill", Self.fills, selection: $fill) { key in
                            key.isEmpty ? (element.kind == "shape" ? look.accentColor : Color.clear) : look.color(look.paint(key) ?? look.fg)
                        }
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
            fill = element.style["fill"]?.string ?? ""
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 460)
        #endif
    }

    /// The colour the text takes without one of its own (its role's).
    private var roleColor: Color {
        var e = element
        e.style.removeValue(forKey: "color")
        return look.color(look.textColor(e))
    }

    private func swatchRow(_ title: String, _ keys: [String], selection: Binding<String>, paint: @escaping (String) -> Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(keys, id: \.self) { key in
                        Circle()
                            .fill(paint(key))
                            .frame(width: 26, height: 26)
                            .overlay(Circle().strokeBorder(selection.wrappedValue == key ? Color.accentColor : Color.gray.opacity(0.4), lineWidth: selection.wrappedValue == key ? 3 : 1))
                            .onTapGesture { selection.wrappedValue = key }
                            .accessibilityLabel(Self.name(key))
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }

    private static func name(_ key: String) -> String {
        switch key {
        case "": return "Default"
        case "accent": return "Accent colour"
        case "primary": return "Primary colour"
        case "muted": return "Muted colour"
        default: return key
        }
    }

    private func edited() -> SlideElement {
        var e = element
        if element.isTexty {
            if text != SlidesText.plain(element.text) { e.text = SlidesText.html(text) }
            e.style["size"] = JSONValue.number(size)
            e.style["align"] = JSONValue.string(align)
            if bold { e.style["bold"] = JSONValue.bool(true) } else { e.style.removeValue(forKey: "bold") }
            if italic { e.style["italic"] = JSONValue.bool(true) } else { e.style.removeValue(forKey: "italic") }
            if element.kind == "text" {
                if list == "none" { e.style.removeValue(forKey: "list") } else { e.style["list"] = JSONValue.string(list) }
            }
            if color.isEmpty { e.style.removeValue(forKey: "color") } else { e.style["color"] = JSONValue.string(color) }
        }
        if element.kind == "shape" || element.kind == "text" {
            if fill.isEmpty { e.style.removeValue(forKey: "fill") } else { e.style["fill"] = JSONValue.string(fill) }
        }
        return e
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
