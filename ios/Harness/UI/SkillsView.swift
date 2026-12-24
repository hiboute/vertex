#if os(iOS)
import SwiftUI
import UniformTypeIdentifiers

/// Plugins > Skills on iPhone and iPad, as the web's tab (vertex-skills): your
/// skills with search, On/Off filter and switch, each skill's page (files,
/// versions, rename, duplicate, new version, delete), the other skills the
/// server sees, the marketplaces' skills to install or update, and adding a
/// skill (create, upload, add a marketplace).
struct SkillsView: View {
    @Environment(HarnessStore.self) private var store
    @State private var skills: [VertexSkills.Skill]?
    @State private var others: [VertexSkills.Other] = []
    @State private var offers: [VertexSkills.Offer]?
    @State private var query = ""
    @State private var filter = "all"
    @State private var browsing = false
    @State private var busy = false
    @State private var error: String?
    @State private var marketError: String?
    @State private var creating = false
    @State private var uploading = false
    @State private var marketsOpen = false
    @State private var installing: VertexSkills.Offer?

    var body: some View {
        PageList {
            Group {
                Section {
                    HStack(spacing: Space.s) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Theme.tertiary)
                        TextField("Search skills", text: $query).autocorrectionDisabled().font(Typo.body)
                            .accessibilityIdentifier("skills.search")
                    }
                    Picker("Show", selection: $browsing) {
                        Text("Your skills").tag(false)
                        Text("Marketplace").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("skills.mode")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if browsing { marketplace } else { yours }
            }
            .dsRows()
        }
        .dsGroupedList()
        .refreshable { await load(); await loadMarket(refresh: true) }
        .pageActions {
            Menu {
                Button("Create a skill", systemImage: "square.and.pencil") { creating = true }
                Button("Upload a skill", systemImage: "square.and.arrow.up") { uploading = true }
                Button("Skill marketplaces", systemImage: "building.columns") { marketsOpen = true }
            } label: {
                Image(systemName: "plus")
            }
            .accessibilityLabel("Add a skill").accessibilityIdentifier("skills.add")
        }
        .task { await load() }
        .task { await loadMarket() }
        .sheet(isPresented: $creating) { NewSkillSheet { name in await load(); _ = name } }
        .sheet(isPresented: $marketsOpen, onDismiss: { Task { await loadMarket(refresh: true) } }) { SkillMarketplacesSheet() }
        .fileImporter(isPresented: $uploading, allowedContentTypes: SkillUpload.types) { result in
            Task { await upload(result) }
        }
        .confirmationDialog(installing.map { $0.update ? "Update \($0.skill.title)?" : "Install \($0.skill.title)?" } ?? "",
                            isPresented: Binding(get: { installing != nil }, set: { if !$0 { installing = nil } }),
                            titleVisibility: .visible, presenting: installing) { offer in
            Button(offer.update ? "Update" : "Install") { Task { await install(offer) } }
            Button("Cancel", role: .cancel) {}
        } message: { offer in
            Text("From \(offer.marketName). A skill's instructions reach the agent: install only skills you trust.")
        }
    }

