import SwiftUI
import UniformTypeIdentifiers

// What every editable artifact (Docs, Slides, Sheets, Design, Data, Whiteboard) shares around its
// editor, as the Claude app does: its chat on the left and the editor on the right (full screen),
// the inline "Describe a change" composer, the "Working" pill, the animated tips of a new artifact,
// and the start panel of an empty chat. The host routes are artifacts/workspace.js:
//   POST api/artifacts/chat {id} -> {sessionId}      GET api/artifacts/chat-status ?id= -> {sessionId, running}
//   POST api/artifacts/chat-stop {id}                POST api/artifacts/start {id, filename, base64, text}
//   POST api/artifacts/ask {id, text, context}

/// The workspace routes, for the views of this file and the kinds' editors.
enum ArtifactWorkspaceAPI {
    /// Files up to 20 MB, as the host accepts.
    static let maxStartBytes = 20 * 1024 * 1024

    /// The artifact's chat, made when it has none: its session id.
    @MainActor static func chat(_ rpc: RPCClient, id: String) async throws -> String {
        let v = try await rpc.http("POST", "api/artifacts/chat", json: .object(["id": .string(id)]))
        guard let sid = v["sessionId"]?.string, !sid.isEmpty else { throw HarnessError.badResponse("no chat in the answer") }
        return sid
    }

    /// Whether the agent is working on the artifact (false when the harness cannot say).
    @MainActor static func running(_ rpc: RPCClient, id: String) async -> Bool {
        guard let v = try? await rpc.http("GET", "api/artifacts/chat-status", query: ["id": id]) else { return false }
        return v["running"]?.bool ?? false
    }

    /// Stops the agent's turn.
    @MainActor static func stop(_ rpc: RPCClient, id: String) async throws {
        _ = try await rpc.http("POST", "api/artifacts/chat-stop", json: .object(["id": .string(id)]))
    }

    /// Asks the artifact's chat for a change (the generic route; kinds may use their own /<kind>/ask).
    @MainActor static func ask(_ rpc: RPCClient, id: String, text: String) async throws {
        _ = try await rpc.http("POST", "api/artifacts/ask", json: .object(["id": .string(id), "text": .string(text)]))
    }

    /// "Start from a file": the picked file goes to the chat's folder and the agent builds from it.
    @MainActor static func start(_ rpc: RPCClient, id: String, file url: URL, text: String = "") async throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxStartBytes {
            throw HarnessError.badResponse("\(url.lastPathComponent) is over 20 MB.")
        }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        guard !data.isEmpty else { throw HarnessError.badResponse("\(url.lastPathComponent) is empty.") }
        guard data.count <= maxStartBytes else { throw HarnessError.badResponse("\(url.lastPathComponent) is over 20 MB.") }
        let body: [String: JSONValue] = [
            "id": .string(id),
            "filename": .string(url.lastPathComponent),
            "base64": .string(data.base64EncodedString()),
            "text": .string(text),
        ]
        _ = try await rpc.http("POST", "api/artifacts/start", json: .object(body), timeout: 180)
    }
}

// MARK: Working

/// The "Working" capsule: an animated dot and the word.
struct ArtifactWorkingCapsule: View {
    var body: some View {
        HStack(spacing: 7) {
            TimelineView(.animation) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                let pulse = 0.5 + 0.5 * sin(t * 4.0)
                Circle()
                    .fill(Theme.brand)
                    .frame(width: 8, height: 8)
                    .scaleEffect(0.75 + 0.35 * pulse)
                    .opacity(0.55 + 0.45 * pulse)
            }
            .frame(width: 10, height: 10)
            Text("Working").font(Typo.footnoteStrong).foregroundStyle(Theme.ink)
        }
        .padding(.horizontal, Space.m).padding(.vertical, 6)
        .background(Theme.surface, in: Capsule())
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("The agent is working")
        .accessibilityIdentifier("artifact.working")
    }
}

/// Shows "Working" while the artifact's chat runs (GET api/artifacts/chat-status every 2.5 s); nothing otherwise.
struct ArtifactWorkingPill: View {
    var artifactId: String

