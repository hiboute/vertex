import SwiftUI

/// The live state of one open doc, as the web DocEditor (artifacts/client.js) keeps it: the blocks,
/// the person's edits queued as ops (set, insert, delete, move) and sent 600 ms after the last
/// keystroke to POST /api/artifacts/doc/ops, a read every 2.5 s (GET /api/artifacts/doc with the
/// stamp) that takes the agent's edits and replies when nothing of ours is waiting, comments,
/// versions and Ask.
@MainActor @Observable
final class DocEditorModel {
    let id: String
    var title: String
    var createdAt: Date?
    var projectName = ""
    var version = 0
    var versions: [DocVersion] = []
    var blocks: [DocBlock] = []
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
        blocks.map { b -> String in
            switch b.t {
            case "code": return b.text
            case "table": return b.rows.map { r in r.map { DocHTML.plain($0) }.joined(separator: " ") }.joined(separator: " ")
            case "image": return DocHTML.plain(b.caption)
            case "toggle": return DocHTML.plain(b.html) + " " + b.body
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
        let list = (d["blocks"]?.array ?? []).compactMap(DocBlock.init)
        let next = list.isEmpty ? [DocBlock(t: "p")] : list
        if next != blocks { blocks = next }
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
        blocks = [h, p, a, b, t, c]
        createdAt = .now
        versions = [DocVersion(id: "v1", number: 1, label: "", author: "agent", createdAt: .now)]
        version = 1
        loaded = true
    }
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
        queue(.object(["op": "insert", "after": after.map { JSONValue.string($0) } ?? .null, "block": b.json]))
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
        queue(.object(["op": "move", "id": .string(blockId), "after": after]))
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

    /// Ask the agent to write or change something (about the selection, if any); the Ask bar
    /// shows the error when it throws.
    func ask(_ text: String) async throws {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !demo, let rpc else { return }
        await flush()
        var body: [String: JSONValue] = ["id": .string(id), "text": .string(t)]
        if let f = focusedId { body["blockId"] = .string(f) }
        if !selectedText.isEmpty { body["quote"] = .string(String(selectedText.prefix(600))) }
        let v = try await rpc.http("POST", "api/artifacts/doc/ask", json: .object(body))
        if let s = v["sessionId"]?.string { sessionId = s }
        waiting = DocWaiting(at: .now, commentId: nil)
        stamp = nil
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
