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
    var make: (String) -> Void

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
        }
    }

    private func tileView(_ type: String) -> some View {
        let tint = ArtifactKinds.tint(type)
        return VStack(spacing: 6) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous).fill(tint.opacity(0.16))
                if busy == type {
                    ProgressView()
                } else {
                    Image(systemName: ArtifactKinds.symbol(type) ?? "doc").font(.system(size: tile * 0.36, weight: .medium)).foregroundStyle(tint)
                }
            }
            .frame(width: tile, height: tile)
            .overlay(alignment: .topTrailing) {
                if ArtifactKinds.beta.contains(type) {
                    Text("Beta").font(.system(size: 9, weight: .semibold)).foregroundStyle(tint)
                        .padding(.horizontal, 5).padding(.vertical, 2)
                        .background(Theme.surface, in: Capsule())
                        .padding(5)
                }
            }
            Text(busy == type ? "Creating..." : (ArtifactKinds.label(type) ?? type)).font(Typo.footnote).foregroundStyle(Theme.ink)
        }
    }
}

/// A card's picture: a doc as a sheet of paper with its first lines, an editable kind as its
/// tinted icon, anything else as the file's preview.
struct ArtifactGalleryThumb: View {
    var file: ProjectFile
    var compact = false

    var body: some View {
        if file.type == "doc" {
            paper
        } else if ArtifactKinds.label(file.type) != nil {
            let tint = ArtifactKinds.tint(file.type)
            ZStack {
                tint.opacity(0.14)
                Image(systemName: ArtifactKinds.symbol(file.type) ?? "doc").font(.system(size: compact ? 18 : 34, weight: .medium))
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
            Theme.sunken
            VStack(alignment: .leading, spacing: compact ? 1 : 3) {
                Text(file.title).font(.system(size: compact ? 5 : 9, weight: .bold, design: .serif)).lineLimit(1)
                ForEach(Array(file.previewLines.prefix(compact ? 4 : 7).enumerated()), id: \.offset) { _, line in
                    Text((line.kind == "li" ? "\u{2022} " : "") + line.text)
                        .font(.system(size: compact ? 4 : 7, weight: line.kind == "h" ? .semibold : .regular))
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
            .padding(compact ? 4 : 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: compact ? 2 : 4, style: .continuous))
            .shadow(color: .black.opacity(0.08), radius: 3, y: 1)
            .padding(.horizontal, compact ? 6 : 18)
            .padding(.top, compact ? 5 : 14)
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
