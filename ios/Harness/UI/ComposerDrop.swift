#if os(macOS)
import AppKit
import UniformTypeIdentifiers

/// Pictures and files that reach the Mac composer without the + menu: dragged
/// onto it from Finder or a screenshot tool, or pasted with ⌘V. The text field
/// alone would type a dropped file's path and ignore a pasted picture.
enum ComposerDrop {
    typealias Attachment = SessionController.Attachment

    /// The media types dsh takes as images; anything else goes as a file.
    static let imageTypes: [UTType: String] = [.png: "image/png", .jpeg: "image/jpeg", .gif: "image/gif", .webP: "image/webp"]

    /// One attachment per readable file: an image when dsh takes its type, else a file.
    /// Other picture types (HEIC, TIFF) are re-encoded as JPEG so they still go as images.
    static func attachments(for urls: [URL]) -> [Attachment] {
        urls.compactMap { url in
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { return nil }
            let type = UTType(filenameExtension: url.pathExtension)
            if let t = type, let mt = imageTypes[t] {
                return Attachment(name: url.lastPathComponent, data: data, kind: .image(mediaType: mt))
            }
            if let t = type, t.conforms(to: .image), let jpeg = ImageResize.jpeg(data, maxSide: 4096) {
                let name = url.deletingPathExtension().lastPathComponent + ".jpg"
                return Attachment(name: name, data: jpeg, kind: .image(mediaType: "image/jpeg"))
            }
            return Attachment(name: url.lastPathComponent, data: data, kind: .file)
        }
    }

    /// When an edit of the field only inserted the paths of existing files (a
    /// file dropped on the field, which AppKit types as its path), the text
    /// without them and the files. Nil for any other edit, typing included.
    static func droppedFiles(old: String, new: String, exists: (String) -> Bool = fileExists) -> (text: String, urls: [URL])? {
        guard new.count > old.count else { return nil }
        let prefix = old.commonPrefix(with: new).count
        let o = Array(old), n = Array(new)
        var suffix = 0
        while suffix < o.count - prefix, suffix < n.count - prefix, o[o.count - 1 - suffix] == n[n.count - 1 - suffix] { suffix += 1 }
        let inserted = String(n[prefix..<(n.count - suffix)])
        let trimmed = inserted.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > 1 else { return nil }
        // One path per line when several files are dropped; a path may hold spaces.
        let parts = trimmed.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
        let urls: [URL] = parts.compactMap { part in
            let path = part.hasPrefix("file://") ? (URL(string: part)?.path ?? "") : part
            guard path.hasPrefix("/"), exists(path) else { return nil }
            return URL(fileURLWithPath: path)
        }
        guard !urls.isEmpty, urls.count == parts.count else { return nil }
        return (String(n[..<prefix]) + String(n[(n.count - suffix)...]), urls)
    }

    static func fileExists(_ path: String) -> Bool {
        var dir: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &dir) && !dir.boolValue
    }

    /// What ⌘V should attach rather than type: copied files (Finder), or a
    /// picture with no text beside it (a screenshot copied to the clipboard).
    /// Empty when the pasteboard holds text to paste as usual.
    static func pasted(from board: NSPasteboard = .general, index: Int = 1) -> [Attachment] {
        let urls = (board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        if !urls.isEmpty { return attachments(for: urls) }
        guard board.string(forType: .string) == nil else { return [] }
        if let png = board.data(forType: .png) {
            return [Attachment(name: "pasted-\(index).png", data: png, kind: .image(mediaType: "image/png"))]
        }
        if let tiff = board.data(forType: .tiff), let rep = NSBitmapImageRep(data: tiff),
           let png = rep.representation(using: .png, properties: [:]) {
            return [Attachment(name: "pasted-\(index).png", data: png, kind: .image(mediaType: "image/png"))]
        }
        return []
    }
}

/// Catches ⌘V while the composer's field has focus, for what the text field
/// cannot paste (`ComposerDrop.pasted`). Text pastes go on to the field.
@MainActor final class ComposerPaste {
    var active = false
    var add: ([SessionController.Attachment]) -> Void = { _ in }
    var count: () -> Int = { 0 }
    private var monitor: Any?

    func start() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.active,
                  event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
                  event.charactersIgnoringModifiers?.lowercased() == "v" else { return event }
            let found = ComposerDrop.pasted(index: self.count() + 1)
            guard !found.isEmpty else { return event }
            self.add(found)
            return nil
        }
    }

    func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }
}
#endif
