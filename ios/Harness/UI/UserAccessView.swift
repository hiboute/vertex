import SwiftUI

/// Settings > User access (admins), native: who may sign in, the access requests,
/// teams and each person's limits. Same gate API and wording as the web's section
/// (harness-account/client.js); every change is checked by the gate (admins only).
struct UserAccessView: View {
    @Environment(HarnessStore.self) private var store
    @State private var data: UserAccess?
    @State private var error: String?
    @State private var note: (text: String, bad: Bool)?
    @State private var busy = false
    @State private var newLogin = ""
    @State private var newTeam = ""
    /// nil everyone, "" people in no team, else a team id.
    @State private var filter: String?
    @State private var editingLimits: UserAccess.Person?
    @State private var renaming: UserAccess.Team?
    @State private var removing: UserAccess.Person?
    @State private var signingOut: UserAccess.Person?
    @State private var deletingTeam: UserAccess.Team?

    var body: some View {
        PaneList {
            if let error, data == nil {
                EmptyState("Cannot load User access", systemImage: "person.2.slash", description: Text(error))
            }
            if let data { content(data) }
        }
        .dsGroupedList()
        .overlay { if data == nil && error == nil { ProgressView() } }
        .refreshable { await load() }
        .task { if data == nil { await load() } }
        .disabled(busy)
        .sheet(item: $editingLimits) { p in
            LimitsSheet(person: p, capacity: data?.capacity ?? 64) { concurrent, daily in
                await run("Saved the limits of @\(p.login).") {
                    try await call("POST", UserAccess.path(UserAccess.usersPath, p.login, "limits"),
                                   ["concurrent": concurrent.map { .number(Double($0)) } ?? .string(""),
                                    "dailyTokens": daily.map { .number(Double($0)) } ?? .string("")])
                }
            }
        }
        .sheet(item: $renaming) { t in
            RenameTeamSheet(team: t) { name in
                await run("Renamed the team to \(name).") {
                    try await call("POST", UserAccess.path(UserAccess.teamsPath, t.id), ["name": .string(name)])
                }
            }
        }
        .confirmationDialog(removing.map { "Remove @\($0.login)? They are signed out and their agent stops." } ?? "",
                            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            if let p = removing {
                Button("Remove, keep their files", role: .destructive) { Task { await remove(p, wipe: false) } }
                Button("Remove and delete their files", role: .destructive) { Task { await remove(p, wipe: true) } }
            }
        } message: { Text("Deleting their files (sessions, repositories, workspace) cannot be undone.") }
        .confirmationDialog(signingOut.map { "Sign @\($0.login) out of every browser?" } ?? "",
                            isPresented: Binding(get: { signingOut != nil }, set: { if !$0 { signingOut = nil } }), titleVisibility: .visible) {
            if let p = signingOut {
                Button("Sign out", role: .destructive) {
                    Task {
                        await run(nil) {
                            let out = try await call("POST", UserAccess.path(UserAccess.usersPath, p.login, "signout"))
                            let n = out["count"]?.int ?? 0
                            return n == 1 ? "Signed @\(p.login) out of 1 browser." : "Signed @\(p.login) out of \(n) browsers."
                        }
                    }
                }
            }
        } message: { Text("They sign in with GitHub again. Their agent keeps running.") }
        .confirmationDialog(deletingTeam.map { "Delete the team \($0.name)?" } ?? "",
                            isPresented: Binding(get: { deletingTeam != nil }, set: { if !$0 { deletingTeam = nil } }), titleVisibility: .visible) {
            if let t = deletingTeam {
                Button("Delete team", role: .destructive) {
                    Task { await run("Deleted the team \(t.name).") { try await call("DELETE", UserAccess.path(UserAccess.teamsPath, t.id)) } }
                }
            }
        } message: { Text("Its people stay; only the group goes.") }
        .accessibilityIdentifier("userAccess")
    }

