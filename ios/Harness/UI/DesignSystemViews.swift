import SwiftUI
import UniformTypeIdentifiers

// Design systems, as the Claude app's: named colours, type, spacing, components and assets that
// Slides, Design, Data and Docs follow. The routes are the harness's:
//   GET  api/artifacts/design-systems -> {systems: [{id, name, builtin, updatedAt, summary: {colors, fonts, radius}, components, assets, files}]}
//   GET  api/artifacts/design-systems/item ?id= -> {system, readme, tokens, components, assets, files}
//   GET  api/artifacts/design-systems/file ?id=&path=      GET api/artifacts/design-systems/export ?id=
//   POST api/artifacts/design-systems {action: create | import | delete | rename | ask, ...}
//   GET/POST api/artifacts/meta {id, designSystem}: the system an artifact follows.

/// One design system in the list.
struct DesignSystemSummary: Identifiable, Hashable {
    var id: String
    var name: String
    var builtin: Bool
    var updatedAt: Date?
    /// Its main colours, "#rrggbb".
    var colors: [String]
    var fonts: [String]
    var radius: Double?
    var components: Int
    var assets: Int
    var files: Int

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, !id.isEmpty else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Design system"
        builtin = v["builtin"]?.bool ?? id.hasPrefix("builtin-")
        updatedAt = Dates.parse(v["updatedAt"])
        let summary = v["summary"]
        colors = DesignSystems.colorList(summary?["colors"] ?? v["colors"])
        fonts = DesignSystems.fontList(summary?["fonts"] ?? v["fonts"])
        radius = (summary?["radius"] ?? v["radius"])?.double
        components = DesignSystems.count(v["components"])
        assets = DesignSystems.count(v["assets"])
        files = DesignSystems.count(v["files"])
    }

    var kindLabel: String { builtin ? "Built-in" : "Yours" }
}

/// A named value of a design system (a colour, a type style, a spacing step...).
struct DesignToken: Identifiable, Hashable {
    var name: String
    var value: String
    var usage: String
    /// Other fields as text (family, size, weight, lineHeight...).
    var extra: [String: String]
    var id: String { name + "|" + value }

    /// The first number in the value or in `key` of extra ("16px" -> 16).
    func number(_ key: String? = nil) -> Double? {
        let s = key.flatMap { extra[$0] } ?? value
        return DesignSystems.numbers(s).first
    }
}

struct DesignComponent: Identifiable, Hashable {
    var name: String
    var group: String
    var summary: String
    var readme: String
    var id: String { group + "/" + name }
}

struct DesignFile: Identifiable, Hashable {
    var path: String
    var type: String
    var bytes: Int
    var id: String { path }
    var name: String { (path as NSString).lastPathComponent }
    var isImage: Bool {
        if type.hasPrefix("image/") && type != "image/svg+xml" { return true }
        let ext = (path as NSString).pathExtension.lowercased()
        return ["png", "jpg", "jpeg", "gif", "webp", "heic"].contains(ext)
    }
}

struct DesignAssetGroup: Identifiable, Hashable {
    var group: String
    var files: [DesignFile]
    var id: String { group }
}

/// What GET api/artifacts/design-systems/item answers.
struct DesignSystemDetail {
    var system: DesignSystemSummary?
    var readme: String
    var tokens: JSONValue?
    var components: [DesignComponent]
    var assets: [DesignAssetGroup]
    var files: [DesignFile]

    init(_ v: JSONValue) {
        system = v["system"].flatMap(DesignSystemSummary.init)
        readme = v["readme"]?.string ?? ""
        tokens = v["tokens"]
        components = (v["components"]?.array ?? []).compactMap { c in
            guard let name = c["name"]?.string else { return nil }
            return DesignComponent(name: name, group: c["group"]?.string ?? "", summary: c["summary"]?.string ?? "",
                                   readme: c["readme"]?.string ?? "")
        }
        assets = (v["assets"]?.array ?? []).map { g in
            DesignAssetGroup(group: g["group"]?.string ?? "Assets", files: (g["files"]?.array ?? []).compactMap(DesignSystems.fileEntry))
        }
        files = (v["files"]?.array ?? []).compactMap(DesignSystems.fileEntry)
    }

    func tokenList(_ keys: [String]) -> [DesignToken] { DesignSystems.tokens(tokens, keys: keys) }
}

enum DesignSystems {
    // MARK: Parsing

    static func count(_ v: JSONValue?) -> Int {
        if let n = v?.int { return n }
        if let a = v?.array { return a.count }
        return 0
    }

    static func text(_ v: JSONValue?) -> String {
        guard let v else { return "" }
        switch v {
        case .string(let s): return s
        case .number(let d):
            if d == d.rounded() && abs(d) < 1e12 { return String(Int(d)) }
            return String(d)
        case .bool(let b): return b ? "true" : "false"
        default: return ""
        }
    }