    @Environment(HarnessStore.self) private var store
    @State private var running = false

    var body: some View {
        Group {
            if running { ArtifactWorkingCapsule().transition(.opacity.combined(with: .scale(scale: 0.9))) }
        }
        .animation(.easeInOut(duration: 0.2), value: running)
        .task(id: artifactId) {
            while !Task.isCancelled {
                let now = await ArtifactWorkspaceAPI.running(store.rpc, id: artifactId)
                if now != running { running = now }
                try? await Task.sleep(for: .seconds(2.5))
            }
        }
    }
}

// MARK: Ask

/// The bottom bar's Ask button.
struct ArtifactAskButton: View {
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Label("Ask", systemImage: "sparkles")
                .font(Typo.calloutStrong)
                .padding(.horizontal, Space.m).padding(.vertical, 6)
                .background(Theme.accentTint, in: Capsule())
                .foregroundStyle(Theme.accentText)
        }
        .buttonStyle(.plain)
        .help("Ask the agent for a change")
        .accessibilityIdentifier("artifact.ask")
    }
}

/// The inline "Describe a change" composer: a multi-line field, + to start from a file, send or stop,
/// and the "Working" capsule above it while the agent works. Place it above the editor's bottom bar.
struct ArtifactAskBar: View {
    var artifactId: String
    var placeholder: String = "Describe a change"
    var onAsk: (String) async throws -> Void
    var onClose: () -> Void

    @Environment(HarnessStore.self) private var store
    @State private var text = ""
    @State private var sending = false
    @State private var attaching = false
    @State private var importing = false
    @State private var working = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(spacing: Space.s) {
            if working { ArtifactWorkingCapsule().transition(.opacity) }
            VStack(alignment: .leading, spacing: Space.s) {
                if let error {
                    Text(error).font(Typo.caption).foregroundStyle(Theme.danger).lineLimit(3)
                }
                TextField(placeholder, text: $text, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(Typo.body)
                    .lineLimit(1...6)
                    .focused($focused)
                    .accessibilityIdentifier("artifact.ask.field")
                HStack(spacing: Space.m) {
                    Button { importing = true } label: {
                        if attaching {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "plus").font(.system(size: 15, weight: .semibold))
                        }
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.secondary)
                    .disabled(attaching)
                    .help("Start from a file")
                    .accessibilityLabel("Attach a file")
                    .accessibilityIdentifier("artifact.ask.attach")
                    Spacer(minLength: 0)
                    Button(action: onClose) {
                        Image(systemName: "xmark").font(.system(size: 13, weight: .semibold))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.tertiary)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityLabel("Close")
                    .accessibilityIdentifier("artifact.ask.close")
                    if working && trimmed.isEmpty {
                        Button { Task { await stop() } } label: {
                            Image(systemName: "stop.fill")
                                .font(.system(size: 12, weight: .bold))
                                .frame(width: 30, height: 30)
                                .background(Theme.accent, in: Circle())
                                .foregroundStyle(Theme.onAccent)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Stop")
                        .accessibilityIdentifier("artifact.ask.stop")
                    } else {
                        Button { Task { await send() } } label: {
                            Group {
                                if sending {
                                    ProgressView().controlSize(.small).tint(Theme.onAccent)
                                } else {
                                    Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold))
                                }
                            }
                            .frame(width: 30, height: 30)
                            .background(trimmed.isEmpty ? Theme.idle : Theme.accent, in: Circle())
                            .foregroundStyle(Theme.onAccent)
                        }
                        .buttonStyle(.plain)
                        .disabled(trimmed.isEmpty || sending)
                        .keyboardShortcut(.return, modifiers: .command)
                        .accessibilityLabel("Send")
                        .accessibilityIdentifier("artifact.ask.send")
                    }
                }
            }
            .padding(Space.m)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            .shadow(color: .black.opacity(0.10), radius: 14, y: 4)
        }
        .frame(maxWidth: 560)
        .padding(.horizontal, Space.l)
        .animation(.easeInOut(duration: 0.2), value: working)
        .onAppear { focused = true }
        .task(id: artifactId) {
            while !Task.isCancelled {
                let now = await ArtifactWorkspaceAPI.running(store.rpc, id: artifactId)
                if now != working { working = now }
                try? await Task.sleep(for: .seconds(2.5))
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            Task { await attach(url) }
        }
        .accessibilityIdentifier("artifact.askbar")
    }

    private func send() async {
        let t = trimmed
        guard !t.isEmpty, !sending else { return }
        sending = true
        error = nil
        do {
            try await onAsk(t)
            text = ""
            working = true
        } catch {
            self.error = error.localizedDescription
        }
        sending = false
    }

    private func stop() async {
        do { try await ArtifactWorkspaceAPI.stop(store.rpc, id: artifactId); working = false }
        catch { self.error = error.localizedDescription }
    }

    private func attach(_ url: URL) async {
        attaching = true
        error = nil
        do {
            try await ArtifactWorkspaceAPI.start(store.rpc, id: artifactId, file: url, text: trimmed)
            text = ""
            working = true
        } catch {
            self.error = error.localizedDescription
        }
        attaching = false
    }
}

