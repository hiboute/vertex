import SwiftUI

/// Installed skills from the profile's vertex-skills tab, independent of the active chat.
struct MacSkillsView: View {
    struct Skill: Identifiable {
        let id: String
        let title: String
        let summary: String
        let enabled: Bool

        init?(_ value: JSONValue) {
            guard let name = value["name"]?.string else { return nil }
            id = name
            title = value["title"]?.string ?? name
            summary = value["description"]?.string ?? ""
            enabled = value["enabled"]?.bool ?? false
        }

        func matches(_ query: String, _ filter: String) -> Bool {
            (filter == "all" || (filter == "on") == enabled) &&
            (query.isEmpty || "\(title) \(id) \(summary)".localizedCaseInsensitiveContains(query))
        }
    }

    struct Offer: Identifiable {
        let skill: Skill
        let market: String
        let ref: String?
        let update: Bool
        let installed: Bool
        var id: String { market + "#" + skill.id }

        static func parse(_ data: JSONValue) -> [Offer] {
            (data["marketplaces"]?.array ?? []).flatMap { market -> [Offer] in
                guard let url = market["url"]?.string else { return [] }
                return (market["items"]?.array ?? []).compactMap { item in
                    guard var values = item.object, let name = item["id"]?.string else { return nil }
                    values["name"] = .string(name)
                    guard let skill = Skill(.object(values)) else { return nil }
                    return Offer(skill: skill, market: url, ref: market["ref"]?.string, update: item["update"]?.bool == true,
                                 installed: item["installed"]?.string != nil)
                }
            }
        }

        var installRequest: JSONValue {
            var args: [String: JSONValue] = ["marketplace": .string(market), "id": .string(skill.id)]
            if let ref { args["ref"] = .string(ref) }
            return .object(args)
        }
    }

    @Environment(HarnessStore.self) private var store
    @State private var skills: [Skill]?
    @State private var others: [Skill] = []
    @State private var offers: [Offer]?
    @State private var query = ""
    @State private var filter = "all"
    @State private var busy = false
    @State private var error: String?
    @State private var marketError: String?
    @State private var browsing = false
    @State private var adding = false
    @State private var selected: Offer?

    var body: some View {
        PageList {
            WrapRow(spacing: 10, leading: true) {
                TextField("Search skills", text: $query).textFieldStyle(.roundedBorder).frame(width: 200)
                Segmented(options: [("all", "All"), ("on", "On"), ("off", "Off")], selection: $filter).fixedSize()
                Button(browsing ? "Your skills" : "Browse marketplace") { browsing.toggle() }.buttonStyle(.dsOutline)
                Button { adding = true } label: { Label("Add", systemImage: "plus") }.buttonStyle(.dsPrimary)
            }.padding(.bottom, 16)
            if let error { Text(error).foregroundStyle(Theme.danger) }
            if !browsing {
                Text("Your skills").font(Typo.bodyStrong)
                if let skills {
                    let matches = skills.filter { $0.matches(query, filter) }
                    if matches.isEmpty { Text(skills.isEmpty ? "No skills installed." : "No matching skills.").foregroundStyle(Theme.secondary) }
                    ForEach(matches) { skill in
                        HStack {
                            NavigationLink {
                                PageList {
                                    Text(skill.id).font(Typo.footnote).foregroundStyle(Theme.tertiary)
                                    Text(skill.summary).textSelection(.enabled)
                                }.macBackHeader("Skills", skill.title)
                            } label: { label(skill) }.buttonStyle(.plain)
                            Toggle(isOn: Binding(get: { skill.enabled }, set: { enabled in
                                Task { await change("enabled", ["name": .string(skill.id), "enabled": .bool(enabled)]) }
                            })) { EmptyView() }.accessibilityLabel(skill.title).disabled(busy)
                        }
                    }
                } else if error == nil { ProgressView() }
            }
            marketplace
            let otherMatches = others.filter { $0.matches(query, "all") }
            if !browsing && !otherMatches.isEmpty {
                Text("Other available skills").font(Typo.bodyStrong).padding(.top, 16)
                ForEach(otherMatches) { label($0) }
            }
        }
        .task { await load() }
        .task { await loadMarket() }
        .sheet(isPresented: $adding) { NewSkill { browsing = false; await load() } }
        .alert("Install skill?", isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }),
               presenting: selected) { offer in
            Button(offer.update ? "Update" : "Install") { Task { await change("install", offer.installRequest) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("\($0.skill.title) from \($0.market)") }
    }

    private func label(_ skill: Skill) -> some View {
        MacPluginLabel(artwork: .manifest(nil), title: skill.title, summary: skill.summary)
    }

    @ViewBuilder private var marketplace: some View {
        Text(browsing ? "Skill marketplace" : "From your marketplaces").font(Typo.bodyStrong).padding(.top, 16)
        if let marketError { Text(marketError).foregroundStyle(Theme.danger) }
        if let offers {
            let matches = offers.filter { (browsing || !$0.installed || $0.update) && $0.skill.matches(query, "all") }
            if matches.isEmpty { Text("No matching skills in your marketplaces.").foregroundStyle(Theme.secondary) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 340), spacing: 12)], spacing: 12) {
                ForEach(matches.prefix(browsing ? matches.count : 8)) { offer in
                    HStack {
                        label(offer.skill)
                        if offer.installed && !offer.update {
                            Text("Installed").foregroundStyle(Theme.success)
                        } else {
                            Button(offer.update ? "Update" : "Install") { selected = offer }.buttonStyle(.dsOutline).disabled(busy)
                        }
                    }.macCard()
                }
            }
        } else if marketError == nil { ProgressView() }
    }

    private func change(_ route: String, _ data: JSONValue) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", "api/vertex-skills/" + route, json: data)
            await load()
            if route == "install" { await loadMarket() }
        } catch { self.error = error.localizedDescription }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            skills = [Skill(["name": "review", "title": "Review changes", "description": "Review changes before submitting them.", "enabled": true])].compactMap { $0 }
            return
        }
        #endif
        do {
            let data = try await store.rpc.http("GET", "api/vertex-skills/list")
            skills = (data["skills"]?.array ?? []).compactMap(Skill.init)
            others = (data["others"]?.array ?? []).compactMap(Skill.init)
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func loadMarket() async {
        #if DEBUG
        if Demo.isOn { offers = []; return }
        #endif
        do {
            let data = try await store.rpc.http("GET", "api/vertex-skills/market")
            offers = Offer.parse(data)
            marketError = data["marketplaces"]?.array?.compactMap { $0["error"]?.string }.first
        } catch { marketError = error.localizedDescription }
    }
}

private struct NewSkill: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var description = ""
    @State private var instructions = ""
    @State private var error: String?
    @State private var saving = false
    let created: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Create a skill").font(.vertexHeading(22))
            TextField("Name", text: $name)
            TextField("Description", text: $description)
            Text("Instructions").font(Typo.bodyStrong)
            TextEditor(text: $instructions).frame(height: 160)
            if let error { Text(error).foregroundStyle(Theme.danger) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(.dsOutline).disabled(saving)
                Button(saving ? "Creating…" : "Create") { Task { await create() } }
                    .buttonStyle(.dsPrimary).disabled(saving || description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }.padding(24).frame(width: 480).background(Theme.bg).interactiveDismissDisabled(saving)
    }

    private func create() async {
        saving = true
        defer { saving = false }
        do {
            _ = try await store.rpc.http("POST", "api/vertex-skills/create", json: [
                "name": .string(name), "description": .string(description), "body": .string(instructions)])
            await created()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