    static func numbers(_ s: String) -> [Double] {
        var out: [Double] = []
        var current = ""
        for ch in s {
            if ch.isNumber || ch == "." || (ch == "-" && current.isEmpty) {
                current.append(ch)
            } else {
                if let d = Double(current) { out.append(d) }
                current = ""
            }
        }
        if let d = Double(current) { out.append(d) }
        return out
    }

    static func fileEntry(_ v: JSONValue) -> DesignFile? {
        guard let path = v["path"]?.string else { return nil }
        return DesignFile(path: path, type: v["type"]?.string ?? "", bytes: v["bytes"]?.int ?? 0)
    }

    static let colorOrder = ["primary", "secondary", "accent", "background", "text", "muted"]

    static func colorList(_ v: JSONValue?) -> [String] {
        if let a = v?.array {
            return a.compactMap { x in x.string ?? x["value"]?.string ?? x["hex"]?.string }
        }
        if let o = v?.object {
            let known = colorOrder.compactMap { o[$0]?.string }
            let rest = o.keys.filter { !colorOrder.contains($0) }.sorted().compactMap { o[$0]?.string }
            return known + rest
        }
        return []
    }

    static func fontList(_ v: JSONValue?) -> [String] {
        if let a = v?.array { return a.compactMap { x in x.string ?? x["family"]?.string ?? x["name"]?.string } }
        if let o = v?.object {
            var out: [String] = []
            for k in ["heading", "body"] { if let s = o[k]?.string, !out.contains(s) { out.append(s) } }
            for k in o.keys.sorted() where k != "heading" && k != "body" {
                if let s = o[k]?.string, !out.contains(s) { out.append(s) }
            }
            return out
        }
        return []
    }

    /// The tokens under the first of `keys` in `tokens`: an array of {name, value, usage} or a map of name to value.
    static func tokens(_ tokens: JSONValue?, keys: [String]) -> [DesignToken] {
        guard let tokens else { return [] }
        var match: JSONValue?
        for k in keys { if let v = tokens[k] { match = v; break } }
        guard let found = match else { return [] }
        if let a = found.array {
            return a.compactMap { token(name: nil, $0) }
        }
        if let o = found.object {
            return o.keys.sorted().compactMap { k in o[k].flatMap { token(name: k, $0) } }
        }
        return []
    }

    private static func token(name: String?, _ v: JSONValue) -> DesignToken? {
        if let o = v.object {
            let n = name ?? text(o["name"] ?? o["token"] ?? o["id"])
            let value = text(o["value"] ?? o["hex"] ?? o["size"] ?? o["css"] ?? o["family"])
            let usage = text(o["usage"] ?? o["description"] ?? o["use"] ?? o["notes"])
            var extra: [String: String] = [:]
            for (k, x) in o {
                let s = text(x)
                if !s.isEmpty { extra[k] = s }
            }
            if n.isEmpty && value.isEmpty { return nil }
            return DesignToken(name: n, value: value, usage: usage, extra: extra)
        }
        let s = text(v)
        if s.isEmpty && name == nil { return nil }
        return DesignToken(name: name ?? s, value: s, usage: "", extra: [:])
    }

    // MARK: Routes

    @MainActor static func list(_ rpc: RPCClient) async throws -> [DesignSystemSummary] {
        let v = try await rpc.http("GET", "api/artifacts/design-systems")
        return (v["systems"]?.array ?? []).compactMap(DesignSystemSummary.init)
    }

    @MainActor static func item(_ rpc: RPCClient, id: String) async throws -> DesignSystemDetail {
        DesignSystemDetail(try await rpc.http("GET", "api/artifacts/design-systems/item", query: ["id": id]))
    }

    /// The design system an artifact follows (nil: none).
    @MainActor static func of(_ rpc: RPCClient, artifactId: String) async throws -> String? {
        let v = try await rpc.http("GET", "api/artifacts/meta", query: ["id": artifactId])
        let id = v["meta"]?["designSystem"]?.string ?? v["designSystem"]?["id"]?.string ?? ""
        return id.isEmpty ? nil : id
    }

    @MainActor static func use(_ rpc: RPCClient, artifactId: String, systemId: String?) async throws {
        _ = try await rpc.http("POST", "api/artifacts/meta",
                               json: .object(["id": .string(artifactId), "designSystem": .string(systemId ?? "")]))
    }

    @MainActor @discardableResult
    static func act(_ rpc: RPCClient, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await rpc.http("POST", "api/artifacts/design-systems", json: .object(body), timeout: 120)
    }

