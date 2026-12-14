import SwiftUI

/// Pinned artifacts and share links, as the Claude apps': the + of a project's right panel
/// lists Scheduled tasks and the artifacts pinned to the project, each opening as a tab with the
/// live page; an artifact is private until it is shared by link. Routes of artifacts/
/// (`api/artifacts/pins`, `/share`); the public page is the gate's `/s/<login>/<token>`.
struct ArtifactPin: Identifiable, Hashable {
    var id: String
    var title: String
    var type: String

    init(id: String, title: String, type: String) {
        self.id = id; self.title = title; self.type = type
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        title = v["title"]?.string ?? "Untitled"
        type = v["type"]?.string ?? "file"
    }
}

/// How an artifact is shared: private, or by a link anyone can open.
struct ArtifactShare: Equatable {
    var isLink: Bool
    var token: String?

    init(isLink: Bool, token: String?) { self.isLink = isLink; self.token = token }

    init(_ v: JSONValue?) {
        isLink = v?["access"]?.string == "link"
        token = v?["token"]?.string
    }

    /// The public address, `<server>/s/<login>/<token>`.
    func url(login: String?) -> URL? {
        guard isLink, let token, let login, !login.isEmpty else { return nil }
        return Config.baseURL.appending(path: "s").appending(path: login).appending(path: token)
    }
}

enum ArtifactPins {
    #if DEBUG
    /// Demo mode: pins and shares kept in memory.
    @MainActor static var demoPins: [String: [ArtifactPin]] = [:]
    @MainActor static var demoShares: [String: ArtifactShare] = [:]
    #endif

    @MainActor static func pins(_ rpc: RPCClient, projectId: String) async throws -> [ArtifactPin] {
        #if DEBUG
        if Demo.isOn { return demoPins[projectId] ?? [] }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/pins", query: ["projectId": projectId])
        return (v["pins"]?.array ?? []).compactMap(ArtifactPin.init)
    }

    @MainActor static func set(_ rpc: RPCClient, projectId: String, id: String, title: String = "", pinned: Bool) async throws -> [ArtifactPin] {
        #if DEBUG
        if Demo.isOn {
            var now = (demoPins[projectId] ?? []).filter { $0.id != id }
            if pinned { now.append(ArtifactPin(id: id, title: title, type: "markdown")) }
            demoPins[projectId] = now
            return now
        }
        #endif
        let v = try await rpc.http("POST", "api/artifacts/pins",
                                   json: .object(["projectId": .string(projectId), "id": .string(id), "pinned": .bool(pinned)]),
                                   headers: ["x-harness": "1"])
        return (v["pins"]?.array ?? []).compactMap(ArtifactPin.init)
    }

    /// The project's artifacts, for "Pin an artifact".
    @MainActor static func projectArtifacts(_ rpc: RPCClient, projectId: String) async throws -> [ArtifactPin] {
        #if DEBUG
        if Demo.isOn { return Demo.projectFiles.map { ArtifactPin(id: $0.id, title: $0.title, type: "markdown") } }
        #endif
        let v = try await rpc.http("GET", "api/artifacts/list", query: ["projectId": projectId])
        return (v["artifacts"]?.array ?? []).compactMap(ArtifactPin.init)
    }

    @MainActor static func share(_ rpc: RPCClient, id: String) async throws -> ArtifactShare {
        #if DEBUG
        if Demo.isOn { return demoShares[id] ?? ArtifactShare(isLink: false, token: nil) }
        #endif
        return ArtifactShare(try await rpc.http("GET", "api/artifacts/share", query: ["id": id])["share"])
    }

    @MainActor static func setShare(_ rpc: RPCClient, id: String, link: Bool) async throws -> ArtifactShare {
        #if DEBUG
        if Demo.isOn {
            let s = link ? (demoShares[id]?.isLink == true ? demoShares[id]! : ArtifactShare(isLink: true, token: "demo" + String(repeating: "x", count: 36))) : ArtifactShare(isLink: false, token: nil)
            demoShares[id] = s
            return s
        }
        #endif
        let v = try await rpc.http("POST", "api/artifacts/share",
                                   json: .object(["id": .string(id), "access": .string(link ? "link" : "private")]),
                                   headers: ["x-harness": "1"])
        return ArtifactShare(v["share"])
    }
}

/// Share, as Claude's: who can open it (Private, Anyone with the link), the link with Copy and
/// the system share sheet, and Stop sharing (the old link stops at once).
struct ArtifactShareView: View {
    var artifactId: String
    var title: String

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var share: ArtifactShare?
    @State private var busy = false
    @State private var copied = false
    @State private var error: String?

