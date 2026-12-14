import SwiftUI

/// The live state of one open doc, as the web DocEditor (artifacts/client.js) keeps it: its tabs
/// and their blocks, the person's edits queued as ops (set, insert, delete, move, and tab_add,
/// tab_rename, tab_delete, tab_move) and sent 600 ms after the last keystroke to POST
/// /api/artifacts/doc/ops, a read every 2.5 s (GET /api/artifacts/doc with the stamp) that takes
/// the agent's edits and replies when nothing of ours is waiting, the pictures the server draws
/// for charts and diagrams, comments, versions, Ask, "Edit with Vertex" on a block or a selection,
/// "@Vertex" at an empty line, and Download (GET /api/artifacts/doc/export).
@MainActor @Observable
final class DocEditorModel {
    let id: String
    var title: String
    var createdAt: Date?
    var projectName = ""
    var version = 0
    var versions: [DocVersion] = []
    /// Every tab, the first ("main") included; never empty.
    var tabs: [DocTab] = [DocTab(id: DocTab.main, name: "Tab 1", blocks: [])]
    /// The open tab.
    var tabId = DocTab.main
    /// The server's drawings of the charts and diagrams (SVG), by block id.
    var charts: [String: String] = [:]
    var comments: [DocComment] = []
    var sessionId: String?
    var loaded = false
    var error: String?
    /// "Editing...", "Saving...", "Saved".
    var status = ""
    var waiting: DocWaiting?
    var focusedId: String?
    var selectedText = ""
    var focusRequest: DocFocus?
    var draft: DocDraft?
    /// The person's name on comments.
    var me = "You"
    /// "Make page wide": the doc's `wide` flag.
    var wide = false
    /// A heading a table of contents asked to scroll to.
    var scrollTarget: String?
    /// The Ask bar is open.
    var asking = false
    /// What the open Ask bar is about ("Edit with Vertex"); nil: the block being edited, if any.
    var askTarget: DocAskTarget?
    /// A diagram whose text is being edited.
    var editingSource: String?
    /// A download being made.
    var exporting: DocExportFormat?

    @ObservationIgnored weak var handle: DocTextHandle?
    @ObservationIgnored var rpc: RPCClient?
    @ObservationIgnored private var stamp: String?
    @ObservationIgnored private var pending: [JSONValue] = []
    @ObservationIgnored private var inflight = false
    @ObservationIgnored private var flushTask: Task<Void, Never>?
    @ObservationIgnored private var pendingTitle: String?
    @ObservationIgnored private var titleTask: Task<Void, Never>?
    @ObservationIgnored private var pendingWide: Bool?
    @ObservationIgnored private var serial = 0
    @ObservationIgnored private var demo = false

    init(id: String, title: String) {
        self.id = id
        self.title = title
    }

    /// The open tab's blocks (the first tab's when the open one is gone).
    var blocks: [DocBlock] {
        get { tabs.first(where: { $0.id == tabId })?.blocks ?? tabs.first?.blocks ?? [] }
        set {
            if let i = tabs.firstIndex(where: { $0.id == tabId }) { tabs[i].blocks = newValue }
            else if !tabs.isEmpty { tabs[0].blocks = newValue }
        }
    }
    /// The blocks of every tab, in order.
    var allBlocks: [DocBlock] { tabs.flatMap { $0.blocks } }
    /// The tab that holds a block.
    func tab(holding blockId: String) -> DocTab? { tabs.first { t in t.blocks.contains { $0.id == blockId } } }