// MARK: Tips

/// The tips of a new artifact, as artifacts/kinds/_workspace.client.js TIPS.
enum ArtifactTips {
    static func of(_ type: String) -> [(String, String)] {
        switch type {
        case "slides":
            return [("Paste your ideas", "Paste notes or an outline in the chat and the agent turns them into slides."),
                    ("Start from a file", "A document, notes or a spreadsheet becomes a deck."),
                    ("Follow a design system", "Pick one and every slide uses its colours, type and logo."),
                    ("Present", "Play the deck full screen when it is ready.")]
        case "sheet":
            return [("Import your data", "CSV, Excel or a Google Sheets link becomes a sheet you can edit."),
                    ("Formulas", "SUM, AVERAGE, IF, VLOOKUP and more, computed live."),
                    ("Ask about a range", "Select cells and ask the agent to clean, fill or explain them."),
                    ("Charts", "Turn a range into a chart in one click.")]
        case "design":
            return [("Describe an idea", "Tell the agent what you want and it lays out artboards for you."),
                    ("Pages and artboards", "Organise screens, posters or social posts side by side."),
                    ("Follow a design system", "Colours, type and components come from the system you pick."),
                    ("Draw and edit", "Frames, text, shapes and the pen are in the bar below.")]
        case "data":
            return [("Bring your numbers", "Import a CSV or Excel file, or read them through a connector."),
                    ("Choose a format", "A dashboard, a visual analysis, a scrollyteller or a short visual."),
                    ("Ask questions", "The agent adds charts and KPIs that answer them."),
                    ("Live filters", "Filter every widget at once from the bar.")]
        case "whiteboard":
            return [("Brainstorm", "Drop sticky notes and let the agent group them."),
                    ("Sketch", "Draw shapes and arrows to map an idea."),
                    ("Ask the agent", "It adds notes, clusters and diagrams on the board."),
                    ("Comment", "Pin a comment anywhere and mention @Vertex.")]
        default:
            return [("Write together", "Type, or ask the agent to draft a section. You both edit the same page."),
                    ("Comment with @Vertex", "Select text, comment, and mention @Vertex to have the agent answer or fix it."),
                    ("Tables, checklists, charts", "Use the bar below to add structure, or paste Markdown."),
                    ("Every edit is a version", "Open the history to see who changed what, and go back.")]
        }
    }
}

/// The animated tips of a new artifact: a drawn scene per kind, and a rotating title and line every
/// 4.2 s with page dots. Render it centred in the empty canvas or page.
struct ArtifactTipStage: View {
    var type: String

    @State private var step = 0
    @State private var stepStart = Date()

    static let period: Double = 4.2

