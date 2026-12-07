import SwiftUI

/// The tools of the native whiteboard editor.
enum WBTool: String, CaseIterable, Identifiable {
    case select, hand, sticky, rect, ellipse, diamond, text, arrow, line, pen, frame, comment
    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .select: return "cursorarrow"
        case .hand: return "hand.raised"
        case .sticky: return "note"
        case .rect: return "rectangle"
        case .ellipse: return "oval"
        case .diamond: return "diamond"
        case .text: return "textformat"
        case .arrow: return "arrow.up.right"
        case .line: return "line.diagonal"
        case .pen: return "scribble"
        case .frame: return "square.dashed"
        case .comment: return "bubble.left"
        }
    }

    var label: String {
        switch self {
        case .select: return "Select"
        case .hand: return "Pan"
        case .sticky: return "Sticky note"
        case .rect: return "Rectangle"
        case .ellipse: return "Ellipse"
        case .diamond: return "Diamond"
        case .text: return "Text"
        case .arrow: return "Arrow"
        case .line: return "Line"
        case .pen: return "Pen"
        case .frame: return "Frame"
        case .comment: return "Comment"
        }
    }

    /// Tools that place a new item where the person taps.
    var makesItem: Bool { [.sticky, .rect, .ellipse, .diamond, .text, .frame].contains(self) }
}

/// The text being written in an item.
struct WBTextEdit: Identifiable {
    var id: String
    var value: String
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

/// The native Whiteboard editor (ArtifactKinds.swift), as Claude's Whiteboard: an infinite canvas
/// of SwiftUI shapes with pan (drag the empty board) and pinch zoom, tap to select, drag to move,
/// sticky notes, shapes, text and frames placed with a tap, a pen drawn with a drag, arrows
/// dragged from one item to another, colours, text written in a field, comments pinned to an item
/// or a point (an @mention asks the agent), the inline Ask bar with its Working pill, the tips on
/// an empty board, and versions. Edits go item by item to
/// /api/artifacts/whiteboard/ops; the board is read again every 2.5 s, as on the web.
struct WhiteboardEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var info: ArtifactInfo?
    @State private var items: [WBItem] = []
    @State private var comments: [WBComment] = []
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
    @State private var selection: Set<String> = []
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

