import SwiftUI

// Presenting a deck (SlidesEditorView.swift's Present menu), as the web's Present: the slides full
// screen with their transitions (fade, push) and click steps, the notes on the slide with N or the
// Notes button; and the presenter view: the time, the slide and step now, the next step or slide,
// and the notes, with Previous and Next.

/// How the editor presents: the slides alone, or the presenter view; from a slide index.
enum SlidePresentMode: Identifiable, Equatable {
    case show(Int)
    case presenter(Int)

    var id: String {
        switch self {
        case .show(let i): return "show-\(i)"
        case .presenter(let i): return "presenter-\(i)"
        }
    }
}

/// The deck full screen: one slide (or click step) at a time; tap, swipe, the arrow keys, space,
/// Page Up and Page Down move, Home and End jump, N shows the notes, Esc ends.
struct SlidesPresentView: View {
    var deck: SlideDeck
    var look: SlideLook
    var start: Int
    var done: () -> Void

    @State private var at = SlidePresentAt(index: 0)
    @State private var showNotes = false
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var current: Slide? { deck.slides.indices.contains(at.index) ? deck.slides[at.index] : nil }

    var body: some View {
        GeometryReader { g in
            let scale = max(0.05, min(g.size.width / CGFloat(deck.width), g.size.height / 900))
            ZStack {
                Color.black.ignoresSafeArea()
                if let slide = current {
                    SlideCanvas(slide: slide, look: look, width: deck.width, scale: scale, step: SlideBuild(slide).count > 0 ? at.step : nil)
                        .id(slide.id)
                        .transition(entry(slide))
                }
                if showNotes, let slide = current {
                    VStack {
                        Spacer()
                        Text(slide.notes.isEmpty ? "No notes for this slide." : slide.notes)
                            .font(.system(size: 20))
                            .lineLimit(8)
                            .foregroundStyle(Color.white.opacity(slide.notes.isEmpty ? 0.6 : 0.95))
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 18).padding(.vertical, 14)
                            .frame(maxWidth: 900)
                            .background(Color(red: 0.08, green: 0.08, blue: 0.09).opacity(0.9), in: RoundedRectangle(cornerRadius: 12))
                        .padding(.horizontal, 24).padding(.bottom, 34)
                        .onTapGesture {}
                    }
                    .accessibilityIdentifier("slides.presentNotes")
                }
                VStack {
                    HStack(spacing: 8) {
                        Spacer()
                        Button { showNotes.toggle() } label: { Label(showNotes ? "Hide notes" : "Notes", systemImage: "text.alignleft") }
                            .buttonStyle(.bordered)
                            .tint(.white)
                        Button("Done", action: done)
                            .buttonStyle(.bordered)
                            .tint(.white)
                    }
                    .padding(12)
                    Spacer()
                    HStack {
                        Spacer()
                        Text("\(at.index + 1) / \(deck.slides.count)")
                            .font(.caption).foregroundStyle(.white.opacity(0.5))
                            .padding(12)
                    }
                }
            }
            .frame(width: g.size.width, height: g.size.height)
            .clipped()
            .contentShape(Rectangle())
            .onTapGesture { move(1) }
            .gesture(DragGesture(minimumDistance: 30).onEnded { v in move(v.translation.width < 0 ? 1 : -1) })
        }
        .focusable()
        .focused($focused)
        .onKeyPress(.rightArrow) { move(1); return .handled }
        .onKeyPress(.downArrow) { move(1); return .handled }
        .onKeyPress(.space) { move(1); return .handled }
        .onKeyPress(.pageDown) { move(1); return .handled }
        .onKeyPress(.return) { move(1); return .handled }
        .onKeyPress(.leftArrow) { move(-1); return .handled }
        .onKeyPress(.upArrow) { move(-1); return .handled }
        .onKeyPress(.pageUp) { move(-1); return .handled }
        .onKeyPress(.delete) { move(-1); return .handled }
        .onKeyPress(.home) { jump(0); return .handled }
        .onKeyPress(.end) { jump(deck.slides.count - 1); return .handled }
        .onKeyPress(characters: CharacterSet(charactersIn: "nN")) { _ in showNotes.toggle(); return .handled }
        .onKeyPress(.escape) { done(); return .handled }
        .onAppear { at = SlidePresentAt(index: min(max(0, start), max(0, deck.slides.count - 1))); focused = true }
        #if os(iOS)
        .statusBarHidden(true)
        #endif
        .accessibilityIdentifier("slides.presenting")
    }

    private func move(_ delta: Int) {
        let next = delta > 0 ? at.forward(deck.slides) : at.back(deck.slides)
        guard next != at else { return }
        let moves = next.index != at.index && deck.slides.indices.contains(next.index) && deck.slides[next.index].transition != nil
        if moves && !reduceMotion {
            withAnimation(.easeOut(duration: 0.5)) { at = next }
        } else {
            at = next
        }
    }

    private func jump(_ i: Int) {
        guard deck.slides.indices.contains(i) else { return }
        at = SlidePresentAt(index: i, step: 0, dir: i >= at.index ? 1 : -1)
    }

    /// How a slide comes in: its transition (fade, or push from the side it comes from); the slide it replaces goes at once.
    private func entry(_ slide: Slide) -> AnyTransition {
        guard !reduceMotion, at.dir != 0 else { return .identity }
        switch slide.transition {
        case "fade": return .asymmetric(insertion: .opacity, removal: .identity)
        case "push": return .asymmetric(insertion: .move(edge: at.dir < 0 ? .leading : .trailing), removal: .identity)
        default: return .identity
        }
    }
}

