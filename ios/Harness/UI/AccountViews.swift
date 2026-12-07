import SwiftUI
import WebKit

/// The signed-in person's GitHub avatar, or their initials.
struct AccountAvatar: View {
    var account: HarnessAccount?
    var fallback: String
    var size: CGFloat

    var body: some View {
        Group {
            if let url = account?.avatar {
                AsyncImage(url: url) { phase in
                    if let img = phase.image { img.resizable().scaledToFill() } else { initials }
                }
            } else {
                initials
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().stroke(Theme.hairline, lineWidth: 1))
        .accessibilityHidden(true)
    }

    private var initials: some View {
        Text(account?.initials ?? fallback).font(Typo.calloutStrong).foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.surface)
    }
}

/// Settings: who is signed in to the harness, People for admins, and Sign out.
struct AccountSection: View {
    @Environment(HarnessStore.self) private var store
    @State private var showPeople = false
    var onSignOut: () -> Void

    var body: some View {
        Section {
            if let a = store.account {
                HStack(spacing: Space.m) {
                    AccountAvatar(account: a, fallback: "", size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(a.name).font(Typo.bodyStrong)
                            if a.isAdmin { DSBadge(text: "Admin", tone: .info) }
                        }
                        Text("@\(a.login)").font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("account.row")
                #if os(macOS)
                // The Mac: People and Sign out side by side under the person.
                HStack(spacing: Space.s) {
                    if a.isAdmin {
                        Button { showPeople = true } label: { Label("People", systemImage: "person.2") }
                            .accessibilityIdentifier("account.people")
                    }
                    Button("Sign out", role: .destructive, action: onSignOut)
                        .accessibilityIdentifier("account.signOut")
                }
                .buttonStyle(.bordered)
                #endif
                #if !os(macOS)
                if a.isAdmin {
                    Button { showPeople = true } label: {
                        Label("People", systemImage: "person.2")
                    }
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("account.people")
                }
                #endif
            }
            #if os(macOS)
            if store.account == nil {
                Button("Sign out", role: .destructive, action: onSignOut).accessibilityIdentifier("account.signOut")
            }
            #else
            Button("Sign out", role: .destructive, action: onSignOut)
                .accessibilityIdentifier("account.signOut")
            #endif
        } header: {
            #if !os(macOS)
            Text("Account")  // the Mac pane already has this title
            #endif
        } footer: {
            if store.account != nil { Text("Signed in to Vertex Harness with GitHub. Sign out ends this device's session.") }
        }
        .sheet(isPresented: $showPeople) {
            NavigationStack {
                HarnessPageView(path: "__harness/admin")
                    .ignoresSafeArea(edges: .bottom)
                    .navigationTitle("People").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showPeople = false } } }
            }
            .dsSheet()
        }
    }
}

/// One of the gate's own pages (`/__harness/...`) with this app's session
/// cookies, in a web view that keeps nothing on disk.
struct HarnessPageView: UIViewRepresentable {
    var path: String
    @Environment(HarnessStore.self) private var store

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: cfg)
        #if os(iOS)
        web.isOpaque = false
        web.backgroundColor = .clear
        #else
        web.makeTransparent()
        #endif
        let url = Config.baseURL.appending(path: path)
        let header = store.auth.cookieHeader
        Task { @MainActor in
            await WebSession.prepare(web, cookieHeader: header)
            web.load(URLRequest(url: url))
        }
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
