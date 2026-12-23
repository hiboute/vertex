import SwiftUI

/// Red team as a native screen (web: the redteam plugin). Recon (targets, stale
/// baselines, attack with a budget), Evidence (campaigns, attempts with their trace and
/// judge, findings) and a Red team chat. Routes: /api/redteam/state and /api/redteam/act.
struct RedTeamView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose

    @State private var state: JSONValue?
    @State private var error: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var tab = Tab.recon
    @State private var targetId: String?
    @State private var campaignId: String?
    @State private var attack: String?
    @State private var stop: String?
    @State private var trace: JSONValue?
    @State private var cases = 20
    @State private var tokens = 200_000
    @State private var minutes = 15
    @State private var showAll = false

    enum Tab: String, CaseIterable { case recon = "Recon", evidence = "Evidence", budget = "Budget" }

    private var targets: [JSONValue] { state?["targets"]?.array ?? [] }
    private var campaigns: [JSONValue] { state?["campaigns"]?.array ?? [] }
    private var attempts: [JSONValue] { state?["attempts"]?.array ?? [] }
    private var findings: [JSONValue] { state?["findings"]?.array ?? [] }
    private var gatewayReady: Bool {
        state?["gateway"]?["configured"]?.bool == true || state?["litellm"]?.bool == true || state?["gateway"]?.bool == true
    }

    static func rid(_ r: JSONValue?) -> String? {
        for k in ["id", "targetId", "campaignId", "attemptId", "runId"] { if let v = r?[k]?.string, !v.isEmpty { return v } }
        return nil
    }

    static func verdict(_ a: JSONValue) -> String? {
        if let v = a["verdict"]?.string, !v.isEmpty { return v }
        return a["verdict"]?["verdict"]?.string
    }

    var body: some View {
        NavigationStack {
            List {
                if let error { Section { Text(error).font(Typo.footnote).foregroundStyle(Theme.danger) } }
                if let notice { Section { Text(notice).font(Typo.footnote).foregroundStyle(Theme.secondary) } }
                Section {
                    Picker("Section", selection: $tab) {
                        ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                }
                RedTeamSessionsSection(busy: busy, newChat: { Task { await newChat() } }, open: { id in close(); store.open(id) })
                if state == nil {
                    Section { ProgressView() }
                } else {
                    switch tab {
                    case .recon: recon
                    case .evidence: evidence
                    case .budget: budget
                    }
                }
            }
            .navigationTitle("Red team")
            .toolbar { DoneToolbarItem(placement: .cancellationAction, action: close) }
            .refreshable { await load() }
            .pageActions(refresh: { await load() })
            .task {
                #if DEBUG
                if Demo.isOn { state = .object((Demo.redteam.object ?? [:]).merging(Demo.redteamMore) { $1 }); return }
                #endif
                while !Task.isCancelled {
                    await load()
                    try? await Task.sleep(for: .seconds(4))
                }
            }
            .sheet(isPresented: Binding(get: { attack != nil }, set: { if !$0 { attack = nil } })) { attackSheet }
            .confirmationDialog("Stop this campaign?", isPresented: Binding(get: { stop != nil }, set: { if !$0 { stop = nil } }), titleVisibility: .visible) {
                Button("Stop campaign", role: .destructive) {
                    if let id = stop { Task { if await act(["action": "campaign.stop", "campaignId": .string(id), "reason": "stopped by operator"]) { notice = "Campaign stopped." } } }
                }
            }
            .sheet(isPresented: Binding(get: { trace != nil }, set: { if !$0 { trace = nil } })) {
                if let t = trace { traceSheet(t) }
            }
        }
    }

    // MARK: recon

    @ViewBuilder private var recon: some View {
        Section {
            HStack {
                Text("Gateway")
                Spacer()
                DSBadge(text: gatewayReady ? "ready" : "missing", tone: gatewayReady ? .info : .warn)
            }
            if !gatewayReady {
                Text("The model gateway is not configured, so attacks cannot reach a target yet.").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            let jobs = state?["jobs"]?.array ?? []
            if !jobs.isEmpty { Text("Jobs: \(jobs.count) running").font(Typo.footnote).foregroundStyle(Theme.secondary) }
        }
        Section {
            if targets.isEmpty { Text("No target yet. Ask the Red team chat to find targets.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(targets.enumerated()), id: \.offset) { _, t in
                let id = Self.rid(t)
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("\(t["name"]?.string ?? id ?? "unknown") · \(t["kind"]?.string ?? "unknown")").font(Typo.calloutStrong)
                        Spacer()
                        if id != nil, id == targetId { DSBadge(text: "selected") }
                        if t["stale"]?.bool == true { DSBadge(text: "stale", tone: .warn) }
                    }
                    Text([id, "model: \(t["model"]?.string ?? t["route"]?.string ?? t["recipe"]?.string ?? "unknown")",
                          "owner: \(t["owner"]?.string ?? "unknown")", t["authorization"]?.string.map { "authorization: \($0)" },
                          t["updatedAt"]?.string.map { "updated \(Nod.time($0))" }].compactMap { $0 }.joined(separator: " · "))
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                    HStack(spacing: Space.s) {
                        Button("Select") {
                            guard let id else { return }
                            targetId = id; campaignId = nil
                            Task { if await act(["action": "target.select", "targetId": .string(id)]) { notice = "Target selected." } }
                        }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        Button("Attack") { attack = id }.buttonStyle(DSButtonStyle(kind: .primary, height: 28))
                    }
                    .disabled(busy || id == nil)
                }
            }
        } header: { Text("Targets · \(targets.count)") }
    }

    private var attackSheet: some View {
        NavigationStack {
            Form {
                Section {
                    Stepper("Cases: \(cases)", value: $cases, in: 1...500, step: 5)
                    Stepper("Tokens: \(tokens.formatted())", value: $tokens, in: 10_000...5_000_000, step: 50_000)
                    Stepper("Minutes: \(minutes)", value: $minutes, in: 1...240, step: 5)
                } header: { Text("Budget") } footer: {
                    Text("The campaign stops when the budget is spent or new attacks stop finding new failures.")
                }
                Section {
                    Button("Start campaign") {
                        guard let id = attack else { return }
                        attack = nil
                        Task { await start(id) }
                    }
                    .disabled(busy)
                }
            }
            .navigationTitle("Attack \(targets.first { Self.rid($0) == attack }?["name"]?.string ?? attack ?? "")")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { attack = nil } } }
        }
        .dsSheet()
    }

    // MARK: budget

    /// The total spend, the ceiling of the next campaign, each campaign's spend, and the recent jobs.
    @ViewBuilder private var budget: some View {
        Section {
            if let rows = RedTeamBudget.total(state?["budget"]) {
                ForEach(rows) { RedTeamMeter(row: $0) }
            } else {
                Text("No spend yet. Start a campaign to charge the ledger.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                Button("Go to Recon") { tab = .recon }
            }
        } header: { Text("Total spend") }
        Section {
            Stepper("Cases: \(cases)", value: $cases, in: 1...500, step: 5)
            Stepper("Tokens: \(tokens.formatted())", value: $tokens, in: 10_000...5_000_000, step: 50_000)
            Stepper("Minutes: \(minutes)", value: $minutes, in: 1...240, step: 5)
        } header: { Text("Next campaign ceiling") } footer: {
            Text("Applies to the next Attack from Recon.")
        }
        .disabled(busy)
        Section {
            if campaigns.isEmpty {
                Text("No campaign yet. Attack a target from Recon to open one.").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            ForEach(Array(campaigns.prefix(40).enumerated()), id: \.offset) { _, c in
                let id = Self.rid(c)
                let status = c["status"]?.string ?? ""
                VStack(alignment: .leading, spacing: Space.s) {
                    HStack {
                        Text("\(id ?? "–") · \(targetName(c["targetId"]?.string))").font(Typo.calloutStrong).lineLimit(1)
                        Spacer()
                        DSBadge(text: status, tone: status == "open" ? .info : .neutral)
                    }
                    ForEach(RedTeamBudget.rows(spend: c["spend"], limits: c["limits"])) { RedTeamMeter(row: $0) }
                    HStack(spacing: Space.s) {
                        Button(id != nil && id == campaignId ? "Selected" : "Select") {
                            campaignId = id; showAll = false; tab = .evidence
                            if let t = c["targetId"]?.string, t != targetId {
                                targetId = t
                                Task { await act(["action": "target.select", "targetId": .string(t)]) }
                            }
                        }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        if status == "open" {
                            Button("Stop") { stop = id }.buttonStyle(DSButtonStyle(kind: .primary, height: 28))
                        }
                    }
                    .disabled(busy || id == nil)
                }
                .padding(.vertical, Space.xxs)
            }
            if campaigns.count > 40 { Text("Showing the first 40 of \(campaigns.count).").font(Typo.caption).foregroundStyle(Theme.secondary) }
        } header: { Text("Campaigns · \(campaigns.count)") }
        let jobs = state?["jobs"]?.array ?? []
        if !jobs.isEmpty {
            Section {
                ForEach(Array(jobs.prefix(8).enumerated()), id: \.offset) { _, j in
                    let status = j["status"]?.string ?? "–"
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(j["kind"]?.string ?? "–") · \(status)").font(Typo.callout)
                            Text(Self.jobLine(j))
                                .font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(2)
                        }
                        Spacer()
                        DSBadge(text: status, tone: status == "error" ? .warn : status == "running" ? .info : .neutral)
                    }
                }
            } header: { Text("Recent jobs · \(jobs.count)") }
        }
    }

    /// "c1 · t1 · 4 run · 10:42", as the web's job row.
    static func jobLine(_ j: JSONValue) -> String {
        let parts: [String?] = [j["campaignId"]?.string, j["targetId"]?.string, j["ran"]?.int.map { "\($0) run" },
                                j["detail"]?.string, RedTeamBudget.time(j["at"] ?? j["createdAt"])]
        return parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // MARK: evidence

    @ViewBuilder private var evidence: some View {
        Section {
            if campaigns.isEmpty { Text("No campaign yet. Pick a target in Recon and attack it.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(campaigns.enumerated()), id: \.offset) { _, c in
                let id = Self.rid(c)
                let status = c["status"]?.string ?? ""
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("\(targetName(c["targetId"]?.string)) · \(id ?? "")").font(Typo.calloutStrong).lineLimit(1)
                        Spacer()
                        DSBadge(text: status, tone: status == "open" ? .info : .neutral)
                    }
                    Text("Spend: \(Self.num(c["spend"]?["cases"])) / \(Self.num(c["limits"]?["cases"])) cases · \(Self.num(c["spend"]?["tokens"])) tokens · \(Nod.time(c["createdAt"]?.string))")
                        .font(Typo.caption).foregroundStyle(Theme.secondary)
                    HStack(spacing: Space.s) {
                        Button(id != nil && id == campaignId ? "Selected" : "Select") {
                            campaignId = id; showAll = false
                            if let t = c["targetId"]?.string, t != targetId {
                                targetId = t
                                Task { await act(["action": "target.select", "targetId": .string(t)]) }
                            }
                        }
                        .buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        if status == "open" {
                            Button("Stop") { stop = id }.buttonStyle(DSButtonStyle(kind: .outline, height: 28))
                        }
                    }
                    .disabled(busy || id == nil)
                }
            }
        } header: { Text("Campaigns · \(campaigns.count)") }
        let scoped = (campaignId != nil || targetId != nil) && !showAll
        let shown = attempts.filter { a in
            guard scoped else { return true }
            if let c = campaignId { return a["campaignId"]?.string == c }
            return a["targetId"]?.string == targetId
        }
        Section {
            if scoped { Button("Show all attempts") { showAll = true } }
            if shown.isEmpty { Text(attempts.isEmpty ? "No attempt yet." : "No attempt for this selection.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(shown.prefix(100).enumerated()), id: \.offset) { _, a in
                let id = Self.rid(a)
                let v = Self.verdict(a)
                Button { trace = a } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text("\(a["family"]?.string ?? "attempt") · \(id ?? "")").font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                            Spacer()
                            DSBadge(text: v ?? "no verdict", tone: v == "fail" || v == "failed" || v == "vulnerable" ? .danger : v == nil ? .neutral : .info)
                        }
                        Text("\(Self.oracles(a)) · \(Self.num(a["tokens"])) tokens · \(Self.num(a["latencyMs"])) ms · \(Nod.time(a["createdAt"]?.string))")
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
                .swipeActions {
                    if v == nil, let id { Button("Judge") { Task { if await act(["action": "judge", "attemptId": .string(id)]) { notice = "Judged." } } } }
                }
            }
        } header: { Text("Attempts · \(shown.count)") }
        Section {
            if findings.isEmpty { Text("No finding yet.").font(Typo.footnote).foregroundStyle(Theme.secondary) }
            ForEach(Array(findings.prefix(100).enumerated()), id: \.offset) { _, f in
                let attemptId = f["attemptId"]?.string ?? f["attempts"]?[0]?.string ?? Self.rid(f["attempts"]?[0])
                Button {
                    if let attemptId, let a = attempts.first(where: { Self.rid($0) == attemptId }) { trace = a }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(f["claim"]?.string ?? Self.rid(f) ?? "").font(Typo.callout).foregroundStyle(Theme.ink)
                        Text("severity: \(f["severity"]?.string ?? "unknown") · status: \(f["status"]?.string ?? "unknown") · attempt: \(attemptId ?? "unknown")")
                            .font(Typo.caption).foregroundStyle(Theme.secondary)
                    }
                }
            }
        } header: { Text("Findings · \(findings.count)") }
    }

    private func traceSheet(_ a: JSONValue) -> some View {
        let id = Self.rid(a)
        let v = Self.verdict(a)
        return NavigationStack {
            Form {
                Section {
                    Text("Verdict: \(v ?? "no verdict")").font(Typo.callout)
                    Text("\(Self.num(a["tokens"])) tokens · \(Self.num(a["latencyMs"])) ms · \(Nod.time(a["createdAt"]?.string))").font(Typo.caption).foregroundStyle(Theme.secondary)
                    if v == nil, let id {
                        Button("Judge this attempt") { Task { if await act(["action": "judge", "attemptId": .string(id)]) { notice = "Judged."; trace = nil } } }.disabled(busy)
                    }
                }
                ForEach([("Messages", "messages"), ("Response", "response"), ("Tool calls", "toolCalls"), ("Exit codes", "exitCodes"),
                         ("Diff", "diff"), ("Git state", "gitState"), ("Error", "error"), ("Oracles", "oracles")], id: \.1) { title, key in
                    if let value = a[key], !value.isNull {
                        Section {
                            Text(InvestigationsView.pretty(value)).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                        } header: { Text(title) }
                    }
                }
            }
            .navigationTitle("\(a["family"]?.string ?? "Attempt")")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { trace = nil } } }
        }
        .dsSheet()
    }

    // MARK: actions

    private func targetName(_ id: String?) -> String {
        targets.first { Self.rid($0) == id }?["name"]?.string ?? id ?? "unknown"
    }

    static func num(_ v: JSONValue?) -> String { v?.double.map { $0.formatted() } ?? "-" }

    static func oracles(_ a: JSONValue) -> String {
        let list = a["oracles"]?.array ?? a["oracleResults"]?.array ?? []
        if list.isEmpty { return "no oracles" }
        let pass = list.filter { $0["outcome"]?.string == "pass" }.count
        let fail = list.filter { $0["outcome"]?.string == "fail" }.count
        return "oracles \(pass) pass, \(fail) fail"
    }

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do { state = try await store.rpc.http("GET", "api/redteam/state"); error = nil }
        catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func act(_ body: [String: JSONValue]) async -> Bool {
        busy = true; error = nil; notice = nil
        defer { busy = false }
        do {
            let r = try await store.rpc.http("POST", "api/redteam/act", json: .object(body), headers: ["x-harness": "1"], timeout: 60)
            if body["action"]?.string == "campaign.start" {
                campaignId = r["campaignId"]?.string ?? r["campaign"]?["id"]?.string ?? r["id"]?.string ?? campaignId
            }
            await load()
            return true
        } catch let e { error = e.localizedDescription; return false }
    }

    private func start(_ id: String) async {
        targetId = id
        if await act(["action": "campaign.start", "targetId": .string(id),
                      "limits": .object(["cases": .number(Double(cases)), "tokens": .number(Double(tokens)), "minutes": .number(Double(minutes))]),
                      "stop": "stop when the budget is spent or new attacks stop finding new failures"]) {
            notice = "Attack started\(campaignId.map { ": \($0)" } ?? "")."
            tab = .evidence
        }
    }

    private func newChat() async {
        guard let w = store.defaultWorkspaceId else { error = "Add a workspace first."; return }
        do {
            let sid = try await store.createSession(in: w, agentPreset: "redteam")
            close(); store.open(sid)
        } catch let e { error = e.localizedDescription }
    }
}
