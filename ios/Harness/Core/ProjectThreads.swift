import Foundation
import Observation

/// Projects as Claude's: each project has a project chat (a session of the
/// "coordinator" agent preset) whose agent starts every piece of work as a
/// thread (its own chat or code session), follows it and reports back. The
/// harness side is the `project-threads` module (api/project-threads).

/// The states a thread is listed in, in the order the lists group them.
enum ThreadState: String, CaseIterable, Identifiable {
    case blocked, working, failed, idle, done
    var id: String { rawValue }

    var title: String {
        switch self {
        case .blocked: "Blocked"
        case .working: "Working"
        case .failed: "Failed"
        case .idle: "Idle"
        case .done: "Done"
        }
    }
}

/// A pull request a thread opened or named.
struct ThreadPullRequest: Equatable, Hashable, Identifiable {
    var repo: String
    var number: Int
    var url: URL?
    /// Its GitHub title and state (open, draft, merged, closed), when the harness could read them.
    var title: String = ""
    var state: String = ""
    var id: String { "\(repo)#\(number)" }

    init?(_ v: JSONValue) {
        guard let n = v["number"]?.int else { return nil }
        repo = v["repo"]?.string ?? ""
        number = n
        url = v["url"]?.string.flatMap(URL.init(string:))
        title = v["title"]?.string ?? ""
        state = v["state"]?.string ?? ""
    }
}

/// A thread's step list, as Claude's threads show it: posted and updated by the thread
/// (update_progress), shown as "3/5" next to its title and as a checklist on tap.
struct ThreadProgress: Equatable {
    enum StepState: String { case done, doing, todo }
    struct Step: Equatable, Identifiable {
        var index: Int
        var text: String
        var state: StepState
        var id: Int { index }
    }
    var title: String
    var steps: [Step]

    init?(_ v: JSONValue?) {
        guard let v else { return nil }
        let list = (v["steps"]?.array ?? []).enumerated().compactMap { i, s -> Step? in
            guard let t = s["text"]?.string, !t.isEmpty else { return nil }
            return Step(index: i, text: t, state: StepState(rawValue: s["state"]?.string ?? "") ?? .todo)
        }
        guard !list.isEmpty else { return nil }
        title = v["title"]?.string ?? ""
        steps = list
    }

    var done: Int { steps.filter { $0.state == .done }.count }
    var total: Int { steps.count }
    /// "4/5".
    var count: String { "\(done)/\(total)" }
    /// The step in progress, or the next one.
    var current: String? { (steps.first { $0.state == .doing } ?? steps.first { $0.state == .todo })?.text }
}

/// Which steps the steps card shows: past five steps, the done ones fold behind "Show N more",
/// all but the last one.
enum ThreadStepsFold {
    static let limit = 5

    static func shown(_ steps: [ThreadProgress.Step], unfolded: Bool) -> (steps: [ThreadProgress.Step], hidden: Int) {
        guard !unfolded, steps.count > limit else { return (steps, 0) }
        guard let lastDone = steps.lastIndex(where: { $0.state == .done }) else { return (steps, 0) }
        let kept = steps.enumerated().filter { i, s in s.state != .done || i == lastDone }.map(\.element)
        return (kept, steps.count - kept.count)
    }
}

/// Where a thread runs: the cloud (the harness server), a sandbox, or a computer running Vertex for Mac.
struct ThreadHost: Equatable {
    enum Kind: String { case cloud, sandbox, device, ssh }
    var kind: Kind
    var name: String
    var deviceId: String?
    var path: String?
    /// A move under way, or one that failed in the last half hour (its error says what failed).
    var move: Move?

    struct Move: Equatable {
        var failed: Bool
        var step: String
        var error: String
    }

    static let cloud = ThreadHost(kind: .cloud, name: "Cloud")

    init(kind: Kind, name: String, deviceId: String? = nil, path: String? = nil) {
        self.kind = kind; self.name = name; self.deviceId = deviceId; self.path = path
    }

    init(_ v: JSONValue?) {
        kind = Kind(rawValue: v?["kind"]?.string ?? "") ?? .cloud
        let n = v?["name"]?.string ?? ""
        name = n.isEmpty ? (kind == .cloud ? "Cloud" : kind == .sandbox ? "Sandbox" : "Computer") : n
        deviceId = v?["deviceId"]?.string
        path = v?["path"]?.string
        if let m = v?["move"], let state = m["state"]?.string, state == "running" || state == "failed" {
            move = Move(failed: state == "failed", step: m["step"]?.string ?? "", error: m["error"]?.string ?? "The move failed.")
        }
    }

    /// SF Symbol of the host chip and the Run on menu.
    static func symbol(_ kind: Kind) -> String {
        switch kind {
        case .cloud: return "cloud"
        case .sandbox: return "shippingbox"
        case .device: return "desktopcomputer"
        case .ssh: return "terminal"
        }
    }
    var symbol: String { Self.symbol(kind) }
}

