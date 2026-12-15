import SwiftUI

/// The project's Coder workspace, as on the web's Projects page: the `coder`
/// plugin's dsh routes (`api/coder-workspace/state` and `/act`, vertex-plugins
/// coder-devbox). Nothing shows where they do not answer (not an admin, or the
/// plugin is off). Links open Coder in the browser, under the person's own
/// Coder sign-in; no Coder token reaches the phone.
struct CoderWorkspaceSection: View {
    var projectId: String
    /// The repository linked to the project: a new link changes what a new workspace gets.
    var repo: String = ""

    @Environment(HarnessStore.self) private var store
    @State private var data: JSONValue?
    @State private var error: String?
    @State private var acting: String?
    @State private var template = ""
    @State private var confirmDelete = false

    private static let base = "api/coder-workspace"
    private static let harness = ["x-harness": "1"]
    static let templateLabels: [String: String] = ["docker-node": "Node", "docker-python": "Python", "docker-go": "Go", "docker-universal": "Universal"]

    /// A template of the person's Coder that can hold a project: `{name, displayName, description}`
    /// from coder-devbox 2.2, a bare name from an older plugin.
    struct Template: Hashable {
        var name: String
        var label: String
        var description: String
        static func list(_ v: JSONValue?) -> [Template] {
            (v?.array ?? []).compactMap { t in
                if let n = t.string { return Template(name: n, label: templateLabels[n] ?? n, description: "") }
                guard let n = t["name"]?.string else { return nil }
                let shown = t["displayName"]?.string ?? ""
                return Template(name: n, label: shown.isEmpty ? n : shown, description: t["description"]?.string ?? "")
            }
        }
    }

    /// One of the person's existing workspaces a project can use (coder-devbox 2.2).
    static func workspaceLine(_ w: JSONValue) -> String {
        let name = w["name"]?.string ?? ""
        let template = w["templateDisplayName"]?.string ?? w["template"]?.string ?? ""
        let status = w["status"]?.string ?? ""
        let extra = [template, status].filter { !$0.isEmpty }.joined(separator: ", ")
        return extra.isEmpty ? name : "\(name) (\(extra))"
    }

    private var workspace: JSONValue? { data?["workspace"] }
    private var exists: Bool { workspace?["exists"]?.bool ?? false }
    private var state: String { workspace?["state"]?.string ?? "" }
    private var busy: String? { workspace?["busy"]?.string }
    private var moving: Bool { busy != nil || ["starting", "stopping", "deleting"].contains(state) }

    var body: some View {
        Group {
            if data != nil {
                Section {
                    if exists { existing } else { create }
                    if let e = error ?? workspace?["lastError"]?.string {
                        Text(e).font(Typo.footnote).foregroundStyle(Theme.danger)
                    }
                } header: {
                    HStack {
                        Text("Coder workspace")
                        Spacer()
                        if exists { menu }
                    }
                }
            }
        }
        .task(id: projectId + "|" + repo) { await poll() }
        .confirmationDialog("Delete the workspace \(workspace?["name"]?.string ?? "")?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { Task { await act("delete") } }
        } message: { Text("Its disk goes with it. Work not pushed to GitHub is lost.") }
    }

    // MARK: No workspace yet