/// The presenter view: the time since the show started, the slide and step now, the next step or
/// slide, and the notes; Previous and Next, the arrow keys and swipes on the slide move, Esc ends.
struct SlidesPresenterView: View {
    var deck: SlideDeck
    var look: SlideLook
    var start: Int
    var done: () -> Void

    @State private var at = SlidePresentAt(index: 0)
    @State private var started = Date()
    @FocusState private var focused: Bool

    private static let background = Color(red: 0.086, green: 0.09, blue: 0.102)
    private static let ink = Color(red: 0.925, green: 0.933, blue: 0.949)
    private static let dim = Color(red: 0.64, green: 0.655, blue: 0.69)
    private static let end = Color(red: 1, green: 0.608, blue: 0.561)

    /// Seconds as the presenter view's clock shows them: 00:04:09.
    static func clock(_ seconds: Int) -> String {
        let s = max(0, seconds)
        func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
        return two(s / 3600) + ":" + two(s / 60 % 60) + ":" + two(s % 60)
    }

    /// "Slide 2 of 5", and the click step on a slide built step by step: "Slide 2 of 5 · step 1 of 3".
    static func position(_ at: SlidePresentAt, slides: [Slide]) -> String {
        let count = slides.indices.contains(at.index) ? SlideBuild(slides[at.index]).count : 0
        return "Slide \(at.index + 1) of \(slides.count)" + (count > 0 ? " \u{00b7} step \(at.step) of \(count)" : "")
    }