/// A place a thread can run, as `GET /hosts` lists them (the Run on menu).
struct ThreadHostOption: Identifiable, Equatable {
    var id: String
    var kind: ThreadHost.Kind
    var name: String
    var detail: String
    var online: Bool
    var home: String?
    /// The project's setting "Your computer" (false: threads stay off it).
    var allowed: Bool
    var projectFolders: [String]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, !id.isEmpty else { return nil }
        self.id = id
        kind = ThreadHost.Kind(rawValue: v["kind"]?.string ?? "") ?? .cloud
        name = v["name"]?.string ?? id
        detail = v["detail"]?.string ?? ""
        online = v["online"]?.bool ?? (kind != .device)
        home = v["home"]?.string
        allowed = v["allowed"]?.bool ?? true
        projectFolders = (v["projectFolders"]?.array ?? []).compactMap(\.string)
    }

    /// A computer that can take a thread now.
    var usable: Bool { kind != .device || (online && allowed) }
    /// "online", "offline", "off in settings".
    var note: String {
        guard kind == .device else { return "" }
        if !allowed { return "off in settings" }
        return online ? "online" : "offline"
    }
    /// Whether a thread at `host` is here.
    func holds(_ host: ThreadHost) -> Bool {
        switch kind {
        case .device: return host.kind == .device && host.deviceId == id
        default: return host.kind == kind
        }
    }
    /// The folder the Run on prompt starts with: the project's first folder there, else ~/Vertex/<repo>.
    func suggestedFolder(repo: String?) -> String {
        if let f = projectFolders.first {
            if let home, f.hasPrefix(home + "/") { return "~" + f.dropFirst(home.count) }
            return f
        }
        return "~/Vertex/" + (repo?.split(separator: "/").last.map(String.init) ?? "thread")
    }
}

/// One thread of a project, as the server's lists show it.
struct ProjectThread: Identifiable, Equatable {
    enum Kind: String { case chat, code }