    @ViewBuilder private var yours: some View {
        Section {
            Picker("Filter", selection: $filter) {
                Text("All").tag("all")
                Text("On").tag("on")
                Text("Off").tag("off")
            }
            .pickerStyle(.segmented)
            if let skills {
                let matches = skills.filter { $0.matches(query, filter) }
                if matches.isEmpty {
                    Text(skills.isEmpty ? "No skills yet. Create one, upload one, or install one from a marketplace." : "No matching skills.")
                        .foregroundStyle(Theme.secondary)
                }
                ForEach(matches) { skill in
                    HStack(spacing: Space.m) {
                        NavigationLink {
                            SkillDetailView(name: skill.name) { await load(); await loadMarket() }
                        } label: { label(skill) }
                        Toggle(isOn: Binding(get: { skill.enabled }, set: { on in
                            Task { await post("enabled", ["name": .string(skill.name), "enabled": .bool(on)]) }
                        })) { EmptyView() }
                        .accessibilityLabel(skill.title).fixedSize().disabled(busy)
                        .accessibilityIdentifier("skills.enabled.\(skill.name)")
                    }
                }
            } else if error == nil {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        } header: {
            Text("Your skills")
        }
        let updates = (offers ?? []).filter { $0.update && $0.skill.matches(query, "all") }
        if !updates.isEmpty {
            Section("Updates from your marketplaces") { ForEach(updates) { offerRow($0) } }
        }
        let otherMatches = others.filter { "\($0.name) \($0.summary)".localizedCaseInsensitiveContains(query) || query.isEmpty }
        if !otherMatches.isEmpty {
            Section {
                ForEach(otherMatches) { o in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(o.name).font(Typo.bodyStrong)
                        if !o.summary.isEmpty { Text(o.summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
                        if !o.source.isEmpty { Text(o.source).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                    }
                }
            } header: {
                Text("Other available skills")
            } footer: {
                Text("Skills of the server and your projects. They are managed where they live.")
            }
        }
    }

    @ViewBuilder private var marketplace: some View {
        if let marketError { Section { Text(marketError).foregroundStyle(Theme.danger) } }
        if let offers {
            let matches = offers.filter { $0.skill.matches(query, "all") }
            let groups = Dictionary(grouping: matches, by: \.marketName)
            if matches.isEmpty {
                Section { Text(offers.isEmpty ? "Your marketplaces list no skills." : "No matching skills.").foregroundStyle(Theme.secondary) }
            }
            ForEach(groups.keys.sorted(), id: \.self) { market in
                Section(market) { ForEach(groups[market] ?? []) { offerRow($0) } }
            }
        } else if marketError == nil {
            Section { HStack { Spacer(); ProgressView(); Spacer() } }
        }
        Section {
            Button("Skill marketplaces", systemImage: "building.columns") { marketsOpen = true }
        }
    }

    private func label(_ skill: VertexSkills.Skill) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(skill.title).font(Typo.bodyStrong).lineLimit(2)
            if !skill.summary.isEmpty { Text(skill.summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
        }
    }

    private func offerRow(_ offer: VertexSkills.Offer) -> some View {
        HStack(spacing: Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text(offer.skill.title).font(Typo.bodyStrong).lineLimit(2)
                if !offer.skill.summary.isEmpty { Text(offer.skill.summary).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(3) }
                if let p = offer.skill.publisher { Text(p).font(Typo.caption).foregroundStyle(Theme.tertiary) }
            }
            Spacer(minLength: Space.s)
            if offer.installedAs != nil && !offer.update {
                Text("Installed").font(Typo.footnote).foregroundStyle(Theme.secondary)
            } else {
                Button(offer.update ? "Update" : "Install") { installing = offer }
                    .buttonStyle(.bordered).controlSize(.small).disabled(busy)
                    .accessibilityIdentifier("skills.install.\(offer.skill.name)")
            }
        }
    }

    private func post(_ route: String, _ body: JSONValue) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + route, json: body)
            error = nil
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func install(_ offer: VertexSkills.Offer) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + "install", json: offer.installRequest, timeout: 120)
            error = nil
            await load()
            await loadMarket()
        } catch let e { error = e.localizedDescription }
    }

    private func upload(_ result: Result<URL, Error>) async {
        do {
            let file = try SkillUpload.read(result.get())
            await post("upload", VertexSkills.uploadRequest(filename: file.name, data: file.data))
        } catch let e { error = e.localizedDescription }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            skills = [["name": "review", "title": "Review changes", "description": "Review changes before submitting them.", "enabled": true],
                      ["name": "release-notes", "title": "Release notes", "description": "Write release notes from merged pull requests.", "enabled": false]]
                .compactMap(VertexSkills.Skill.init)
            others = [.init(name: "dsh-plugin", summary: "Write a DSH plugin.", source: "built-in")]
            return
        }
        #endif
        do {
            let data = try await store.rpc.http("GET", VertexSkills.base + "list")
            skills = (data["skills"]?.array ?? []).compactMap(VertexSkills.Skill.init)
            others = VertexSkills.Other.parse(data)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func loadMarket(refresh: Bool = false) async {
        #if DEBUG
        if Demo.isOn {
            offers = VertexSkills.Offer.parse(["marketplaces": [["url": "https://github.com/hiboute/vertex-plugins-public", "ref": "market", "name": "Vertex",
                                                                  "items": [["id": "pdf", "title": "PDF", "description": "Read and fill PDF files.", "publisher": "anthropics/skills"],
                                                                            ["id": "review", "title": "Review changes", "description": "Review changes before submitting them.", "installed": "review", "update": true]]]]])
            return
        }
        #endif
        do {
            let data = try await store.rpc.http("GET", VertexSkills.base + "market", query: refresh ? ["refresh": "1"] : [:], timeout: 60)
            offers = VertexSkills.Offer.parse(data)
            marketError = data["marketplaces"]?.array?.compactMap { $0["error"]?.string }.first
        } catch let e { marketError = e.localizedDescription }
    }
}