    /// Makes a design system (blank, or a copy of `from`); its id when the harness answers one.
    @MainActor @discardableResult
    static func create(_ rpc: RPCClient, name: String, from: String? = nil) async throws -> String? {
        var body: [String: JSONValue] = ["action": "create", "name": .string(name)]
        if let from { body["from"] = .string(from) }
        let v = try await act(rpc, body)
        return v["system"]?["id"]?.string ?? v["id"]?.string
    }

    /// A .zip of a design system's folder.
    @MainActor static func importZip(_ rpc: RPCClient, url: URL) async throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        guard data.count <= 40 * 1024 * 1024 else { throw HarnessError.badResponse("\(url.lastPathComponent) is over 40 MB.") }
        try await act(rpc, ["action": "import", "filename": .string(url.lastPathComponent), "base64": .string(data.base64EncodedString())])
    }

    @MainActor static func export(_ rpc: RPCClient, system: DesignSystemSummary) async throws -> URL {
        let safe = system.name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        return try await rpc.download("api/artifacts/design-systems/export", query: ["id": system.id],
                                      filename: (safe.isEmpty ? "design-system" : safe) + ".zip",
                                      folder: "design-system-\(system.id)", htmlIsSignIn: false)
    }

    /// One file of a design system, in a temporary folder.
    @MainActor static func file(_ rpc: RPCClient, id: String, path: String) async throws -> URL {
        let name = (path as NSString).lastPathComponent
        let folder = "design-system-\(id)/" + (path as NSString).deletingLastPathComponent.replacingOccurrences(of: "/", with: "_")
        return try await rpc.download("api/artifacts/design-systems/file", query: ["id": id, "path": path],
                                      filename: name.isEmpty ? "file" : name, folder: folder, htmlIsSignIn: false)
    }
}

// MARK: Picker

/// The "Design system: <name>" capsule of an artifact: None, the built-in ones, yours, Create new, Manage.
struct DesignSystemPicker: View {
    var artifactId: String

    @Environment(HarnessStore.self) private var store
    @State private var systems: [DesignSystemSummary] = []
    @State private var current: String?
    @State private var managing = false
    @State private var creating = false
    @State private var busy = false

    private var currentName: String {
        guard let current else { return "None" }
        return systems.first { $0.id == current }?.name ?? "None"
    }

    var body: some View {
        Menu {
            Button { Task { await select(nil) } } label: {
                if current == nil { Label("None", systemImage: "checkmark") } else { Text("None") }
            }
            let builtins = systems.filter { $0.builtin }
            if !builtins.isEmpty {
                Section("Built-in") {
                    ForEach(builtins) { s in row(s) }
                }
            }
            let mine = systems.filter { !$0.builtin }
            if !mine.isEmpty {
                Section("Yours") {
                    ForEach(mine) { s in row(s) }
                }
            }
            Divider()
            Button("Create new", systemImage: "plus") { creating = true }
            Button("Manage", systemImage: "slider.horizontal.3") { managing = true }
        } label: {
            HStack(spacing: 6) {
                if busy {
                    ProgressView().controlSize(.mini)
                } else {
                    Image(systemName: "paintpalette").font(.system(size: 12, weight: .medium))
                }
                Text("Design system: \(currentName)").font(Typo.footnoteStrong).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Theme.tertiary)
            }
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, Space.m).padding(.vertical, 6)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
        }
        .menuIndicator(.hidden)
        .fixedSize()
        .accessibilityIdentifier("artifact.designSystem")
        .task(id: artifactId) { await load() }
        .sheet(isPresented: $managing, onDismiss: { Task { await load() } }) {
            DesignSystemsListView()
                #if os(macOS)
                .frame(minWidth: 760, minHeight: 560)
                #endif
        }
        .sheet(isPresented: $creating) {
            DesignSystemCreateSheet { id in
                Task {
                    await load()
                    if let id { await select(id) }
                }
            }
            #if os(macOS)
            .frame(minWidth: 440, minHeight: 320)
            #endif
        }
    }

    @ViewBuilder private func row(_ s: DesignSystemSummary) -> some View {
        Button { Task { await select(s.id) } } label: {
            if current == s.id { Label(s.name, systemImage: "checkmark") } else { Text(s.name) }
        }
    }

    private func load() async {
        if let list = try? await DesignSystems.list(store.rpc) { systems = list }
        if let id = try? await DesignSystems.of(store.rpc, artifactId: artifactId) { current = id } else { current = nil }
    }

    private func select(_ id: String?) async {
        busy = true
        defer { busy = false }
        do {
            try await DesignSystems.use(store.rpc, artifactId: artifactId, systemId: id)
            current = id
        } catch { store.report(error) }
    }
}

