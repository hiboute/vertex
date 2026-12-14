import SwiftUI
import Charts

/// One block of a doc in the native editor: text blocks in a DocTextView, lists with their
/// bullet, number or checkbox, quotes, toggles, code, dividers, tables, images, charts (with
/// their data), diagrams (drawn by the server, with their text), dates, a table of contents, and
/// the placeholder where Vertex is writing. A paragraph that starts with "@Vertex" says that
/// Return asks Vertex to write there.
struct DocBlockRow: View {
    var model: DocEditorModel
    var block: DocBlock
    /// Its number in a numbered list.
    var number: Int
    var editing: Bool
    var onlyBlock: Bool
    var openComments: () -> Void

    /// A toggle shows its hidden text.
    @State private var toggleOpen = true

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, verticalPadding)
            .overlay(alignment: .topTrailing) { commentBadge }
            .contextMenu { if editing { menu } }
            .id(block.id)
    }

    private var verticalPadding: CGFloat {
        switch block.t {
        case "title": return 12
        case "h1": return 10
        case "h2": return 8
        case "h3": return 6
        case "hr": return 8
        default: return 3
        }
    }

    @ViewBuilder private var content: some View {
        switch block.t {
        case "hr":
            Rectangle().fill(Theme.hairline).frame(height: 1).padding(.vertical, 6)
        case "code":
            code
        case "table":
            DocTableBlock(model: model, block: block, editing: editing)
        case "image":
            DocImageBlock(model: model, block: block, editing: editing)
        case "chart":
            DocChartEditBlock(model: model, block: block, editing: editing)
        case "diagram":
            DocDiagramBlock(model: model, block: block, editing: editing)
        case "pending":
            DocPendingBlock(html: block.html)
        case "date":
            DocDateChip(value: block.value)
        case "toc":
            DocTocBlock(model: model)
        case "toggle":
            toggle
        case "ul", "ol", "todo":
            HStack(alignment: .top, spacing: 8) {
                marker.font(.system(size: DocTextRole.body.size)).frame(minWidth: 18, alignment: .trailing)
                text(block.t == "todo" && block.checked ? .done : .body, placeholder: block.t == "todo" ? "To do" : "List")
            }
            .padding(.leading, CGFloat(block.indent) * 24)
        case "quote":
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 1.5).fill(Theme.borderStrong).frame(width: 3)
                text(.quote, placeholder: "Quote")
            }
            .fixedSize(horizontal: false, vertical: true)
        case "title":
            text(.title, placeholder: "Title")
        case "small":
            text(.small, placeholder: "Small text")
        case "h1":
            text(.h1, placeholder: "Heading 1")
        case "h2":
            text(.h2, placeholder: "Heading 2")
        case "h3":
            text(.h3, placeholder: "Heading 3")
        default:
            text(.body, placeholder: onlyBlock ? "Start typing, or @Vertex to ask" : "")
                .overlay(alignment: .topTrailing) { askLineHint }
        }
    }

    /// "@Vertex ..." at a paragraph: Return asks Vertex to write there.
    @ViewBuilder private var askLineHint: some View {
        if editing, block.t == "p", DocAskLine.request(DocHTML.plain(block.html)) != nil {
            Label("Return to ask Vertex to write here", systemImage: "sparkle")
                .font(.caption).foregroundStyle(Theme.brand)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(Theme.accentTint, in: Capsule())
                .allowsHitTesting(false)
        }
    }

    @ViewBuilder private var marker: some View {
        switch block.t {
        case "todo":
            Button {
                if editing { model.toggleChecked(block.id) }
            } label: {
                Image(systemName: block.checked ? "checkmark.square.fill" : "square")
                    .foregroundStyle(block.checked ? Theme.brand : Theme.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(block.checked ? "Done" : "Not done")
        case "ol":
            Text("\(number).").foregroundStyle(Theme.secondary).monospacedDigit()
        default:
            Text(["\u{2022}", "\u{25E6}", "\u{25AA}"][block.indent % 3]).foregroundStyle(Theme.secondary)
        }
    }

    private var code: some View {
        let id = block.id
        return DocTextView(value: block.text, role: .code, plain: true, editable: editing, focus: model.focus(for: id),
                           onChange: { model.codeChanged(id, text: $0) },
                           onReturn: nil,
                           onBackspaceAtStart: { text in
                               guard text.isEmpty else { return false }
                               model.turn(id, into: "p")
                               return true
                           },
                           onFocus: { model.focused(id, handle: $0) },
                           onSelection: { model.selectedText = $0 },
                           onFocusDone: { model.focusRequest = nil })
            .padding(12)
            .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    /// A toggle list item: the chevron, its summary, and its hidden text when open.
    private var toggle: some View {
        let id = block.id
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 6) {
                Button {
                    withAnimation(.easeOut(duration: 0.15)) { toggleOpen.toggle() }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(toggleOpen ? 90 : 0))
                        .frame(width: 18, height: DocTextRole.body.size * 1.35)
                        .foregroundStyle(Theme.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(toggleOpen ? "Collapse" : "Expand")
                text(.body, placeholder: "Toggle")
            }
            if toggleOpen {
                DocTextView(value: block.body, role: .body, plain: true, editable: editing,
                            onChange: { model.toggleBodyChanged(id, text: $0) },
                            onReturn: nil, onBackspaceAtStart: nil,
                            onFocus: { model.focused(id, handle: $0) },
                            onSelection: { model.selectedText = $0 })
                    .overlay(alignment: .topLeading) {
                        if block.body.isEmpty && editing {
                            Text("Empty toggle. Write inside it.").font(.system(size: DocTextRole.body.size))
                                .foregroundStyle(Theme.tertiary).allowsHitTesting(false)
                        }
                    }
                    .padding(.leading, 24)
            }
        }
    }

    private func text(_ role: DocTextRole, placeholder: String) -> some View {
        let id = block.id
        return DocTextView(value: block.html, role: role, editable: editing, align: block.align, focus: model.focus(for: id),
                           onChange: { model.textChanged(id, html: $0) },
                           onReturn: { head, tail in model.split(id, head: head, tail: tail) },
                           onBackspaceAtStart: { model.backspaceAtStart(id, html: $0) },
                           onFocus: { model.focused(id, handle: $0) },
                           onSelection: { model.selectedText = $0 },
                           onFocusDone: { model.focusRequest = nil })
            .overlay(alignment: .topLeading) {
                if block.html.isEmpty && editing && !placeholder.isEmpty && (onlyBlock || model.focusedId == id) {
                    Text(placeholder).font(.system(size: role.size)).foregroundStyle(Theme.tertiary).allowsHitTesting(false)
                }
            }
    }

    @ViewBuilder private var commentBadge: some View {
        let n = model.openComments(on: block.id)
        if n > 0 {
            Button(action: openComments) {
                Label("\(n)", systemImage: "text.bubble").font(.caption).labelStyle(.titleAndIcon)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(Theme.warnTint, in: Capsule())
            }
            .buttonStyle(.plain)
            .offset(x: 8, y: -4)
            .accessibilityLabel("\(n) comments")
        }
    }

    @ViewBuilder private var menu: some View {
        Menu("Turn into") {
            ForEach(DocBlockTypes.all.indices, id: \.self) { i in
                Button(DocBlockTypes.all[i].1) { model.turn(block.id, into: DocBlockTypes.all[i].0) }
            }
        }
        Button("Move up", systemImage: "arrow.up") { model.move(block.id, by: -1) }
        Button("Move down", systemImage: "arrow.down") { model.move(block.id, by: 1) }
        Button("Duplicate", systemImage: "plus.square.on.square") { model.duplicate(block.id) }
        if block.t != "pending" {
            Button("Edit with Vertex", systemImage: "sparkle") { model.editWithVertex(block.id) }
        }
        Button("Comment", systemImage: "text.bubble") {
            model.draft = DocDraft(blockId: block.id, quote: "")
            openComments()
        }
        Button("Delete", systemImage: "trash", role: .destructive) { model.remove(block.id) }
    }
}

/// The block types the "Turn into" menus offer.
enum DocBlockTypes {
    static let all: [(String, String)] = [("p", "Text"), ("title", "Title"), ("h1", "Heading 1"), ("h2", "Heading 2"), ("h3", "Heading 3"),
                                          ("small", "Small"), ("ul", "Bulleted list"), ("ol", "Numbered list"), ("todo", "Checklist"),
                                          ("toggle", "Toggle list"), ("quote", "Quote"), ("code", "Code")]
    /// The "Tt" menu: the text styles.
    static let styles: [(String, String)] = [("title", "Title"), ("h1", "Heading 1"), ("h2", "Heading 2"), ("h3", "Heading 3"),
                                             ("p", "Body"), ("small", "Small")]

    /// Each block's number in its numbered list (as the web editor counts them).
    static func numbers(_ blocks: [DocBlock]) -> [Int] {
        var out: [Int] = []
        for (i, b) in blocks.enumerated() {
            guard b.t == "ol" else { out.append(0); continue }
            var n = 1
            var k = i - 1
            while k >= 0 && blocks[k].t == "ol" && blocks[k].indent >= b.indent {
                if blocks[k].indent == b.indent { n += 1 }
                k -= 1
            }
            out.append(n)
        }
        return out
    }
}

// MARK: - Table of contents

/// The doc's headings as links: a tap scrolls to the heading.
struct DocTocBlock: View {
    var model: DocEditorModel

    var body: some View {
        let list = model.headings
        VStack(alignment: .leading, spacing: 6) {
            Text("Table of contents").font(.caption.weight(.semibold)).foregroundStyle(Theme.tertiary)
            if list.isEmpty {
                Text("Headings show here.").font(.callout).foregroundStyle(Theme.tertiary)
            }
            ForEach(list) { h in
                Button {
                    model.scrollTarget = h.id
                } label: {
                    Text(DocHTML.plain(h.html))
                        .font(.system(size: DocTextRole.body.size - 1))
                        .underline()
                        .foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                .padding(.leading, indent(h.t))
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func indent(_ t: String) -> CGFloat {
        switch t {
        case "h2": return 14
        case "h3": return 28
        default: return 0
        }
    }
}

// MARK: - Table

struct DocTableBlock: View {
    var model: DocEditorModel
    var block: DocBlock
    var editing: Bool

    private let cellWidth: CGFloat = 150

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ScrollView(.horizontal, showsIndicators: true) {
                Grid(horizontalSpacing: 0, verticalSpacing: 0) {
                    ForEach(Array(block.rows.enumerated()), id: \.offset) { r, row in
                        GridRow {
                            ForEach(Array(row.enumerated()), id: \.offset) { c, cell in
                                cellView(r, c, cell)
                            }
                        }
                    }
                }
                .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 1))
            }
            if editing {
                HStack(spacing: 14) {
                    Button("Row", systemImage: "plus") { model.addRow(block.id) }
                    Button("Column", systemImage: "plus") { model.addColumn(block.id) }
                    if block.rows.count > 1 {
                        Button("Row", systemImage: "minus") { model.removeRow(block.id) }
                    }
                    if (block.rows.first?.count ?? 0) > 1 {
                        Button("Column", systemImage: "minus") { model.removeColumn(block.id) }
                    }
                    Button(block.header ? "No header" : "Header row") { model.toggleHeader(block.id) }
                }
                .font(.caption)
                .buttonStyle(.borderless)
                .foregroundStyle(Theme.secondary)
            }
        }
    }

    private func cellView(_ r: Int, _ c: Int, _ cell: String) -> some View {
        let head = r == 0 && block.header
        let id = block.id
        return DocTextView(value: cell, role: head ? .header : .cell, editable: editing,
                           onChange: { model.setCell(id, row: r, column: c, html: $0) },
                           onReturn: nil, onBackspaceAtStart: nil,
                           onFocus: { model.focused(id, handle: $0) },
                           onSelection: { model.selectedText = $0 })
            .padding(8)
            .frame(width: cellWidth, alignment: .topLeading)
            .background(head ? Theme.sunken : Color.clear)
            .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 0.5))
    }
}

