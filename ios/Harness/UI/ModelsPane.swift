import SwiftUI

/// Settings > Models: the configurable providers (`llm/listConfigurableProviders`),
/// their API key state (`credentials/describe`), and the provider card: key,
/// display name, base URL, protocol, models (with Fetch available models), or a
/// custom model API. Same RPCs and paths as the web's Models pane.
struct ModelsPane: View {
    var model: SettingsModel
    @State private var providers: [WebSettings.Provider]?
    @State private var keys: [String: Bool] = [:]
    @State private var error: String?
    @State private var editing: WebSettings.ProviderDraft?
    @State private var deleting: WebSettings.Provider?
    @State private var notice: String?

    var body: some View {
        PaneList {
            Group {
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if let notice { Label(notice, systemImage: "checkmark.circle").foregroundStyle(Theme.success) }
                if let providers {
                    Section {
                        ForEach(providers.filter { profile($0) != nil }) { p in
                            Button { editing = WebSettings.ProviderDraft(p, profile: profile(p)) } label: { row(p) }
                                .foregroundStyle(Theme.ink)
                                .swipeActions(edge: .trailing) {
                                    if removable(p) { Button("Delete", role: .destructive) { deleting = p } }
                                }
                                .accessibilityIdentifier("models.provider.\(p.provider)")
                        }
                    } header: {
                        #if os(macOS)
                        Text("Providers")
                        #else
                        Text("Enter your API keys to use models from the following providers.").textCase(nil)
                        #endif
                    } footer: {
                        #if os(macOS)
                        Text("Enter your API keys to use models from the following providers.")
                        #endif
                    }
                    Section {
                        Menu {
                            let catalog = providers.filter { profile($0) == nil }
                            if !catalog.isEmpty {
                                Section("Third-party model provider") {
                                    ForEach(catalog) { p in Button(p.displayName) { editing = WebSettings.ProviderDraft(p, profile: nil) } }
                                }
                            }
                            Button("Custom model API", systemImage: "link") { editing = WebSettings.ProviderDraft(custom: "") }
                        } label: {
                            // The whole row opens the menu, not only the words: on the
                            // iPad's wide sheet a tap right of them did nothing.
                            Label("Add model provider", systemImage: "plus")
                                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .accessibilityIdentifier("models.add")
                    } footer: {
                        Text("A custom model API connects a relay, a self-hosted server, or any other OpenAI- or Anthropic-compatible endpoint.")
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if providers == nil && error == nil { ProgressView() } }
        .navigationTitle("Models").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $editing) { d in
            ProviderEditor(draft: d, model: model, keyConfigured: keys[d.keyRef] ?? false) { saved in
                notice = "Saved \(saved)."
                await load()
            }
            .dsSheet()
        }
        .confirmationDialog("Delete \(deleting?.displayName ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { p in
            Button("Delete \(p.displayName)", role: .destructive) { Task { await delete(p) } }
        } message: { p in Text("Deleting \(p.displayName) removes its configuration and stored API key.") }
    }

    private func row(_ p: WebSettings.Provider) -> some View {
        let configured = keys[p.keyRef(profile: profile(p))] ?? false
        return HStack(spacing: Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text(profile(p)?["displayName"]?.string ?? p.displayName).font(Typo.bodyStrong)
                let n = profile(p)?["models"]?.array?.count
                Text([p.provider, n.map { $0 == 1 ? "1 model" : "\($0) models" }].compactMap { $0 }.joined(separator: " · "))
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            Spacer()
            HStack(spacing: 6) {
                StatusDot(color: configured ? Theme.success : Theme.warn)
                Text(configured ? "API key configured" : "API key missing").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            Image(systemName: "chevron.right").font(.scaled(size: 12, weight: .semibold)).foregroundStyle(Theme.tertiary)
        }
        .frame(minHeight: 52).contentShape(Rectangle())
    }

    /// The profile at the provider's path, when it is configured.
    private func profile(_ p: WebSettings.Provider) -> JSONValue? {
        var v = model.namespace(p.settingsNs)?.value
        for k in p.settingsPath { v = v?[k] }
        if case .null = v ?? .null { return nil }
        return v
    }

    /// Added by the person (in their overrides), so it can go.
    private func removable(_ p: WebSettings.Provider) -> Bool {
        var v = model.namespace(p.settingsNs)?.user
        for k in p.settingsPath { v = v?[k] }
        return v != nil && v != .null && p.provider != "deepseek-official"
    }

    private func load() async {
        await model.load()
        do {
            let list = try await model.call("llm/listConfigurableProviders", .object([:]))
            let ps = (list.array ?? []).compactMap(WebSettings.Provider.init)
            providers = ps
            #if DEBUG
            if Demo.isOn, UserDefaults.standard.bool(forKey: "HarnessDemoEditProvider"), editing == nil,
               let p = ps.first(where: { profile($0) != nil }) {
                editing = WebSettings.ProviderDraft(p, profile: profile(p))
            }
            #endif
            let refs = Array(Set(ps.map { $0.keyRef(profile: profile($0)) })).sorted()
            if !refs.isEmpty {
                let d = try await model.call("credentials/describe", ["refs": .array(refs.prefix(64).map(JSONValue.string))])
                keys = Dictionary(uniqueKeysWithValues: refs.map { ($0, d[$0]?["configured"]?.bool ?? false) })
            }
            error = nil
        } catch let e { error = WebSettings.message(e) }
    }

    private func delete(_ p: WebSettings.Provider) async {
        let ref = p.keyRef(profile: profile(p))
        if keys[ref] == true { _ = try? await model.call("credentials/unset", ["ref": .string(ref)]) }
        error = await model.mutate(p.settingsNs, ops: [["op": "unset", "path": .array(p.settingsPath.map(JSONValue.string))]])
        await load()
    }
}

/// One provider's card: API key, then the customized settings.
struct ProviderEditor: View {
    @State var draft: WebSettings.ProviderDraft
    var model: SettingsModel
    var keyConfigured: Bool
    var saved: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var saving = false
    @State private var discovered: [WebSettings.Model]?
    @State private var asking = false

    var body: some View {
        #if os(macOS)
        MacSheet(title: draft.isCustom ? "Custom model API" : (draft.displayName.isEmpty ? draft.provider : draft.displayName), confirm: saving ? "Applying…" : (draft.isCustom ? "Create provider" : "Apply"), confirmDisabled: saving,
                 onCancel: { dismiss() }, onConfirm: { Task { await save() } }) {
            fields
        }
        .sheet(item: Binding(get: { discovered.map { Found(models: $0) } }, set: { discovered = $0?.models })) { f in
            DiscoveredModels(models: f.models.filter { m in !draft.models.contains { $0.id == m.id } }) { picked in
                draft.models += picked
                draft.customModels = true
            }
            .dsSheet()
        }
        #else
        phoneBody
        #endif
    }

    /// The form's sections, shared by the Mac sheet and the phone screen.
    @ViewBuilder private var fields: some View {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("provider.error") }
                    if draft.isCustom {
                        Section {
                            FormTextField("Provider ID", text: Binding(get: { draft.provider }, set: {
                                draft.provider = $0; draft.keyRef = WebSettings.Provider.derivedRef($0)
                            }))
                            .autocorrectionDisabled().textInputAutocapitalization(.never)
                            .accessibilityIdentifier("provider.id")
                        } footer: { Text("Lowercase identifier, starting with a letter, that uniquely names this provider in requests and as its credential name.") }
                    }
                    Section {
                        SecureField(keyConfigured ? "Leave blank to use saved credentials" : "Enter your API key", text: $draft.apiKey)
                            .autocorrectionDisabled().textInputAutocapitalization(.never)
                            .accessibilityIdentifier("provider.key")
                    } header: { Text("API key") } footer: {
                        Text(keyConfigured ? "A key is stored as \(draft.keyRef). It is never shown again." : "Stored outside the settings file as \(draft.keyRef.isEmpty ? "the provider's key" : draft.keyRef).")
                    }
                    Section("Customized settings") {
                        LabeledField(title: "Display name") {
                            TextField(draft.provider, text: $draft.displayName)
                        }
                        LabeledField(title: "Base URL") {
                            TextField("Provider-configured endpoint", text: $draft.baseURL).keyboardType(.URL)
                                .autocorrectionDisabled().textInputAutocapitalization(.never)
                                .accessibilityIdentifier("provider.baseURL")
                        }
                        if draft.isPiAI {
                            Picker("API protocol", selection: $draft.api) {
                                if draft.api.isEmpty { Text("Not selected").tag("") }
                                ForEach(WebSettings.ProviderDraft.apis) { Text($0.label).tag($0.value) }
                            }
                        }
                    }
                    Section {
                        if !draft.customModels {
                            Text("Using the adapter defaults").foregroundStyle(Theme.secondary)
                        }
                        ForEach($draft.models, id: \.uid) { $m in ModelRow(model: $m) }
                            .onDelete { draft.models.remove(atOffsets: $0); draft.customModels = true }
                        Button("Add model") { draft.models.append(.init(id: "")); draft.customModels = true }
                        Button(asking ? "Asking the provider…" : "Fetch available models") { Task { await discover() } }
                            .disabled(asking)
                        if draft.customModels && !draft.isCustom {
                            Button("Restore defaults", role: .destructive) { draft.models = []; draft.customModels = false }
                        }
                    } header: { Text("Models") } footer: {
                        Text(draft.customModels && draft.models.isEmpty ? "No models will be shown in the selector. Unlisted IDs can still be sent directly." : "Context window and max output accept 131072, 256K or 1M.")
                    }
    }

    private var phoneBody: some View {
        NavigationStack {
            Form {
                Group {
                    fields
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle(draft.isCustom ? "Custom model API" : (draft.displayName.isEmpty ? draft.provider : draft.displayName))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Applying…" : (draft.isCustom ? "Create provider" : "Apply")) { Task { await save() } }
                        .disabled(saving)
                        .accessibilityIdentifier("provider.save")
                }
            }
            .sheet(item: Binding(get: { discovered.map { Found(models: $0) } }, set: { discovered = $0?.models })) { f in
                DiscoveredModels(models: f.models.filter { m in !draft.models.contains { $0.id == m.id } }) { picked in
                    draft.models += picked
                    draft.customModels = true
                }
                .dsSheet()
            }
        }
    }

    struct Found: Identifiable { var models: [WebSettings.Model]; var id: Int { models.count } }

    private func discover() async {
        asking = true
        defer { asking = false }
        var request: [String: JSONValue] = ["provider": .string(draft.provider)]
        if !draft.baseURL.isEmpty { request["baseURL"] = .string(draft.baseURL) }
        if draft.isPiAI, !draft.api.isEmpty { request["api"] = .string(draft.api) }
        if !draft.apiKey.isEmpty { request["apiKey"] = .string(draft.apiKey) }
        do {
            let v = try await model.call("llm/discoverModels", ["settingsNs": .string(draft.ns), "request": .object(request)])
            let found = (v.array ?? []).compactMap { WebSettings.Model($0, inputKey: "inputModalities") }
            if found.isEmpty { error = "The provider listed no models. Add them by hand." } else { discovered = found }
        } catch let e { error = WebSettings.message(e) }
    }

    private func save() async {
        if let p = draft.problem { error = p; return }
        saving = true
        defer { saving = false }
        let ops = draft.ops
        if !ops.isEmpty, let e = await model.mutate(draft.ns, ops: ops) {
            error = e.contains("changed elsewhere")
                ? "Someone else changed these settings while this card was open. Close it and reopen to edit the current values." : e
            return
        }
        if !draft.apiKey.isEmpty {
            do { _ = try await model.call("credentials/set", ["ref": .string(draft.keyRef), "value": .string(draft.apiKey)]) }
            catch let e { error = WebSettings.message(e); return }
        }
        await saved(draft.displayName.isEmpty ? draft.provider : draft.displayName)
        dismiss()
    }
}

private struct ModelRow: View {
    @Binding var model: WebSettings.Model
    @State private var context = ""
    @State private var maxTokens = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            LabeledField(title: "Model ID") {
                TextField("Required", text: $model.id).font(Typo.codeSmall).autocorrectionDisabled().textInputAutocapitalization(.never)
            }
            LabeledField(title: "Display name") {
                TextField("Uses the model ID when empty", text: $model.name)
            }
            HStack(alignment: .top, spacing: Space.m) {
                LabeledField(title: "Context window") {
                    TextField("Provider default", text: $context).onChange(of: context) { model.contextWindow = WebSettings.Model.count(context) }
                }
                LabeledField(title: "Max output tokens") {
                    TextField("Provider default", text: $maxTokens).onChange(of: maxTokens) { model.maxTokens = WebSettings.Model.count(maxTokens) }
                }
            }
            .keyboardType(.asciiCapable).autocorrectionDisabled().textInputAutocapitalization(.never)
            Toggle("Image input", isOn: $model.image).font(Typo.callout)
        }
        .padding(.vertical, 2)
        .onAppear {
            context = model.contextWindow.map(String.init) ?? ""
            maxTokens = model.maxTokens.map(String.init) ?? ""
        }
    }
}

/// "Choose models to add" from Fetch available models.
private struct DiscoveredModels: View {
    var models: [WebSettings.Model]
    var add: ([WebSettings.Model]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var picked: Set<String> = []
    @State private var query = ""

    var body: some View {
        #if os(macOS)
        MacSheet(title: "Choose models to add", confirm: "Add selected", confirmDisabled: picked.isEmpty,
                 onCancel: { dismiss() }, onConfirm: { add(models.filter { picked.contains($0.id) }); dismiss() }) {
            let shown = models.filter { query.isEmpty || $0.id.localizedCaseInsensitiveContains(query) }
            Section {
                ForEach(shown, id: \.uid) { m in
                    Toggle(isOn: Binding(get: { picked.contains(m.id) },
                                         set: { if $0 { picked.insert(m.id) } else { picked.remove(m.id) } })) {
                        Text(m.id).font(.system(size: 12, design: .monospaced))
                    }
                    .toggleStyle(.checkbox)
                }
                if shown.isEmpty { Text("Nothing to add.").foregroundStyle(Theme.secondary) }
            } header: {
                HStack {
                    TextField("", text: $query, prompt: Text("Search models")).textFieldStyle(.roundedBorder).frame(width: 260)
                    Spacer()
                    Button(picked.count == models.count ? "Deselect all" : "Select all") {
                        picked = picked.count == models.count ? [] : Set(models.map(\.id))
                    }
                    .buttonStyle(.borderless)
                }
                .textCase(nil)
            }
        }
        #else
        phoneBody
        #endif
    }

    private var phoneBody: some View {
        NavigationStack {
            List {
                let shown = models.filter { query.isEmpty || $0.id.localizedCaseInsensitiveContains(query) }
                if shown.isEmpty { Text("Nothing to add.").foregroundStyle(Theme.secondary) }
                ForEach(shown, id: \.uid) { m in
                    Button { if picked.contains(m.id) { picked.remove(m.id) } else { picked.insert(m.id) } } label: {
                        HStack {
                            Text(m.id).font(Typo.codeSmall)
                            Spacer()
                            if picked.contains(m.id) { Image(systemName: "checkmark").foregroundStyle(Theme.brand) }
                        }
                    }
                    .foregroundStyle(Theme.ink)
                }
            }
            .searchable(text: $query, prompt: "Search models")
            .navigationTitle("Choose models to add").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add selected") { add(models.filter { picked.contains($0.id) }); dismiss() }.disabled(picked.isEmpty)
                }
                ToolbarItem(placement: .bottomBar) {
                    Button(picked.count == models.count ? "Deselect all" : "Select all") {
                        picked = picked.count == models.count ? [] : Set(models.map(\.id))
                    }
                }
            }
        }
    }
}

/// A field with its caption above, as the web's labelled inputs.
struct LabeledField<Content: View>: View {
    var title: String
    @ViewBuilder var content: () -> Content

    var body: some View {
        #if os(macOS)
        // Mac forms: the label in the left column, a fixed-width field on the right.
        LabeledContent(title) {
            content().textFieldStyle(.roundedBorder).multilineTextAlignment(.leading).frame(width: 320)
        }
        #else
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(Typo.caption).foregroundStyle(Theme.secondary)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        #endif
    }
}