/// A new design system: a name and, optionally, what it should look like (the agent builds it).
struct DesignSystemCreateSheet: View {
    /// The new system's id (nil when the harness did not answer one).
    var done: (String?) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var describe = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                        .accessibilityIdentifier("designSystem.create.name")
                }
                Section {
                    TextField("Colours, type, mood, a brand to follow...", text: $describe, axis: .vertical)
                        .lineLimit(3...8)
                } header: {
                    Text("Describe it (optional)")
                } footer: {
                    Text("The agent fills in its colours, type and components from your description.")
                }
                if let error {
                    Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
            }
            .navigationTitle("New design system")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Create") { Task { await create() } }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
        }
    }

    private func create() async {
        busy = true
        error = nil
        do {
            let id = try await DesignSystems.create(store.rpc, name: name.trimmingCharacters(in: .whitespaces))
            let text = describe.trimmingCharacters(in: .whitespacesAndNewlines)
            if let id, !text.isEmpty {
                try await DesignSystems.act(store.rpc, ["action": "ask", "id": .string(id), "text": .string(text)])
            }
            busy = false
            done(id)
            dismiss()
        } catch {
            busy = false
            self.error = error.localizedDescription
        }
    }
}

// MARK: List

/// A file the person exports (share sheet on the iPhone and iPad, Share or Show in Finder on the Mac).
private struct DesignExport: Identifiable {
    var url: URL
    var id: String { url.path }
}

