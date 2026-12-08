import SwiftUI

/// What a session's first message waits for before its first answer (environments'
/// `GET /api/environments/session` → `preparing`): the Git clone picked for it, or the
/// environment's setup script. Nothing to wait for: nil.
struct EnvironmentSetup: Equatable {
    enum Step: String { case waiting, clone, setup }
    var step: Step
    var repo: String?
    var place: String?
    var error: String?

    init?(_ v: JSONValue?) {
        guard let v, !v.isNull, let raw = v["step"]?.string, let step = Step(rawValue: raw) else { return nil }
        self.step = step
        repo = v["repo"]?.string
        place = v["place"]?.string
        error = v["error"]?.string
    }

    init(step: Step, repo: String? = nil, place: String? = nil, error: String? = nil) {
        self.step = step; self.repo = repo; self.place = place; self.error = error
    }

    enum State: Equatable { case done, running, waiting, failed }
    struct Row: Equatable, Identifiable { var id: String; var text: String; var state: State }

    /// The card's lines, as the web's and the Claude app's "Setting up environment":
    /// the place, the clone, the setup script, then the session started.
    func rows(done: Bool) -> [Row] {
        let failed = error != nil
        let cloning = !done && (step == .clone || step == .waiting)
        var rows = [Row(id: "place", text: place.map { "Reached \($0)" } ?? "Set up the cloud workspace", state: .done)]
        if let repo {
            rows.append(Row(id: "clone", text: cloning || failed ? "Cloning \(repo)" : "Cloned \(repo)",
                            state: failed && step == .clone ? .failed : cloning ? .running : .done))
        }
        if step == .setup { rows.append(Row(id: "setup", text: "Running the setup script", state: done ? .done : failed ? .failed : .running)) }
        rows.append(Row(id: "start", text: "Started Vertex", state: done ? .done : .waiting))
        return rows
    }

    @MainActor static func load(_ rpc: RPCClient, sessionId: String) async throws -> EnvironmentSetup? {
        let v = try await HarnessEnvironments.call { try await rpc.http("GET", "api/environments/session", query: ["sessionId": sessionId]) }
        return EnvironmentSetup(v["preparing"])
    }
}

/// Over the composer while the session's first message waits for its place: "Setting up
/// environment" and its steps, then "Initialized session", which folds away.
struct EnvironmentSetupCard: View {
    let sessionId: String
    let running: Bool
    @Environment(HarnessStore.self) private var store
    @State private var setup: EnvironmentSetup?
    @State private var done = false
    @State private var open = true

    var body: some View {
        Group {
            if let setup {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Button { open.toggle() } label: {
                        HStack(spacing: Space.xxs) {
                            Text(done ? "Initialized session" : "Setting up environment")
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold))
                        }
                        .font(Typo.callout).foregroundStyle(Theme.secondary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("environment.setup.title")
                    if open {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            ForEach(setup.rows(done: done)) { row in
                                HStack(spacing: Space.s) {
                                    mark(row.state).frame(width: 14, height: 14)
                                    Text(row.text).font(Typo.callout)
                                        .foregroundStyle(row.state == .waiting ? Theme.tertiary : row.state == .failed ? Theme.danger : Theme.ink)
                                }
                                .accessibilityIdentifier("environment.setup.\(row.id)")
                            }
                            if let error = setup.error {
                                Text("Setup failed: \(error)").font(Typo.footnote).foregroundStyle(Theme.danger)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: Radius.sm).stroke(Theme.hairline))
                    }
                }
                .padding(.horizontal, Space.l).padding(.bottom, Space.s)
                .frame(maxWidth: .infinity, alignment: .leading)
                .transition(.opacity)
            }
        }
        .task(id: "\(sessionId)|\(running)") { await follow() }
    }

    @ViewBuilder private func mark(_ state: EnvironmentSetup.State) -> some View {
        switch state {
        case .done: Image(systemName: "checkmark.circle").font(.system(size: 12)).foregroundStyle(Theme.success)
        case .running: ProgressView().controlSize(.mini)
        case .failed: Image(systemName: "exclamationmark.circle").font(.system(size: 12)).foregroundStyle(Theme.danger)
        case .waiting: Circle().stroke(Theme.hairline, lineWidth: 1.5).frame(width: 10, height: 10)
        }
    }

    /// Asks again every 1.5 s while the first message waits (and for the first seconds after
    /// sending, before the harness has picked it up); once ready, every step checked for 4 s.
    private func follow() async {
        guard running else { return }
        var seen = setup != nil, tries = 0
        while !Task.isCancelled {
            let now = try? await EnvironmentSetup.load(store.rpc, sessionId: sessionId)
            tries += 1
            if let now {
                seen = true
                done = false
                setup = now
                if now.error != nil { return }
            } else if seen {
                done = true
                try? await Task.sleep(for: .seconds(4))
                if !Task.isCancelled { withAnimation { setup = nil; done = false } }
                return
            } else if tries >= 3 {
                return
            }
            try? await Task.sleep(for: .milliseconds(1500))
        }
    }
}
