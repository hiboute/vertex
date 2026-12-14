import SwiftUI
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
#endif

/// The native Sheets editor (ArtifactKinds.swift), as Claude's Sheets: the formula bar with the
/// selected cell's address and raw input, a scrollable grid with column letters and row numbers,
/// the bottom toolbar (bold, italic, underline, align, text colour, fill, borders, number format,
/// checkbox, date, rows and columns, comment, Ask), the tab picker, comments on cells (an
/// @mention calls the agent), the inline Ask bar with its Working pill, and version history. An
/// empty sheet offers to import a CSV, an Excel file or a Google Sheets link, with the tips.
/// As the web's editor of Artifacts 1.1.0 it also has: ranges (long press or shift-click, or the
/// name box), strikethrough, wrap, Excel number patterns, dropdowns with coloured pills, people,
/// frozen rows and columns, hidden gridlines, conditional formats, charts on the grid, sort, fill
/// down and right, a filter by a column's values, the error strip with "How is this computed?" and
/// "Ask Vertex to fix", function help while a formula is typed, the agent's walkthroughs, and the
/// download of the workbook (.xlsx) or a tab (.csv).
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
    /// The other end of the selected range (the active cell is selC, selR).
    @State private var selC2: Int = 0
    @State private var selR2: Int = 0
    @State private var nameText: String = ""
    @FocusState private var nameFocused: Bool
    @State private var functions: [SheetFunction] = []
    @State private var guide: SheetGuide?
    /// The walkthrough last shown (nil: none seen since the editor opened).
    @State private var seenGuide: Int?
    @State private var guideStep: Int?
    @State private var explainTarget: SheetExplainTarget?
    @State private var filter: SheetFilter?
    @State private var filterOpen = false
    @State private var rulesOpen = false
    @State private var optionsOpen = false
    @State private var optionsText = ""
    @State private var patternOpen = false
    @State private var patternText = "#,##0.00"
    @State private var picking = false
    @State private var exported: SheetExportFile?
    @State private var exporting = false

    private var tab: SheetTabModel? {
        let list = preview?.tabs ?? tabs
        return list.first(where: { $0.id == tabId }) ?? list.first
    }
    private var shownTabs: [SheetTabModel] { preview?.tabs ?? tabs }
    private var shownComputed: [String: [String: SheetShown]] { preview?.computed ?? computed }
    private var canEdit: Bool { preview == nil && loaded }
    private var selKey: String { SheetFormat.addr(selC, selR) }
    private var selCell: SheetCellModel { tab?.cells[selKey] ?? SheetCellModel() }
    /// The selected range, from the active cell to the other end.
    private var box: SheetBox { SheetBox((selC, selR), (selC2, selR2)) }
    private var selShown: SheetShown? { tab.flatMap { shownComputed[$0.id]?[selKey] } }
    private var hiddenRows: Set<Int> {
        guard let tab else { return [] }
        return SheetFormat.hiddenRows(filter, tab: tab, shown: shownComputed[tab.id] ?? [:])
    }
    private var activeFilter: SheetFilter? { filter?.tab == tab?.id ? filter : nil }
    private var guideStop: SheetGuideStop? {
        guard let guide, let i = guideStep, guide.stops.indices.contains(i) else { return nil }
        return guide.stops[i]
    }
    /// The cells the walkthrough's stop lights, on the tab on show.
    private var litCells: Set<String> {
        guard let stop = guideStop, stop.tab == tab?.id, let b = SheetBox.parse(stop.range) else { return [] }
        return Set(b.keys(limit: 2000))
    }
    private var hint: SheetFormulaHint? { barFocused ? SheetFormat.formulaHint(barText, functions: functions) : nil }
    /// No value in any cell of any tab: the import bar and the tips show.
    private var isEmpty: Bool { loaded && preview == nil && tabs.allSatisfy { t in t.cells.values.allSatisfy { $0.v.isEmpty } } }
    private var importTypes: [UTType] {
        if importKind == "xlsx" {
            return [UTType(filenameExtension: "xlsx"), UTType.commaSeparatedText, UTType.tabSeparatedText].compactMap { $0 }
        }
        return [UTType.commaSeparatedText, UTType.tabSeparatedText, UTType.plainText]
    }

    var body: some View {
        parityPanels(editor)
            .accessibilityIdentifier("sheet.editor")
    }

    private var editor: some View {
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
                            ToolbarItem(placement: .primaryAction) { downloadMenu }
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
    }

    /// The panels of Artifacts 1.1.0: how a cell is computed, conditional formatting, the filter,
    /// the download's share sheet, choosing a dropdown's value, dropdown options, a custom format.
    private func parityPanels<Content: View>(_ content: Content) -> some View {
        content
        .sheet(item: $explainTarget) { target in
            SheetExplainView(artifactId: artifact.id, start: target, version: preview?.number,
                             tabName: { id in shownTabs.first(where: { $0.id == id })?.name ?? "" },
                             go: { tabRef, range in goTo(tab: tabRef, range: range) })
                #if os(macOS)
                .frame(minWidth: 440, minHeight: 480)
                #endif
        }
        .sheet(isPresented: $rulesOpen) {
            SheetRulesView(rules: tab?.rules ?? [], range: box.text, add: { addRule($0) }, delete: { deleteRule($0) })
                #if os(macOS)
                .frame(minWidth: 460, minHeight: 520)
                #endif
        }
        .sheet(isPresented: $filterOpen) {
            if let t = tab {
                let col = activeFilter?.col ?? selC
                let head = activeFilter?.head ?? SheetFormat.filterHead(t)
                SheetFilterView(column: SheetFormat.colName(col), head: head,
                                values: SheetFormat.filterValues(col: col, head: head, tab: t, shown: shownComputed[t.id] ?? [:]),
                                hide: activeFilter?.hide ?? [],
                                apply: { hide in filter = hide.isEmpty ? nil : SheetFilter(tab: t.id, col: col, head: head, hide: hide) })
                    #if os(macOS)
                    .frame(minWidth: 360, minHeight: 440)
                    #endif
            }
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url])
        }
        .confirmationDialog("Choose a value", isPresented: $picking, titleVisibility: .visible) {
            ForEach(selCell.opts, id: \.self) { o in
                Button(o) { setValue(o) }
            }
            if !selCell.v.isEmpty { Button("Clear", role: .destructive) { setValue("") } }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Dropdown options for \(box.text)", isPresented: $optionsOpen) {
            TextField("To do, Doing, Done", text: $optionsText)
            Button("Apply") {
                let opts = optionsText.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                if !opts.isEmpty { style(["type": .string("dropdown"), "opts": .array(opts.map(JSONValue.string))]) }
            }
            if selCell.type == "dropdown" { Button("Remove", role: .destructive) { style(["type": .null, "opts": .null]) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The options, separated by commas. Each gets a colour by its place in the list.")
        }
        .alert("Custom number format", isPresented: $patternOpen) {
            TextField("#,##0.00", text: $patternText)
            Button("Apply") {
                let p = patternText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !p.isEmpty { style(["n": .string("custom"), "p": .string(String(p.prefix(80)))]) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("As in Excel: 0 and # for digits, a comma for thousands, % for percent, [Red] for a colour, a semicolon between positive, negative and zero.")
        }
    }

    // MARK: - Layout

    @ViewBuilder private var content: some View {
        VStack(spacing: 0) {
            if embedded {
                HStack(spacing: 8) {
                    Image(systemName: "tablecells").foregroundStyle(ArtifactKinds.tint("sheet"))
                    Text(title.isEmpty ? artifact.title : title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                    Spacer()
                    downloadMenu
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
            if let hint {
                SheetHintStrip(hint: hint, pick: { name in barText = SheetFormat.pickFunction(barText, word: hint.word, name: name); barFocused = true })
                Divider()
            } else if !barFocused, let shown = selShown, shown.k == "e" {
                SheetErrorStrip(shown: shown, canEdit: canEdit, goToSource: { goToRef($0) },
                                explain: { if let t = tab { explainTarget = SheetExplainTarget(tab: t.id, cell: selKey) } },
                                fix: { Task { await fixErrors() } })
                Divider()
            }
            if let f = activeFilter {
                HStack(spacing: 8) {
                    let n = hiddenRows.count
                    Text("Filtered by column \(SheetFormat.colName(f.col)): \(n) row\(n == 1 ? "" : "s") hidden. Only you see this filter.")
                        .font(.system(size: 12.5)).lineLimit(2)
                    Spacer()
                    Button("Clear filter") { filter = nil }.buttonStyle(.bordered).controlSize(.small)
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(Theme.accentTint)
                Divider()
            }
            if loaded, let tab {
                grid(tab)
                    .id(tab.id)
                    .overlay {
                        if isEmpty {
                            ArtifactTipStage(type: "sheet").allowsHitTesting(false)
                        }
                    }
                    .overlay(alignment: .top) { ArtifactWorkingPill(artifactId: artifact.id).padding(.top, 8) }
                    .overlay(alignment: .topTrailing) {
                        if let stop = guideStop, let g = guide, let i = guideStep {
                            SheetGuideCard(stop: stop, index: i, count: g.stops.count,
                                           place: guidePlace(stop),
                                           step: { next in showStop(next) })
                                .padding(12)
                        }
                    }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Divider()
            tabStrip
            if asking {
                ArtifactAskBar(artifactId: artifact.id, placeholder: "Describe a change to \(box.text)",
                               onAsk: { text in try await ask(text) }, onClose: { asking = false })
                    .padding(.horizontal, 12).padding(.vertical, 6)
            }
            Divider()
            formatBar
        }
        .background(Theme.bg)
    }

    private func grid(_ tab: SheetTabModel) -> SheetGridView {
        SheetGridView(tab: tab, shown: shownComputed[tab.id] ?? [:], selC: selC, selR: selR,
                      marked: markedCells(tab.id),
                      select: { c, r in tapCell(c, r) },
                      edit: { c, r in select(c, r); if canEdit { barFocused = true } },
                      toggle: { c, r in toggleCheckbox(c, r) },
                      box: box, lit: litCells, hidden: hiddenRows, filterCol: activeFilter?.col,
                      extend: { c, r in extend(c, r) },
                      pick: { c, r in pickValue(c, r) },
                      chartSource: SheetChartSource(artifactId: artifact.id, stamp: stamp ?? "", version: preview?.number, canEdit: canEdit),
                      chartAction: { chart, action in chartAct(chart, action) })
    }

    /// Where a walkthrough's stop is: its range, with its tab's name when the sheet has several.
    private func guidePlace(_ stop: SheetGuideStop) -> String {
        guard shownTabs.count > 1 else { return stop.range }
        let name = shownTabs.first(where: { $0.id == stop.tab })?.name ?? ""
        return name + "!" + stop.range
    }

    /// A tap on a selected dropdown cell: the choice of its options.
    private func pickValue(_ c: Int, _ r: Int) {
        select(c, r)
        let opts = tab?.cells[SheetFormat.addr(c, r)]?.opts ?? []
        if canEdit && !opts.isEmpty { picking = true }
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
                barButton("strikethrough", on: selCell.s) { style(["s": selCell.s ? JSONValue.null : JSONValue.bool(true)]) }
                    .accessibilityLabel("Strikethrough")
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
                            style(["n": n == "general" ? JSONValue.null : JSONValue.string(n), "p": .null])
                        }
                    }
                    Button("Text") { style(["n": .string("text"), "p": .null]) }
                    Divider()
                    Menu("Formats") {
                        ForEach(0..<SheetFormat.patterns.count, id: \.self) { k in
                            Button(SheetFormat.patterns[k].1) { style(["n": .string("custom"), "p": .string(SheetFormat.patterns[k].0)]) }
                        }
                    }
                    Button("Custom format\u{2026}") { patternText = selCell.p ?? "#,##0.00"; patternOpen = true }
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
                    Button("No border") { style(["bd": .string("none")]) }
                } label: { Image(systemName: "square.dashed").frame(width: 30, height: 28) }
                Menu {
                    ForEach(0..<SheetFormat.chartTypes.count, id: \.self) { k in
                        Button(SheetFormat.chartTypes[k].1 + " of " + chartRange.text) { addChart(SheetFormat.chartTypes[k].0) }
                    }
                } label: { Image(systemName: "chart.bar").frame(width: 30, height: 28) }
                    .accessibilityLabel("Insert a chart from the selection")
                Divider().frame(height: 18)
                barButton("square.grid.3x3.fill", on: !(tab?.rules.isEmpty ?? true)) { rulesOpen = true }
                    .accessibilityLabel("Conditional formatting")
                Button { filterOpen = true } label: {
                    Image(systemName: activeFilter == nil ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
                        .frame(width: 30, height: 28)
                        .background(activeFilter != nil ? Theme.selected : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.borderless)
                .disabled(!loaded)
                .accessibilityLabel("Filter by this column")
                Divider().frame(height: 18)
                barButton("chevron.down.square", on: selCell.type == "dropdown") {
                    optionsText = selCell.opts.joined(separator: ", ")
                    optionsOpen = true
                }
                .accessibilityLabel("Dropdown")
                barButton("person.crop.circle", on: selCell.type == "person") { setPerson() }
                    .accessibilityLabel("Person")
                barButton("calendar", on: selCell.n == "date") { setDate() }
                barButton("checkmark.square", on: selCell.type == "checkbox") { setCheckbox() }
                moreMenu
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

    /// The web's "More" menu: rows and columns, decimals, wrap, clear formatting, sort, fill,
    /// freeze, gridlines, "How is this computed?", and deleting rows and columns.
    private var moreMenu: some View {
        let n = box.rowCount, m = box.colCount
        let frozenRows = tab?.freezeRows ?? 0, frozenCols = tab?.freezeCols ?? 0
        return Menu {
            Button("Insert \(n) row\(n > 1 ? "s" : "") above") { structural("insert_rows", at: .number(Double(box.r1 + 1)), count: n) }
            Button("Insert \(n) row\(n > 1 ? "s" : "") below") { structural("insert_rows", at: .number(Double(box.r2 + 2)), count: n) }
            Button("Insert \(m) column\(m > 1 ? "s" : "") left") { structural("insert_cols", at: .string(SheetFormat.colName(box.c1)), count: m) }
            Button("Insert \(m) column\(m > 1 ? "s" : "") right") { structural("insert_cols", at: .string(SheetFormat.colName(box.c2 + 1)), count: m) }
            Button("Add 100 rows") { if let t = tab { send(.object(["op": .string("extent"), "tab": .string(t.id), "rows": .number(Double(t.rows + 100))])) } }
            Button("Add 5 columns") { if let t = tab { send(.object(["op": .string("extent"), "tab": .string(t.id), "cols": .number(Double(t.cols + 5))])) } }
            Divider()
            Toggle("Wrap text", isOn: Binding(get: { selCell.w }, set: { on in style(["w": on ? JSONValue.bool(true) : JSONValue.null]) }))
            Button("Clear formatting") {
                var change: [String: JSONValue] = [:]
                for k in ["b", "i", "u", "s", "w", "c", "f", "a", "bd", "n", "p", "d", "cur"] { change[k] = .null }
                style(change)
            }
            Divider()
            Button("Sort A to Z by column \(SheetFormat.colName(selC))") { sortBy(desc: false) }
            Button("Sort Z to A by column \(SheetFormat.colName(selC))") { sortBy(desc: true) }
            Button("Fill down") { fill(down: true) }.disabled(box.r2 == box.r1)
            Button("Fill right") { fill(down: false) }.disabled(box.c2 == box.c1)
            Divider()
            Button(frozenRows == box.r2 + 1 ? "Unfreeze rows" : "Freeze rows 1 to \(box.r2 + 1)") {
                freeze(rows: frozenRows == box.r2 + 1 ? 0 : box.r2 + 1, cols: nil)
            }
            Button(frozenCols == box.c2 + 1 ? "Unfreeze columns" : "Freeze columns A to \(SheetFormat.colName(box.c2))") {
                freeze(rows: nil, cols: frozenCols == box.c2 + 1 ? 0 : box.c2 + 1)
            }
            Button((tab?.grid ?? true) ? "Hide gridlines" : "Show gridlines") {
                if let t = tab { send(.object(["op": .string("grid"), "tab": .string(t.id), "show": .bool(!t.grid)])); setTabLocal { $0.grid.toggle() } }
            }
            Button("How is this computed?") { if let t = tab { explainTarget = SheetExplainTarget(tab: t.id, cell: selKey) } }
            Divider()
            Button(n > 1 ? "Delete rows \(box.r1 + 1)-\(box.r2 + 1)" : "Delete row \(box.r1 + 1)", role: .destructive) {
                structural("delete_rows", at: .number(Double(box.r1 + 1)), count: n)
            }
            Button(m > 1 ? "Delete columns \(SheetFormat.colName(box.c1))-\(SheetFormat.colName(box.c2))" : "Delete column \(SheetFormat.colName(box.c1))", role: .destructive) {
                structural("delete_cols", at: .string(SheetFormat.colName(box.c1)), count: m)
            }
        } label: { Image(systemName: "ellipsis").frame(width: 30, height: 28) }
        .disabled(!canEdit)
        .accessibilityLabel("More")
    }

    /// Download: the workbook as .xlsx, or the tab on show as .csv (of an earlier version when one is on show).
    private var downloadMenu: some View {
        Menu {
            Button("Excel workbook (.xlsx)") { Task { await download("xlsx") } }
            Button("This tab as CSV (.csv)") { Task { await download("csv") } }
        } label: {
            if exporting { ProgressView().controlSize(.small) } else { Label("Download", systemImage: "arrow.down.to.line") }
        }
        .disabled(!loaded || exporting)
        .accessibilityLabel("Download")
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
        case "custom": return "#,##"
        case "text": return "Abc"
        default: return "123"
        }
    }
    private var openCount: Int { threads.filter { !$0.resolved }.count }

    private var formulaBar: some View {
        HStack(spacing: 8) {
            // The name box: the selection, or a cell or range typed to go to it ("B2:D9").
            TextField("", text: Binding(get: { nameFocused ? nameText : box.text }, set: { nameText = $0 }))
                .textFieldStyle(.plain)
                .font(.system(size: 12.5, design: .monospaced))
                .multilineTextAlignment(.center)
                .focused($nameFocused)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.characters)
                #endif
                .onSubmit { goToName() }
                .onChange(of: nameFocused) { _, focused in if focused { nameText = box.text } }
                .frame(width: box.isSingle ? 56 : 92)
                .padding(.vertical, 4).padding(.horizontal, 4)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 6))
                .accessibilityLabel("Cell")
                .accessibilityIdentifier("sheet.name")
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
                            if let i = shownTabs.firstIndex(where: { $0.id == t.id }) {
                                if i > 0 { Button("Move left") { send(.object(["op": .string("move_tab"), "tab": .string(t.id), "to": .number(Double(i - 1))])) } }
                                if i < shownTabs.count - 1 { Button("Move right") { send(.object(["op": .string("move_tab"), "tab": .string(t.id), "to": .number(Double(i + 1))])) } }
                            }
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
        selC2 = c; selR2 = r
        barText = tab?.cells[SheetFormat.addr(c, r)]?.v ?? ""
    }

    /// A tap on a cell: selects it, or (shift-click on the Mac) extends the selection to it.
    private func tapCell(_ c: Int, _ r: Int) {
        #if os(macOS)
        if NSEvent.modifierFlags.contains(.shift) { extend(c, r); return }
        #endif
        select(c, r)
    }

    /// The selection runs from the active cell to this one.
    private func extend(_ c: Int, _ r: Int) {
        if barFocused { commitBar(down: false) }
        selC2 = c; selR2 = r
    }

    /// Selects a range (the active cell is its top-left one).
    private func selectBox(_ b: SheetBox) {
        select(b.c1, b.r1)
        selC2 = b.c2; selR2 = b.r2
    }

    /// The name box's text: a cell or a range to select.
    private func goToName() {
        let text = nameText.trimmingCharacters(in: .whitespaces)
        nameFocused = false
        if text.contains("!") { goToRef(text); return }
        if let b = SheetBox.parse(text.uppercased()) { selectBox(b) }
    }

    /// "B4", "Sheet2!B4" or "'Q1 plan'!B4:C9" (where an error began): that tab and those cells.
    private func goToRef(_ text: String) {
        var name: String?
        var range = text
        if let bang = text.lastIndex(of: "!") {
            var n = String(text[..<bang])
            if n.hasPrefix("'") && n.hasSuffix("'") && n.count >= 2 { n = String(n.dropFirst().dropLast()).replacingOccurrences(of: "''", with: "'") }
            name = n
            range = String(text[text.index(after: bang)...])
        }
        if let name {
            guard let t = shownTabs.first(where: { $0.name.lowercased() == name.lowercased() }) else { return }
            goTo(tab: t.id, range: range)
        } else if let t = tab {
            goTo(tab: t.id, range: range)
        }
    }

    /// A tab (by id) and a cell or range of it.
    private func goTo(tab id: String, range: String) {
        if barFocused { commitBar(down: false) }
        if shownTabs.contains(where: { $0.id == id }) { tabId = id }
        if let b = SheetBox.parse(range.uppercased()) { selectBox(b) }
    }

    private func switchTab(_ id: String) {
        if barFocused { commitBar(down: false) }
        tabId = id; selC = 0; selR = 0; selC2 = 0; selR2 = 0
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
            selC2 = selC; selR2 = selR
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

    /// A style change to the selected range: shown at once, sent as one op.
    private func style(_ change: [String: JSONValue]) {
        guard canEdit, let t = tab, let i = tabs.firstIndex(where: { $0.id == t.id }) else { return }
        for key in box.keys(limit: 2000) {
            var cell = tabs[i].cells[key] ?? SheetCellModel()
            cell.apply(change)
            tabs[i].cells[key] = cell
        }
        send(.object(["op": .string("style"), "tab": .string(t.id), "range": .string(box.text), "s": .object(change)]))
    }

    /// The active cell's raw input (a dropdown's choice).
    private func setValue(_ raw: String) {
        guard canEdit, let t = tab else { return }
        setLocal(tabId: t.id, key: selKey, raw: raw)
        barText = raw
        send(.object(["op": .string("set"), "tab": .string(t.id), "cell": .string(selKey), "v": .string(raw)]))
    }

    /// The selected cells hold a person (drawn as a chip), or plain values again.
    private func setPerson() {
        guard canEdit else { return }
        if selCell.type == "person" { style(["type": .null]); return }
        style(["type": .string("person"), "opts": .null])
        if selCell.v.isEmpty { barFocused = true }
    }

    /// A change to the tab on show, before the server answers.
    private func setTabLocal(_ change: (inout SheetTabModel) -> Void) {
        guard let t = tab, let i = tabs.firstIndex(where: { $0.id == t.id }) else { return }
        change(&tabs[i])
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

    private func structural(_ op: String, at: JSONValue, count: Int = 1) {
        guard canEdit, let t = tab else { return }
        send(.object(["op": .string(op), "tab": .string(t.id), "at": at, "count": .number(Double(max(1, count)))]))
    }

    /// Sorts the selection, or the whole table when one row is selected, by the active cell's column.
    private func sortBy(desc: Bool) {
        guard canEdit, let t = tab else { return }
        let plan = SheetFormat.sortPlan(tab: t, shown: computed[t.id] ?? [:], box: box, col: selC)
        send(.object(["op": .string("sort"), "tab": .string(t.id), "range": .string(plan.range),
                      "by": .array([.object(["column": .string(SheetFormat.colName(selC)), "desc": .bool(desc)])]), "header": .bool(plan.header)]))
    }

    /// Fill down (the first row of the selection over the rest) or right (the first column).
    private func fill(down: Bool) {
        guard canEdit, let t = tab else { return }
        let b = box
        if down, b.r2 > b.r1 {
            send(.object(["op": .string("copy"), "tab": .string(t.id), "from": .string(SheetFormat.addr(b.c1, b.r1) + ":" + SheetFormat.addr(b.c2, b.r1)),
                          "to": .string(SheetFormat.addr(b.c1, b.r1 + 1) + ":" + SheetFormat.addr(b.c2, b.r2))]))
        } else if !down, b.c2 > b.c1 {
            send(.object(["op": .string("copy"), "tab": .string(t.id), "from": .string(SheetFormat.addr(b.c1, b.r1) + ":" + SheetFormat.addr(b.c1, b.r2)),
                          "to": .string(SheetFormat.addr(b.c1 + 1, b.r1) + ":" + SheetFormat.addr(b.c2, b.r2))]))
        }
    }

    /// Frozen rows or columns (nil leaves that one as it is; 0 unfreezes).
    private func freeze(rows: Int?, cols: Int?) {
        guard canEdit, let t = tab else { return }
        var op: [String: JSONValue] = ["op": .string("freeze"), "tab": .string(t.id)]
        if let rows { op["rows"] = .number(Double(rows)) }
        if let cols { op["cols"] = .number(Double(cols)) }
        send(.object(op))
        setTabLocal { tab in
            if let rows { tab.freezeRows = min(50, rows) }
            if let cols { tab.freezeCols = min(20, cols) }
        }
    }

    /// What a new chart draws: the selection, or the tab's table when one cell is selected.
    private var chartRange: SheetBox {
        guard box.isSingle, let t = tab else { return box }
        var lastC = 0, lastR = 0
        for (key, cell) in t.cells where !cell.v.isEmpty {
            if let p = SheetFormat.parse(key) { lastC = max(lastC, p.0); lastR = max(lastR, p.1) }
        }
        return SheetBox((0, 0), (max(lastC, 1), max(lastR, 1)))
    }

    /// A chart of the selection, two columns to its right.
    private func addChart(_ type: String) {
        guard canEdit, let t = tab else { return }
        let r = chartRange
        let chart = SheetChartModel(id: SheetFormat.newId("c"), type: type, range: SheetFormat.addr(r.c1, r.r1) + ":" + SheetFormat.addr(r.c2, r.r2),
                                    at: SheetFormat.addr(min(t.cols - 1, r.c2 + 2), r.r1))
        setTabLocal { $0.charts.append(chart) }
        send(.object(["op": .string("add_chart"), "tab": .string(t.id), "id": .string(chart.id), "type": .string(type), "range": .string(chart.range),
                      "title": .string(""), "at": .string(chart.at), "w": .number(chart.w), "h": .number(chart.h)]))
    }

    private func chartAct(_ chart: SheetChartModel, _ action: SheetChartAction) {
        guard canEdit, let t = tab else { return }
        switch action {
        case .delete:
            setTabLocal { $0.charts.removeAll { $0.id == chart.id } }
            send(.object(["op": .string("delete_chart"), "tab": .string(t.id), "chart": .string(chart.id)]))
        case .moveToSelection:
            let at = SheetFormat.addr(box.c1, box.r1)
            setTabLocal { tab in
                if let k = tab.charts.firstIndex(where: { $0.id == chart.id }) { tab.charts[k].at = at }
            }
            send(.object(["op": .string("update_chart"), "tab": .string(t.id), "chart": .string(chart.id), "at": .string(at)]))
        }
    }

    private func addRule(_ rule: SheetRuleModel) {
        guard canEdit, let t = tab else { return }
        setTabLocal { $0.rules.append(rule) }
        send(.object(["op": .string("add_rule"), "tab": .string(t.id), "rule": rule.json]))
    }

    private func deleteRule(_ id: String) {
        guard canEdit, let t = tab else { return }
        setTabLocal { $0.rules.removeAll { $0.id == id } }
        send(.object(["op": .string("delete_rule"), "tab": .string(t.id), "rule": .string(id)]))
    }

    /// A walkthrough's stop: its tab and cells selected, its card shown (nil closes it).
    private func showStop(_ i: Int?) {
        guard let i, let g = guide, g.stops.indices.contains(i) else { guideStep = nil; return }
        guideStep = i
        let stop = g.stops[i]
        goTo(tab: stop.tab, range: stop.range)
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
        await loadFunctions()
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

    /// The formula engine's functions with their help, for the hints while a formula is typed (an
    /// older server has none: no hints).
    @MainActor private func loadFunctions() async {
        guard functions.isEmpty, let v = try? await store.rpc.http("GET", "api/artifacts/sheet/functions") else { return }
        functions = (v["functions"]?.array ?? []).compactMap { f in f["name"]?.string.map { SheetFunction(name: $0, help: f["help"]?.string ?? "") } }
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
        adoptGuide(SheetGuide(v["guide"]))
    }

    /// A walkthrough the agent sends shows once, from its first stop; one already there when the
    /// editor opens shows only if it is recent.
    @MainActor private func adoptGuide(_ g: SheetGuide?) {
        guard let g else { return }
        guide = g
        if seenGuide == nil && !g.isFresh() { seenGuide = g.seq; return }
        if seenGuide == g.seq { return }
        seenGuide = g.seq
        showStop(0)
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
        _ = try await store.rpc.http("POST", "api/artifacts/sheet/ask", json: .object(["id": .string(artifact.id), "text": .string(text), "tab": .string(t.id), "range": .string(box.text)]))
        waiting = true
        Task { try? await Task.sleep(nanoseconds: 90_000_000_000); waiting = false }
    }

    /// "Ask Vertex to fix": the errors of the selection, with why each shows, go to the agent.
    @MainActor private func fixErrors() async {
        guard let t = tab else { return }
        do {
            _ = try await store.rpc.http("POST", "api/artifacts/sheet/ask", json: .object(["id": .string(artifact.id), "fix": .bool(true), "tab": .string(t.id), "range": .string(box.text)]))
            waiting = true
            Task { try? await Task.sleep(nanoseconds: 90_000_000_000); waiting = false }
        } catch { self.error = error.localizedDescription }
    }

    /// The workbook (.xlsx) or the tab on show (.csv), downloaded, then shared or saved.
    @MainActor private func download(_ format: String) async {
        exporting = true
        defer { exporting = false }
        var query = ["id": artifact.id, "format": format]
        if format == "csv", let t = tab { query["tab"] = t.id }
        if let p = preview { query["version"] = String(p.number) }
        let base = SheetFormat.exportName(title.isEmpty ? artifact.title : title)
        let name = format == "csv" && shownTabs.count > 1 ? base + " - " + SheetFormat.exportName(tab?.name ?? "") : base
        do {
            let url = try await store.rpc.download("api/artifacts/sheet/export", query: query, filename: name + "." + format,
                                                    folder: "sheet-\(artifact.id)", htmlIsSignIn: false)
            exported = SheetExportFile(url: url)
        } catch { self.error = error.localizedDescription }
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
/// with their format, their type (checkbox, person chip, dropdown pill) and the conditional
/// formats the server applied. Frozen rows stay pinned under the header; the charts of the tab sit
/// on the grid at their cell. Tap selects, double tap edits in the formula bar, a long press (or a
/// shift-click on the Mac) extends the selection to a range.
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
    /// The selected range (nil or one cell: only the active cell).
    var box: SheetBox? = nil
    /// Cells the walkthrough lights.
    var lit: Set<String> = []
    /// Rows a filter hides.
    var hidden: Set<Int> = []
    /// The column a filter reads, marked in the header.
    var filterCol: Int? = nil
    /// A long press: the selection runs from the active cell to this one.
    var extend: (Int, Int) -> Void = { _, _ in }
    /// A tap on a selected dropdown cell: choose its value.
    var pick: (Int, Int) -> Void = { _, _ in }
    var chartSource: SheetChartSource? = nil
    var chartAction: (SheetChartModel, SheetChartAction) -> Void = { _, _ in }

    private let rowH: CGFloat = 26
    private let headW: CGFloat = 44

    private func width(_ c: Int) -> CGFloat { CGFloat(tab.widths[SheetFormat.colName(c)] ?? 100) }
    private var frozen: Int { min(tab.freezeRows, tab.rows) }
    private var lineColor: Color { tab.grid ? Theme.hairline : Color.clear }
    private var tint: Color { ArtifactKinds.tint("sheet") }

    var body: some View {
        let first = frozen
        let bodyRows = (first..<max(first, tab.rows)).filter { !hidden.contains($0) }
        ScrollViewReader { proxy in
            ScrollView([.horizontal, .vertical]) {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                    Section(header: pinned) {
                        ForEach(bodyRows, id: \.self) { r in
                            row(r).id(r)
                        }
                    }
                }
                .overlay(alignment: .topLeading) { chartLayer }
            }
            .onChange(of: selR) { _, r in withAnimation(.easeOut(duration: 0.12)) { proxy.scrollTo(r) } }
        }
        .accessibilityIdentifier("sheet.grid")
    }

    /// The column letters, then the frozen rows, with a heavier line under the last of them.
    private var pinned: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            ForEach(0..<frozen, id: \.self) { r in
                row(r)
            }
        }
        .background(Theme.bg)
        .overlay(alignment: .bottom) {
            if frozen > 0 { Rectangle().fill(Theme.borderStrong).frame(height: 2).allowsHitTesting(false) }
        }
    }

    private var header: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: headW, height: rowH)
            ForEach(0..<max(1, tab.cols), id: \.self) { c in
                let on = box.map { c >= $0.c1 && c <= $0.c2 } ?? (c == selC)
                Text(SheetFormat.colName(c) + (filterCol == c ? " \u{25bf}" : ""))
                    .font(.system(size: 11.5))
                    .foregroundStyle(on ? tint : Theme.secondary)
                    .frame(width: width(c), height: rowH)
                    .background(on ? tint.opacity(0.15) : Theme.sunken)
                    .overlay(Rectangle().stroke(Theme.hairline, lineWidth: 0.5))
            }
        }
        .background(Theme.sunken)
    }

    private func row(_ r: Int) -> some View {
        let on = box.map { r >= $0.r1 && r <= $0.r2 } ?? (r == selR)
        return HStack(spacing: 0) {
            Text("\(r + 1)")
                .font(.system(size: 11))
                .foregroundStyle(on ? tint : Theme.secondary)
                .frame(width: headW, height: rowH)
                .background(on ? tint.opacity(0.15) : Theme.sunken)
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
        let fillHex = value?.x?.f ?? model?.f
        let isSel = c == selC && r == selR
        let inBox = box.map { !$0.isSingle && $0.contains(c, r) } ?? false
        let checkbox = model?.type == "checkbox"
        let dropdown = model?.type == "dropdown"
        let isError = value?.k == "e"
        return cellText(value, model: model, checkbox: checkbox, fill: fillHex)
            .padding(.horizontal, 5)
            .frame(width: width(c), height: rowH, alignment: checkbox ? Alignment.center : (dropdown ? Alignment.leading : SheetFormat.alignment(model?.a, kind: value?.k ?? "s")))
            .background(SheetFormat.color(fillHex) ?? Theme.bg)
            .overlay {
                if inBox { tint.opacity(0.1).allowsHitTesting(false) }
            }
            .overlay {
                if lit.contains(key) {
                    Rectangle().fill(Color(hex: 0x2a62d1).opacity(0.12))
                        .overlay(Rectangle().stroke(Color(hex: 0x2a62d1).opacity(0.55), lineWidth: 1))
                        .allowsHitTesting(false)
                }
            }
            .overlay(Rectangle().stroke(lineColor, lineWidth: 0.5))
            .overlay { SheetBorder(kind: model?.bd ?? "") }
            .overlay(alignment: .trailing) {
                if tab.freezeCols > 0 && c == tab.freezeCols - 1 { Rectangle().fill(Theme.borderStrong).frame(width: 2).allowsHitTesting(false) }
            }
            .overlay(alignment: .topTrailing) {
                if marked.contains(key) {
                    Image(systemName: "triangle.fill").font(.system(size: 6)).rotationEffect(.degrees(90)).foregroundStyle(Theme.warn)
                }
            }
            .overlay(Rectangle().stroke(isSel ? tint : Color.clear, lineWidth: 2))
            .contentShape(Rectangle())
            .onTapGesture(count: 2) { edit(c, r) }
            .onTapGesture {
                if checkbox && isSel { toggle(c, r) } else if dropdown && isSel { pick(c, r) } else { select(c, r) }
            }
            .onLongPressGesture(minimumDuration: 0.4) { extend(c, r) }
            .help(isError ? "\(value?.t ?? ""): \(value?.why ?? "an error")" : "")
            .accessibilityLabel("\(key) \(value?.t ?? "")")
    }

    @ViewBuilder private func cellText(_ value: SheetShown?, model: SheetCellModel?, checkbox: Bool, fill: String?) -> some View {
        let text = value?.t ?? ""
        let look = value?.x
        if checkbox {
            let on = (value?.t ?? model?.v ?? "").uppercased() == "TRUE"
            Image(systemName: on ? "checkmark.square.fill" : "square")
                .font(.system(size: 14))
                .foregroundStyle(on ? tint : Theme.secondary)
        } else if model?.type == "person" && !text.isEmpty {
            HStack(spacing: 4) {
                Text(String(text.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(width: 15, height: 15)
                    .background(Color(hex: 0x2a62d1), in: Circle())
                Text(text).font(.system(size: 12)).lineLimit(1)
            }
            .padding(.leading, 2).padding(.trailing, 7).padding(.vertical, 1)
            .background(Theme.sunken, in: Capsule())
        } else if model?.type == "dropdown" {
            HStack(spacing: 3) {
                if !text.isEmpty {
                    Text(text).font(.system(size: 12)).lineLimit(1)
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 7).padding(.vertical, 1)
                        .background(SheetFormat.pillColor(text, options: model?.opts ?? []), in: Capsule())
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
        } else {
            let ink: Color = SheetFormat.color(look?.c) ?? SheetFormat.color(model?.c) ?? SheetFormat.color(value?.c) ?? SheetFormat.inkOn(fill) ?? Theme.ink
            let wrap = model?.w == true
            Text(text)
                .font(.system(size: wrap ? 11 : 13, weight: (model?.b == true || look?.b == true) ? .semibold : .regular))
                .italic(model?.i == true || look?.i == true)
                .underline(model?.u == true)
                .strikethrough(model?.s == true || look?.s == true)
                .foregroundStyle(value?.k == "e" ? Theme.danger : ink)
                .lineLimit(wrap ? 2 : 1)
        }
    }

    /// The tab's charts, each at the top-left corner of its cell.
    @ViewBuilder private var chartLayer: some View {
        if let source = chartSource {
            ForEach(tab.charts) { ch in
                let o = SheetFormat.origin(of: ch.at, widths: tab.widths, headW: Double(headW), rowH: Double(rowH), hidden: hidden)
                SheetChartCard(chart: ch, tabId: tab.id, source: source, act: { chartAction(ch, $0) })
                    .frame(width: CGFloat(ch.w), height: CGFloat(ch.h))
                    .offset(x: o.x, y: o.y)
            }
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
    /// Strikethrough.
    var s = false
    /// Wrapped text.
    var w = false
    /// An Excel number pattern (with `n` "custom"), as "#,##0;(#,##0)".
    var p: String?
    /// A dropdown's options, in order (each option's pill colour follows its place).
    var opts: [String] = []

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
        s = j["s"]?.bool ?? false
        w = j["w"]?.bool ?? false
        p = j["p"]?.string
        opts = (j["opts"]?.array ?? []).compactMap(\.string)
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
            case "type", "ty": type = value.string
            case "s": s = value.bool ?? false
            case "w": w = value.bool ?? false
            case "p": p = value.string
            case "opts": opts = (value.array ?? []).compactMap(\.string)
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
    /// Frozen rows and columns (`freeze`): they stay in view while the grid scrolls.
    var freezeRows = 0
    var freezeCols = 0
    /// false: the gridlines are hidden (`grid: false`).
    var grid = true
    var charts: [SheetChartModel] = []
    /// Conditional formats (`cf`), in order: the first a cell meets gives its look.
    var rules: [SheetRuleModel] = []
}

/// A cell as the server computed it: its text and kind (n, s, b, e), why it shows an error and
/// the cell the error began in, the colour of a [Red] pattern, and a conditional format's look.
struct SheetShown: Equatable {
    var t: String
    var k: String
    var why: String? = nil
    var src: String? = nil
    var c: String? = nil
    var x: SheetLook? = nil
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
            var tab = SheetTabModel(id: id, name: t["name"]?.string ?? "Sheet", rows: max(1, t["rows"]?.int ?? 100), cols: max(1, t["cols"]?.int ?? 26), widths: widths, cells: cells)
            readExtras(t, into: &tab)
            return tab
        }
    }

    static func computed(_ value: JSONValue) -> [String: [String: SheetShown]] {
        var out: [String: [String: SheetShown]] = [:]
        for (tabId, cells) in value.object ?? [:] {
            var row: [String: SheetShown] = [:]
            for (key, v) in cells.object ?? [:] {
                row[key] = SheetShown(t: v["t"]?.string ?? "", k: v["k"]?.string ?? "s", why: v["why"]?.string, src: v["src"]?.string, c: v["c"]?.string, x: SheetLook(v["x"]))
            }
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