    var id: String
    var title: String
    var kind: Kind
    var state: ThreadState
    /// The grey line under the title ("Waiting on you: approve …", the last answer's first line).
    var status: String
    /// "coordinator" or "person".
    var startedBy: String
    var updatedAt: Date?
    var repo: String?
    var pullRequests: [ThreadPullRequest]
    var artifacts: Int
    var resolvedAt: Date?
    var coordinatorId: String?
    var progress: ThreadProgress?
    /// Kept at the top of the Threads list (the thread menu's Pin).
    var pinnedAt: Date?
    /// When the coordinator is to remind the person of this thread.
    var remindAt: Date?
    /// The scheduled task this thread is a run of.
    var scheduledTask: String?
    /// Where it runs (the chip on its row, Run on in its menu).
    var host: ThreadHost = .cloud

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, !id.isEmpty else { return nil }
        progress = ThreadProgress(v["progress"])
        pinnedAt = Dates.parse(v["pinnedAt"])
        remindAt = Dates.parse(v["remindAt"])
        let st = v["scheduledTask"]?.string ?? ""
        scheduledTask = st.isEmpty ? nil : st
        self.id = id
        let t = v["title"]?.string ?? ""
        title = t.isEmpty ? "Untitled thread" : t
        kind = Kind(rawValue: v["kind"]?.string ?? "") ?? .code
        state = ThreadState(rawValue: v["state"]?.string ?? "") ?? .idle
        status = v["status"]?.string ?? ""
        startedBy = v["startedBy"]?.string == "coordinator" ? "coordinator" : "person"
        updatedAt = Dates.parse(v["updatedAt"])
        let r = v["repo"]?.string ?? ""
        repo = r.isEmpty ? nil : r
        pullRequests = (v["pullRequests"]?.array ?? []).compactMap(ThreadPullRequest.init)
        artifacts = max(0, v["artifacts"]?.int ?? 0)
        resolvedAt = Dates.parse(v["resolvedAt"])
        coordinatorId = v["coordinatorId"]?.string
        host = ThreadHost(v["host"])
    }

    var startedByCoordinator: Bool { startedBy == "coordinator" }

    /// The Code tab's grey line: "2/5 · Split the deploy workflow", or the status when it has no steps.
    var codeSubline: String? {
        if let p = progress {
            return [p.count, p.current ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        let s = statusLine
        return s.isEmpty || s == state.title ? nil : s
    }

    /// The Code tab's grey line: what the state asks for, said once ("Waiting for you ·
    /// Waiting on you: approve the write" repeated itself), then what it is doing.
    var codeStatus: [String] {
        let line = codeSubline
        switch state {
        case .blocked:
            guard let line else { return ["Waiting for you"] }
            return line.lowercased().hasPrefix("waiting") ? [line] : ["Waiting for you", line]
        case .failed, .done: return [state.title] + [line].compactMap { $0 }
        default: return [line].compactMap { $0 }
        }
    }

    /// The grey line, or what the state says when the server gave none.
    var statusLine: String {
        if !status.isEmpty { return status }
        switch state {
        case .blocked: return "Waiting on you"
        case .working: return "Working"
        case .failed: return "Stopped on an error"
        default: return ""
        }
    }

    /// "Working · Code · vertex-harness": the subtitle of an open thread.
    var subtitle: String {
        var parts = [state.title, kind == .chat ? "Chat" : "Code"]
        if let repo { parts.append(repo.split(separator: "/").last.map(String.init) ?? repo) }
        return parts.joined(separator: " · ")
    }

    /// "#882": the chips under the row.
    var chips: [String] {
        var out = pullRequests.map { "#\($0.number)" }
        if artifacts > 0 { out.append(artifacts == 1 ? "1 artifact" : "\(artifacts) artifacts") }
        return out
    }

    /// One state's threads, newest first.
    struct Group: Identifiable, Equatable {
        var state: ThreadState
        var threads: [ProjectThread]
        var id: String { state.rawValue }
    }

    /// The threads by state, in the order the lists show them (blocked, working, failed, idle,
    /// done), each newest first; states without a thread are left out.
    static func grouped(_ threads: [ProjectThread]) -> [Group] {
        ThreadState.allCases.compactMap { s in
            let list = threads.filter { $0.state == s }
                .sorted { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
            return list.isEmpty ? nil : Group(state: s, threads: list)
        }
    }
}

/// How many threads of a project are in each state.
struct ThreadCounts: Equatable {
    var blocked = 0, working = 0, failed = 0, idle = 0, done = 0

    init(blocked: Int = 0, working: Int = 0, failed: Int = 0, idle: Int = 0, done: Int = 0) {
        self.blocked = blocked; self.working = working; self.failed = failed; self.idle = idle; self.done = done
    }

    init(_ v: JSONValue?) {
        blocked = v?["blocked"]?.int ?? 0
        working = v?["working"]?.int ?? 0
        failed = v?["failed"]?.int ?? 0
        idle = v?["idle"]?.int ?? 0
        done = v?["done"]?.int ?? 0
    }

    init(_ threads: [ProjectThread]) {
        for t in threads {
            switch t.state {
            case .blocked: blocked += 1
            case .working: working += 1
            case .failed: failed += 1
            case .idle: idle += 1
            case .done: done += 1
            }
        }
    }

    subscript(_ s: ThreadState) -> Int {
        switch s {
        case .blocked: blocked
        case .working: working
        case .failed: failed
        case .idle: idle
        case .done: done
        }
    }

    /// "1 waiting", "3 working", nil when nothing waits or runs: the project chat's Threads pill.
    var pillText: String? {
        if blocked > 0 { return "\(blocked) waiting" }
        if working > 0 { return "\(working) working" }
        return nil
    }
}

/// `GET api/project-threads/project`: the project chat and the threads of one project.
struct ProjectThreadsPage: Equatable {
    var projectId: String
    var projectName: String
    var repo: String?
    /// nil until the project chat is made (coordinator.ensure).
    var coordinatorId: String?
    var counts: ThreadCounts
    var threads: [ProjectThread]

    init?(_ v: JSONValue) {
        guard let p = v["project"], let id = p["id"]?.string else { return nil }
        projectId = id
        projectName = p["name"]?.string ?? "Project"
        let r = p["repo"]?.string ?? ""
        repo = r.isEmpty ? nil : r
        coordinatorId = v["coordinatorId"]?.string
        threads = (v["threads"]?.array ?? []).compactMap(ProjectThread.init)
        counts = v["counts"]?.object != nil ? ThreadCounts(v["counts"]) : ThreadCounts(threads)
    }

    var groups: [ProjectThread.Group] { ProjectThread.grouped(threads) }
}

/// `GET api/project-threads/of`: what a session is to a project.
struct SessionProjectRole: Equatable {
    enum Role: String { case coordinator, thread }
    var role: Role
    var projectId: String
    var projectName: String
    var coordinatorId: String?
    var startedByCoordinator: Bool
    var resolved: Bool
    /// The thread's title, state and steps (threads only).
    var title: String?
    var state: ThreadState?
    var progress: ThreadProgress?

    /// nil for a session that is neither a project chat nor a thread.
    init?(_ v: JSONValue) {
        title = v["title"]?.string
        state = v["state"]?.string.flatMap(ThreadState.init(rawValue:))
        progress = ThreadProgress(v["progress"])
        guard let r = v["role"]?.string.flatMap(Role.init(rawValue:)), let pid = v["projectId"]?.string else { return nil }
        role = r
        projectId = pid
        projectName = v["projectName"]?.string ?? "Project"
        coordinatorId = v["coordinatorId"]?.string
        startedByCoordinator = v["startedBy"]?.string == "coordinator"
        resolved = v["resolved"]?.bool ?? false
    }

    /// "Infra · thread started by the coordinator": the banner at the top of a thread.
    var bannerText: String {
        "\(projectName) · " + (startedByCoordinator ? "thread started by the coordinator" : "thread")
    }
}

/// `GET api/project-threads/summary`: per project, its chat and counts.
struct ProjectThreadsSummary: Equatable {
    struct Entry: Equatable { var coordinatorId: String?; var counts: ThreadCounts }
    var projects: [String: Entry]

    init(_ v: JSONValue) {
        var out: [String: Entry] = [:]
        for (id, p) in v["projects"]?.object ?? [:] {
            out[id] = Entry(coordinatorId: p["coordinatorId"]?.string, counts: ThreadCounts(p["counts"]))
        }
        projects = out
    }
}

/// A "[Thread report]" notice the coordinator was woken with: a user message whose source is
/// the project-threads module. Shown as a compact row, never as a user bubble.
struct ThreadReport: Equatable {
    /// The source's short label ("Fix Safari export: reported", "3 thread reports").
    var summary: String
    /// The whole notice, shown when the row is expanded.
    var text: String

    /// The source kind of the notices (project-threads REPORT_SOURCE).
    static let sourceKind = "project-thread"

    /// "Thread report: <summary>".
    var title: String { summary.isEmpty ? "Thread report" : "Thread report: \(summary)" }
}

/// A start_thread call of the coordinator, shown as a "Started a thread" card.
struct ThreadStart: Identifiable, Equatable {
    /// The tool call id.
    var id: String
    var title: String
    var kind: ProjectThread.Kind
    var repo: String?
    /// The thread's session, from the call's result; nil while the call runs or when it failed.
    var sessionId: String?
    var failed: Bool

    static let toolName = "start_thread"

    /// The tool is the coordinator's (a plain name, or one prefixed by its plugin).
    static func isStartThread(_ name: String) -> Bool {
        name == toolName || name.hasSuffix("__" + toolName) || name.hasSuffix("." + toolName) || name.hasSuffix("/" + toolName)
    }

    init?(_ tool: ToolRow) {
        guard Self.isStartThread(tool.name) else { return nil }
        id = tool.id
        let a = tool.arguments
        var result: JSONValue?
        if let r = tool.result, let d = r.data(using: .utf8) { result = try? JSONValue.parse(d) }
        let t = a["title"]?.string ?? result?["title"]?.string ?? ""
        title = t.isEmpty ? "New thread" : t
        kind = ProjectThread.Kind(rawValue: a["kind"]?.string ?? result?["kind"]?.string ?? "") ?? .code
        let r = a["repo"]?.string ?? result?["repo"]?.string ?? ""
        repo = r.isEmpty ? nil : r
        sessionId = result?["sessionId"]?.string
        failed = tool.isError
    }

    /// The start_thread calls of an activity group, in order.
    static func all(in group: ActivityGroup) -> [ThreadStart] { group.tools.compactMap(ThreadStart.init) }
}

/// The Threads list's filter menu, as the web's.
enum ThreadFilter: String, CaseIterable, Identifiable {
    case all, blocked, working, failed, idle, mine, scheduled, code, chat
    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: "All threads"
        case .blocked: "Waiting on you"
        case .working: "Working"
        case .failed: "Stopped on an error"
        case .idle: "Idle"
        case .mine: "Started by me"
        case .scheduled: "Scheduled runs"
        case .code: "Code"
        case .chat: "Chat"
        }
    }

    func fits(_ t: ProjectThread) -> Bool {
        switch self {
        case .all: true
        case .blocked: t.state == .blocked
        case .working: t.state == .working
        case .failed: t.state == .failed
        case .idle: t.state == .idle
        case .mine: !t.startedByCoordinator
        case .scheduled: t.scheduledTask != nil
        case .code: t.kind == .code
        case .chat: t.kind == .chat
        }
    }

    /// The threads this filter and the search words keep.
    static func apply(_ threads: [ProjectThread], filter: ThreadFilter, query: String) -> [ProjectThread] {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return threads.filter { t in
            filter.fits(t) && (words.isEmpty || "\(t.title) \(t.status) \(t.repo ?? "")".lowercased().contains(words))
        }
    }
}