    func index(_ blockId: String) -> Int? { blocks.firstIndex { $0.id == blockId } }
    func focus(for blockId: String) -> DocFocus? { focusRequest?.id == blockId ? focusRequest : nil }
    func openComments(on blockId: String) -> Int { comments.filter { !$0.resolved && $0.blockId == blockId }.count }
    /// The first version's author: the agent or the person.
    var author: String { versions.first?.author == "agent" ? "Vertex" : me }
    /// Where an insert goes: after the block being edited, or at the end.
    var anchorId: String? { focusedId.flatMap { index($0) != nil ? $0 : nil } ?? blocks.last?.id }
    /// Nothing written yet: no title and one empty paragraph.
    var isEmpty: Bool {
        title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && blocks.allSatisfy { $0.t == "p" && DocHTML.plain($0.html).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
    /// The headings a table of contents lists, in order.
    var headings: [DocBlock] { blocks.filter { DocBlock.headingTypes.contains($0.t) && !DocHTML.plain($0.html).isEmpty } }

    /// The doc's text, for the word and character count.
    var plainText: String {
        allBlocks.map { b -> String in
            switch b.t {
            case "code": return b.text
            case "table": return b.rows.map { r in r.map { DocHTML.plain($0) }.joined(separator: " ") }.joined(separator: " ")
            case "image": return DocHTML.plain(b.caption)
            case "toggle": return DocHTML.plain(b.html) + " " + b.body
            case "chart", "diagram", "toc", "hr", "date", "pending": return ""
            default: return DocHTML.plain(b.html)
            }
        }.joined(separator: "\n")
    }
    var wordCount: Int { plainText.split { $0 == " " || $0 == "\n" || $0 == "\t" }.count }
    var characterCount: Int { plainText.filter { $0 != "\n" }.count }

    // MARK: - Reading

    func load() async {
        #if DEBUG
        if Demo.isOn { adoptDemo(); return }
        #endif
        guard let rpc else { return }
        do {
            let v = try await rpc.http("GET", "api/artifacts/doc", query: ["id": id])
            adopt(v, blocks: true)
            loaded = true
        } catch {
            self.error = error.localizedDescription
            loaded = true
        }
    }

    /// Reads again every 2.5 s while the editor is open.
    func pollLoop() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if Task.isCancelled { break }
            await poll()
        }
    }

    func poll() async {
        if let w = waiting, Date.now.timeIntervalSince(w.at) > (w.commentId == nil ? 90 : 600) { waiting = nil }
        guard !demo, loaded, let rpc, !inflight, pending.isEmpty, pendingTitle == nil else { return }
        var query = ["id": id]
        if let stamp { query["stamp"] = stamp }
        guard let v = try? await rpc.http("GET", "api/artifacts/doc", query: query) else { return }
        if v["same"]?.bool == true { return }
        adopt(v, blocks: !inflight && pending.isEmpty)
    }

    private func adopt(_ v: JSONValue, blocks takeBlocks: Bool) {
        if let s = v["stamp"]?.string { stamp = s }
        adoptArtifact(v["artifact"])
        if let list = v["comments"]?.array {
            comments = list.compactMap(DocComment.init)
            endWaitingIfAnswered()
        }
        if let s = v["sessionId"]?.string { sessionId = s }
        if takeBlocks, let d = v["doc"] { adoptBlocks(d) }
        if takeBlocks { adoptCharts(v["charts"]) }
    }

    /// The server's drawings; an older server sends none for diagrams.
    private func adoptCharts(_ c: JSONValue?) {
        guard let o = c?.object else { return }
        let next = o.compactMapValues { $0.string }
        if next != charts { charts = next }
    }

    private func adoptArtifact(_ a: JSONValue?) {
        guard let a else { return }
        if pendingTitle == nil && titleTask == nil, let t = a["title"]?.string { title = t }
        createdAt = Dates.parse(a["createdAt"]) ?? createdAt
        projectName = a["projectName"]?.string ?? projectName
        let list: [DocVersion] = (a["versions"]?.array ?? []).compactMap { x in
            guard let n = x["number"]?.int else { return nil }
            return DocVersion(id: x["id"]?.string ?? "v\(n)", number: n, label: x["label"]?.string ?? "",
                              author: x["author"]?.string ?? "", createdAt: Dates.parse(x["createdAt"]))
        }
        if !list.isEmpty { versions = list }
        version = a["version"]?.int ?? list.last?.number ?? version
    }

    private func adoptBlocks(_ d: JSONValue) {
        let next = DocTab.all(d)
        if next != tabs { tabs = next }
        // A tab the agent (or another window) deleted: back to the first.
        if !tabs.contains(where: { $0.id == tabId }) { tabId = DocTab.main }
        if let e = editingSource, tab(holding: e) == nil { editingSource = nil }
        if pendingWide == nil { wide = d["wide"]?.bool ?? false }
    }

    private func endWaitingIfAnswered() {
        guard let w = waiting, let cid = w.commentId else { return }
        if let c = comments.first(where: { $0.id == cid }),
           c.messages.contains(where: { $0.isAgent && ($0.at ?? .distantPast) >= w.at.addingTimeInterval(-1) }) {
            waiting = nil
        }
    }

