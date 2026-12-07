import SwiftUI
import WebKit

// MARK: Sign-in

/// Cloudflare Access for the DGX console in a web view. Once the console's own
/// page loads, its `CF_Authorization` cookie goes to the Keychain and the sheet closes.
struct DGXSignInSheet: View {
    var onDone: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var loading = true

    var body: some View {
        #if os(macOS)
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Sign in to DGX").font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.ink)
                if loading { ProgressView().controlSize(.small) }
            }
            DGXSignInWeb(loading: $loading) { onDone(); dismiss() }
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.hairline, lineWidth: 1))
            HStack { Spacer(); Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).controlSize(.large) }
        }
        .padding(20)
        .frame(width: 760, height: 640)
        .background(Theme.bg)
        #else
        phoneBody
        #endif
    }

    private var phoneBody: some View {
        NavigationStack {
            DGXSignInWeb(loading: $loading) {
                onDone()
                dismiss()
            }
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .top) { if loading { ProgressView().padding() } }
            .navigationTitle("Sign in to DGX").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}

struct DGXSignInWeb: UIViewRepresentable {
    @Binding var loading: Bool
    var onSignedIn: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        let web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.load(URLRequest(url: DGXConsole.base))
        return web
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let parent: DGXSignInWeb
        private var done = false
        init(_ p: DGXSignInWeb) { parent = p }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { parent.loading = true }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.loading = false
            // Only the console's host counts: the Access login pages live on the team domain.
            guard webView.url?.host() == DGXConsole.host else { return }
            let store = webView.configuration.websiteDataStore.httpCookieStore
            Task { @MainActor in
                // The cookie can land a moment after didFinish.
                for _ in 0..<5 where !done {
                    let cookies = await store.allCookies()
                    if let c = cookies.first(where: { $0.name == "CF_Authorization" && DGXConsole.host.hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))) }) {
                        done = true
                        DGXCredentials.saveAccess(jwt: c.value)
                        parent.onSignedIn()
                        return
                    }
                    try? await Task.sleep(for: .milliseconds(400))
                }
            }
        }
    }
}

// MARK: Settings

/// Settings > DGX console: the Access sign-in and the control token, both kept in the Keychain.
struct DGXSettingsSection: View {
    @State private var signedIn = DGXCredentials.access
    @State private var hasToken = DGXCredentials.token != nil
    @State private var tokenField = ""
    @State private var showSignIn = false

    var body: some View {
        Section {
            if let c = signedIn {
                LabeledContent("Signed in", value: c.expires.map { "until " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "yes")
                    .accessibilityIdentifier("dgx.status")
                Button("Sign in again") { showSignIn = true }
                Button("Sign out of DGX", role: .destructive) {
                    DGXCredentials.signOut()
                    signedIn = nil
                }
            } else {
                Button("Sign in to \(DGXConsole.host)") { showSignIn = true }
                    .accessibilityIdentifier("dgx.signIn")
            }
            if hasToken {
                LabeledContent("Control token", value: "Saved")
                Button("Remove control token", role: .destructive) {
                    DGXCredentials.clearToken()
                    hasToken = false
                }
            } else {
                SecureField("Control token", text: $tokenField)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textContentType(.password)
                    .accessibilityIdentifier("dgx.token")
                    .onSubmit(saveToken)
                if !tokenField.isEmpty { Button("Save control token", action: saveToken) }
            }
        } header: {
            Text("DGX console")
        } footer: {
            Text("Recipes with benchmarks, notes and editing come straight from \(DGXConsole.host). Sign in through Cloudflare Access; the control token (the console's SWITCH_TOKEN) is optional. Both stay in this device's Keychain.")
        }
        .sheet(isPresented: $showSignIn) {
            DGXSignInSheet { signedIn = DGXCredentials.access }
        }
    }

    private func saveToken() {
        guard !tokenField.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        DGXCredentials.saveToken(tokenField)
        tokenField = ""
        hasToken = DGXCredentials.token != nil
    }
}

// MARK: Recipe row

/// A recipe as the console's card shows it: tags, Sparks, port and served name,
/// note, status (serving, starting, ready or missing weights), last benchmark,
/// Start per Spark, and Edit / Duplicate / Remove.
struct DGXRecipeRow: View {
    var recipe: DGXConsole.Recipe
    var state: DGXConsole.State
    var start: (String?) -> Void
    var edit: (DGXConsole.Draft.Mode) -> Void
    var remove: () -> Void

