import SwiftUI

/// A small chip in the Mac chat header ("Standard mode", the workspace).
struct HeaderChip: View {
    var text: String
    var icon: String
    var tint: Color? = nil

    var body: some View {
        Label(text, systemImage: icon)
            .labelStyle(.titleAndIcon)
            .font(Typo.caption)
            .lineLimit(1)
            .foregroundStyle(tint ?? Theme.secondary)
            .padding(.horizontal, tint == nil ? 2 : 6).padding(.vertical, 2)
            .background(tint.map { $0.opacity(0.12) } ?? .clear, in: RoundedRectangle(cornerRadius: 5))
            .overlay { if let tint { RoundedRectangle(cornerRadius: 5).stroke(tint.opacity(0.35)) } }
            .fixedSize()
    }
}

/// The web's Trajectory tab: what the model saw and did, one row per message
/// (system, user, context, assistant, tool), with its turn.
struct TrajectoryView: View {
    var events: [Int: JSONValue]
    @State private var search = ""
    @State private var open: Set<String> = []

    struct Row: Identifiable {
        var id: String
        var turn: Int?
        var role: String
        var text: String
        var detail: String
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("\(rows.count) messages").font(Typo.caption).foregroundStyle(Theme.tertiary)
                Spacer()
                TextField("Search", text: $search).textFieldStyle(.roundedBorder).frame(maxWidth: 220)
            }
            .padding(.horizontal, Space.xl).padding(.vertical, Space.s)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(filtered) { r in row(r) }
                }
                .padding(.horizontal, Space.l).padding(.bottom, Space.l)
            }
            .defaultScrollAnchor(.bottom)
        }
    }

    private var filtered: [Row] {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? rows : rows.filter { $0.text.lowercased().contains(q) || $0.detail.lowercased().contains(q) }
    }

    private func row(_ r: Row) -> some View {
        let isOpen = open.contains(r.id)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(r.turn.map { "Turn \($0)" } ?? "").font(.system(size: 10)).foregroundStyle(Theme.tertiary)
                    .frame(width: 44, alignment: .leading)
                Text(r.role.uppercased())
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(color(r.role))
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .background(color(r.role).opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                    .frame(width: 84, alignment: .trailing)
                Text(r.text).font(r.role == "tool" ? Typo.codeSmall : Typo.callout)
                    .foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
            .onTapGesture { if isOpen { open.remove(r.id) } else { open.insert(r.id) } }
            if isOpen {
                #if os(macOS)
                SelectableText(text: MacMarkdown.plain(r.detail, font: MacMarkdown.codeFont, color: Theme.codeInk, lineSpacing: 2),
                               source: r.detail)
                    .padding(Space.m)
                    .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .padding(.leading, 138)
                #else
                Text(r.detail).font(Typo.codeSmall).textSelection(.enabled).padding(.leading, 138)
                #endif
            }
        }
        .padding(.vertical, 6)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
    }

    private func color(_ role: String) -> Color {
        switch role {
        case "user": Theme.accentText
        case "assistant": Color.purple
        case "tool": Color.orange
        case "context": Theme.success
        default: Theme.secondary
        }
    }

    var rows: [Row] {
        var out: [Row] = []
        var turn: Int?
        for seq in events.keys.sorted() {
            guard let e = events[seq], let type = e["type"]?.string else { continue }
            let d = e["data"] ?? .null
            switch type {
            case "turn/start":
                turn = d["turn"]?.int ?? turn
            case "user/message":
                let text = (d["content"]?.array ?? []).compactMap { $0["text"]?.string }.joined(separator: "\n")
                let role = d.at("source.kind")?.string == "user" ? "user" : "context"
                out.append(Row(id: "u\(seq)", turn: turn, role: role, text: Self.line(text), detail: text))
            case "assistant/message":
                for (i, b) in (d.at("message.content")?.array ?? []).enumerated() {
                    switch b["type"]?.string {
                    case "reasoning":
                        let t = b["text"]?.string ?? ""
                        if !t.isEmpty { out.append(Row(id: "r\(seq).\(i)", turn: turn, role: "think", text: Self.line(t), detail: t)) }
                    case "text":
                        let t = b["text"]?.string ?? ""
                        if !t.isEmpty { out.append(Row(id: "a\(seq).\(i)", turn: turn, role: "assistant", text: Self.line(t), detail: t)) }
                    default: break
                    }
                }
            case "tool/call":
                let name = d["name"]?.string ?? "tool"
                let args = d["arguments"]?.string ?? SessionLog.pretty(d["arguments"] ?? .null)
                out.append(Row(id: "c" + (d["callId"]?.string ?? String(seq)), turn: turn, role: "tool", text: name + " " + Self.line(args), detail: name + "\n" + args))
            case "tool/result":
                let text = (d.at("message.content")?.array ?? []).compactMap { $0["text"]?.string }.joined(separator: "\n")
                let call = "c" + (d.at("message.toolCallId")?.string ?? "")
                if let i = out.lastIndex(where: { $0.id == call }) ?? out.lastIndex(where: { $0.role == "tool" }) {
                    out[i].text += "  →  " + (text.isEmpty ? "(no output)" : Self.line(text))
                    out[i].detail += "\n\n→\n" + text
                }
            default: break
            }
        }
        return out
    }

    private static func line(_ s: String) -> String {
        let one = s.split(whereSeparator: \.isNewline).joined(separator: " ")
        return one.count > 300 ? String(one.prefix(300)) + "…" : one
    }
}

/// The message-edit plugin's Versions tab: every branch of this conversation,
/// indented under the version it came from, the current one marked.
struct VersionsView: View {
    var sessionId: String
    @Environment(HarnessStore.self) private var store
    @State private var versions: [MessageTree.Version] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                if !loaded {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                } else if let error {
                    Text(error).font(Typo.callout).foregroundStyle(Theme.tertiary).padding(.top, 40)
                        .frame(maxWidth: .infinity)
                } else if versions.count <= 1 {
                    Text("No other versions yet. Edit or retry a message to branch the conversation.")
                        .font(Typo.callout).foregroundStyle(Theme.tertiary).padding(.top, 40)
                        .frame(maxWidth: .infinity)
                }
                if versions.count > 1 {
                    ForEach(versions) { v in row(v) }
                }
            }
            .padding(Space.xl)
        }
        .task(id: sessionId) { await load() }
    }

    private func row(_ v: MessageTree.Version) -> some View {
        Button { if !v.current { store.open(v.id) } } label: {
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
                Image(systemName: v.current ? "largecircle.fill.circle" : v.onCurrentPath ? "circle.inset.filled" : "circle")
                    .font(.scaled(size: 11))
                    .foregroundStyle(v.onCurrentPath ? Theme.accentText : Theme.tertiary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.title).font(v.current ? Typo.calloutStrong : Typo.callout).foregroundStyle(Theme.ink).lineLimit(2)
                    HStack(spacing: Space.s) {
                        Text("\(v.turns.count) \(v.turns.count == 1 ? "turn" : "turns")")
                        if let d = v.createdAt { Text(d, format: .dateTime.month().day().hour().minute()) }
                        if v.current { Text("Current").foregroundStyle(Theme.accentText) }
                    }
                    .font(Typo.caption).foregroundStyle(Theme.tertiary)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 6).padding(.horizontal, Space.s)
            .padding(.leading, CGFloat(v.depth) * 22)
            .background(v.current ? Theme.hairline : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func load() async {
        do { versions = try await MessageTree.tree(store.rpc, sessionId: sessionId); error = nil }
        catch { self.error = "Versions are not available on this server." }
        loaded = true
    }
}
