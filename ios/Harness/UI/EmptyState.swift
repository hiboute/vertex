import SwiftUI

/// EmptyState's empty and error state, drawn with the app's type ramp and colors so a
/// server theme (ServerTheme) reaches it: EmptyState always uses the system face.
/// Same initializers as EmptyState.
struct EmptyState<LabelContent: View, Description: View, Actions: View>: View {
    private let label: LabelContent
    private let description: Description
    private let actions: Actions

    init(@ViewBuilder label: () -> LabelContent, @ViewBuilder description: () -> Description = { EmptyView() },
         @ViewBuilder actions: () -> Actions = { EmptyView() }) {
        self.label = label()
        self.description = description()
        self.actions = actions()
    }

    var body: some View {
        VStack(spacing: Space.m) {
            label.labelStyle(EmptyStateLabelStyle())
            description
                .font(Typo.body)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
            actions
                .font(Typo.bodyStrong)
                .padding(.top, Space.xs)
        }
        .padding(.horizontal, Space.xxl)
        .padding(.vertical, Space.l)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension EmptyState where LabelContent == Label<Text, Image>, Description == Text?, Actions == EmptyView {
    init(_ title: LocalizedStringKey, systemImage: String, description: Text? = nil) {
        self.init(label: { Label(title, systemImage: systemImage) }, description: { description })
    }

    @_disfavoredOverload
    init<S: StringProtocol>(_ title: S, systemImage: String, description: Text? = nil) {
        self.init(label: { Label(title, systemImage: systemImage) }, description: { description })
    }
}

/// The empty state's label: a large muted symbol above a bold centered title.
private struct EmptyStateLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        VStack(spacing: Space.l) {
            configuration.icon
                .font(.scaled(size: 44, weight: .regular, design: .rounded))
                .foregroundStyle(Theme.tertiary)
                .imageScale(.large)
            configuration.title
                .font(Typo.large)
                .foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
        }
    }
}

extension View {
    /// The server theme's glows over a full-screen cover: a cover shows above the window's
    /// root, so the glow drawn over the root (HarnessApp) does not reach it.
    func themeGlowOverCover() -> some View {
        overlay { ThemeGlow() }
    }
}
