import SwiftUI

/// The harness's own configuration (`settings/describe`), one page per namespace.
struct HarnessSettingsView: View {
    @Environment(HarnessStore.self) private var store
    @State private var settings: HarnessSettings?
    @State private var error: String?
    @State private var query = ""

    var body: some View {
        PaneList {
            Group {
                if let error {
                    EmptyState("Cannot load settings", systemImage: "gearshape.2", description: Text(error))
                }
                if let s = settings {
                    if !s.writable {
                        Label("This server profile is read-only.", systemImage: "lock")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    ForEach(s.namespaces.filter { query.isEmpty || $0.ns.localizedCaseInsensitiveContains(query) }) { n in
                        NavigationLink {
                            NamespaceForm(namespace: n, writable: s.writable) { await load() }
                        } label: {
                            HStack {
                                Text(n.title)
                                Spacer()
                                Text("\(n.fields.count)").font(Typo.caption).foregroundStyle(Theme.secondary)
                                    .accessibilityLabel("\(n.fields.count) settings")
                            }
                        }
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .overlay { if settings == nil && error == nil { ProgressView() } }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
        .refreshable { await load() }
        .navigationTitle("Server settings").navigationBarTitleDisplayMode(.inline)
        .task { if settings == nil { await load() } }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            settings = try? HarnessSettings(Demo.settingsHost.call("settings/describe", [:]))
            return
        }
        #endif
        do { settings = HarnessSettings(try await store.rpc.call("settings/describe")); error = nil }
        catch let e { error = e.localizedDescription }
    }
}

struct NamespaceForm: View {
    var namespace: SettingsNamespace
    var writable: Bool
    var reload: () async -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    #if os(macOS)
    @Environment(\.macPageClose) private var page
    #endif
    @State private var edits = SettingsEdits()
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        let fields = namespace.fields
        let sections = Dictionary(grouping: fields, by: { $0.section ?? "" })
        PageForm {
            Group {
                if fields.isEmpty {
                    Text("Nothing to configure here.").foregroundStyle(Theme.secondary)
                }
                if let error { Text(error).foregroundStyle(Theme.danger) }
                ForEach(sections.keys.sorted(), id: \.self) { key in
                    Section(key.isEmpty ? "General" : key) {
                        ForEach(sections[key] ?? []) { f in FieldRow(field: f, edits: $edits, enabled: writable) }
                    }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        #if os(macOS)
        .macPageRail(inset: 16)
        .safeAreaInset(edge: .bottom) {
            if page != nil && writable {
                HStack {
                    Spacer()
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }
                        .buttonStyle(.dsPrimary)
                        .disabled(edits.isEmpty || saving)
                }.macPageRail().padding(.vertical, 16)
            }
        }
        #endif
        .navigationTitle(namespace.title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .disabled(edits.isEmpty || saving || !writable)
            }
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        var args: [String: JSONValue] = ["ns": .string(namespace.ns), "ops": .array(edits.ops)]
        if let r = namespace.revision { args["expectedRevision"] = .number(Double(r)) }
        do {
            try await store.rpc.call("settings/mutate", .object(args))
            edits = SettingsEdits()
            await reload()
            dismiss()
        } catch HarnessError.remote(let code, let message) {
            error = code.contains("revision") || code.contains("conflict")
                ? "These settings changed elsewhere. Go back and open them again." : message
        } catch let e { error = e.localizedDescription }
    }
}

private struct FieldRow: View {
    var field: SettingsField
    @Binding var edits: SettingsEdits
    var enabled: Bool
    @State private var text = ""

    private var current: JSONValue? {
        if let c = edits.changes[field.path] { return c ?? field.defaultValue }
        return field.value ?? field.defaultValue
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            control
            if let h = field.help { Text(h).font(Typo.caption).foregroundStyle(Theme.secondary) }
            if field.overridden || edits.changes[field.path] != nil {
                Button("Reset to default") { edits.changes[field.path] = .some(nil) }
                    .font(Typo.caption).foregroundStyle(Theme.accentText)
                    .disabled(!enabled)
            }
        }
        .disabled(!enabled)
    }

    @ViewBuilder private var control: some View {
        switch field.kind {
        case .toggle:
            Toggle(field.label, isOn: Binding(get: { current?.bool ?? false },
                                              set: { edits.changes[field.path] = .some(.bool($0)) }))
        case .number(let min, let max, let step, let integer):
            LabeledContent(field.label) {
                TextField("", value: Binding(get: { current?.double ?? 0 }, set: { v in
                    var x = v
                    if let min { x = Swift.max(min, x) }
                    if let max { x = Swift.min(max, x) }
                    if integer { x = x.rounded() }
                    edits.changes[field.path] = .some(.number(x))
                }), format: .number)
                .keyboardType(integer ? .numberPad : .decimalPad)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 140)
            }
            .accessibilityHint([min.map { "minimum \($0)" }, max.map { "maximum \($0)" }, step.map { "step \($0)" }]
                .compactMap { $0 }.joined(separator: ", "))
        case .text(let multiline):
            VStack(alignment: .leading, spacing: 4) {
                Text(field.label).font(Typo.callout)
                // An unset optional string still shows an outlined field and says so.
                TextField(field.defaultValue.map(\.displayString).flatMap { $0.isEmpty ? nil : $0 } ?? "Not set", text: Binding(
                    get: { current?.string ?? "" },
                    set: { edits.changes[field.path] = .some(.string($0)) }), axis: multiline ? .vertical : .horizontal)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .font(.scaled(size: 15, design: multiline ? .monospaced : .default))
                .lineLimit(multiline ? 3...10 : 1...1)
                .padding(.horizontal, 10).padding(.vertical, 8)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm + 2, style: .continuous))
            }
        case .secret(let isSet):
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(field.label).font(Typo.callout)
                    Spacer()
                    Text(isSet ? "Set" : "Not set").font(Typo.caption).foregroundStyle(isSet ? Theme.success : Theme.tertiary)
                }
                SecureField(isSet ? "Enter a new value to replace it" : "Value", text: Binding(
                    get: { text },
                    set: { text = $0; edits.changes[field.path] = $0.isEmpty ? nil : .some(.string($0)) }))
                .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
        case .choice(let options):
            // Unset optional choices show "Default"; picking it unsets the field.
            let none = "Default"
            Picker(field.label, selection: Binding(
                get: { options.first { $0.value == current }?.label ?? none },
                set: { l in
                    if let o = options.first(where: { $0.label == l }) { edits.changes[field.path] = .some(o.value) }
                    else { edits.changes[field.path] = .some(nil) }
                })) {
                if !options.contains(where: { $0.value == current }) || field.defaultValue == nil {
                    Text(none).tag(none)
                }
                ForEach(options, id: \.label) { Text($0.label).tag($0.label) }
            }
        case .readOnly(let why):
            VStack(alignment: .leading, spacing: 4) {
                LabeledContent(field.label) { Text("Edit in the web app").font(Typo.caption).foregroundStyle(Theme.secondary) }
                if let v = current, !v.isNull {
                    Text((try? String(decoding: v.encoded(), as: UTF8.self)) ?? "")
                        .font(.scaled(size: 14, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(4)
                }
            }
            .accessibilityHint("Read only, \(why)")
        }
    }
}
