import SwiftUI

// The Artifacts page's pieces, as the Claude app's (and the web ArtifactsPage of
// artifacts/client.js), shared by the iPhone and iPad tab (ArtifactsTabView, PhoneTabs.swift)
// and the Mac page (MacArtifactsView, MacProjects.swift): All / Yours / Shared, the "Make
// something new" tiles, and cards with a picture (a doc's paper, a kind's tile).

/// All, Yours (a version by the person), Shared (by link).
enum ArtifactScope: String, CaseIterable, Identifiable {
    case all = "All", yours = "Yours", shared = "Shared"
    var id: String { rawValue }

    func includes(_ f: ProjectFile) -> Bool {
        switch self {
        case .all: return true
        case .yours: return f.yours
        case .shared: return f.shared
        }
    }

    var icon: String {
        switch self {
        case .all: return "square.on.square"
        case .yours: return "person"
        case .shared: return "link"
        }
    }

    var help: String {
        switch self {
        case .all: return "Every artifact"
        case .yours: return "Artifacts you made or edited yourself"
        case .shared: return "Artifacts you share by link"
        }
    }
}

enum ArtifactLibrary {
    /// The artifacts, newest first (GET /api/artifacts/list: type, versions with their author,
    /// a doc's preview, shared). An older harness without the route answers its project files.
    static func list(_ rpc: RPCClient) async throws -> [ProjectFile] {
        #if DEBUG
        if Demo.isOn { return Demo.projectFiles }
        #endif
        do {
            let v = try await rpc.http("GET", "api/artifacts/list")
            return (v["artifacts"]?.array ?? []).compactMap(ProjectFile.init)
        } catch HarnessError.remote(let code, _) where code == "http-404" {
            return try await Projects.files(rpc)
        }
    }

    /// The page's list: what the agent and the person made (not uploaded files), in a tab, matching the search.
    static func shown(_ files: [ProjectFile], scope: ArtifactScope, category: ProjectFile.Category, query: String) -> [ProjectFile] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return files.filter { f in
            f.kind != "knowledge" && scope.includes(f) && (category == .all || f.category == category) &&
                (q.isEmpty || f.title.localizedCaseInsensitiveContains(q) || f.projectName.localizedCaseInsensitiveContains(q)
                    || f.typeLabel.localizedCaseInsensitiveContains(q))
        }
    }

    /// "Docs · 3 hours ago" (with the project when asked).
    static func meta(_ f: ProjectFile, project: Bool = false) -> String {
        [f.typeLabel, project ? f.projectName : "", Ago.text(f.updatedAt)].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

/// All / Yours / Shared, as underlined text tabs.
struct ArtifactScopeTabs: View {
    @Binding var scope: ArtifactScope

    var body: some View {
        HStack(spacing: 18) {
            ForEach(ArtifactScope.allCases) { s in
                Button { withAnimation(Motion.standard) { scope = s } } label: {
                    VStack(spacing: 5) {
                        Text(s.rawValue).font(Typo.calloutStrong)
                            .foregroundStyle(scope == s ? Theme.ink : Theme.tertiary)
                        Rectangle().fill(scope == s ? Theme.ink : Color.clear).frame(height: 2)
                    }
                    .fixedSize()
                }
                .buttonStyle(.plain)
                .help(s.help)
                .accessibilityAddTraits(scope == s ? .isSelected : [])
                .accessibilityIdentifier("artifacts.scope.\(s.rawValue)")
            }
        }
    }
}

/// "Make something new": a tile per kind (icon on its tint, label, Beta), each makes one and opens it.
struct ArtifactMakeRow: View {
    /// The kind being made, if any.
    var busy: String?
    var tile: CGFloat = 76
    /// Wider tiles with a soft wave behind the icon, as claude.ai's Artifacts page; nil keeps them square.
    var width: CGFloat? = nil
    var make: (String) -> Void
    #if os(iOS)
    @Environment(\.duoRail) private var rail
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Make something new").font(Typo.calloutStrong).foregroundStyle(Theme.secondary)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(ArtifactKinds.makeable, id: \.self) { type in
                        Button { make(type) } label: { tileView(type) }
                            .buttonStyle(.plain)
                            .disabled(busy != nil)
                            .accessibilityLabel("New \(ArtifactKinds.label(type) ?? type)")
                            .accessibilityIdentifier("artifacts.make.\(type)")
                    }
                }
                .padding(.vertical, 2)
            }
            #if os(iOS)
            // The iPhone Duo: the tiles stop at the side strip instead of running under the clock.
            .modifier(ClipInRail(rail: rail))
            #endif
        }
    }

    private func tileView(_ type: String) -> some View {
        let tint = ArtifactKinds.tint(type)
        return VStack(alignment: width == nil ? .center : .leading, spacing: 6) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous).fill(tint.opacity(0.16))
                if width != nil {
                    MakeTileWave().stroke(tint.opacity(0.16), style: StrokeStyle(lineWidth: tile * 0.12, lineCap: .round))
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                if busy == type {
                    ProgressView()
                } else {
                    Image(systemName: ArtifactKinds.symbol(type) ?? "doc").font(.ui(size: tile * 0.36, weight: .medium)).foregroundStyle(tint)
                }
            }
            .frame(width: width ?? tile, height: tile)
            .overlay(alignment: width == nil ? .topTrailing : .topLeading) {
                if ArtifactKinds.beta.contains(type) {
                    Text("Beta").font(.ui(size: 9, weight: .semibold)).foregroundStyle(tint)
                        .padding(.horizontal, 5).padding(.vertical, 2)
                        .background(Theme.surface, in: Capsule())
                        .padding(5)
                }
            }
            Text(busy == type ? "Creating..." : (ArtifactKinds.label(type) ?? type))
                .font(width == nil ? Typo.footnote : Typo.callout.weight(.medium)).foregroundStyle(Theme.ink)
        }
    }
}

