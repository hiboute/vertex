import SwiftUI
import UIKit

/// Colors of the keyboard: the system keyboard's greys, Vertex's ink for the main button and
/// DeepSeek blue for what changed (the app's Theme.accent and Theme.brand).
private enum KB {
    static func dyn(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
    static let key = dyn(0xFFFFFF, 0x6B6B6B)
    static let special = dyn(0xABB0BA, 0x464646)
    static let text = dyn(0x0F1115, 0xF9FAFB)
    static let secondary = dyn(0x5B616E, 0xB4B8C0)
    static let card = dyn(0xF6F7F9, 0x2C2C2E)
    static let chip = dyn(0xFFFFFF, 0x3A3A3C)
    static let ink = dyn(0x0F1115, 0xF9FAFB)
    static let onInk = dyn(0xFFFFFF, 0x0F1115)
    static let brand = dyn(0x4176E6, 0x7AAAFF)
    static let brandTint = dyn(0xE6EEFC, 0x1F2E4D)
    static let shadow = dyn(0x898A8D, 0x000000)
}

private extension View {
    /// No soft scroll edge (iOS 26 and later): in rows as short as the keyboard's, it blurs the
    /// whole row of chips, not just its ends.
    @ViewBuilder func noEdgeBlur() -> some View {
        if #available(iOS 26.0, *) { scrollEdgeEffectHidden(true, for: .all) } else { self }
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

struct KeyboardView: View {
    static let barHeight: CGFloat = 48
    static let keysHeight: CGFloat = 216
    static let height: CGFloat = barHeight + keysHeight

    @Bindable var model: KeyboardModel

    var body: some View {
        VStack(spacing: 0) {
            ActionBar(model: model).frame(height: Self.barHeight)
            Group {
                switch model.panel {
                case .keys: Keys(model: model)
                case .ask: VStack(spacing: 0) { AskField(model: model); Keys(model: model) }
                case .tones: TonePicker(model: model)
                case .languages: LanguagePicker(model: model)
                case .working(let a): WorkingCard(action: a, cancel: model.dismiss)
                case .result(let o): ResultCard(outcome: o, model: model)
                case .failed(let m, let open): FailedCard(message: m, canOpenApp: open, model: model)
                }
            }
            .frame(height: model.panel == .ask ? Self.keysHeight + 4 : Self.keysHeight)
        }
        .foregroundStyle(KB.text)
    }
}

// MARK: - Actions

private struct ActionBar: View {
    @Bindable var model: KeyboardModel
    private let shown: [WritingAction] = [.improve, .fix, .rephrase, .tone, .fluent, .translate, .ask]

    var body: some View {
        HStack(spacing: 6) {
            Button { model.panel == .keys ? model.choose(.ask) : model.dismiss() } label: {
                VertexMark().frame(width: 30, height: 30)
            }
            .accessibilityLabel(model.panel == .keys ? "Ask Vertex" : "Back to the keys")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(shown) { a in
                        Chip(title: a.title, symbol: a.symbol, selected: selected(a)) { model.choose(a) }
                    }
                }
                .padding(.horizontal, 2)
            }
            .noEdgeBlur()
            Button(action: model.dictate) {
                Image(systemName: "mic").font(.system(size: 17, weight: .medium)).frame(width: 34, height: 34)
                    .background(KB.chip, in: Circle())
            }
            .accessibilityLabel("Dictate in Vertex")
        }
        .padding(.horizontal, 6)
    }

    private func selected(_ a: WritingAction) -> Bool {
        switch model.panel {
        case .tones: a == .tone
        case .languages: a == .translate
        case .ask: a == .ask
        case .working(let w): a == w
        case .result(let o): a == o.action
        default: false
        }
    }
}

private struct Chip: View {
    var title: String
    var symbol: String
    var selected: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                Text(title).font(.system(size: 15, weight: .medium))
            }
            .padding(.horizontal, 12).frame(height: 34)
            .background(selected ? KB.brandTint : KB.chip, in: Capsule())
            .overlay(Capsule().strokeBorder(selected ? KB.brand : .clear, lineWidth: 1.5))
            .foregroundStyle(selected ? KB.brand : KB.text)
        }
        .buttonStyle(.plain)
    }
}

