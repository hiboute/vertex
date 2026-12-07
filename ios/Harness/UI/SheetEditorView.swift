import SwiftUI
import UniformTypeIdentifiers

/// The native Sheets editor (ArtifactKinds.swift), as Claude's Sheets: the formula bar with the
/// selected cell's address and raw input, a scrollable grid with column letters and row numbers,
/// the bottom toolbar (bold, italic, underline, align, text colour, fill, borders, number format,
/// checkbox, date, rows and columns, comment, Ask), the tab picker, comments on cells (an
/// @mention calls the agent), the inline Ask bar with its Working pill, and version history. An
/// empty sheet offers to import a CSV, an Excel file or a Google Sheets link, with the tips.
/// Values are computed on the server (artifacts/kinds/sheet.js); edits go cell by cell to
/// `api/artifacts/sheet/ops`, and the sheet is read again every 2.5 s so the agent's edits show.
struct SheetEditorView: View {
    var artifact: ArtifactInfo
    var embedded = false
    var close: () -> Void = {}

    @Environment(HarnessStore.self) private var store
    @State private var title: String = ""
    @State private var version: Int = 0
    @State private var versions: [SheetVersion] = []
    @State private var tabs: [SheetTabModel] = []
    @State private var computed: [String: [String: SheetShown]] = [:]
    @State private var threads: [SheetThread] = []
    @State private var stamp: String?
    @State private var tabId: String = ""
    @State private var selC: Int = 0
    @State private var selR: Int = 0
    @State private var barText: String = ""
    @FocusState private var barFocused: Bool
    @State private var error: String?
    @State private var saving: String = ""
    @State private var loaded = false
    @State private var queue: [JSONValue] = []
    @State private var inflight = false
    @State private var preview: SheetPreviewState?
    @State private var showComments = false
    @State private var asking = false
    @State private var importing = false
    @State private var importKind = "csv"
    @State private var linkOpen = false
    @State private var linkText = "https://docs.google.com/spreadsheets/"
    @State private var importBusy = false
    @State private var renaming: SheetTabModel?
    @State private var renameText: String = ""
    @State private var waiting = false

    private var tab: SheetTabModel? {
        let list = preview?.tabs ?? tabs
        return list.first(where: { $0.id == tabId }) ?? list.first
    }
    private var shownTabs: [SheetTabModel] { preview?.tabs ?? tabs }
    private var shownComputed: [String: [String: SheetShown]] { preview?.computed ?? computed }
    private var canEdit: Bool { preview == nil && loaded }
    private var selKey: String { SheetFormat.addr(selC, selR) }
    private var selCell: SheetCellModel { tab?.cells[selKey] ?? SheetCellModel() }
    /// No value in any cell of any tab: the import bar and the tips show.
    private var isEmpty: Bool { loaded && preview == nil && tabs.allSatisfy { t in t.cells.values.allSatisfy { $0.v.isEmpty } } }
    private var importTypes: [UTType] {
        if importKind == "xlsx" {
            return [UTType(filenameExtension: "xlsx"), UTType.commaSeparatedText, UTType.tabSeparatedText].compactMap { $0 }
        }
        return [UTType.commaSeparatedText, UTType.tabSeparatedText, UTType.plainText]
    }