/// The Threads list's groups, as the web's: Pinned, Waiting on you, Working, Stopped on an error,
/// Idle, each newest first, and the resolved threads apart (the "Resolved" row).
struct ThreadSections: Equatable {
    struct Section: Identifiable, Equatable {
        enum Kind: String { case pinned, blocked, working, failed, idle }
        var kind: Kind
        var threads: [ProjectThread]
        var id: String { kind.rawValue }

        var title: String {
            switch kind {
            case .pinned: "Pinned"
            case .blocked: "Waiting on you"
            case .working: "Working"
            case .failed: "Stopped on an error"
            case .idle: "Idle"
            }
        }
    }
    var sections: [Section]
    var resolved: [ProjectThread]

    init(_ threads: [ProjectThread]) {
        let newest: (ProjectThread, ProjectThread) -> Bool = { ($0.updatedAt ?? .distantPast) > ($1.updatedAt ?? .distantPast) }
        let isResolved: (ProjectThread) -> Bool = { $0.state == .done || $0.resolvedAt != nil }
        let open = threads.filter { !isResolved($0) }
        let pinned = open.filter { $0.pinnedAt != nil }
            .sorted { ($0.pinnedAt ?? .distantPast) > ($1.pinnedAt ?? .distantPast) }
        let rest = open.filter { $0.pinnedAt == nil }
        let byState: [(Section.Kind, ThreadState)] = [(.blocked, .blocked), (.working, .working), (.failed, .failed), (.idle, .idle)]
        var out: [Section] = pinned.isEmpty ? [] : [Section(kind: .pinned, threads: pinned)]
        for (kind, state) in byState {
            let list = rest.filter { $0.state == state }.sorted(by: newest)
            if !list.isEmpty { out.append(Section(kind: kind, threads: list)) }
        }
        sections = out
        resolved = threads.filter(isResolved).sorted { ($0.resolvedAt ?? $0.updatedAt ?? .distantPast) > ($1.resolvedAt ?? $1.updatedAt ?? .distantPast) }
    }
}

/// The times of the thread menu's "Add a reminder", as the web's.
enum ThreadReminder {
    static func choices(now: Date = .now, calendar: Calendar = .current) -> [(String, Date)] {
        var tomorrow = calendar.date(byAdding: .day, value: 1, to: now) ?? now
        tomorrow = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
        let weekday = calendar.component(.weekday, from: now) // Sunday 1 ... Saturday 7
        let ahead = ((2 - weekday) + 7) % 7
        var monday = calendar.date(byAdding: .day, value: ahead == 0 ? 7 : ahead, to: now) ?? now
        monday = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: monday) ?? monday
        return [("In 1 hour", now.addingTimeInterval(3600)), ("In 3 hours", now.addingTimeInterval(3 * 3600)),
                ("Tomorrow, 9:00", tomorrow), ("Next Monday, 9:00", monday)]
    }
}

/// A link to a thread under a reply of the project chat (api/project-threads/links), with what
/// its hover or long press shows.
struct ThreadLink: Identifiable, Equatable {
    var id: String
    var title: String
    var state: ThreadState
    var progress: ThreadProgress?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, !id.isEmpty else { return nil }
        self.id = id
        let t = v["title"]?.string ?? ""
        title = t.isEmpty ? "Thread" : t
        state = ThreadState(rawValue: v["state"]?.string ?? "") ?? .idle
        progress = ThreadProgress(v["progress"])
    }

    /// `{turns: {"3": [...]}}` by turn number.
    static func byTurn(_ v: JSONValue) -> [Int: [ThreadLink]] {
        var out: [Int: [ThreadLink]] = [:]
        for (k, list) in v["turns"]?.object ?? [:] {
            guard let n = Int(k) else { continue }
            let links = (list.array ?? []).compactMap(ThreadLink.init)
            if !links.isEmpty { out[n] = links }
        }
        return out
    }
}