/// The Vertex mark, drawn: a ring with a dot, in ink.
private struct VertexMark: View {
    var body: some View {
        ZStack {
            Circle().fill(KB.ink)
            Image(systemName: "sparkle").font(.system(size: 14, weight: .bold)).foregroundStyle(KB.onInk)
        }
    }
}

// MARK: - Panels

private struct AskField: View {
    @Bindable var model: KeyboardModel
    private let ideas = ["Reply to this", "Make it shorter", "Add a polite opening", "Write a thank-you note", "Turn into a list"]

    var body: some View {
        VStack(spacing: 4) {
            HStack(spacing: 6) {
                Text(model.instruction.isEmpty ? "Ask Vertex to write or change…" : model.instruction)
                    .font(.system(size: 15))
                    .foregroundStyle(model.instruction.isEmpty ? KB.secondary : KB.text)
                    .lineLimit(1).truncationMode(.head)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: model.submitAsk) {
                    Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold)).foregroundStyle(KB.onInk)
                        .frame(width: 28, height: 28).background(model.instruction.isEmpty ? KB.secondary : KB.ink, in: Circle())
                }
                .disabled(model.instruction.isEmpty)
                .accessibilityLabel("Send to Vertex")
            }
            .padding(.leading, 12).padding(.trailing, 4).frame(height: 36)
            .background(KB.chip, in: RoundedRectangle(cornerRadius: 18))
            if model.instruction.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(ideas, id: \.self) { idea in
                            Button { model.instruction = idea; model.submitAsk() } label: {
                                Text(idea).font(.system(size: 13)).padding(.horizontal, 10).frame(height: 26)
                                    .background(KB.card, in: Capsule())
                            }.buttonStyle(.plain)
                        }
                    }
                }
                .noEdgeBlur()
            }
        }
        .padding(.horizontal, 8).padding(.bottom, 4)
        .frame(height: model.instruction.isEmpty ? 70 : 44)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct TonePicker: View {
    var model: KeyboardModel
    var body: some View {
        PickerGrid(title: "Make it sound", items: WritingTone.allCases.map { ($0.rawValue, $0.title) }) { id in
            model.run(.tone, tone: WritingTone(rawValue: id))
        } close: { model.dismiss() }
    }
}

private struct LanguagePicker: View {
    var model: KeyboardModel
    var body: some View {
        let first = model.lastLanguage
        let list = [first] + WritingLanguages.all.filter { $0 != first }
        PickerGrid(title: "Translate into", items: list.map { ($0, $0) }) { model.run(.translate, language: $0) } close: { model.dismiss() }
    }
}

private struct PickerGrid: View {
    var title: String
    var items: [(String, String)]
    var pick: (String) -> Void
    var close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            CardHeader(title: title, close: close)
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 8)], spacing: 8) {
                    ForEach(items, id: \.0) { item in
                        Button { pick(item.0) } label: {
                            Text(item.1).font(.system(size: 15, weight: .medium)).frame(maxWidth: .infinity).frame(height: 40)
                                .background(KB.chip, in: RoundedRectangle(cornerRadius: 10))
                        }.buttonStyle(.plain)
                    }
                }
            }
            .noEdgeBlur()
        }
        .padding(12)
        .background(KB.card, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 6).padding(.bottom, 6)
    }
}

private struct CardHeader: View {
    var title: String
    var close: () -> Void
    var body: some View {
        HStack {
            Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(KB.secondary)
            Spacer()
            Button(action: close) {
                Image(systemName: "keyboard").font(.system(size: 15, weight: .medium)).frame(width: 30, height: 26)
            }
            .accessibilityLabel("Back to the keys")
        }
    }
}