    @ViewBuilder private func content(_ d: UserAccess) -> some View {
        Section {
            HStack(spacing: Space.s) {
                TextField("GitHub username", text: $newLogin)
                    #if os(iOS)
                    .textInputAutocapitalization(.never).keyboardType(.asciiCapable)
                    #endif
                    .autocorrectionDisabled()
                    .onSubmit { Task { await allow() } }
                    .accessibilityIdentifier("userAccess.login")
                Button("Allow") { Task { await allow() } }
                    .disabled(UserAccess.login(newLogin) == nil)
                    .accessibilityIdentifier("userAccess.allow")
            }
            if let note {
                Text(note.text).font(Typo.footnote).foregroundStyle(note.bad ? Theme.danger : Theme.secondary)
                    .accessibilityIdentifier("userAccess.note")
            }
        } footer: {
            Text("Who can sign in to Vertex. Removing someone signs them out at once and stops their agent; their files are kept unless you also delete them.")
        }

        if !d.requests.isEmpty {
            Section {
                ForEach(d.requests) { r in requestRow(r) }
            } header: { Text("Access requests") } footer: {
                Text("These GitHub accounts tried to sign in but are not on the list.")
            }
        }

        Section {
            ForEach(d.teams) { t in teamRow(t) }
            HStack(spacing: Space.s) {
                TextField("New team", text: $newTeam).onSubmit { Task { await createTeam() } }
                    .accessibilityIdentifier("userAccess.newTeam")
                Button("Create") { Task { await createTeam() } }
                    .disabled(newTeam.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        } header: { Text("Teams") } footer: {
            Text("Teams group people so the list is easier to read. A person can be in several teams. A team gives no rights and sets no limits.")
        }

        Section {
            if !d.teams.isEmpty {
                Picker("Show", selection: $filter) {
                    Text("Everyone (\(d.people.count))").tag(String?.none)
                    ForEach(d.teams) { t in
                        Text("\(t.name) (\(d.people.filter { $0.teams.contains(t.id) }.count))").tag(String?.some(t.id))
                    }
                    Text("In no team (\(d.people.filter { $0.teams.isEmpty }.count))").tag(String?.some(""))
                }
                .accessibilityIdentifier("userAccess.filter")
            }
            let shown = d.shown(filter: filter)
            if shown.isEmpty { Text("Nobody here.").foregroundStyle(Theme.secondary) }
            ForEach(shown) { p in personRow(p, teams: d.teams) }
        } header: { Text("People") }

        Section {
            Text(d.defaultsLine).font(Typo.footnote)
        } header: { Text("Limits per person") } footer: {
            Text("Answers at once is how many model requests of a person run at the same time; over it, the next request waits its turn. Tokens per day counts the tokens read and written since midnight UTC; at the limit a new request is refused with a message that says why. Admins are not held by the default daily limit, only by one set for them.")
        }
    }

    // MARK: Rows

    private func requestRow(_ r: UserAccess.Request) -> some View {
        HStack(spacing: Space.m) {
            Face(login: r.login, avatar: r.avatar)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.name ?? r.login).font(Typo.bodyStrong).lineLimit(1)
                Text("@\(r.login) · " + (UserAccess.seen(r.lastAt) == "Active now" ? "just now" : UserAccess.seen(r.lastAt))
                     + (r.count > 1 ? " · \(r.count) tries" : ""))
                    .font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 0)
            Button("Allow") {
                Task { await run("Allowed @\(r.login).") { try await call("POST", UserAccess.path(UserAccess.usersPath, "requests", r.id)) } }
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("userAccess.request.allow.\(r.login)")
        }
        .swipeActions {
            Button("Dismiss", role: .destructive) {
                Task { await run("Dismissed @\(r.login).") { try await call("DELETE", UserAccess.path(UserAccess.usersPath, "requests", r.id)) } }
            }
        }
        .accessibilityIdentifier("userAccess.request.\(r.login)")
    }

    private func teamRow(_ t: UserAccess.Team) -> some View {
        HStack {
            Text(t.name).font(Typo.body)
            Spacer()
            Text(t.members.isEmpty ? "No one" : t.members.count == 1 ? "1 person" : "\(t.members.count) people")
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
        }
        .contentShape(Rectangle())
        .contextMenu {
            Button { renaming = t } label: { Label("Rename", systemImage: "pencil") }
            Button(role: .destructive) { deletingTeam = t } label: { Label("Delete team", systemImage: "trash") }
        }
        .swipeActions {
            Button("Delete", role: .destructive) { deletingTeam = t }
            Button("Rename") { renaming = t }.tint(Theme.brand)
        }
        .accessibilityIdentifier("userAccess.team.\(t.name)")
    }

    private func personRow(_ p: UserAccess.Person, teams: [UserAccess.Team]) -> some View {
        let mine = p.login.caseInsensitiveCompare(store.account?.login ?? "") == .orderedSame
        let theirs = teams.filter { p.teams.contains($0.id) }
        let others = teams.filter { !p.teams.contains($0.id) }
        return VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.m) {
                Face(login: p.login, avatar: p.avatar)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(p.name ?? p.login).font(Typo.bodyStrong).lineLimit(1)
                        DSBadge(text: p.isAdmin ? "Admin" : "Member", tone: p.isAdmin ? .info : .neutral)
                        if mine { Text("You").font(Typo.caption).foregroundStyle(Theme.secondary) }
                    }
                    Text("@\(p.login)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: 0)
                // Your own row keeps Limits and teams; the gate refuses changing your own role or removing yourself.
                Menu {
                        if !mine { Button { signingOut = p } label: { Label("Sign out everywhere", systemImage: "rectangle.portrait.and.arrow.right") } }
                        if mine {
                            // Nothing here: no role change for yourself.
                        } else if p.isProtected {
                            Text("Admin from the deployment settings")
                        } else {
                            Button {
                                Task {
                                    await run(p.isAdmin ? "@\(p.login) is now a member." : "@\(p.login) is now an admin.") {
                                        try await call("POST", UserAccess.path(UserAccess.usersPath, p.login, "role"),
                                                       ["role": .string(p.isAdmin ? "member" : "admin")])
                                    }
                                }
                            } label: { Label(p.isAdmin ? "Make member" : "Make admin", systemImage: "person.badge.key") }
                        }
                        Button { editingLimits = p } label: { Label("Limits", systemImage: "gauge.with.dots.needle.33percent") }
                        if !others.isEmpty {
                            Menu("Add to team") {
                                ForEach(others) { t in
                                    Button(t.name) {
                                        Task { await run("Added @\(p.login) to \(t.name).") { try await call("POST", UserAccess.path(UserAccess.teamsPath, t.id, "members"), ["login": .string(p.login)]) } }
                                    }
                                }
                            }
                        }
                        if !p.isProtected && !mine {
                            Button(role: .destructive) { removing = p } label: { Label("Remove", systemImage: "person.badge.minus") }
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle").font(.scaled(size: 18)).foregroundStyle(Theme.secondary)
                    }
                    .accessibilityLabel("Actions for @\(p.login)")
                    .accessibilityIdentifier("userAccess.person.menu.\(p.login)")
            }
            Text(UserAccess.seen(p.lastSeen) + " · " + UserAccess.week(p))
                .font(Typo.footnote).foregroundStyle(Theme.secondary)
            if let l = p.limits {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(UserAccess.limitsLine(l)).font(Typo.footnote).foregroundStyle(Theme.secondary)
                    if l.stopped { Text("Stopped until midnight UTC").font(Typo.footnoteStrong).foregroundStyle(Theme.danger) }
                }
            }
            if !theirs.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(theirs) { t in
                            Button {
                                Task { await run("Took @\(p.login) out of \(t.name).") { try await call("DELETE", UserAccess.path(UserAccess.teamsPath, t.id, "members", p.login)) } }
                            } label: {
                                HStack(spacing: 4) { Text(t.name); Image(systemName: "xmark").font(.scaled(size: 9, weight: .semibold)) }
                                    .font(Typo.caption).padding(.horizontal, 8).padding(.vertical, 3)
                                    .overlay(Capsule().stroke(Theme.hairline))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Take @\(p.login) out of \(t.name)")
                        }
                    }
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityIdentifier("userAccess.person.\(p.login)")
    }

