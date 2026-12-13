import CoreText
import Foundation
import Observation
import SwiftUI

/// A theme published by a plugin of the signed-in person's server, such as the
/// L'Oréal theme (hiboute/vertex-plugins plugins/loreal): `GET /vertex-theme.json`
/// names colors for the app's `Theme` tokens, a font and a logo, which the app
/// applies after sign-in. Without the plugin the route answers a plain 404 and
/// the built-in look stays. The home-screen icon and the screens before sign-in
/// are never themed: they are drawn before the server is known.
struct ServerThemeFile: Codable, Equatable, Sendable {
    struct Colors: Codable, Equatable, Sendable {
        var light: [String: String]
        var dark: [String: String]
    }
    struct FontFile: Codable, Equatable, Sendable {
        var weight: Int
        var url: String
    }
    struct ThemeFont: Codable, Equatable, Sendable {
        var family: String
        var files: [FontFile]
    }
    struct Logo: Codable, Equatable, Sendable {
        var light: String
        var dark: String
        /// Width over height of the logo images.
        var aspect: Double
        var label: String
        /// A short word shown beside the logo ("code").
        var tag: String?
    }
    struct Glow: Codable, Equatable, Sendable {
        var color: String
        /// The center, as a fraction of the window (0 left/top, 1 right/bottom).
        var x: Double
        var y: Double
        /// The radius, as a fraction of the window's longer side.
        var radius: Double
    }
    struct Glows: Codable, Equatable, Sendable {
        var light: [Glow]
        var dark: [Glow]
    }

    var format: Int
    var id: String
    var name: String
    var colors: Colors
    var font: ThemeFont?
    var logo: Logo?
    var glow: Glows?

    /// The formats this app reads.
    static let supportedFormat = 1

    /// The file, or nil when the data is not a theme of a format this app reads.
    static func parse(_ data: Data) -> ServerThemeFile? {
        guard let file = try? JSONDecoder().decode(ServerThemeFile.self, from: data),
              file.format == supportedFormat else { return nil }
        return file
    }

    /// `#RRGGBB` or `#RRGGBBAA` as 0xRRGGBBAA, nil for anything else.
    static func rgba(_ hex: String) -> UInt32? {
        var s = hex.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("#") else { return nil }
        s.removeFirst()
        guard s.count == 6 || s.count == 8, s.allSatisfy(\.isHexDigit), let v = UInt32(s, radix: 16) else { return nil }
        return s.count == 6 ? (v << 8) | 0xFF : v
    }
}

/// What `Theme`, `Font.scaled` and the logo read while drawing, from any
/// thread: the colors and font names of the theme in use.
final class ThemeOverrides: @unchecked Sendable {
    static let current = ThemeOverrides()

    private let lock = NSLock()
    private var light: [String: UInt32] = [:]
    private var dark: [String: UInt32] = [:]
    private var brandGradient = false
    var usesBrandGradient: Bool {
        lock.lock(); defer { lock.unlock() }
        return brandGradient
    }
    private var regular: String?
    private var medium: String?

    /// The theme's color for a `Theme` token, as 0xRRGGBBAA.
    func rgba(_ key: String, dark isDark: Bool) -> UInt32? {
        lock.lock(); defer { lock.unlock() }
        return isDark ? dark[key] : light[key]
    }

    /// The PostScript name of the theme's face for a weight, nil for the system font.
    func fontName(bold: Bool) -> String? {
        lock.lock(); defer { lock.unlock() }
        return bold ? (medium ?? regular) : regular
    }

    func set(colors: ServerThemeFile.Colors?, regular: String?, medium: String?, gradient: Bool = false) {
        let l = colors?.light.compactMapValues(ServerThemeFile.rgba) ?? [:]
        let d = colors?.dark.compactMapValues(ServerThemeFile.rgba) ?? [:]
        lock.lock(); defer { lock.unlock() }
        light = l; dark = d
        self.regular = regular; self.medium = medium
        brandGradient = gradient
    }
}