private struct WorkingCard: View {
    var action: WritingAction
    var cancel: () -> Void
    @State private var pulse = false
    var body: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: action.symbol).font(.system(size: 26, weight: .medium)).foregroundStyle(KB.brand)
                .scaleEffect(pulse ? 1.12 : 0.92).opacity(pulse ? 1 : 0.6)
                .animation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true), value: pulse)
            Text("Vertex is writing…").font(.system(size: 15)).foregroundStyle(KB.secondary)
            Button("Cancel", action: cancel).font(.system(size: 15, weight: .medium))
            Spacer()
        }
        .frame(maxWidth: .infinity)
        .background(KB.card, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 6).padding(.bottom, 6)
        .onAppear { pulse = true }
    }
}

private struct ResultCard: View {
    var outcome: KeyboardModel.Outcome
    var model: KeyboardModel
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            CardHeader(title: outcome.heading) { model.dismiss() }
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    marked.font(.system(size: 17)).frame(maxWidth: .infinity, alignment: .leading)
                    if !outcome.result.note.isEmpty {
                        Text(outcome.result.note).font(.system(size: 14)).foregroundStyle(KB.secondary)
                    }
                }
            }
            .noEdgeBlur()
            HStack(spacing: 10) {
                Button(action: model.accept) {
                    Text(outcome.action == .ask && outcome.original.isEmpty ? "Insert" : "Use this version")
                        .font(.system(size: 16, weight: .semibold)).foregroundStyle(KB.onInk)
                        .padding(.horizontal, 18).frame(height: 40).background(KB.ink, in: Capsule())
                }
                Button("Dismiss", action: model.dismiss).font(.system(size: 16, weight: .medium)).foregroundStyle(KB.text)
                Spacer()
                Button(action: model.retry) { Image(systemName: "arrow.clockwise").frame(width: 36, height: 36) }
                    .accessibilityLabel("Try again")
                Button { model.copyResult(); copied = true } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc").frame(width: 36, height: 36)
                }
                .accessibilityLabel("Copy")
            }
            .font(.system(size: 16, weight: .medium))
        }
        .padding(12)
        .background(KB.card, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 6).padding(.bottom, 6)
    }

    /// The new text, its changes in blue and underlined.
    private var marked: Text {
        var s = AttributedString()
        for p in outcome.pieces {
            var a = AttributedString(p.text)
            if p.changed {
                a.foregroundColor = KB.brand
                a.backgroundColor = KB.brandTint
                a.underlineStyle = .single
            }
            s += a
        }
        return Text(s)
    }
}

private struct FailedCard: View {
    var message: String
    var canOpenApp: Bool
    var model: KeyboardModel
    var body: some View {
        VStack(spacing: 12) {
            CardHeader(title: "Vertex") { model.dismiss() }
            Spacer()
            Text(message).font(.system(size: 15)).multilineTextAlignment(.center).padding(.horizontal, 8)
            HStack(spacing: 12) {
                if canOpenApp {
                    Button("Open Vertex", action: model.openApp)
                        .font(.system(size: 15, weight: .semibold)).foregroundStyle(KB.onInk)
                        .padding(.horizontal, 16).frame(height: 36).background(KB.ink, in: Capsule())
                } else {
                    Button("Try again", action: model.retry).font(.system(size: 15, weight: .semibold))
                }
                Button("Back to the keys", action: model.dismiss).font(.system(size: 15))
            }
            Spacer()
        }
        .padding(12)
        .background(KB.card, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 6).padding(.bottom, 6)
    }
}

// MARK: - Keys

private struct Keys: View {
    @Bindable var model: KeyboardModel

    private static let letters = [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
                                  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
                                  ["z", "x", "c", "v", "b", "n", "m"]]
    private static let numbers = [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
                                  ["-", "/", ":", ";", "(", ")", "€", "&", "@", "\""],
                                  [".", ",", "?", "!", "'"]]
    private static let symbols = [["[", "]", "{", "}", "#", "%", "^", "*", "+", "="],
                                  ["_", "\\", "|", "~", "<", ">", "$", "£", "₹", "•"],
                                  [".", ",", "?", "!", "'"]]

