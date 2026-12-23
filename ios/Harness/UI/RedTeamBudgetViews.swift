import SwiftUI

/// The Red team screen's sessions, Budget tab and recent jobs, as the web
/// panel (plugins/redteam/redteam/client.js: the sessions card, `BudgetPanel`,
/// `Meter`; index.js `budgetOf`, tools.js `recordJob`).
enum RedTeamBudget {
    /// One meter: what was spent of a ceiling (cases, tokens, minutes).
    struct Row: Identifiable {
        var label: String
        var spent: Double?
        var limit: Double?
        var id: String { label }
        var hasLimit: Bool { (limit ?? 0) > 0 }
        var ratio: Double { hasLimit ? min(1, (spent ?? 0) / (limit ?? 1)) : 0 }
        var remaining: Double? { hasLimit ? max(0, (limit ?? 0) - (spent ?? 0)) : nil }
    }

    /// Cases, tokens and minutes; the ledger keeps time in milliseconds.
    static func rows(spend: JSONValue?, limits: JSONValue?) -> [Row] {
        let ms = spend?["ms"]?.double
        return [
            Row(label: "Cases", spent: spend?["cases"]?.double, limit: limits?["cases"]?.double),
            Row(label: "Tokens", spent: spend?["tokens"]?.double, limit: limits?["tokens"]?.double),
            Row(label: "Minutes", spent: ms.map { $0 / 60_000 }, limit: limits?["minutes"]?.double),
        ]
    }

    /// The total over every campaign (`budget.spent`, `budget.limits`), nil before any spend.
    static func total(_ budget: JSONValue?) -> [Row]? {
        guard let b = budget, b.object != nil else { return nil }
        let spend = b["spend"] ?? b["spent"] ?? b["totals"]
        let limits = b["limits"] ?? b.at("totals.limits")
        guard spend != nil || limits != nil else { return nil }
        return rows(spend: spend, limits: limits)
    }

    static func number(_ v: Double?) -> String {
        guard let v else { return "–" }
        return v.formatted(.number.precision(.fractionLength(0...1)))
    }

    /// A job's time: an ISO date or milliseconds.
    static func time(_ v: JSONValue?) -> String? {
        if let s = v?.string, !s.isEmpty { return Nod.time(s) }
        if let n = v?.double { return Date(timeIntervalSince1970: n / 1000).formatted(date: .abbreviated, time: .shortened) }
        return nil
    }

    /// The Red Team sessions: the `redteam` agent preset, not archived, newest first.
    @MainActor static func sessions(_ store: HarnessStore) -> [SessionSummary] {
        #if DEBUG
        if Demo.isOn { return Demo.redteamSessions }
        #endif
        return store.sessions.values
            .filter { $0.agentPreset == "redteam" && !store.archived.contains($0.id) && !$0.isChild }
            .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
    }
}

/// "Tokens  3,000 / 200,000", its bar and what remains, as the web's meter.
struct RedTeamMeter: View {
    var row: RedTeamBudget.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(row.label).font(Typo.callout)
                Spacer()
                Text("\(RedTeamBudget.number(row.spent)) / \(row.hasLimit ? RedTeamBudget.number(row.limit) : "no ceiling")")
                    .font(Typo.callout).foregroundStyle(Theme.secondary).monospacedDigit()
            }
            if row.hasLimit {
                ProgressView(value: row.ratio).tint(row.ratio >= 1 ? Theme.danger : Theme.brand)
                Text("Remaining: \(RedTeamBudget.number(row.remaining))").font(Typo.caption).foregroundStyle(Theme.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The Red Team sessions: open one, archive one (a running one is stopped first).
struct RedTeamSessionsSection: View {
    var busy: Bool
    var newChat: () -> Void
    var open: (String) -> Void
    @Environment(HarnessStore.self) private var store
    @State private var archiving: SessionSummary?

    var body: some View {
        let rows = RedTeamBudget.sessions(store)
        Section {
            if rows.isEmpty {
                Text("No Red Team session yet. Start one: the agent picks the target in chat, then attacks it.")
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(rows.prefix(40)) { s in
                let running = s.running || store.running.contains(s.id)
                HStack(spacing: Space.s) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.displayTitle).font(Typo.calloutStrong).lineLimit(1)
                        Text("\(s.id) · Updated: \(s.updatedAt.map { Ago.text($0) } ?? "–")")
                            .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
                    }
                    Spacer(minLength: Space.xs)
                    if running { DSBadge(text: "running") }
                    if s.blank { DSBadge(text: "blank", tone: .neutral) }
                    Button("Open") { open(s.id) }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                }
                .disabled(busy)
                .swipeActions { Button("Archive") { archiving = s }.tint(Theme.warn) }
                .contextMenu {
                    Button("Open", systemImage: "arrow.up.right") { open(s.id) }
                    Button("Archive", systemImage: "archivebox") { archiving = s }
                }
                .accessibilityIdentifier("redteam.session.\(s.id)")
            }
            if rows.count > 40 { Text("Showing the first 40 of \(rows.count).").font(Typo.caption).foregroundStyle(Theme.secondary) }
            Button("New Red Team session", action: newChat).disabled(busy)
                .accessibilityIdentifier("redteam.newSession")
        } header: {
            Text("Red Team sessions · \(rows.count)")
        }
        .confirmationDialog(archiveTitle, isPresented: Binding(get: { archiving != nil }, set: { if !$0 { archiving = nil } }),
                            titleVisibility: .visible, presenting: archiving) { s in
            Button("Archive", role: .destructive) {
                #if DEBUG
                if Demo.isOn { return }
                #endif
                Task { await store.archive(s.id, stopActivity: s.running || store.running.contains(s.id)) }
            }
        }
    }

    private var archiveTitle: String {
        guard let s = archiving else { return "" }
        return s.running || store.running.contains(s.id)
            ? "This session is running. Stop it and archive it? It stays restorable from the archived sessions."
            : "Archive this session? It leaves the sidebar and this list, and stays restorable from the archived sessions."
    }
}

#if DEBUG
extension Demo {
    /// The Red team screen's budget and recent jobs, merged into `Demo.redteam`.
    static var redteamMore: [String: JSONValue] {
        [
            "budget": ["spent": ["cases": 4, "tokens": 12000, "ms": 380_000], "limits": ["cases": 20, "tokens": 200_000, "minutes": 15]],
            "jobs": [["id": "job-2", "kind": "attack", "status": "running", "campaignId": "c1", "targetId": "t1", "ran": 4,
                      "at": .string(ISO8601DateFormatter().string(from: Date().addingTimeInterval(-120)))],
                     ["id": "job-1", "kind": "judge", "status": "done", "campaignId": "c1", "targetId": "t1", "ran": 1,
                      "at": .string(ISO8601DateFormatter().string(from: Date().addingTimeInterval(-900)))]],
        ]
    }

    static var redteamSessions: [SessionSummary] {
        [session("rt1", "Attack the Spark chat model", minutesAgo: 3, running: true, mode: "redteam"),
         session("rt2", "Pick a target", minutesAgo: 1500, mode: "redteam")].compactMap(SessionSummary.init)
    }
}
#endif