/// The design systems, as Claude's settings list: New design system (Blank, Duplicate a built-in,
/// Import a .zip), search, and each row's Rename, Duplicate, Export and Delete.
struct DesignSystemsListView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var systems: [DesignSystemSummary] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var query = ""
    @State private var importing = false
    @State private var busy = false
    @State private var renaming: DesignSystemSummary?
    @State private var newName = ""
    @State private var deleting: DesignSystemSummary?
    @State private var exported: DesignExport?

    private var shown: [DesignSystemSummary] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return systems }
        return systems.filter { $0.name.lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("A design system keeps the colours, type, spacing, components and assets that your slides, designs, dashboards and docs follow. Pick one for each artifact.")
                        .font(Typo.callout)
                        .foregroundStyle(Theme.secondary)
                }
                if let error {
                    Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) }
                }
                Section {
                    ForEach(shown) { s in
                        NavigationLink(value: s) { row(s) }
                            .contextMenu { menu(s) }
                            .accessibilityIdentifier("designSystem.row.\(s.id)")
                    }
                }
            }
            .overlay {
                if !loaded {
                    ProgressView()
                } else if shown.isEmpty {
                    ContentUnavailableView(systems.isEmpty ? "No design systems" : "Nothing found", systemImage: "paintpalette",
                                           description: Text(systems.isEmpty ? "Make one with New design system." : "No design system has this name."))
                }
            }
            .searchable(text: $query, prompt: "Search design systems")
            .navigationTitle("Design systems")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .navigationDestination(for: DesignSystemSummary.self) { s in
                DesignSystemDetailView(system: s)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { newMenu }
            }
            .refreshable { await load() }
        }
        .task { await load() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.zip], allowsMultipleSelection: false) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            Task { await run { try await DesignSystems.importZip(store.rpc, url: url) } }
        }
        .alert("Rename design system", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) { renaming = nil }
            Button("Rename") {
                if let s = renaming {
                    let name = newName.trimmingCharacters(in: .whitespaces)
                    Task { await run { try await DesignSystems.act(store.rpc, ["action": "rename", "id": .string(s.id), "name": .string(name)]) } }
                }
                renaming = nil
            }
        }
        .confirmationDialog("Delete \(deleting?.name ?? "this design system")?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                if let s = deleting {
                    Task { await run { try await DesignSystems.act(store.rpc, ["action": "delete", "id": .string(s.id)]) } }
                }
                deleting = nil
            }
        } message: {
            Text("Artifacts that follow it go back to no design system.")
        }
        .sheet(item: $exported) { f in
            ShareSheet(items: [f.url])
                #if os(iOS)
                .presentationDetents([.medium, .large])
                #endif
        }
    }

    private var newMenu: some View {
        Menu {
            Button("Blank", systemImage: "doc") {
                Task { await run { try await DesignSystems.create(store.rpc, name: "New design system") } }
            }
            Menu("Duplicate a built-in") {
                ForEach(systems.filter { $0.builtin }) { s in
                    Button(s.name) { duplicate(s) }
                }
            }
            Button("Import a .zip", systemImage: "square.and.arrow.down") { importing = true }
        } label: {
            if busy { ProgressView() } else { Label("New design system", systemImage: "plus") }
        }
        .accessibilityIdentifier("designSystems.new")
    }

    private func row(_ s: DesignSystemSummary) -> some View {
        HStack(spacing: Space.m) {
            DesignSwatchStrip(colors: s.colors)
            VStack(alignment: .leading, spacing: 2) {
                Text(s.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                Text([s.kindLabel, s.updatedAt.map { "Updated " + Ago.text($0) } ?? ""].filter { !$0.isEmpty }.joined(separator: " \u{00b7} "))
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 2)
    }

    @ViewBuilder private func menu(_ s: DesignSystemSummary) -> some View {
        if !s.builtin {
            Button("Rename", systemImage: "pencil") { newName = s.name; renaming = s }
        }
        Button("Duplicate", systemImage: "plus.square.on.square") { duplicate(s) }
        Button("Export", systemImage: "square.and.arrow.up") { Task { await export(s) } }
        if !s.builtin {
            Button("Delete", systemImage: "trash", role: .destructive) { deleting = s }
        }
    }

    private func duplicate(_ s: DesignSystemSummary) {
        Task { await run { try await DesignSystems.create(store.rpc, name: s.name + " copy", from: s.id) } }
    }

    private func export(_ s: DesignSystemSummary) async {
        busy = true
        defer { busy = false }
        do { exported = DesignExport(url: try await DesignSystems.export(store.rpc, system: s)) }
        catch { self.error = error.localizedDescription }
    }

    private func run(_ work: () async throws -> Void) async {
        busy = true
        error = nil
        do { try await work() } catch { self.error = error.localizedDescription }
        busy = false
        await load()
    }

    private func load() async {
        do {
            systems = try await DesignSystems.list(store.rpc)
            error = nil
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            error = "Update the harness to get design systems."
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }
}

/// A design system's colours as small overlapping dots.
struct DesignSwatchStrip: View {
    var colors: [String]

    var body: some View {
        HStack(spacing: -6) {
            ForEach(Array(colors.prefix(5).enumerated()), id: \.offset) { item in
                Circle()
                    .fill(Color(hex: item.element) ?? Theme.sunken)
                    .frame(width: 20, height: 20)
                    .overlay(Circle().stroke(Theme.bg, lineWidth: 2))
            }
            if colors.isEmpty {
                Circle().fill(Theme.sunken).frame(width: 20, height: 20)
            }
        }
        .frame(minWidth: 52, alignment: .leading)
        .accessibilityHidden(true)
    }
}

// MARK: Detail

/// One design system: Overview, Colors, Typography, Spacing, Corner radius, Shadows, Size, Border,
/// Components, Assets and Files; a list of sections on the left (on the iPhone, a list to open).
struct DesignSystemDetailView: View {
    var system: DesignSystemSummary

    @Environment(HarnessStore.self) private var store
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif
    @State private var detail: DesignSystemDetail?
    @State private var error: String?
    @State private var selected: DesignSection? = .overview

    private var wide: Bool {
        #if os(macOS)
        return true
        #else
        return sizeClass == .regular
        #endif
    }

    var body: some View {
        Group {
            if let detail {
                if wide {
                    HStack(spacing: 0) {
                        List(DesignSection.allCases, selection: $selected) { s in
                            Label(s.rawValue, systemImage: s.symbol).tag(s)
                        }
                        .listStyle(.sidebar)
                        .frame(width: 220)
                        Divider()
                        ScrollView {
                            DesignSectionView(section: selected ?? .overview, system: system, detail: detail)
                                .padding(Space.xl)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                } else {
                    List(DesignSection.allCases) { s in
                        NavigationLink {
                            ScrollView {
                                DesignSectionView(section: s, system: system, detail: detail)
                                    .padding(Space.l)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .navigationTitle(s.rawValue)
                        } label: {
                            Label(s.rawValue, systemImage: s.symbol)
                        }
                    }
                }
            } else if let error {
                ContentUnavailableView("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(system.name)
        .task(id: system.id) { await load() }
    }

    private func load() async {
        do { detail = try await DesignSystems.item(store.rpc, id: system.id) }
        catch { self.error = error.localizedDescription }
    }
}

/// The sections of a design system's page.
enum DesignSection: String, CaseIterable, Identifiable, Hashable {
    case overview = "Overview", colors = "Colors", typography = "Typography", spacing = "Spacing"
    case radius = "Corner radius", shadows = "Shadows", size = "Size", border = "Border"
    case components = "Components", assets = "Assets", files = "Files"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .overview: return "doc.text"
        case .colors: return "paintpalette"
        case .typography: return "textformat"
        case .spacing: return "arrow.left.and.right"
        case .radius: return "square.on.circle"
        case .shadows: return "shadow"
        case .size: return "square.resize"
        case .border: return "square.dashed"
        case .components: return "square.grid.2x2"
        case .assets: return "photo.on.rectangle"
        case .files: return "folder"
        }
    }
}

/// The content of one section of a design system.
private struct DesignSectionView: View {
    var section: DesignSection
    var system: DesignSystemSummary
    var detail: DesignSystemDetail

    var body: some View {
        VStack(alignment: .leading, spacing: Space.l) {
            Text(section.rawValue).font(Typo.large).foregroundStyle(Theme.ink)
            switch section {
            case .overview: overview
            case .colors: colors
            case .typography: typography
            case .spacing: spacing
            case .radius: radius
            case .shadows: shadows
            case .size: sizes
            case .border: borders
            case .components: components
            case .assets: DesignAssetsView(systemId: system.id, groups: detail.assets)
            case .files: DesignFilesView(systemId: system.id, files: detail.files)
            }
        }
    }

    private func empty(_ what: String) -> some View {
        Text("This design system has no \(what).").font(Typo.callout).foregroundStyle(Theme.tertiary)
    }

    @ViewBuilder private var overview: some View {
        HStack(spacing: Space.m) {
            DesignSwatchStrip(colors: system.colors)
            Text([system.kindLabel,
                  system.fonts.isEmpty ? "" : system.fonts.joined(separator: ", "),
                  system.components > 0 ? "\(system.components) components" : ""].filter { !$0.isEmpty }.joined(separator: " \u{00b7} "))
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
        }
        if detail.readme.isEmpty {
            empty("README")
        } else {
            MarkdownView(text: detail.readme)
        }
    }

    @ViewBuilder private var colors: some View {
        let list = detail.tokenList(["colors", "color", "colours"])
        if list.isEmpty {
            empty("colours")
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Space.m)], alignment: .leading, spacing: Space.m) {
                ForEach(list) { t in
                    VStack(alignment: .leading, spacing: 4) {
                        RoundedRectangle(cornerRadius: Radius.sm)
                            .fill(Color(hex: t.value) ?? Theme.sunken)
                            .frame(height: 64)
                            .overlay(RoundedRectangle(cornerRadius: Radius.sm).stroke(Theme.hairline, lineWidth: 1))
                        Text(t.name).font(Typo.calloutStrong).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(t.value).font(Typo.caption.monospaced()).foregroundStyle(Theme.secondary).textSelection(.enabled)
                        if !t.usage.isEmpty {
                            Text(t.usage).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(3)
                        }
                    }
                }
            }
        }
    }

    private static func weight(_ s: String?) -> Font.Weight {
        let w = s.map { $0.lowercased() } ?? ""
        if let n = Double(w) {
            switch n {
            case ..<250: return .light
            case ..<450: return .regular
            case ..<550: return .medium
            case ..<650: return .semibold
            case ..<750: return .bold
            default: return .heavy
            }
        }
        if w.contains("bold") { return w.contains("semi") ? .semibold : .bold }
        if w.contains("medium") { return .medium }
        if w.contains("light") { return .light }
        return .regular
    }

    @ViewBuilder private var typography: some View {
        let list = detail.tokenList(["typography", "type", "fonts", "text"])
        if list.isEmpty {
            empty("type styles")
        } else {
            ForEach(list) { t in
                let size = CGFloat(min(max(t.number("size") ?? t.number("fontSize") ?? 16, 8), 72))
                let family = t.extra["family"] ?? t.extra["fontFamily"] ?? ""
                let first = family.split(separator: ",").first.map { String($0).trimmingCharacters(in: CharacterSet(charactersIn: " '\"")) } ?? ""
                let font: Font = first.isEmpty ? .system(size: size, weight: Self.weight(t.extra["weight"] ?? t.extra["fontWeight"]))
                    : .custom(first, size: size).weight(Self.weight(t.extra["weight"] ?? t.extra["fontWeight"]))
                VStack(alignment: .leading, spacing: 4) {
                    Text(t.name.isEmpty ? "The quick brown fox" : t.name)
                        .font(font)
                        .foregroundStyle(Theme.ink)
                        .lineLimit(2)
                    Text([family, t.extra["size"] ?? t.extra["fontSize"] ?? "", t.extra["weight"] ?? t.extra["fontWeight"] ?? "",
                          t.extra["lineHeight"] ?? "", t.usage].filter { !$0.isEmpty }.joined(separator: " \u{00b7} "))
                        .font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
                Divider()
            }
        }
    }

    @ViewBuilder private var spacing: some View {
        let list = detail.tokenList(["spacing", "space", "spaces"])
        if list.isEmpty { empty("spacing steps") } else {
            ForEach(list) { t in
                HStack(spacing: Space.m) {
                    Text(t.name).font(Typo.calloutStrong).frame(width: 110, alignment: .leading).lineLimit(1)
                    Rectangle().fill(Theme.brand.opacity(0.5))
                        .frame(width: CGFloat(min(max(t.number() ?? 4, 1), 320)), height: 14)
                    Text(t.value).font(Typo.caption.monospaced()).foregroundStyle(Theme.secondary)
                    Spacer(minLength: 0)
                }
            }
        }
    }

    @ViewBuilder private var radius: some View {
        let list = detail.tokenList(["radius", "radii", "cornerRadius", "corners"])
        if list.isEmpty {
            if let r = system.radius {
                tokenTile(DesignToken(name: "Radius", value: "\(Int(r))px", usage: "", extra: [:])) { t in
                    RoundedRectangle(cornerRadius: CGFloat(min(t.number() ?? 0, 40))).stroke(Theme.ink, lineWidth: 1.5).frame(width: 72, height: 72)
                }
            } else { empty("corner radius") }
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: Space.m)], alignment: .leading, spacing: Space.m) {
                ForEach(list) { t in
                    tokenTile(t) { t in
                        RoundedRectangle(cornerRadius: CGFloat(min(t.number() ?? 0, 40))).stroke(Theme.ink, lineWidth: 1.5).frame(width: 72, height: 72)
                    }
                }
            }
        }
    }

    @ViewBuilder private var shadows: some View {
        let list = detail.tokenList(["shadows", "shadow", "elevation"])
        if list.isEmpty { empty("shadows") } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: Space.l)], alignment: .leading, spacing: Space.l) {
                ForEach(list) { t in
                    tokenTile(t) { t in
                        let n = DesignSystems.numbers(t.value)
                        let y = CGFloat(n.count > 1 ? n[1] : 2)
                        let blur = CGFloat(n.count > 2 ? n[2] : 6)
                        RoundedRectangle(cornerRadius: 10).fill(Theme.surface)
                            .frame(width: 96, height: 64)
                            .shadow(color: .black.opacity(0.18), radius: min(blur / 2, 24), x: 0, y: min(y, 24))
                            .padding(10)
                    }
                }
            }
        }
    }

    @ViewBuilder private var sizes: some View {
        let list = detail.tokenList(["size", "sizes", "sizing"])
        if list.isEmpty { empty("sizes") } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: Space.m)], alignment: .leading, spacing: Space.m) {
                ForEach(list) { t in
                    tokenTile(t) { t in
                        let s = CGFloat(min(max(t.number() ?? 16, 4), 96))
                        RoundedRectangle(cornerRadius: 4).fill(Theme.brand.opacity(0.35)).frame(width: s, height: s)
                    }
                }
            }
        }
    }

    @ViewBuilder private var borders: some View {
        let list = detail.tokenList(["border", "borders", "borderWidth"])
        if list.isEmpty { empty("borders") } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: Space.m)], alignment: .leading, spacing: Space.m) {
                ForEach(list) { t in
                    tokenTile(t) { t in
                        let w = CGFloat(min(max(t.number() ?? 1, 0.5), 8))
                        RoundedRectangle(cornerRadius: 6).stroke(Color(hex: t.extra["color"]) ?? Theme.ink, lineWidth: w).frame(width: 72, height: 48)
                    }
                }
            }
        }
    }

    private func tokenTile<Preview: View>(_ t: DesignToken, @ViewBuilder preview: (DesignToken) -> Preview) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            preview(t).frame(height: 96)
            Text(t.name).font(Typo.calloutStrong).foregroundStyle(Theme.ink).lineLimit(1)
            Text(t.value).font(Typo.caption.monospaced()).foregroundStyle(Theme.secondary).lineLimit(2)
            if !t.usage.isEmpty { Text(t.usage).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(3) }
        }
    }

    @ViewBuilder private var components: some View {
        if detail.components.isEmpty { empty("components") } else {
            ForEach(detail.components) { c in
                VStack(alignment: .leading, spacing: Space.s) {
                    HStack(spacing: Space.s) {
                        Text(c.name).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                        if !c.group.isEmpty {
                            Text(c.group).font(Typo.caption).foregroundStyle(Theme.tertiary)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Theme.sunken, in: Capsule())
                        }
                    }
                    if !c.summary.isEmpty { Text(c.summary).font(Typo.callout).foregroundStyle(Theme.secondary) }
                    DesignComponentPreview(systemId: system.id, component: c, files: detail.files)
                }
                .padding(Space.m)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md))
                .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Theme.hairline, lineWidth: 1))
            }
        }
    }
}