    var body: some View {
        let rows = model.layer == .letters ? Self.letters : model.layer == .numbers ? Self.numbers : Self.symbols
        GeometryReader { geo in
            let unit = (geo.size.width - 6) / 10
            VStack(spacing: 11) {
                row(rows[0], unit: unit)
                row(rows[1], unit: unit)
                HStack(spacing: 0) {
                    if model.layer == .letters {
                        Key(symbol: model.capsLock ? "capslock.fill" : model.shift ? "shift.fill" : "shift", special: !model.shift,
                            width: unit * 1.35) { model.toggleShift() }
                    } else {
                        Key(label: model.layer == .numbers ? "#+=" : "123", special: true, width: unit * 1.35) {
                            model.layer = model.layer == .numbers ? .symbols : .numbers
                        }
                    }
                    Spacer(minLength: 0)
                    ForEach(rows[2], id: \.self) { k in letter(k, width: model.layer == .letters ? unit : unit * 1.4) }
                    Spacer(minLength: 0)
                    RepeatKey(width: unit * 1.35, action: model.backspace)
                }
                HStack(spacing: 0) {
                    Key(label: model.layer == .letters ? "123" : "ABC", special: true, width: unit * 1.25) {
                        model.layer = model.layer == .letters ? .numbers : .letters
                    }
                    if model.needsGlobe {
                        Key(symbol: "globe", special: true, width: unit * 1.1, action: model.nextKeyboard)
                    }
                    Key(label: "space", special: false, width: nil, action: model.space)
                    Key(label: model.panel == .ask ? "ask" : model.returnTitle, special: model.panel != .ask, width: unit * 2.1,
                        prominent: model.panel == .ask, action: model.returnKey)
                }
            }
            .padding(.horizontal, 3).padding(.top, 8).padding(.bottom, 4)
        }
    }

    private func row(_ keys: [String], unit: CGFloat) -> some View {
        HStack(spacing: 0) {
            Spacer(minLength: 0)
            ForEach(keys, id: \.self) { k in letter(k, width: unit) }
            Spacer(minLength: 0)
        }
    }

    private func letter(_ k: String, width: CGFloat) -> some View {
        let shown = model.layer == .letters && (model.shift || model.capsLock) ? k.uppercased() : k
        return Key(label: shown, special: false, width: width, big: model.layer == .letters) { model.type(k) }
    }
}

private struct Key: View {
    var label: String? = nil
    var symbol: String? = nil
    var special: Bool
    var width: CGFloat?
    var big = false
    var prominent = false
    var action: () -> Void

    var body: some View {
        Button(action: { UIDevice.current.playInputClick(); action() }) {
            Group {
                if let symbol { Image(systemName: symbol).font(.system(size: 18, weight: .regular)) }
                else { Text(label ?? "").font(.system(size: big ? 23 : 16, weight: big ? .regular : .regular)) }
            }
            .frame(maxWidth: width == nil ? .infinity : width! - 6, minHeight: 42, maxHeight: 42)
            .background(prominent ? KB.ink : special ? KB.special : KB.key, in: RoundedRectangle(cornerRadius: 5))
            .foregroundStyle(prominent ? KB.onInk : KB.text)
            .shadow(color: KB.shadow.opacity(0.35), radius: 0, x: 0, y: 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 3)
        .frame(width: width)
        .accessibilityLabel(label ?? symbol ?? "")
    }
}

/// Backspace: once on a tap, again and again while held.
private struct RepeatKey: View {
    var width: CGFloat
    var action: () -> Void
    @State private var timer: Timer?
    @State private var down = false

    var body: some View {
        Image(systemName: down ? "delete.left.fill" : "delete.left").font(.system(size: 18))
            .frame(width: width - 6, height: 42)
            .background(KB.special, in: RoundedRectangle(cornerRadius: 5))
            .shadow(color: KB.shadow.opacity(0.35), radius: 0, x: 0, y: 1)
            .padding(.horizontal, 3)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !down else { return }
                    down = true
                    UIDevice.current.playInputClick()
                    action()
                    timer = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: false) { _ in
                        Task { @MainActor in
                            timer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { _ in Task { @MainActor in action() } }
                        }
                    }
                }
                .onEnded { _ in down = false; timer?.invalidate(); timer = nil })
            .accessibilityLabel("Delete")
            .accessibilityAddTraits(.isButton)
    }
}