    #if DEBUG
    /// The offline demo: a neutral sample doc, edits kept on the device.
    private func adoptDemo() {
        demo = true
        var h = DocBlock(t: "h2"); h.html = "Weekly notes"
        var p = DocBlock(t: "p"); p.html = "A <b>sample</b> doc with <i>formatting</i>, a <a href=\"https://example.com\">link</a> and <span style=\"color:#2a62d1\">colour</span>."
        var a = DocBlock(t: "todo"); a.html = "Write the summary"; a.checked = true
        var b = DocBlock(t: "todo"); b.html = "Review the open questions"
        var t = DocBlock(t: "table"); t.rows = [["Item", "Status"], ["Draft", "Done"], ["Review", "Next"]]
        var c = DocBlock(t: "chart")
        var chart = DocChart(); chart.title = "Tasks per week"; chart.labels = ["W1", "W2", "W3"]
        chart.series = [DocChartSeries(name: "Tasks", values: [3, 5, 4])]
        c.chart = chart
        var d = DocBlock(t: "diagram"); d.src = "flowchart LR\n  A[Draft] --> B{Review}\n  B -- yes --> C[Publish]"
        var w = DocBlock(t: "pending"); w.html = "list two risks for this plan"
        var n1 = DocBlock(t: "h2"); n1.html = "Contacts"
        var n2 = DocBlock(t: "p"); n2.html = "The reviewer answers after 9."
        tabs = [DocTab(id: DocTab.main, name: "Plan", blocks: [h, p, a, b, t, c, d, w]),
                DocTab(id: "tnotes001", name: "Notes", blocks: [n1, n2])]
        charts = [d.id: DocEditorModel.demoDiagram]
        createdAt = .now
        versions = [DocVersion(id: "v1", number: 1, label: "", author: "agent", createdAt: .now)]
        version = 1
        loaded = true
    }

    /// The demo diagram as the server would draw it: three boxes and two arrows.
    static let demoDiagram = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 420 90\" width=\"420\" role=\"img\" aria-label=\"Diagram\" font-family=\"-apple-system,sans-serif\">"
        + "<g fill=\"none\" stroke=\"currentColor\" stroke-opacity=\".55\" stroke-width=\"1.4\"><path d=\"M110 45H160\"/><path d=\"M260 45H310\"/></g>"
        + "<rect x=\"10\" y=\"25\" width=\"100\" height=\"40\" rx=\"6\" fill=\"#4176e6\" fill-opacity=\".1\" stroke=\"#4176e6\"/>"
        + "<path d=\"M210 20L260 45L210 70L160 45Z\" fill=\"#e67e22\" fill-opacity=\".1\" stroke=\"#e67e22\"/>"
        + "<rect x=\"310\" y=\"25\" width=\"100\" height=\"40\" rx=\"20\" fill=\"#22c55e\" fill-opacity=\".1\" stroke=\"#22c55e\"/>"
        + "<g fill=\"currentColor\" font-size=\"13\" text-anchor=\"middle\"><text x=\"60\" y=\"50\">Draft</text><text x=\"210\" y=\"50\">Review</text><text x=\"360\" y=\"50\">Publish</text></g></svg>"
    #endif

    // MARK: - Saving

    private func queue(_ op: JSONValue) {
        if op["op"]?.string == "set", let bid = op["block"]?["id"]?.string {
            pending.removeAll { $0["op"]?.string == "set" && $0["block"]?["id"]?.string == bid }
        }
        pending.append(op)
        status = "Editing..."
        schedule()
    }