    // MARK: Calls

    private func load() async {
        #if DEBUG
        if Demo.isOn { data = UserAccess(Demo.userAccess); return }
        #endif
        do { data = UserAccess(try await store.rpc.http("GET", UserAccess.usersPath, headers: UserAccess.headers)); error = nil }
        catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func call(_ method: String, _ path: String, _ body: [String: JSONValue]? = nil,
                      query: [String: String] = [:]) async throws -> JSONValue {
        #if DEBUG
        if Demo.isOn { return [:] }
        #endif
        return try await store.rpc.http(method, path, query: query, json: body.map { .object($0) }, headers: UserAccess.headers)
    }

    /// One change at a time: says what happened (or the gate's reason), then reads the list again.
    private func run(_ said: String?, _ work: () async throws -> Any) async {
        busy = true
        do {
            let out = try await work()
            note = ((out as? String) ?? said).map { ($0, false) }
        } catch let e {
            note = (e.localizedDescription, true)
        }
        await load()
        busy = false
    }

    private func allow() async {
        guard let login = UserAccess.login(newLogin) else {
            note = ("That is not a GitHub username.", true); return
        }
        note = ("Checking @\(login) on GitHub…", false)
        await run(nil) {
            let added = try await call("POST", UserAccess.usersPath, ["login": .string(login)])
            newLogin = ""
            return "Allowed @\(added["login"]?.string ?? login). They can sign in now."
        }
    }

    private func createTeam() async {
        let name = newTeam.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        await run(nil) {
            let made = try await call("POST", UserAccess.teamsPath, ["name": .string(name)])
            newTeam = ""
            return "Created the team \(made["name"]?.string ?? name)."
        }
    }

    private func remove(_ p: UserAccess.Person, wipe: Bool) async {
        await run(nil) {
            let out = try await call("DELETE", UserAccess.path(UserAccess.usersPath, p.login), query: wipe ? ["deleteData": "1"] : [:])
            return out["deletedData"]?.bool == true ? "Removed @\(p.login) and deleted their files." : "Removed @\(p.login)."
        }
    }
}

/// A person's GitHub picture, or the first letter of their login.
private struct Face: View {
    var login: String
    var avatar: URL?