    private var title: String { info?.title ?? artifact.title }
    private var byId: [String: WBItem] { Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
    private var busy: Bool { moveOrigin != nil || resizeOrigin != nil || !penPoints.isEmpty || draftLine != nil || draftBox != nil || textEdit != nil }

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
                    canvas
                        .overlay {
                            if items.isEmpty {
                                ArtifactTipStage(type: "whiteboard").allowsHitTesting(false)
                            }
                        }
                        .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: artifact.id).padding(.top, 8) }
                    if asking {
                        ArtifactAskBar(artifactId: artifact.id,
                                       placeholder: selection.isEmpty ? "Describe a change" : "Describe a change to the selection",
                                       onAsk: { text in try await ask(text) }, onClose: { asking = false })
                            .padding(.horizontal, 12).padding(.vertical, 6)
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
            WBTextSheet(initial: edit.value, multiline: !(byId[edit.id]?.kind == "arrow" || byId[edit.id]?.kind == "frame"),
                        onSave: { value in saveText(edit.id, value) }, onCancel: { textEdit = nil })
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

    // MARK: - Toolbars

    @ToolbarContentBuilder private var toolbarContent: some ToolbarContent {
        if !embedded {
            ToolbarItem(placement: .cancellationAction) {
                Button("Done") { Task { await flush() }; close() }
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if !status.isEmpty {
                Text(status).font(.caption).foregroundStyle(.secondary)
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

    private var toolBar: some View {
        HStack(spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 2) {
                    ForEach(WBTool.allCases) { t in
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
                    if !selection.isEmpty {
                        Divider().frame(height: 24)
                        selectionControls
                    }
                }
                .padding(.horizontal, 8)
            }
            Divider().frame(height: 24)
            Button { zoom(by: 1 / 1.25) } label: { Image(systemName: "minus.magnifyingglass") }.buttonStyle(.plain)
            Text("\(Int((scale * 100).rounded()))%").font(.caption).monospacedDigit().frame(minWidth: 40)
            Button { zoom(by: 1.25) } label: { Image(systemName: "plus.magnifyingglass") }.buttonStyle(.plain)
            Button("Fit") { fit() }.font(.callout)
            Button {
                commentTarget = nil
                openThread = nil
                showComments = true
            } label: { Image(systemName: "text.bubble") }
                .buttonStyle(.plain)
                .accessibilityLabel("Comment")
            ArtifactAskButton(action: { asking.toggle() })
                .padding(.trailing, 10)
        }
        .padding(.vertical, 6)
        .background(Theme.bg)
    }

    @ViewBuilder private var selectionControls: some View {
        Menu {
            ForEach(WBPalette.names, id: \.self) { name in
                Button {
                    recolor(name)
                } label: {
                    Label(name.capitalized, systemImage: "circle.fill")
                }
            }
        } label: {
            Image(systemName: "paintpalette").frame(width: 34, height: 34)
        }
        .accessibilityLabel("Colour")
        if selection.count == 1, let id = selection.first, let it = byId[id], it.hasText {
            Button { textEdit = WBTextEdit(id: it.id, value: it.text) } label: { Image(systemName: "character.cursor.ibeam").frame(width: 34, height: 34) }
                .buttonStyle(.plain).accessibilityLabel("Edit text")
        }
        if selection.count == 1, let id = selection.first, let it = byId[id], it.kind != "arrow" {
            Button {
                commentTarget = WBCommentTarget(item: it.id, point: nil)
                openThread = nil
                showComments = true
            } label: { Image(systemName: "text.bubble").frame(width: 34, height: 34) }
                .buttonStyle(.plain).accessibilityLabel("Comment")
        }
        Button { bringToFront() } label: { Image(systemName: "square.3.layers.3d.top.filled").frame(width: 34, height: 34) }
            .buttonStyle(.plain).accessibilityLabel("Bring to front")
        Button { duplicate() } label: { Image(systemName: "plus.square.on.square").frame(width: 34, height: 34) }
            .buttonStyle(.plain).accessibilityLabel("Duplicate")
        Button(role: .destructive) { remove(selection) } label: { Image(systemName: "trash").frame(width: 34, height: 34) }
            .buttonStyle(.plain).foregroundStyle(.red).accessibilityLabel("Delete")
    }

    // MARK: - The canvas

    private var canvas: some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                boardBackground
                ForEach(WBGeometry.sorted(items.filter { !$0.isStroke })) { it in
                    itemView(it)
                }
                strokes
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
        WBItemShape(item: it, scale: scale)
            .frame(width: w, height: h)
            .rotationEffect(.degrees(it.rot))
            .position(x: origin.x + w / 2, y: origin.y + h / 2)
            .onTapGesture(count: 2) { if it.hasText { selection = [it.id]; textEdit = WBTextEdit(id: it.id, value: it.text) } }
            .onTapGesture { tapItem(it) }
            .gesture(itemDrag(it))
    }

    private var strokes: some View {
        let map = byId
        let s = scale
        let o = offset
        let all = WBGeometry.sorted(items.filter { $0.isStroke })
        let pen = penPoints
        let draft = draftLine
        let box = draftBox
        return Canvas { ctx, _ in
            func sp(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * s + o.width, y: p.y * s + o.height) }
            for it in all {
                let color = WBPalette.line(it.color)
                let width = max(1, CGFloat(it.stroke) * s)
                if it.kind == "arrow" {
                    let (a, b) = WBGeometry.ends(it, map)
                    drawArrow(ctx, sp(a), sp(b), color: color, width: width, stroke: it.stroke * Double(s))
                    if !it.text.isEmpty {
                        let mid = CGPoint(x: (sp(a).x + sp(b).x) / 2, y: (sp(a).y + sp(b).y) / 2)
                        let label = Text(it.text).font(.system(size: max(6, 13 * s))).foregroundColor(WBPalette.text(it.color))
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
                    drawArrow(ctx, sp(start), sp(draft.end), color: .accentColor, width: 2, stroke: 2)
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

    private func drawArrow(_ ctx: GraphicsContext, _ a: CGPoint, _ b: CGPoint, color: Color, width: CGFloat, stroke: Double) {
        var line = Path()
        line.move(to: a)
        line.addLine(to: b)
        ctx.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
        let (p1, p2) = WBGeometry.head(a, b, stroke)
        var head = Path()
        head.move(to: p1)
        head.addLine(to: b)
        head.addLine(to: p2)
        ctx.stroke(head, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
    }

    @ViewBuilder private var selectionLayer: some View {
        let map = byId
        ForEach(Array(selection).sorted(), id: \.self) { id in
            if let it = map[id] {
                if it.kind == "arrow" {
                    let e = WBGeometry.ends(it, map)
                    Path { p in p.move(to: screen(e.0)); p.addLine(to: screen(e.1)) }
                        .stroke(Color.accentColor.opacity(0.35), lineWidth: CGFloat(it.stroke) * scale + 6)
                        .allowsHitTesting(false)
                } else {
                    let o = screen(CGPoint(x: it.x, y: it.y))
                    let w: CGFloat = CGFloat(it.w) * scale + 8
                    let h: CGFloat = CGFloat(it.h) * scale + 8
                    Rectangle()
                        .stroke(Color.accentColor, style: StrokeStyle(lineWidth: 1.5, dash: selection.count > 1 ? [4, 3] : []))
                        .frame(width: w, height: h)
                        .rotationEffect(.degrees(it.rot))
                        .position(x: o.x + w / 2 - 4, y: o.y + h / 2 - 4)
                        .allowsHitTesting(false)
                    if selection.count == 1 && it.rot == 0 {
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
        ForEach(comments.filter { !$0.resolved }) { c in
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

    private func pinPoint(_ c: WBComment, _ map: [String: WBItem]) -> CGPoint? {
        if let p = c.point { return p }
        guard let it = map[c.anchor] else { return nil }
        if it.kind == "arrow" {
            let (a, b) = WBGeometry.ends(it, map)
            return CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
        }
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
                case .sticky, .rect, .ellipse, .diamond, .text, .frame:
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
                case .sticky, .rect, .ellipse, .diamond, .text, .frame:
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
                    if !selection.contains(it.id) { selection = [it.id] }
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

    /// What moves with the selection: a frame takes along what is in it.
    private func movers() -> [String: WBItem] {
        var out: [String: WBItem] = [:]
        for id in selection {
            guard let it = byId[id] else { continue }
            out[id] = it
            if it.kind == "frame" {
                for o in items where o.kind != "arrow" && o.id != it.id && it.rect.contains(o.rect) { out[o.id] = o }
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
                items[i] = n
            }
            .onEnded { _ in
                if let o = resizeOrigin, let n = items.first(where: { $0.id == o.id }) { queue(set: n) }
                resizeOrigin = nil
            }
    }

    // MARK: - Taps and making things

    private func tapItem(_ it: WBItem) {
        switch tool {
        case .comment:
            commentTarget = WBCommentTarget(item: it.id, point: nil)
            openThread = nil
            showComments = true
            tool = .select
        default:
            if tool.makesItem { tool = .select }
            if selection.contains(it.id) && selection.count == 1 { return }
            selection = [it.id]
        }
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
            let s = WBPalette.defaultSize(tool.rawValue)
            makeItem(tool, box: CGRect(x: p.x - s.width / 2, y: p.y - s.height / 2, width: s.width, height: s.height))
            return
        }
        // A tap near an arrow, a line or a stroke selects it.
        let map = byId
        let tolerance = 10 / Double(scale)
        for it in WBGeometry.sorted(items.filter { $0.isStroke }).reversed() {
            if it.kind == "arrow" {
                let (a, b) = WBGeometry.ends(it, map)
                if WBGeometry.distance(p, a, b) <= tolerance { selection = [it.id]; return }
            } else {
                let pts = it.points.map { CGPoint(x: it.x + Double($0.x), y: it.y + Double($0.y)) }
                if pts.count > 1 {
                    for k in 1..<pts.count where WBGeometry.distance(p, pts[k - 1], pts[k]) <= tolerance + it.stroke {
                        selection = [it.id]
                        return
                    }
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
        items.append(it)
        queue(op: "add", item: it)
        return it
    }

    private func makeItem(_ t: WBTool, box: CGRect) {
        var it = WBItem(id: WBGeometry.newId(), kind: t.rawValue)
        it.x = WBGeometry.round(box.minX)
        it.y = WBGeometry.round(box.minY)
        it.w = WBGeometry.round(box.width)
        it.h = WBGeometry.round(box.height)
        if t == .frame { it.text = "Frame" }
        let made = add(it)
        selection = [made.id]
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
        for it in WBGeometry.sorted(items).reversed() where !it.isStroke && it.id != skip && it.rect.contains(p) { return it }
        return nil
    }

    // MARK: - Selection actions

    private func recolor(_ name: String) {
        for id in selection { if var it = byId[id] { it.color = name; replace(it) } }
    }

    private func bringToFront() {
        var z = topZ()
        for id in selection.sorted() { if var it = byId[id] { z += 1; it.z = z; replace(it) } }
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
            made.insert(add(it).id)
        }
        for id in selection.sorted() {
            guard var it = byId[id], it.kind == "arrow" else { continue }
            it.id = WBGeometry.newId()
            it.from = shifted(it.from, map)
            it.to = shifted(it.to, map)
            made.insert(add(it).id)
        }
        selection = made
    }

    private func shifted(_ end: WBEnd?, _ map: [String: String]) -> WBEnd? {
        guard let end else { return nil }
        switch end {
        case .item(let id): return .item(map[id] ?? id)
        case .point(let p): return .point(CGPoint(x: p.x + 24, y: p.y + 24))
        }
    }

    private func remove(_ ids: Set<String>) {
        var gone = ids
        for it in items where it.kind == "arrow" {
            if let f = it.from?.itemId, ids.contains(f) { gone.insert(it.id) }
            if let t = it.to?.itemId, ids.contains(t) { gone.insert(it.id) }
        }
        items.removeAll { gone.contains($0.id) }
        for id in gone { queueDelete(id) }
        selection = []
    }

    private func replace(_ it: WBItem) {
        guard let i = items.firstIndex(where: { $0.id == it.id }) else { return }
        items[i] = it
        queue(set: it)
    }

    private func saveText(_ id: String, _ value: String) {
        textEdit = nil
        guard var it = byId[id], it.text != value else { return }
        it.text = value
        if it.kind == "text" {
            var lines = 0
            let perLine: Double = max(40, it.w) / max(1, it.size * 0.55)
            for l in value.split(separator: "\n", omittingEmptySubsequences: false) {
                lines += max(1, Int((Double(l.count) / perLine).rounded(.up)))
            }
            it.h = max(it.h, (Double(lines) * it.size * 1.35 + 10).rounded())
        }
        replace(it)
    }

    // MARK: - The view

    private func fit(in given: CGSize? = nil) {
        let size = given ?? canvasSize
        guard size.width > 0, size.height > 0 else { return }
        guard let b = WBGeometry.bounds(items, byId) else {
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

    // MARK: - Saving, item by item

    private func queue(set item: WBItem) { queue(op: "set", item: item) }

    private func queue(op: String, item: WBItem) {
        var kind = op
        if op == "set", let prev = pending[item.id], prev["op"]?.string == "add" { kind = "add" }
        pending[item.id] = .object(["op": .string(kind), "item": item.json])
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
        if let list = v["board"]?["items"]?.array { items = list.compactMap { WBItem($0) } }
        if !keepComments, let list = v["comments"]?.array { comments = list.compactMap { WBComment($0) } }
        let ids = Set(items.map { $0.id })
        selection = selection.filter { ids.contains($0) }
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
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if Task.isCancelled { return }
            if inflight || !pendingOrder.isEmpty || busy || showComments { continue }
            var query: [String: String] = ["id": artifact.id]
            if let stamp { query["stamp"] = stamp }
            guard let v = try? await store.rpc.http("GET", "api/artifacts/whiteboard", query: query) else { continue }
            if v["same"]?.bool == true { continue }
            if inflight || !pendingOrder.isEmpty || busy { continue }
            adopt(v)
        }
    }

    private func reload() async {
        if let v = try? await store.rpc.http("GET", "api/artifacts/whiteboard", query: ["id": artifact.id]) { adopt(v) }
    }

    // MARK: - Comments, Ask, versions

    private func commentAct(_ body: [String: JSONValue]) async -> Bool {
        var json = body
        json["id"] = .string(artifact.id)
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

    /// Ask about the board (or the selected items); the Ask bar shows the error when it throws.
    private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        await flush()
        let ids: [JSONValue] = selection.sorted().map { JSONValue.string($0) }
        _ = try await store.rpc.http("POST", "api/artifacts/whiteboard/ask", json: .object(["id": .string(artifact.id), "text": .string(text), "items": .array(ids)]))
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

/// One item drawn at its size on screen (the editor sets its frame and position).
struct WBItemShape: View {
    var item: WBItem
    var scale: CGFloat

    var body: some View {
        switch item.kind {
        case "sticky":
            ZStack {
                RoundedRectangle(cornerRadius: 4 * scale).fill(Color.black.opacity(0.08)).offset(x: 2 * scale, y: 3 * scale)
                RoundedRectangle(cornerRadius: 4 * scale).fill(WBPalette.fill(item.color))
                label(16, color: Color(hex: 0x1F1F1F))
            }
        case "rect":
            ZStack {
                RoundedRectangle(cornerRadius: 8 * scale).fill(WBPalette.fill(item.color))
                RoundedRectangle(cornerRadius: 8 * scale).stroke(WBPalette.line(item.color), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                label(15, color: Color(hex: 0x1F1F1F))
            }
        case "ellipse":
            ZStack {
                Ellipse().fill(WBPalette.fill(item.color))
                Ellipse().stroke(WBPalette.line(item.color), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                label(15, color: Color(hex: 0x1F1F1F))
            }
        case "diamond":
            ZStack {
                WBDiamond().fill(WBPalette.fill(item.color))
                WBDiamond().stroke(WBPalette.line(item.color), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                label(14, color: Color(hex: 0x1F1F1F)).padding(.horizontal, CGFloat(item.w) * scale / 5)
            }
        case "text":
            Text(item.text.isEmpty ? "Text" : item.text)
                .font(.system(size: max(4, CGFloat(item.size) * scale)))
                .foregroundStyle(item.text.isEmpty ? Color.gray : WBPalette.text(item.color))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(4 * scale)
                .contentShape(Rectangle())
        case "frame":
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 10 * scale).fill(Color.white)
                RoundedRectangle(cornerRadius: 10 * scale).stroke(WBPalette.line(item.color).opacity(0.55), lineWidth: max(0.5, CGFloat(item.stroke) * scale))
                Text(item.text.isEmpty ? "Frame" : item.text)
                    .font(.system(size: max(4, 15 * scale), weight: .semibold))
                    .foregroundStyle(WBPalette.text(item.color))
                    .lineLimit(1)
                    .fixedSize()
                    .offset(x: 4 * scale, y: -24 * scale)
            }
        case "image":
            ZStack {
                Rectangle().fill(Color(hex: 0xECEAE4))
                if let url = URL(string: item.src), item.src.hasPrefix("https://") {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image {
                            image.resizable().scaledToFit()
                        } else {
                            Image(systemName: "photo").foregroundStyle(.secondary)
                        }
                    }
                } else {
                    Image(systemName: "photo").foregroundStyle(.secondary)
                }
                Rectangle().stroke(Color(hex: 0xC9C6BE), lineWidth: 1)
            }
        default:
            Color.clear
        }
    }

    private func label(_ size: CGFloat, color: Color) -> some View {
        Text(item.text)
            .font(.system(size: max(4, size * scale)))
            .foregroundStyle(color)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12 * scale)
            .padding(.vertical, 10 * scale)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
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
