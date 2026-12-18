import SwiftUI
#if os(iOS)
import UIKit
#endif

/// The fold of the iPhone Duo's inner display, in the root view's coordinates.
/// Opened like a book (landscape, 951 x 669 pt), the fold runs down the middle
/// and splits the screen into two phone-sized pages: RootView pins the phone's
/// drawer on the left page and shows the phone's tabs on the right one.
/// Folded, the outer display is a compact iPhone screen and the phone layout applies.
struct DuoHinge: Equatable {
    /// Where the left page ends: the fold's region starts here.
    var minX: CGFloat
    /// Where the right page starts: the fold's region ends here.
    var maxX: CGFloat

    /// The fold that divides `proxy`'s area into a left and a right page, or nil:
    /// no fold (any iPad, a folded Duo), a fold across the screen (the open Duo
    /// held upright), or a system before iOS 27.1. Inactive folds count too, so
    /// the pages keep their widths while the phone is held flat.
    static func vertical(in proxy: GeometryProxy) -> DuoHinge? {
        #if os(iOS) && compiler(>=6.3)
        if #available(iOS 27.1, *) {
            let width = proxy.size.width
            for region in proxy.reservedRegions(kind: .division, options: .includeInactive) {
                let f = region.frame
                guard f.width.isFinite, f.height.isFinite, f.height > f.width,
                      f.minX > width * 0.25, f.maxX < width * 0.75 else { continue }
                return DuoHinge(minX: f.minX.rounded(.down), maxX: f.maxX.rounded(.up))
            }
        }
        #endif
        return nil
    }
}

#if os(iOS)
enum DuoLayout {
    /// The iPhone idiom: on the Duo's inner display (regular width) the app keeps
    /// the phone's screens rather than the iPad's sidebar layout (RootView).
    @MainActor static var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
}

extension View {
    /// Keeps `hinge` set to the vertical fold under this view (DuoHinge.vertical).
    func readsDuoHinge(_ hinge: Binding<DuoHinge?>) -> some View {
        background { DuoHingeReader(hinge: hinge) }
    }
}

/// Reads the fold under its area. The system reports the fold a few layout passes
/// after a launch or a size change (open, fold, turn), and a later report brings no
/// new size, so the reader asks again a few times after each size change.
private struct DuoHingeReader: View {
    @Binding var hinge: DuoHinge?
    @State private var pass = 0
    @State private var size: CGSize = .zero

    var body: some View {
        GeometryReader { proxy in
            let _ = pass
            Color.clear
                .onChange(of: DuoHinge.vertical(in: proxy), initial: true) { _, new in
                    guard hinge != new else { return }
                    // The pages appear in place: a late report must not slide the drawer
                    // in over the chat page.
                    var t = Transaction()
                    t.disablesAnimations = true
                    withTransaction(t) { hinge = new }
                }
                .onChange(of: proxy.size, initial: true) { _, new in size = new }
        }
        .task(id: size) {
            for _ in 0..<8 {
                try? await Task.sleep(for: .milliseconds(250))
                if Task.isCancelled { return }
                pass += 1
            }
        }
    }
}

#endif

/// The fold between the two pages: the chat's background with a hairline on
/// the crease, so the pages read as two sheets of one book.
struct DuoCrease: View {
    var width: CGFloat

    var body: some View {
        Theme.bg
            .overlay { Rectangle().fill(Theme.hairline).frame(width: 0.5) }
            .frame(width: width)
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}