/// The coordinator's emoji under the person's messages (its react tool).
enum ThreadReactions {
    /// The key a message is known by, as the server's messageKey: Markdown link targets dropped,
    /// letters and digits only (any other run becomes one space), trimmed, the first 80 UTF-16 units.
    static func key(_ text: String) -> String {
        let unlinked = text.replacingOccurrences(of: #"\]\([^)]*\)"#, with: " ", options: .regularExpression)
        var out = String.UnicodeScalarView()
        var gap = false
        for u in unlinked.unicodeScalars {
            if isKept(u) {
                if gap && !out.isEmpty { out.append(" ") }
                gap = false
                out.append(u)
            } else { gap = true }
        }
        let kept = String(out)
        let units = Array(kept.utf16.prefix(80))
        return (String(utf16CodeUnits: units, count: units.count)).trimmingCharacters(in: .whitespaces)
    }

    /// \p{L} or \p{N}.
    private static func isKept(_ u: Unicode.Scalar) -> Bool {
        switch u.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
             .decimalNumber, .letterNumber, .otherNumber: return true
        default: return false
        }
    }

    /// The key of one of the coordinator's replies, as the web page reads it from the rendered
    /// message: list numbers are not part of the rendered text, so they are dropped first.
    static func replyKey(_ markdown: String) -> String {
        key(markdown.replacingOccurrences(of: #"(?m)^\s*\d+[.)]\s+"#, with: "", options: .regularExpression))
    }

    /// The person's own marks on the coordinator's messages (`mine`, `replies` of the same answer).
    static func marks(_ v: JSONValue) -> MessageMarks {
        var m = MessageMarks()
        for r in v["mine"]?.array ?? [] {
            if let k = r["key"]?.string, let e = r["emoji"]?.string, !e.isEmpty { m.mine[k, default: []].append(e) }
        }
        for r in v["replies"]?.array ?? [] {
            if let k = r["key"]?.string, let t = r["text"]?.string, !t.isEmpty { m.replies[k, default: []].append(t) }
        }
        return m
    }

    /// `{reactions: [{key, emoji}]}` as key -> emoji.
    static func parse(_ v: JSONValue) -> [String: String] {
        var out: [String: String] = [:]
        for r in v["reactions"]?.array ?? [] {
            if let k = r["key"]?.string, let e = r["emoji"]?.string, !e.isEmpty { out[k] = e }
        }
        return out
    }
}

/// The person's emoji and replies on the coordinator's messages, by message key.
struct MessageMarks: Equatable {
    var mine: [String: [String]] = [:]
    var replies: [String: [String]] = [:]
}

/// One thread as the Threads panel opens it (api/project-threads/thread): its row and conversation.
struct ThreadDetail: Equatable {
    struct Message: Identifiable, Equatable {
        enum Role: String { case brief, user, coordinator, assistant, tools }
        var id: Int
        var role: Role
        var text: String
        var toolCount: Int
        var toolNames: [String]
    }
    var thread: ProjectThread
    var running: Bool
    var messages: [Message]

    init(thread: ProjectThread, running: Bool, messages: [Message]) {
        self.thread = thread
        self.running = running
        self.messages = messages
    }

    init?(_ v: JSONValue) {
        guard let t = v["thread"].flatMap(ProjectThread.init) else { return nil }
        thread = t
        running = v["running"]?.bool ?? false
        messages = (v["messages"]?.array ?? []).enumerated().compactMap { i, m in
            guard let r = Message.Role(rawValue: m["role"]?.string ?? "") else { return nil }
            return Message(id: i, role: r, text: m["text"]?.string ?? "", toolCount: m["count"]?.int ?? 0,
                           toolNames: (m["names"]?.array ?? []).compactMap(\.string))
        }
    }
}

/// A scheduled task of a project (Automations with its projectId): each run is a thread.
struct ProjectScheduledTask: Identifiable, Equatable {
    struct Run: Identifiable, Equatable { var id: String; var sessionId: String?; var status: String; var startedAt: Date? }
    var id: String
    var name: String
    var prompt: String
    var label: String
    var status: String
    var running: Bool
    var nextRunAt: Date?
    var runs: [Run]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Task"
        prompt = v["prompt"]?.string ?? ""
        label = v["label"]?.string ?? ""
        status = v["status"]?.string ?? "active"
        running = v["running"]?.bool ?? false
        nextRunAt = Dates.parse(v["nextRunAt"])
        runs = (v["runs"]?.array ?? []).compactMap { r in
            guard let rid = r["id"]?.string else { return nil }
            return Run(id: rid, sessionId: r["sessionId"]?.string, status: r["status"]?.string ?? "", startedAt: Dates.parse(r["startedAt"]))
        }
    }

    var paused: Bool { status == "paused" }

    /// How often, as the New form picks it (kit/schedule.js kinds).
    enum Kind: String, CaseIterable, Identifiable {
        case hourly, daily, weekdays, weekly, monthly, once
        var id: String { rawValue }
        var title: String {
            switch self {
            case .hourly: "Every hour"
            case .daily: "Every day"
            case .weekdays: "Weekdays"
            case .weekly: "Every week"
            case .monthly: "Every month"
            case .once: "Once"
            }
        }
    }

    /// The schedule object of schedule.create: `{kind, time | minute, weekdays, day, date, timeZone}`.
    static func schedule(kind: Kind, time: Date, weekday: Int, day: Int, date: Date, timeZone: TimeZone = .current) -> JSONValue {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let h = cal.component(.hour, from: time), m = cal.component(.minute, from: time)
        var o: [String: JSONValue] = ["kind": .string(kind.rawValue), "timeZone": .string(timeZone.identifier)]
        if kind == .hourly { o["minute"] = .number(Double(m)) } else { o["time"] = .string(String(format: "%02d:%02d", h, m)) }
        if kind == .weekly { o["weekdays"] = .array([.number(Double(weekday))]) }
        if kind == .monthly { o["day"] = .number(Double(day)) }
        if kind == .once {
            let c = cal.dateComponents([.year, .month, .day], from: date)
            o["date"] = .string(String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1))
        }
        return .object(o)
    }
}