/// A picked .zip, .skill or .md file, read while its security scope is open.
enum SkillUpload {
    static let types: [UTType] = [.zip, UTType(filenameExtension: "skill") ?? .data, UTType(filenameExtension: "md") ?? .plainText, .plainText]

    static func read(_ url: URL) throws -> (name: String, data: Data) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        guard data.count <= 8_000_000 else { throw HarnessError.badResponse("This file is larger than 8 MB.") }
        return (url.lastPathComponent, data)
    }
}

/// One skill's page: what it does, its files (each readable, text files
/// editable), its saved versions (restore), and rename, duplicate, a new
/// version from a file, switch, delete.
struct SkillDetailView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let name: String
    let changed: () async -> Void
    @State private var current: String?
    @State private var detail: VertexSkills.Detail?
    @State private var error: String?
    @State private var busy = false
    @State private var naming: String?   // "rename" | "duplicate"
    @State private var newName = ""
    @State private var deleting = false
    @State private var uploading = false
    @State private var restoring: VertexSkills.Detail.Version?

    private var skillName: String { current ?? name }

    var body: some View {
        PageList {
            Group {
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let d = detail {
                    Section {
                        Toggle("On", isOn: Binding(get: { d.skill.enabled }, set: { on in
                            Task { await act("enabled", ["name": .string(skillName), "enabled": .bool(on)]) }
                        })).disabled(busy)
                        if !d.skill.summary.isEmpty { Text(d.skill.summary).textSelection(.enabled) }
                        LabeledContent("Name", value: d.skill.name)
                        LabeledContent("Version", value: "\(d.skill.version)")
                        LabeledContent("Source", value: source(d.skill))
                        if !d.skill.categories.isEmpty { LabeledContent("Categories", value: d.skill.categories.joined(separator: ", ")) }
                    }
                    Section("Files") {
                        ForEach(d.files) { f in
                            NavigationLink { SkillFileView(skill: skillName, path: f.path) { await load() } } label: {
                                LabeledContent(f.path, value: ByteCountFormatter.string(fromByteCount: Int64(f.size), countStyle: .file))
                            }
                        }
                    }
                    if !d.versions.isEmpty {
                        Section("Versions") {
                            ForEach(d.versions) { v in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Version \(v.v)").font(Typo.bodyStrong)
                                        Text([v.note, v.at?.formatted(date: .abbreviated, time: .shortened)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                                    }
                                    Spacer()
                                    if v.v != d.skill.version {
                                        Button("Restore") { restoring = v }.buttonStyle(.bordered).controlSize(.small).disabled(busy)
                                    }
                                }
                            }
                        }
                    }
                    Section {
                        Button("Rename", systemImage: "pencil") { newName = skillName; naming = "rename" }
                        Button("Duplicate", systemImage: "plus.square.on.square") { newName = skillName + "-copy"; naming = "duplicate" }
                        Button("Upload new version", systemImage: "square.and.arrow.up") { uploading = true }
                        Button("Delete", systemImage: "trash", role: .destructive) { deleting = true }
                    }
                    .disabled(busy)
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle(detail?.skill.title ?? name).navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .alert(naming == "rename" ? "Rename skill" : "Duplicate skill", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
            TextField("Name", text: $newName).autocorrectionDisabled().textInputAutocapitalization(.never)
            Button(naming == "rename" ? "Rename" : "Duplicate") {
                let route = naming ?? "rename"
                Task { await rename(route) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Lowercase letters, digits and dashes.") }
        .confirmationDialog("Delete \(detail?.skill.title ?? name)?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await delete() } }
        } message: { Text("The skill and its saved versions are removed.") }
        .confirmationDialog("Restore version \(restoring?.v ?? 0)?", isPresented: Binding(get: { restoring != nil }, set: { if !$0 { restoring = nil } }),
                            titleVisibility: .visible, presenting: restoring) { v in
            Button("Restore") { Task { await act("restore", ["name": .string(skillName), "version": .number(Double(v.v))]) } }
        } message: { _ in Text("The current files are kept as a version too.") }
        .fileImporter(isPresented: $uploading, allowedContentTypes: SkillUpload.types) { result in
            Task {
                do {
                    let file = try SkillUpload.read(result.get())
                    var body = VertexSkills.uploadRequest(filename: file.name, data: file.data)
                    if case .object(var o) = body { o["name"] = .string(skillName); o["replace"] = true; body = .object(o) }
                    await act("upload", body)
                } catch let e { error = e.localizedDescription }
            }
        }
    }

    private func source(_ s: VertexSkills.Skill) -> String {
        switch s.sourceKind {
        case "upload": "Uploaded"
        case "marketplace": s.publisher.map { "From \($0)" } ?? "From a marketplace"
        default: "By you"
        }
    }

    private func act(_ route: String, _ body: JSONValue) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + route, json: body)
            error = nil
            await load()
            await changed()
        } catch let e { error = e.localizedDescription }
    }

    private func rename(_ route: String) async {
        let target = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty else { return }
        busy = true
        defer { busy = false }
        do {
            let out = try await store.rpc.http("POST", VertexSkills.base + route, json: ["name": .string(skillName), "to": .string(target)])
            error = nil
            await changed()
            if route == "rename" { current = out["name"]?.string ?? target; await load() } else { dismiss() }
        } catch let e { error = e.localizedDescription }
    }

    private func delete() async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + "delete", json: ["name": .string(skillName)])
            await changed()
            dismiss()
        } catch let e { error = e.localizedDescription }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            detail = VertexSkills.Detail(["name": .string(name), "title": "Review changes", "description": "Review changes before submitting them.",
                                          "enabled": true, "version": 2, "files": [["path": "SKILL.md", "size": 812]],
                                          "versions": [["v": 1, "note": "Created", "at": "2026-12-20T10:00:00Z"]]])
            return
        }
        #endif
        do {
            detail = VertexSkills.Detail(try await store.rpc.http("GET", VertexSkills.base + "skill", query: ["name": skillName]))
            error = nil
        } catch let e { error = e.localizedDescription }
    }
}

