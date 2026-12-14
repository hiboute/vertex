import SwiftUI

// The Sheets editor's panels that Artifacts 1.1.0 added on the web (kinds/sheet.client.js): charts
// on the grid, "How is this computed?", conditional formatting, the filter by a column's values,
// the walkthrough's card, the strips under the formula bar (an error and its two ways on, function
// help while a formula is typed) and the downloaded file.

/// Where a chart's picture comes from: the artifact, the stamp it was drawn at (a new stamp draws it
/// again), and the version on show when it is an earlier one.
struct SheetChartSource: Equatable {
    var artifactId: String
    var stamp: String
    var version: Int?
    var canEdit: Bool
}

enum SheetChartAction {
    case delete
    /// Its top-left corner to the active cell.
    case moveToSelection
}

/// A chart on the grid: the server's SVG (`GET api/artifacts/sheet/chart`) in a web view, as the
/// web's image, with a menu to move it to the active cell or delete it.
struct SheetChartCard: View {
    var chart: SheetChartModel
    var tabId: String
    var source: SheetChartSource
    var act: (SheetChartAction) -> Void

    @Environment(HarnessStore.self) private var store
    @State private var svg: String?
    @State private var failed = false

    private var key: String { "\(source.stamp)|\(source.version ?? 0)|\(chart.id)|\(chart.type)|\(chart.range)|\(chart.title)|\(Int(chart.w))x\(Int(chart.h))" }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Group {
                if let svg {
                    ArtifactWebView(html: Self.page(svg), connectors: nil)
                        .id(svg.hashValue)
                        .allowsHitTesting(false)
                } else if failed {
                    VStack(spacing: 6) {
                        Image(systemName: "chart.bar.xaxis").font(.system(size: 22)).foregroundStyle(Color(hex: 0x8a8f98))
                        Text(chart.label).font(.system(size: 12)).foregroundStyle(Color(hex: 0x555555)).lineLimit(2)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(Color.white)
            if source.canEdit {
                Menu {
                    Button("Move to the selected cell", systemImage: "arrow.up.and.down.and.arrow.left.and.right") { act(.moveToSelection) }
                    Button("Delete chart", systemImage: "trash", role: .destructive) { act(.delete) }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color(hex: 0x1f1f1f))
                        .frame(width: 26, height: 24)
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 6))
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(hex: 0xd8d6cf), lineWidth: 1))
                }
                .menuStyle(.button)
                .buttonStyle(.plain)
                .menuIndicator(.hidden)
                .fixedSize()
                .padding(5)
                .accessibilityLabel("Chart options")
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(hex: 0x808080).opacity(0.3), lineWidth: 1))
        .shadow(color: .black.opacity(0.08), radius: 5, y: 2)
        .task(id: key) { await load() }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(chart.label)
        .accessibilityIdentifier("sheet.chart")
    }

    /// The SVG on a white page, scaled to the card (charts are drawn on white in both themes, as on the web).
    static func page(_ svg: String) -> String {
        "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>html,body{margin:0;padding:0;background:#fff;overflow:hidden;height:100%}svg{display:block;width:100%;height:100%}</style></head><body>" + svg + "</body></html>"
    }

    @MainActor private func load() async {
        var query = ["id": source.artifactId, "tab": tabId, "chart": chart.id]
        if let v = source.version { query["version"] = String(v) }
        do {
            let url = try await store.rpc.download("api/artifacts/sheet/chart", query: query, filename: "chart-\(chart.id).svg",
                                                    folder: "sheet-\(source.artifactId)", htmlIsSignIn: false)
            let text = try String(contentsOf: url, encoding: .utf8)
            guard text.contains("<svg") else { failed = true; return }
            svg = text
            failed = false
        } catch {
            if svg == nil { failed = true }
        }
    }
}

// MARK: - How is this computed?

struct SheetExplainTarget: Identifiable, Equatable {
    var tab: String
    var cell: String
    var id: String { tab + "!" + cell }
}

/// "How is this computed?": the cell's formula, the cells and ranges it reads with their labels and
/// values (a reference that is itself a formula opens its own explanation), the functions it uses,
/// and its error with why it shows (`GET api/artifacts/sheet/explain`).
struct SheetExplainView: View {
    var artifactId: String
    var start: SheetExplainTarget
    var version: Int?
    var tabName: (String) -> String
    /// Selects a cell or range of a tab (by id) on the grid.
    var go: (String, String) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var target: SheetExplainTarget?
    @State private var data: SheetExplain?
    @State private var error: String?

