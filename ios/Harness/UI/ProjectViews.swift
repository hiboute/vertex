import SwiftUI

/// Projects and artifacts pieces shared by the iPhone tabs (PhoneTabs) and the
/// Mac pages (MacProjects): the project tile, the relative dates, the artifact
/// card and the download that opens a file.

enum Ago {
    /// "this minute", "5 min ago", "3 hours ago", "yesterday", "4 days ago", "2 weeks ago".
    static func text(_ d: Date?, now: Date = .now) -> String {
        guard let d else { return "" }
        let s = max(0, now.timeIntervalSince(d))
        if s < 60 { return "this minute" }
        if s < 3600 { return "\(Int(s / 60)) min ago" }
        if s < 86400 { let h = Int(s / 3600); return h == 1 ? "1 hour ago" : "\(h) hours ago" }
        let days = Int(s / 86400)
        if days == 1 { return "yesterday" }
        if days < 7 { return "\(days) days ago" }
        if days < 14 { return "last week" }
        if days < 31 { return "\(days / 7) weeks ago" }
        if days < 60 { return "last month" }
        return "\(days / 30) months ago"
    }
}

extension Color {
    /// "#RRGGBB" from the server, or nil.
    init?(hex: String?) {
        guard var h = hex?.trimmingCharacters(in: .whitespaces), !h.isEmpty else { return nil }
        if h.hasPrefix("#") { h.removeFirst() }
        guard h.count == 6, let n = UInt32(h, radix: 16) else { return nil }
        self.init(red: Double((n >> 16) & 0xFF) / 255, green: Double((n >> 8) & 0xFF) / 255, blue: Double(n & 0xFF) / 255)
    }
}

/// A project's emoji (or its first letter) on a soft tile in the project's colour.
struct ProjectTile: View {
    var project: HarnessProject
    var size: CGFloat = 50
    var body: some View {
        let tint = Color(hex: project.color)
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill(tint.map { $0.opacity(0.16) } ?? Theme.sunken)
            if project.icon.isEmpty {
                // No emoji: the name's first letter, in the tile's colour.
                Text(project.name.first.map { String($0).uppercased() } ?? "?")
                    .font(.ui(size: size * 0.42, weight: .semibold)).foregroundStyle(tint ?? Theme.secondary)
            } else {
                Text(project.icon).font(.ui(size: size * 0.46))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

@MainActor
enum ArtifactOpener {
    /// Downloads the latest version to a temporary file (Quick Look on the
    /// phone, the default app on the Mac).
    static func open(_ f: ProjectFile, store: HarnessStore) async -> URL? {
        #if DEBUG
        if Demo.isOn {
            let url = FileManager.default.temporaryDirectory.appending(path: f.filename.isEmpty ? "file.txt" : f.filename)
            try? Data(f.excerpt.utf8).write(to: url)
            return url
        }
        #endif
        guard let raw = f.downloadPath, let c = URLComponents(string: raw) else { return nil }
        let path = c.path.hasPrefix("/") ? String(c.path.dropFirst()) : c.path
        var query: [String: String] = [:]
        for item in c.queryItems ?? [] { query[item.name] = item.value ?? "" }
        // One folder per file: two artifacts of the same name do not overwrite each other.
        // An HTML artifact is served as text/html: that is the file, not a sign-in page.
        do {
            return try await store.rpc.download(path, query: query, filename: f.filename.isEmpty ? "\(f.id)" : f.filename,
                                                folder: f.id, htmlIsSignIn: false)
        }
        catch { store.report(error); return nil }
    }
}

/// A file's preview: the first lines of its text (dark for code), or its type's symbol.
struct ArtifactThumbnail: View {
    var file: ProjectFile
    var fontSize: CGFloat = 6.5

    var body: some View {
        if !file.excerpt.isEmpty {
            let dark = file.category == .code
            Text(file.excerpt)
                .font(.system(size: fontSize, design: file.category == .docs ? .default : .monospaced))
                .foregroundStyle(dark ? Color(white: 0.85) : Theme.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(Space.s)
                .background(dark ? Color(white: 0.09) : Theme.codeBlock)
        } else {
            ZStack {
                Theme.sunken
                Image(systemName: ArtifactCard.symbol(file)).font(.scaled(size: 26)).foregroundStyle(Theme.tertiary)
            }
        }
    }
}

struct ArtifactCard: View {
    var file: ProjectFile
    var opening = false

    var body: some View {
        HStack(spacing: Space.l) {
            ArtifactThumbnail(file: file)
                .frame(width: 132, height: 84)
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 4) {
                Text(file.title).font(Typo.body).lineLimit(1)
                Text([file.typeLabel, file.projectName, Ago.text(file.updatedAt)].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(Typo.footnote).foregroundStyle(Theme.tertiary).lineLimit(2)
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if opening { ProgressView() }
        }
        .padding(Space.s)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Radius.xl + 4, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.xl + 4, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .contentShape(Rectangle())
    }

    static func symbol(_ f: ProjectFile) -> String {
        if f.typeLabel == "PDF" { return "doc.richtext" }
        // A React component and a Mermaid diagram keep their own icons (ArtifactKinds.plainSymbol).
        let plain = f.type.isEmpty ? ArtifactKinds.plainType(mime: f.mime) ?? "" : f.type
        if plain == "react" || plain == "mermaid", let s = ArtifactKinds.plainSymbol(plain) { return s }
        switch f.category {
        case .images: return "photo"
        case .pages: return "safari"
        case .code: return "chevron.left.forwardslash.chevron.right"
        default: return "doc.text"
        }
    }
}

/// The first launch without a snapshot should never look like an empty account.
struct ProjectListPlaceholder: View {
    let index: ProjectIndex
    var retry: () async -> Void

    var body: some View {
        if let error = index.loadError {
            VStack(spacing: Space.m) {
                Text("Couldn't load projects").font(Typo.bodyStrong)
                Text(error).font(Typo.callout).foregroundStyle(Theme.secondary)
                Button("Try again") { Task { await retry() } }
            }
            .multilineTextAlignment(.center)
            .padding()
        } else {
            VStack(alignment: .leading, spacing: Space.l) {
                ForEach(0..<4, id: \.self) { i in
                    HStack(spacing: Space.m) {
                        RoundedRectangle(cornerRadius: Radius.md).frame(width: 44, height: 44)
                        VStack(alignment: .leading, spacing: Space.s) {
                            Capsule().frame(width: i.isMultiple(of: 2) ? 124 : 168, height: 14)
                            Capsule().frame(width: 90, height: 10)
                        }
                    }
                }
            }
            .foregroundStyle(Theme.tertiary.opacity(0.18))
            .padding(Space.xl)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading projects")
            .allowsHitTesting(false)
        }
    }
}