/// One file of a skill: its text, editable and saved as a new version.
private struct SkillFileView: View {
    @Environment(HarnessStore.self) private var store
    let skill: String
    let path: String
    let saved: () async -> Void
    @State private var text = ""
    @State private var original: String?
    @State private var binary = false
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        Group {
            if binary {
                ContentUnavailableView("Not a text file", systemImage: "doc", description: Text("This file can't be shown here."))
            } else if original == nil && error == nil {
                ProgressView()
            } else {
                TextEditor(text: $text).font(.system(.footnote, design: .monospaced)).padding(.horizontal, Space.s)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
            }
        }
        .safeAreaInset(edge: .top) { if let error { Text(error).foregroundStyle(Theme.danger).padding(.horizontal) } }
        .navigationTitle(path).navigationBarTitleDisplayMode(.inline)
        .pageActions {
            if original != nil && text != original {
                Button { Task { await save() } } label: { Image(systemName: "checkmark") }
                    .accessibilityLabel("Save").disabled(saving)
                    .accessibilityIdentifier("skills.file.save")
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            let f = try await store.rpc.http("GET", VertexSkills.base + "file", query: ["name": skill, "path": path])
            binary = f["binary"]?.bool == true
            original = f["text"]?.string ?? ""
            text = original ?? ""
        } catch let e { error = e.localizedDescription }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + "file", json: ["name": .string(skill), "path": .string(path), "content": .string(text)])
            original = text
            error = nil
            await saved()
        } catch let e { error = e.localizedDescription }
    }
}