    var body: some View {
        Group {
            if embedded {
                content
            } else {
                NavigationStack {
                    content
                        #if os(iOS)
                        .navigationBarTitleDisplayMode(.inline)
                        #endif
                        .navigationTitle(title.isEmpty ? artifact.title : title)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) { Button("Done", action: close) }
                            ToolbarItem(placement: .primaryAction) { historyMenu }
                        }
                }
            }
        }
        .task(id: artifact.id) { await run() }
        .sheet(isPresented: $showComments) {
            SheetCommentsView(threads: threads, anchor: { anchorText($0) }, selected: SheetFormat.addr(selC, selR), tabName: tab?.name ?? "",
                              act: { input in await commentAct(input) }, go: { blockId in go(to: blockId); showComments = false })
                #if os(macOS)
                .frame(minWidth: 420, minHeight: 480)
                #endif
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: importTypes) { result in
            if case .success(let url) = result { Task { await importFile(url) } }
        }
        .alert("Import from Google Sheets", isPresented: $linkOpen) {
            TextField("https://docs.google.com/spreadsheets/...", text: $linkText)
            Button("Import") { Task { await importLink(linkText) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The link of a sheet shared with anyone who has the link.")
        }
        .alert("Rename tab", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $renameText)
            Button("Rename") {
                let name = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
                if let t = renaming, !name.isEmpty { send(.object(["op": .string("rename_tab"), "tab": .string(t.id), "name": .string(name)])) }
                renaming = nil
            }
            Button("Cancel", role: .cancel) { renaming = nil }
        }
        .accessibilityIdentifier("sheet.editor")
    }

    // MARK: - Layout

    @ViewBuilder private var content: some View {
        VStack(spacing: 0) {
            if embedded {
                HStack(spacing: 8) {
                    Image(systemName: "tablecells").foregroundStyle(ArtifactKinds.tint("sheet"))
                    Text(title.isEmpty ? artifact.title : title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                    Spacer()
                    historyMenu
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                Divider()
            }
            if let preview {
                HStack(spacing: 8) {
                    Text("Version \(preview.number)").font(.system(size: 13, weight: .semibold))
                    Text("An earlier version. Restoring it makes it the newest.").font(.system(size: 12)).foregroundStyle(Theme.secondary).lineLimit(2)
                    Spacer()
                    Button("Back") { self.preview = nil }
                    Button("Restore") { Task { await restore(preview.number) } }.buttonStyle(.borderedProminent)
                }
                .padding(8).background(Theme.warnTint)
            }
            if let error {
                HStack {
                    Text(error).font(.system(size: 12)).foregroundStyle(Theme.danger).lineLimit(3)
                    Spacer()
                    Button("Dismiss") { self.error = nil }
                }
                .padding(8)
            }
            if isEmpty {
                importBar
                Divider()
            }
            formulaBar
            Divider()
            if loaded, let tab {
                SheetGridView(tab: tab, shown: shownComputed[tab.id] ?? [:], selC: selC, selR: selR,
                              marked: markedCells(tab.id),
                              select: { c, r in select(c, r) }, edit: { c, r in select(c, r); if canEdit { barFocused = true } },
                              toggle: { c, r in toggleCheckbox(c, r) })
                    .id(tab.id)
                    .overlay {
                        if isEmpty {
                            ArtifactTipStage(type: "sheet").allowsHitTesting(false)
                        }
                    }
                    .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: artifact.id).padding(.top, 8) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Divider()
            tabStrip
            if asking {
                ArtifactAskBar(artifactId: artifact.id, placeholder: "Describe a change to \(selKey)",
                               onAsk: { text in try await ask(text) }, onClose: { asking = false })
                    .padding(.horizontal, 12).padding(.vertical, 6)
            }
            Divider()
            formatBar
        }
        .background(Theme.bg)
    }

    /// An empty sheet's import bar, as Claude's: Ask, a CSV, an Excel file, a Google Sheets link.
    private var importBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ArtifactAskButton(action: { asking = true })
                importButton("Import CSV", symbol: "doc.text") { importKind = "csv"; importing = true }
                importButton("Import from Excel", symbol: "tablecells") { importKind = "xlsx"; importing = true }
                importButton("Import from Google Sheets", symbol: "link") { linkOpen = true }
                if importBusy { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
        }
        .disabled(importBusy)
    }

    private func importButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol).font(.system(size: 13))
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(Theme.sunken, in: Capsule())
                .overlay(Capsule().stroke(Theme.hairline, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }

    private var formatBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                barButton("bold", on: selCell.b) { style(["b": selCell.b ? JSONValue.null : JSONValue.bool(true)]) }
                barButton("italic", on: selCell.i) { style(["i": selCell.i ? JSONValue.null : JSONValue.bool(true)]) }
                barButton("underline", on: selCell.u) { style(["u": selCell.u ? JSONValue.null : JSONValue.bool(true)]) }
                Menu {
                    Button("Left") { style(["a": .string("left")]) }
                    Button("Center") { style(["a": .string("center")]) }
                    Button("Right") { style(["a": .string("right")]) }
                    Button("Automatic") { style(["a": .null]) }
                } label: { Image(systemName: alignSymbol).frame(width: 30, height: 28) }
                Menu {
                    ForEach(0..<SheetFormat.numberFormats.count, id: \.self) { k in
                        Button(SheetFormat.numberFormats[k].1) {
                            let n = SheetFormat.numberFormats[k].0
                            style(["n": n == "general" ? JSONValue.null : JSONValue.string(n)])
                        }
                    }
                    Divider()
                    Button("More decimals") { style(["d": .number(Double(min(8, (selCell.d ?? 2) + 1)))]) }
                    Button("Fewer decimals") { style(["d": .number(Double(max(0, (selCell.d ?? 2) - 1)))]) }
                } label: { Text(numberLabel).font(.system(size: 13)).frame(minWidth: 34, minHeight: 28) }
                Menu {
                    ForEach(SheetFormat.textColors, id: \.self) { hex in
                        Button { style(["c": hex.isEmpty ? .null : .string(hex)]) } label: { Label(hex.isEmpty ? "Automatic" : hex, systemImage: "circle.fill") }
                    }
                } label: { Image(systemName: "character").frame(width: 30, height: 28).foregroundStyle(SheetFormat.color(selCell.c) ?? Theme.ink) }
                Menu {
                    ForEach(SheetFormat.fills, id: \.self) { hex in
                        Button { style(["f": hex.isEmpty ? .null : .string(hex)]) } label: { Label(hex.isEmpty ? "None" : hex, systemImage: "square.fill") }
                    }
                } label: { Image(systemName: "paintbrush").frame(width: 30, height: 28) }
                Menu {
                    Button("All borders") { style(["bd": .string("all")]) }
                    Button("Outer border") { style(["bd": .string("outer")]) }
                    Button("Bottom border") { style(["bd": .string("bottom")]) }
                    Button("No border") { style(["bd": .null]) }
                } label: { Image(systemName: "square.dashed").frame(width: 30, height: 28) }
                barButton("checkmark.square", on: selCell.type == "checkbox") { setCheckbox() }
                barButton("calendar", on: selCell.n == "date") { setDate() }
                Divider().frame(height: 18)
                Menu {
                    Button("Insert row above") { structural("insert_rows", at: .number(Double(selR + 1))) }
                    Button("Insert row below") { structural("insert_rows", at: .number(Double(selR + 2))) }
                    Button("Delete row \(selR + 1)", role: .destructive) { structural("delete_rows", at: .number(Double(selR + 1))) }
                    Divider()
                    Button("Insert column left") { structural("insert_cols", at: .string(SheetFormat.colName(selC))) }
                    Button("Insert column right") { structural("insert_cols", at: .string(SheetFormat.colName(selC + 1))) }
                    Button("Delete column \(SheetFormat.colName(selC))", role: .destructive) { structural("delete_cols", at: .string(SheetFormat.colName(selC))) }
                    Divider()
                    Button("Add 100 rows") { if let t = tab { send(.object(["op": .string("extent"), "tab": .string(t.id), "rows": .number(Double(t.rows + 100))])) } }
                    Button("Add 5 columns") { if let t = tab { send(.object(["op": .string("extent"), "tab": .string(t.id), "cols": .number(Double(t.cols + 5))])) } }
                } label: { Image(systemName: "tablecells.badge.ellipsis").frame(width: 30, height: 28) }
                Divider().frame(height: 18)
                Button { showComments = true } label: {
                    Label(openCount > 0 ? "\(openCount)" : "Comment", systemImage: "text.bubble")
                }
                .buttonStyle(.borderless)
                ArtifactAskButton(action: { asking.toggle() })
                    .disabled(!canEdit)
                if !saving.isEmpty || waiting {
                    Text(waiting ? "Vertex is working\u{2026}" : saving).font(.system(size: 12)).foregroundStyle(Theme.tertiary).padding(.leading, 6)
                }
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
            .disabled(!loaded)
        }
        .background(.bar)
    }

    private func barButton(_ symbol: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).frame(width: 30, height: 28)
                .background(on ? Theme.selected : Color.clear, in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.borderless)
        .disabled(!canEdit)
    }

    private var alignSymbol: String {
        switch selCell.a {
        case "center": return "text.aligncenter"
        case "right": return "text.alignright"
        default: return "text.alignleft"
        }
    }
    private var numberLabel: String {
        switch selCell.n {
        case "number": return "1.0"
        case "percent": return "%"
        case "currency": return selCell.cur ?? "$"
        case "date": return "Date"
        default: return "123"
        }
    }
    private var openCount: Int { threads.filter { !$0.resolved }.count }

    private var formulaBar: some View {
        HStack(spacing: 8) {
            Text(selKey)
                .font(.system(size: 12.5, design: .monospaced))
                .frame(minWidth: 52)
                .padding(.vertical, 4).padding(.horizontal, 4)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 6))
            Text("fx").font(.system(size: 13, weight: .semibold, design: .serif)).italic().foregroundStyle(Theme.tertiary)
            TextField("", text: $barText)
                .textFieldStyle(.plain)
                .font(.system(size: 13, design: .monospaced))
                .focused($barFocused)
                .disabled(!canEdit)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .onSubmit { commitBar(down: true) }
                .accessibilityIdentifier("sheet.formula")
            if barFocused {
                Button { commitBar(down: false) } label: { Image(systemName: "checkmark.circle.fill") }.buttonStyle(.borderless)
                Button { barText = selCell.v; barFocused = false } label: { Image(systemName: "xmark.circle") }.buttonStyle(.borderless)
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 5)
        .onChange(of: barFocused) { _, focused in if !focused { commitBar(down: false) } }
    }

    private var tabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                if canEdit {
                    Button { addTab() } label: { Image(systemName: "plus").frame(width: 28, height: 26) }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Add a tab")
                }
                ForEach(shownTabs) { t in
                    let on = t.id == (tab?.id ?? "")
                    Button { switchTab(t.id) } label: {
                        Text(t.name).font(.system(size: 13, weight: on ? .semibold : .regular))
                            .foregroundStyle(on ? ArtifactKinds.tint("sheet") : Theme.ink)
                            .padding(.horizontal, 12).padding(.vertical, 5)
                            .background(on ? Theme.surface : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        if canEdit {
                            Button("Rename") { renameText = t.name; renaming = t }
                            if shownTabs.count > 1 {
                                Button("Delete", role: .destructive) {
                                    send(.object(["op": .string("delete_tab"), "tab": .string(t.id)]))
                                    if t.id == tabId, let other = shownTabs.first(where: { $0.id != t.id }) { tabId = other.id }
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 8).padding(.vertical, 4)
        }
        .background(Theme.sunken)
    }

    private var historyMenu: some View {
        Menu {
            ForEach(Array(versions.reversed())) { v in
                Button {
                    Task { await showVersion(v.number) }
                } label: {
                    Text("Version \(v.number)" + (v.number == version ? " (current)" : "") + (v.label.isEmpty ? "" : " \u{00b7} \(v.label)"))
                }
            }
        } label: {
            Label("\(version)", systemImage: "clock.arrow.circlepath")
        }
        .accessibilityLabel("Version history")
    }

    // MARK: - Selection and edits

    private func select(_ c: Int, _ r: Int) {
        if barFocused { commitBar(down: false) }
        selC = c; selR = r
        barText = tab?.cells[SheetFormat.addr(c, r)]?.v ?? ""
    }

    private func switchTab(_ id: String) {
        if barFocused { commitBar(down: false) }
        tabId = id; selC = 0; selR = 0
        barText = tab?.cells["A1"]?.v ?? ""
    }

    private func commitBar(down: Bool) {
        guard canEdit, let t = tab else { return }
        let key = selKey
        let old = t.cells[key]?.v ?? ""
        if barText != old {
            setLocal(tabId: t.id, key: key, raw: barText)
            send(.object(["op": .string("set"), "tab": .string(t.id), "cell": .string(key), "v": .string(barText)]))
        }
        if down {
            selR = min(max(0, t.rows - 1), selR + 1)
            barText = tab?.cells[SheetFormat.addr(selC, selR)]?.v ?? ""
        }
    }

    /// The new raw input shows at once; the computed value follows from the server.
    private func setLocal(tabId: String, key: String, raw: String) {
        guard let i = tabs.firstIndex(where: { $0.id == tabId }) else { return }
        var cell = tabs[i].cells[key] ?? SheetCellModel()
        cell.v = raw
        tabs[i].cells[key] = cell
        var shown = computed[tabId] ?? [:]
        if raw.isEmpty { shown[key] = nil } else { shown[key] = SheetShown(t: raw.hasPrefix("=") ? "\u{2026}" : raw, k: Double(raw) != nil ? "n" : "s") }
        computed[tabId] = shown
    }

    private func style(_ change: [String: JSONValue]) {
        guard canEdit, let t = tab, let i = tabs.firstIndex(where: { $0.id == t.id }) else { return }
        var cell = tabs[i].cells[selKey] ?? SheetCellModel()
        cell.apply(change)
        tabs[i].cells[selKey] = cell
        send(.object(["op": .string("style"), "tab": .string(t.id), "range": .string(selKey), "s": .object(change)]))
    }

    /// The selected cell becomes a checkbox (FALSE when empty), or a plain cell again.
    private func setCheckbox() {
        guard canEdit, let t = tab else { return }
        if selCell.type == "checkbox" {
            style(["type": .null])
            return
        }
        style(["type": .string("checkbox")])
        if selCell.v.isEmpty {
            setLocal(tabId: t.id, key: selKey, raw: "FALSE")
            barText = "FALSE"
            send(.object(["op": .string("set"), "tab": .string(t.id), "cell": .string(selKey), "v": .string("FALSE")]))
        }
    }

    /// A date cell: the date format, and today when the cell is empty.
    private func setDate() {
        guard canEdit, let t = tab else { return }
        style(["n": .string("date"), "type": .string("date")])
        if selCell.v.isEmpty {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = "yyyy-MM-dd"
            let today = f.string(from: Date.now)
            setLocal(tabId: t.id, key: selKey, raw: today)
            barText = today
            send(.object(["op": .string("set"), "tab": .string(t.id), "cell": .string(selKey), "v": .string(today)]))
        }
    }

    /// A tap on a checkbox cell flips it.
    private func toggleCheckbox(_ c: Int, _ r: Int) {
        guard canEdit, let t = tab else { return }
        select(c, r)
        let key = SheetFormat.addr(c, r)
        let on = (t.cells[key]?.v ?? "").uppercased() == "TRUE"
        let next = on ? "FALSE" : "TRUE"
        setLocal(tabId: t.id, key: key, raw: next)
        if var shown = computed[t.id] {
            shown[key] = SheetShown(t: next, k: "b")
            computed[t.id] = shown
        }
        barText = next
        send(.object(["op": .string("set"), "tab": .string(t.id), "cell": .string(key), "v": .string(next)]))
    }

    private func structural(_ op: String, at: JSONValue) {
        guard canEdit, let t = tab else { return }
        send(.object(["op": .string(op), "tab": .string(t.id), "at": at, "count": .number(1)]))
    }

    private func addTab() {
        let id = "t" + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8)).lowercased()
        send(.object(["op": .string("add_tab"), "id": .string(id), "name": .string("Sheet\(tabs.count + 1)")]))
        tabId = id
    }

    private func markedCells(_ tabId: String) -> Set<String> {
        var out = Set<String>()
        for t in threads where !t.resolved && t.blockId.hasPrefix(tabId + "!") {
            out.insert(String(t.blockId.dropFirst(tabId.count + 1)))
        }
        return out
    }

    private func anchorText(_ blockId: String) -> String {
        let parts = blockId.split(separator: "!", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return blockId }
        let name = tabs.first(where: { $0.id == parts[0] })?.name
        return (name.map { $0 + "!" } ?? "") + parts[1]
    }

    private func go(to blockId: String) {
        let parts = blockId.split(separator: "!", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return }
        if tabs.contains(where: { $0.id == parts[0] }) { tabId = parts[0] }
        if let p = SheetFormat.parse(parts[1]) { select(p.0, p.1) }
    }

    // MARK: - Server

    private func run() async {
        await load()
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if Task.isCancelled { break }
            await poll()
        }
    }

    @MainActor private func load() async {
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/sheet", query: ["id": artifact.id])
            adopt(v)
        } catch { self.error = error.localizedDescription }
    }

    @MainActor private func poll() async {
        guard loaded, !inflight, queue.isEmpty, !barFocused, preview == nil, let stamp else { return }
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/sheet", query: ["id": artifact.id, "stamp": stamp])
            if v["same"]?.bool == true || inflight || !queue.isEmpty || barFocused { return }
            adopt(v)
        } catch { /* the next poll */ }
    }

    @MainActor private func adopt(_ v: JSONValue) {
        if let s = v["stamp"]?.string { stamp = s }
        if let a = v["artifact"] {
            title = a["title"]?.string ?? title
            version = a["version"]?.int ?? version
            versions = (a["versions"]?.array ?? []).compactMap(SheetVersion.init)
        }
        if let sheet = v["sheet"] {
            tabs = SheetFormat.tabs(sheet)
            if !tabs.contains(where: { $0.id == tabId }) { tabId = tabs.first?.id ?? "" }
        }
        if let c = v["computed"] { computed = SheetFormat.computed(c) }
        if let list = v["comments"]?.array {
            threads = list.compactMap(SheetThread.init)
            if waiting, threads.contains(where: { t in t.messages.contains(where: { $0.author == "agent" }) }) { waiting = false }
        }
        loaded = true
        if !barFocused { barText = tab?.cells[selKey]?.v ?? "" }
    }

    /// Queues an op and sends the queue, one request at a time.
    private func send(_ op: JSONValue) {
        guard preview == nil else { return }
        queue.append(op)
        saving = "Saving\u{2026}"
        Task { await flush() }
    }

    @MainActor private func flush() async {
        guard !inflight, !queue.isEmpty else { return }
        let ops = queue
        queue = []
        inflight = true
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/sheet/ops", json: .object(["id": .string(artifact.id), "ops": .array(ops)]))
            inflight = false
            if queue.isEmpty { adopt(v) } else if let s = v["stamp"]?.string { stamp = s }
            saving = "Saved"
        } catch {
            inflight = false
            saving = ""
            self.error = error.localizedDescription
            stamp = nil
            await load()
        }
        if !queue.isEmpty { await flush() }
    }

    @MainActor private func commentAct(_ input: [String: JSONValue]) async -> Bool {
        var body = input
        body["id"] = .string(artifact.id)
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/sheet/comment", json: .object(body))
            threads = (v["comments"]?.array ?? []).compactMap(SheetThread.init)
            if v["asked"]?.bool == true { waiting = true }
            stamp = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// Ask about the selected cell; the Ask bar shows the error when it throws.
    @MainActor private func ask(_ input: String) async throws {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let t = tab else { return }
        _ = try await store.rpc.http("POST", "api/artifacts/sheet/ask", json: .object(["id": .string(artifact.id), "text": .string(text), "tab": .string(t.id), "range": .string(selKey)]))
        waiting = true
        Task { try? await Task.sleep(nanoseconds: 90_000_000_000); waiting = false }
    }

    /// A CSV, TSV or Excel file into the sheet (POST api/artifacts/sheet/import).
    @MainActor private func importFile(_ url: URL) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { error = "Could not read this file."; return }
        guard data.count <= 15_000_000 else { error = "This file is larger than 15 MB."; return }
        await runImport(["id": .string(artifact.id), "filename": .string(url.lastPathComponent), "base64": .string(data.base64EncodedString())])
    }

    /// A public Google Sheets link into the sheet.
    @MainActor private func importLink(_ link: String) async {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        guard url.hasPrefix("https://") else { error = "Give the sheet's https:// link."; return }
        await runImport(["id": .string(artifact.id), "url": .string(url)])
    }

    @MainActor private func runImport(_ body: [String: JSONValue]) async {
        importBusy = true
        defer { importBusy = false }
        do {
            let v = try await store.rpc.http("POST", "api/artifacts/sheet/import", json: .object(body))
            let newTab = v["tab"]?.string ?? v["tab"]?["id"]?.string
            stamp = nil
            await load()
            if let newTab, tabs.contains(where: { $0.id == newTab }) { switchTab(newTab) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    @MainActor private func showVersion(_ number: Int) async {
        if number == version { preview = nil; return }
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/sheet", query: ["id": artifact.id, "version": String(number)])
            guard let sheet = v["sheet"] else { return }
            preview = SheetPreviewState(number: number, tabs: SheetFormat.tabs(sheet), computed: SheetFormat.computed(v["computed"] ?? .null))
        } catch { self.error = error.localizedDescription }
    }

    @MainActor private func restore(_ number: Int) async {
        do {
            _ = try await store.rpc.http("POST", "api/artifacts/sheet/restore", json: .object(["id": .string(artifact.id), "version": .number(Double(number))]))
            preview = nil
            stamp = nil
            await load()
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - The grid

/// The cells of one tab: a header row of column letters, a column of row numbers, cells drawn
/// with their format. Tap selects, double tap edits in the formula bar.
struct SheetGridView: View {
    var tab: SheetTabModel
    var shown: [String: SheetShown]
    var selC: Int
    var selR: Int
    var marked: Set<String>
    var select: (Int, Int) -> Void
    var edit: (Int, Int) -> Void
    /// A tap on a checkbox cell.
    var toggle: (Int, Int) -> Void = { _, _ in }

    private let rowH: CGFloat = 26
    private let headW: CGFloat = 44

    private func width(_ c: Int) -> CGFloat { CGFloat(tab.widths[SheetFormat.colName(c)] ?? 100) }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView([.horizontal, .vertical]) {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                    Section(header: header) {
                        ForEach(0..<max(1, tab.rows), id: \.self) { r in
                            row(r).id(r)
                        }
                    }
                }
            }
            .onChange(of: selR) { _, r in withAnimation(.easeOut(duration: 0.12)) { proxy.scrollTo(r) } }
        }
        .accessibilityIdentifier("sheet.grid")
    }

    private var header: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: headW, height: rowH)
            ForEach(0..<max(1, tab.cols), id: \.self) { c in
                Text(SheetFormat.colName(c))
                    .font(.system(size: 11.5))
                    .foregroundStyle(c == selC ? ArtifactKinds.tint("sheet") : Theme.secondary)
                    .frame(width: width(c), height: rowH)
                    .background(c == selC ? ArtifactKinds.tint("sheet").opacity(0.15) : Theme.sunken)
                    .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 0.5))
            }
        }
        .background(Theme.sunken)
    }

    private func row(_ r: Int) -> some View {
        HStack(spacing: 0) {
            Text("\(r + 1)")
                .font(.system(size: 11))
                .foregroundStyle(r == selR ? ArtifactKinds.tint("sheet") : Theme.secondary)
                .frame(width: headW, height: rowH)
                .background(r == selR ? ArtifactKinds.tint("sheet").opacity(0.15) : Theme.sunken)
                .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 0.5))
            ForEach(0..<max(1, tab.cols), id: \.self) { c in
                cell(c, r)
            }
        }
    }

    private func cell(_ c: Int, _ r: Int) -> some View {
        let key = SheetFormat.addr(c, r)
        let model = tab.cells[key]
        let value = shown[key]
        let isSel = c == selC && r == selR
        let checkbox = model?.type == "checkbox"
        return cellText(value, model: model, checkbox: checkbox)
            .padding(.horizontal, 5)
            .frame(width: width(c), height: rowH, alignment: checkbox ? .center : SheetFormat.alignment(model?.a, kind: value?.k ?? "s"))
            .background(SheetFormat.color(model?.f) ?? Theme.bg)
            .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 0.5))
            .overlay { SheetBorder(kind: model?.bd ?? "") }
            .overlay(alignment: .topTrailing) {
                if marked.contains(key) {
                    Image(systemName: "triangle.fill").font(.system(size: 6)).rotationEffect(.degrees(90)).foregroundStyle(Theme.warn)
                }
            }
            .overlay(Rectangle().stroke(isSel ? ArtifactKinds.tint("sheet") : Color.clear, lineWidth: 2))
            .contentShape(Rectangle())
            .onTapGesture(count: 2) { edit(c, r) }
            .onTapGesture { if checkbox && isSel { toggle(c, r) } else { select(c, r) } }
            .accessibilityLabel("\(key) \(value?.t ?? "")")
    }

    @ViewBuilder private func cellText(_ value: SheetShown?, model: SheetCellModel?, checkbox: Bool) -> some View {
        if checkbox {
            let on = (value?.t ?? model?.v ?? "").uppercased() == "TRUE"
            Image(systemName: on ? "checkmark.square.fill" : "square")
                .font(.system(size: 14))
                .foregroundStyle(on ? ArtifactKinds.tint("sheet") : Theme.secondary)
        } else {
            Text(value?.t ?? "")
                .font(.system(size: 13, weight: model?.b == true ? .semibold : .regular))
                .italic(model?.i == true)
                .underline(model?.u == true)
                .foregroundStyle(value?.k == "e" ? Theme.danger : (SheetFormat.color(model?.c) ?? Theme.ink))
                .lineLimit(1)
        }
    }
}