/// The soft line across a wide make tile.
private struct MakeTileWave: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX - 6, y: r.maxY * 0.72))
        p.addCurve(to: CGPoint(x: r.midX, y: r.maxY * 0.45),
                   control1: CGPoint(x: r.width * 0.18, y: r.maxY * 0.2), control2: CGPoint(x: r.width * 0.3, y: r.maxY * 0.95))
        p.addCurve(to: CGPoint(x: r.maxX + 6, y: r.maxY * 0.55),
                   control1: CGPoint(x: r.width * 0.7, y: r.maxY * 0.0), control2: CGPoint(x: r.width * 0.85, y: r.maxY * 0.1))
        return p
    }
}

/// A card's picture: a doc as a sheet of paper with its first lines, an editable kind as its
/// tinted icon, anything else as the file's preview.
struct ArtifactGalleryThumb: View {
    var file: ProjectFile
    var compact = false
    /// The full-width card's picture: bigger type and a deeper shadow under the paper.
    var large = false

    var body: some View {
        if file.type == "doc" {
            paper
        } else if ArtifactKinds.label(file.type) != nil {
            let tint = ArtifactKinds.tint(file.type)
            ZStack {
                tint.opacity(0.14)
                Image(systemName: ArtifactKinds.symbol(file.type) ?? "doc").font(.system(size: compact ? 18 : (large ? 46 : 34), weight: .medium))
                    .foregroundStyle(tint)
            }
        } else if compact {
            ZStack {
                Theme.sunken
                Image(systemName: ArtifactCard.symbol(file)).foregroundStyle(Theme.tertiary)
            }
        } else {
            ArtifactThumbnail(file: file, fontSize: 7)
        }
    }

    private var paper: some View {
        ZStack(alignment: .top) {
            // The kind's faint tint behind the paper: no grey fill.
            ArtifactKinds.tint("doc").opacity(0.07)
            VStack(alignment: .leading, spacing: compact ? 1 : (large ? 6 : 3)) {
                Text(file.title).font(.system(size: compact ? 5 : (large ? 19 : 9), weight: large ? .regular : .bold, design: .serif))
                    .lineLimit(large ? 2 : 1)
                ForEach(Array(file.previewLines.prefix(compact ? 4 : 7).enumerated()), id: \.offset) { _, line in
                    Text((line.kind == "li" ? "\u{2022} " : "") + line.text)
                        .font(.system(size: compact ? 4 : (large ? 11 : 7), weight: line.kind == "h" ? .semibold : .regular))
                        .foregroundStyle(line.kind == "h" ? Color.black.opacity(0.85) : Color.black.opacity(0.55))
                        .lineLimit(line.kind == "h" ? 1 : 2)
                }
                if file.previewLines.isEmpty && !compact {
                    ForEach(0..<4, id: \.self) { k in
                        RoundedRectangle(cornerRadius: 1).fill(Color.black.opacity(0.08)).frame(height: 4)
                            .frame(maxWidth: k == 3 ? 60 : .infinity, alignment: .leading)
                    }
                }
            }
            .foregroundStyle(Color.black.opacity(0.85))
            .padding(compact ? 4 : (large ? 20 : 10))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: compact ? 2 : (large ? 6 : 4), style: .continuous))
            .shadow(color: .black.opacity(large ? 0.10 : 0.08), radius: large ? 12 : 3, y: large ? 4 : 1)
            .padding(.horizontal, compact ? 6 : (large ? 40 : 18))
            .padding(.top, compact ? 5 : (large ? 22 : 14))
        }
    }
}

/// A grid card: the picture, the title, "<Kind> · <when>".
struct ArtifactGalleryCard: View {
    var file: ProjectFile
    var height: CGFloat = 130

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ArtifactGalleryThumb(file: file)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .clipped()
            Rectangle().fill(Theme.hairline).frame(height: 1)
            VStack(alignment: .leading, spacing: 3) {
                Text(file.title).font(Typo.callout.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(ArtifactLibrary.meta(file)).font(Typo.caption).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            .padding(.horizontal, 10).padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// The iPhone's full-width card, as the Claude app's Artifacts tab: the picture inset in its own
/// rounded frame, then the title and "<Kind> · <when>". White with hairlines, no grey.
struct ArtifactLargeCard: View {
    var file: ProjectFile
    var height: CGFloat = 160

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ArtifactGalleryThumb(file: file, large: true)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                .padding([.horizontal, .top], Space.s)
            VStack(alignment: .leading, spacing: 3) {
                Text(file.title).font(Typo.bodyStrong).foregroundStyle(Theme.ink).lineLimit(1)
                Text(ArtifactLibrary.meta(file)).font(Typo.callout).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            .padding(.horizontal, Space.l).padding(.top, Space.m).padding(.bottom, Space.m + 2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A list row: a small picture, the title, "<Kind> · <project> · <when>".
struct ArtifactGalleryRow: View {
    var file: ProjectFile

    var body: some View {
        HStack(spacing: 12) {
            ArtifactGalleryThumb(file: file, compact: true)
                .frame(width: 46, height: 46)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 3) {
                Text(file.title).font(Typo.body).foregroundStyle(Theme.ink).lineLimit(1)
                Text(ArtifactLibrary.meta(file, project: true)).font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