    private static let refColors: [UInt32] = [0x2a62d1, 0xd35400, 0x1e8449, 0x7d3c98, 0xc2417a, 0x16a085, 0xb7950b, 0xc0392b]

    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Text(error).font(.system(size: 13)).foregroundStyle(Theme.danger)
                } else if let data {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(data.cell + (data.label.isEmpty ? "" : "  " + data.label))
                                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                                .foregroundStyle(Color(hex: 0x1e8449))
                            Text(data.shown.isEmpty ? "(empty)" : data.shown).font(.system(size: 20, weight: .semibold))
                            switch data.kind {
                            case "input":
                                Text("Typed in: an input, not computed. Change it and the cells that use it follow.").font(.system(size: 13)).foregroundStyle(Theme.secondary)
                            case "empty":
                                Text("This cell is empty.").font(.system(size: 13)).foregroundStyle(Theme.secondary)
                            default:
                                Text(data.raw).font(.system(size: 12.5, design: .monospaced))
                                    .padding(.horizontal, 6).padding(.vertical, 4)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(Theme.sunken, in: RoundedRectangle(cornerRadius: 6))
                                    .textSelection(.enabled)
                            }
                            if let code = data.errorCode {
                                HStack(alignment: .top, spacing: 8) {
                                    Text(code).font(.system(size: 12, weight: .bold, design: .monospaced)).foregroundStyle(Theme.danger)
                                    Text(data.errorWhy ?? "").font(.system(size: 13))
                                }
                                .padding(8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Theme.dangerTint, in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    if !data.refs.isEmpty {
                        Section("It reads") {
                            ForEach(data.refs) { x in
                                Button { open(x) } label: {
                                    HStack(spacing: 10) {
                                        RoundedRectangle(cornerRadius: 2).fill(Color(hex: Self.refColors[x.id % Self.refColors.count])).frame(width: 3)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(x.ref + (x.label.isEmpty ? "" : "  " + x.label)).font(.system(size: 13, weight: .semibold))
                                            Text(x.detail).font(.system(size: 12)).foregroundStyle(Theme.secondary).lineLimit(2)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                }
                                .buttonStyle(.plain)
                                .disabled(x.missing)
                            }
                        }
                    }
                    if !data.functions.isEmpty {
                        Section("Functions") {
                            ForEach(data.functions) { f in
                                (Text(f.name).bold() + Text(": " + f.help)).font(.system(size: 13))
                            }
                        }
                    }
                } else {
                    HStack { Spacer(); ProgressView(); Spacer() }
                }
            }
            .navigationTitle("How it is computed")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
        .task(id: (target ?? start).id) { await load() }
    }

    private func open(_ x: SheetExplainRef) {
        guard !x.missing, let tab = x.tab else { return }
        go(tab, x.range ?? x.cell ?? "")
        if let cell = x.cell, x.formula != nil {
            target = SheetExplainTarget(tab: tab, cell: cell)
        } else {
            dismiss()
        }
    }

    @MainActor private func load() async {
        let t = target ?? start
        data = nil
        error = nil
        var query = ["id": artifactId, "tab": t.tab, "cell": t.cell]
        if let version { query["version"] = String(version) }
        do {
            let v = try await store.rpc.http("GET", "api/artifacts/sheet/explain", query: query)
            if var d = SheetExplain(v) {
                if !d.tab.isEmpty && tabName(t.tab) != d.tab { d.cell = d.tab + "!" + d.cell }
                data = d
            } else {
                error = "This cell cannot be explained."
            }
        } catch { self.error = error.localizedDescription }
    }
}

// MARK: - Conditional formatting

