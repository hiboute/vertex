#if os(iOS)
import SwiftUI
import UIKit

/// The fold of the iPhone Duo's inner display, in the root view's coordinates.
/// Opened like a book (landscape, 951 x 669 pt), the fold runs down the middle
/// and splits the screen into two phone-sized pages: PadRootView puts the
/// sidebar (or the browser) on the left page and the chat on the right one.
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
        #if compiler(>=6.3)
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

enum DuoLayout {
    /// An iPhone at regular width: the Duo's inner display, which reports the
    /// phone idiom while being nearly as wide as an iPad mini.
    @MainActor static var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }

    /// The sidebar on a wide iPhone with no fold between two pages (the open Duo
    /// held upright, 669 pt wide): narrower than the iPad's, so the chat keeps
    /// about a phone's width beside it.
    static func sidebarWidth(window: CGFloat) -> CGFloat {
        min(PadLayout.sidebarWidth, max(280, (window * 0.42).rounded()))
    }
}

extension View {
    /// Keeps `hinge` set to the vertical fold under this view (DuoHinge.vertical).
    func readsDuoHinge(_ hinge: Binding<DuoHinge?>) -> some View {
        background {
            GeometryReader { proxy in
                Color.clear.onChange(of: DuoHinge.vertical(in: proxy), initial: true) { _, new in
                    if hinge.wrappedValue != new { hinge.wrappedValue = new }
                }
            }
        }
    }
}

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
#endif