// MARK: - Image

struct DocImageBlock: View {
    var model: DocEditorModel
    var block: DocBlock
    var editing: Bool

    @State private var decoded: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            picture
                .frame(maxWidth: .infinity, alignment: block.width > 0 ? .center : .leading)
            if editing || !block.caption.isEmpty {
                let id = block.id
                DocTextView(value: block.caption, role: .caption, editable: editing,
                            onChange: { model.setCaption(id, html: $0) },
                            onReturn: nil, onBackspaceAtStart: nil,
                            onFocus: { model.focused(id, handle: $0) },
                            onSelection: { model.selectedText = $0 })
                    .overlay(alignment: .topLeading) {
                        if block.caption.isEmpty && editing {
                            Text("Add a caption").font(.caption).foregroundStyle(Theme.tertiary).allowsHitTesting(false)
                        }
                    }
            }
        }
        .task(id: block.src) { decoded = Self.decode(block.src) }
    }

    @ViewBuilder private var picture: some View {
        if let decoded {
            Image(uiImage: decoded).resizable().scaledToFit().frame(maxHeight: 480)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .accessibilityLabel(block.alt)
        } else if block.src.hasPrefix("http"), let url = URL(string: block.src) {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFit().frame(maxHeight: 480)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                } else if phase.error != nil {
                    unavailable
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 120)
                }
            }
            .accessibilityLabel(block.alt)
        } else {
            unavailable
        }
    }

    private var unavailable: some View {
        Label("Image not available", systemImage: "photo").font(.callout).foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity, minHeight: 80)
            .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    /// A data: URL's picture.
    static func decode(_ src: String) -> UIImage? {
        guard src.hasPrefix("data:image/"), let r = src.range(of: "base64,") else { return nil }
        guard let data = Data(base64Encoded: String(src[r.upperBound...])) else { return nil }
        return UIImage(data: data)
    }
}

