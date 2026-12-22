import Foundation

/// Settings > User access (admins): who may sign in, their access requests, teams
/// and limits, from the gate's `/__harness/api/users` and `/__harness/api/teams`
/// (gate.mjs `usersApi`, `teamsApi`). The web's section is harness-account/client.js.
struct UserAccess: Equatable {
    struct Person: Identifiable, Equatable {
        var login: String
        var name: String?
        var avatar: URL?
        var isAdmin: Bool
        /// An admin from the deployment settings (VERTEX_ADMINS): role and removal are locked.
        var isProtected: Bool
        var lastSeen: Date?
        var teams: [String]
        var chats: Int
        var tokens: Double
        var calls: Int
        var limits: Limits?
        var id: String { login }
    }

    struct Limits: Equatable {
        var running: Int
        var concurrent: Int
        var concurrentOwn: Bool
        var dailyLimit: Double?
        var dailyOwn: Bool
        var dailyExempt: Bool
        var dailyUsed: Double
        /// The person's own values, nil for the default.
        var ownConcurrent: Int?
        var ownDaily: Double?

        var stopped: Bool { dailyLimit.map { dailyUsed >= $0 } ?? false }
    }

    struct Request: Identifiable, Equatable {
        var id: String
        var login: String
        var name: String?
        var avatar: URL?
        var lastAt: Date?
        var count: Int
    }

    struct Team: Identifiable, Equatable {
        var id: String
        var name: String
        var members: [String]
    }

    var people: [Person]
    var requests: [Request]
    var teams: [Team]
    var defaultConcurrent: Int
    var defaultDaily: Double?
    var capacity: Int

    static let usersPath = "__harness/api/users"
    static let teamsPath = "__harness/api/teams"
    /// The gate refuses a change without it (gate.mjs `sameOrigin`).
    static let headers = ["x-harness": "1"]

    init(_ v: JSONValue) {
        people = (v["users"]?.array ?? []).compactMap(Self.person)
        requests = (v["requests"]?.array ?? []).compactMap { r in
            guard let login = r["login"]?.string else { return nil }
            let id = r["id"]?.int.map(String.init) ?? r["id"]?.string ?? login
            return Request(id: id, login: login, name: r["name"]?.string, avatar: Self.url(r["avatar"]),
                           lastAt: Self.date(r["lastAt"]), count: r["count"]?.int ?? 1)
        }
        teams = (v["teams"]?.array ?? []).compactMap { t in
            guard let id = t["id"]?.string, let name = t["name"]?.string else { return nil }
            return Team(id: id, name: name, members: (t["members"]?.array ?? []).compactMap(\.string))
        }
        let d = v["limitDefaults"]
        capacity = d?["capacity"]?.int ?? 64
        defaultConcurrent = d?["concurrent"]?.int ?? 1
        defaultDaily = d?["dailyTokens"]?.double.flatMap { $0 > 0 ? $0 : nil }
    }

    private static func person(_ u: JSONValue) -> Person? {
        guard let login = u["login"]?.string else { return nil }
        let a = u["activity"]
        var limits: Limits?
        if let l = u["limits"], let c = l["concurrent"], let d = l["daily"] {
            limits = Limits(running: c["running"]?.int ?? 0, concurrent: c["limit"]?.int ?? 1, concurrentOwn: c["own"]?.bool ?? false,
                            dailyLimit: d["limit"]?.double, dailyOwn: d["own"]?.bool ?? false, dailyExempt: d["exempt"]?.bool ?? false,
                            dailyUsed: d["used"]?.double ?? 0,
                            ownConcurrent: l["own"]?["concurrent"]?.int, ownDaily: l["own"]?["dailyTokens"]?.double)
        }
        return Person(login: login, name: u["name"]?.string.flatMap { $0.isEmpty ? nil : $0 }, avatar: url(u["avatar"]),
                      isAdmin: u["role"]?.string == "admin", isProtected: u["protected"]?.bool ?? false,
                      lastSeen: date(u["lastSeen"]), teams: (u["teams"]?.array ?? []).compactMap(\.string),
                      chats: a?["chats"]?.int ?? 0, tokens: a?["tokens"]?.double ?? 0, calls: a?["calls"]?.int ?? 0,
                      limits: limits)
    }