/// A cell's borders (`bd`): the sides the server keeps, any of "t", "r", "b", "l" (so "all" is
/// "trbl"); the older mode names (all, outer, bottom) are read too.
struct SheetBorder: View {
    var kind: String

    private var sides: Set<Character> {
        switch kind {
        case "all", "outer": return ["t", "r", "b", "l"]
        case "bottom": return ["b"]
        case "none": return []
        default: return Set(kind.filter { "trbl".contains($0) })
        }
    }

    var body: some View {
        let s = sides
        let line = Theme.ink.opacity(0.75)
        ZStack {
            if s.contains("t") { VStack(spacing: 0) { Rectangle().fill(line).frame(height: 1); Spacer(minLength: 0) } }
            if s.contains("b") { VStack(spacing: 0) { Spacer(minLength: 0); Rectangle().fill(line).frame(height: 1) } }
            if s.contains("l") { HStack(spacing: 0) { Rectangle().fill(line).frame(width: 1); Spacer(minLength: 0) } }
            if s.contains("r") { HStack(spacing: 0) { Spacer(minLength: 0); Rectangle().fill(line).frame(width: 1) } }
        }
        .allowsHitTesting(false)
    }
}

// MARK: - Comments

/// The comment threads of the sheet: each anchored to a cell; reply, resolve, or a new comment on
/// the selected cell. "@Vertex" in a comment calls the agent.
struct SheetCommentsView: View {
    var threads: [SheetThread]
    var anchor: (String) -> String
    var selected: String
    var tabName: String
    var act: ([String: JSONValue]) async -> Bool
    var go: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var newText = ""
    @State private var replies: [String: String] = [:]
    @State private var showResolved = false