/// Loads the server's theme after sign-in, keeps it on disk for the next
/// launch, and drops it on sign-out or once the server stops publishing one.
@MainActor @Observable
final class ServerTheme {
    static let shared = ServerTheme()
    nonisolated static let path = "vertex-theme.json"
    /// A refresh asks again when the last answer is older than this.
    nonisolated static let recheckAfter: TimeInterval = 60

    private(set) var file: ServerThemeFile?
    private(set) var logoLight: UIImage?
    private(set) var logoDark: UIImage?
    /// Changes each time the theme does: views keyed on it draw again.
    private(set) var revision = 0

    @ObservationIgnored private var key: String?
    @ObservationIgnored private var checkedAt: Date?
    @ObservationIgnored private var loading = false
    @ObservationIgnored private let folder: URL

    init(folder: URL? = nil) {
        self.folder = folder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appending(path: "server-theme")
        // The last theme of this server until the first check: no flash of the built-in look.
        if let kept = try? String(contentsOf: self.folder.appending(path: "key"), encoding: .utf8),
           kept.hasPrefix(Config.baseURL.absoluteString + "|"),
           let data = try? Data(contentsOf: self.folder.appending(path: "theme.json")),
           let file = ServerThemeFile.parse(data) {
            key = kept
            adopt(file)
        }
    }

    var isActive: Bool { file != nil }

    /// The logo for a color scheme, when the theme has one.
    func logo(dark: Bool) -> UIImage? { dark ? (logoDark ?? logoLight) : (logoLight ?? logoDark) }

