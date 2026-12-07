import Foundation

enum SessionExport {
    /// Lowercase, dashes, at most 60 characters; never empty.
    static func slug(_ title: String) -> String {
        let allowed = CharacterSet.alphanumerics
        let parts = title.lowercased().unicodeScalars.map { allowed.contains($0) ? String($0) : " " }.joined()
            .split(separator: " ")
        let s = parts.joined(separator: "-")
        return s.isEmpty ? "session" : String(s.prefix(60))
    }

    static func archiveName(title: String, sessionId: String) -> String {
        "\(slug(title))-\(sessionId.prefix(8)).zip"
    }

    /// A readable transcript: user turns as quotes, replies as Markdown,
    /// tool calls as a compact list.
    static func markdown(title: String, items: [TranscriptItem]) -> String {
        var out = "# \(title)\n"
        for item in items {
            switch item {
            case .user(_, let text, let images):
                out += "\n## You\n\n"
                if !text.isEmpty { out += text.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }.joined(separator: "\n") + "\n" }
                if !images.isEmpty { out += "\n_\(images.count) image\(images.count == 1 ? "" : "s") attached_\n" }
            case .activity(_, let g):
                guard !g.tools.isEmpty else { continue }
                out += "\n"
                for t in g.tools {
                    let status = t.isError ? " (failed)" : t.exitCode.map { $0 == 0 ? "" : " (exit \($0))" } ?? ""
                    out += "- `\(t.name)` \(t.title)\(status)\n"
                }
            case .text(_, let md):
                out += "\n## Agent\n\n\(md)\n"
            case .notice(_, let text, _):
                out += "\n_\(text)_\n"
            }
        }
        return out
    }
}
