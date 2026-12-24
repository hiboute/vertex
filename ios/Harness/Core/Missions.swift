import Foundation

/// The missions plugin's routes (`api/missions/state`, `api/missions/act`), as
/// the web's Missions page reads them: missions with their checks, steps,
/// schedule, chain and budget; their runs with steps, waits and evidence;
/// reusable workflows; the night queue; the numbers per mission; the gallery
/// of ready-made missions and the GitHub issue watch.
enum Missions {
    static let statePath = "api/missions/state"
    static let actPath = "api/missions/act"

    // MARK: options

    /// A workspace a mission or a step can run in (`options.workspaces`).
    struct Workspace: Identifiable, Hashable {
        var id: String
        var title: String
    }

    /// A model a step can run on (`options.models`).
    struct Model: Hashable {
        var provider: String
        var model: String
        var name: String?

        init(provider: String, model: String, name: String? = nil) {
            self.provider = provider; self.model = model; self.name = name
        }

        init?(_ v: JSONValue?) {
            guard let v, let model = v["model"]?.string else { return nil }
            self.model = model
            provider = v["provider"]?.string ?? ""
            name = v["name"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        }

        /// The web's `modelKey`: "provider :: model".
        var key: String { "\(provider) :: \(model)" }
        var shortName: String { name ?? model }
        /// The model picker's label: its name and provider, as the web lists it.
        var label: String { name.map { $0 != model ? "\($0) (\(provider))" : "\(model) (\(provider))" } ?? "\(model) (\(provider))" }
        var json: JSONValue { ["provider": .string(provider), "model": .string(model)] }
    }

    // MARK: evidence and budget

    /// The evidence of acceptance checks (`receipt`).
    struct Receipt: Equatable {
        struct Check: Identifiable, Equatable {
            var id: String
            var label: String
            var status: String
            var evidence: String
        }
        var status: String
        var checkedAt: Date?
        var checks: [Check]

        init?(_ v: JSONValue?) {
            guard let v, v.object != nil else { return nil }
            status = v["status"]?.string ?? "unknown"
            checkedAt = Dates.parse(v["checkedAt"])
            checks = (v["checks"]?.array ?? []).enumerated().map { i, c in
                Check(id: c["id"]?.string ?? "check-\(i)", label: c["label"]?.string ?? "Check",
                      status: c["status"]?.string ?? "unknown", evidence: Missions.pretty(c["evidence"]))
            }
        }
    }

    /// Where a run (or a mission, through its last run) stands against its budget (`budgetUse`).
    struct BudgetUse: Equatable {
        var level: String
        var percent: Int
        var text: String
        var paused: Bool
        var untracked: Int
        var warning: String?
        var warningAt: Date?

        init?(_ v: JSONValue?) {
            guard let v, v.object != nil else { return nil }
            level = v["level"]?.string ?? "ok"
            percent = v["percent"]?.int ?? 0
            text = v["text"]?.string ?? ""
            paused = v["paused"]?.bool == true
            untracked = v["untracked"]?.int ?? 0
            warning = v["warning"]?["message"]?.string
            warningAt = Dates.parse(v["warning"]?["at"])
        }

        /// The web's sentence under the bar.
        var sentence: String {
            var s = "Budget: \(text) (\(percent)%)."
            if paused { s += " Paused on budget." } else if level == "warning" { s += " Over 80 percent." } else if level == "exhausted" { s += " Used up." }
            if untracked > 0 {
                s += " The model reported no tokens for \(untracked == 1 ? "one step" : "\(untracked) steps"): only time was counted there."
            }
            return s
        }
    }

    // MARK: missions

    struct Recurrence: Equatable {
        var enabled: Bool
        var kind: String
        var time: String
        var weekday: Int
        var timeZone: String?
        var label: String
        var nextRunAt: Date?
        var lastAt: Date?
        var lastNote: String?

        init?(_ v: JSONValue?) {
            guard let v, v.object != nil else { return nil }
            enabled = v["enabled"]?.bool == true
            kind = v.at("rule.kind")?.string ?? "daily"
            time = v.at("rule.time")?.string ?? "09:00"
            weekday = v.at("rule.weekdays")?[0]?.int ?? 1
            timeZone = v.at("rule.timeZone")?.string
            label = v["label"]?.string ?? ""
            nextRunAt = Dates.parse(v["nextRunAt"])
            lastAt = Dates.parse(v.at("last.scheduledAt"))
            lastNote = v.at("last.note")?.string
        }

        /// "Next run: Mon 3 Mar, 09:00 (Europe/Paris), which is Mon, 08:00 for you."
        var nextRunText: String {
            guard enabled, let at = nextRunAt else { return "" }
            let zone = timeZone.flatMap(TimeZone.init(identifier:))
            var there = at.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())
            if let zone {
                var style = Date.FormatStyle.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute()
                style.timeZone = zone
                there = at.formatted(style)
            }
            let mine = TimeZone.current.identifier
            let here = zone != nil && timeZone != mine ? ", which is \(at.formatted(.dateTime.weekday(.abbreviated).hour().minute())) for you" : ""
            return "Next run: \(there) (\(timeZone ?? "UTC"))\(here)."
        }
    }

    struct Chain: Equatable {
        var afterId: String
        var label: String
        var lastAt: Date?
        var lastNote: String?

        init?(_ v: JSONValue?) {
            guard let v, let afterId = v["afterId"]?.string else { return nil }
            self.afterId = afterId
            label = v["label"]?.string ?? ""
            lastAt = Dates.parse(v.at("last.at"))
            lastNote = v.at("last.note")?.string
        }
    }