    nonisolated private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 20
        return URLSession(configuration: cfg, delegate: ThemeNoRedirects(), delegateQueue: nil)
    }()

    /// Ask the server for its theme: on the store's refresh (`force` skips the minute's wait).
    func load(_ store: HarnessStore, force: Bool = false) async {
        if Demo.isOn { return }
        guard store.auth.state == .signedIn else { return }
        let key = FeatureAvailability.key(base: Config.baseURL, login: store.account?.login)
        if self.key != key { self.key = key; checkedAt = nil }
        if !force, let checkedAt, Date().timeIntervalSince(checkedAt) < Self.recheckAfter { return }
        guard !loading else { return }
        loading = true
        defer { loading = false }
        let base = Config.baseURL, cookie = store.auth.cookieHeader
        let answer = await Self.fetch(base.appending(path: Self.path), cookie: cookie)
        guard self.key == key else { return }
        switch answer {
        case .none:
            return // offline, a cold start, a sign-in page: keep what we have
        case .some(.missing):
            checkedAt = Date()
            clear()
        case .some(.theme(let data, let file)):
            checkedAt = Date()
            if file == self.file, hasAssets(file) { return }
            guard await download(file, base: base, cookie: cookie), self.key == key else { return }
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? data.write(to: folder.appending(path: "theme.json"), options: .atomic)
            try? key.write(to: folder.appending(path: "key"), atomically: true, encoding: .utf8)
            adopt(file)
        }
    }

    /// Back to the built-in look, and nothing kept for the next launch.
    func clear() {
        try? FileManager.default.removeItem(at: folder)
        guard file != nil else { return }
        file = nil; logoLight = nil; logoDark = nil
        ThemeOverrides.current.set(colors: nil, regular: nil, medium: nil)
        revision += 1
    }

    /// Signed out: the theme belonged to that account.
    func signedOut() {
        key = nil; checkedAt = nil
        clear()
    }

    #if DEBUG
    /// Tests and look snapshots: apply a theme whose assets are already in `folder`.
    func adoptForTesting(_ file: ServerThemeFile) { adopt(file) }

    /// Look snapshots: apply the `theme.json` of a folder that also holds its
    /// assets under their local names (`localName`). False when it holds no theme.
    @discardableResult
    func adoptForTesting(folder: URL) -> Bool {
        guard let data = try? Data(contentsOf: folder.appending(path: "theme.json")),
              let file = ServerThemeFile.parse(data) else { return false }
        adopt(file, from: folder)
        return true
    }
    #endif

    // MARK: -

    private enum Answer { case missing, theme(Data, ServerThemeFile) }

    nonisolated private static func fetch(_ url: URL, cookie: String?) async -> Answer? {
        var req = URLRequest(url: url)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("1", forHTTPHeaderField: "x-harness")
        if let cookie { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
        guard let (data, response) = try? await session.data(for: req), let http = response as? HTTPURLResponse else { return nil }
        if HarnessGate.isSignedOut(status: http.statusCode, body: data) { return nil }
        if http.statusCode == 404 { return .missing }
        guard (200..<300).contains(http.statusCode),
              http.value(forHTTPHeaderField: "Content-Type")?.contains("json") == true else { return nil }
        // A JSON answer that is not a theme this app reads: the built-in look.
        guard let file = ServerThemeFile.parse(data) else { return .missing }
        return .theme(data, file)
    }

    /// The asset files a theme needs, by server path.
    nonisolated static func assetPaths(_ file: ServerThemeFile) -> [String] {
        var paths = file.font?.files.map(\.url) ?? []
        if let logo = file.logo { paths += [logo.light, logo.dark] }
        return paths.filter { $0.hasPrefix("/") && !$0.contains("..") }
    }

    nonisolated static func localName(_ path: String) -> String {
        path.split(separator: "/").joined(separator: "_")
    }

    private func hasAssets(_ file: ServerThemeFile) -> Bool {
        Self.assetPaths(file).allSatisfy { FileManager.default.fileExists(atPath: folder.appending(path: Self.localName($0)).path) }
    }

    /// Every font and logo into `folder`; false when one could not be fetched.
    private func download(_ file: ServerThemeFile, base: URL, cookie: String?) async -> Bool {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for path in Self.assetPaths(file) {
            var req = URLRequest(url: base.appending(path: String(path.dropFirst())))
            req.setValue("1", forHTTPHeaderField: "x-harness")
            if let cookie { req.setValue(cookie, forHTTPHeaderField: "Cookie") }
            guard let (data, response) = try? await Self.session.data(for: req),
                  (response as? HTTPURLResponse)?.statusCode == 200, !data.isEmpty else { return false }
            guard (try? data.write(to: folder.appending(path: Self.localName(path)), options: .atomic)) != nil else { return false }
        }
        return true
    }

    /// Apply a theme whose assets are in `folder`.
    private func adopt(_ file: ServerThemeFile, from assets: URL? = nil) {
        let folder = assets ?? folder
        var regular: String?, medium: String?
        for f in file.font?.files ?? [] {
            guard let name = Self.registerFont(at: folder.appending(path: Self.localName(f.url))) else { continue }
            if f.weight >= 500 { medium = medium ?? name } else { regular = regular ?? name }
        }
        if let logo = file.logo {
            logoLight = UIImage(contentsOfFile: folder.appending(path: Self.localName(logo.light)).path)
            logoDark = UIImage(contentsOfFile: folder.appending(path: Self.localName(logo.dark)).path)
        } else {
            logoLight = nil; logoDark = nil
        }
        ThemeOverrides.current.set(colors: file.colors, regular: regular, medium: medium, gradient: file.id == "loreal")
        self.file = file
        revision += 1
    }

    /// Registers a TrueType or OpenType file for this process and returns its
    /// PostScript name; a face registered before keeps working.
    nonisolated static func registerFont(at url: URL) -> String? {
        guard let data = try? Data(contentsOf: url), let provider = CGDataProvider(data: data as CFData),
              let font = CGFont(provider), let name = font.postScriptName as String? else { return nil }
        var error: Unmanaged<CFError>?
        if !CTFontManagerRegisterGraphicsFont(font, &error) {
            // Already registered (an earlier load this launch): the name still resolves.
            _ = error?.takeRetainedValue()
        }
        return name
    }
}