enum ThreadAgo {
    /// "now", "2m", "3h", "1d", "2w": the time at the right of a thread row.
    static func short(_ d: Date?, now: Date = .now) -> String {
        guard let d else { return "" }
        let s = max(0, now.timeIntervalSince(d))
        if s < 60 { return "now" }
        if s < 3600 { return "\(Int(s / 60))m" }
        if s < 86400 { return "\(Int(s / 3600))h" }
        let days = Int(s / 86400)
        if days < 7 { return "\(days)d" }
        if days < 60 { return "\(days / 7)w" }
        return "\(days / 30)mo"
    }
}

enum ProjectThreads {
    private static let base = "api/project-threads"
    private static let harness = ["x-harness": "1"]

    /// The project chat's id and the project's threads.
    static func project(_ rpc: RPCClient, projectId: String) async throws -> ProjectThreadsPage {
        #if DEBUG
        if Demo.isOn, let p = Demo.threadsPage(projectId) { return p }
        #endif
        let v = try await rpc.http("GET", "\(base)/project", query: ["projectId": projectId])
        guard let page = ProjectThreadsPage(v) else { throw HarnessError.badResponse("project-threads/project") }
        return page
    }

    /// The project chat's session, made the first time.
    static func ensureCoordinator(_ rpc: RPCClient, projectId: String) async throws -> String {
        #if DEBUG
        if Demo.isOn { return Demo.coordinatorId }
        #endif
        let v = try await act(rpc, ["action": "coordinator.ensure", "projectId": .string(projectId)])
        guard let sid = v["sessionId"]?.string else { throw HarnessError.badResponse("coordinator.ensure") }
        return sid
    }

    /// Starts a thread the person asked for (not through the coordinator); answers its session.
    static func newThread(_ rpc: RPCClient, projectId: String, kind: ProjectThread.Kind, prompt: String, title: String = "", host: String? = nil, folder: String? = nil) async throws -> String {
        #if DEBUG
        if Demo.isOn { return Demo.threadIds.first ?? Demo.chatId }
        #endif
        var body: [String: JSONValue] = ["action": "thread.new", "projectId": .string(projectId),
                                         "kind": .string(kind.rawValue), "prompt": .string(prompt)]
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { body["title"] = .string(t) }
        if let host, host != "cloud" { body["host"] = .string(host) }
        if let folder = folder?.trimmingCharacters(in: .whitespacesAndNewlines), !folder.isEmpty { body["folder"] = .string(folder) }
        let v = try await act(rpc, body)
        guard let sid = v["sessionId"]?.string else { throw HarnessError.badResponse("thread.new") }
        return sid
    }

    /// Where the threads of a project can run.
    static func hosts(_ rpc: RPCClient, projectId: String) async throws -> [ThreadHostOption] {
        #if DEBUG
        if Demo.isOn { return [ThreadHostOption(.object(["id": "cloud", "kind": "cloud", "name": "Cloud", "online": true]))!,
                               ThreadHostOption(.object(["id": "mac-mini", "kind": "device", "name": "Mac mini", "online": true, "home": "/Users/ada"]))!] }
        #endif
        let v = try await rpc.http("GET", "\(base)/hosts", query: ["projectId": projectId])
        return (v["hosts"]?.array ?? []).compactMap(ThreadHostOption.init)
    }

    /// Moves a thread to the cloud or a computer (`to`: "cloud" or the computer's id), keeping its conversation.
    /// Answers true when it is done, false when the move is still under way (a big folder).
    @discardableResult
    static func move(_ rpc: RPCClient, sessionId: String, to: String, folder: String? = nil) async throws -> Bool {
        #if DEBUG
        if Demo.isOn { return true }
        #endif
        var body: [String: JSONValue] = ["action": "thread.move", "sessionId": .string(sessionId), "to": .string(to)]
        if let folder = folder?.trimmingCharacters(in: .whitespacesAndNewlines), !folder.isEmpty { body["folder"] = .string(folder) }
        let v = try await act(rpc, body)
        return v["moving"]?.bool != true
    }