    var body: some View {
        NavigationStack {
            List {
                Section("New comment on \(tabName)!\(selected)") {
                    TextField("Comment, or @Vertex to ask the agent", text: $newText, axis: .vertical)
                    Button("Comment") {
                        let text = newText
                        Task { if await act(["action": .string("add"), "tab": .string(tabName), "cell": .string(selected), "text": .string(text)]) { newText = "" } }
                    }
                    .disabled(newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                ForEach(threads.filter { showResolved || !$0.resolved }) { t in
                    Section {
                        Button(anchor(t.blockId) + (t.quote.isEmpty ? "" : "  \(t.quote)")) { go(t.blockId) }
                            .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        ForEach(t.messages) { m in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.author == "agent" ? "Vertex" : (m.name.isEmpty ? "You" : m.name)).font(.system(size: 12, weight: .semibold))
                                Text(m.text).font(.system(size: 13))
                            }
                        }
                        if t.resolved {
                            Button("Reopen") { Task { _ = await act(["action": .string("reopen"), "comment": .string(t.id)]) } }
                        } else {
                            TextField("Reply, or @Vertex", text: Binding(get: { replies[t.id] ?? "" }, set: { replies[t.id] = $0 }), axis: .vertical)
                            HStack {
                                Button("Reply") {
                                    let text = replies[t.id] ?? ""
                                    Task { if await act(["action": .string("reply"), "comment": .string(t.id), "text": .string(text)]) { replies[t.id] = "" } }
                                }
                                .disabled((replies[t.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                                Spacer()
                                Button("Resolve") { Task { _ = await act(["action": .string("resolve"), "comment": .string(t.id)]) } }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                }
                if threads.contains(where: { $0.resolved }) {
                    Toggle("Show resolved", isOn: $showResolved)
                }
            }
            .navigationTitle("Comments")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}

// MARK: - Models

struct SheetCellModel: Equatable {
    var v: String = ""
    var b = false
    var i = false
    var u = false
    var c: String?
    var f: String?
    var a: String?
    var n: String?
    var d: Int?
    var cur: String?
    /// Borders: all, outer, bottom (nil: none).
    var bd: String?
    /// The cell's type: checkbox, date, person or dropdown (nil: a plain value).
    var type: String?

    init() {}

    init(_ j: JSONValue) {
        v = j["v"]?.string ?? ""
        b = j["b"]?.bool ?? false
        i = j["i"]?.bool ?? false
        u = j["u"]?.bool ?? false
        c = j["c"]?.string
        f = j["f"]?.string
        a = j["a"]?.string
        n = j["n"]?.string
        d = j["d"]?.int
        cur = j["cur"]?.string
        bd = j["bd"]?.string
        type = j["ty"]?.string ?? j["type"]?.string
    }

    /// A style change as the editor sends it (null removes a prop).
    mutating func apply(_ change: [String: JSONValue]) {
        for (key, value) in change {
            switch key {
            case "b": b = value.bool ?? false
            case "i": i = value.bool ?? false
            case "u": u = value.bool ?? false
            case "c": c = value.string
            case "f": f = value.string
            case "a": a = value.string
            case "n": n = value.string
            case "d": d = value.int
            case "cur": cur = value.string
            case "bd": bd = value.string
            case "type": type = value.string
            default: break
            }
        }
    }
}

struct SheetTabModel: Identifiable, Equatable {
    var id: String
    var name: String
    var rows: Int
    var cols: Int
    var widths: [String: Double]
    var cells: [String: SheetCellModel]
}

struct SheetShown: Equatable {
    var t: String
    var k: String
}

struct SheetVersion: Identifiable, Equatable {
    var id: String
    var number: Int
    var label: String

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string, let n = j["number"]?.int else { return nil }
        self.id = id
        number = n
        label = j["label"]?.string ?? ""
    }
}

struct SheetMessage: Identifiable, Equatable {
    var id: String
    var author: String
    var name: String
    var text: String
}

struct SheetThread: Identifiable, Equatable {
    var id: String
    var blockId: String
    var quote: String
    var resolved: Bool
    var messages: [SheetMessage]

    init?(_ j: JSONValue) {
        guard let id = j["id"]?.string else { return nil }
        self.id = id
        blockId = j["blockId"]?.string ?? ""
        quote = j["quote"]?.string ?? ""
        resolved = j["resolved"]?.bool ?? false
        messages = (j["messages"]?.array ?? []).compactMap { (m: JSONValue) -> SheetMessage? in
            guard let mid = m["id"]?.string else { return nil }
            return SheetMessage(id: mid, author: m["author"]?.string ?? "person", name: m["name"]?.string ?? "", text: m["text"]?.string ?? "")
        }
    }
}

struct SheetPreviewState: Equatable {
    var number: Int
    var tabs: [SheetTabModel]
    var computed: [String: [String: SheetShown]]
}

/// The sheet's JSON (artifacts/kinds/sheet.js) read into models, and the helpers the grid shares.
enum SheetFormat {
    static let numberFormats: [(String, String)] = [("general", "Automatic"), ("number", "Number 1,000.12"), ("percent", "Percent 10.12%"), ("currency", "Currency $1,000.12"), ("date", "Date 2026-12-31")]
    static let textColors: [String] = ["", "#1f1f1f", "#8a8f98", "#c0392b", "#d35400", "#b7950b", "#1e8449", "#2a62d1", "#7d3c98", "#c2417a"]
    static let fills: [String] = ["", "#fde2e1", "#fdebd3", "#fff3a3", "#d9f2df", "#d6eaff", "#e9e2ff", "#f2f1ee", "#d8d6cf"]

    static func colName(_ index: Int) -> String {
        var n = index + 1
        var out = ""
        while n > 0 {
            let m = (n - 1) % 26
            out = String(UnicodeScalar(UInt8(65 + m))) + out
            n = (n - 1) / 26
        }
        return out
    }

    static func addr(_ c: Int, _ r: Int) -> String { colName(c) + String(r + 1) }

    /// "B12" -> (1, 11).
    static func parse(_ text: String) -> (Int, Int)? {
        var letters = ""
        var digits = ""
        for ch in text.uppercased() {
            if ch.isLetter, digits.isEmpty { letters.append(ch) } else if ch.isNumber { digits.append(ch) } else { return nil }
        }
        guard !letters.isEmpty, letters.count <= 3, let row = Int(digits), row >= 1 else { return nil }
        var c = 0
        for scalar in letters.unicodeScalars { c = c * 26 + Int(scalar.value) - 64 }
        return (c - 1, row - 1)
    }

    static func tabs(_ sheet: JSONValue) -> [SheetTabModel] {
        (sheet["tabs"]?.array ?? []).compactMap { (t: JSONValue) -> SheetTabModel? in
            guard let id = t["id"]?.string else { return nil }
            var cells: [String: SheetCellModel] = [:]
            for (key, value) in t["cells"]?.object ?? [:] { cells[key] = SheetCellModel(value) }
            var widths: [String: Double] = [:]
            for (key, value) in t["widths"]?.object ?? [:] { if let w = value.double { widths[key] = w } }
            return SheetTabModel(id: id, name: t["name"]?.string ?? "Sheet", rows: max(1, t["rows"]?.int ?? 100), cols: max(1, t["cols"]?.int ?? 26), widths: widths, cells: cells)
        }
    }

    static func computed(_ value: JSONValue) -> [String: [String: SheetShown]] {
        var out: [String: [String: SheetShown]] = [:]
        for (tabId, cells) in value.object ?? [:] {
            var row: [String: SheetShown] = [:]
            for (key, v) in cells.object ?? [:] { row[key] = SheetShown(t: v["t"]?.string ?? "", k: v["k"]?.string ?? "s") }
            out[tabId] = row
        }
        return out
    }

    /// "#rrggbb" as a colour; nil for none.
    static func color(_ hex: String?) -> Color? {
        guard let hex, hex.hasPrefix("#"), hex.count == 7, let n = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        return Color(hex: n)
    }

    static func alignment(_ align: String?, kind: String) -> Alignment {
        switch align ?? (kind == "n" ? "right" : (kind == "b" || kind == "e") ? "center" : "left") {
        case "right": return .trailing
        case "center": return .center
        default: return .leading
        }
    }
}
