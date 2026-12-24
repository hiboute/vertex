import SwiftUI

/// The test desktops as a native screen (web: the computer plugin's page). One desktop
/// in front, live, the others small beside it; the task's steps, actions, question,
/// result and files; one box for a new task, a correction or an answer; several tasks
/// at once with a line. Same routes as the web page: /api/computer/state, task, screen,
/// shot, file, start, answer, say, stop, remove.
struct ComputerView: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.macPageClose) private var pageClose

    @State private var state: ComputerState?
    @State private var error: String?
    @State private var busy = false
    @State private var text = ""
    @State private var all = false
    @State private var focus: String?
    @State private var past: ComputerTask?
    @State private var target = ""
    @AppStorage("computer.model") private var pickedModel = ""
    @State private var seen = ""

    private var desks: [ComputerDesk] { state?.desks ?? [] }
    private var desk: ComputerDesk? { desks.first { $0.id == focus } ?? desks.first { $0.task != nil } ?? desks.first }
    /// The task in front: an earlier one that was opened, else the desktop's own.
    private var shown: ComputerTask? { past ?? desk?.task }
    private var running: ComputerTask? { past == nil ? desk?.task : nil }
    private var asking: [ComputerDesk] { desks.filter { $0.task?.status == "waiting" } }
    private var queued: [ComputerTask] { (state?.tasks ?? []).filter { $0.status == "queued" }.reversed() }
    private var ended: [ComputerTask] { (state?.tasks ?? []).filter { $0.endedAt != nil } }
    private var active: Bool { desks.contains { $0.task != nil } || !queued.isEmpty }

    /// Where the running task takes the text: an answer to its question, or a correction.
    private var verb: String? {
        guard !all else { return nil }
        switch running?.status {
        case "waiting": return "answer"
        case "working": return "say"
        default: return nil
        }
    }
    private var to: String { target.isEmpty || (target == "task" && verb == nil) ? (verb != nil ? "task" : "any") : target }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.bg)
                #if os(macOS)
                .macPageRail(inset: Space.l)
                .macPageHeader("Computer", onlyInPage: true) {
                    Button { Task { await load() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                }
                #endif
                .navigationTitle("Computer")
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    DoneToolbarItem(placement: .cancellationAction, action: close)
                }
                .task { await follow() }
        }
    }

    @ViewBuilder private var content: some View {
        if state == nil {
            VStack(spacing: Space.m) {
                if let error { errorLine(error) } else { ProgressView() }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if desks.isEmpty {
            Text("No desktop is set up.").font(Typo.callout).foregroundStyle(Theme.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            VStack(spacing: 0) {
                top
                if let error { errorLine(error) }
                GeometryReader { box in
                    if box.size.width > 760 { wide(box.size) } else { narrow }
                }
            }
        }
    }

    // MARK: layouts

    private func wide(_ size: CGSize) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ScrollView {
                Group {
                    if all { grid } else { stage(size) }
                }
                .padding(Space.l)
            }
            .frame(maxWidth: .infinity)
            Divider()
            VStack(spacing: 0) {
                ScrollView { side.padding(Space.l) }
                composer
            }
            .frame(width: min(380, size.width * 0.38))
        }
    }

    private func stage(_ size: CGSize) -> some View {
        HStack(alignment: .top, spacing: Space.m) {
            front.frame(maxWidth: max(320, size.height - 90))
            if others.count > 0 {
                VStack(spacing: Space.m) { tiles }.frame(width: size.width > 1100 ? 210 : 140)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private var narrow: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.l) {
                    if all {
                        grid
                    } else {
                        front
                        if others.count > 0 { HStack(alignment: .top, spacing: Space.m) { tiles } }
                    }
                    side
                }
                .padding(Space.l)
            }
            composer
        }
    }

    private var top: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            HStack(spacing: Space.s) {
                Circle().fill(asking.isEmpty ? (active ? Theme.brand : Theme.success) : Theme.warn).frame(width: 8, height: 8)
                Text(summary).font(Typo.footnoteStrong).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer()
                if let first = asking.first, all || past != nil || first.id != desk?.id {
                    Button("Answer") { show(first.id) }.buttonStyle(DSButtonStyle(kind: .outline, height: 30))
                }
            }
            #if os(iOS)
            ComputerConnectorBar()
            #endif
            if desks.count > 1 {
                Picker("View", selection: $all) {
                    Text("One").tag(false)
                    Text("All at once").tag(true)
                }
                .pickerStyle(.segmented).labelsHidden()
                .frame(maxWidth: 320)
            }
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s)
    }

    private var summary: String {
        let working = desks.filter { $0.task != nil && $0.task?.status != "waiting" }.count
        var parts: [String] = []
        if working > 0 { parts.append("\(working) working") }
        if !asking.isEmpty { parts.append("\(asking.count) waiting for you") }
        if !queued.isEmpty { parts.append("\(queued.count) in line") }
        if parts.isEmpty { parts.append("Ready") }
        return parts.joined(separator: " · ")
    }

    private func errorLine(_ message: String) -> some View {
        Text(message).font(Typo.footnote).foregroundStyle(Theme.danger)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Space.l).padding(.bottom, Space.xs)
    }

    // MARK: desktops

    private var others: [ComputerDesk] { desks.filter { past != nil || $0.id != desk?.id } }

    private var tiles: some View {
        ForEach(others) { d in
            Button { show(d.id) } label: { ComputerTile(desk: d, wide: false) }
                .buttonStyle(.plain).accessibilityLabel("Bring \(d.name) forward")
        }
    }

    private var grid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: Space.m, alignment: .top)], spacing: Space.m) {
            ForEach(desks) { d in
                Button { show(d.id) } label: { ComputerTile(desk: d, wide: true) }.buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder private var front: some View {
        if let desk {
            VStack(alignment: .leading, spacing: Space.s) {
                if let past {
                    ComputerPicture(source: past.shot ? .shot(past.id) : .none("No picture of this task."), every: nil)
                } else {
                    ComputerPicture(source: .live(desk.id), every: desk.task != nil ? 1 : 5).id(desk.id)
                }
                HStack(spacing: Space.s) {
                    Text(past == nil ? desk.name : (desks.first { $0.id == past?.desk }?.name ?? "Desktop")).font(Typo.calloutStrong)
                    ComputerStatus(task: shown, problem: desk.problem)
                    Spacer()
                    frontActions
                }
            }
        }
    }

    @ViewBuilder private var frontActions: some View {
        if let running {
            Button("Stop") { act("stop", running.id) }
                .buttonStyle(DSButtonStyle(kind: .danger, height: 30))
                .disabled(busy || running.status == "stopping")
        }
        if let past {
            Menu {
                Button("Use again") { text = past.text; target = "" }
                Button("Delete", role: .destructive) { remove(past.id) }
            } label: { Image(systemName: "ellipsis.circle") }
                .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("More")
            Button("Back to live") { self.past = nil }.buttonStyle(DSButtonStyle(kind: .outline, height: 30))
        }
    }

    // MARK: beside the desktop

    private var side: some View {
        VStack(alignment: .leading, spacing: Space.l) {
            if !all {
                if let shown {
                    ComputerDetail(task: shown).id(shown.id)
                } else if let desk {
                    Text(desk.problem.map { "\(desk.name) is not answering: \($0)" }
                         ?? "\(desk.name) is free. Say what to do: it clicks, types and browses on its own, and asks when it needs you. It is a throwaway machine with none of your accounts.")
                        .font(Typo.callout).foregroundStyle(Theme.secondary)
                }
            }
            if !queued.isEmpty {
                ComputerSection("In line · \(queued.count)") {
                    ForEach(queued) { t in
                        HStack {
                            ComputerRow(task: t)
                            Button("Remove") { act("stop", t.id) }.buttonStyle(DSButtonStyle(kind: .outline, height: 30)).disabled(busy)
                        }
                    }
                }
            }
            ComputerSection("Earlier") {
                if ended.isEmpty {
                    Text("Finished tasks are kept here, with their files.").font(Typo.footnote).foregroundStyle(Theme.secondary)
                }
                ForEach(ended.prefix(30)) { t in
                    Button { Task { await open(t.id) } } label: { ComputerRow(task: t) }.buttonStyle(.plain)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .bottom, spacing: Space.s) {
                TextField(prompt, text: $text, axis: .vertical)
                    .textFieldStyle(.plain).lineLimit(1...6).font(Typo.body)
                    .padding(.horizontal, Space.m).padding(.vertical, Space.s)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                Button { Task { await submit() } } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.ui(size: 30)).foregroundStyle(Theme.brand)
                }
                .buttonStyle(.plain)
                .disabled(busy || draft.isEmpty)
                .accessibilityLabel("Send")
            }
            HStack(spacing: Space.l) {
                Menu {
                    if let verb { Button(verb == "answer" ? "Answer this task" : "Correct this task") { target = "task" } }
                    Button("New task, first free desktop") { target = "any" }
                    if desks.count > 1 {
                        ForEach(desks) { d in Button("New task on \(d.name)") { target = d.id } }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(targetLabel)
                        Image(systemName: "chevron.up.chevron.down").imageScale(.small)
                    }
                    .font(Typo.caption).foregroundStyle(Theme.secondary)
                }
                .menuStyle(.borderlessButton).fixedSize()
                Spacer(minLength: 0)
                if let model { modelMenu(model) }
            }
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.s)
        .background(Theme.bg)
    }

    /// The model of the next task: the last one picked on this device, else the first.
    private var model: ComputerModel? {
        let models = state?.models ?? []
        return models.first { $0.id == pickedModel } ?? models.first
    }

    /// Always there, as on the web. A task keeps the model it started on, so while the
    /// box answers or corrects one, the label names that task's model and a pick starts
    /// a new task on the picked model instead.
    private func modelMenu(_ model: ComputerModel) -> some View {
        let toTask = to == "task"
        let current = toTask ? (running?.model ?? model.name) : model.name
        return Menu {
            Section(toTask ? "New task on" : "Model") {
                ForEach(state?.models ?? []) { m in
                    Button {
                        pickedModel = m.id
                        if toTask { target = "any" }
                    } label: {
                        if !toTask && m.id == model.id { Image(systemName: "checkmark") }
                        Text(m.name)
                        if !m.note.isEmpty { Text(m.note) }
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(current).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").imageScale(.small)
            }
            .font(Typo.caption).foregroundStyle(Theme.secondary)
        }
        .menuStyle(.borderlessButton).fixedSize()
        .accessibilityLabel("Model").accessibilityValue(current)
    }

    private var draft: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var prompt: String {
        if to != "task" { return "What should the computer do?" }
        return verb == "answer" ? "Type your answer" : "Tell it what to change"
    }
    private var targetLabel: String {
        if to == "task" { return verb == "answer" ? "Answer this task" : "Correct this task" }
        if let d = desks.first(where: { $0.id == to }) { return "New task on \(d.name)" }
        return "First free desktop"
    }

    // MARK: actions

    private func close() { if let pageClose { pageClose() } else { dismiss() } }

    private func show(_ id: String) {
        seen = desks.first { $0.id == id }?.task?.id ?? ""
        focus = id; past = nil; all = false; target = ""
    }

    private func follow() async {
        #if DEBUG
        if Demo.isOn { state = ComputerState(Demo.computer); return }
        #endif
        while !Task.isCancelled {
            await load()
            try? await Task.sleep(for: .seconds(active ? 2 : 10))
        }
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        do {
            state = ComputerState(try await store.rpc.http("GET", "api/computer/state"))
            error = nil
        } catch let e {
            error = e.localizedDescription
            return
        }
        // The task in front just ended: its result stays there until another one is picked.
        let was = seen
        seen = desk?.task?.id ?? ""
        if !was.isEmpty, was != seen, past == nil, !all, ended.contains(where: { $0.id == was }) {
            focus = desk?.id
            await open(was)
        }
    }

    private func open(_ id: String) async {
        #if DEBUG
        if Demo.isOn { past = ended.first { $0.id == id }; all = false; return }
        #endif
        do {
            past = ComputerTask(try await store.rpc.http("GET", "api/computer/task", query: ["id": id]))
            all = false
        } catch let e { error = e.localizedDescription }
    }

    @discardableResult
    private func post(_ path: String, _ body: [String: JSONValue]) async throws -> JSONValue {
        try await store.rpc.http("POST", "api/computer/\(path)", json: .object(body), headers: ["x-harness": "1"], timeout: 90)
    }

    @discardableResult
    private func run(_ work: () async throws -> Void) async -> Bool {
        busy = true; error = nil
        defer { busy = false }
        do { try await work() } catch let e { error = e.localizedDescription; return false }
        await load()
        return true
    }

    private func act(_ path: String, _ id: String) {
        Task { await run { try await post(path, ["id": .string(id)]) } }
    }

    private func remove(_ id: String) {
        Task { if await run({ try await post("remove", ["id": .string(id)]) }) { past = nil } }
    }

    /// Only a draft that was sent is cleared: text typed meanwhile stays.
    private func submit() async {
        let value = draft
        guard !value.isEmpty, !busy else { return }
        let direct = to == "task" ? verb : nil
        let id = running?.id
        let place = desks.contains { $0.id == to } ? to : nil
        var made: String?
        let sent = await run {
            if let direct, let id {
                try await post(direct, ["id": .string(id), "text": .string(value)])
            } else {
                var body: [String: JSONValue] = ["text": .string(value)]
                if let place { body["desk"] = .string(place) }
                if let model { body["model"] = .string(model.id) }
                made = try await post("start", body)["id"]?.string
            }
        }
        guard sent else { return }
        if draft == value { text = "" }
        if let made {
            past = nil; target = ""
            if let d = desks.first(where: { $0.task?.id == made }) { focus = d.id; seen = made }
        }
    }
}

// MARK: - What the bridge says

struct ComputerModel: Identifiable {
    var id: String
    var name: String
    /// What it costs and how good it is.
    var note: String
}

struct ComputerState {
    var models: [ComputerModel]
    var desks: [ComputerDesk]
    var tasks: [ComputerTask]

    init(_ v: JSONValue) {
        models = (v["models"]?.array ?? []).compactMap { m in
            m["id"]?.string.map { ComputerModel(id: $0, name: m["name"]?.string ?? $0, note: m["note"]?.string ?? "") }
        }
        desks = (v["desks"]?.array ?? []).compactMap(ComputerDesk.init)
        tasks = (v["tasks"]?.array ?? []).compactMap(ComputerTask.init)
    }
}

struct ComputerDesk: Identifiable {
    var id: String
    var name: String
    var problem: String?
    var task: ComputerTask?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? id
        problem = v["problem"]?.string
        task = v["task"].flatMap(ComputerTask.init)
    }
}

struct ComputerTask: Identifiable {
    struct Step: Identifiable {
        enum Mark { case pending, now, done, failed }
        var id: Int
        var text: String
        var mark: Mark
    }
    struct Action: Identifiable {
        var id: Int
        var at: String?
        var text: String
        var failed: Bool
        var you: Bool
    }
    struct File: Identifiable {
        var id: String { path }
        var path: String
        var name: String
        var size: Int
    }

    var id: String
    var text: String
    /// The name of the model it runs on.
    var model: String?
    var desk: String?
    var status: String
    var createdAt: Double
    var startedAt: Double?
    var endedAt: Double?
    var answer: String?
    var error: String?
    var question: String?
    var shot: Bool
    var steps: [Step]
    var actions: [Action]
    var files: [File]
    var fileCount: Int

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        text = v["text"]?.string ?? ""
        model = v["model"]?.string
        desk = v["desk"]?.string
        status = v["status"]?.string ?? ""
        createdAt = v["createdAt"]?.double ?? 0
        startedAt = v["startedAt"]?.double
        endedAt = v["endedAt"]?.double
        answer = v["answer"]?.string
        error = v["error"]?.string
        question = v["question"]?["text"]?.string
        shot = v["shot"]?.bool == true
        steps = (v["steps"]?.array ?? []).enumerated().map { i, s in
            Step(id: i, text: s["text"]?.string ?? "", mark: Self.mark(s["status"]?.string))
        }
        actions = (v["actions"]?.array ?? []).enumerated().map { i, a in
            Action(id: i, at: a["at"]?.string, text: a["text"]?.string ?? "", failed: a["failed"]?.bool == true, you: a["you"]?.bool == true)
        }
        files = (v["files"]?.array ?? []).compactMap { f in
            guard let path = f["path"]?.string else { return nil }
            return File(path: path, name: f["name"]?.string ?? path, size: f["size"]?.int ?? 0)
        }
        // The list gives only how many files; one task gives the files.
        fileCount = v["files"]?.int ?? files.count
    }

    static func mark(_ status: String?) -> Step.Mark {
        switch status {
        case "succeeded", "completed", "done": .done
        case "running", "in_progress": .now
        case "failed", "error": .failed
        default: .pending
        }
    }

    var live: Bool { ["starting", "working", "waiting", "stopping"].contains(status) }
    var done: Int { steps.filter { $0.mark == .done }.count }
    var progress: Double { steps.isEmpty ? 0.04 : max(0.04, Double(done) / Double(steps.count)) }

    var word: String {
        switch status {
        case "queued": "In line"
        case "starting": "Starting"
        case "working": "Working"
        case "waiting": "Waiting for you"
        case "stopping": "Stopping"
        case "done": "Done"
        case "unsure": "Done, please check"
        case "failed": "Not done"
        case "stopped": "Stopped"
        default: status
        }
    }

    var color: Color {
        switch status {
        case "starting", "working", "stopping": Theme.brand
        case "waiting", "unsure": Theme.warn
        case "done": Theme.success
        case "failed": Theme.danger
        default: Theme.idle
        }
    }

    static func span(_ seconds: Double) -> String {
        let n = max(0, Int(seconds.rounded()))
        if n < 60 { return "\(n) s" }
        return n % 60 == 0 ? "\(n / 60) min" : "\(n / 60) min \(n % 60) s"
    }
}