    private func schedule() {
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 600_000_000)
            if Task.isCancelled { return }
            await self?.flush()
        }
    }

    func flush() async {
        flushTask?.cancel()
        flushTask = nil
        guard !inflight, !pending.isEmpty || pendingTitle != nil || pendingWide != nil else { return }
        let ops = pending
        let newTitle = pendingTitle
        let newWide = pendingWide
        pending = []
        pendingTitle = nil
        pendingWide = nil
        if demo { status = "Saved"; return }
        guard let rpc else { return }
        inflight = true
        status = "Saving..."
        var failed = false
        do {
            var body: [String: JSONValue] = ["id": .string(id), "ops": .array(ops)]
            if let newTitle { body["title"] = .string(newTitle) }
            if let newWide { body["wide"] = .bool(newWide) }
            let v = try await rpc.http("POST", "api/artifacts/doc/ops", json: .object(body))
            if let s = v["stamp"]?.string { stamp = s }
            adoptArtifact(v["artifact"])
            adoptCharts(v["charts"])
            // Keep the blocks still being typed in; take the rest from the server.
            if pending.isEmpty, let d = v["doc"] { adoptBlocks(d) }
            status = "Saved"
        } catch {
            failed = true
            pending = ops + pending
            if pendingTitle == nil { pendingTitle = newTitle }
            if pendingWide == nil { pendingWide = newWide }
            self.error = error.localizedDescription
            status = ""
        }
        inflight = false
        if !failed && (!pending.isEmpty || pendingTitle != nil || pendingWide != nil) { schedule() }
    }

    func setTitle(_ text: String) {
        title = text
        titleTask?.cancel()
        titleTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 800_000_000)
            if Task.isCancelled { return }
            guard let self else { return }
            self.titleTask = nil
            let t = self.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty else { return }
            self.pendingTitle = t
            await self.flush()
        }
    }

    /// "Make page wide" (sent with the next ops as the doc's `wide`).
    func setWide(_ on: Bool) {
        wide = on
        pendingWide = on
        status = "Editing..."
        schedule()
    }

    // MARK: - Block edits

    private func setOp(_ b: DocBlock) -> JSONValue { .object(["op": "set", "block": b.json]) }

    func update(_ b: DocBlock) {
        guard let i = index(b.id) else { return }
        blocks[i] = b
        queue(setOp(b))
    }

    func insert(_ b: DocBlock, after: String?) {
        let at = after.flatMap { index($0) }.map { $0 + 1 } ?? (after == nil ? 0 : blocks.count)
        blocks.insert(b, at: min(at, blocks.count))
        queue(.object(["op": "insert", "after": after.map { JSONValue.string($0) } ?? .null, "tab": .string(tabId), "block": b.json]))
    }

    func remove(_ blockId: String) {
        guard let i = index(blockId) else { return }
        blocks.remove(at: i)
        queue(.object(["op": "delete", "id": .string(blockId)]))
        if focusedId == blockId { focusedId = nil }
        if blocks.isEmpty { insert(DocBlock(t: "p"), after: nil) }
    }

    func move(_ blockId: String, by delta: Int) {
        guard let i = index(blockId) else { return }
        let j = i + delta
        guard j >= 0, j < blocks.count else { return }
        let b = blocks.remove(at: i)
        blocks.insert(b, at: j)
        let after: JSONValue = j > 0 ? .string(blocks[j - 1].id) : .null
        queue(.object(["op": "move", "id": .string(blockId), "after": after, "tab": .string(tabId)]))
    }

    func duplicate(_ blockId: String) {
        guard let i = index(blockId) else { return }
        var copy = blocks[i]
        copy.id = DocBlock.newId()
        insert(copy, after: blockId)
    }

    func requestFocus(_ blockId: String, offset: Int) {
        serial += 1
        focusRequest = DocFocus(id: blockId, offset: offset, serial: serial)
    }

    func focused(_ blockId: String, handle: DocTextHandle) {
        focusedId = blockId
        self.handle = handle
    }

    /// The text of a text block changed in its view; Markdown shortcuts at the start of a paragraph.
    func textChanged(_ blockId: String, html: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.html = html
        if b.t == "p" {
            let plain = DocHTML.plain(html)
            let rules: [(String, String)] = [("### ", "h3"), ("## ", "h2"), ("# ", "h1"), ("- ", "ul"), ("* ", "ul"),
                                             ("1. ", "ol"), ("1) ", "ol"), ("[] ", "todo"), ("[ ] ", "todo"), ("> ", "quote")]
            for (prefix, kind) in rules where plain.hasPrefix(prefix) {
                var n = DocBlock(id: b.id, t: kind)
                n.html = DocHTML.dropPrefix(html, count: prefix.utf16.count)
                update(n)
                requestFocus(n.id, offset: 0)
                return
            }
            if plain == "```" {
                update(DocBlock(id: b.id, t: "code"))
                requestFocus(b.id, offset: 0)
                return
            }
            if plain == "---" {
                update(DocBlock(id: b.id, t: "hr"))
                let n = DocBlock(t: "p")
                insert(n, after: b.id)
                requestFocus(n.id, offset: 0)
                return
            }
        }
        update(b)
    }

    func codeChanged(_ blockId: String, text: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.text = text
        update(b)
    }

    /// Return: the block keeps the text before the caret, a new one gets the rest.
    func split(_ blockId: String, head: String, tail: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        // "@Vertex ..." and Return at a line: the agent writes its answer there.
        if b.t == "p", let request = DocAskLine.request(DocHTML.plain(head + tail)), !request.isEmpty {
            Task { await self.askAtLine(blockId, text: request) }
            return
        }
        if b.isList && DocHTML.plain(head + tail).trimmingCharacters(in: .whitespaces).isEmpty {
            // Return on an empty list item ends the list.
            update(DocBlock(id: b.id, t: "p"))
            requestFocus(b.id, offset: 0)
            return
        }
        b.html = head
        update(b)
        var n = DocBlock(t: b.isList ? b.t : "p")
        n.html = tail
        if b.isList { n.indent = b.indent }
        insert(n, after: b.id)
        requestFocus(n.id, offset: 0)
    }

    /// Backspace at the start: a styled block becomes a paragraph, a paragraph joins the one above.
    func backspaceAtStart(_ blockId: String, html: String) -> Bool {
        guard let i = index(blockId) else { return false }
        var b = blocks[i]
        b.html = html
        if b.t != "p" {
            if b.isList && b.indent > 0 {
                b.indent -= 1
            } else {
                var p = DocBlock(id: b.id, t: "p")
                p.html = html
                if DocBlock.alignable.contains(b.t) { p.align = b.align }
                b = p
            }
            update(b)
            requestFocus(b.id, offset: 0)
            return true
        }
        guard i > 0 else { return false }
        let prev = blocks[i - 1]
        if prev.isText {
            let offset = DocHTML.attributed(prev.html).length
            var joined = prev
            joined.html = prev.html + html
            update(joined)
            remove(blockId)
            requestFocus(prev.id, offset: offset)
            return true
        }
        if DocHTML.plain(html).isEmpty {
            remove(prev.id)
            return true
        }
        return false
    }

    /// Turn a block into another type, keeping its text.
    func turn(_ blockId: String, into t: String) {
        guard let i = index(blockId) else { return }
        let b = blocks[i]
        var n = DocBlock(id: b.id, t: t)
        if t == "code" {
            n.text = b.isText ? DocHTML.plain(b.html) : b.text
        } else {
            n.html = b.isText ? b.html : DocHTML.fromPlain(b.text)
            if n.isList { n.indent = b.indent }
            if DocBlock.alignable.contains(t) && DocBlock.alignable.contains(b.t) { n.align = b.align }
        }
        update(n)
        requestFocus(b.id, offset: -1)
    }

    /// A toggle's hidden text changed.
    func toggleBodyChanged(_ blockId: String, text: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.body = text
        update(b)
    }

    func toggleChecked(_ blockId: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.checked.toggle()
        update(b)
    }

    func indent(_ blockId: String, by delta: Int) {
        guard let i = index(blockId), blocks[i].isList else { return }
        var b = blocks[i]
        b.indent = max(0, min(4, b.indent + delta))
        update(b)
    }

    /// Left, centre, right, in turn.
    func cycleAlign(_ blockId: String) {
        guard let i = index(blockId), DocBlock.alignable.contains(blocks[i].t) else { return }
        var b = blocks[i]
        b.align = b.align.isEmpty ? "center" : b.align == "center" ? "right" : ""
        update(b)
    }

    // MARK: - Inserts

    func addBlock(_ b: DocBlock) {
        insert(b, after: anchorId)
        if b.isText || b.t == "code" { requestFocus(b.id, offset: 0) }
    }

    /// The block being edited becomes `t` (an empty one, or any text block), or a new one is added.
    func place(_ t: String) {
        if let id = focusedId, let i = index(id), blocks[i].isText || blocks[i].t == "code" {
            turn(id, into: t)
            return
        }
        var b = DocBlock(t: t)
        if t == "todo" { b.checked = false }
        addBlock(b)
    }

    func addToc() {
        insert(DocBlock(t: "toc"), after: anchorId)
    }

    /// A new diagram opens its text, and is drawn as soon as it is saved.
    func addDiagram() {
        var b = DocBlock(t: "diagram")
        b.src = DocDiagram.starter
        insert(b, after: anchorId)
        editingSource = b.id
        Task { await self.flush() }
    }

    /// "Apply" on a diagram's text: saved at once, so the server draws it.
    func setDiagram(_ blockId: String, src: String) {
        editingSource = nil
        guard let i = index(blockId), blocks[i].t == "diagram", blocks[i].src != src else { return }
        var b = blocks[i]
        b.src = src
        update(b)
        Task { await self.flush() }
    }

    /// Today's date at the caret, or in a new paragraph.
    func insertDate(_ text: String) {
        if focusedId != nil, let handle {
            handle.insertText(text)
            return
        }
        var p = DocBlock(t: "p")
        p.html = DocHTML.escape(text)
        addBlock(p)
    }

    func addTable() {
        var t = DocBlock(t: "table")
        t.rows = [["", "", ""], ["", "", ""], ["", "", ""]]
        addBlock(t)
    }

    func addDivider() {
        let hr = DocBlock(t: "hr")
        insert(hr, after: anchorId)
        let p = DocBlock(t: "p")
        insert(p, after: hr.id)
        requestFocus(p.id, offset: 0)
    }

    func addImage(src: String, alt: String) {
        var b = DocBlock(t: "image")
        b.src = src
        b.alt = alt
        addBlock(b)
    }

    /// A paragraph at the end (a tap under the last block), or the caret in the empty last one.
    func appendParagraph() {
        if let last = blocks.last, last.t == "p", last.html.isEmpty {
            requestFocus(last.id, offset: 0)
            return
        }
        let p = DocBlock(t: "p")
        insert(p, after: blocks.last?.id)
        requestFocus(p.id, offset: 0)
    }

    /// A new chart opens its data, and is drawn as soon as it is saved.
    func addChart() {
        var b = DocBlock(t: "chart")
        b.chart = DocChart.starter
        insert(b, after: anchorId)
        editingSource = b.id
        Task { await self.flush() }
    }

    /// "Apply" on a chart's data, title and kind; false when the data has no row of values.
    @discardableResult
    func setChart(_ blockId: String, csv: String, title: String, kind: String) -> Bool {
        guard let i = index(blockId), blocks[i].t == "chart" else { editingSource = nil; return true }
        var base = blocks[i].chart ?? DocChart()
        base.title = title
        base.kind = kind
        guard let next = DocChart.fromCSV(csv, base: base) else {
            error = "Write a header row and at least one row of values."
            return false
        }
        editingSource = nil
        var b = blocks[i]
        b.chart = next
        update(b)
        Task { await self.flush() }
        return true
    }

    // MARK: - Tabs

    var hasTabs: Bool { tabs.count > 1 }

    func openTab(_ tid: String) {
        guard tid != tabId, tabs.contains(where: { $0.id == tid }) else { return }
        if !pending.isEmpty { Task { await self.flush() } }
        tabId = tid
        focusedId = nil
        selectedText = ""
        draft = nil
        askTarget = nil
        editingSource = nil
    }

    /// A new tab at the end, opened; its id.
    @discardableResult
    func addTab() -> String? {
        guard tabs.count < DocTab.maxTabs else {
            error = "A doc holds at most \(DocTab.maxTabs) tabs."
            return nil
        }
        let tid = DocTab.newId()
        let name = "Tab \(tabs.count + 1)"
        let first = DocBlock(t: "p")
        tabs.append(DocTab(id: tid, name: name, blocks: [first]))
        queue(.object(["op": "tab_add", "tab": .object(["id": .string(tid), "name": .string(name)]), "blocks": .array([first.json])]))
        openTab(tid)
        requestFocus(first.id, offset: 0)
        return tid
    }

    func renameTab(_ tid: String, to name: String) {
        let clean = DocTab.clean(name)
        guard !clean.isEmpty, let i = tabs.firstIndex(where: { $0.id == tid }), tabs[i].name != clean else { return }
        tabs[i].name = clean
        queue(.object(["op": "tab_rename", "tab": .string(tid), "name": .string(clean)]))
    }

    /// A doc keeps at least one tab; deleting the first makes the second the first.
    func deleteTab(_ tid: String) {
        guard tabs.count > 1, let i = tabs.firstIndex(where: { $0.id == tid }) else { return }
        if i == 0 {
            let next = tabs.remove(at: 1)
            tabs[0] = DocTab(id: DocTab.main, name: next.name, blocks: next.blocks)
        } else {
            tabs.remove(at: i)
        }
        queue(.object(["op": "tab_delete", "tab": .string(tid)]))
        tabId = DocTab.main
        focusedId = nil
        editingSource = nil
    }

    /// The first tab stays first: the others move among themselves, as on the web.
    func canMoveTab(_ tid: String, by delta: Int) -> Bool {
        guard let i = tabs.firstIndex(where: { $0.id == tid }), i > 0 else { return false }
        let j = i + delta
        return j >= 1 && j < tabs.count
    }

    func moveTab(_ tid: String, by delta: Int) {
        guard canMoveTab(tid, by: delta), let i = tabs.firstIndex(where: { $0.id == tid }) else { return }
        let j = i + delta
        let t = tabs.remove(at: i)
        tabs.insert(t, at: j)
        let after: JSONValue = j > 1 ? .string(tabs[j - 1].id) : .null
        queue(.object(["op": "tab_move", "tab": .string(tid), "after": after]))
    }

    // MARK: - Tables and images

    func setCell(_ blockId: String, row: Int, column: Int, html: String) {
        guard let i = index(blockId), blocks[i].rows.indices.contains(row), blocks[i].rows[row].indices.contains(column) else { return }
        var b = blocks[i]
        b.rows[row][column] = html
        update(b)
    }

    func reshape(_ blockId: String, _ change: (inout [[String]]) -> Void) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        change(&b.rows)
        if b.rows.isEmpty { b.rows = [[""]] }
        update(b)
    }

    func addRow(_ blockId: String) { reshape(blockId) { rows in rows.append(Array(repeating: "", count: rows.first?.count ?? 1)) } }
    func addColumn(_ blockId: String) { reshape(blockId) { rows in for k in rows.indices { rows[k].append("") } } }
    func removeRow(_ blockId: String) { reshape(blockId) { rows in if rows.count > 1 { rows.removeLast() } } }
    func removeColumn(_ blockId: String) {
        reshape(blockId) { rows in
            guard (rows.first?.count ?? 0) > 1 else { return }
            for k in rows.indices { rows[k].removeLast() }
        }
    }

    func toggleHeader(_ blockId: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.header.toggle()
        update(b)
    }

    func setCaption(_ blockId: String, html: String) {
        guard let i = index(blockId) else { return }
        var b = blocks[i]
        b.caption = html
        update(b)
    }

    // MARK: - Comments, Ask, versions

    /// add, reply, resolve, reopen or delete; an @Vertex in the text makes the agent answer.
    @discardableResult
    func comment(_ input: [String: JSONValue]) async -> Bool {
        if demo { return false }
        guard let rpc else { return false }
        var body = input
        body["id"] = .string(id)
        body["name"] = .string(me)
        do {
            let v = try await rpc.http("POST", "api/artifacts/doc/comment", json: .object(body))
            comments = (v["comments"]?.array ?? []).compactMap(DocComment.init)
            // The next read takes the doc and the replies as they are.
            stamp = nil
            if v["asked"]?.bool == true {
                let cid = input["comment"]?.string ?? comments.last?.id
                waiting = DocWaiting(at: .now, commentId: cid)
                if let s = v["sessionId"]?.string { sessionId = s }
            }
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask the agent to write or change something: about the "Edit with Vertex" target, or the
    /// block being edited and its selection; the Ask bar shows the error when it throws.
    func ask(_ text: String) async throws {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !demo, let rpc else { return }
        await flush()
        let body = Self.askBody(id: id, text: t, target: askTarget, focusedId: focusedId, selectedText: selectedText)
        let v = try await rpc.http("POST", "api/artifacts/doc/ask", json: .object(body))
        if let s = v["sessionId"]?.string { sessionId = s }
        waiting = DocWaiting(at: .now, commentId: nil)
        askTarget = nil
        stamp = nil
    }

    /// The body of POST /api/artifacts/doc/ask: an "Edit with Vertex" target sends its range
    /// (blockId to lastBlockId) and whether only part of it is selected.
    nonisolated static func askBody(id: String, text: String, target: DocAskTarget?, focusedId: String?,
                                    selectedText: String) -> [String: JSONValue] {
        var body: [String: JSONValue] = ["id": .string(id), "text": .string(text)]
        if let target {
            body["blockId"] = .string(target.blockId)
            body["lastBlockId"] = .string(target.lastBlockId)
            body["partial"] = .bool(target.partial)
            if !target.quote.isEmpty { body["quote"] = .string(String(target.quote.prefix(600))) }
        } else {
            if let f = focusedId { body["blockId"] = .string(f) }
            if !selectedText.isEmpty { body["quote"] = .string(String(selectedText.prefix(600))) }
        }
        return body
    }

    /// "Edit with Vertex" on the selected text: partial when it is less than its block's text.
    nonisolated static func selectionTarget(block: DocBlock, quote: String) -> DocAskTarget {
        let own: String
        switch block.t {
        case "code": own = block.text
        case "table": own = block.rows.map { r in r.map { DocHTML.plain($0) }.joined(separator: " ") }.joined(separator: " ")
        case "image": own = DocHTML.plain(block.caption)
        default: own = DocHTML.plain(block.html)
        }
        let q = quote.trimmingCharacters(in: .whitespacesAndNewlines)
        let partial = !q.isEmpty && q.count < own.trimmingCharacters(in: .whitespacesAndNewlines).count
        return DocAskTarget(blockId: block.id, lastBlockId: block.id, quote: String(quote.prefix(600)), partial: partial)
    }

    /// "Edit with Vertex" on a whole block (a chart, a diagram, a table, any block's menu).
    func editWithVertex(_ blockId: String) {
        askTarget = DocAskTarget(blockId: blockId, lastBlockId: blockId, quote: "", partial: false)
        asking = true
    }

    /// "Edit with Vertex" on the text selected in the block being edited.
    func editSelectionWithVertex() {
        guard let f = focusedId, let i = index(f) else { return }
        askTarget = Self.selectionTarget(block: blocks[i], quote: selectedText)
        asking = true
    }

    /// "@Vertex ..." and Return at a line: the line becomes a placeholder ("Vertex is writing...")
    /// that the agent's answer replaces (POST /api/artifacts/doc/ask with mode write).
    func askAtLine(_ blockId: String, text: String) async {
        guard let i = index(blockId) else { return }
        var p = DocBlock(id: blocks[i].id, t: "pending")
        p.html = DocHTML.escape(text)
        update(p)
        if focusedId == blockId {
            focusedId = nil
            UIApplication.dismissKeyboard()
        }
        guard !demo, let rpc else { return }
        await flush()
        do {
            let body: [String: JSONValue] = ["id": .string(id), "text": .string(text), "blockId": .string(blockId),
                                             "mode": "write", "name": .string(me)]
            let v = try await rpc.http("POST", "api/artifacts/doc/ask", json: .object(body))
            if let s = v["sessionId"]?.string { sessionId = s }
            waiting = DocWaiting(at: .now, commentId: nil)
            stamp = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: - Download

    /// The doc as a file to share or save: Word and Markdown from the server, a PDF made here
    /// from the server's print page. nil (and `error`) when it fails.
    func download(_ format: DocExportFormat) async -> URL? {
        guard exporting == nil else { return nil }
        await flush()
        if demo {
            let url = FileManager.default.temporaryDirectory.appending(path: DocExportFormat.fileName(title, ext: "md"))
            try? Data(("# " + title + "\n\n" + plainText).utf8).write(to: url)
            return url
        }
        guard let rpc else { return nil }
        exporting = format
        defer { exporting = nil }
        do {
            let file = try await rpc.download("api/artifacts/doc/export", query: ["id": id, "format": format.serverFormat],
                                              filename: DocExportFormat.fileName(title, ext: format.serverExtension),
                                              folder: "doc-\(id)", htmlIsSignIn: false)
            guard format == .pdf else { return file }
            let html = try String(contentsOf: file, encoding: .utf8)
            let pdf = try await DocPDF.make(html: html)
            let url = file.deletingLastPathComponent().appending(path: DocExportFormat.fileName(title, ext: "pdf"))
            try? FileManager.default.removeItem(at: url)
            try pdf.write(to: url)
            return url
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }

    /// An earlier version becomes the newest.
    func restore(_ number: Int) async {
        guard !demo, let rpc else { return }
        await flush()
        do {
            _ = try await rpc.http("POST", "api/artifacts/doc/restore", json: .object(["id": .string(id), "version": .number(Double(number))]))
            stamp = nil
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
