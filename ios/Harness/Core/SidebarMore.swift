import Foundation
import Observation

/// Short sidebar (vertex-plugins-public plugins/sidebar-more): the pages the
/// person keeps in the sidebar; every other page waits under More. Saved per
/// person on the server, so the phone, the iPad and the laptop match.
///
///   GET  api/sidebar-more/state -> {sidebar: [panel id] | null}
///   POST api/sidebar-more/state <- {sidebar: [panel id] | null}  (null: the default)
///
/// The web reads the choice by panel id (`sidebar.panellist` registration ids);
/// the app knows its pages by kind, so `panelId` maps the kinds the plugins
/// register. A page without a known id stays where the web put it.
@MainActor @Observable
final class SidebarMore {
    static let shared = SidebarMore()

    /// Pages that stay in the sidebar until the person chooses (client.js DEFAULT).
    nonisolated static let defaultSidebar = ["workbench", "missions", "schedules", "automations"]
    /// More's and Customize sidebar's groups, by panel id; a page in none is under Other.
    nonisolated static let groups: [(String, [String])] = [
        ("Work", ["workbench", "projects", "artifacts", "missions", "schedules", "automations", "project-memory"]),
        ("Build", ["runtime-tools", "capability-profiles", "compute-lab", "spark-console", "studio", "train"]),
        ("Lab", ["redteam", "investigation-lab", "voice-studio"]),
    ]

    /// The saved list; nil for the default.
    private(set) var sidebar: [String]?
    /// The choice was read from this server (until then the web's own order is used).
    private(set) var loaded = false

    var shown: Set<String> { Set(sidebar ?? Self.defaultSidebar) }

    /// The panel id the web registers for a page the app draws natively.
    nonisolated static func panelId(_ kind: NavEntry.Kind) -> String? {
        switch kind {
        case .today: "workbench"
        case .projects: "projects"
        case .artifacts: "artifacts"
        case .missions: "missions"
        case .automation: "schedules"
        case .knowledge: "project-memory"
        case .runners: "runtime-tools"
        case .capabilities: "capability-profiles"
        case .compute: "compute-lab"
        case .sparks: "spark-console"
        case .studio: "studio"
        case .train: "train"
        case .redteam: "redteam"
        case .investigations: "investigation-lab"
        case .voice: "voice-studio"
        case .nod: "nod-page"
        case .openbot: "openbot-page"
        case .computer: "computer-page"
        // Plugins never moves; Connectors and web pages have no id the app knows.
        default: nil
        }
    }

    nonisolated static func group(_ id: String) -> String { groups.first { $0.1.contains(id) }?.0 ?? "Other" }
    nonisolated static func rank(_ id: String) -> Int { groups.flatMap(\.1).firstIndex(of: id) ?? 1_000_000 }

    var active: Bool { loaded && FeatureAvailability.shared.offers(.sidebarMore) }

    /// The web's sidebar rows and More rows, rearranged by the saved choice: a
    /// page with a known id goes where the choice says, the others stay.
    func arrange(nav: [NavEntry], more: [NavEntry]) -> (nav: [NavEntry], more: [NavEntry]) {
        guard active else { return (nav, more) }
        let keep = shown
        func inSidebar(_ e: NavEntry, fallback: Bool) -> Bool { Self.panelId(e.kind).map { keep.contains($0) } ?? fallback }
        let fromMore = more.filter { inSidebar($0, fallback: false) }
            .sorted { Self.rank(Self.panelId($0.kind) ?? "") < Self.rank(Self.panelId($1.kind) ?? "") }
        let sidebarRows = nav.filter { inSidebar($0, fallback: true) } + fromMore.filter { e in !nav.contains { $0.title == e.title } }
        let moved = nav.filter { !inSidebar($0, fallback: true) }
        let moreRows = (moved + more.filter { !inSidebar($0, fallback: false) })
            .sorted { Self.rank(Self.panelId($0.kind) ?? "") < Self.rank(Self.panelId($1.kind) ?? "") }
        return (sidebarRows, moreRows)
    }

    /// The pages Customize sidebar lists: those with a known id, by group.
    func pages(_ entries: [NavEntry]) -> [PageGroup] {
        var seen = Set<String>()
        let known = entries.filter { e in
            guard let id = Self.panelId(e.kind), !seen.contains(id) else { return false }
            seen.insert(id)
            return true
        }
        .sorted { Self.rank(Self.panelId($0.kind)!) < Self.rank(Self.panelId($1.kind)!) }
        var out: [PageGroup] = []
        for e in known {
            let g = Self.group(Self.panelId(e.kind)!)
            if let i = out.firstIndex(where: { $0.id == g }) { out[i].entries.append(e) } else { out.append(PageGroup(id: g, entries: [e])) }
        }
        return out
    }

    /// One group of Customize sidebar: Work, Build, Lab or Other.
    struct PageGroup: Identifiable {
        var id: String
        var entries: [NavEntry]
    }

    func isInSidebar(_ e: NavEntry) -> Bool { Self.panelId(e.kind).map { shown.contains($0) } ?? true }

    // MARK: Calls

    func load(_ rpc: RPCClient) async {
        #if DEBUG
        // `-HarnessDemoSidebarMore on|customize`: the demo drawer with the default choice
        // (customize also opens Customize sidebar); other demos keep the web's order.
        if Demo.isOn { loaded = Self.demoMode != nil; return }
        #endif
        guard FeatureAvailability.shared.offers(.sidebarMore) else { return }
        do {
            let v = try await rpc.http("GET", "api/sidebar-more/state")
            sidebar = Self.ids(v)
            loaded = true
        } catch {
            FeatureAvailability.shared.note(error, for: .sidebarMore)
        }
    }

    /// Puts `entry` in the sidebar or under More, and saves the choice.
    func place(_ entry: NavEntry, inSidebar: Bool, rpc: RPCClient) async throws {
        guard let id = Self.panelId(entry.kind) else { return }
        var list = sidebar ?? Self.defaultSidebar
        if inSidebar { if !list.contains(id) { list.append(id) } } else { list.removeAll { $0 == id } }
        try await save(list, rpc: rpc)
    }

    /// Back to the default (Today, Missions, Automation tasks).
    func reset(rpc: RPCClient) async throws { try await save(nil, rpc: rpc) }

    private func save(_ list: [String]?, rpc: RPCClient) async throws {
        let before = sidebar
        sidebar = list
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            let ids: JSONValue = list.map { JSONValue.array($0.map { JSONValue.string($0) }) } ?? JSONValue.null
            let body: JSONValue = .object(["sidebar": ids])
            let v = try await rpc.http("POST", "api/sidebar-more/state", json: body, headers: ["x-harness": "1"])
            sidebar = Self.ids(v)
        } catch {
            sidebar = before
            throw error
        }
    }

    #if DEBUG
    nonisolated static var demoMode: String? { UserDefaults.standard.string(forKey: "HarnessDemoSidebarMore") }
    #endif

    nonisolated static func ids(_ v: JSONValue) -> [String]? {
        v["sidebar"]?.array.map { $0.compactMap(\.string) }
    }
}