    var body: some View {
        let tips = ArtifactTips.of(type)
        let index = tips.isEmpty ? 0 : step % tips.count
        VStack(spacing: Space.l) {
            TimelineView(.animation) { context in
                let elapsed = max(0, context.date.timeIntervalSince(stepStart))
                ArtifactTipScene(type: type, step: index, t: min(elapsed, ArtifactTipStage.period))
            }
            .frame(width: 220, height: 150)
            .accessibilityHidden(true)
            if !tips.isEmpty {
                VStack(spacing: Space.xs) {
                    Text(tips[index].0).font(Typo.bodyStrong).foregroundStyle(Theme.ink)
                    Text(tips[index].1).font(Typo.callout).foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: 320)
                .id(index)
                .transition(.opacity)
                HStack(spacing: 6) {
                    ForEach(0..<tips.count, id: \.self) { i in
                        Circle()
                            .fill(i == index ? Theme.ink : Theme.idle)
                            .frame(width: 6, height: 6)
                    }
                }
                .accessibilityHidden(true)
            }
        }
        .padding(Space.l)
        .animation(.easeInOut(duration: 0.35), value: index)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("artifact.tips")
        .task(id: type) {
            stepStart = Date()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(ArtifactTipStage.period))
                if Task.isCancelled { break }
                step += 1
                stepStart = Date()
            }
        }
    }
}

/// One frame of a kind's scene at `t` seconds into the tip (0 to 4.2).
private struct ArtifactTipScene: View {
    var type: String
    var step: Int
    var t: Double

    /// 0 to 1 from `delay` over `duration`, smoothed.
    private func ease(_ delay: Double, _ duration: Double = 0.6) -> Double {
        let x = min(max((t - delay) / duration, 0), 1)
        return x * x * (3 - 2 * x)
    }

    /// The whole scene fades out at the end of the tip.
    private var fadeOut: Double { 1 - ease(3.8, 0.4) }

    var body: some View {
        ZStack {
            switch type {
            case "whiteboard": whiteboard
            case "slides": slides
            case "sheet": sheet
            case "data": data
            case "design": design
            default: doc
            }
        }
        .frame(width: 220, height: 150)
        .opacity(fadeOut)
    }