/// A redirect from the gate or Access means the session ended: never follow it.
private final class ThemeNoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

/// The theme's soft color glows over the window (the web's `body::after`):
/// screen-blended on dark, multiplied on light, never in the way of a tap.
struct ThemeGlow: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let theme = ServerTheme.shared
        let glows = scheme == .dark ? theme.file?.glow?.dark : theme.file?.glow?.light
        if let glows, !glows.isEmpty {
            GeometryReader { geo in
                let side = max(geo.size.width, geo.size.height)
                ZStack {
                    ForEach(Array(glows.enumerated()), id: \.offset) { _, g in
                        let rgba = ServerThemeFile.rgba(g.color) ?? 0
                        let anchor = UnitPoint(x: g.x, y: g.y)
                        let colors = [Color(UIColor(rgba: rgba)), Color(UIColor(rgba: rgba & 0xFFFF_FF00))]
                        #if os(macOS)
                        // Beauty Tech uses percentage ellipses, transparent at 70%.
                        // Older theme manifests only provide the vertical radius.
                        if theme.file?.id == "loreal" {
                            // Draw in a square first so the gradient reaches transparent
                            // before its frame ends, even in very wide windows.
                            let diameter = side * 2
                            RadialGradient(colors: colors, center: .center, startRadius: 0, endRadius: side)
                                .frame(width: diameter, height: diameter)
                                .scaleEffect(x: geo.size.width / max(1, side) * max(0, g.radius - 0.05) * 0.7,
                                             y: geo.size.height / max(1, side) * g.radius * 0.7)
                                .position(x: g.x * geo.size.width, y: g.y * geo.size.height)
                        } else {
                            RadialGradient(colors: colors, center: anchor, startRadius: 0, endRadius: side * g.radius)
                        }
                        #else
                        RadialGradient(colors: colors, center: anchor, startRadius: 0, endRadius: side * g.radius)
                        #endif
                    }
                }
            }
            .blendMode(scheme == .dark ? .screen : .multiply)
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

/// The theme's logo, with its tag ("code") beside it, `height` points tall.
struct ThemeLogo: View {
    var height: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let theme = ServerTheme.shared
        if let logo = theme.file?.logo, let image = theme.logo(dark: scheme == .dark) {
            // The tag as on the web: 11 pt beside the sidebar logo, up to 15 beside the hero's.
            let tagSize = min(15, max(11, height * 0.3))
            HStack(alignment: .center, spacing: tagSize * 0.6) {
                Image(uiImage: image).resizable().interpolation(.high).aspectRatio(logo.aspect, contentMode: .fit)
                    .frame(width: height * logo.aspect, height: height)
                if let tag = logo.tag, !tag.isEmpty {
                    Text(tag).font(Self.tagFont(tagSize))
                        .foregroundStyle(Theme.accentText)
                        .padding(.horizontal, tagSize * 0.5).padding(.vertical, tagSize * 0.12)
                        .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: tagSize * 0.3, style: .continuous))
                        .fixedSize()
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(logo.tag.map { "\(logo.label) \($0)" } ?? logo.label)
        }
    }

    private static func tagFont(_ size: CGFloat) -> Font {
        if let name = ThemeOverrides.current.fontName(bold: true) { return .custom(name, fixedSize: size) }
        return .system(size: size, weight: .medium)
    }
}

/// Hides a view while a server theme is in use: the new-session headline, as the
/// web theme shows its logo alone there.
private struct HiddenWithServerTheme: ViewModifier {
    func body(content: Content) -> some View {
        if ServerTheme.shared.isActive { EmptyView() } else { content }
    }
}

extension View {
    func hiddenWithServerTheme() -> some View { modifier(HiddenWithServerTheme()) }
}