private struct NewSkillSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var description = ""
    @State private var instructions = ""
    @State private var error: String?
    @State private var saving = false
    let created: (String?) async -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name (optional)", text: $name).autocorrectionDisabled().textInputAutocapitalization(.never)
                    TextField("What it does and when to use it", text: $description, axis: .vertical).lineLimit(2...5)
                } footer: {
                    Text("The description tells the agent when to use the skill.")
                }
                Section("Instructions") {
                    TextEditor(text: $instructions).frame(minHeight: 180)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .navigationTitle("Create a skill").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { Task { await create() } }
                        .disabled(saving || description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .interactiveDismissDisabled(saving)
        }
    }

    private func create() async {
        saving = true
        defer { saving = false }
        do {
            let out = try await store.rpc.http("POST", VertexSkills.base + "create", json: [
                "name": .string(name), "description": .string(description), "body": .string(instructions)])
            await created(out["name"]?.string)
            dismiss()
        } catch let e { error = e.localizedDescription }
    }
}

/// The skill marketplaces: Vertex's built-in one, and GitHub repositories the person adds.
private struct SkillMarketplacesSheet: View {
    @Environment(HarnessStore.self) private var store
    @State private var markets: [VertexSkills.Marketplace]?
    @State private var url = ""
    @State private var ref = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Marketplaces") {
                    ForEach(markets ?? []) { m in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(m.label).font(Typo.bodyStrong)
                            Text(m.ref.isEmpty ? m.url : "\(m.url) · \(m.ref)").font(Typo.caption).foregroundStyle(Theme.tertiary)
                        }
                        .swipeActions {
                            if !m.builtIn {
                                Button("Remove", role: .destructive) { Task { await remove(m) } }
                            }
                        }
                    }
                    if markets == nil { ProgressView() }
                }
                Section {
                    TextField("owner/repo or https address", text: $url).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                    TextField("Branch or tag (optional)", text: $ref).autocorrectionDisabled().textInputAutocapitalization(.never)
                    Button("Add marketplace") { Task { await add() } }
                        .disabled(busy || url.trimmingCharacters(in: .whitespaces).isEmpty)
                } header: {
                    Text("Add a marketplace")
                } footer: {
                    Text("A GitHub repository whose folders hold SKILL.md files. Swipe a marketplace to remove it.")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .navigationTitle("Skill marketplaces").navigationBarTitleDisplayMode(.inline)
            .task { await load() }
        }
        .presentationDragIndicator(.visible)
    }

    private func load() async {
        do { markets = VertexSkills.Marketplace.parse(try await store.rpc.http("GET", VertexSkills.base + "marketplaces")) }
        catch let e { error = e.localizedDescription }
    }

    private func add() async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + "marketplaces", json: ["url": .string(url), "ref": .string(ref)])
            url = ""; ref = ""; error = nil
            await load()
        } catch let e { error = e.localizedDescription }
    }

    private func remove(_ m: VertexSkills.Marketplace) async {
        do {
            _ = try await store.rpc.http("POST", VertexSkills.base + "marketplaces/remove", json: ["url": .string(m.url), "ref": .string(m.ref)])
            await load()
        } catch let e { error = e.localizedDescription }
    }
}
#endif