/// A component's preview.html in a small sandboxed page (no base URL, a private data store), as
/// ArtifactViewer shows pages; nothing when the component has none.
private struct DesignComponentPreview: View {
    var systemId: String
    var component: DesignComponent
    var files: [DesignFile]

    @Environment(HarnessStore.self) private var store
    @State private var html: String?
    @State private var missing = false

    private var path: String {
        let name = component.name.lowercased()
        if let f = files.first(where: { f in
            let p = f.path.lowercased()
            return p.hasSuffix("preview.html") && p.contains("/" + name + "/")
        }) { return f.path }
        let group = component.group.isEmpty ? "" : component.group + "/"
        return "components/" + group + component.name + "/preview.html"
    }

    var body: some View {
        Group {
            if let html {
                ArtifactWebView(html: html, connectors: nil)
                    .frame(height: 160)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.sm))
                    .overlay(RoundedRectangle(cornerRadius: Radius.sm).stroke(Theme.hairline, lineWidth: 1))
            } else if !missing {
                ProgressView().frame(maxWidth: .infinity, minHeight: 60)
            }
        }
        .task(id: component.id) {
            do {
                let url = try await DesignSystems.file(store.rpc, id: systemId, path: path)
                let text = try String(contentsOf: url, encoding: .utf8)
                if text.isEmpty { missing = true } else { html = text }
            } catch {
                missing = true
            }
        }
    }
}