// MARK: - Pieces

/// A desktop's picture: live (asked again `every` seconds while on screen), or as a task left it.
struct ComputerPicture: View {
    enum Source: Equatable { case live(String), shot(String), none(String) }
    var source: Source
    var every: Double?
    @Environment(HarnessStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var image: UIImage?
    @State private var note = "Loading…"

    private struct Key: Equatable { var source: Source; var every: Double?; var active: Bool }

    var body: some View {
        ZStack {
            Color(red: 0.08, green: 0.09, blue: 0.11)
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Text(note).font(Typo.footnote).foregroundStyle(.white.opacity(0.75)).multilineTextAlignment(.center).padding(Space.m)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
        .accessibilityLabel(image == nil ? note : "The desktop's screen")
        // A Mac window behind another one is inactive and still in view: only the background stops it.
        .task(id: Key(source: source, every: every, active: phase != .background)) {
            guard phase != .background else { return }
            #if DEBUG
            if Demo.isOn { note = "Demo: no picture."; return }
            #endif
            while !Task.isCancelled {
                await grab()
                guard let every else { return }
                try? await Task.sleep(for: .seconds(every))
            }
        }
    }

    private func grab() async {
        let path: String, query: [String: String]
        switch source {
        case .live(let desk): path = "api/computer/screen"; query = ["desk": desk]
        case .shot(let id): path = "api/computer/shot"; query = ["id": id]
        case .none(let why): image = nil; note = why; return
        }
        do {
            // A tile and the big picture can show the same desktop: a name of its own for each.
            let file = try await store.rpc.download(path, query: query, filename: "\(UUID().uuidString).jpg", folder: "computer", htmlIsSignIn: false)
            defer { try? FileManager.default.removeItem(at: file) }
            guard !Task.isCancelled, let data = try? Data(contentsOf: file), let picture = UIImage(data: data) else { return }
            image = picture
        } catch let e {
            guard !Task.isCancelled else { return }
            let message = e.localizedDescription
            image = nil
            note = (try? JSONValue.parse(Data(message.utf8)))?["error"]?.string ?? (message.isEmpty ? "The desktop cannot be reached." : message)
        }
    }
}

struct ComputerStatus: View {
    var task: ComputerTask?
    var problem: String?

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(task?.color ?? Theme.idle).frame(width: 8, height: 8)
            if let task {
                if task.live, task.status != "waiting", let start = task.startedAt {
                    TimelineView(.periodic(from: .now, by: 1)) { now in
                        Text("\(task.word) · \(clock(now.date.timeIntervalSince1970 - start))").monospacedDigit()
                    }
                } else if let start = task.startedAt, let end = task.endedAt {
                    Text("\(task.word) · \(ComputerTask.span(end - start))")
                } else {
                    Text(task.word)
                }
            } else {
                Text(problem == nil ? "Free" : "Off")
            }
        }
        .font(Typo.footnote).foregroundStyle(Theme.secondary).lineLimit(1)
    }