    /// Marks a thread done, or opens it again.
    /// Takes a pull request off a thread's list (Claude's ×); a later mention does not add it back.
    static func removePull(_ rpc: RPCClient, sessionId: String, pull: ThreadPullRequest) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.pr.remove", "sessionId": .string(sessionId), "repo": .string(pull.repo), "number": .number(Double(pull.number))])
    }

    static func resolve(_ rpc: RPCClient, sessionId: String, resolved: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.resolve", "sessionId": .string(sessionId), "resolved": .bool(resolved)])
    }

    /// What a session is to a project; nil for neither, or when the harness has no project threads.
    static func role(_ rpc: RPCClient, sessionId: String) async -> SessionProjectRole? {
        #if DEBUG
        if Demo.isOn { return Demo.role(sessionId) }
        #endif
        guard await FeatureAvailability.shared.offers(.projects),
              let v = try? await rpc.http("GET", "\(base)/of", query: ["sessionId": sessionId]) else { return nil }
        return SessionProjectRole(v)
    }

    /// One thread with its conversation, for the Threads panel.
    static func thread(_ rpc: RPCClient, sessionId: String) async throws -> ThreadDetail {
        let v = try await rpc.http("GET", "\(base)/thread", query: ["sessionId": sessionId])
        guard let d = ThreadDetail(v) else { throw HarnessError.badResponse("project-threads/thread") }
        return d
    }

    /// The thread links under the replies of a project chat, by turn.
    static func links(_ rpc: RPCClient, coordinatorId: String) async -> [Int: [ThreadLink]] {
        #if DEBUG
        if Demo.isOn { return [:] }
        #endif
        guard let v = try? await rpc.http("GET", "\(base)/links", query: ["sessionId": coordinatorId]) else { return [:] }
        return ThreadLink.byTurn(v)
    }

    /// The coordinator's emoji under the person's messages, by message key.
    static func reactions(_ rpc: RPCClient, coordinatorId: String) async -> [String: String] {
        #if DEBUG
        if Demo.isOn { return [:] }
        #endif
        guard let v = try? await rpc.http("GET", "\(base)/reactions", query: ["sessionId": coordinatorId]) else { return [:] }
        return ThreadReactions.parse(v)
    }

    /// The coordinator's emoji under the person's messages, and the person's own marks on the coordinator's.
    static func reactionsAndMarks(_ rpc: RPCClient, coordinatorId: String) async -> ([String: String], MessageMarks) {
        #if DEBUG
        if Demo.isOn { return ([:], MessageMarks()) }
        #endif
        guard let v = try? await rpc.http("GET", "\(base)/reactions", query: ["sessionId": coordinatorId]) else { return ([:], MessageMarks()) }
        return (ThreadReactions.parse(v), ThreadReactions.marks(v))
    }

    /// The person's emoji under one of the coordinator's messages (sent again, it is taken off).
    static func reactToMessage(_ rpc: RPCClient, coordinatorId: String, key: String, emoji: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "message.react", "sessionId": .string(coordinatorId), "key": .string(key), "emoji": .string(emoji)])
    }

    /// The person answers one of the coordinator's messages: it reaches the coordinator with that message quoted.
    static func replyToMessage(_ rpc: RPCClient, coordinatorId: String, key: String, quote: String, text: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "message.reply", "sessionId": .string(coordinatorId), "key": .string(key), "quote": .string(String(quote.prefix(300))), "text": .string(text)])
    }

    /// The person writes to a thread: steers its running turn, or starts the next one.
    static func message(_ rpc: RPCClient, sessionId: String, text: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.message", "sessionId": .string(sessionId), "text": .string(text)])
    }

    static func rename(_ rpc: RPCClient, sessionId: String, title: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.rename", "sessionId": .string(sessionId), "title": .string(title)])
    }

    static func pin(_ rpc: RPCClient, sessionId: String, pinned: Bool) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.pin", "sessionId": .string(sessionId), "pinned": .bool(pinned)])
    }

    /// A reminder at `at`, or none (nil).
    static func remind(_ rpc: RPCClient, sessionId: String, at: Date?) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.remind", "sessionId": .string(sessionId),
                                "at": at.map { JSONValue.string(ISO8601DateFormatter().string(from: $0)) } ?? JSONValue.null])
    }

    /// Archives the thread's session: it leaves every list.
    static func delete(_ rpc: RPCClient, sessionId: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.delete", "sessionId": .string(sessionId)])
    }

    /// Takes the session out of its project: it stays a code session of its own, outside the project.
    static func detach(_ rpc: RPCClient, sessionId: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "thread.detach", "sessionId": .string(sessionId)])
    }

    /// The project's scheduled tasks; nil when Automations is off on the harness.
    static func scheduled(_ rpc: RPCClient, projectId: String) async throws -> [ProjectScheduledTask]? {
        #if DEBUG
        if Demo.isOn { return [] }
        #endif
        let v = try await rpc.http("GET", "\(base)/scheduled", query: ["projectId": projectId])
        guard v["available"]?.bool ?? false else { return nil }
        return (v["tasks"]?.array ?? []).compactMap(ProjectScheduledTask.init)
    }

    static func createScheduled(_ rpc: RPCClient, projectId: String, name: String, prompt: String, schedule: JSONValue) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": "schedule.create", "projectId": .string(projectId), "name": .string(name),
                                "prompt": .string(prompt), "schedule": schedule])
    }

    /// pause, resume, run or delete.
    static func changeScheduled(_ rpc: RPCClient, projectId: String, id: String, action: String) async throws {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        _ = try await act(rpc, ["action": .string("schedule." + action), "projectId": .string(projectId), "id": .string(id)])
    }

    /// The link Open in new window and Copy link give on the web (it opens the session there).
    static func webLink(sessionId: String) -> URL? {
        guard var c = URLComponents(url: Config.baseURL, resolvingAgainstBaseURL: false) else { return nil }
        c.path = "/"
        c.queryItems = [URLQueryItem(name: "session", value: sessionId)]
        return c.url
    }

    static func summary(_ rpc: RPCClient) async throws -> ProjectThreadsSummary {
        ProjectThreadsSummary(try await rpc.http("GET", "\(base)/summary"))
    }

    private static func act(_ rpc: RPCClient, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await rpc.http("POST", "\(base)/act", json: .object(body), headers: harness)
    }
}

/// The threads the lists last read, by session: the live state of a "Started a thread" card
/// and the subtitle of an open thread. Changed on the main actor only (the views and their loads).
@Observable
final class ProjectThreadsCache {
    func clear() { threads.removeAll() }
    private(set) var threads: [String: ProjectThread] = [:]

    func remember(_ list: [ProjectThread]) {
        for t in list where threads[t.id] != t { threads[t.id] = t }
    }

    func setState(_ id: String, _ state: ThreadState) {
        threads[id]?.state = state
    }
}

/// A session of a project, as `project-memory/overview` lists it.
struct ProjectSessionRow: Identifiable, Equatable {
    var id: String
    var title: String
    var running: Bool
    var updatedAt: Date?
    var code = false
    /// The agent preset ("chat", "coordinator" for a project chat, …), when the harness says.
    var preset: String? = nil

    init(id: String, title: String, running: Bool, updatedAt: Date?, code: Bool = false, preset: String? = nil) {
        self.id = id; self.title = title; self.running = running; self.updatedAt = updatedAt; self.code = code; self.preset = preset
    }

    init?(_ c: JSONValue) {
        guard let id = c["id"]?.string else { return nil }
        self.init(id: id, title: c["title"]?.string ?? "Untitled", running: c["running"]?.bool ?? false,
                  updatedAt: Dates.parse(c["updatedAt"]), code: c["code"]?.bool ?? false, preset: c["preset"]?.string)
    }
}

