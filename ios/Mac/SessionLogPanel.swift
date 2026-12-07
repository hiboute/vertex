import SwiftUI

/// The web app's Session Log panel: the open session's raw events (and the
/// chunks of the reply being streamed) as a table, newest at the bottom.
/// Click a row for its full JSON; right-click to copy it.
struct SessionLogPanel: View {
    var controller: SessionController?
    var close: () -> Void
    @AppStorage("mac.logFollow") private var follow = true
    @AppStorage("mac.logDeltas") private var showDeltas = true
    @State private var expanded: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.s) {
                Image(systemName: "cube").foregroundStyle(Theme.secondary)
                Text("Session Log").font(Typo.calloutStrong)
                Text(String(rows.count)).font(Typo.footnote).foregroundStyle(Theme.tertiary).monospacedDigit()
                Spacer()
                Toggle("Deltas", isOn: $showDeltas).toggleStyle(.checkbox).font(Typo.footnote)
                    .help("Show the reasoning and text deltas of the reply being streamed")
                Toggle("Follow Latest", isOn: $follow).toggleStyle(.checkbox).font(Typo.footnote)
                Button(action: close) { Image(systemName: "xmark") }
                    .buttonStyle(.borderless).help("Close the session log")
            }
            .padding(.horizontal, Space.l).frame(height: 40).macTitlebar()
            Divider().overlay(Theme.hairline)
            header
            Divider().overlay(Theme.hairline)
            if controller == nil {
                Text("Open a session to see its log.").font(Typo.callout).foregroundStyle(Theme.tertiary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                table
            }
        }
        .background(Theme.bg)
    }

    private var rows: [SessionLogRow] {
        let all = controller?.sessionLog ?? []
        return showDeltas ? all : all.filter { !$0.type.hasSuffix("-delta") }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text("Index").frame(width: Col.index, alignment: .leading)
            Text("Type").frame(width: Col.type, alignment: .leading)
            Text("T/S").frame(width: Col.turn, alignment: .leading)
            Text("Time (UTC)").frame(width: Col.time, alignment: .leading)
            Text("Data").frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.secondary)
        .padding(.horizontal, Space.m).frame(height: 26)
    }

    private var table: some View {
        let rows = rows
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(rows) { r in row(r).id(r.id) }
                }
                .padding(.bottom, Space.m)
            }
            .defaultScrollAnchor(.bottom)
            .onAppear { if let id = rows.last?.id { proxy.scrollTo(id, anchor: .bottom) } }
            .onChange(of: rows.last?.id) { _, id in
                if follow, let id { proxy.scrollTo(id, anchor: .bottom) }
            }
        }
    }

    private func row(_ r: SessionLogRow) -> some View {
        let open = expanded.contains(r.id)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(r.index).foregroundStyle(Theme.tertiary).frame(width: Col.index, alignment: .leading)
                Text(r.type).foregroundStyle(r.isStream ? Theme.secondary : Theme.ink)
                    .padding(.leading, r.isStream ? 10 : 0)
                    .frame(width: Col.type, alignment: .leading)
                Text(r.turnStep).foregroundStyle(Theme.secondary).frame(width: Col.turn, alignment: .leading)
                Text(r.time.map(Self.timeFormat.string) ?? "").foregroundStyle(Theme.secondary)
                    .frame(width: Col.time, alignment: .leading)
                Text(r.summary).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading)
            }
            .lineLimit(1).truncationMode(.tail)
            if open {
                ScrollView(.horizontal) {
                    SelectableText(text: MacMarkdown.plain(r.json, font: .monospacedSystemFont(ofSize: 11, weight: .regular),
                                                           color: Theme.codeInk, lineSpacing: 0),
                                   source: r.json, wraps: false)
                        .padding(Space.s)
                }
                .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .padding(.leading, Col.index + 8)
            }
        }
        .font(.system(size: 11, design: .monospaced))
        .padding(.horizontal, Space.m).padding(.vertical, 4)
        .contentShape(Rectangle())
        .onTapGesture { if open { expanded.remove(r.id) } else { expanded.insert(r.id) } }
        .contextMenu {
            Button("Copy Data") { copy(r.json) }
            Button("Copy Row") { copy([r.index, r.type, r.turnStep, r.time.map(Self.timeFormat.string) ?? "", r.summary].joined(separator: "\t")) }
        }
    }

    private func copy(_ s: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(s, forType: .string)
    }

    private enum Col {
        static let index: CGFloat = 48, type: CGFloat = 150, turn: CGFloat = 44, time: CGFloat = 92
    }

    static let timeFormat: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss.SSS"
        f.timeZone = TimeZone(identifier: "UTC")
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()
}