    private func clock(_ seconds: Double) -> String {
        let n = max(0, Int(seconds))
        let rest = n % 60
        return "\(n / 60):" + (rest < 10 ? "0\(rest)" : "\(rest)")
    }
}

/// A desktop, small: beside the one in front, or (wide) in "All at once" with its task.
struct ComputerTile: View {
    var desk: ComputerDesk
    var wide: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ComputerPicture(source: .live(desk.id), every: desk.task != nil ? 3 : 20)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(desk.name).font(Typo.footnoteStrong).foregroundStyle(Theme.ink)
                    Spacer()
                    if wide { ComputerStatus(task: desk.task, problem: desk.problem) } else { Circle().fill(desk.task?.color ?? Theme.idle).frame(width: 8, height: 8) }
                }
                if let task = desk.task {
                    if wide { Text(task.text).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(2).multilineTextAlignment(.leading) }
                    ProgressView(value: task.progress).tint(task.color).accessibilityLabel("Steps done")
                }
                Text(line).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            .padding(Space.s)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .contentShape(Rectangle())
    }

    private var line: String {
        guard let task = desk.task else { return desk.problem ?? "Free" }
        if let question = task.question { return question }
        guard wide, !task.steps.isEmpty else { return task.word }
        let now = task.steps.first { $0.mark == .now }.map { ": \($0.text)" } ?? ""
        return "Step \(min(task.done + 1, task.steps.count)) of \(task.steps.count)\(now)"
    }
}