    /// A pull request of a mission's coordinated change set (`changes`).
    struct Change: Identifiable, Equatable {
        var id: String
        var repo: String
        var number: Int
        var head: String
        var dependsOn: [String]
        var status: String
        var ready: Bool?
        var evidence: String?

        init(_ v: JSONValue) {
            id = v["id"]?.string ?? ""
            repo = v["repo"]?.string ?? ""
            number = v["number"]?.int ?? 0
            head = v["head"]?.string ?? ""
            dependsOn = v["dependsOn"]?.array?.compactMap(\.string) ?? []
            status = v["status"]?.string ?? "unverified"
            ready = v["ready"]?.bool
            evidence = v["evidence"].flatMap { $0.isNull ? nil : Missions.pretty($0) }
        }
    }

    /// One line of a mission's evidence timeline.
    struct Event: Identifiable, Equatable {
        var id: String
        var at: Date?
        var message: String
        var evidence: String?

        init(_ v: JSONValue, index: Int) {
            id = v["id"]?.string ?? "event-\(index)"
            at = Dates.parse(v["at"])
            message = v["message"]?.string ?? ""
            evidence = v["evidence"].flatMap { $0.isNull ? nil : Missions.pretty($0) }
        }
    }

    struct Mission: Identifiable, Equatable {
        var raw: JSONValue
        var id: String
        var title: String
        var objective: String
        var kind: String
        var status: String
        var revision: JSONValue
        var sessionIds: [String]
        var checksCount: Int
        var receipt: Receipt?
        var changes: [Change]
        var timeline: [Event]
        var budgetUse: BudgetUse?
        var retryOnSecond: Bool
        var recurrence: Recurrence?
        var chain: Chain?
        var followers: [String]
        var sourceKind: String?
        var sourceURL: URL?
        var sourceName: String?
        var sourceFill: String?
        var driftCount: Int?
        var driftProposal: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            raw = v
            self.id = id
            title = v["title"]?.string ?? "Mission"
            objective = v["objective"]?.string ?? ""
            kind = v["kind"]?.string ?? "task"
            status = v["status"]?.string ?? "planned"
            revision = v["revision"] ?? .null
            sessionIds = v["sessionIds"]?.array?.compactMap(\.string) ?? []
            checksCount = v["checks"]?.array?.count ?? 0
            receipt = Receipt(v["receipt"])
            changes = (v["changes"]?.array ?? []).map(Change.init)
            timeline = (v["timeline"]?.array ?? []).enumerated().map { Event($1, index: $0) }
            budgetUse = BudgetUse(v["budgetUse"])
            retryOnSecond = v["retryOnSecond"]?.bool == true
            recurrence = Recurrence(v["recurrence"])
            chain = Chain(v["chain"])
            followers = (v["followers"]?.array ?? []).compactMap { $0["title"]?.string }
            sourceKind = v.at("source.kind")?.string
            sourceURL = v.at("source.url")?.string.flatMap(URL.init(string:))
            if let repo = v.at("source.repo")?.string, let n = v.at("source.number")?.int { sourceName = "\(repo)#\(n)" }
            sourceFill = v.at("source.fill")?.string
            driftCount = v["drift"]?["changes"]?.array?.count
            driftProposal = v["drift"]?["proposal"].map { Missions.pretty($0) }
        }
    }

    // MARK: runs

    /// A run that waits for a person before a step (`run.wait`).
    struct Wait: Equatable {
        var stepId: String
        var askedAt: Date?
        var until: Date?
        var defaultAnswer: String?
        var moreAt: Date?
        var earlyMinutes: Int?

        init?(_ v: JSONValue?) {
            guard let v, let stepId = v["stepId"]?.string else { return nil }
            self.stepId = stepId
            askedAt = Dates.parse(v["askedAt"])
            until = Dates.parse(v["until"])
            defaultAnswer = v["defaultAnswer"]?.string
            moreAt = Dates.parse(v["more"]?["at"])
            earlyMinutes = v["earlyMinutes"]?.int
        }

        /// How long before its limit a wait is told again, or nil: no limit, or a wait shorter than
        /// 5 minutes (the web's `waitEarlyMs`, after gate/wait-soon.mjs).
        var earlySeconds: TimeInterval? {
            guard let until, let asked = askedAt else { return nil }
            let from = moreAt.map { $0 > asked ? $0 : asked } ?? asked
            let length = until.timeIntervalSince(from)
            guard length >= 300 else { return nil }
            if let early = earlyMinutes, early >= 1, TimeInterval(early * 60) < length { return TimeInterval(early * 60) }
            return length < 3000 ? length / 5 : 600
        }
    }

    /// The answer a step that waited was given (`step.go`).
    struct Go: Equatable {
        var answer: String
        var by: String?
        var at: Date?
        var limitMinutes: Int?
        var after: String?
        var movedAt: Date?

        init?(_ v: JSONValue?) {
            guard let v, let answer = v["answer"]?.string else { return nil }
            self.answer = answer
            by = v["by"]?.string
            at = Dates.parse(v["at"])
            limitMinutes = v["limitMinutes"]?.int
            after = v["after"]?.string
            movedAt = Dates.parse(v["movedAt"])
        }

        /// The web's `goText`.
        func text(now: Date) -> String {
            let when = at.map(Missions.stamp) ?? ""
            let minutes = limitMinutes ?? 0, unit = minutes == 1 ? "minute" : "minutes"
            let afterGo: String = switch after ?? "" {
            case "paused": " The run is paused on its budget, and the step was not started."
            case "cancelled": " The run was cancelled, and the step was not started."
            case "trouble": " The step ran into a problem."
            default: ""
            }
            var text: String
            switch answer {
            case "go" where by == "default": text = "Nobody answered within \(minutes) \(unit): Go by default, \(when).\(afterGo)"
            case "go": text = "You said Go, \(when).\(afterGo)"
            case "stop": text = "Not approved: you said Stop, \(when)."
            case "expired": text = "Not approved: no answer within \(minutes) \(unit)."
            default: return ""
            }
            if let movedAt { text += " The limit had been moved by one hour at \(Missions.movedWhen(movedAt, now: now))." }
            return text
        }
    }

    /// One attempt of a step (`step.history`).
    struct Attempt: Identifiable, Equatable {
        var id: Int
        var attempt: Int
        var automatic: Bool
        var model: String
        var outcome: String
        var reason: String?
    }

    struct RunStep: Identifiable, Equatable {
        var id: String
        var title: String
        var status: String
        var role: String?
        var model: Model?
        var prompt: String
        var sessionId: String?
        var sessionIds: [String]
        var waitForGo: Bool
        var go: Go?
        var modelNote: String?
        var history: [Attempt]
        var receipt: Receipt?
        var checksCount: Int

        init(_ v: JSONValue, index: Int) {
            id = v["id"]?.string ?? "step-\(index + 1)"
            title = v["title"]?.string ?? id
            status = v["status"]?.string ?? "pending"
            role = v["role"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            model = Model(v["retryModel"]) ?? Model(v["model"])
            prompt = v["prompt"]?.string ?? ""
            sessionId = v["sessionId"]?.string
            sessionIds = v["sessionIds"]?.array?.compactMap(\.string) ?? []
            waitForGo = v["waitForGo"]?.bool == true
            go = Go(v["go"])
            modelNote = v["modelNote"]?.string
            history = (v["history"]?.array ?? []).enumerated().map { i, a in
                Attempt(id: i, attempt: a["attempt"]?.int ?? i + 1, automatic: a["automatic"]?.bool == true,
                        model: Model(a["model"])?.shortName ?? "default model",
                        outcome: a["outcome"]?.string ?? "", reason: a["reason"]?.string)
            }
            receipt = Receipt(v["receipt"])
            checksCount = v["checks"]?.array?.count ?? 0
        }

        /// Shown once there is something to compare (the web's `Attempts`).
        var showsAttempts: Bool { history.count >= 2 || history.contains { $0.automatic } }
    }

    struct Run: Identifiable, Equatable {
        var raw: JSONValue
        var id: String
        var name: String
        var workflowId: String
        var missionId: String?
        var version: String
        var status: String
        var createdAt: Date?
        var createdKey: String
        var trigger: String?
        var chainedFromTitle: String?
        var chainedLate: Bool
        var error: String?
        var verifiedLaterAt: Date?
        var verifiedLaterWhy: String?
        var wait: Wait?
        var quiet: Bool
        var budgetMinutes: Bool
        var budgetTokens: Bool
        var budgetUse: BudgetUse?
        var pauseKind: String?
        var steps: [RunStep]
        var receipt: Receipt?
        var revision: JSONValue
        var archived: Bool

        init?(_ v: JSONValue, archived: Bool = false) {
            guard let id = v["id"]?.string else { return nil }
            raw = v
            self.id = id
            name = v["name"]?.string ?? "Run"
            workflowId = v["workflowId"]?.string ?? ""
            missionId = v["missionId"]?.string
            version = v["version"].map { $0.string ?? $0.int.map(String.init) ?? "" } ?? ""
            status = v["status"]?.string ?? "queued"
            createdAt = Dates.parse(v["createdAt"])
            createdKey = v["createdAt"]?.string ?? ""
            trigger = v["trigger"]?.string
            chainedFromTitle = v.at("chainedFrom.title")?.string
            chainedLate = v.at("chainedFrom.late")?.bool == true
            error = v["error"]?.string
            verifiedLaterAt = Dates.parse(v.at("verifiedLater.at"))
            verifiedLaterWhy = v.at("verifiedLater.why")?.string
            wait = Wait(v["wait"])
            quiet = v["quiet"]?.bool == true
            budgetMinutes = (v.at("budget.minutes")?.double ?? 0) > 0
            budgetTokens = (v.at("budget.tokens")?.double ?? 0) > 0
            budgetUse = BudgetUse(v["budgetUse"])
            pauseKind = v.at("pause.kind")?.string
            steps = (v["steps"]?.array ?? []).enumerated().map { RunStep($1, index: $0) }
            receipt = Receipt(v["receipt"])
            revision = v["revision"] ?? .null
            self.archived = archived || v["archived"]?.bool == true
        }

        /// The step the run waits for a person on (the web's `waitStepOf`).
        var waitStep: RunStep? {
            guard status == "waiting", let wait else { return nil }
            return steps.first { $0.id == wait.stepId }
        }
        var onBudget: Bool { status == "paused" && pauseKind == "budget" }
        var finished: Bool { ["verified", "unverified", "failed", "cancelled"].contains(status) }
        var canCancel: Bool { ["tonight", "queued", "running", "uncertain", "waiting", "interrupted", "paused"].contains(status) && waitStep == nil }
        var canContinue: Bool { ["waiting", "interrupted"].contains(status) && waitStep == nil }

        /// The steps that need reconciling before the run can go on.
        var unresolved: [RunStep] {
            steps.filter { ["failed", "uncertain", "running"].contains($0.status) || ($0.status == "unverified" && ($0.checksCount > 0 || $0.role == "reviewer")) }
        }

        /// The run's badge, as the web's run card says it.
        var badge: String {
            if status == "tonight" { return "waits for the night" }
            if onBudget { return "paused on budget" }
            if waitStep != nil { return "Waiting for you" }
            return status
        }

        /// "Version 3 · 12 Dec 2026 at 09:00 · started by its schedule".
        var meta: String {
            var s = "Version \(version)"
            if let createdAt { s += " · " + Missions.stamp(createdAt) }
            if trigger == "recurring" { s += " · started by its schedule" }
            if trigger == "chain" {
                s += " · started by a chain, after \"\(chainedFromTitle.flatMap { $0.isEmpty ? nil : $0 } ?? "another mission")\" \(chainedLate ? "was verified after its run ended" : "ended verified")"
            }
            return s
        }
    }

    // MARK: workflows

    struct Input: Equatable {
        var name: String
        var label: String
        var type: String
    }

    struct WorkflowVersion: Identifiable, Equatable {
        var number: Int
        var inputs: [Input]
        var steps: [JSONValue]
        var note: String
        var id: Int { number }
    }

    struct Workflow: Identifiable, Equatable {
        struct Recent: Identifiable, Equatable { var id: String; var status: String; var version: String; var at: Date? }
        var id: String
        var name: String
        var revision: JSONValue
        var versions: [WorkflowVersion]
        var runs: Int
        var ended: Int
        var verified: Int
        var rate: Int?
        var recent: [Recent]

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            name = v["name"]?.string ?? "Workflow"
            revision = v["revision"] ?? .null
            versions = (v["versions"]?.array ?? []).enumerated().map { i, x in
                WorkflowVersion(number: x["number"]?.int ?? i + 1,
                                inputs: (x["inputs"]?.array ?? []).compactMap { f in
                                    f["name"]?.string.map { Input(name: $0, label: f["label"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? $0, type: f["type"]?.string ?? "string") }
                                },
                                steps: x["steps"]?.array ?? [], note: x["note"]?.string ?? "")
            }
            runs = v.at("stats.runs")?.int ?? 0
            ended = v.at("stats.ended")?.int ?? 0
            verified = v.at("stats.verified")?.int ?? 0
            rate = v.at("stats.rate")?.int
            recent = (v.at("stats.recent")?.array ?? []).compactMap { r in
                r["id"]?.string.map { Recent(id: $0, status: (r["status"]?.string ?? "").replacingOccurrences(of: "_", with: " "),
                                             version: r["version"].map { $0.string ?? $0.int.map(String.init) ?? "" } ?? "", at: Dates.parse(r["at"])) }
            }
        }

        var latest: WorkflowVersion? { versions.last }

        /// "3 versions · 2 steps · 1 inputs · note".
        var summary: String {
            guard let last = latest else { return "\(versions.count) versions" }
            var s = "\(versions.count) versions · \(last.steps.count) steps"
            if !last.inputs.isEmpty { s += " · \(last.inputs.count) inputs" }
            if !last.note.isEmpty { s += " · \(last.note)" }
            return s
        }

        var statsText: String {
            if runs == 0 { return "Not run yet." }
            guard let rate else { return "\(runs) \(runs == 1 ? "run" : "runs"), none ended yet." }
            return "\(rate)% verified (\(verified) of \(ended) ended \(ended == 1 ? "run" : "runs"))."
        }
    }

    // MARK: night queue, numbers, gallery, issue watch

    struct Night: Equatable {
        var window: String
        var timeZone: String
        var open: Bool
        var waiting: Int
        var summaryTitle: String?
        var summaryMessage: String?

        init(_ state: JSONValue) {
            let n = state["night"]
            window = n?["window"]?.string ?? "22:00-07:00"
            timeZone = n?["timeZone"]?.string ?? "UTC"
            open = n?["open"]?.bool == true
            waiting = n?["waiting"]?.int ?? 0
            let summary = state["attention"]?.array?.first { $0["kind"]?.string == "night" }
            summaryTitle = summary?["title"]?.string
            summaryMessage = summary?["message"]?.string
        }
    }

    struct WeekCell: Equatable {
        var runs: Int
        var verified: Int
        var timeText: String
        init(_ v: JSONValue?) {
            runs = v?["runs"]?.int ?? 0
            verified = v?["verified"]?.int ?? 0
            timeText = v?["timeText"]?.string ?? ""
        }
        /// The web's `weekCell`.
        func text(change: Int? = nil) -> String {
            guard runs > 0 else { return "no run" }
            var s = "\(runs) \(runs == 1 ? "run" : "runs")"
            if let change, change != 0 { s += " (\(change > 0 ? "+" : "-")\(abs(change)))" }
            s += ", \(verified) verified"
            if !timeText.isEmpty { s += ", \(timeText)" }
            return s
        }
    }

    struct Week: Identifiable, Equatable {
        var id: String
        var label: String
        var runs: Int
        var rate: Int?
        var medianText: String
    }

    struct NumberRow: Identifiable, Equatable {
        var id: String
        var title: String
        var runs: Int
        var ended: Int
        var verified: Int
        var rate: Int?
        var medianMs: Double?
        var medianText: String
        var tokens: Int?
        var untracked: Int
        var weekNow: WeekCell?
        var weekBefore: WeekCell?
        var weekChange: Int
        var weekText: String
        var trend: [Int]
        var trendMax: Int
        var trendText: String
        var weeks: [Week]
        var weeksTotal: Int
        var weeksMax: Int
        var weeksText: String

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            title = v["title"]?.string ?? ""
            runs = v["runs"]?.int ?? 0
            ended = v["ended"]?.int ?? 0
            verified = v["verified"]?.int ?? 0
            rate = v["rate"]?.int
            medianMs = v["medianMs"]?.double
            medianText = v["medianText"]?.string ?? ""
            tokens = v["tokens"]?.int
            untracked = v["untracked"]?.int ?? 0
            let week = v["week"]
            weekNow = week.flatMap { $0.object == nil ? nil : WeekCell($0["now"]) }
            weekBefore = week.flatMap { $0.object == nil ? nil : WeekCell($0["before"]) }
            weekChange = week?["change"]?.int ?? 0
            weekText = week?["text"]?.string ?? ""
            trend = (v.at("trend.counts")?.array ?? []).prefix(60).map { $0.int ?? 0 }
            trendMax = v.at("trend.max")?.int ?? 0
            trendText = v.at("trend.text")?.string ?? "No run."
            weeks = (v.at("weeks.weeks")?.array ?? []).prefix(12).enumerated().map { i, w in
                Week(id: w["from"]?.string ?? "w\(i)", label: w["label"]?.string ?? "", runs: w["runs"]?.int ?? 0,
                     rate: w["rate"]?.int, medianText: w["medianText"]?.string ?? "")
            }
            weeksTotal = v.at("weeks.total")?.int ?? 0
            weeksMax = v.at("weeks.max")?.int ?? 0
            weeksText = v.at("weeks.text")?.string ?? ""
        }

        /// A value the table sorts by; nil sorts last in both directions.
        func value(_ key: String) -> Double? {
            switch key {
            case "runs": Double(runs)
            case "rate": rate.map(Double.init)
            case "medianMs": medianMs
            case "tokens": tokens.map(Double.init)
            default: nil
            }
        }
    }

    struct Numbers: Equatable {
        var days: Int
        var timeZone: String
        var rows: [NumberRow]

        init(_ v: JSONValue?) {
            days = v?["days"]?.int ?? 30
            timeZone = v?["timeZone"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? "UTC"
            rows = (v?["rows"]?.array ?? []).compactMap(NumberRow.init)
        }

        /// The web's `sortRows`: by title, or by a number with the unknown ones last, ties by title.
        static func sorted(_ rows: [NumberRow], by key: String, descending: Bool) -> [NumberRow] {
            func name(_ a: NumberRow, _ b: NumberRow) -> Bool {
                let c = a.title.compare(b.title, options: [.caseInsensitive, .diacriticInsensitive])
                return c == .orderedSame ? a.id < b.id : c == .orderedAscending
            }
            return rows.sorted { a, b in
                if key == "title" { return descending ? name(b, a) : name(a, b) }
                switch (a.value(key), b.value(key)) {
                case (nil, nil): return name(a, b)
                case (nil, _): return false
                case (_, nil): return true
                case let (x?, y?): return x == y ? name(a, b) : (descending ? x > y : x < y)
                }
            }
        }
    }

    struct GalleryCard: Identifiable, Equatable {
        var id: String
        var title: String
        var summary: String
        var group: String
        var fill: String
        var steps: Int
        var review: Bool
        var checks: Int
        var budgetMinutes: Int?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string else { return nil }
            self.id = id
            title = v["title"]?.string ?? id
            summary = v["summary"]?.string ?? ""
            group = v["group"]?.string ?? ""
            fill = v["fill"]?.string ?? ""
            steps = v["steps"]?.int ?? 1
            review = v["review"]?.bool == true
            checks = v["checks"]?.int ?? 0
            budgetMinutes = v.at("budget.minutes")?.int
        }

        var meta: String {
            var s = steps == 1 ? "One step" : "\(steps) steps"
            if review { s += ", the last one a review" }
            if checks > 0 { s += " · " + (checks == 1 ? "one check" : "\(checks) checks") }
            if let budgetMinutes { s += " · budget of \(budgetMinutes) minutes" }
            return s
        }
    }

    struct IssueWatch: Equatable {
        struct Result: Identifiable, Equatable { var repo: String; var ok: Bool; var created: Int; var note: String?; var id: String { repo } }
        var enabled: Bool
        var repos: [String]
        var label: String
        var everyMinutes: Int
        var lastAt: Date?
        var handled: Int
        var results: [Result]

        init?(_ v: JSONValue?) {
            guard let v, v.object != nil else { return nil }
            enabled = v["enabled"]?.bool == true
            repos = v["repos"]?.array?.compactMap(\.string) ?? []
            label = v["label"]?.string ?? ""
            everyMinutes = v["everyMinutes"]?.int ?? 15
            lastAt = Dates.parse(v["lastAt"])
            handled = v["handled"]?.int ?? 0
            results = (v["results"]?.array ?? []).compactMap { r in
                r["repo"]?.string.map { Result(repo: $0, ok: r["ok"]?.bool == true, created: r["created"]?.int ?? 0, note: r["note"]?.string) }
            }
        }

        var summary: String {
            enabled ? "on, \(repos.count) \(repos.count == 1 ? "repository" : "repositories")" : "off"
        }
    }

    // MARK: comparison

    struct Comparison: Equatable {
        struct Row: Identifiable, Equatable { var id: String; var label: String; var a: String; var b: String; var differs: Bool }
        struct Side: Equatable {
            var status: String
            var model: String
            var attempts: Int
            var time: String?
            var tokensText: String?
            var error: String?
            init?(_ v: JSONValue?) {
                guard let v, v.object != nil else { return nil }
                status = v["status"]?.string ?? ""
                model = v["model"]?.string ?? ""
                attempts = v["attempts"]?.int ?? 0
                time = v["time"]?.string
                tokensText = v["tokensText"]?.string
                error = v["error"]?.string
            }
            var detail: String {
                guard attempts > 0 else { return "Not started" }
                var s = "\(model) · \(attempts) \(attempts == 1 ? "attempt" : "attempts")"
                if let time, !time.isEmpty { s += " · \(time)" }
                if let tokensText, !tokensText.isEmpty { s += " · tokens: \(tokensText)" }
                return s
            }
        }
        struct StepRow: Identifiable, Equatable { var id: String; var title: String; var a: Side?; var b: Side?; var differs: [String] }
        struct CheckRow: Identifiable, Equatable { var id: String; var label: String; var a: String?; var b: String?; var differs: Bool }

        var differences: [String]
        var rows: [Row]
        var steps: [StepRow]
        var checks: [CheckRow]
        var both: [String]
        var onlyA: [String]
        var onlyB: [String]
        var anyPullRequest: Bool
        var filename: String
        var markdown: String

        init(_ v: JSONValue) {
            let c = v["comparison"]
            differences = c?["differences"]?.array?.compactMap(\.string) ?? []
            rows = (c?["rows"]?.array ?? []).map { r in
                Row(id: r["key"]?.string ?? UUID().uuidString, label: r["label"]?.string ?? "", a: r["a"]?.string ?? "", b: r["b"]?.string ?? "", differs: r["differs"]?.bool == true)
            }
            steps = (c?["steps"]?.array ?? []).map { s in
                StepRow(id: s["id"]?.string ?? UUID().uuidString, title: s["title"]?.string ?? "", a: Side(s["a"]), b: Side(s["b"]),
                        differs: s["differs"]?.array?.compactMap(\.string) ?? [])
            }
            checks = (c?["checks"]?.array ?? []).map { k in
                CheckRow(id: k["id"]?.string ?? UUID().uuidString, label: k["label"]?.string ?? "", a: k["a"]?.string, b: k["b"]?.string, differs: k["differs"]?.bool == true)
            }
            let prs = c?["pullRequests"]
            both = prs?["both"]?.array?.compactMap(\.string) ?? []
            onlyA = prs?["onlyA"]?.array?.compactMap(\.string) ?? []
            onlyB = prs?["onlyB"]?.array?.compactMap(\.string) ?? []
            anyPullRequest = !(prs?["a"]?.array ?? []).isEmpty || !(prs?["b"]?.array ?? []).isEmpty
            filename = v["filename"]?.string ?? "comparison.md"
            markdown = v["markdown"]?.string ?? ""
        }
    }

    // MARK: the page's state

    struct State {
        var raw: JSONValue
        var now: Date?
        var missions: [Mission]
        var runs: [Run]
        /// Every run, the archived ones too, oldest first: what two runs of one mission are chosen from.
        var allRuns: [Run]
        var workflows: [Workflow]
        var night: Night
        var workspaces: [Workspace]
        var models: [Model]
        var gallery: [GalleryCard]
        var numbers: Numbers
        var issueWatch: IssueWatch?

        init(_ v: JSONValue) {
            raw = v
            now = Dates.parse(v["now"])
            missions = (v["missions"]?.array ?? []).compactMap(Mission.init)
            runs = (v["runs"]?.array ?? []).compactMap { Run($0) }
            let archived = (v["archivedRuns"]?.array ?? []).compactMap { Run($0, archived: true) }
            allRuns = (runs + archived).sorted { $0.createdKey < $1.createdKey }
            workflows = (v["workflows"]?.array ?? []).compactMap(Workflow.init)
            night = Night(v)
            workspaces = (v.at("options.workspaces")?.array ?? []).compactMap { w in
                w["id"]?.string.map { Workspace(id: $0, title: w["title"]?.string ?? w["path"]?.string ?? $0) }
            }
            models = (v.at("options.models")?.array ?? []).compactMap(Model.init)
            gallery = (v["gallery"]?.array ?? []).compactMap(GalleryCard.init)
            numbers = Numbers(v["numbers"])
            issueWatch = IssueWatch(v["issueWatch"])
        }

        func mission(_ id: String) -> Mission? { missions.first { $0.id == id } }
        func run(_ id: String) -> Run? { allRuns.first { $0.id == id } }
        func runs(of missionId: String) -> [Run] { allRuns.filter { $0.missionId == missionId } }
        func workflow(_ id: String) -> Workflow? { workflows.first { $0.id == id } }

        /// The run before this one of the same mission or workflow.
        func previous(_ run: Run) -> Run? {
            guard let i = allRuns.firstIndex(where: { $0.id == run.id }) else { return nil }
            return allRuns[..<i].last { $0.workflowId == run.workflowId }
        }

        /// The badge of a mission in the list, as the web's card says it.
        func badge(_ m: Mission) -> String {
            if m.budgetUse?.paused == true { return "paused on budget" }
            if runs.contains(where: { $0.missionId == m.id && $0.waitStep != nil }) { return "Waiting for you" }
            return m.status
        }

        /// A quiet run of this mission waits: nobody is told, so the list says it.
        func quietWaits(_ m: Mission) -> Bool {
            m.budgetUse?.paused != true && runs.contains { $0.missionId == m.id && $0.quiet && $0.waitStep != nil }
        }
    }

    // MARK: editing

    /// A JSON object edited field by field, the fields the form does not show kept as they are.
    struct Fields: Equatable {
        var values: [String: JSONValue]

        init(_ values: [String: JSONValue] = [:]) { self.values = values }

        func string(_ key: String) -> String {
            switch values[key] {
            case .string(let s)?: s
            case .number(let n)?: n.rounded() == n ? String(Int(n)) : String(n)
            default: ""
            }
        }
        mutating func setString(_ key: String, _ value: String, emptyIs empty: JSONValue? = nil) {
            if value.isEmpty, let empty { values[key] = empty } else { values[key] = .string(value) }
        }
        func bool(_ key: String) -> Bool { values[key]?.bool == true }
        func int(_ key: String) -> Int? { values[key]?.int }
        /// A whole number field: empty is null (the web's `whole`).
        func wholeText(_ key: String) -> String { values[key]?.int.map(String.init) ?? "" }
        mutating func setWhole(_ key: String, _ text: String) {
            let digits = text.filter(\.isNumber)
            values[key] = Int(digits).map { JSONValue.number(Double($0)) } ?? JSONValue.null
        }
    }

    static let checkKinds: [(String, String)] = [
        ("file_exists", "File exists"), ("file_contains", "File contains text"), ("git_clean", "Git worktree is clean"),
        ("http_status", "HTTP endpoint answers"), ("json_equals", "JSON value equals"), ("sha256", "File hash matches"),
    ]

    static let roles: [(String, String)] = [
        ("", "No role"), ("planner", "Planner: writes the plan, changes nothing"),
        ("coder", "Builder: follows the plan"), ("reviewer", "Reviewer: checks the work and gives a verdict"),
    ]

    /// One acceptance check in an editor.
    struct CheckDraft: Identifiable, Equatable {
        var uid = UUID()
        var fields: Fields
        var id: UUID { uid }

        init(_ v: JSONValue) { fields = Fields(v.object ?? [:]) }
        static func new() -> CheckDraft {
            CheckDraft(["id": .string("c-\(Int(Date().timeIntervalSince1970 * 1000))"), "label": "Expected output", "kind": "file_exists", "path": ""])
        }

        var kind: String { fields.string("kind") }
        /// The kinds the picker offers: the editable ones, and the kind of a check made from GitHub as it is.
        var kindOptions: [(String, String)] {
            var options = Missions.checkKinds
            if kind == "github_issue" { options.append(("github_issue", fields.values["task"] != nil ? "Issue checklist item is ticked" : "Issue closed by a merged pull request")) }
            if kind == "github_pr" { options.append(("github_pr", "Pull request")) }
            return options
        }
        var json: JSONValue { .object(fields.values) }
    }

    /// One step in an editor; its checks are edited apart and put back on save.
    struct StepDraft: Identifiable, Equatable {
        var uid = UUID()
        var fields: Fields
        var checks: [CheckDraft]
        var id: UUID { uid }

        init(_ v: JSONValue) {
            var o = v.object ?? [:]
            checks = (o["checks"]?.array ?? []).map(CheckDraft.init)
            o.removeValue(forKey: "checks")
            fields = Fields(o)
        }
        static func new(index: Int) -> StepDraft {
            StepDraft(["id": .string("step-\(index)"), "title": .string("Step \(index)"), "prompt": "", "dependsOn": [], "checks": []])
        }

        var title: String { fields.string("title") }
        var model: Model? { Model(fields.values["model"]) }
        var dependsOnText: String { (fields.values["dependsOn"]?.array ?? []).compactMap(\.string).joined(separator: ", ") }
        mutating func setDependsOn(_ text: String) {
            fields.values["dependsOn"] = .array(text.split(separator: ",").map { JSONValue.string($0.trimmingCharacters(in: .whitespaces)) }.filter { $0.string?.isEmpty == false })
        }
        mutating func setWaitForGo(_ on: Bool) {
            fields.values["waitForGo"] = .bool(on)
            if !on { fields.values["waitLimitMinutes"] = .null; fields.values["waitDefault"] = .null; fields.values["waitEarlyMinutes"] = .null }
        }
        mutating func setWaitLimit(_ text: String) {
            fields.setWhole("waitLimitMinutes", text)
            if fields.int("waitLimitMinutes") == nil { fields.values["waitDefault"] = .null; fields.values["waitEarlyMinutes"] = .null }
        }
        var json: JSONValue {
            var o = fields.values
            o["checks"] = .array(checks.map(\.json))
            return .object(o)
        }
    }

    /// The mission editor's form (the web's `MissionEditor`).
    struct MissionDraft: Equatable {
        var fields: Fields
        var checks: [CheckDraft]
        var steps: [StepDraft]

        init(_ mission: Mission?) {
            guard let m = mission, var o = m.raw.object else {
                fields = Fields(["title": "", "objective": "", "kind": "task"]); checks = []; steps = []
                return
            }
            checks = (o["checks"]?.array ?? []).map(CheckDraft.init)
            let rawSteps = o["steps"]?.array ?? []
            steps = Self.plainStep(m.raw) ? [] : rawSteps.map(StepDraft.init)
            o.removeValue(forKey: "checks"); o.removeValue(forKey: "steps")
            fields = Fields(o)
        }

        /// A mission saved without steps got one step made from its objective. It is edited through the
        /// objective again, or a changed objective would not reach the agent. A step with settings of its
        /// own (another environment, workspace or profile, or its own checks) is kept as it is.
        static func plainStep(_ m: JSONValue) -> Bool {
            guard let steps = m["steps"]?.array, steps.count == 1, let only = steps.first else { return false }
            func same(_ k: String) -> Bool { (only[k] ?? .null).nullIfMissing == (m[k] ?? .null).nullIfMissing }
            return only["id"]?.string == "work" && only["prompt"]?.string == m["objective"]?.string
                && (only["role"]?.string ?? "").isEmpty && (only["model"] ?? .null).isNull && only["waitForGo"]?.bool != true
                && (only["dependsOn"]?.array ?? []).isEmpty
                && same("environmentId") && same("capabilityProfileId") && same("workspaceId") && same("cwd")
                && (only["checks"] ?? .array([])) == (m["checks"] ?? .array([]))
        }

        var budgetMinutes: String { fields.values["budget"]?["minutes"]?.int.map(String.init) ?? "" }
        var budgetTokens: String { fields.values["budget"]?["tokens"]?.int.map(String.init) ?? "" }
        mutating func setBudget(_ key: String, _ text: String) {
            var b = fields.values["budget"]?.object ?? [:]
            let digits = text.filter(\.isNumber)
            b[key] = Int(digits).map { JSONValue.number(Double($0)) } ?? JSONValue.null
            fields.values["budget"] = .object(b)
        }

        var valid: Bool {
            !fields.string("title").trimmingCharacters(in: .whitespaces).isEmpty && !fields.string("objective").trimmingCharacters(in: .whitespaces).isEmpty
        }

        var json: JSONValue {
            var o = fields.values
            o["checks"] = .array(checks.map(\.json))
            o["steps"] = .array(steps.map(\.json))
            return .object(o)
        }
    }

    // MARK: text

    /// "12 Dec 2026 at 09:00", in the time of this device.
    static func stamp(_ d: Date) -> String { d.formatted(date: .abbreviated, time: .shortened) }

    /// "14:05", with the day when it is not today: the moment a limit was moved.
    static func movedWhen(_ at: Date, now: Date) -> String {
        let time = at.formatted(date: .omitted, time: .shortened)
        return Calendar.current.isDate(at, inSameDayAs: now) ? time : "\(time) on \(at.formatted(date: .numeric, time: .omitted))"
    }

    /// How long a wait has left before its limit, and what happens then (the web's `waitLeftText`).
    static func waitLeftText(until: Date?, now: Date, answer: String?) -> String {
        let then = answer == "go" ? "the step starts by itself" : "the run stops"
        guard let until else { return "No limit: it waits until you answer." }
        let s = Int(ceil(until.timeIntervalSince(now)))
        guard s > 0 else { return "The limit has passed: \(then)." }
        let m = Int(ceil(Double(s) / 60)), hours = Int(ceil(Double(m) / 60)), d = hours / 24
        let span: String
        if s < 60 { span = "\(s) s" }
        else if m < 60 { span = "\(m) min" }
        else if m < 1440 { span = "\(m / 60) h" + (m % 60 > 0 ? " \(m % 60) min" : "") }
        else { span = "\(d) \(d == 1 ? "day" : "days")" + (hours % 24 > 0 ? " \(hours % 24) h" : "") }
        return "\(span) left, then \(then)."
    }

    /// "You will be told again 45 minutes before the end.", while that notice is still to come.
    static func waitEarlyText(_ wait: Wait, now: Date) -> String {
        guard let early = wait.earlySeconds, let until = wait.until, now < until.addingTimeInterval(-early) else { return "" }
        let m = max(1, Int((early / 60).rounded())), hours = m / 60, exact = TimeInterval(m * 60) == early
        let span = m < 60 ? "\(m) \(m == 1 ? "minute" : "minutes")" : "\(hours) \(hours == 1 ? "hour" : "hours")" + (m % 60 > 0 ? " \(m % 60) min" : "")
        return "You will be told again \(exact ? "" : "about ")\(span) before the end."
    }

    /// "Moved by one hour at 14:05: the limit is now 15:35."
    static func waitMovedText(_ wait: Wait, now: Date) -> String {
        guard let at = wait.moreAt else { return "" }
        let limit = wait.until.map { ": the limit \(now >= $0 ? "was" : "is now") \(movedWhen($0, now: now))" } ?? ""
        return "Moved by one hour at \(movedWhen(at, now: now))\(limit)."
    }

    /// Evidence as indented JSON, for reading.
    static func pretty(_ v: JSONValue?) -> String {
        guard let v, !v.isNull else { return "" }
        if let s = v.string { return s }
        guard let data = try? JSONSerialization.data(withJSONObject: v.foundation, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed]) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    /// What the person reads for a refused action: a removed run is "gone".
    static func message(_ error: Error) -> String {
        let text = error.localizedDescription
        return text.contains("No such run.") ? "This run is gone." : text
    }
}

extension JSONValue {
    /// The value as Foundation objects, for JSONSerialization.
    fileprivate var foundation: Any {
        switch self {
        case .null: return NSNull()
        case .bool(let b): return b
        case .number(let n): return n
        case .string(let s): return s
        case .array(let a): return a.map(\.foundation)
        case .object(let o): return o.mapValues(\.foundation)
        }
    }

    /// An empty string reads as null: a field the form left empty is the same as one never set.
    fileprivate var nullIfMissing: JSONValue { string == "" ? .null : self }
}