/// The assets, by group, with thumbnails of the images.
private struct DesignAssetsView: View {
    var systemId: String
    var groups: [DesignAssetGroup]

    var body: some View {
        if groups.allSatisfy({ $0.files.isEmpty }) {
            Text("This design system has no assets.").font(Typo.callout).foregroundStyle(Theme.tertiary)
        } else {
            VStack(alignment: .leading, spacing: Space.l) {
                ForEach(groups) { g in
                    if !g.files.isEmpty {
                        Text(g.group).font(Typo.calloutStrong).foregroundStyle(Theme.secondary)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 110), spacing: Space.m)], alignment: .leading, spacing: Space.m) {
                            ForEach(g.files) { f in DesignAssetTile(systemId: systemId, file: f) }
                        }
                    }
                }
            }
        }
    }
}

private struct DesignAssetTile: View {
    var systemId: String
    var file: DesignFile

    @Environment(HarnessStore.self) private var store
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ZStack {
                RoundedRectangle(cornerRadius: Radius.sm).fill(Theme.sunken)
                if let image {
                    Image(uiImage: image).resizable().scaledToFit().padding(6)
                } else {
                    Image(systemName: file.isImage ? "photo" : "doc").foregroundStyle(Theme.tertiary)
                }
            }
            .frame(height: 90)
            Text(file.name).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
        }
        .task(id: file.path) {
            guard file.isImage, image == nil else { return }
            if let url = try? await DesignSystems.file(store.rpc, id: systemId, path: file.path) {
                image = UIImage(contentsOfFile: url.path)
            }
        }
    }
}

