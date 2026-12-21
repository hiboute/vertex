import SwiftUI

/// Replaces the composer while the agent waits for an approval.
struct ApprovalCard: View {
    var request: PendingRequest
    var toolArgs: JSONValue?
    var decide: (_ allow: Bool) -> Void
    @State private var busy = false
    #if os(macOS)
    @State private var keys = QuietKeyboard()
    #endif

    var body: some View {
        if case .approval(let tool, _, let reason) = request.kind {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Image(systemName: "shield.lefthalf.filled").font(.scaled(size: 16))
                        .foregroundStyle(Theme.warn)
                        .frame(width: 36, height: 36)
                        .background(Theme.warnTint, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(headline(reason)).font(Typo.bodyStrong)
                        Text("\(tool) wants to \(subhead(reason))").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                    }
                }
                if let cmd = command {
                    ScrollView(.horizontal) {
                        Text(cmd).font(Theme.mono).fixedSize(horizontal: true, vertical: false)
                            .padding(.horizontal, 12).padding(.vertical, 10)
                    }
                    .scrollIndicators(.hidden)
                    .background(Theme.codeBlock, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Theme.borderSoft))
                }
                if let why = justification(reason) {
                    Text(why).font(Typo.callout).foregroundStyle(Theme.secondary)
                }
                HStack(spacing: 10) {
                    Button("Reject") { busy = true; Haptics.reject(); decide(false) }
                        .buttonStyle(.ds(.secondary))
                        #if os(macOS)
                        .keyboardShortcut(keys.isQuiet ? .cancelAction : nil).help("Reject (Esc)")
                        #endif
                    Button("Allow once") { busy = true; Haptics.approve(); decide(true) }
                        .buttonStyle(.ds(.primary))
                        #if os(macOS)
                        .keyboardShortcut(keys.isQuiet ? .defaultAction : nil).help("Allow once (Return)")
                        #endif
                }
                .disabled(busy)
            }
            .padding(Space.l)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Size.cardRadius + Space.s, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Size.cardRadius + Space.s, style: .continuous).stroke(Theme.warnBorder, lineWidth: 1))
            .shadow(color: .black.opacity(0.05), radius: 12, y: 4)
            .padding(.horizontal, Space.m).padding(.bottom, Space.s)
            .foregroundStyle(Theme.ink)
            .onChange(of: request.id) { _, _ in busy = false }
            #if os(macOS)
            // The card takes the composer's place, maybe in the middle of a sentence:
            // Return and Esc answer it only once the typing has stopped.
            .onAppear { keys.start() }
            .onChange(of: request.id) { _, _ in keys.start() }
            .onDisappear { keys.stop() }
            #endif
        }
    }

    private var command: String? {
        toolArgs?["command"]?.string ?? toolArgs?["file_path"]?.string
    }

    private func headline(_ reason: String) -> String {
        reason.contains("danger-full-access") ? "Run with full access?" : "Allow this action?"
    }

    private func subhead(_ reason: String) -> String {
        reason.contains("danger-full-access") ? "leave the workspace sandbox" : "run outside the current rules"
    }

    /// The model's justification follows the first colon in the reason.
    private func justification(_ reason: String) -> String? {
        if let j = toolArgs?["justification"]?.string, !j.isEmpty { return j }
        guard let r = reason.range(of: ": ") else { return reason.isEmpty ? nil : reason }
        return String(reason[r.upperBound...])
    }
}

/// Inline card for `ask_user_question`.
struct QuestionCard: View {
    var request: PendingRequest
    var submit: ([String: (selected: [String], custom: String?)]) -> Void

    @State private var index = 0
    @State private var selected: [String: Set<String>] = [:]
    @State private var custom: [String: String] = [:]
    @State private var sent = false

    var body: some View {
        if case .questions(let qs) = request.kind, !qs.isEmpty {
            let q = qs[min(index, qs.count - 1)]
            VStack(alignment: .leading, spacing: 8) {
                if qs.count > 1 {
                    Text("Question \(index + 1) of \(qs.count)").font(Typo.footnote).foregroundStyle(Theme.tertiary)
                } else if let h = q.header {
                    DSBadge(text: h, tone: .neutral)
                }
                Text(q.question).font(Typo.title).lineSpacing(2)
                ForEach(q.options, id: \.label) { o in option(q, o) }
                TextField("Something else", text: Binding(get: { custom[q.id] ?? "" }, set: { custom[q.id] = $0 }), axis: .vertical)
                    .font(Typo.content)
                    .padding(.horizontal, Space.m).frame(minHeight: 44)
                    .dsField()
                HStack {
                    if index > 0 { Button("Back") { index -= 1 }.foregroundStyle(Theme.secondary) }
                    Spacer()
                    Button("Skip") { advance(qs) }.foregroundStyle(Theme.secondary).padding(.horizontal, Space.s)
                    Button(index == qs.count - 1 ? "Send" : "Next") { advance(qs) }
                        .buttonStyle(.ds(.primary, height: Size.composerButton + 4, fill: false))
                }
                .font(Typo.callout)
                .padding(.top, 4)
                .disabled(sent)
            }
            .padding(Space.l)
            .dsCard(radius: Size.cardRadius)
        }
    }

