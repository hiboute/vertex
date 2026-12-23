#if os(iOS)
import SwiftUI

/// Discover > Plugin indexes: the indexes Discover lists plugins from, as the
/// web's Discover sources: each with its title or the error of its last read,
/// Remove, and Add an index (an index file address, or a Git repository with
/// its index file and branch). Saved in the person's dsh Settings.
struct PluginIndexesSheet: View {
    /// After a change: Discover reads its indexes again.
    var changed: () -> Void
    @Environment(HarnessStore.self) private var store
    @State private var indexes: [PluginMarket.Index] = []
    @State private var loading = true
    @State private var saving = false
    @State private var error: String?
    @State private var address = ""
    @State private var path = ""
    @State private var ref = ""
    @State private var removing: PluginMarket.Index?
    @FocusState private var typing: Bool

    private var isGit: Bool { PluginMarket.isGitIndexAddress(address) }

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    if let error { Section { Text(error).foregroundStyle(Theme.danger).textSelection(.enabled) } }
                    Section {
                        if loading && indexes.isEmpty {
                            HStack { Spacer(); ProgressView(); Spacer() }
                        } else if indexes.isEmpty {
                            Text("No plugin index yet. Add one below.").foregroundStyle(Theme.secondary)
                        }
                        ForEach(indexes) { i in row(i) }
                    } header: { Text("Indexes") } footer: {
                        Text("Discover lists the plugins of these indexes, in this order.")
                    }
                    Section {
                        TextField("https://example.com/index.json or a Git repository", text: $address)
                            .focused($typing).autocorrectionDisabled().textInputAutocapitalization(.never)
                            .keyboardType(.URL)
                            .accessibilityIdentifier("plugins.indexes.address")
                        if isGit {
                            TextField("Index file (index.json)", text: $path)
                                .focused($typing).autocorrectionDisabled().textInputAutocapitalization(.never)
                            TextField("Branch or commit (the default branch)", text: $ref)
                                .focused($typing).autocorrectionDisabled().textInputAutocapitalization(.never)
                        }
                        Button { Task { await add() } } label: {
                            HStack {
                                Label(saving ? "Adding…" : "Add index", systemImage: "plus")
                                if saving { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(saving || address.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("plugins.indexes.add")
                    } header: { Text("Add an index") } footer: {
                        Text("Only add indexes you trust: their plugins run with your account's access on the server.")
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .refreshable { await load() }
            .navigationTitle("Plugin indexes").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
            .confirmationDialog("Remove \(removing?.label ?? "this index")?",
                                isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                                titleVisibility: .visible, presenting: removing) { i in
                Button("Remove", role: .destructive) { Task { await remove(i) } }
            } message: { _ in
                Text("Discover stops listing its plugins. Plugins already installed from it stay installed.")
            }
            .task { await load() }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ i: PluginMarket.Index) -> some View {
        HStack(alignment: .top, spacing: Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text(i.label).font(Typo.bodyStrong).lineLimit(2)
                if i.title != nil { Text(i.url).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(2).textSelection(.enabled) }
                if let e = i.error { Text(e).font(Typo.footnote).foregroundStyle(Theme.danger).lineLimit(3) }
            }
            Spacer(minLength: Space.s)
            Button(role: .destructive) { removing = i } label: { Image(systemName: "trash") }
                .buttonStyle(.borderless)
                .disabled(saving)
                .accessibilityLabel("Remove \(i.label)")
                .accessibilityIdentifier("plugins.indexes.remove")
        }
        .swipeActions {
            Button("Remove", role: .destructive) { removing = i }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        #if DEBUG
        if Demo.isOn {
            if indexes.isEmpty {
                indexes = [PluginMarket.Index(url: "git+https://github.com/acme/vertex-plugins.git", title: "Vertex"),
                           PluginMarket.Index(url: "https://plugins.example.com/index.json", title: nil, error: "The index could not be read (HTTP 404).")]
            }
            return
        }
        #endif
        do {
            indexes = try await PluginMarket.indexes(store.rpc)
            error = nil
        } catch let e { error = e.localizedDescription }
    }

    private func add() async {
        guard let url = PluginMarket.indexAddress(address, path: isGit ? path : "", ref: isGit ? ref : "") else {
            error = "Use an https address of an index file, or of a Git repository."
            return
        }
        if await save(indexes.map(\.url) + [url]) {
            address = ""; path = ""; ref = ""
            typing = false
        }
    }

    private func remove(_ i: PluginMarket.Index) async {
        _ = await save(indexes.map(\.url).filter { $0 != i.url })
    }

    /// Saves the list; true when dsh took it.
    private func save(_ urls: [String]) async -> Bool {
        saving = true
        error = nil
        defer { saving = false }
        #if DEBUG
        if Demo.isOn {
            indexes = urls.map { u in indexes.first { $0.url == u } ?? PluginMarket.Index(url: u, title: nil) }
            changed()
            return true
        }
        #endif
        do {
            try await PluginMarket.setIndexes(store.rpc, urls)
            await load()
            changed()
            return true
        } catch let e {
            error = e.localizedDescription
            return false
        }
    }
}
#endif