struct ComputerSection<Content: View>: View {
    var title: String
    @ViewBuilder var content: Content
    init(_ title: String, @ViewBuilder content: () -> Content) { self.title = title; self.content = content() }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Text(title).font(Typo.captionStrong).foregroundStyle(Theme.tertiary)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ComputerRow: View {
    var task: ComputerTask

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
            Circle().fill(task.color).frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 2) {
                Text(task.text).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                Text(detail).font(Typo.caption).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 3)
        .contentShape(Rectangle())
    }

    private var detail: String {
        var parts = [task.word]
        if let start = task.startedAt, let end = task.endedAt { parts.append(ComputerTask.span(end - start)) }
        let day = Date(timeIntervalSince1970: task.createdAt)
        parts.append(Calendar.current.isDateInToday(day) ? day.formatted(date: .omitted, time: .shortened)
                     : day.formatted(.dateTime.day().month(.abbreviated).hour().minute()))
        if task.fileCount > 0 { parts.append(task.fileCount == 1 ? "1 file" : "\(task.fileCount) files") }
        return parts.joined(separator: " · ")
    }
}

/// A task: its question, what was asked, the result, the files, the steps and the actions.
struct ComputerDetail: View {
    var task: ComputerTask
    @State private var everything = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.l) {
            if let question = task.question {
                VStack(alignment: .leading, spacing: 4) {
                    Text("It needs your answer").font(Typo.calloutStrong)
                    Text(question).font(Typo.callout).textSelection(.enabled)
                }
                .padding(Space.m)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.warnTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.warnBorder, lineWidth: 0.5))
            }
            ComputerSection(task.model.map { "Task · \($0)" } ?? "Task") { Text(task.text).font(Typo.callout).foregroundStyle(Theme.ink).textSelection(.enabled) }
            if task.answer != nil || task.error != nil {
                ComputerSection("Result") {
                    if let answer = task.answer { MarkdownView(text: answer) }
                    if let error = task.error { Text(error).font(Typo.callout).foregroundStyle(Theme.danger) }
                }
            }
            if !task.files.isEmpty {
                ComputerSection("Files") { ForEach(task.files) { ComputerFileRow(task: task.id, file: $0) } }
            }
            if !task.steps.isEmpty {
                ComputerSection("Steps") { ForEach(task.steps) { ComputerStepRow(step: $0) } }
            } else if task.live {
                Text("Planning the steps…").font(Typo.footnote).foregroundStyle(Theme.secondary)
            }
            if !task.actions.isEmpty {
                ComputerSection("Actions") {
                    ForEach(Array((everything ? task.actions : Array(task.actions.suffix(8))).reversed())) { ComputerActionRow(action: $0) }
                    if task.actions.count > 8 {
                        Button(everything ? "Show the last 8" : "Show all \(task.actions.count)") { everything.toggle() }
                            .buttonStyle(DSButtonStyle(kind: .outline, height: 30))
                    }
                }
            }
        }
    }
}