/// The Code tab of a project, grouped as the person asked (2026-12-07): the project chat with
/// the threads it started under it, then the person's own code sessions. Built from the
/// project's sessions (`project-memory/overview`) and its threads page (`project-threads/project`).
struct ProjectCodeGroups: Equatable {
    /// The project chat (the coordinator) the group opens with; nil before it is made.
    var projectChat: ProjectSessionRow?
    /// The threads the coordinator (or a scheduled task) started, newest first.
    var threads: [ProjectThread]
    /// Project chats from before a restart, kept at the end of the group.
    var earlierChats: [ProjectSessionRow]
    /// Everything else: the person's own chats and code sessions, newest first.
    var mine: [ProjectSessionRow]

    var hasGroup: Bool { projectChat != nil || !threads.isEmpty || !earlierChats.isEmpty }
    var working: Int { threads.filter { $0.state == .working }.count }
    var blocked: Int { threads.filter { $0.state == .blocked }.count }

    /// Without a threads page (a harness without project threads) everything is the person's.
    static func make(sessions: [ProjectSessionRow], page: ProjectThreadsPage?) -> ProjectCodeGroups {
        let byDate: (Date?, Date?) -> Bool = { ($0 ?? .distantPast) > ($1 ?? .distantPast) }
        guard let page else {
            return ProjectCodeGroups(projectChat: nil, threads: [], earlierChats: [], mine: sessions.sorted { byDate($0.updatedAt, $1.updatedAt) })
        }
        let threads = page.threads.filter { $0.startedByCoordinator || $0.scheduledTask != nil }
            .sorted { byDate($0.updatedAt, $1.updatedAt) }
        let threadIds = Set(threads.map(\.id))
        let isChat: (ProjectSessionRow) -> Bool = { $0.id == page.coordinatorId || $0.preset == "coordinator" }
        let chats = sessions.filter(isChat).sorted { byDate($0.updatedAt, $1.updatedAt) }
        var current = chats.first { $0.id == page.coordinatorId }
        if current == nil, let id = page.coordinatorId {
            current = ProjectSessionRow(id: id, title: "\(page.projectName): project chat", running: false, updatedAt: nil, code: false, preset: "coordinator")
        }
        return ProjectCodeGroups(projectChat: current, threads: threads,
                                 earlierChats: chats.filter { $0.id != current?.id },
                                 mine: sessions.filter { !isChat($0) && !threadIds.contains($0.id) }.sorted { byDate($0.updatedAt, $1.updatedAt) })
    }
}

/// The session trees' hierarchy: a thread works in a folder of its own, so the trees
/// list it under its project chat instead (`GET api/project-threads/tree`). Shared by the iPhone
/// drawer, the iPad sidebar and the Mac sidebar.
@MainActor @Observable
final class ProjectThreadTree {

    struct Thread: Identifiable, Equatable {
        var id: String
        var title: String
        var state: ThreadState
        var updatedAt: Date?
        /// "2/5" while it has steps and is not done.
        var steps: String?

        init?(_ v: JSONValue) {
            guard let id = v["id"]?.string, !id.isEmpty else { return nil }
            self.id = id
            let t = v["title"]?.string ?? ""
            title = t.isEmpty ? "Untitled thread" : t
            state = ThreadState(rawValue: v["state"]?.string ?? "") ?? .idle
            updatedAt = Dates.parse(v["updatedAt"])
            if let d = v["progress"]?["done"]?.int, let n = v["progress"]?["total"]?.int, n > 0, state != .done { steps = "\(d)/\(n)" }
        }
    }

    struct Project: Equatable {
        var projectId: String
        /// The project chat first, then earlier ones (newest first).
        var coordinators: [String]
        var threads: [Thread]

        init?(_ v: JSONValue) {
            guard let id = v["projectId"]?.string else { return nil }
            projectId = id
            coordinators = (v["coordinators"]?.array ?? []).compactMap(\.string)
            threads = (v["threads"]?.array ?? []).compactMap(Thread.init)
            if coordinators.isEmpty { return nil }
        }

        init(projectId: String, coordinators: [String], threads: [Thread]) {
            self.projectId = projectId; self.coordinators = coordinators; self.threads = threads
        }
    }

    private(set) var projects: [Project] = []
    private var loadedAt: Date?

    func load(_ store: HarnessStore, force: Bool = false) async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        // No Projects plugin for this person: no tree (and none left from before).
        guard FeatureAvailability.shared.offers(.projects) else {
            if !projects.isEmpty { projects = [] }
            return
        }
        if !force, let at = loadedAt, Date().timeIntervalSince(at) < 5 { return }
        loadedAt = Date()
        guard let v = try? await store.rpc.http("GET", "api/project-threads/tree") else { return }
        let list = (v["projects"]?.array ?? []).compactMap(Project.init)
        if list != projects { projects = list }
    }

    /// For the sessions a list shows: each project chat in it with the threads it started.
    /// The threads go under the newest of the project's chats the list shows; a project whose
    /// chats are all out of the list keeps its threads where they are, so none goes out of reach.
    static func nesting(_ projects: [Project], visible: Set<String>) -> [String: [Thread]] {
        var out: [String: [Thread]] = [:]
        for p in projects where !p.threads.isEmpty {
            if let at = p.coordinators.first(where: visible.contains) { out[at, default: []] += p.threads }
        }
        return out
    }

    func nesting(visible: Set<String>) -> [String: [Thread]] { Self.nesting(projects, visible: visible) }
}

extension Dictionary where Key == String, Value == [ProjectThreadTree.Thread] {
    /// The thread ids the nesting moves out of their own folder.
    var nestedIds: Set<String> { Set(values.flatMap { $0.map(\.id) }) }
}