// MARK: - Chart

struct DocChartPoint: Identifiable {
    var id: Int
    var label: String
    var series: String
    var seriesIndex: Int
    var value: Double
}

/// A chart block drawn with Swift Charts from its JSON: bar, line, area or pie.
struct DocChartBlock: View {
    var chart: DocChart

    private var points: [DocChartPoint] {
        var out: [DocChartPoint] = []
        for (s, series) in chart.series.enumerated() {
            for (i, label) in chart.labels.enumerated() {
                let v = i < series.values.count ? series.values[i] : 0
                out.append(DocChartPoint(id: s * 10_000 + i, label: label, series: series.name.isEmpty ? "Series \(s + 1)" : series.name,
                                         seriesIndex: s, value: v))
            }
        }
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !chart.title.isEmpty {
                Text(chart.title).font(.headline)
            }
            plot.frame(height: 240)
            if !chart.unit.isEmpty {
                Text(chart.unit).font(.caption).foregroundStyle(Theme.tertiary)
            }
        }
        .padding(12)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(chart.title.isEmpty ? "Chart" : chart.title)
    }

    @ViewBuilder private var plot: some View {
        switch chart.kind {
        case "pie": DocPieChart(points: points.filter { $0.seriesIndex == 0 })
        case "line": DocLineChart(points: points)
        case "area": DocAreaChart(points: points)
        default: DocBarChart(points: points)
        }
    }
}