    private func option(_ q: Question, _ o: Question.Option) -> some View {
        let on = selected[q.id]?.contains(o.label) ?? false
        let recommended = o.label.localizedCaseInsensitiveContains("recommended")
        return Button {
            var s = selected[q.id] ?? []
            if q.multiSelect { if on { s.remove(o.label) } else { s.insert(o.label) } } else { s = on ? [] : [o.label] }
            selected[q.id] = s
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(o.label).font(Typo.calloutStrong)
                    if let d = o.description { Text(d).font(Typo.footnote).foregroundStyle(Theme.tertiary) }
                }
                Spacer()
                if on { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.brand).font(.scaled(size: 16)) }
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, Space.m).padding(.vertical, Space.s).frame(minHeight: 52)
            .background(on || (recommended && selected[q.id] == nil) ? Theme.accentTint : Theme.surface,
                        in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .stroke(on ? Theme.brand : Theme.hairline, lineWidth: on ? 1.5 : 0.5))
            .animation(Motion.standard, value: on)
            .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.ink)
    }

    private func advance(_ qs: [Question]) {
        if index < qs.count - 1 { index += 1; return }
        sent = true
        var out: [String: (selected: [String], custom: String?)] = [:]
        for q in qs {
            let c = custom[q.id]?.trimmingCharacters(in: .whitespacesAndNewlines)
            out[q.id] = (Array(selected[q.id] ?? []), c?.isEmpty == false ? c : nil)
        }
        submit(out)
    }
}