struct ComputerStepRow: View {
    var step: ComputerTask.Step

    var body: some View {
        HStack(alignment: .top, spacing: Space.s) {
            Group {
                switch step.mark {
                case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.success)
                case .failed: Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.danger)
                case .now: RingSpinner(size: 14, color: Theme.brand)
                case .pending: Image(systemName: "circle").foregroundStyle(Theme.idle)
                }
            }
            .frame(width: 18, height: 18)
            Text(step.text).font(step.mark == .now ? Typo.calloutStrong : Typo.callout)
                .foregroundStyle(step.mark == .pending ? Theme.secondary : Theme.ink)
        }
    }
}

struct ComputerActionRow: View {
    var action: ComputerTask.Action

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
            Text(Nod.date(action.at)?.formatted(date: .omitted, time: .standard) ?? "").font(Typo.caption).monospacedDigit().foregroundStyle(Theme.tertiary)
            Text(action.text).font(Typo.footnote).strikethrough(action.failed)
                .foregroundStyle(action.you ? Theme.brand : action.failed ? Theme.tertiary : Theme.ink)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }
}

struct ComputerFileRow: View {
    var task: String
    var file: ComputerTask.File
    @Environment(HarnessStore.self) private var store
    @State private var url: URL?
    @State private var note: String?
    @State private var fetching = false

    var body: some View {
        HStack(spacing: Space.s) {
            Image(systemName: "doc").foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name).font(Typo.callout).foregroundStyle(Theme.ink).lineLimit(1)
                Text(note ?? ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)).font(Typo.caption).foregroundStyle(note == nil ? Theme.secondary : Theme.danger)
            }
            Spacer()
            if let url {
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up").labelStyle(.iconOnly) }
            } else if fetching {
                ProgressView().controlSize(.small)
            } else {
                Button { Task { await fetch() } } label: { Label("Download", systemImage: "arrow.down.circle").labelStyle(.iconOnly) }.buttonStyle(.plain)
            }
        }
        .padding(Space.s)
        .overlay(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
    }

    private func fetch() async {
        fetching = true; note = nil
        defer { fetching = false }
        // Two files of one task can share a name: each source folder gets its own.
        let folder = "computer-\(task)-" + file.path.split(separator: "/").dropLast().joined(separator: "_")
        do { url = try await store.rpc.download("api/computer/file", query: ["id": task, "path": file.path], filename: file.name, folder: folder, htmlIsSignIn: false) }
        catch let e {
            let message = e.localizedDescription
            note = (try? JSONValue.parse(Data(message.utf8)))?["error"]?.string ?? message
        }
    }
}