private struct DocBarChart: View {
    var points: [DocChartPoint]
    var body: some View {
        Chart(points) { p in
            BarMark(x: .value("Label", p.label), y: .value("Value", p.value))
                .foregroundStyle(by: .value("Series", p.series))
                .position(by: .value("Series", p.series))
        }
    }
}

private struct DocLineChart: View {
    var points: [DocChartPoint]
    var body: some View {
        Chart(points) { p in
            LineMark(x: .value("Label", p.label), y: .value("Value", p.value))
                .foregroundStyle(by: .value("Series", p.series))
            PointMark(x: .value("Label", p.label), y: .value("Value", p.value))
                .foregroundStyle(by: .value("Series", p.series))
        }
    }
}

private struct DocAreaChart: View {
    var points: [DocChartPoint]
    var body: some View {
        Chart(points) { p in
            AreaMark(x: .value("Label", p.label), y: .value("Value", p.value))
                .foregroundStyle(by: .value("Series", p.series))
        }
    }
}

private struct DocPieChart: View {
    var points: [DocChartPoint]
    var body: some View {
        Chart(points) { p in
            SectorMark(angle: .value("Value", max(0, p.value)), innerRadius: .ratio(0.5), angularInset: 1)
                .foregroundStyle(by: .value("Label", p.label))
        }
    }
}


// MARK: - Chart with its data

/// A chart, and while editing: Edit data (title, kind, and the data as rows) and Edit with Vertex.
struct DocChartEditBlock: View {
    var model: DocEditorModel
    var block: DocBlock
    var editing: Bool

    @State private var text = ""
    @State private var title = ""
    @State private var kind = "bar"