/// Model, reasoning effort and permissions, as a bottom sheet.
struct ModelSheet: View {
    @Environment(HarnessStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var model: ModelChoice?
    @State var effort: String?
    @State var permission: String
    var apply: (ModelChoice?, String?, String) -> Void
    private let initial: (String?, String?, String)

    init(model: ModelChoice?, effort: String?, permission: String, apply: @escaping (ModelChoice?, String?, String) -> Void) {
        _model = State(initialValue: model)
        _effort = State(initialValue: effort)
        _permission = State(initialValue: permission)
        self.apply = apply
        initial = (model?.id, effort, permission)
    }

    var body: some View {
        #if os(macOS)
        macBody
        #else
        phoneBody
        #endif
    }

    #if os(macOS)
    /// The Mac popover: 16 pt padding on every side, sized to its content,
    /// plain rows (one soft fill for the selected model), one spacing scale.
    private var macBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            macSection("Model")
            VStack(spacing: 2) {
                ForEach(store.models) { m in
                    Button { model = m; if !m.efforts.contains(where: { $0.id == effort }) { effort = m.fallbackEffort } } label: {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(m.name).font(.ui(size: 13, weight: .medium))
                                Text(m.groupName).font(.ui(size: 11)).foregroundStyle(Theme.tertiary)
                            }
                            Spacer()
                            if m.id == model?.id { Image(systemName: "checkmark").font(.ui(size: 12, weight: .semibold)) }
                        }
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(m.id == model?.id ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.ink)
                }
            }
            if let efforts = model?.efforts, !efforts.isEmpty {
                macSection("Reasoning effort").padding(.top, 8)
                Segmented(options: efforts.map { ($0.id, Self.titled($0.name)) },
                          selection: Binding(get: { effort ?? model?.fallbackEffort ?? efforts.last!.id }, set: { effort = $0 }))
            }
            macSection("Permissions").padding(.top, 8)
            Segmented(options: store.presets.map { ($0.id, Self.titled($0.name)) }, selection: $permission)
            if permission == "danger-full-access" {
                Text("Full access lets commands run outside the workspace without asking.")
                    .font(.ui(size: 12)).foregroundStyle(Theme.warnText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Done") { dismiss() }
                    .buttonStyle(.borderedProminent).controlSize(.regular)
                    .keyboardShortcut(.defaultAction)
                Button("") { dismiss() }.keyboardShortcut(.cancelAction).hidden().frame(width: 0)
            }
            .padding(.top, 8)
        }
        .buttonStyle(.plain)
        .padding(16)
        .frame(width: 420, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.surface)
        .onDisappear {
            if (model?.id, effort, permission) != initial { apply(model, effort, permission) }
        }
    }

    private func macSection(_ t: String) -> some View {
        Text(t).font(.ui(size: 12, weight: .medium)).foregroundStyle(Theme.secondary)
    }

    /// "auto" → "Auto": names from the server, capitalised like the others.
    static func titled(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    #endif

    private var phoneBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                section("Model")
                ForEach(store.models) { m in
                    Button { model = m; if !m.efforts.contains(where: { $0.id == effort }) { effort = m.fallbackEffort } } label: {
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(m.name).font(Typo.bodyStrong)
                                Text(m.groupName).font(Typo.footnote).foregroundStyle(Theme.tertiary)
                            }
                            Spacer()
                            if m.id == model?.id { Image(systemName: "checkmark").foregroundStyle(Theme.ink).font(.scaled(size: 15, weight: .semibold)) }
                        }
                        .padding(.horizontal, Space.m).frame(minHeight: 56)
                        .background(m.id == model?.id ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.ink)
                }
                if let efforts = model?.efforts, !efforts.isEmpty {
                    section("Reasoning effort").padding(.top, 8)
                    Segmented(options: efforts.map { ($0.id, $0.name) }, selection: Binding(get: { effort ?? model?.fallbackEffort ?? efforts.last!.id }, set: { effort = $0 }))
                }
                section("Permissions").padding(.top, 8)
                Segmented(options: store.presets.map { ($0.id, $0.name) }, selection: $permission)
                if permission == "danger-full-access" {
                    Text("Full access lets commands run outside the workspace without asking.")
                        .font(Typo.footnote).foregroundStyle(Theme.warnText).padding(.horizontal, Space.xs)
                }
            }
            .padding(.horizontal, Space.xl).padding(.top, Space.xl)
        }
        .background(Theme.surface.ignoresSafeArea())
        .presentationDragIndicator(.visible)
        .task { await store.reloadModels() }
        .onDisappear {
            if (model?.id, effort, permission) != initial { apply(model, effort, permission) }
        }
    }

    private func section(_ t: String) -> some View {
        SectionHeader(title: t).padding(.horizontal, Space.xs).padding(.vertical, Space.xs)
    }
}

struct Segmented: View {
    var options: [(String, String)]
    @Binding var selection: String

    var body: some View {
        #if os(macOS)
        ViewThatFits(in: .horizontal) {
            desktopTabs(padding: 20).fixedSize()
            desktopTabs(padding: 10).fixedSize()
            ScrollView(.horizontal, showsIndicators: false) { desktopTabs(padding: 10) }
                .frame(height: 34)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        #else
        phone
        #endif
    }

    #if os(macOS)
    private func desktopTabs(padding: CGFloat) -> some View {
        HStack(spacing: 0) {
            ForEach(options.indices, id: \.self) { i in
                let (id, name) = options[i]
                let on = id == selection
                Button { selection = id } label: {
                    Text(name).font(.ui(size: 14, weight: on ? .medium : .regular))
                        .foregroundStyle(on ? Theme.ink : Theme.secondary)
                        .lineLimit(1)
                        .padding(.horizontal, padding).frame(height: 30)
                        .background(on ? Theme.tabSelection : .clear, in: RoundedRectangle(cornerRadius: 9))
                        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(on ? Theme.borderStrong : .clear))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(2)
        .background(Theme.tabSurface, in: RoundedRectangle(cornerRadius: 11))
    }
    #endif

    private var phone: some View {
        HStack(spacing: 4) {
            ForEach(options.indices, id: \.self) { i in
                let (id, name) = options[i]
                let on = id == selection
                Button { withAnimation(Motion.standard) { selection = id } } label: {
                    Text(name).font(on ? Typo.calloutStrong : Typo.callout)
                        .lineLimit(1).minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: Size.segmentHeight - 8)
                        .background(on ? Theme.surface : .clear, in: Capsule())
                        .shadow(color: .black.opacity(on ? 0.08 : 0), radius: 2, y: 1)
                }
                .foregroundStyle(on ? Theme.ink : Theme.secondary)
            }
        }
        .padding(Space.xs)
        .background(Theme.sunken, in: Capsule())
    }
}