    private var current: Slide? { deck.slides.indices.contains(at.index) ? deck.slides[at.index] : nil }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width >= 600 && g.size.width >= g.size.height * 1.15
            VStack(alignment: .leading, spacing: 14) {
                header
                if wide {
                    HStack(alignment: .top, spacing: 18) {
                        now(CGSize(width: g.size.width * 0.6 - 30, height: g.size.height - 150))
                            .frame(maxHeight: .infinity)
                        side(width: g.size.width * 0.4 - 24, nextHeight: g.size.height * 0.34)
                    }
                } else {
                    now(CGSize(width: g.size.width - 36, height: g.size.height * 0.36))
                    side(width: g.size.width - 36, nextHeight: g.size.height * 0.16)
                }
                footer
            }
            .padding(.horizontal, 18).padding(.vertical, 16)
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
        }
        .background(Self.background.ignoresSafeArea())
        .foregroundStyle(Self.ink)
        .environment(\.colorScheme, .dark)
        .focusable()
        .focused($focused)
        .onKeyPress(.rightArrow) { move(1); return .handled }
        .onKeyPress(.downArrow) { move(1); return .handled }
        .onKeyPress(.space) { move(1); return .handled }
        .onKeyPress(.pageDown) { move(1); return .handled }
        .onKeyPress(.leftArrow) { move(-1); return .handled }
        .onKeyPress(.upArrow) { move(-1); return .handled }
        .onKeyPress(.pageUp) { move(-1); return .handled }
        .onKeyPress(.escape) { done(); return .handled }
        .onAppear {
            at = SlidePresentAt(index: min(max(0, start), max(0, deck.slides.count - 1)))
            started = Date()
            focused = true
        }
        #if os(iOS)
        .statusBarHidden(true)
        #endif
        .accessibilityIdentifier("slides.presenter")
    }

    private var header: some View {
        HStack(spacing: 18) {
            TimelineView(.periodic(from: started, by: 1)) { context in
                Text(Self.clock(Int(context.date.timeIntervalSince(started))))
                    .font(.system(size: 30, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                    .accessibilityIdentifier("slides.presenterClock")
            }
            Text(Self.position(at, slides: deck.slides))
                .font(.callout)
                .foregroundStyle(Self.dim)
                .lineLimit(1)
            Spacer(minLength: 8)
            Button("End show", action: done)
                .buttonStyle(.bordered)
                .tint(Self.end)
        }
    }

    private func slideView(_ slide: Slide, step: Int, box: CGSize) -> some View {
        let scale = max(0.05, min(max(1, box.width) / CGFloat(deck.width), max(1, box.height) / 900))
        return SlideCanvas(slide: slide, look: look, width: deck.width, scale: scale, step: SlideBuild(slide).count > 0 ? step : nil)
    }

    @ViewBuilder private func now(_ box: CGSize) -> some View {
        if let slide = current {
            slideView(slide, step: at.step, box: box)
                .frame(width: max(1, box.width), height: max(1, box.height))
                .contentShape(Rectangle())
                .onTapGesture { move(1) }
                .gesture(DragGesture(minimumDistance: 30).onEnded { v in move(v.translation.width < 0 ? 1 : -1) })
        }
    }

    private func side(width: CGFloat, nextHeight: CGFloat) -> some View {
        let next = at.next(deck.slides)
        return VStack(alignment: .leading, spacing: 12) {
            sectionTitle(next == nil ? "End of the deck" : next?.index == at.index ? "Next step" : "Next slide")
            if let next, deck.slides.indices.contains(next.index) {
                slideView(deck.slides[next.index], step: next.step, box: CGSize(width: width, height: nextHeight))
                    .overlay(Rectangle().strokeBorder(Color.white.opacity(0.16), lineWidth: 1))
            }
            sectionTitle("Notes")
            ScrollView {
                let notes = current?.notes ?? ""
                Text(notes.isEmpty ? "No notes for this slide." : notes)
                    .font(.system(size: notes.isEmpty ? 15 : 22))
                    .lineSpacing(4)
                    .foregroundStyle(notes.isEmpty ? Self.dim : Self.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("slides.presenterNotes")
            }
        }
        .frame(width: max(1, width), alignment: .topLeading)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func sectionTitle(_ s: String) -> some View {
        Text(s.uppercased())
            .font(.caption.weight(.semibold))
            .tracking(0.5)
            .foregroundStyle(Self.dim)
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Button("\u{2039} Previous") { move(-1) }
                .disabled(at.isStart)
            Button("Next \u{203a}") { move(1) }
                .disabled(at.next(deck.slides) == nil)
                .accessibilityIdentifier("slides.presenterNext")
            Text("Arrow keys or a swipe on the slide move; Esc ends.")
                .font(.footnote)
                .foregroundStyle(Self.dim)
                .lineLimit(1)
        }
        .buttonStyle(.bordered)
    }

    private func move(_ delta: Int) {
        at = delta > 0 ? at.forward(deck.slides) : at.back(deck.slides)
    }
}