    private static func url(_ v: JSONValue?) -> URL? { v?.string.flatMap { $0.isEmpty ? nil : URL(string: $0) } }

    private static func date(_ v: JSONValue?) -> Date? {
        guard let s = v?.string else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    /// The people shown for a filter: nil everyone, "" people in no team, else a team id.
    /// A team deleted since shows everyone again.
    func shown(filter: String?) -> [Person] {
        guard let filter else { return people }
        if filter.isEmpty { return people.filter { $0.teams.isEmpty } }
        guard teams.contains(where: { $0.id == filter }) else { return people }
        return people.filter { $0.teams.contains(filter) }
    }

    // MARK: Words, as the web section says them

    /// 1.2 k, 34 k, 5.6 M (the web's `num`).
    static func number(_ n: Double) -> String {
        if n >= 1e9 { return String(format: "%.1f B", n / 1e9) }
        if n >= 1e6 { return String(format: "%.1f M", n / 1e6) }
        if n >= 1e3 { return n >= 1e4 ? String(format: "%.0f k", n / 1e3) : String(format: "%.1f k", n / 1e3) }
        return String(Int(n))
    }

    static func seen(_ date: Date?, now: Date = Date()) -> String {
        guard let date else { return "Never signed in" }
        let minutes = Int((now.timeIntervalSince(date) / 60).rounded())
        if minutes < 15 { return "Active now" }
        if minutes < 60 { return "\(minutes) min ago" }
        let hours = Int((Double(minutes) / 60).rounded())
        return hours < 48 ? "\(hours) h ago" : "\(Int((Double(hours) / 24).rounded())) days ago"
    }

    static func week(_ p: Person) -> String {
        guard p.calls > 0 else { return "Nothing asked of a model in the last seven days" }
        let chats = p.chats == 1 ? "1 chat" : "\(p.chats) chats"
        return "\(chats) and \(number(p.tokens)) tokens in the last seven days"
    }

    static func limitsLine(_ l: Limits) -> String {
        let at = "Answers at once: \(l.running) running, limit \(l.concurrent) (\(l.concurrentOwn ? "own limit" : "default"))"
        let daily: String
        if let limit = l.dailyLimit {
            daily = "\(number(l.dailyUsed)) of \(number(limit)) tokens today (\(l.dailyOwn ? "own limit" : "default"))"
        } else if l.dailyExempt {
            daily = "\(number(l.dailyUsed)) tokens today, no daily limit (admins are not held by the default)"
        } else {
            daily = "\(number(l.dailyUsed)) tokens today, no daily limit"
        }
        return at + " · " + daily
    }

    var defaultsLine: String {
        "The default: \(defaultConcurrent) answers at once, " + (defaultDaily.map { "\(Self.number($0)) tokens per day" } ?? "no daily limit") + "."
    }

    /// A GitHub username as typed: "@" and spaces dropped; nil when it cannot be one.
    static func login(_ typed: String) -> String? {
        var s = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("@") { s.removeFirst() }
        return s.range(of: #"^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$"#, options: .regularExpression) != nil ? s : nil
    }

    /// A limit field: empty is the default (nil); anything else a whole number, else invalid.
    enum Field: Equatable { case byDefault, value(Int), invalid }
    static func field(_ typed: String) -> Field {
        let s = typed.trimmingCharacters(in: .whitespaces)
        if s.isEmpty { return .byDefault }
        guard let n = Int(s), n >= 0 else { return .invalid }
        return .value(n)
    }

    /// `base/part/...`. Logins, team ids ("t" + hex) and request ids are URL-safe;
    /// `RPCClient.http` encodes the path itself, so nothing is encoded here.
    static func path(_ base: String, _ parts: String...) -> String {
        ([base] + parts).joined(separator: "/")
    }
}