    var body: some View {
        Group {
            if let avatar {
                AsyncImage(url: avatar) { phase in
                    if let img = phase.image { img.resizable().scaledToFill() } else { letter }
                }
            } else { letter }
        }
        .frame(width: 32, height: 32).clipShape(Circle())
        .accessibilityHidden(true)
    }

    private var letter: some View {
        Text(String(login.prefix(1)).uppercased()).font(Typo.calloutStrong).foregroundStyle(.white)
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.brand)
    }
}

/// A person's two limits; an empty field is the default.
private struct LimitsSheet: View {
    var person: UserAccess.Person
    var capacity: Int
    var save: (Int?, Int?) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var concurrent = ""
    @State private var daily = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("default", text: $concurrent).keyboardTypeNumber().accessibilityIdentifier("limits.concurrent")
                } header: { Text("Answers at once (1 to \(capacity))") }
                Section {
                    TextField("default", text: $daily).keyboardTypeNumber().accessibilityIdentifier("limits.daily")
                } header: { Text("Tokens per day") } footer: { Text("Leave a field empty for the default.") }
                if let l = person.limits { Section { Text(UserAccess.limitsLine(l)).font(Typo.footnote) } }
            }
            .navigationTitle("Limits of @\(person.login)")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let c = UserAccess.field(concurrent), d = UserAccess.field(daily)
                        guard c != .invalid, d != .invalid else { return }
                        Task {
                            await save(c.number, d.number)
                            dismiss()
                        }
                    }
                    .disabled(UserAccess.field(concurrent) == .invalid || UserAccess.field(daily) == .invalid)
                }
            }
            .onAppear {
                concurrent = person.limits?.ownConcurrent.map(String.init) ?? ""
                daily = person.limits?.ownDaily.map { String(Int($0)) } ?? ""
            }
        }
        .dsSheet()
    }
}

private struct RenameTeamSheet: View {
    var team: UserAccess.Team
    var save: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""

    var body: some View {
        NavigationStack {
            Form { TextField("Team name", text: $name) }
                .navigationTitle("Rename team")
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            let n = name.trimmingCharacters(in: .whitespaces)
                            Task { await save(n); dismiss() }
                        }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
                .onAppear { name = team.name }
        }
        .dsSheet()
    }
}

private extension UserAccess.Field {
    var number: Int? { if case .value(let n) = self { return n }; return nil }
}

private extension View {
    func keyboardTypeNumber() -> some View {
        #if os(iOS)
        keyboardType(.numberPad)
        #else
        self
        #endif
    }
}