/// The rules of a tab, each with Delete, and a form for a new one: the range, the test, its
/// value or formula, and the look (or the colours of a scale), as the web's dialog.
struct SheetRulesView: View {
    var rules: [SheetRuleModel]
    var range: String
    var add: (SheetRuleModel) -> Void
    var delete: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var newRange = ""
    @State private var type = "gt"
    @State private var value = ""
    @State private var value2 = ""
    @State private var formula = ""
    @State private var count = "3"
    @State private var look = 0
    @State private var scale = 0
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Form {
                if !rules.isEmpty {
                    Section("Rules on this tab") {
                        ForEach(rules) { r in
                            HStack(spacing: 8) {
                                RoundedRectangle(cornerRadius: 3).fill(SheetFormat.color(r.swatch) ?? Color(hex: 0xd9f2df)).frame(width: 14, height: 14)
                                    .overlay(RoundedRectangle(cornerRadius: 3).stroke(Theme.hairline, lineWidth: 0.5))
                                Text(r.summary).font(.system(size: 13)).lineLimit(2)
                                Spacer(minLength: 0)
                                Button("Delete", role: .destructive) { delete(r.id) }.buttonStyle(.borderless)
                            }
                        }
                    }
                }
                Section("New rule") {
                    TextField("Range, as B2:B20", text: $newRange)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.characters)
                        #endif
                    Picker("Format cells if", selection: $type) {
                        ForEach(SheetFormat.ruleTypes, id: \.0) { t in Text(t.1).tag(t.0) }
                    }
                    if SheetFormat.valueRules.contains(type) {
                        TextField("Value", text: $value)
                        if type == "between" || type == "not_between" { TextField("And", text: $value2) }
                    }
                    if type == "formula" {
                        TextField("Formula, as =$D2<$C2", text: $formula).autocorrectionDisabled()
                    }
                    if type == "top" || type == "bottom" {
                        TextField("How many", text: $count)
                            #if os(iOS)
                            .keyboardType(.numberPad)
                            #endif
                    }
                    if type == "scale" {
                        Picker("Colours", selection: $scale) {
                            ForEach(0..<SheetFormat.ruleScales.count, id: \.self) { k in Text(SheetFormat.ruleScales[k].1).tag(k) }
                        }
                    } else {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(0..<SheetFormat.ruleLooks.count, id: \.self) { k in
                                    let l = SheetFormat.ruleLooks[k]
                                    Button { look = k } label: {
                                        Text(l.2).font(.system(size: 12))
                                            .foregroundStyle(SheetFormat.color(l.1) ?? Theme.ink)
                                            .padding(.horizontal, 10).frame(height: 26)
                                            .background(SheetFormat.color(l.0) ?? Theme.sunken, in: RoundedRectangle(cornerRadius: 6))
                                            .overlay(RoundedRectangle(cornerRadius: 6).stroke(look == k ? Color(hex: 0x1e8449) : Theme.hairline, lineWidth: look == k ? 2 : 1))
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityAddTraits(look == k ? AccessibilityTraits.isSelected : AccessibilityTraits())
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                    if let problem {
                        Text(problem).font(.system(size: 12.5)).foregroundStyle(Theme.danger)
                    }
                    Button("Add rule") { addNow() }
                }
            }
            .navigationTitle("Conditional formatting")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
            .onAppear { if newRange.isEmpty { newRange = range } }
        }
    }

    private func addNow() {
        guard let box = SheetBox.parse(newRange.uppercased()) else { problem = "Give a range, as B2:B20."; return }
        var rule = SheetRuleModel(id: SheetFormat.newId("r"), range: SheetFormat.addr(box.c1, box.r1) + ":" + SheetFormat.addr(box.c2, box.r2), type: type)
        if SheetFormat.valueRules.contains(type) {
            let v = value.trimmingCharacters(in: .whitespaces)
            guard !v.isEmpty else { problem = "Give a value."; return }
            rule.value = v
            if type == "between" || type == "not_between" {
                let w = value2.trimmingCharacters(in: .whitespaces)
                guard !w.isEmpty else { problem = "Give the second value."; return }
                rule.value2 = w
            }
        }
        if type == "formula" {
            let f = formula.trimmingCharacters(in: .whitespaces)
            guard !f.isEmpty else { problem = "Give a formula, as =C2>D2."; return }
            rule.formula = f
        }
        if type == "top" || type == "bottom" { rule.count = max(1, min(1000, Int(count) ?? 3)) }
        if type == "scale" {
            rule.colors = SheetFormat.ruleScales[min(scale, SheetFormat.ruleScales.count - 1)].0
        } else {
            let l = SheetFormat.ruleLooks[min(look, SheetFormat.ruleLooks.count - 1)]
            rule.look = SheetLook(f: l.0, c: l.1)
        }
        add(rule)
        problem = nil
        value = ""; value2 = ""; formula = ""
    }
}

// MARK: - Filter

