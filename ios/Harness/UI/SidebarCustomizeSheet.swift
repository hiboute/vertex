#if os(iOS)
import SwiftUI

/// More > Customize sidebar (plugins/sidebar-more): each page set to Sidebar or
/// More, by group, and Reset to default. A change shows at once and is saved to
/// the person's account, so the web and the other devices match.
struct SidebarCustomizeSheet: View {
    /// Every page the drawer lists (its sidebar rows and More rows).
    var entries: [NavEntry]
    @Environment(HarnessStore.self) private var store
    @State private var error: String?
    @State private var busy = false
    private var choice: SidebarMore { SidebarMore.shared }

    var body: some View {
        NavigationStack {
            PageList {
                Group {
                    Section {
                        Text("Pages set to Sidebar stay in the list; the others wait under More. Saved to your account, so your phone and laptop match.")
                            .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    }
                    if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
                    let groups = choice.pages(entries)
                    if groups.isEmpty {
                        Section { Text("No page to move yet.").foregroundStyle(Theme.secondary) }
                    }
                    ForEach(groups) { g in
                        Section(g.id) {
                            ForEach(g.entries) { e in row(e) }
                        }
                    }
                    Section {
                        Button("Reset to default") { act { try await choice.reset(rpc: store.rpc) } }
                            .disabled(choice.sidebar == nil || busy)
                            .accessibilityIdentifier("sidebarMore.reset")
                    }
                }
                .dsRows()
            }
            .dsGroupedList()
            .navigationTitle("Customize sidebar").navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneToolbarItem() }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ e: NavEntry) -> some View {
        HStack(spacing: Space.m) {
            Image(systemName: e.icon).frame(width: Size.rowIcon).foregroundStyle(Theme.secondary)
                .accessibilityHidden(true)
            Text(e.title).frame(maxWidth: .infinity, alignment: .leading)
            Picker(e.title, selection: Binding(get: { choice.isInSidebar(e) },
                                               set: { on in act { try await choice.place(e, inSidebar: on, rpc: store.rpc) } })) {
                Text("Sidebar").tag(true)
                Text("More").tag(false)
            }
            .pickerStyle(.segmented)
            .fixedSize()
            .disabled(busy)
            .accessibilityIdentifier("sidebarMore.\(e.identifier)")
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await work() }
            catch { self.error = "Not saved to your account: \(error.localizedDescription)" }
        }
    }
}
#endif