    var body: some View {
        let chart = block.chart ?? DocChart()
        VStack(alignment: .leading, spacing: 8) {
            DocChartBlock(chart: chart)
            if model.editingSource == block.id && editing {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        TextField("Title", text: $title)
                            .textFieldStyle(.roundedBorder)
                            .accessibilityLabel("Chart title")
                        Picker("Chart type", selection: $kind) {
                            ForEach(DocChart.kinds.indices, id: \.self) { i in Text(DocChart.kinds[i].1).tag(DocChart.kinds[i].0) }
                        }
                        .pickerStyle(.menu)
                        .fixedSize()
                    }
                    DocSourceEditor(text: $text, label: "Chart data", hint: DocChart.csvHint,
                                    cancel: { model.editingSource = nil },
                                    apply: { _ = model.setChart(block.id, csv: text, title: title, kind: kind) })
                }
                .onAppear {
                    text = chart.csv
                    title = chart.title
                    kind = chart.kind
                }
            } else if editing {
                DocSourceTools(edit: "Edit data", open: { model.editingSource = block.id },
                               ask: { model.editWithVertex(block.id) })
            }
        }
    }
}

// MARK: - Diagram

/// A diagram: the server's drawing of its Mermaid flowchart (the doc's `charts`), and while
/// editing: Edit diagram (its text) and Edit with Vertex. An older server draws none: its text shows.
struct DocDiagramBlock: View {
    var model: DocEditorModel
    var block: DocBlock
    var editing: Bool

    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            picture
            if model.editingSource == block.id && editing {
                DocSourceEditor(text: $text, label: "Diagram text", hint: DocDiagram.hint,
                                cancel: { model.editingSource = nil },
                                apply: { model.setDiagram(block.id, src: text) })
                    .onAppear { text = block.src }
            } else if editing {
                DocSourceTools(edit: "Edit diagram", open: { model.editingSource = block.id },
                               ask: { model.editWithVertex(block.id) })
            }
        }
        .padding(12)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    @ViewBuilder private var picture: some View {
        if let svg = model.charts[block.id], !svg.isEmpty {
            let size = DocDiagram.size(svg) ?? CGSize(width: 480, height: 160)
            DocSVGView(svg: svg)
                .id(svg)
                .aspectRatio(size.width / max(size.height, 1), contentMode: .fit)
                .frame(maxWidth: DocDiagram.shownWidth(svg) ?? size.width)
                .frame(maxWidth: .infinity)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityLabel("Diagram")
        } else {
            Text(block.src)
                .font(.system(size: DocTextRole.code.size, design: .monospaced))
                .foregroundStyle(Theme.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
    }
}

/// Under a chart or a diagram: edit its source, or ask Vertex.
struct DocSourceTools: View {
    var edit: String
    var open: () -> Void
    var ask: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button(edit, action: open)
            Button(action: ask) { Label("Edit with Vertex", systemImage: "sparkle") }
        }
        .buttonStyle(.bordered)
        .controlSize(.small)
        .font(.caption)
    }
}

/// A chart's data or a diagram's text being edited: Cancel, Apply (Command-Return).
struct DocSourceEditor: View {
    @Binding var text: String
    var label: String
    var hint: String
    var cancel: () -> Void
    var apply: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextEditor(text: $text)
                .font(.system(size: DocTextRole.code.size, design: .monospaced))
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .scrollContentBackground(.hidden)
                .frame(minHeight: 110, maxHeight: 260)
                .padding(6)
                .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.brand, lineWidth: 1))
                .accessibilityLabel(label)
            Text(hint).font(.caption).foregroundStyle(Theme.tertiary)
            HStack {
                Spacer()
                Button("Cancel", action: cancel)
                    .buttonStyle(.bordered)
                Button("Apply", action: apply)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.return, modifiers: .command)
            }
            .controlSize(.small)
        }
    }
}

// MARK: - Placeholder and date

/// Where Vertex is writing its answer to an "@Vertex" line: the request, and a note.
struct DocPendingBlock: View {
    var html: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "sparkle").foregroundStyle(Theme.brand)
            Text(DocHTML.plain(html)).font(.system(size: DocTextRole.body.size))
            Spacer(minLength: 8)
            Text("Vertex is writing...").font(.caption).italic().foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(Theme.accentTint.opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous)
            .strokeBorder(Theme.brand.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        .accessibilityElement(children: .combine)
    }
}

/// A date block: its day as a chip.
struct DocDateChip: View {
    var value: String

    private var label: String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: value) else { return value }
        return d.formatted(date: .abbreviated, time: .omitted)
    }

    var body: some View {
        Label(label, systemImage: "calendar")
            .font(.system(size: DocTextRole.body.size - 2))
            .padding(.horizontal, 8).padding(.vertical, 3)
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }
}