    var body: some View {
        let p = recipe
        let serving = state.servingNodes(p.id)
        let starting = state.starting.contains(p.id)
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(alignment: .top) {
                Text(p.label).font(Typo.bodyStrong).lineLimit(2)
                Spacer(minLength: Space.s)
                Menu {
                    Button { edit(.edit) } label: { Label("Edit…", systemImage: "pencil") }
                    Button { edit(.duplicate) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
                    Button(role: p.removal.destructive ? .destructive : nil) { remove() } label: {
                        Label(p.removal.verb, systemImage: p.origin == "page" ? "trash" : p.origin == "edited" ? "arrow.uturn.backward" : "eye.slash")
                    }
                } label: {
                    Image(systemName: "ellipsis").font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.secondary)
                        .frame(width: 36, height: 28).contentShape(Rectangle())
                }
                .menuStyle(.button).buttonStyle(.borderless)
                .accessibilityLabel("More for \(p.label)")
                .accessibilityIdentifier("dgx.recipe.menu.\(p.id)")
            }
            let badges = p.tags.map { SparksView.tagName($0) } + (p.origin == "edited" ? ["Edited"] : p.origin == "page" ? ["Added here"] : [])
            if !badges.isEmpty {
                HStack(spacing: 6) {
                    ForEach(badges.prefix(4), id: \.self) { b in DSBadge(text: b, tone: b == "Red teaming" ? .danger : .neutral) }
                }
            }
            Text(p.details).font(Typo.footnote).foregroundStyle(Theme.secondary)
            if !p.note.isEmpty { Text(p.note).font(Typo.footnote).foregroundStyle(Theme.ink).lineLimit(3) }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                StatusDot(color: !serving.isEmpty || starting ? Theme.success : p.available ? Theme.brand : Theme.warn)
                Text(!serving.isEmpty ? "Serving now on \(serving.joined(separator: " + "))"
                     : starting ? "Starting" : p.missingLine ?? "Ready")
                    .font(Typo.footnote).foregroundStyle(p.available || !serving.isEmpty ? Theme.secondary : Theme.warnText)
            }
            if let b = state.bench[p.id] {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Last benchmark · \(b.ts.formatted(.relative(presentation: .named)))").font(Typo.caption).foregroundStyle(Theme.secondary)
                    Text(b.summary).font(Typo.footnote).monospacedDigit()
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("dgx.recipe.bench.\(p.id)")
            }
            if serving.isEmpty && !starting {
                HStack(spacing: Space.s) {
                    if p.nodes.count > 1 || p.runsOn.count <= 1 {
                        startButton("Start", node: nil, enabled: p.available)
                    } else {
                        ForEach(p.runsOn, id: \.self) { n in startButton("Start on \(n)", node: n, enabled: true) }
                    }
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dgx.recipe.\(p.id)")
    }

    private func startButton(_ title: String, node: String?, enabled: Bool) -> some View {
        Button(title) { start(node) }
            .font(Typo.calloutStrong)
            .padding(.horizontal, Space.m).frame(minHeight: 36)
            .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
            .buttonStyle(.borderless)
            .disabled(!enabled)
    }
}

// MARK: Editor

/// The console's recipe dialog: name, id, note, Sparks, port, served name,
/// health check, tags, required models and start steps.
struct DGXRecipeEditor: View {
    @State var draft: DGXConsole.Draft
    var nodes: [String]
    var save: (DGXConsole.Draft) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    if let error { Text(error).foregroundStyle(Theme.danger).accessibilityIdentifier("dgx.editor.error") }
                    Section {
                        TextField("Name", text: Binding(get: { draft.label }, set: { draft.setLabel($0) }))
                            .accessibilityIdentifier("dgx.editor.name")
                        TextField("id", text: Binding(get: { draft.id }, set: { draft.id = $0; draft.idTouched = true }))
                            .font(.system(.body, design: .monospaced))
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("dgx.editor.id")
                        TextField("Note", text: $draft.note, axis: .vertical).lineLimit(2...6)
                    } footer: { Text("The id is lowercase letters, digits, dots, dashes or underscores.") }
                    Section("Sparks") {
                        ForEach(nodes, id: \.self) { n in
                            Toggle(n, isOn: Binding(get: { draft.nodes.contains(n) }, set: { on in
                                draft.nodes = nodes.filter { $0 == n ? on : draft.nodes.contains($0) }
                            }))
                        }
                        Picker("Health check on", selection: $draft.healthNode) { ForEach(nodes, id: \.self) { Text($0).tag($0) } }
                    }
                    Section("Serving") {
                        LabeledContent("Port") {
                            TextField("8002", value: $draft.port, format: .number.grouping(.never)).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                        }
                        LabeledContent("Served name") {
                            TextField("spark", text: $draft.servedName).multilineTextAlignment(.trailing)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                        }
                        Toggle("Red teaming", isOn: $draft.redTeam)
                        Toggle("Vision", isOn: $draft.vision)
                    }
                    Section {
                        ForEach(draft.requires.indices, id: \.self) { i in
                            VStack(alignment: .leading) {
                                Picker("Spark", selection: $draft.requires[i].node) { ForEach(nodes, id: \.self) { Text($0).tag($0) } }
                                TextField("org/model or model-name-*", text: $draft.requires[i].model).font(.system(.callout, design: .monospaced))
                                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                            }
                        }
                        .onDelete { draft.requires.remove(atOffsets: $0) }
                        Button("Add a model") { draft.requires.append(.init(node: nodes.first ?? "", model: "")) }
                    } header: { Text("Needs these models") } footer: { Text("Start waits until each is on disk.") }
                    Section("Start steps") {
                        ForEach(draft.start.indices, id: \.self) { i in
                            VStack(alignment: .leading) {
                                Picker("Spark", selection: $draft.start[i].node) { ForEach(nodes, id: \.self) { Text($0).tag($0) } }
                                TextField("cd ~/dgx2/recipes/... && ./start.sh", text: $draft.start[i].cmd, axis: .vertical)
                                    .font(.system(.callout, design: .monospaced)).lineLimit(1...5)
                                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                                Stepper("Then wait \(draft.start[i].wait) s", value: $draft.start[i].wait, in: 0...600, step: 5)
                            }
                        }
                        .onDelete { draft.start.remove(atOffsets: $0) }
                        Button("Add a step") { draft.start.append(.init(node: nodes.first ?? "", cmd: "", wait: 5)) }
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle(draft.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        saving = true
                        Task {
                            error = await save(draft)
                            saving = false
                            if error == nil { dismiss() }
                        }
                    }
                    .disabled(saving || draft.label.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("dgx.editor.save")
                }
            }
        }
    }
}
