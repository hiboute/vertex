import SwiftUI

/// "Runners & previews" as a native screen (web: runtime-tools): check an environment's
/// readiness, run a bounded command in a session's workspace, start and view app previews,
/// and read the runtime jobs with their retained output.
struct RunnersView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose
    @Environment(\.openURL) private var openURL

    @State private var state: JSONValue?
    @State private var error: String?
    @State private var busy = false
    @State private var environmentId = ""
    @State private var tools = "bash, python3, git"
    @State private var sessionId = ""
    @State private var command = ""
    @State private var previewCommand = ""
    @State private var port = "3000"
    @State private var log: Log?

    struct Log: Identifiable { var id: String; var text: String }

    private var environments: [JSONValue] { state?["environments"]?.array ?? [] }
    private var sessions: [JSONValue] { state?["sessions"]?.array ?? [] }
    private var jobs: [JSONValue] { state?["jobs"]?.array ?? [] }
    private var previews: [JSONValue] { state?["previews"]?.array ?? [] }

    var body: some View {
        NavigationStack {
            PageForm {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                Section {
                    Picker("Environment", selection: $environmentId) {
                        Text("Choose").tag("")
                        ForEach(environments.compactMap { e in e["id"]?.string.map { ($0, e) } }, id: \.0) { id, e in
                            Text("\(e["name"]?.string ?? id) · \(e["kind"]?.string ?? "")").tag(id)
                        }
                    }
                    TextField("Required executables", text: $tools).autocorrectionDisabled()
                    Button(busy ? "Checking…" : "Check readiness") {
                        Task { await act(["action": "preflight", "environmentId": .string(environmentId),
                                          "tools": .array(tools.split(separator: ",").map { .string($0.trimmingCharacters(in: .whitespaces)) }.filter { $0.string?.isEmpty == false })]) }
                    }
                    .disabled(busy || environmentId.isEmpty)
                    ForEach(checks, id: \.0) { _, name, status, message in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(name) · \(status)").font(Typo.calloutStrong)
                                .foregroundStyle(status == "failed" ? Theme.danger : Theme.ink)
                            Text(message).font(Typo.footnote).foregroundStyle(Theme.secondary)
                        }
                    }
                } header: { Text("Environment preflight") }

                Section {
                    sessionPicker
                    TextField("git status --short", text: $command, axis: .vertical).lineLimit(1...6)
                        .font(.system(.callout, design: .monospaced)).autocorrectionDisabled()
                    Button("Run command") {
                        Task { await act(["action": "run", "sessionId": .string(sessionId), "command": .string(command), "timeoutMs": 120000]) }
                    }
                    .disabled(busy || sessionId.isEmpty || command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } header: { Text("Run in a session") } footer: {
                    Text("The session decides the runner and the working directory, with its environment variables.")
                }

                Section {
                    sessionPicker
                    TextField("npm run dev -- --port \"$PORT\" --base \"$VERTEX_PREVIEW_BASE\"", text: $previewCommand, axis: .vertical)
                        .lineLimit(1...4).font(.system(.callout, design: .monospaced)).autocorrectionDisabled()
                    TextField("App port", text: $port)
                    #if os(iOS)
                        .keyboardType(.numberPad)
                    #endif
                    Button("Start preview") {
                        Task { await act(["action": "preview.start", "sessionId": .string(sessionId), "command": .string(previewCommand), "port": .number(Double(Int(port) ?? 3000))]) }
                    }
                    .disabled(busy || sessionId.isEmpty || previewCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } header: { Text("Start an app preview") } footer: {
                    Text("The app gets PORT, HOST and VERTEX_PREVIEW_BASE. Hot reload over WebSocket is not available.")
                }

                Section("App previews") {
                    if previews.isEmpty { Text("No app previews yet.").foregroundStyle(Theme.tertiary) }
                    ForEach(previews.compactMap { p in p["id"]?.string.map { ($0, p) } }, id: \.0) { id, p in
                        let status = p["status"]?.string ?? ""
                        VStack(alignment: .leading, spacing: 4) {
                            Text(p["command"]?.string ?? "").font(.system(.callout, design: .monospaced)).lineLimit(2)
                            Text(status).font(Typo.caption).foregroundStyle(Theme.tertiary)
                            if let e = p["error"]?.string { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger) }
                            HStack {
                                if status == "ready", let raw = p["url"]?.string, let url = URL(string: raw, relativeTo: Config.baseURL) {
                                    Button("View") { openURL(url.absoluteURL) }
                                }
                                if status == "ready" || status == "starting" {
                                    Button("Stop", role: .destructive) { Task { await act(["action": "preview.stop", "id": .string(id)]) } }
                                }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                }

                Section("Runtime jobs") {
                    if jobs.isEmpty { Text("No runtime jobs yet.").foregroundStyle(Theme.tertiary) }
                    ForEach(jobs.compactMap { j in j["id"]?.string.map { ($0, j) } }, id: \.0) { id, j in
                        let status = j["status"]?.string ?? ""
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(j["command"]?.string ?? "").font(.system(.callout, design: .monospaced)).lineLimit(2)
                                Spacer()
                                Text(status).font(Typo.caption).foregroundStyle(Theme.tertiary)
                            }
                            if let e = j["error"]?.string { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger) }
                            if let out = j["output"]?.string, !out.isEmpty {
                                Text(out.suffix(600)).font(.system(.caption, design: .monospaced)).foregroundStyle(Theme.secondary).lineLimit(8)
                            }
                            HStack {
                                if let sid = j["sessionId"]?.string {
                                    Button("Open session") { close(); store.open(sid) }
                                }
                                Button("Full log") { Task { await showLog(id) } }
                                if status == "starting" || status == "running" {
                                    Button("Cancel", role: .destructive) { Task { await act(["action": "cancel", "id": .string(id)]) } }
                                }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Runners & previews")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { DoneToolbarItem(placement: .cancellationAction, action: close) }
            .refreshable { await load() }
            .pageActions(refresh: { await load() })
            .task {
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(4))
                }
            }
            .sheet(item: $log) { l in
                NavigationStack {
                    ScrollView {
                        Text(l.text.isEmpty ? "(no output)" : l.text).font(.system(.caption, design: .monospaced))
                            .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(Space.l)
                    }
                    .navigationTitle("Retained output")
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { log = nil } } }
                }
                .dsSheet()
            }
        }
    }

    private var sessionPicker: some View {
        Picker("Session", selection: $sessionId) {
            Text("Choose").tag("")
            ForEach(sessions.compactMap { s in s["id"]?.string.map { ($0, s) } }, id: \.0) { id, s in
                Text(s["title"]?.string ?? id).lineLimit(1).tag(id)
            }
        }
    }

    private var checks: [(String, String, String, String)] {
        (state?["checks"]?.array ?? []).filter { $0["environmentId"]?.string == environmentId }.flatMap { record in
            (record["checks"]?.array ?? []).enumerated().map { i, c in
                ("\(record["id"]?.string ?? "")-\(i)", c["name"]?.string ?? "", c["status"]?.string ?? "", c["message"]?.string ?? "")
            }
        }
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG && os(macOS)
        if Demo.isOn {
            state = ["environments": [["id": "dev", "name": "Development", "kind": "Local"]],
                     "sessions": [["id": .string(Demo.chatId), "title": "Review changes"]]]
            return
        }
        #endif
        do { state = try await HarnessEnvironments.call { try await store.rpc.http("GET", "api/runtime-tools/state") }; error = nil }
        // No Runners & environments plugin (any more): the page closes (RootView, PadRootView, MacRootView).
        catch let e as HarnessError where FeatureAvailability.isRouteMissing(e) { error = "Install the Runners & environments plugin to get runners." }
        catch HarnessError.remote(let code, _) where code == "http-404" { error = "Runners and previews are not on this server." }
        catch { if state == nil { self.error = error.localizedDescription } }
    }

    private func act(_ body: [String: JSONValue]) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await store.rpc.http("POST", "api/runtime-tools/act", json: .object(body), headers: ["x-harness": "1"], timeout: 150)
            error = nil
        } catch { self.error = error.localizedDescription }
        await load()
    }

    private func showLog(_ id: String) async {
        do {
            let v = try await store.rpc.http("GET", "api/runtime-tools/log", query: ["id": id])
            log = Log(id: id, text: v["job"]?["output"]?.string ?? "")
        } catch { self.error = error.localizedDescription }
    }
}