/// The values of a column under its header row, each with a tick: an unticked value's rows are
/// hidden for this person only.
struct SheetFilterView: View {
    var column: String
    var head: Int
    var values: [(String, Int)]
    var hide: Set<String>
    var apply: (Set<String>) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var hidden: Set<String> = []
    @State private var started = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(values, id: \.0) { item in
                        Toggle(isOn: Binding(get: { !hidden.contains(item.0) }, set: { on in
                            if on { hidden.remove(item.0) } else { hidden.insert(item.0) }
                        })) {
                            HStack {
                                Text(item.0.isEmpty ? "(empty)" : item.0).lineLimit(1)
                                Spacer()
                                Text("\(item.1)").font(.system(size: 12)).foregroundStyle(Theme.tertiary)
                            }
                        }
                    }
                } footer: {
                    Text("Rows under row \(head + 1). Only you see the filter.")
                }
            }
            .navigationTitle("Filter by column \(column)")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Clear") { apply([]); dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { apply(hidden); dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button("None") { hidden = Set(values.map(\.0)) } }
            }
            .onAppear { if !started { hidden = hide; started = true } }
        }
    }
}

// MARK: - Walkthrough

/// The agent's walkthrough on the sheet: a card per stop, its cells selected and lit.
struct SheetGuideCard: View {
    var stop: SheetGuideStop
    var index: Int
    var count: Int
    var place: String
    var step: (Int?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Step \(index + 1) of \(count) \u{00b7} \(place)")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Color(hex: 0x2a62d1))
            Text(stop.say).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                Spacer()
                Button("Close") { step(nil) }.buttonStyle(.bordered)
                if index > 0 { Button("Back") { step(index - 1) }.buttonStyle(.bordered) }
                if index < count - 1 {
                    Button("Next") { step(index + 1) }.buttonStyle(.borderedProminent)
                } else {
                    Button("Done") { step(nil) }.buttonStyle(.borderedProminent)
                }
            }
            .controlSize(.small)
        }
        .padding(12)
        .frame(maxWidth: 320, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(hex: 0x2a62d1).opacity(0.45), lineWidth: 1))
        .shadow(color: .black.opacity(0.16), radius: 12, y: 4)
        .accessibilityIdentifier("sheet.guide")
    }
}

// MARK: - Strips under the formula bar

/// An error in the active cell: its code, why it shows, and the ways on (go to the cell it began
/// in, how it is computed, ask Vertex to fix it).
struct SheetErrorStrip: View {
    var shown: SheetShown
    var canEdit: Bool
    var goToSource: (String) -> Void
    var explain: () -> Void
    var fix: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(shown.t).font(.system(size: 12, weight: .bold, design: .monospaced)).foregroundStyle(Theme.danger)
            Text(shown.why ?? "This formula does not give a value.").font(.system(size: 12.5)).lineLimit(3)
            Spacer(minLength: 4)
            if let src = shown.src {
                Button("Go to \(src)") { goToSource(src) }.buttonStyle(.bordered)
            }
            Button("How is this computed?", action: explain).buttonStyle(.bordered)
            if canEdit {
                Button("Ask Vertex to fix", action: fix).buttonStyle(.borderedProminent)
            }
        }
        .controlSize(.small)
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(Theme.dangerTint)
        .accessibilityIdentifier("sheet.error")
    }
}

/// While a formula is typed: the functions whose name starts with what is typed (a tap writes
/// one), or the help of the function the cursor is in.
struct SheetHintStrip: View {
    var hint: SheetFormulaHint
    var pick: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                if let f = hint.inside {
                    Text(f.name).font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                    Text(f.help).font(.system(size: 12)).foregroundStyle(Theme.secondary)
                } else {
                    ForEach(hint.matches) { f in
                        Button { pick(f.name) } label: {
                            Text(f.name).font(.system(size: 11.5, design: .monospaced))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .overlay(RoundedRectangle(cornerRadius: 4).stroke(Theme.hairline, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                    if let first = hint.matches.first {
                        Text(first.help).font(.system(size: 12)).foregroundStyle(Theme.secondary)
                    }
                }
            }
            .padding(.horizontal, 10).padding(.vertical, 5)
        }
        .background(Theme.sunken)
        .accessibilityIdentifier("sheet.hint")
    }
}

/// A downloaded workbook or tab, for the share sheet.
struct SheetExportFile: Identifiable {
    var url: URL
    var id: String { url.path }
}