    /// Sticky notes dropping on a board.
    private var whiteboard: some View {
        let notes: [(CGFloat, CGFloat, Color, Double)] = [
            (62, 52, Color(red: 1.0, green: 0.89, blue: 0.48), -6),
            (118, 46, Color(red: 0.70, green: 0.86, blue: 1.0), 4),
            (168, 60, Color(red: 1.0, green: 0.76, blue: 0.80), -3),
            (86, 104, Color(red: 0.74, green: 0.92, blue: 0.74), 5),
            (144, 108, Color(red: 0.86, green: 0.80, blue: 1.0), -5),
        ]
        return ZStack {
            RoundedRectangle(cornerRadius: 10).stroke(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                .frame(width: 204, height: 140)
            ForEach(0..<notes.count, id: \.self) { i in
                let n = notes[i]
                let p = ease(Double(i) * 0.3)
                RoundedRectangle(cornerRadius: 3)
                    .fill(n.2)
                    .frame(width: 42, height: 40)
                    .overlay(alignment: .topLeading) {
                        VStack(alignment: .leading, spacing: 3) {
                            Capsule().fill(Color.black.opacity(0.25)).frame(width: 26, height: 3)
                            Capsule().fill(Color.black.opacity(0.18)).frame(width: 18, height: 3)
                        }
                        .padding(6)
                    }
                    .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
                    .rotationEffect(.degrees(n.3))
                    .position(x: n.0, y: n.1 - CGFloat(1 - p) * 40)
                    .opacity(p)
            }
        }
    }

    /// Slides stacking.
    private var slides: some View {
        ZStack {
            ForEach(0..<3, id: \.self) { i in
                let p = ease(Double(i) * 0.35)
                let x = CGFloat(90 + i * 22)
                let y = CGFloat(55 + i * 18)
                RoundedRectangle(cornerRadius: 6)
                    .fill(Color.white)
                    .frame(width: 120, height: 70)
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(red: 0.88, green: 0.73, blue: 0.64), lineWidth: 1.5))
                    .overlay(alignment: .topLeading) {
                        VStack(alignment: .leading, spacing: 6) {
                            RoundedRectangle(cornerRadius: 2).fill(Color(red: 0.76, green: 0.32, blue: 0.11).opacity(0.8)).frame(width: 60, height: 8)
                            RoundedRectangle(cornerRadius: 2).fill(Color(white: 0.73)).frame(width: 90, height: 5)
                            RoundedRectangle(cornerRadius: 2).fill(Color(white: 0.73)).frame(width: 70, height: 5)
                        }
                        .padding(12)
                    }
                    .shadow(color: .black.opacity(0.08), radius: 3, y: 2)
                    .position(x: x, y: y - CGFloat(1 - p) * 30)
                    .opacity(p)
            }
        }
    }

    /// Cells filling in a grid.
    private var sheet: some View {
        let fills: [Color] = [Color(red: 0.85, green: 0.95, blue: 0.87), Color(red: 0.80, green: 0.89, blue: 1.0),
                              Color(red: 1.0, green: 0.89, blue: 0.83), Color(red: 0.95, green: 0.91, blue: 1.0)]
        return ZStack {
            ForEach(0..<16, id: \.self) { k in
                let r = k / 4
                let c = k % 4
                let p = ease(Double(k) * 0.08, 0.4)
                RoundedRectangle(cornerRadius: 3)
                    .fill(fills[(r + c) % 4].opacity(p))
                    .overlay(RoundedRectangle(cornerRadius: 3).stroke(Color(red: 0.81, green: 0.85, blue: 0.83), lineWidth: 1))
                    .frame(width: 44, height: 26)
                    .position(x: CGFloat(42 + c * 46), y: CGFloat(31 + r * 28))
            }
        }
    }

    /// Bars growing from a baseline, and a line on every other tip.
    private var data: some View {
        let heights: [CGFloat] = [50, 70, 60, 100]
        let points: [CGPoint] = [CGPoint(x: 30, y: 110), CGPoint(x: 75, y: 82), CGPoint(x: 120, y: 92), CGPoint(x: 160, y: 52), CGPoint(x: 196, y: 34)]
        let lineProgress = ease(0.2, 1.4)
        return ZStack {
            Path { p in
                p.move(to: CGPoint(x: 16, y: 132))
                p.addLine(to: CGPoint(x: 206, y: 132))
            }
            .stroke(Color(white: 0.8), lineWidth: 1)
            if step % 2 == 0 {
                ForEach(0..<heights.count, id: \.self) { i in
                    let p = ease(0.3 + Double(i) * 0.15, 0.7)
                    let h = max(1, heights[i] * CGFloat(p))
                    RoundedRectangle(cornerRadius: 3)
                        .fill(Color(red: 0.85, green: 0.47, blue: 0.34).opacity(0.8))
                        .frame(width: 26, height: h)
                        .position(x: CGFloat(48 + i * 44), y: 132 - h / 2)
                }
            } else {
                Path { p in
                    p.move(to: points[0])
                    for pt in points.dropFirst() { p.addLine(to: pt) }
                }
                .trim(from: 0, to: CGFloat(lineProgress))
                .stroke(Color(red: 0.75, green: 0.22, blue: 0.17), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                ForEach(0..<points.count, id: \.self) { i in
                    Circle()
                        .fill(Color(red: 0.75, green: 0.22, blue: 0.17))
                        .frame(width: 8, height: 8)
                        .position(points[i])
                        .opacity(ease(0.4 + Double(i) * 0.25, 0.3))
                }
            }
        }
    }

    /// A lamp sketched in a dashed artboard.
    private var design: some View {
        let shade = ease(0, 1.2)
        let stem = ease(0.6, 0.9)
        let bulb = ease(1.2, 0.5)
        let violet = Color(red: 0.42, green: 0.31, blue: 0.84)
        return ZStack {
            RoundedRectangle(cornerRadius: 4)
                .stroke(Color(red: 0.79, green: 0.75, blue: 0.96), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                .frame(width: 160, height: 108)
                .position(x: 110, y: 76)
                .opacity(ease(0, 0.4))
            Path { p in
                p.move(to: CGPoint(x: 70, y: 112))
                p.addQuadCurve(to: CGPoint(x: 110, y: 52), control: CGPoint(x: 70, y: 60))
                p.addQuadCurve(to: CGPoint(x: 150, y: 112), control: CGPoint(x: 150, y: 60))
            }
            .trim(from: 0, to: CGFloat(shade))
            .stroke(violet, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
            Path { p in
                p.move(to: CGPoint(x: 90, y: 112))
                p.addLine(to: CGPoint(x: 130, y: 112))
                p.move(to: CGPoint(x: 110, y: 52))
                p.addLine(to: CGPoint(x: 110, y: 34))
            }
            .trim(from: 0, to: CGFloat(stem))
            .stroke(Color(white: 0.23), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
            Circle()
                .fill(Color(red: 0.96, green: 0.77, blue: 0.27))
                .frame(width: 12, height: 12)
                .position(x: 110, y: 28)
                .scaleEffect(CGFloat(0.5 + 0.5 * bulb))
                .opacity(bulb)
        }
    }

    /// A page whose lines type in.
    private var doc: some View {
        let lines: [(CGFloat, CGFloat, CGFloat, Color)] = [
            (28, 70, 7, Color(red: 0.16, green: 0.38, blue: 0.82)),
            (46, 92, 5, Color(white: 0.6)), (58, 84, 5, Color(white: 0.6)), (70, 60, 5, Color(white: 0.6)),
            (90, 92, 5, Color(white: 0.6)), (102, 76, 5, Color(white: 0.6)),
        ]
        return ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 6)
                .fill(Color.white)
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(red: 0.79, green: 0.84, blue: 0.95), lineWidth: 1))
                .frame(width: 120, height: 135)
                .offset(x: 50, y: 8)
            ForEach(0..<lines.count, id: \.self) { i in
                let l = lines[i]
                let p = ease(Double(i) * 0.25, 0.5)
                RoundedRectangle(cornerRadius: 2)
                    .fill(l.3.opacity(0.8))
                    .frame(width: max(0.5, l.1 * CGFloat(p)), height: l.2)
                    .offset(x: 64, y: l.0)
            }
        }
        .frame(width: 220, height: 150, alignment: .topLeading)
    }
}