    private var link: URL? { share?.url(login: store.account?.login) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    option(link: false, title: "Private", line: "Only you can see it.")
                    option(link: true, title: "Anyone with the link", line: "Opens without signing in. Shows the newest version; your connectors stay off.")
                } header: {
                    Text("Who can open it")
                }
                if let link {
                    Section {
                        Text(link.absoluteString).font(Typo.footnote).foregroundStyle(Theme.secondary).textSelection(.enabled)
                            .accessibilityIdentifier("artifact.share.url")
                        Button(copied ? "Copied" : "Copy link", systemImage: "doc.on.doc") { copy(link) }
                            .accessibilityIdentifier("artifact.share.copy")
                        ShareLink(item: link, subject: Text(title)) { Label("Send the link", systemImage: "square.and.arrow.up") }
                    } footer: {
                        Text("Stopping turns this link off at once. Sharing again makes a new link.")
                    }
                    Section {
                        Button("Stop sharing", role: .destructive) { Task { await set(false) } }
                            .disabled(busy)
                            .accessibilityIdentifier("artifact.share.stop")
                    }
                } else if share?.isLink == true {
                    Section { Text("Sign in again to show the link.").foregroundStyle(Theme.tertiary) }
                }
                if let error { Section { NoticeView(text: error, isError: true) } }
            }
            .navigationTitle("Share artifact")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.accessibilityIdentifier("artifact.share.done") }
            }
            .overlay { if share == nil && error == nil { ProgressView() } }
        }
        .task {
            do { share = try await ArtifactPins.share(store.rpc, id: artifactId) }
            catch { self.error = error.localizedDescription }
        }
        .accessibilityIdentifier("artifact.share")
    }

    private func option(link: Bool, title: String, line: String) -> some View {
        let on = (share?.isLink ?? false) == link && share != nil
        return Button { Task { await set(link) } } label: {
            HStack(alignment: .top, spacing: Space.m) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(on ? Theme.ink : Theme.tertiary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                    Text(line).font(Typo.footnote).foregroundStyle(Theme.tertiary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(busy || share == nil)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(link ? "artifact.share.link" : "artifact.share.private")
    }

    private func set(_ link: Bool) async {
        guard !busy, share?.isLink != link else { return }
        busy = true
        defer { busy = false }
        do { share = try await ArtifactPins.setShare(store.rpc, id: artifactId, link: link); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func copy(_ url: URL) {
        #if os(iOS)
        UIPasteboard.general.url = url
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url.absoluteString, forType: .string)
        #endif
        copied = true
        Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
    }
}

/// "Pin an artifact": the project's artifacts not pinned yet; a tap pins it.
struct ArtifactPinPicker: View {
    var projectId: String
    var pinned: Set<String>
    var picked: (ArtifactPin) -> Void

    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var all: [ArtifactPin]?
    @State private var query = ""
    @State private var error: String?

    private var shown: [ArtifactPin] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return (all ?? []).filter { !pinned.contains($0.id) && (q.isEmpty || $0.title.lowercased().contains(q)) }
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(shown) { a in
                    Button {
                        picked(a)
                        dismiss()
                    } label: {
                        Label(a.title, systemImage: ArtifactKinds.plainSymbol(a.type) ?? ArtifactKinds.symbol(a.type) ?? "doc").foregroundStyle(Theme.ink)
                    }
                    .accessibilityIdentifier("artifact.pick.\(a.id)")
                }
            }
            .overlay {
                if let error {
                    EmptyState("Could not list the artifacts", systemImage: "exclamationmark.triangle", description: Text(error))
                } else if all == nil {
                    ProgressView()
                } else if shown.isEmpty {
                    EmptyState(all?.isEmpty == true ? "No artifacts in this project yet" : "Nothing left to pin", systemImage: "star",
                                           description: Text(all?.isEmpty == true ? "Ask the project chat for a page or a report and it shows here." : "Every artifact of the project is pinned, or none matches."))
                }
            }
            .searchable(text: $query, prompt: "Search the project's artifacts")
            .navigationTitle("Pin an artifact")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .task {
            do { all = try await ArtifactPins.projectArtifacts(store.rpc, projectId: projectId) }
            catch { self.error = error.localizedDescription }
        }
        .accessibilityIdentifier("artifact.pinPicker")
    }
}

/// The pins of one project, read and changed from the panel, the menu and the tabs.
@MainActor @Observable
final class ProjectPinsModel {
    let projectId: String
    private(set) var pins: [ArtifactPin] = []
    var error: String?

    init(projectId: String) { self.projectId = projectId }

    func load(_ store: HarnessStore) async {
        // Pins are the Artifacts plugin's: none without it.
        guard FeatureAvailability.shared.offers(.artifacts) else { pins = []; error = nil; return }
        do { pins = try await ArtifactPins.pins(store.rpc, projectId: projectId); error = nil }
        catch HarnessError.remote(let code, let message) where code == "http-404" {
            FeatureAvailability.shared.note(HarnessError.remote(code: code, message: message), for: .artifacts)
            pins = []
        }
        catch { self.error = error.localizedDescription }
    }

    func pin(_ store: HarnessStore, _ a: ArtifactPin) async {
        do { pins = try await ArtifactPins.set(store.rpc, projectId: projectId, id: a.id, title: a.title, pinned: true) }
        catch { store.report(error) }
    }

    func unpin(_ store: HarnessStore, _ id: String) async {
        do { pins = try await ArtifactPins.set(store.rpc, projectId: projectId, id: id, pinned: false) }
        catch { store.report(error) }
    }
}