/// The system's files; one opens with a text preview.
private struct DesignFilesView: View {
    var systemId: String
    var files: [DesignFile]

    @State private var open: DesignFile?

    var body: some View {
        if files.isEmpty {
            Text("This design system has no files.").font(Typo.callout).foregroundStyle(Theme.tertiary)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(files) { f in
                    Button { open = f } label: {
                        HStack(spacing: Space.m) {
                            Image(systemName: f.isImage ? "photo" : "doc.text").foregroundStyle(Theme.tertiary).frame(width: 20)
                            Text(f.path).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(ByteCountFormatter.string(fromByteCount: Int64(f.bytes), countStyle: .file))
                                .font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                        .padding(.vertical, Space.s)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    Divider()
                }
            }
            .sheet(item: $open) { f in
                DesignFilePreview(systemId: systemId, file: f)
                    #if os(macOS)
                    .frame(minWidth: 620, minHeight: 480)
                    #endif
            }
        }
    }
}

private struct DesignFilePreview: View {
    var systemId: String
    var file: DesignFile

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text: String?
    @State private var image: UIImage?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                if let image {
                    Image(uiImage: image).resizable().scaledToFit().padding(Space.l)
                } else if let text {
                    ScrollView([.vertical, .horizontal]) {
                        Text(text)
                            .font(.system(size: 12.5, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(Space.l)
                    }
                } else if let error {
                    ContentUnavailableView("Could not open it", systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .navigationTitle(file.name)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task(id: file.path) { await load() }
    }

    private func load() async {
        do {
            let url = try await DesignSystems.file(store.rpc, id: systemId, path: file.path)
            if file.isImage, let img = UIImage(contentsOfFile: url.path) {
                image = img
                return
            }
            let data = try Data(contentsOf: url)
            let head = data.prefix(400_000)
            if let s = String(data: head, encoding: .utf8) {
                text = data.count > head.count ? s + "\n\n(Only the start of the file is shown.)" : s
            } else {
                error = "This file is not text."
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
