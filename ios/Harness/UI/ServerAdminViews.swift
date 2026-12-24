#if os(iOS)
import SwiftUI

/// Settings > Plugins for everyone (admins), as the web's section: per plugin
/// the admin installed, whether each person chooses, everyone who has it gets
/// the admin's version, or everyone gets it installed; Apply to everyone with
/// its result; then Automatic updates.
struct PluginVersionsView: View {
    @Environment(HarnessStore.self) private var store
    @State private var data: ServerAdmin.Versions?
    @State private var modes: [String: ServerAdmin.Mode] = [:]
    @State private var auto: ServerAdmin.AutoUpdate?
    @State private var autoEdit: ServerAdmin.AutoUpdate?
    @State private var applying = false
    @State private var checking = false
    @State private var error: String?
    @State private var result: [ServerAdmin.Versions.Change] = []

    private var changed: Bool {
        guard let data else { return false }
        return data.installed.contains { modes[$0.name] != nil && modes[$0.name] != $0.mode }
    }

    var body: some View {
        PageList {
            Group {
                Section {
                    Text("Choose, plugin by plugin, whether each person picks their own version, or everyone gets yours.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let data {
                    Section {
                        if data.installed.isEmpty { Text("You have no plugins installed.").foregroundStyle(Theme.secondary) }
                        ForEach(data.installed) { p in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(PluginBundle.shortName(p.name)).font(Typo.bodyStrong)
                                    if let v = p.version { Text(v).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                                }
                                if !p.description.isEmpty { Text(p.description).font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(2) }
                                Picker("For everyone", selection: Binding(get: { modes[p.name] ?? p.mode }, set: { modes[p.name] = $0 })) {
                                    ForEach(ServerAdmin.Mode.allCases) { Text($0.label).tag($0) }
                                }
                                .disabled(applying)
                                .accessibilityIdentifier("versions.mode.\(PluginBundle.shortName(p.name))")
                                if let s = data.state(p) { Text(s).font(Typo.caption).foregroundStyle(Theme.tertiary) }
                            }
                        }
                    } header: {
                        Text("Your plugins")
                    } footer: {
                        if let by = data.by { Text("Last applied by @\(by)\(data.at.map { ", " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "").") }
                    }
                    if !data.orphans.isEmpty {
                        Section("No longer installed") {
                            ForEach(data.orphans) { m in
                                HStack {
                                    Text(PluginBundle.shortName(m.name))
                                    Spacer()
                                    Button("Stop managing") { modes[m.name] = .off; Task { await apply(extra: [m.name: .off]) } }
                                        .buttonStyle(.bordered).controlSize(.small).disabled(applying)
                                }
                            }
                        }
                    }
                    Section {
                        Button {
                            Task { await apply() }
                        } label: {
                            HStack { Text(applying ? "Applying…" : "Apply to everyone"); if applying { Spacer(); ProgressView() } }
                        }
                        .disabled(!changed || applying)
                        .accessibilityIdentifier("versions.apply")
                    } footer: {
                        Text("Applying changes every person's plugins now. It can take a few minutes.")
                    }
                    if !result.isEmpty {
                        Section("Result") {
                            ForEach(result) { c in
                                Text("@\(c.login): \(c.text)").font(Typo.footnote).foregroundStyle(c.failed ? Theme.danger : Theme.secondary)
                            }
                        }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
                autoSection
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Plugins for everyone").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task { await load() }
    }

    @ViewBuilder private var autoSection: some View {
        if var edit = autoEdit, let auto {
            Section {
                Toggle("Update plugins automatically", isOn: Binding(get: { edit.on }, set: { edit.on = $0; autoEdit = edit }))
                    .accessibilityIdentifier("autoupdate.on")
                if edit.on {
                    Picker("How often", selection: Binding(get: { edit.everyHours }, set: { edit.everyHours = $0; autoEdit = edit })) {
                        Text("Every hour").tag(1)
                        Text("Every 6 hours").tag(6)
                        Text("Every day").tag(24)
                    }
                    Toggle("Also update people's own plugins", isOn: Binding(get: { edit.people }, set: { edit.people = $0; autoEdit = edit }))
                }
                if edit != auto {
                    Button("Save") { Task { await saveAuto(edit) } }.accessibilityIdentifier("autoupdate.save")
                }
                Button {
                    Task { await checkNow() }
                } label: {
                    HStack { Text(checking || auto.running ? "Checking…" : "Check now"); if checking || auto.running { Spacer(); ProgressView() } }
                }
                .disabled(checking || auto.running)
            } header: {
                Text("Automatic updates")
            } footer: {
                if let at = auto.lastAt { Text("Last run \(at.formatted(date: .abbreviated, time: .shortened))\(auto.last.isEmpty ? ": nothing to update." : ".")") }
            }
            if !auto.last.isEmpty {
                Section("Last run") {
                    ForEach(auto.last) { l in Text(l.text).font(Typo.footnote).foregroundStyle(l.failed ? Theme.danger : Theme.secondary) }
                }
            }
        }
    }

    private func call(_ method: String, _ path: String, _ body: JSONValue? = nil) async throws -> JSONValue {
        try await store.rpc.http(method, path, json: body, headers: ServerAdmin.headers, timeout: 600)
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            let v = ServerAdmin.Versions(["managed": [["name": "@local/studio", "mode": "everyone", "version": "2.1.0"]], "by": "alex",
                                          "installed": [["name": "@local/studio", "version": "2.1.0", "description": "Images and videos on your GPUs.", "mode": "everyone"],
                                                        ["name": "@local/mcp-connectors", "version": "1.3.0", "description": "Connect MCP servers."]]])
            data = v
            modes = Dictionary(uniqueKeysWithValues: v.installed.map { ($0.name, $0.mode) })
            let a = ServerAdmin.AutoUpdate(["on": true, "everyHours": 6, "people": false])
            auto = a; autoEdit = a
            return
        }
        #endif
        do {
            let v = ServerAdmin.Versions(try await call("GET", ServerAdmin.versionsPath))
            data = v
            modes = Dictionary(uniqueKeysWithValues: v.installed.map { ($0.name, $0.mode) })
            let a = ServerAdmin.AutoUpdate(try await call("GET", ServerAdmin.autoUpdatePath))
            auto = a; autoEdit = a
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func apply(extra: [String: ServerAdmin.Mode] = [:]) async {
        guard let data else { return }
        applying = true
        defer { applying = false }
        var all: [String: ServerAdmin.Mode] = [:]
        for p in data.installed { all[p.name] = modes[p.name] ?? p.mode }
        for m in data.orphans { all[m.name] = m.mode }
        all.merge(extra) { $1 }
        do {
            let v = ServerAdmin.Versions(try await call("POST", ServerAdmin.versionsPath, ServerAdmin.versionsRequest(all)))
            self.data = v
            modes = Dictionary(uniqueKeysWithValues: v.installed.map { ($0.name, $0.mode) })
            result = v.changes.isEmpty ? [.init(login: "everyone", text: "Nothing to change.", failed: false)] : v.changes
            error = nil
            await store.refreshPluginNavigation()
        } catch let e { error = e.localizedDescription }
    }

    private func saveAuto(_ edit: ServerAdmin.AutoUpdate) async {
        do {
            let a = ServerAdmin.AutoUpdate(try await call("PUT", ServerAdmin.autoUpdatePath,
                                                          ["on": .bool(edit.on), "everyHours": .number(Double(edit.everyHours)), "people": .bool(edit.people)]))
            auto = a; autoEdit = a; error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func checkNow() async {
        checking = true
        defer { checking = false }
        do {
            let a = ServerAdmin.AutoUpdate(try await call("POST", ServerAdmin.autoUpdatePath, [:]))
            auto = a; autoEdit = a; error = nil
        } catch let e { error = e.localizedDescription }
    }
}

/// Settings > Theme for everyone (admins): the theme applied to every person,
/// picked among the theme plugins the admin installed.
struct ThemeForEveryoneView: View {
    @Environment(HarnessStore.self) private var store
    @State private var data: ServerAdmin.Theme?
    @State private var pick: String = ""
    @State private var busy = false
    @State private var error: String?
    @State private var stopping = false

    var body: some View {
        PageList {
            Group {
                Section {
                    Text("Apply one of your theme plugins to everyone. People's own theme choice is replaced while it applies.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                if let data {
                    Section("Applied now") {
                        if let a = data.applied {
                            LabeledContent(PluginBundle.shortName(a.name), value: a.version ?? "")
                            if let by = a.by { Text("Applied by @\(by)\(a.at.map { ", " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")").font(Typo.footnote).foregroundStyle(Theme.secondary) }
                            Button("Stop applying", role: .destructive) { stopping = true }.disabled(busy)
                        } else {
                            Text("No theme is applied to everyone.").foregroundStyle(Theme.secondary)
                        }
                    }
                    Section {
                        if data.installed.isEmpty {
                            Text("Install a theme plugin from Plugins, Discover first.").foregroundStyle(Theme.secondary)
                        } else {
                            Picker("Theme", selection: $pick) {
                                ForEach(data.installed) { t in
                                    Text("\(PluginBundle.shortName(t.name)) \(t.version ?? "")\(t.problem == nil ? "" : " (problem)")").tag(t.name)
                                        .disabled(t.problem != nil)
                                }
                            }
                            if let t = data.installed.first(where: { $0.name == pick }) {
                                if !t.description.isEmpty { Text(t.description).font(Typo.footnote).foregroundStyle(Theme.secondary) }
                                if let p = t.problem { Text(p).font(Typo.footnote).foregroundStyle(Theme.danger) }
                            }
                            Button {
                                Task { await change("POST", ["name": .string(pick)]) }
                            } label: {
                                HStack { Text(applyLabel); if busy { Spacer(); ProgressView() } }
                            }
                            .disabled(busy || pick.isEmpty || data.installed.first { $0.name == pick }?.problem != nil || isCurrent)
                            .accessibilityIdentifier("theme.apply")
                        }
                    } header: {
                        Text("Your themes")
                    }
                    if !data.failed.isEmpty {
                        Section { Text("Not applied for: \(data.failed.map { "@\($0)" }.joined(separator: ", "))").font(Typo.footnote).foregroundStyle(Theme.danger) }
                    }
                } else if error == nil {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Theme for everyone").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .confirmationDialog("Stop applying the theme?", isPresented: $stopping, titleVisibility: .visible) {
            Button("Stop applying", role: .destructive) { Task { await change("DELETE", nil) } }
        } message: { Text("Everyone goes back to their own theme.") }
    }

    private var isCurrent: Bool {
        guard let a = data?.applied, let t = data?.installed.first(where: { $0.name == pick }) else { return false }
        return a.name == t.name && a.version == t.version
    }

    private var applyLabel: String {
        if busy { return "Applying…" }
        if let a = data?.applied, a.name == pick, let t = data?.installed.first(where: { $0.name == pick }), t.version != a.version {
            return "Update everyone to \(t.version ?? "your version")"
        }
        return "Apply to everyone"
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn {
            data = ServerAdmin.Theme(["applied": ["name": "@local/loreal-theme", "version": "1.2.0", "by": "alex"],
                                      "installed": [["name": "@local/loreal-theme", "version": "1.3.0", "description": "L'Oréal colors and fonts."]]])
            pick = "@local/loreal-theme"
            return
        }
        #endif
        do {
            let t = ServerAdmin.Theme(try await store.rpc.http("GET", ServerAdmin.themePath, headers: ServerAdmin.headers))
            data = t
            if pick.isEmpty || !t.installed.contains(where: { $0.name == pick }) {
                pick = t.applied?.name ?? t.installed.first { $0.problem == nil }?.name ?? ""
            }
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func change(_ method: String, _ body: JSONValue?) async {
        busy = true
        defer { busy = false }
        do {
            data = ServerAdmin.Theme(try await store.rpc.http(method, ServerAdmin.themePath, json: body, headers: ServerAdmin.headers, timeout: 600))
            error = nil
            await ServerTheme.shared.load(store)
        } catch let e { error = e.localizedDescription }
    }
}
#endif