    @ViewBuilder private var create: some View {
        let d = data?["defaults"]
        let templates = Template.list(data?["templates"])
        let mine = (data?["workspaces"]?.array ?? []).filter { $0["name"]?.string != nil }
        VStack(alignment: .leading, spacing: Space.s) {
            Text(summary(d, templates)).font(Typo.callout).foregroundStyle(Theme.secondary)
            if templates.isEmpty {
                Text(data?["templatesError"]?.string ?? "Your Coder has no template for a project workspace.")
                    .font(Typo.footnote).foregroundStyle(Theme.danger)
            } else if templates.count <= 4 && templates.allSatisfy({ $0.label.count <= 10 }) {
                Picker("Template", selection: $template) {
                    ForEach(templates, id: \.name) { Text($0.label).tag($0.name) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("coder.template")
            } else {
                // Templates by the name Coder shows: too long or too many for a segmented control.
                HStack {
                    Text("Template").font(Typo.callout)
                    Spacer(minLength: Space.s)
                    Picker("Template", selection: $template) {
                        ForEach(templates, id: \.name) { Text($0.label).tag($0.name) }
                    }
                    .pickerStyle(.menu)
                    .accessibilityIdentifier("coder.template")
                }
            }
            if let t = templates.first(where: { $0.name == template }), !t.description.isEmpty {
                Text(t.description).font(Typo.caption).foregroundStyle(Theme.tertiary)
            }
            Button { Task { await createWorkspace(d) } } label: {
                HStack(spacing: Space.s) {
                    if acting == "create" { RingSpinner(size: 14, color: Theme.onAccent) }
                    Text(acting == "create" ? "Creating" : "Create workspace")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.ds(.primary))
            .disabled(acting != nil || !templates.contains { $0.name == template })
            .accessibilityIdentifier("coder.create")
            if !mine.isEmpty {
                // Or one of the person's existing workspaces: Coder is not changed.
                Menu {
                    ForEach(Array(mine.enumerated()), id: \.offset) { _, w in
                        Button(Self.workspaceLine(w)) { Task { await adopt(w["name"]?.string ?? "") } }
                    }
                } label: {
                    HStack(spacing: Space.s) {
                        if acting == "adopt" { RingSpinner(size: 14, color: Theme.brand) }
                        Text(acting == "adopt" ? "Linking" : "Use one of your existing workspaces")
                    }
                    .frame(maxWidth: .infinity)
                }
                .menuStyle(.button)
                .buttonStyle(.ds(.secondary))
                .disabled(acting != nil)
                .accessibilityIdentifier("coder.adopt")
            }
        }
        .padding(.vertical, Space.xs)
        .onAppear { if template.isEmpty { template = d?["template"]?.string ?? templates.first?.name ?? "" } }
    }

    private func summary(_ d: JSONValue?, _ templates: [Template]) -> String {
        var parts: [String] = []
        let repo = d?["repoUrl"]?.string ?? ""
        parts.append(repo.isEmpty ? "No repository" : repo.replacingOccurrences(of: "https://github.com/", with: "").replacingOccurrences(of: ".git", with: ""))
        if let t = templates.first(where: { $0.name == template }) { parts.append(t.label) }
        parts.append("Claude Code on the Spark")
        var brings: [String] = []
        if data?["context"]?["instructions"]?.bool == true { brings.append("instructions") }
        let files = data?["context"]?["files"]?.array?.count ?? 0
        if files > 0 { brings.append(files == 1 ? "1 file" : "\(files) files") }
        if !(d?["dotfilesUri"]?.string ?? "").isEmpty { brings.append("dotfiles") }
        if !brings.isEmpty { parts.append(brings.joined(separator: ", ")) }
        return parts.joined(separator: " \u{00B7} ")
    }

    // MARK: A workspace

    @ViewBuilder private var existing: some View {
        let w = workspace
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                Circle().fill(dotColor).frame(width: 8, height: 8)
                Text(w?["name"]?.string ?? "").font(Typo.bodyStrong).lineLimit(1)
                Spacer()
                Text(stateLabel).font(Typo.caption).foregroundStyle(Theme.secondary)
            }
            if state != "ready", let steps = w?["steps"]?.array, moving || state == "starting" {
                ForEach(Array(steps.enumerated()), id: \.offset) { _, s in step(s) }
            }
            if let p = w?["progress"], p.object != nil, moving || state == "starting" { progressRow(p) }
            if state == "ready" || state == "scripts_failed" {
                links(w)
                instructionsRow
                if let at = Dates.parse(w?["stopsAt"]) {
                    Text("Stops on its own at \(at.formatted(date: .omitted, time: .shortened))")
                        .font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
            } else if !moving && (state == "stopped" || state == "failed") {
                Button { Task { await act("start") } } label: {
                    Text(state == "failed" ? "Start again" : "Start").frame(maxWidth: .infinity)
                }
                .buttonStyle(.ds(.primary))
                .disabled(acting != nil)
                .accessibilityIdentifier("coder.start")
                instructionsRow
            }
        }
        .padding(.vertical, Space.xs)
    }

    private var dotColor: Color {
        switch state {
        case "ready": Theme.success
        case "failed", "scripts_failed": Theme.danger
        default: moving ? Theme.warn : Theme.tertiary
        }
    }

    private var stateLabel: String {
        if let busy { return busy == "apply" ? "Restarting" : busy.capitalized }
        return ["ready": "Running", "starting": "Starting", "stopping": "Stopping", "deleting": "Deleting", "stopped": "Stopped",
                "failed": "Failed", "scripts_failed": "Running, a script failed"][state] ?? state
    }

    /// What the start does now, the last line Coder logged, and the time so far (coder plugin 1.4).
    private func progressRow(_ p: JSONValue) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(p["step"]?.string ?? "Working").font(Typo.footnoteStrong)
                    Spacer(minLength: 0)
                    if let since = Dates.parse(p["since"]) {
                        Text(SandboxProgressCard.clock(from: since, to: context.date)).font(Typo.footnote.monospacedDigit()).foregroundStyle(Theme.secondary)
                    }
                }
                if let d = p["detail"]?.string, !d.isEmpty {
                    Text(d).font(Typo.codeSmall).foregroundStyle(Theme.secondary).lineLimit(2)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("coder.progress")
    }

    private func step(_ s: JSONValue) -> some View {
        let st = s["state"]?.string ?? "todo"
        return HStack(spacing: Space.s) {
            Group {
                switch st {
                case "done": Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.success)
                case "running": RingSpinner(size: 14, color: Theme.brand)
                case "failed": Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.danger)
                default: Image(systemName: "circle").foregroundStyle(Theme.tertiary)
                }
            }
            .frame(width: 18)
            Text(s["label"]?.string ?? "").font(Typo.callout)
                .foregroundStyle(st == "todo" ? Theme.tertiary : Theme.ink)
        }
    }

    @ViewBuilder private func links(_ w: JSONValue?) -> some View {
        let l = w?["links"]
        HStack(spacing: Space.s) {
            link("VS Code", "chevron.left.forwardslash.chevron.right", l?["vscode"]?.string)
            link("Claude Code", "sparkle", l?["claude"]?.string)
            link("Terminal", "terminal", l?["terminal"]?.string)
        }
    }

    @ViewBuilder private func link(_ title: String, _ symbol: String, _ url: String?) -> some View {
        if let url, let u = URL(string: url) {
            Link(destination: u) {
                VStack(spacing: 4) {
                    Image(systemName: symbol)
                    Text(title).font(Typo.caption).lineLimit(1)
                }
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.sunken, in: RoundedRectangle(cornerRadius: Radius.sm))
            }
            .foregroundStyle(Theme.ink)
            .buttonStyle(.plain)
            .accessibilityIdentifier("coder.link.\(title)")
        }
    }

    @ViewBuilder private var instructionsRow: some View {
        if let current = data?["context"]?["current"]?.bool {
            if current {
                Label("Instructions in sync", systemImage: "checkmark").font(Typo.caption).foregroundStyle(Theme.secondary)
            } else {
                HStack {
                    Label("Instructions changed", systemImage: "exclamationmark.circle").font(Typo.caption).foregroundStyle(Theme.warnText)
                    Spacer()
                    Button(state == "stopped" ? "Apply at start" : "Apply (restart)") { Task { await act(state == "stopped" ? "start" : "apply") } }
                        .font(Typo.calloutStrong)
                        .disabled(acting != nil || busy != nil)
                        .accessibilityIdentifier("coder.apply")
                }
            }
        }
    }

    private var menu: some View {
        Menu {
            if let u = workspace?["links"]?["workspace"]?.string.flatMap(URL.init(string:)) {
                Link(destination: u) { Label("Open in Coder", systemImage: "arrow.up.right.square") }
            }
            if workspace?["status"]?.string == "running" {
                Button { Task { await act("apply") } } label: { Label("Restart with the current instructions", systemImage: "arrow.clockwise") }
                Button { Task { await act("stop") } } label: { Label("Stop", systemImage: "stop") }
            } else {
                Button { Task { await act("start") } } label: { Label("Start", systemImage: "play") }
            }
            Button { Task { await act("forget") } } label: { Label("Unlink from this project", systemImage: "minus.circle") }
            Button(role: .destructive) { confirmDelete = true } label: { Label("Delete", systemImage: "trash") }
        } label: {
            Image(systemName: "ellipsis").padding(.horizontal, Space.xs)
        }
        .disabled(acting != nil || busy != nil)
        .accessibilityLabel("Workspace actions")
    }

    // MARK: Requests

    private func poll() async {
        while !Task.isCancelled {
            await load()
            if data == nil && error == nil { return }
            try? await Task.sleep(for: .seconds(moving ? 3 : 20))
        }
    }

    private func load() async {
        do {
            let v = try await store.rpc.http("GET", "\(Self.base)/state", query: ["projectId": projectId])
            if v["available"]?.bool == true { data = v; error = nil }
        } catch {
            // Not an admin's dsh, or the plugin is off: the routes are absent and nothing shows.
            if data != nil { self.error = error.localizedDescription }
        }
    }

    private func createWorkspace(_ d: JSONValue?) async {
        var choices = d?.object ?? [:]
        choices["template"] = .string(template)
        await send(["action": .string("create"), "choices": .object(choices)], acting: "create")
    }

    private func adopt(_ name: String) async {
        guard !name.isEmpty else { return }
        await send(["action": .string("adopt"), "workspace": .string(name)], acting: "adopt")
    }

    private func act(_ action: String) async {
        await send(["action": .string(action)], acting: action)
    }

    private func send(_ body: [String: JSONValue], acting name: String) async {
        acting = name
        defer { acting = nil }
        var b = body
        b["projectId"] = .string(projectId)
        do {
            let v = try await store.rpc.http("POST", "\(Self.base)/act", json: .object(b), headers: Self.harness, timeout: 120)
            data = v
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