// MARK: Start panel

/// What an empty artifact chat shows above its composer: an illustration, the kind's headline,
/// "Start from a file", "Use a connector" for Data, and the design system picker.
struct ArtifactStartPanel: View {
    var type: String
    var artifactId: String

    @Environment(HarnessStore.self) private var store
    @State private var importing = false
    @State private var busy = false
    @State private var error: String?
    @State private var started = false

    static func headline(_ type: String) -> String {
        switch type {
        case "slides": return "Paste your ideas and turn them into slides"
        case "design": return "Describe an idea and turn it into a design"
        case "sheet": return "Import data or describe the sheet you need"
        case "data": return "Bring your numbers and choose a format"
        case "whiteboard": return "Brainstorm on a board"
        default: return "Start a doc, or ask for a draft"
        }
    }

    /// The two small symbols around the kind's own in the illustration.
    private var companions: (String, String) {
        switch type {
        case "slides": return ("text.alignleft", "sparkles")
        case "design": return ("paintpalette", "sparkles")
        case "sheet": return ("arrow.down.doc", "function")
        case "data": return ("chart.pie", "cylinder.split.1x2")
        case "whiteboard": return ("note.text", "lightbulb")
        default: return ("text.cursor", "sparkles")
        }
    }

    var body: some View {
        VStack(spacing: Space.l) {
            illustration
            Text(ArtifactStartPanel.headline(type))
                .font(Typo.title)
                .foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Text("Write in the chat below, or start from something you have.")
                .font(Typo.callout)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
            VStack(spacing: Space.s) {
                Button { importing = true } label: {
                    HStack(spacing: Space.s) {
                        if busy { ProgressView().controlSize(.small) } else { Image(systemName: "doc.badge.plus") }
                        Text(started ? "File sent to the agent" : "Start from a file")
                    }
                    .frame(maxWidth: 260)
                }
                .buttonStyle(.bordered)
                .disabled(busy)
                .accessibilityIdentifier("artifact.start.file")
                if type == "data" {
                    Button { Task { await useConnector() } } label: {
                        Label("Use a connector", systemImage: "link").frame(maxWidth: 260)
                    }
                    .buttonStyle(.bordered)
                    .disabled(busy)
                    .accessibilityIdentifier("artifact.start.connector")
                }
            }
            if type != "sheet" {
                DesignSystemPicker(artifactId: artifactId)
            }
            if let error {
                Text(error).font(Typo.footnote).foregroundStyle(Theme.danger).multilineTextAlignment(.center)
            }
        }
        .padding(Space.xl)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            Task { await start(url) }
        }
        .accessibilityIdentifier("artifact.start")
    }

    private var illustration: some View {
        let tint = ArtifactKinds.tint(type)
        return ZStack {
            Circle().fill(tint.opacity(0.10)).frame(width: 132, height: 132)
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(tint.opacity(0.22))
                .frame(width: 76, height: 76)
                .rotationEffect(.degrees(-6))
            Image(systemName: ArtifactKinds.symbol(type) ?? "doc")
                .font(.system(size: 34, weight: .medium))
                .foregroundStyle(tint)
            Image(systemName: companions.0)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(tint.opacity(0.85))
                .frame(width: 34, height: 34)
                .background(Theme.surface, in: Circle())
                .overlay(Circle().stroke(Theme.hairline, lineWidth: 1))
                .offset(x: -50, y: 30)
            Image(systemName: companions.1)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.brand)
                .frame(width: 30, height: 30)
                .background(Theme.surface, in: Circle())
                .overlay(Circle().stroke(Theme.hairline, lineWidth: 1))
                .offset(x: 50, y: -34)
        }
        .frame(width: 150, height: 140)
        .accessibilityHidden(true)
    }

    private func start(_ url: URL) async {
        busy = true
        error = nil
        do {
            try await ArtifactWorkspaceAPI.start(store.rpc, id: artifactId, file: url)
            started = true
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }

    private func useConnector() async {
        busy = true
        error = nil
        do {
            try await ArtifactWorkspaceAPI.ask(store.rpc, id: artifactId,
                                               text: "Bring my numbers in through a connector: tell me which connectors you can read, and ask me which data to use.")
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }
}

// MARK: The workspace

/// An editable artifact opened as the Claude app does: full screen, its chat on the left and the
/// editor on the right with Hide chat / Show chat (iPad in regular width, Mac); on the iPhone a
/// "Chat | Artifact" switch at the top, the artifact first. The chat is the app's own ChatView on
/// the artifact's session (POST api/artifacts/chat).
struct ArtifactWorkspaceView: View {
    var info: ArtifactInfo
    var close: () -> Void

    enum Pane: Hashable { case chat, artifact }

    @Environment(HarnessStore.self) private var store
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif
    @State private var chat: SessionController?
    @State private var chatError: String?
    @AppStorage("artifacts.chatShown") private var chatShown = true
    @State private var pane: Pane = .artifact

    private var wide: Bool {
        #if os(macOS)
        return true
        #else
        return sizeClass == .regular
        #endif
    }

    private var chatWidth: CGFloat {
        #if os(macOS)
        return 400
        #else
        return 380
        #endif
    }

    var body: some View {
        Group {
            if wide { wideLayout } else { phoneLayout }
        }
        .background(Theme.bg.ignoresSafeArea())
        .task(id: info.id) { await openChat() }
        .onDisappear { chat?.close() }
        .accessibilityIdentifier("artifact.workspace")
    }

    private var editor: some View {
        ArtifactKinds.editor(info, embedded: false, close: close)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var wideLayout: some View {
        HStack(spacing: 0) {
            if chatShown {
                chatColumn
                    .frame(width: chatWidth)
                    .frame(maxHeight: .infinity)
                    .transition(.move(edge: .leading).combined(with: .opacity))
            } else {
                chatRail
            }
            Rectangle().fill(Theme.hairline).frame(width: 1).ignoresSafeArea()
            editor
        }
        .animation(.easeInOut(duration: 0.22), value: chatShown)
    }

    private var phoneLayout: some View {
        VStack(spacing: 0) {
            Picker("Show", selection: $pane) {
                Text("Chat").tag(Pane.chat)
                Text("Artifact").tag(Pane.artifact)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal, Space.l)
            .padding(.vertical, Space.s)
            .accessibilityIdentifier("artifact.workspace.switch")
            ZStack {
                chatColumn
                    .opacity(pane == .chat ? 1 : 0)
                    .allowsHitTesting(pane == .chat)
                    .accessibilityHidden(pane != .chat)
                editor
                    .opacity(pane == .artifact ? 1 : 0)
                    .allowsHitTesting(pane == .artifact)
                    .accessibilityHidden(pane != .artifact)
            }
        }
    }

    /// The narrow strip that stands for the hidden chat.
    private var chatRail: some View {
        VStack(spacing: Space.m) {
            Button { chatShown = true } label: {
                Image(systemName: "sidebar.left")
                    .font(.system(size: 15, weight: .medium))
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Theme.secondary)
            .help("Show chat")
            .accessibilityLabel("Show chat")
            .accessibilityIdentifier("artifact.chat.show")
            ArtifactWorkingPillDot(artifactId: info.id)
            Spacer(minLength: 0)
        }
        .padding(.top, Space.s)
        .frame(width: 44)
        .frame(maxHeight: .infinity)
        .background(Theme.sunken.opacity(0.4))
    }

    private var chatHeader: some View {
        HStack(spacing: Space.s) {
            Image(systemName: ArtifactKinds.symbol(info.type) ?? "doc")
                .foregroundStyle(ArtifactKinds.tint(info.type))
            Text(info.title).font(Typo.calloutStrong).foregroundStyle(Theme.ink).lineLimit(1)
            Spacer(minLength: 0)
            if wide {
                Button { chatShown = false } label: {
                    Label("Hide chat", systemImage: "sidebar.left")
                        .font(Typo.callout)
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.secondary)
                .help("Hide chat")
                .accessibilityIdentifier("artifact.chat.hide")
            }
        }
        .padding(.horizontal, Space.l)
        .padding(.vertical, Space.s)
        .frame(minHeight: 44)
    }

    @ViewBuilder private var chatColumn: some View {
        if let c = chat {
            ChatView(controller: c, openDrawer: {}, newSession: {},
                     composerPlaceholder: "Ask for a change",
                     header: AnyView(chatHeader),
                     emptyState: AnyView(ArtifactStartPanel(type: info.type, artifactId: info.id)))
                .id(c.sessionId)
        } else {
            VStack(spacing: 0) {
                chatHeader
                Divider()
                Spacer(minLength: 0)
                if let chatError {
                    ContentUnavailableView {
                        Label("The chat did not open", systemImage: "exclamationmark.bubble")
                    } description: {
                        Text(chatError)
                    } actions: {
                        Button("Try again") { Task { await openChat() } }.buttonStyle(.bordered)
                    }
                } else {
                    ProgressView()
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func openChat() async {
        guard chat == nil else { return }
        chatError = nil
        do {
            let sid = try await ArtifactWorkspaceAPI.chat(store.rpc, id: info.id)
            if chat == nil { chat = SessionController(sessionId: sid, store: store) }
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            chatError = "Update the harness to get the artifact's chat."
        } catch {
            chatError = error.localizedDescription
        }
    }
}

/// A dot on the hidden chat's strip while the agent works.
private struct ArtifactWorkingPillDot: View {
    var artifactId: String

    @Environment(HarnessStore.self) private var store
    @State private var running = false

    var body: some View {
        Group {
            if running {
                TimelineView(.animation) { context in
                    let pulse = 0.5 + 0.5 * sin(context.date.timeIntervalSinceReferenceDate * 4.0)
                    Circle().fill(Theme.brand).frame(width: 8, height: 8).opacity(0.5 + 0.5 * pulse)
                }
                .frame(width: 10, height: 10)
                .help("Working")
                .accessibilityLabel("The agent is working")
            }
        }
        .task(id: artifactId) {
            while !Task.isCancelled {
                let now = await ArtifactWorkspaceAPI.running(store.rpc, id: artifactId)
                if now != running { running = now }
                try? await Task.sleep(for: .seconds(2.5))
            }
        }
    }
}
