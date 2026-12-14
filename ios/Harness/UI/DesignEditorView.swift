import SwiftUI
import UniformTypeIdentifiers

/// The native Design editor (ArtifactKinds.swift), as Claude's Design: the page picker (switch,
/// add, rename, delete), the artboard picker, the artboard drawn with SwiftUI shapes and text
/// scaled to fit or zoomed, tap to select a layer, drag to move it, the corner handle to resize
/// it, an inspector (a sheet on iPhone, a sidebar on iPad and Mac) for fill, stroke, text and
/// size, the layers list, the bottom toolbar (select, hand, text, artboard, sticky, pen,
/// rectangle, comment, Ask) with its zoom menu, an empty page's "Add an artboard" with the tips,
/// comments on a frame or a layer (@Vertex asks the agent), the inline Ask bar with its Working
/// pill, and restoring a version. Live artboards (HTML and CSS, design.js) are drawn by their own
/// page in a web view: Interact, the inspector's tweaks and picture slots, Edit code, Play (one
/// artboard on its own, prototype links followed, a page at desktop, tablet or phone width) and
/// Print or save as PDF (GET api/artifacts/design/print).
/// It reads and writes the routes of artifacts/kinds/design.js (`api/artifacts/design...`), and
/// polls like the web editor so the agent's edits show while the person works.
struct DesignEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var info: ArtifactInfo?
    @State private var frames: [DesignFrame] = []
    @State private var pages: [DesignPage] = []
    @State private var pageId: String?
    @State private var legacyPages = true
    @State private var renamingPage = false
    @State private var pageName = ""
    @State private var tool = "select"
    @State private var zoom: CGFloat?
    @State private var penStart: CGPoint?
    @State private var penEnd: CGPoint?
    @State private var swatches: [String] = []
    @State private var comments: [JSONValue] = []
    @State private var stamp: String?
    @State private var loaded = false
    @State private var error: String?
    @State private var status = ""
    @State private var frameId: String?
    @State private var selected: String?
    @State private var pending: [String: JSONValue] = [:]
    @State private var order: [String] = []
    @State private var inflight = false
    @State private var saveTask: Task<Void, Never>?
    @State private var dragId: String?
    @State private var dragOffset: CGSize = .zero
    @State private var resizing: CGSize?
    @State private var width: CGFloat = 400
    @State private var showInspector = false
    @State private var showLayers = false
    @State private var showComments = false
    @State private var asking = false
    @State private var imagePrompt = false
    @State private var imageURL = "https://"
    @State private var commentDraft = ""
    @State private var replyDrafts: [String: String] = [:]
    /// The design system of the design (GET api/artifacts/design's designSystem), for live artboards.
    @State private var system: JSONValue?
    /// The live artboard the person clicks and types in (its web view takes the pointer).
    @State private var interacting: String?
    @State private var play: DesignPlayTarget?
    @State private var codeTarget: DesignCodeTarget?
    @State private var printTarget: DesignPrintTarget?
    @State private var pickingPicture = false
    @State private var pictureFrame: String?
    @State private var pictureSlot: String?

    private static let liveNote = "This artboard is live HTML: change it with Edit code, its tweaks, or Ask."

    private let space = "designCanvas"
    private var wide: Bool { width >= 720 }
    private var id: String { artifact.id }
    private var frameIndex: Int? {
        if let frameId, let i = frames.firstIndex(where: { $0.id == frameId }) { return i }
        return frames.isEmpty ? nil : 0
    }
    private var frame: DesignFrame? { frameIndex.map { frames[$0] } }
    private var layer: DesignLayer? {
        guard let selected, let f = frame else { return nil }
        return DesignDoc.find(f.layers, id: selected)
    }

    var body: some View {
        NavigationStack {
            content
                .background(GeometryReader { g in
                    Color.clear
                        .onAppear { width = g.size.width }
                        .onChange(of: g.size.width) { _, w in width = w }
                })
                .navigationTitle(info?.title ?? artifact.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbar }
        }
        .task(id: artifact.id) { await run() }
        .sheet(isPresented: $showInspector) {
            NavigationStack {
                ScrollView { inspector.padding() }
                    .navigationTitle(layer?.name ?? frame?.name ?? "Design")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showInspector = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showLayers) {
            NavigationStack {
                layersList
                    .navigationTitle("Layers")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showLayers = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showComments) {
            NavigationStack {
                commentsList
                    .navigationTitle("Comments")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showComments = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .alert("Rename page", isPresented: $renamingPage) {
            TextField("Name", text: $pageName)
            Button("Rename") { renamePage(pageName) }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Image address", isPresented: $imagePrompt) {
            TextField("https://", text: $imageURL)
            Button("Add") { addImage(imageURL) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("An https address of a PNG, JPEG, GIF or WebP image.")
        }
        .fullScreenCover(item: $play) { t in
            DesignPlayView(pages: currentPages, system: system, start: t.id,
                           drawn: { f, s in AnyView(staticFrame(f, scale: s)) }, close: { play = nil })
        }
        .sheet(item: $codeTarget) { t in
            DesignCodeSheet(target: t, readOnly: false) { html in setHtml(t.id, html) }
        }
        .sheet(item: $printTarget) { t in
            DesignPrintSheet(target: t)
        }
        .fileImporter(isPresented: $pickingPicture, allowedContentTypes: [.png, .jpeg, .gif, .webP]) { result in
            pickedPicture(result)
        }
    }

    /// The pages with the shown page's artboards as they are now (Play).
    private var currentPages: [DesignPage] {
        var list = pages
        if let i = list.firstIndex(where: { $0.id == pageId }) { list[i].frames = frames }
        return list
    }

    // MARK: - Layout

    @ViewBuilder
    private var content: some View {
        if !loaded {
            if let error {
                EmptyState("Design not available", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            HStack(spacing: 0) {
                if wide {
                    layersList.frame(width: 220)
                    Divider()
                }
                VStack(spacing: 0) {
                    framePicker
                    canvas
                        .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: id).padding(.top, 8) }
                    if asking {
                        ArtifactAskBar(artifactId: id,
                                       placeholder: layer != nil ? "Describe a change to the selected layer" : "Describe a change",
                                       onAsk: { text in try await ask(text) }, onClose: { asking = false })
                            .padding(.horizontal, 12).padding(.vertical, 6)
                    }
                    Divider()
                    toolBar
                }
                if wide {
                    Divider()
                    ScrollView { inspector.padding(12) }.frame(width: 290)
                }
            }
            .overlay(alignment: .top) { errorBanner }
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if !embedded {
            ToolbarItem(placement: .cancellationAction) { Button("Done") { Task { await flush(); close() } } }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            Menu {
                Button { addLayer("rect") } label: { Label("Rectangle", systemImage: "rectangle") }
                Button { addLayer("ellipse") } label: { Label("Ellipse", systemImage: "circle") }
                Button { addLayer("text") } label: { Label("Text", systemImage: "textformat") }
                Button { addLayer("line") } label: { Label("Line", systemImage: "line.diagonal") }
                Button { imageURL = "https://"; imagePrompt = true } label: { Label("Image from a link", systemImage: "photo") }
                Divider()
                Menu("Live HTML") {
                    Button("Web page, responsive") { addLiveFrame(page: true) }
                    Button("App screen  390 \u{00d7} 844") { addLiveFrame(page: false) }
                }
                Menu("Artboard") {
                    ForEach(DesignDoc.presets) { p in
                        Button(p.title) { addFrame(p.key) }
                    }
                }
            } label: { Label("Add", systemImage: "plus") }
            Button { openPlay(frame?.id) } label: { Label("Play", systemImage: "play") }
                .disabled(frames.isEmpty)
                .help("Play: the artboards on their own, links followed")
                .accessibilityIdentifier("design.play.open")
            if wide {
                Menu { printItems } label: { Label("Print or save as PDF", systemImage: "printer") }
                    .disabled(frames.isEmpty)
                    .accessibilityIdentifier("design.print")
            }
            if !wide {
                Button { showLayers = true } label: { Label("Layers", systemImage: "square.3.layers.3d") }
                Button { showInspector = true } label: { Label("Inspector", systemImage: "slider.horizontal.3") }
            }
            Button { showComments = true } label: {
                Label(commentsTitle, systemImage: openComments.isEmpty ? "bubble.left" : "bubble.left.fill")
            }
            Menu {
                if !wide && !frames.isEmpty {
                    Section("Print or save as PDF") { printItems }
                }
                Text(status.isEmpty ? "Version \(info?.version ?? artifact.version)" : status)
                ForEach(Array((info?.versions ?? []).reversed())) { v in
                    if v.number != (info?.version ?? 0) {
                        Button("Restore version \(v.number)" + (v.label.isEmpty ? "" : ": \(v.label)")) { Task { await restore(v.number) } }
                    }
                }
            } label: { Label("Versions", systemImage: "clock.arrow.circlepath") }
        }
    }

    /// Print or save as PDF: the page (one sheet per artboard) or the shown artboard.
    @ViewBuilder
    private var printItems: some View {
        Button { printDesign(nil) } label: { Label("This page, one sheet per artboard", systemImage: "doc.on.doc") }
        if let f = frame {
            Button { printDesign(f) } label: { Label("This artboard", systemImage: "doc") }
        }
    }

    /// The page menu: switch, add, rename, delete.
    private var pageMenu: some View {
        Menu {
            ForEach(pages) { p in
                Button {
                    switchPage(p.id)
                } label: {
                    if p.id == pageId { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                }
            }
            Divider()
            Button { addPage() } label: { Label("Add page", systemImage: "plus") }
            Button {
                pageName = pages.first(where: { $0.id == pageId })?.name ?? ""
                renamingPage = true
            } label: { Label("Rename page", systemImage: "pencil") }
            if pages.count > 1 {
                Button(role: .destructive) { deletePage() } label: { Label("Delete page", systemImage: "trash") }
            }
        } label: {
            HStack(spacing: 4) {
                Text(pages.first(where: { $0.id == pageId })?.name ?? "Page 1").fontWeight(.semibold)
                Image(systemName: "chevron.down").font(.caption2)
            }
        }
        .accessibilityIdentifier("design.pages")
    }

    private var framePicker: some View {
        HStack(spacing: 8) {
            pageMenu
            Divider().frame(height: 16)
            if frames.isEmpty {
                Text("No artboards").foregroundStyle(.secondary)
            } else {
                Picker("Frame", selection: Binding<String>(
                    get: { frame?.id ?? "" },
                    set: { frameId = $0; selected = nil; interacting = nil })) {
                    ForEach(frames) { f in Text(f.name).tag(f.id) }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                if let f = frame { Text("\(Int(f.w)) \u{00d7} \(Int(f.h))").font(.caption).foregroundStyle(.secondary) }
                if let f = frame, f.isLive {
                    Text(f.responsive ? "Page" : "Live")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Color.accentColor.opacity(0.14), in: Capsule())
                    Button(interacting == f.id ? "Done" : "Interact") { interacting = interacting == f.id ? nil : f.id }
                        .buttonStyle(.bordered).controlSize(.small)
                        .help(interacting == f.id ? "Back to the canvas" : "Click, type and scroll in this artboard")
                        .accessibilityIdentifier("design.interact")
                }
            }
            Spacer()
            Text(status).font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private var errorBanner: some View {
        Group {
            if let error {
                HStack(alignment: .top) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                    Text(error).font(.callout)
                    Spacer()
                    Button { self.error = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain)
                }
                .padding(10)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
                .padding(10)
            }
        }
    }

    // MARK: - Canvas

    private var canvas: some View {
        GeometryReader { g in
            ZStack {
                Color.gray.opacity(0.14)
                    .contentShape(Rectangle())
                    .onTapGesture { selected = nil }
                if let f = frame {
                    let fit: CGFloat = max(0.02, min((g.size.width - 32) / CGFloat(f.w), (g.size.height - 32) / CGFloat(f.h)))
                    let scale: CGFloat = zoom ?? fit
                    if zoom == nil {
                        placedFrame(f, scale: scale)
                    } else {
                        ScrollView([.horizontal, .vertical]) {
                            placedFrame(f, scale: scale).padding(16)
                        }
                    }
                } else {
                    emptyPage
                }
            }
            .coordinateSpace(name: space)
        }
    }

    private func placedFrame(_ f: DesignFrame, scale: CGFloat) -> some View {
        frameView(f, scale: scale)
            .frame(width: CGFloat(f.w) * scale, height: CGFloat(f.h) * scale, alignment: .topLeading)
            .shadow(color: .black.opacity(0.15), radius: 4, y: 1)
    }

    /// A page without artboards, as Claude's: the message, Add an artboard, and the tips.
    private var emptyPage: some View {
        ScrollView {
            VStack(spacing: 16) {
                Text("This canvas has no artboards yet. Add one, or let the agent add some.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                artboardMenu {
                    Label("Add an artboard", systemImage: "plus")
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(Theme.sunken, in: Capsule())
                }
                .accessibilityIdentifier("design.addArtboard")
                ArtifactTipStage(type: "design")
            }
            .padding(24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
    }

    /// The artboard sizes, as a menu with the given label.
    private func artboardMenu<MenuLabel: View>(@ViewBuilder label: () -> MenuLabel) -> some View {
        Menu {
            Section("Live HTML") {
                Button("Web page, responsive") { addLiveFrame(page: true) }
                Button("App screen  390 \u{00d7} 844") { addLiveFrame(page: false) }
            }
            Section("Drawn") {
                ForEach(DesignDoc.presets) { p in
                    Button(p.title) { addFrame(p.key) }
                }
            }
        } label: {
            label()
        }
    }

    // MARK: - Bottom toolbar

    /// Select, hand, text, artboard, sticky, pen, rectangle, then comment, Ask and the zoom.
    private var toolBar: some View {
        HStack(spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    toolButton("select", "cursorarrow", "Select")
                    toolButton("hand", "hand.raised", "Hand")
                    Button { tool = "select"; addLayer("text") } label: { toolIcon("textformat", on: false) }
                        .accessibilityLabel("Text")
                    artboardMenu { toolIcon("number.square", on: false) }
                        .accessibilityLabel("Artboard")
                    Button { tool = "select"; addSticky() } label: { toolIcon("note.text", on: false) }
                        .accessibilityLabel("Sticky note")
                    toolButton("pen", "pencil.tip", "Pen")
                    Button { tool = "select"; addLayer("rect") } label: { toolIcon("rectangle", on: false) }
                        .accessibilityLabel("Rectangle")
                    Divider().frame(height: 22).padding(.horizontal, 4)
                    Button { showComments = true } label: {
                        toolIcon(openComments.isEmpty ? "text.bubble" : "text.bubble.fill", on: false)
                    }
                    .accessibilityLabel("Comment")
                    ArtifactAskButton(action: { asking.toggle() })
                }
                .padding(.horizontal, 10)
            }
            Menu {
                Button("50%") { zoom = 0.5 }
                Button("100%") { zoom = 1 }
                Button("200%") { zoom = 2 }
                Button("Fit") { zoom = nil }
            } label: {
                Text(zoom.map { "\(Int(($0 * 100).rounded()))%" } ?? "Fit")
                    .font(.callout).monospacedDigit()
                    .frame(minWidth: 44)
            }
            .padding(.trailing, 10)
            .accessibilityLabel("Zoom")
        }
        .buttonStyle(.plain)
        .padding(.vertical, 6)
        .background(.bar)
    }

    private func toolButton(_ key: String, _ symbol: String, _ label: String) -> some View {
        Button { tool = key } label: { toolIcon(symbol, on: tool == key) }
            .accessibilityLabel(label)
            .help(label)
    }

    private func toolIcon(_ symbol: String, on: Bool) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 16))
            .frame(width: 34, height: 34)
            .foregroundStyle(on ? Color.accentColor : Theme.ink)
            .background(RoundedRectangle(cornerRadius: 8).fill(on ? Color.accentColor.opacity(0.16) : Color.clear))
            .contentShape(Rectangle())
    }

    private func frameView(_ f: DesignFrame, scale: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            Rectangle()
                .fill(DesignColor.parse(f.fill) ?? Color.white)
                .frame(width: f.w, height: f.h)
                .onTapGesture { selected = nil }
            if f.isLive {
                DesignLiveArtboard(frame: f, systemCss: DesignArtboard.systemCss(system), edit: true,
                                   interactive: interacting == f.id, onMessage: { m in onLive(f.id, m) })
                    .frame(width: CGFloat(f.w), height: CGFloat(f.h))
                if interacting == f.id {
                    Rectangle()
                        .stroke(Color.accentColor, lineWidth: 3 / scale)
                        .frame(width: CGFloat(f.w), height: CGFloat(f.h))
                        .allowsHitTesting(false)
                }
            } else {
                ForEach(f.layers) { l in
                    placed(l, scale: scale, top: true)
                }
                .allowsHitTesting(tool == "select")
                if let l = layer, tool == "select" {
                    selectionOverlay(l, scale: scale, in: f)
                }
                if tool == "pen" {
                    penLayer(scale: scale)
                }
            }
        }
        .frame(width: CGFloat(f.w), height: CGFloat(f.h), alignment: .topLeading)
        .clipped()
        .scaleEffect(scale, anchor: .topLeading)
    }

    /// A drawn artboard as it looks, without selection or gestures (Play).
    private func staticFrame(_ f: DesignFrame, scale: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            Rectangle()
                .fill(DesignColor.parse(f.fill) ?? Color.white)
                .frame(width: f.w, height: f.h)
            ForEach(f.layers) { l in
                placed(l, scale: scale, top: true)
            }
        }
        .frame(width: CGFloat(f.w), height: CGFloat(f.h), alignment: .topLeading)
        .clipped()
        .scaleEffect(scale, anchor: .topLeading)
        .allowsHitTesting(false)
    }

    /// The pen: a drag on the artboard draws a line from where it starts to where it ends.
    private func penLayer(scale: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            Color.clear
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 2)
                    .onChanged { v in
                        if penStart == nil { penStart = v.startLocation }
                        penEnd = v.location
                    }
                    .onEnded { v in
                        let start = penStart ?? v.startLocation
                        penStart = nil
                        penEnd = nil
                        addPenLine(from: start, to: v.location)
                    })
            if let a = penStart, let b = penEnd {
                Path { p in p.move(to: a); p.addLine(to: b) }
                    .stroke(Color.accentColor, style: StrokeStyle(lineWidth: 3 / scale, lineCap: .round))
                    .allowsHitTesting(false)
            }
        }
    }

    /// Where a layer's box starts in its parent, and its size (a line keeps its direction in w and h).
    private func box(_ l: DesignLayer) -> CGRect {
        if l.kind == "line" {
            return CGRect(x: min(l.x, l.x + l.w), y: min(l.y, l.y + l.h), width: max(1, abs(l.w)), height: max(1, abs(l.h)))
        }
        return CGRect(x: l.x, y: l.y, width: max(0, l.w), height: max(0, l.h))
    }

    private func placed(_ l: DesignLayer, scale: CGFloat, top: Bool) -> AnyView {
        if l.hidden { return AnyView(EmptyView()) }
        let b = box(l)
        let moving = dragId == l.id
        var w: CGFloat = b.width
        var h: CGFloat = b.height
        if let r = resizing, selected == l.id, l.kind != "line" { w = max(1, w + r.width); h = max(1, h + r.height) }
        let shadowColor = l.shadow.flatMap { DesignColor.parse($0.color) } ?? Color.clear
        let view = shape(l, w: w, h: h, scale: scale)
            .frame(width: w, height: h, alignment: .topLeading)
            .rotationEffect(.degrees(Double(l.rot)))
            .opacity(Double(l.opacity))
            .shadow(color: shadowColor, radius: CGFloat((l.shadow?.blur ?? 0) / 2), x: CGFloat(l.shadow?.x ?? 0), y: CGFloat(l.shadow?.y ?? 0))
            .contentShape(Rectangle())
            .offset(x: b.minX + (moving ? dragOffset.width : 0), y: b.minY + (moving ? dragOffset.height : 0))
            .allowsHitTesting(!l.locked && (top || selected == l.id))
            .onTapGesture { select(l.id) }
            .gesture(DragGesture(minimumDistance: 3, coordinateSpace: .named(space))
                .onChanged { v in
                    if selected != l.id { select(l.id) }
                    dragId = l.id
                    dragOffset = CGSize(width: v.translation.width / scale, height: v.translation.height / scale)
                }
                .onEnded { v in
                    let dx = Double((v.translation.width / scale).rounded()), dy = Double((v.translation.height / scale).rounded())
                    dragId = nil
                    dragOffset = .zero
                    change(l.id) { $0.x += dx; $0.y += dy }
                })
        return AnyView(view)
    }

    private func shape(_ l: DesignLayer, w: CGFloat, h: CGFloat, scale: CGFloat) -> AnyView {
        let fill = DesignColor.parse(l.fill)
        let stroke = DesignColor.parse(l.stroke)
        let radius: CGFloat = min(CGFloat(l.radius), min(w, h) / 2)
        let sw = CGFloat(l.strokeWidth)
        switch l.kind {
        case "rect":
            return AnyView(RoundedRectangle(cornerRadius: radius)
                .fill(fill ?? Color.clear)
                .overlay(RoundedRectangle(cornerRadius: radius).stroke(stroke ?? Color.clear, lineWidth: stroke == nil ? 0 : sw)))
        case "ellipse":
            return AnyView(Ellipse()
                .fill(fill ?? Color.clear)
                .overlay(Ellipse().stroke(stroke ?? Color.clear, lineWidth: stroke == nil ? 0 : sw)))
        case "line":
            let lw = CGFloat(abs(l.w)), lh = CGFloat(abs(l.h))
            let start = CGPoint(x: l.w >= 0 ? 0 : lw, y: l.h >= 0 ? 0 : lh)
            let end = CGPoint(x: l.w >= 0 ? lw : 0, y: l.h >= 0 ? lh : 0)
            return AnyView(Path { p in p.move(to: start); p.addLine(to: end) }
                .stroke(stroke ?? Color.black, style: StrokeStyle(lineWidth: max(0.5, sw), lineCap: .round)))
        case "text":
            let f = l.font
            return AnyView(Text(l.text.isEmpty ? " " : l.text)
                .font(.system(size: CGFloat(f.size), weight: f.fontWeight, design: f.design))
                .italic(f.italic)
                .foregroundStyle(DesignColor.parse(f.color) ?? Color.black)
                .multilineTextAlignment(f.textAlignment)
                .lineSpacing(CGFloat(max(0, (f.lineHeight - 1.15) * f.size)))
                .frame(width: w, alignment: f.frameAlignment)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: w, height: h, alignment: .top)
                .background(RoundedRectangle(cornerRadius: radius).fill(fill ?? Color.clear))
                .overlay(RoundedRectangle(cornerRadius: radius).stroke(stroke ?? Color.clear, lineWidth: stroke == nil ? 0 : sw)))
        case "image":
            return AnyView(DesignImage(src: l.src, contain: l.fit == "contain", placeholder: fill ?? Color.gray.opacity(0.2))
                .frame(width: w, height: h)
                .clipShape(RoundedRectangle(cornerRadius: radius))
                .overlay(RoundedRectangle(cornerRadius: radius).stroke(stroke ?? Color.clear, lineWidth: stroke == nil ? 0 : sw)))
        case "group":
            return AnyView(ZStack(alignment: .topLeading) {
                ForEach(l.children) { c in placed(c, scale: scale, top: false) }
            }
            .frame(width: w, height: h, alignment: .topLeading))
        default:
            return AnyView(Rectangle().fill(fill ?? Color.clear))
        }
    }

    /// The selected layer's outline and resize handle, at its place in the frame.
    private func selectionOverlay(_ l: DesignLayer, scale: CGFloat, in f: DesignFrame) -> some View {
        let origin = absoluteOrigin(l.id, in: f.layers, offset: .zero) ?? .zero
        let b = box(l)
        let moving = dragId == l.id
        let rw: CGFloat = l.kind == "line" ? 0 : (resizing?.width ?? 0)
        let rh: CGFloat = l.kind == "line" ? 0 : (resizing?.height ?? 0)
        let w: CGFloat = max(1, b.width + rw)
        let h: CGFloat = max(1, b.height + rh)
        let x: CGFloat = origin.x + b.minX + (moving ? dragOffset.width : 0)
        let y: CGFloat = origin.y + b.minY + (moving ? dragOffset.height : 0)
        let handle: CGFloat = 16 / scale
        return ZStack(alignment: .topLeading) {
            Rectangle()
                .stroke(Color.accentColor, lineWidth: 1.5 / scale)
                .frame(width: w, height: h)
                .rotationEffect(.degrees(Double(l.rot)))
                .allowsHitTesting(false)
            if !l.locked && l.kind != "line" && l.kind != "group" {
                Circle()
                    .fill(Color.white)
                    .overlay(Circle().stroke(Color.accentColor, lineWidth: 1.5 / scale))
                    .frame(width: handle, height: handle)
                    .offset(x: w - handle / 2, y: h - handle / 2)
                    .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .named(space))
                        .onChanged { v in resizing = CGSize(width: v.translation.width / scale, height: v.translation.height / scale) }
                        .onEnded { v in
                            let dw = Double((v.translation.width / scale).rounded()), dh = Double((v.translation.height / scale).rounded())
                            resizing = nil
                            change(l.id) { $0.w = max(1, $0.w + dw); $0.h = max(1, $0.h + dh) }
                        })
            }
        }
        .offset(x: x, y: y)
    }

    /// The offset of a layer's parent groups in the frame (nil when it is not in this list).
    private func absoluteOrigin(_ id: String, in list: [DesignLayer], offset: CGPoint) -> CGPoint? {
        for l in list {
            if l.id == id { return offset }
            if !l.children.isEmpty, let o = absoluteOrigin(id, in: l.children, offset: CGPoint(x: offset.x + CGFloat(l.x), y: offset.y + CGFloat(l.y))) { return o }
        }
        return nil
    }

    // MARK: - Layers

    private var layersList: some View {
        List {
            ForEach(frames) { f in
                Section {
                    ForEach(DesignDoc.rows(f.layers)) { row in
                        layerRow(row, frame: f)
                    }
                } header: {
                    Button {
                        frameId = f.id; selected = nil; interacting = nil
                    } label: {
                        HStack {
                            Image(systemName: "number")
                            Text(f.name).fontWeight(frame?.id == f.id ? .bold : .regular)
                            if f.isLive {
                                Text(f.responsive ? "Page" : "Live").font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .listStyle(.plain)
    }

    private func layerRow(_ row: DesignRow, frame f: DesignFrame) -> some View {
        let l = row.layer
        return HStack(spacing: 8) {
            Image(systemName: symbol(l.kind)).frame(width: 18).foregroundStyle(.secondary)
            Text(l.name).lineLimit(1).opacity(l.hidden ? 0.45 : 1)
            Spacer()
            Button { change(l.id, frame: f.id) { $0.locked.toggle() } } label: { Image(systemName: l.locked ? "lock.fill" : "lock.open") }
                .buttonStyle(.borderless).foregroundStyle(l.locked ? Color.primary : Color.secondary)
            Button { change(l.id, frame: f.id) { $0.hidden.toggle() } } label: { Image(systemName: l.hidden ? "eye.slash" : "eye") }
                .buttonStyle(.borderless).foregroundStyle(l.hidden ? Color.primary : Color.secondary)
        }
        .padding(.leading, CGFloat(row.depth) * 14)
        .contentShape(Rectangle())
        .listRowBackground(selected == l.id ? Color.accentColor.opacity(0.14) : Color.clear)
        .onTapGesture { frameId = f.id; select(l.id) }
    }

    private func symbol(_ kind: String) -> String {
        switch kind {
        case "rect": return "rectangle"
        case "ellipse": return "circle"
        case "text": return "textformat"
        case "image": return "photo"
        case "line": return "line.diagonal"
        case "group": return "square.on.square"
        default: return "square"
        }
    }

    // MARK: - Inspector

    @ViewBuilder
    private var inspector: some View {
        if let l = layer {
            layerInspector(l)
        } else if let f = frame {
            if f.isLive { liveInspector(f) } else { frameInspector(f) }
        } else {
            Text("Add an artboard to start.").foregroundStyle(.secondary)
        }
    }

    private func layerBinding<T>(_ key: WritableKeyPath<DesignLayer, T>, _ fallback: T) -> Binding<T> {
        Binding<T>(
            get: { layer?[keyPath: key] ?? fallback },
            set: { value in if let s = selected { change(s) { $0[keyPath: key] = value } } })
    }

    private func colorBinding(_ key: WritableKeyPath<DesignLayer, String>) -> Binding<Color> {
        Binding<Color>(
            get: { DesignColor.parse(layer?[keyPath: key] ?? "") ?? Color.clear },
            set: { c in if let s = selected { change(s) { $0[keyPath: key] = DesignColor.hex(c) } } })
    }

    private func numberField(_ label: String, _ value: Binding<Double>) -> some View {
        HStack(spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary).frame(width: 18, alignment: .leading)
            TextField(label, value: value, format: .number.precision(.fractionLength(0...2)))
                .textFieldStyle(.roundedBorder)
                #if os(iOS)
                .keyboardType(.decimalPad)
                #endif
        }
    }

    private func colorRow(_ title: String, _ key: WritableKeyPath<DesignLayer, String>) -> some View {
        HStack {
            ColorPicker(title, selection: colorBinding(key), supportsOpacity: true)
            if let l = layer, l[keyPath: key] != "none" {
                Button("None") { if let s = selected { change(s) { $0[keyPath: key] = "none" } } }
                    .buttonStyle(.borderless).font(.caption)
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder _ body: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            body()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 12)
    }

    private func layerInspector(_ l: DesignLayer) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            section("Layer") {
                TextField("Name", text: layerBinding(\.name, "")).textFieldStyle(.roundedBorder)
            }
            section("Position") {
                Grid(horizontalSpacing: 8, verticalSpacing: 6) {
                    GridRow { numberField("X", layerBinding(\.x, 0)); numberField("Y", layerBinding(\.y, 0)) }
                    GridRow { numberField("W", layerBinding(\.w, 0)); numberField("H", layerBinding(\.h, 0)) }
                    GridRow { numberField("\u{21bb}", layerBinding(\.rot, 0)); numberField("R", layerBinding(\.radius, 0)) }
                }
                if let f = frame, DesignDoc.parent(f.layers, of: l.id) == nil {
                    HStack {
                        Button("Centre") { change(l.id) { $0.x = ((f.w - $0.w) / 2).rounded() } }
                        Button("Middle") { change(l.id) { $0.y = ((f.h - $0.h) / 2).rounded() } }
                    }
                    .buttonStyle(.bordered).controlSize(.small)
                }
            }
            if l.kind == "text" {
                section("Text") {
                    TextEditor(text: layerBinding(\.text, ""))
                        .frame(minHeight: 70, maxHeight: 120)
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.secondary.opacity(0.3)))
                    Picker("Font", selection: layerBinding(\.font.family, "sans")) {
                        Text("Sans").tag("sans"); Text("Serif").tag("serif"); Text("Mono").tag("mono"); Text("Rounded").tag("rounded")
                    }
                    Picker("Weight", selection: layerBinding(\.font.weight, 400)) {
                        Text("Light").tag(300); Text("Regular").tag(400); Text("Medium").tag(500)
                        Text("Semibold").tag(600); Text("Bold").tag(700); Text("Heavy").tag(800)
                    }
                    Picker("Align", selection: layerBinding(\.font.align, "left")) {
                        Image(systemName: "text.alignleft").tag("left")
                        Image(systemName: "text.aligncenter").tag("center")
                        Image(systemName: "text.alignright").tag("right")
                    }
                    .pickerStyle(.segmented)
                    Grid(horizontalSpacing: 8) {
                        GridRow { numberField("Aa", layerBinding(\.font.size, 24)); numberField("\u{2195}", layerBinding(\.font.lineHeight, 1.25)) }
                    }
                    Toggle("Italic", isOn: layerBinding(\.font.italic, false))
                    ColorPicker("Colour", selection: Binding<Color>(
                        get: { DesignColor.parse(layer?.font.color ?? "") ?? Color.black },
                        set: { c in change(l.id) { $0.font.color = DesignColor.hex(c) } }))
                }
            }
            if l.kind == "image" {
                section("Image") {
                    TextField("https://", text: layerBinding(\.src, ""))
                        .textFieldStyle(.roundedBorder)
                        .disabled(l.src.hasPrefix("data:"))
                    Picker("Fit", selection: layerBinding(\.fit, "cover")) {
                        Text("Cover").tag("cover"); Text("Contain").tag("contain")
                    }
                    .pickerStyle(.segmented)
                }
            }
            section("Appearance") {
                if l.kind != "line" && l.kind != "group" { colorRow(l.kind == "text" ? "Background" : "Fill", \.fill) }
                if l.kind != "group" {
                    colorRow("Stroke", \.stroke)
                    numberField("\u{2500}", layerBinding(\.strokeWidth, 0))
                }
                HStack {
                    Text("Opacity").font(.callout)
                    Slider(value: layerBinding(\.opacity, 1), in: 0...1)
                    Text("\(Int((l.opacity * 100).rounded()))%").font(.caption).monospacedDigit().frame(width: 40, alignment: .trailing)
                }
                Toggle("Shadow", isOn: Binding<Bool>(
                    get: { layer?.shadow != nil },
                    set: { on in change(l.id) { $0.shadow = on ? DesignShadow() : nil } }))
            }
            section("Arrange") {
                HStack {
                    Button { arrange(l.id, "front") } label: { Image(systemName: "square.3.layers.3d.top.filled") }
                    Button { arrange(l.id, "forward") } label: { Image(systemName: "arrow.up") }
                    Button { arrange(l.id, "backward") } label: { Image(systemName: "arrow.down") }
                    Button { arrange(l.id, "back") } label: { Image(systemName: "square.3.layers.3d.bottom.filled") }
                }
                .buttonStyle(.bordered).controlSize(.small)
                HStack {
                    Button("Duplicate") { duplicate(l.id) }
                    Button("Comment") { showInspector = false; showComments = true }
                    Button("Delete", role: .destructive) { removeLayer(l.id) }
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
        }
    }

    private func frameInspector(_ f: DesignFrame) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            section("Frame") {
                TextField("Name", text: Binding<String>(get: { frame?.name ?? "" }, set: { v in changeFrame(f.id) { $0.name = v } }))
                    .textFieldStyle(.roundedBorder)
            }
            section("Size") {
                Menu("Preset") {
                    ForEach(DesignDoc.presets) { p in
                        Button(p.title) { changeFrame(f.id) { $0.w = p.w; $0.h = p.h } }
                    }
                }
                Grid(horizontalSpacing: 8) {
                    GridRow {
                        numberField("W", Binding<Double>(get: { frame?.w ?? 1 }, set: { v in changeFrame(f.id) { $0.w = max(1, min(10000, v)) } }))
                        numberField("H", Binding<Double>(get: { frame?.h ?? 1 }, set: { v in changeFrame(f.id) { $0.h = max(1, min(10000, v)) } }))
                    }
                }
            }
            section("Fill") {
                ColorPicker("Fill", selection: Binding<Color>(
                    get: { DesignColor.parse(frame?.fill ?? "") ?? Color.white },
                    set: { c in changeFrame(f.id) { $0.fill = DesignColor.hex(c) } }))
                if !swatches.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(swatches, id: \.self) { c in
                            Button { changeFrame(f.id) { $0.fill = c } } label: {
                                RoundedRectangle(cornerRadius: 4).fill(DesignColor.parse(c) ?? Color.clear).frame(width: 20, height: 20)
                                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.secondary.opacity(0.4)))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            section("Export") {
                HStack {
                    Button("PDF") { printDesign(f) }
                    Button("Play") { openPlay(f.id) }
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
            section("Frame actions") {
                HStack {
                    Button("Comment") { showInspector = false; showComments = true }
                    Button("Delete frame", role: .destructive) { removeFrame(f.id) }
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
            Text("Tap a layer to select it, drag to move it, drag the round handle to resize it.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    /// A live artboard: its name, its size on the canvas and kind, its tweaks, its picture slots,
    /// Play, Interact and Edit code, and its export as HTML or PDF.
    private func liveInspector(_ f: DesignFrame) -> some View {
        let slots = DesignArtboard.pictureSlots(f.html)
        return VStack(alignment: .leading, spacing: 4) {
            section(f.responsive ? "Page" : "Live artboard") {
                TextField("Name", text: Binding<String>(get: { frame?.name ?? "" }, set: { v in changeFrame(f.id) { $0.name = v } }))
                    .textFieldStyle(.roundedBorder)
            }
            section("Size on the canvas") {
                Grid(horizontalSpacing: 8) {
                    GridRow {
                        numberField("W", Binding<Double>(get: { frame?.w ?? 1 }, set: { v in changeFrame(f.id) { $0.w = max(40, min(8000, v)) } }))
                        numberField("H", Binding<Double>(get: { frame?.h ?? 1 }, set: { v in changeFrame(f.id) { $0.h = max(40, min(8000, v)) } }))
                    }
                }
                Toggle("Page: lays out at any width", isOn: Binding<Bool>(
                    get: { frame?.responsive ?? false },
                    set: { on in changeFrame(f.id) { $0.responsive = on } }))
                    .accessibilityIdentifier("design.responsive")
                Text(f.responsive ? "Shown at this width on the canvas; Play shows it at desktop, tablet and phone widths."
                                  : "A fixed format: a device screen, a poster, a post.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if !f.tweaks.isEmpty {
                section("Tweaks") {
                    ForEach(f.tweaks) { p in tweakRow(f.id, p) }
                }
                .accessibilityIdentifier("design.tweaks")
            }
            if !slots.isEmpty {
                section("Pictures") {
                    ForEach(slots, id: \.self) { slot in pictureRow(f, slot) }
                    Text("Choose a picture for a slot here, or tap the slot in the artboard while you interact with it.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            section("Artboard") {
                HStack {
                    Button("Play") { openPlay(f.id) }
                        .buttonStyle(.borderedProminent)
                    Button(interacting == f.id ? "Done" : "Interact") {
                        interacting = interacting == f.id ? nil : f.id
                        if interacting != nil { showInspector = false }
                    }
                    Button("Edit code") { afterInspector { codeTarget = DesignCodeTarget(id: f.id, name: f.name, html: f.html) } }
                        .accessibilityIdentifier("design.code")
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
            section("Export") {
                HStack {
                    ShareLink(item: DesignHTMLExport(html: DesignArtboard.doc(html: f.html, props: f.tweaks, pictures: f.pictures,
                                                                             systemCss: DesignArtboard.systemCss(system), edit: false)),
                              preview: SharePreview(f.name)) {
                        Text("HTML")
                    }
                    Button("PDF") { printDesign(f) }
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
            section("Frame actions") {
                HStack {
                    Button("Comment") { showInspector = false; showComments = true }
                    Button("Ask") { showInspector = false; asking = true }
                    Button("Delete artboard", role: .destructive) { removeFrame(f.id) }
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
        }
    }

    /// One tweak's control: a colour, a slider, a switch, a menu or a text field.
    @ViewBuilder
    private func tweakRow(_ fid: String, _ p: DesignProp) -> some View {
        switch p.type {
        case "color":
            HStack {
                ColorPicker(p.label, selection: Binding<Color>(
                    get: { DesignColor.parse(p.text) ?? Color.black },
                    set: { c in setProp(fid, p.key, .string(DesignColor.hex(c))) }), supportsOpacity: false)
                Text(p.text).font(.caption.monospaced()).foregroundStyle(.secondary)
            }
        case "number":
            HStack {
                Text(p.label).font(.callout).lineLimit(1)
                Slider(value: Binding<Double>(get: { p.number }, set: { v in setProp(fid, p.key, .number(v)) }),
                       in: p.lower...max(p.upper, p.lower + p.step), step: p.step)
                Text(DesignArtboard.number((p.number * 100).rounded() / 100) + p.unit)
                    .font(.caption).monospacedDigit().frame(minWidth: 40, alignment: .trailing)
            }
        case "boolean":
            Toggle(p.label, isOn: Binding<Bool>(get: { p.isOn }, set: { on in setProp(fid, p.key, .bool(on)) }))
        case "select":
            Picker(p.label, selection: Binding<String>(get: { p.text }, set: { v in setProp(fid, p.key, .string(v)) })) {
                ForEach(p.options, id: \.self) { o in Text(o).tag(o) }
            }
        default:
            HStack {
                Text(p.label).font(.callout).lineLimit(1)
                TextField(p.label, text: Binding<String>(get: { p.text }, set: { v in setProp(fid, p.key, .string(v)) }))
                    .textFieldStyle(.roundedBorder)
            }
        }
    }

    /// A picture slot: its picture, Choose or Replace, and Remove.
    private func pictureRow(_ f: DesignFrame, _ slot: String) -> some View {
        let src = f.pictures[slot]
        return HStack(spacing: 8) {
            Group {
                if let src {
                    DesignImage(src: src, contain: false, placeholder: Color.gray.opacity(0.15))
                } else {
                    RoundedRectangle(cornerRadius: 5).fill(Color.gray.opacity(0.1))
                        .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3])))
                }
            }
            .frame(width: 36, height: 28)
            .clipShape(RoundedRectangle(cornerRadius: 5))
            Text(slot).fontWeight(.medium).lineLimit(1)
            Spacer()
            Button(src == nil ? "Choose" : "Replace") { pickPicture(f.id, slot) }
            if src != nil {
                Button { setPicture(f.id, slot, nil) } label: { Image(systemName: "xmark") }
                    .accessibilityLabel("Remove the picture of \(slot)")
            }
        }
        .buttonStyle(.bordered).controlSize(.small)
    }

    // MARK: - Comments

    private var openComments: [JSONValue] { comments.filter { $0["resolved"]?.bool != true } }
    private var commentsTitle: String { openComments.isEmpty ? "Comments" : "Comments (\(openComments.count))" }

    private func anchorName(_ anchor: String) -> String {
        if let f = frames.first(where: { $0.id == anchor }) { return f.name }
        for f in frames { if let l = DesignDoc.find(f.layers, id: anchor) { return l.name } }
        return "the design"
    }

    private var commentsList: some View {
        List {
            Section("New comment on \(anchorName(selected ?? frame?.id ?? ""))") {
                TextField("Comment, or @Vertex to ask the agent", text: $commentDraft, axis: .vertical)
                Button("Comment") {
                    let text = commentDraft
                    Task { if await commentAct(["action": "add", "anchor": .string(selected ?? frame?.id ?? ""), "text": .string(text)]) { commentDraft = "" } }
                }
                .disabled(commentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            ForEach(Array(comments.enumerated()), id: \.offset) { _, c in
                commentThread(c)
            }
        }
    }

    private func commentThread(_ c: JSONValue) -> some View {
        let cid = c["id"]?.string ?? ""
        let resolved = c["resolved"]?.bool == true
        return Section("On \(anchorName(c["blockId"]?.string ?? ""))" + (resolved ? " (resolved)" : "")) {
            ForEach(Array((c["messages"]?.array ?? []).enumerated()), id: \.offset) { _, m in
                VStack(alignment: .leading, spacing: 2) {
                    Text(m["author"]?.string == "agent" ? "Vertex" : (m["name"]?.string ?? "You")).font(.caption.weight(.semibold))
                    Text(m["text"]?.string ?? "")
                }
            }
            if resolved {
                Button("Reopen") { Task { _ = await commentAct(["action": "reopen", "comment": .string(cid)]) } }
            } else {
                HStack {
                    TextField("Reply, or @Vertex", text: Binding<String>(get: { replyDrafts[cid] ?? "" }, set: { replyDrafts[cid] = $0 }))
                    Button("Reply") {
                        let text = replyDrafts[cid] ?? ""
                        Task { if await commentAct(["action": "reply", "comment": .string(cid), "text": .string(text)]) { replyDrafts[cid] = "" } }
                    }
                    .disabled((replyDrafts[cid] ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Button("Resolve") { Task { _ = await commentAct(["action": "resolve", "comment": .string(cid)]) } }
            }
        }
    }

    // MARK: - Editing

    private func select(_ layerId: String) {
        selected = layerId
    }

    private func queue(_ key: String, _ op: JSONValue) {
        if pending[key] == nil { order.append(key) }
        pending[key] = op
        status = "Editing\u{2026}"
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(600))
            if Task.isCancelled { return }
            await flush()
        }
    }

    private func change(_ layerId: String, frame fid: String? = nil, _ edit: (inout DesignLayer) -> Void) {
        guard let fi = frames.firstIndex(where: { $0.id == (fid ?? frame?.id ?? "") }) else { return }
        var updated: DesignLayer?
        DesignDoc.update(&frames[fi].layers, id: layerId) { l in
            edit(&l)
            updated = l
        }
        if let updated { queue("s:" + updated.id, .object(["op": "set_layer", "layer": updated.json])) }
    }

    private func changeFrame(_ fid: String, _ edit: (inout DesignFrame) -> Void) {
        guard let fi = frames.firstIndex(where: { $0.id == fid }) else { return }
        edit(&frames[fi])
        queue("f:" + fid, .object(["op": "set_frame", "frame": frames[fi].props]))
    }

    private func addLayer(_ kind: String) {
        guard let fi = frameIndex else { error = "Add an artboard first."; return }
        guard !frames[fi].isLive else { error = Self.liveNote; return }
        let l = DesignLayer.make(kind, in: frames[fi])
        let after: JSONValue = frames[fi].layers.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames[fi].layers.append(l)
        queue("a:" + l.id, .object(["op": "add_layer", "frame": .string(frames[fi].id), "after": after, "layer": l.json]))
        selected = l.id
        if !wide && kind == "text" { showInspector = true }
    }

    /// A sticky note: a yellow text box.
    private func addSticky() {
        guard let fi = frameIndex else { error = "Add an artboard first."; return }
        guard !frames[fi].isLive else { error = Self.liveNote; return }
        var l = DesignLayer.make("text", in: frames[fi])
        l.name = "Sticky note"
        l.w = 220; l.h = 220
        l.x = ((frames[fi].w - l.w) / 2).rounded(); l.y = ((frames[fi].h - l.h) / 2).rounded()
        l.fill = "#fff3a3"
        l.radius = 6
        l.text = "Note"
        l.font.size = 22
        l.shadow = DesignShadow(x: 0, y: 3, blur: 8, color: "rgba(0,0,0,0.18)")
        let after: JSONValue = frames[fi].layers.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames[fi].layers.append(l)
        queue("a:" + l.id, .object(["op": "add_layer", "frame": .string(frames[fi].id), "after": after, "layer": l.json]))
        selected = l.id
        if !wide { showInspector = true }
    }

    /// The pen's stroke as a line layer (in the artboard's points).
    private func addPenLine(from a: CGPoint, to b: CGPoint) {
        guard let fi = frameIndex, !frames[fi].isLive else { return }
        let dx = Double(b.x - a.x), dy = Double(b.y - a.y)
        guard abs(dx) + abs(dy) >= 2 else { return }
        var l = DesignLayer(id: DesignDoc.newId("l"), kind: "line", name: "Pen", x: Double(a.x).rounded(), y: Double(a.y).rounded(),
                            w: dx.rounded(), h: dy.rounded())
        l.stroke = "#1f1f1f"
        l.strokeWidth = 3
        let after: JSONValue = frames[fi].layers.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames[fi].layers.append(l)
        queue("a:" + l.id, .object(["op": "add_layer", "frame": .string(frames[fi].id), "after": after, "layer": l.json]))
    }

    // MARK: - Pages

    /// Keeps the shown page's artboards in `pages` (before a switch or a page op).
    private func syncPage() {
        if let i = pages.firstIndex(where: { $0.id == pageId }) { pages[i].frames = frames }
    }

    private func switchPage(_ pid: String) {
        syncPage()
        guard let p = pages.first(where: { $0.id == pid }) else { return }
        pageId = pid
        frames = p.frames
        frameId = frames.first?.id
        selected = nil
    }

    private func addPage() {
        syncPage()
        let p = DesignPage(id: DesignDoc.newId("p"), name: "Page \(pages.count + 1)", frames: [])
        let after: JSONValue = pages.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        pages.append(p)
        queue("ap:" + p.id, .object(["op": "add_page", "after": after, "page": .object(["id": .string(p.id), "name": .string(p.name), "frames": .array([])])]))
        legacyPages = false
        switchPage(p.id)
    }

    private func renamePage(_ name: String) {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty, let pid = pageId, let i = pages.firstIndex(where: { $0.id == pid }) else { return }
        pages[i].name = n
        queue("rp:" + pid, .object(["op": "rename_page", "id": .string(pid), "name": .string(n)]))
    }

    private func deletePage() {
        guard pages.count > 1, let pid = pageId else { return }
        pages.removeAll { $0.id == pid }
        queue("dp:" + pid, .object(["op": "delete_page", "id": .string(pid)]))
        pageId = nil
        if let first = pages.first { switchPage(first.id) }
    }

    private func addImage(_ url: String) {
        let link = url.trimmingCharacters(in: .whitespaces)
        guard link.hasPrefix("https://"), link.count > 8 else { error = "Use an https:// image address."; return }
        guard let fi = frameIndex else { error = "Add an artboard first."; return }
        guard !frames[fi].isLive else { error = Self.liveNote; return }
        var l = DesignLayer.make("image", in: frames[fi])
        l.src = link
        l.w = (frames[fi].w * 0.6).rounded(); l.h = (l.w * 0.66).rounded()
        l.x = ((frames[fi].w - l.w) / 2).rounded(); l.y = ((frames[fi].h - l.h) / 2).rounded()
        let after: JSONValue = frames[fi].layers.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames[fi].layers.append(l)
        queue("a:" + l.id, .object(["op": "add_layer", "frame": .string(frames[fi].id), "after": after, "layer": l.json]))
        selected = l.id
    }

    private func addFrame(_ preset: String) {
        guard let p = DesignDoc.presets.first(where: { $0.key == preset }) else { return }
        let f = DesignFrame(id: DesignDoc.newId("f"), name: p.name, w: p.w, h: p.h)
        let after: JSONValue = frames.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames.append(f)
        var op: [String: JSONValue] = ["op": "add_frame", "after": after, "frame": f.json]
        if !legacyPages, let pageId { op["page"] = .string(pageId) }
        queue("af:" + f.id, .object(op))
        frameId = f.id
        selected = nil
    }

    /// A new live artboard, as the web's Add menu: a responsive web page or an app screen.
    private func addLiveFrame(page: Bool) {
        let f = DesignArtboard.starter(page: page)
        let after: JSONValue = frames.last.map { JSONValue.string($0.id) } ?? JSONValue.null
        frames.append(f)
        var op: [String: JSONValue] = ["op": "add_frame", "after": after, "frame": f.json]
        if !legacyPages, let pageId { op["page"] = .string(pageId) }
        queue("af:" + f.id, .object(op))
        frameId = f.id
        selected = nil
        interacting = nil
    }

    /// The person's own edit of a live artboard's code (set_html); an empty one is refused.
    private func setHtml(_ fid: String, _ html: String) {
        guard !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let fi = frames.firstIndex(where: { $0.id == fid }), frames[fi].isLive else { return }
        frames[fi].html = html
        queue("fh:" + fid, .object(["op": "set_html", "id": .string(fid), "html": .string(html)]))
    }

    /// A tweak's value (set_props sends them all, merged into the artboard's own on the server).
    private func setProp(_ fid: String, _ key: String, _ value: JSONValue) {
        guard let fi = frames.firstIndex(where: { $0.id == fid }),
              let pi = frames[fi].tweaks.firstIndex(where: { $0.key == key }) else { return }
        frames[fi].tweaks[pi].value = frames[fi].tweaks[pi].checked(value)
        var values: [String: JSONValue] = [:]
        for p in frames[fi].tweaks { values[p.key] = p.value }
        queue("fp:" + fid, .object(["op": "set_props", "id": .string(fid), "values": .object(values)]))
    }

    /// The picture of a slot (nil empties it).
    private func setPicture(_ fid: String, _ slot: String, _ src: String?) {
        guard let fi = frames.firstIndex(where: { $0.id == fid }), frames[fi].isLive, DesignArtboard.isSlot(slot) else { return }
        if let src, !src.isEmpty { frames[fi].pictures[slot] = src } else { frames[fi].pictures.removeValue(forKey: slot) }
        queue("pic:" + fid + ":" + slot, .object(["op": "set_picture", "id": .string(fid), "slot": .string(slot), "src": .string(src ?? "")]))
    }

    private func pickPicture(_ fid: String, _ slot: String) {
        pictureFrame = fid
        pictureSlot = slot
        afterInspector { pickingPicture = true }
    }

    /// Runs what presents another sheet once the phone's inspector sheet is away (one sheet at a time).
    private func afterInspector(_ action: @escaping () -> Void) {
        guard showInspector else { action(); return }
        showInspector = false
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            action()
        }
    }

    private func pickedPicture(_ result: Result<URL, Error>) {
        guard let fid = pictureFrame, let slot = pictureSlot else { return }
        pictureFrame = nil
        pictureSlot = nil
        switch result {
        case .failure(let e):
            error = e.localizedDescription
        case .success(let url):
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { error = "That picture could not be read."; return }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
            guard let src = DesignArtboard.pictureSource(data, mime: mime) else { error = "Pick a PNG, JPEG, GIF or WebP image."; return }
            setPicture(fid, slot, src)
        }
    }

    /// What a live artboard says: a prototype link, a slot tapped, a picture dropped on a slot.
    private func onLive(_ fid: String, _ m: DesignLiveMessage) {
        switch m {
        case .go(let ref):
            syncPage()
            guard let to = DesignArtboard.find(ref, in: pages.flatMap { $0.frames }) else { return }
            interacting = nil
            if let p = pages.first(where: { pg in pg.frames.contains { $0.id == to.id } }), p.id != pageId { switchPage(p.id) }
            frameId = to.id
            selected = nil
        case .pick(let slot):
            pickPicture(fid, slot)
        case .picture(let slot, let src):
            if src.count <= DesignArtboard.maxPicture { setPicture(fid, slot, src) } else { error = "That picture is too big: pick a smaller one." }
        }
    }

    private func openPlay(_ fid: String?) {
        guard let start = fid ?? frames.first?.id else { return }
        interacting = nil
        afterInspector { play = DesignPlayTarget(id: start) }
    }

    /// Print or save as PDF: the page's artboards (or one), each a sheet of its own size.
    private func printDesign(_ f: DesignFrame?) {
        let title = info?.title ?? artifact.title
        let page = legacyPages ? nil : pageId
        let query = DesignArtboard.printQuery(id: id, page: page, frame: f?.id)
        afterInspector {
            Task {
                await flush()
                printTarget = DesignPrintTarget(title: title, query: query)
            }
        }
    }

    private func removeLayer(_ layerId: String) {
        guard let fi = frameIndex else { return }
        DesignDoc.remove(&frames[fi].layers, id: layerId)
        pending.removeValue(forKey: "s:" + layerId)
        order.removeAll { $0 == "s:" + layerId }
        queue("d:" + layerId, .object(["op": "delete_layer", "id": .string(layerId)]))
        selected = nil
        showInspector = false
    }

    private func removeFrame(_ fid: String) {
        if interacting == fid { interacting = nil }
        frames.removeAll { $0.id == fid }
        queue("df:" + fid, .object(["op": "delete_frame", "id": .string(fid)]))
        frameId = frames.first?.id
        selected = nil
    }

    private func duplicate(_ layerId: String) {
        guard let fi = frameIndex, var copy = DesignDoc.find(frames[fi].layers, id: layerId) else { return }
        func reid(_ l: inout DesignLayer) {
            l.id = DesignDoc.newId("l")
            l.raw["id"] = .string(l.id)
            for i in l.children.indices { reid(&l.children[i]) }
        }
        reid(&copy)
        copy.name += " copy"
        copy.x += 16; copy.y += 16
        let parentId = DesignDoc.parent(frames[fi].layers, of: layerId)
        if let parentId {
            DesignDoc.update(&frames[fi].layers, id: parentId) { g in
                if let i = g.children.firstIndex(where: { $0.id == layerId }) { g.children.insert(copy, at: i + 1) }
            }
        } else if let i = frames[fi].layers.firstIndex(where: { $0.id == layerId }) {
            frames[fi].layers.insert(copy, at: i + 1)
        }
        var op: [String: JSONValue] = ["op": "add_layer", "frame": .string(frames[fi].id), "after": .string(layerId), "layer": copy.json]
        if let parentId { op["parent"] = .string(parentId) }
        queue("a:" + copy.id, .object(op))
        selected = copy.id
    }

    /// Front, back, forward or backward among the layer's siblings.
    private func arrange(_ layerId: String, _ to: String) {
        guard let fi = frameIndex else { return }
        let parentId = DesignDoc.parent(frames[fi].layers, of: layerId)
        var after: JSONValue = .null
        func move(_ list: inout [DesignLayer]) {
            guard let i = list.firstIndex(where: { $0.id == layerId }) else { return }
            let n = list.count - 1
            var j = i
            switch to {
            case "front": j = n
            case "back": j = 0
            case "forward": j = min(n, i + 1)
            default: j = max(0, i - 1)
            }
            if j == i { return }
            let l = list.remove(at: i)
            list.insert(l, at: j)
            after = j > 0 ? .string(list[j - 1].id) : .null
        }
        if let parentId {
            DesignDoc.update(&frames[fi].layers, id: parentId) { g in move(&g.children) }
        } else {
            move(&frames[fi].layers)
        }
        var op: [String: JSONValue] = ["op": "move_layer", "id": .string(layerId), "frame": .string(frames[fi].id), "after": after]
        if let parentId { op["parent"] = .string(parentId) }
        queue("m:" + layerId + ":" + DesignDoc.newId(""), .object(op))
    }

    // MARK: - Server

    private func adopt(_ v: JSONValue) {
        if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
        if let s = v["stamp"]?.string { stamp = s }
        if let d = v["design"] {
            let read = DesignPage.read(d)
            pages = read.pages
            legacyPages = read.legacy
            if pageId == nil || !pages.contains(where: { $0.id == pageId }) { pageId = pages.first?.id }
            frames = pages.first(where: { $0.id == pageId })?.frames ?? []
            swatches = (d["styles"]?["colors"]?.array ?? []).compactMap { $0.string }
            if let fid = frameId, !frames.contains(where: { $0.id == fid }) { frameId = frames.first?.id }
            if frameId == nil { frameId = frames.first?.id }
            if let s = selected, let f = frame, DesignDoc.find(f.layers, id: s) == nil { selected = nil }
        }
        if let c = v["comments"]?.array { comments = c }
        if let s = v["designSystem"] {
            system = s.isNull ? nil : s
        } else if let s = v["design"]?["system"] {
            system = s.isNull ? nil : s
        }
        loaded = true
    }

    private func run() async {
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/design", query: ["id": id])
            adopt(v)
        } catch {
            self.error = error.localizedDescription
            return
        }
        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(2500))
            if Task.isCancelled { break }
            if !pending.isEmpty || inflight || dragId != nil || resizing != nil { continue }
            do {
                var q: [String: String] = ["id": id]
                if let stamp { q["stamp"] = stamp }
                let v = try await store.rpc.http("GET", "api/artifacts/design", query: q)
                if v["same"]?.bool == true || !pending.isEmpty || inflight || dragId != nil { continue }
                adopt(v)
            } catch {
                // The next poll tries again.
            }
        }
    }

    private func flush() async {
        saveTask?.cancel()
        if inflight || pending.isEmpty { return }
        let ops = order.compactMap { pending[$0] }
        pending = [:]
        order = []
        inflight = true
        status = "Saving\u{2026}"
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/design/ops", json: .object(["id": .string(id), "ops": .array(ops)]))
            if let s = v["stamp"]?.string { stamp = s }
            if let a = v["artifact"], let next = ArtifactInfo(a) { info = next }
            if pending.isEmpty && dragId == nil && resizing == nil { adopt(v) }
            status = "Saved"
        } catch {
            self.error = error.localizedDescription
            status = ""
        }
        inflight = false
        if !pending.isEmpty { await flush() }
    }

    private func commentAct(_ input: [String: JSONValue]) async -> Bool {
        var body = input
        body["id"] = .string(id)
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/design/comment", json: .object(body))
            if let c = v["comments"]?.array { comments = c }
            if let s = v["stamp"]?.string { stamp = s }
            if v["asked"]?.bool == true { status = "Vertex is working on it\u{2026}" }
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask about the selected layer (or artboard); the Ask bar shows the error when it throws.
    private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return }
        await flush()
        var body: [String: JSONValue] = ["id": .string(id), "text": .string(text), "anchor": .string(selected ?? frame?.id ?? "")]
        if !legacyPages, let pageId { body["page"] = .string(pageId) }
        _ = try await store.rpc.http("POST", "api/artifacts/design/ask", json: .object(body))
        status = "Vertex is designing\u{2026}"
        stamp = nil
    }

    private func restore(_ number: Int) async {
        await flush()
        do {
            _ = try await store.rpc.http("POST", "api/artifacts/design/restore", json: .object(["id": .string(id), "version": .number(Double(number))]))
            let v = try await store.rpc.http("GET", "api/artifacts/design", query: ["id": id])
            adopt(v)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// An image layer: a link loaded with AsyncImage, or an uploaded image kept as a data URL.
struct DesignImage: View {
    var src: String
    var contain: Bool
    var placeholder: Color

    var body: some View {
        if src.hasPrefix("data:"), let image = decoded {
            sized(Image(uiImage: image).resizable())
        } else if src.hasPrefix("https://"), let url = URL(string: src) {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    sized(image.resizable())
                } else {
                    blank
                }
            }
        } else {
            blank
        }
    }

    private var blank: some View {
        Rectangle().fill(placeholder).overlay(Image(systemName: "photo").foregroundStyle(.secondary))
    }

    @ViewBuilder
    private func sized(_ image: Image) -> some View {
        if contain {
            image.scaledToFit()
        } else {
            image.scaledToFill()
        }
    }

    private var decoded: UIImage? {
        guard let comma = src.firstIndex(of: ",") else { return nil }
        guard let data = Data(base64Encoded: String(src[src.index(after: comma)...])) else { return nil }
        return UIImage(data: data)
    }
}
